// OpenPGP for mail: keys, PGP/MIME (RFC 3156) and inline armor. No Electron imports.
// Loaded on first use: most mail is not encrypted, and the library is large.
const library = () => import('openpgp');

const HASHES = { 1: 'md5', 2: 'sha1', 3: 'ripemd160', 8: 'sha256', 9: 'sha384', 10: 'sha512', 11: 'sha224', 12: 'sha3-256', 14: 'sha3-512' };
const lower = (s) => String(s ?? '').toLowerCase();

/** Addresses a key vouches for. Only user IDs whose self-signature checks out count. */
async function addressesOf(key) {
  const found = [];
  for (const user of key.users) {
    const email = user.userID?.email;
    if (!email) continue;
    try {
      await user.verify();
      found.push(lower(email));
    } catch { /* revoked or forged user ID */ }
  }
  return [...new Set(found)];
}

const describe = ({ key, addresses }) => ({
  fingerprint: key.getFingerprint().toUpperCase().match(/.{4}/g).join(' '),
  id: key.getFingerprint(),
  addresses,
  created: key.getCreationTime().getTime(),
});

/** Splits a MIME entity into its headers and body without touching a byte. Works on latin1 strings. */
function split(entity) {
  const at = entity.match(/\r?\n\r?\n/);
  if (!at) return { head: entity, body: '' };
  return { head: entity.slice(0, at.index), body: entity.slice(at.index + at[0].length) };
}

function contentType(head) {
  const value = head.replace(/\r?\n[ \t]+/g, ' ').match(/^content-type:\s*(.*)$/im)?.[1] ?? 'text/plain';
  const param = (name) => {
    const m = value.match(new RegExp(`;\\s*${name}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;\\s]+))`, 'i'));
    return m ? (m[1]?.replace(/\\(.)/g, '$1') ?? m[2]) : null;
  };
  return { type: value.split(';')[0].trim().toLowerCase(), boundary: param('boundary'), protocol: lower(param('protocol')) };
}

function parts(body, boundary) {
  const mark = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lines = [...`\r\n${body}`.matchAll(new RegExp(`\\r?\\n--${mark}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g'))];
  const text = `\r\n${body}`;
  const out = [];
  for (let i = 0; i < lines.length - 1 && !lines[i][1]; i += 1) {
    const start = lines[i].index + lines[i][0].length;
    out.push(text.slice(start, lines[i + 1].index).replace(/^\r?\n/, ''));
  }
  return out;
}

const unwrap = (part) => {
  const { head, body } = split(part);
  if (/^content-transfer-encoding:\s*base64/im.test(head)) return Buffer.from(body, 'base64').toString('latin1');
  if (/^content-transfer-encoding:\s*quoted-printable/im.test(head)) return body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return body;
};

export class Keyring {
  #own = [];
  #contacts = [];
  #save;
  #waiting = null;

  /** save({ own, contacts }) receives armored keys; the caller encrypts `own` at rest. */
  constructor(save = () => {}) {
    this.#save = save;
  }

  async load({ own = [], contacts = [] }) {
    const read = (list, reader) => Promise.all(list.map(async (armoredKey) => {
      const key = await reader({ armoredKey });
      return { key, addresses: await addressesOf(key) };
    }));
    this.#own = own.length ? await read(own, (await library()).readPrivateKey) : [];
    this.#contacts = contacts.length ? await read(contacts, (await library()).readKey) : [];
  }

  #store(own, contacts) {
    // Save first, so a failed write never leaves keys that exist only in memory.
    this.#save({ own: own.map((k) => k.key.armor()), contacts: contacts.map((k) => k.key.armor()) });
    this.#own = own;
    this.#contacts = contacts;
  }

  list() {
    return { own: this.#own.map(describe), contacts: this.#contacts.map(describe) };
  }

  #ownFor(address) {
    return this.#own.find((k) => k.addresses.includes(lower(address)));
  }

  #publicFor(address) {
    const own = this.#ownFor(address);
    if (own) return own.key.toPublic();
    return this.#contacts.find((k) => k.addresses.includes(lower(address)))?.key;
  }

  /** Addresses that cannot receive encrypted mail yet. */
  async missing(addresses) {
    const checks = await Promise.all(addresses.map(async (a) => {
      try {
        await this.#publicFor(a).getEncryptionKey();
        return null;
      } catch {
        return a;
      }
    }));
    return checks.filter(Boolean);
  }

  async create({ name, email }) {
    if (this.#ownFor(email)) throw new Error('This account already has a key.');
    // The Legacy curve is the form every current OpenPGP program can read.
    const { privateKey } = await (await library()).generateKey({ type: 'ecc', curve: 'curve25519Legacy', userIDs: [{ name: name || undefined, email }], format: 'object' });
    const entry = { key: privateKey, addresses: await addressesOf(privateKey) };
    this.#store([entry, ...this.#own], this.#contacts);
    return describe(entry);
  }

  /** Imports a key file. A locked private key comes back as { locked: true } until unlock() is called. */
  async import(data, accounts) {
    const input = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const text = input.toString('latin1');
    const secret = text.match(/-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]*?-----END PGP PRIVATE KEY BLOCK-----/)?.[0];
    const open = text.match(/-----BEGIN PGP PUBLIC KEY BLOCK-----[\s\S]*?-----END PGP PUBLIC KEY BLOCK-----/)?.[0];
    let keys;
    try {
      keys = await (await library()).readKeys(secret || open ? { armoredKeys: secret ?? open } : { binaryKeys: new Uint8Array(input) });
    } catch {
      throw new Error('That file does not contain an OpenPGP key.');
    }
    if (keys.length !== 1) throw new Error('That file holds several keys. Export one key at a time.');
    const [key] = keys;
    if (await key.isRevoked()) throw new Error('This key has been revoked by its owner.');
    if (!key.isPrivate()) return this.#addContact(key, accounts);
    if (!key.isDecrypted()) {
      this.#waiting = { key, accounts };
      return { locked: true };
    }
    return this.#addOwn(key, accounts);
  }

  async unlock(passphrase) {
    if (!this.#waiting) throw new Error('Choose the key file again.');
    const { key, accounts } = this.#waiting;
    let open;
    try {
      open = await (await library()).decryptKey({ privateKey: key, passphrase });
    } catch {
      throw new Error('That passphrase does not open this key.');
    }
    this.#waiting = null;
    return this.#addOwn(open, accounts);
  }

  async #addOwn(key, accounts) {
    const addresses = await addressesOf(key);
    if (!addresses.some((a) => accounts.map(lower).includes(a))) throw new Error(`This private key is for ${addresses.join(', ') || 'no address'}, which is not one of your accounts.`);
    const entry = { key, addresses };
    // Newest import first: it signs new mail, while older keys still open old mail.
    this.#store([entry, ...this.#own.filter((k) => k.key.getFingerprint() !== key.getFingerprint())], this.#contacts);
    return { own: true, ...describe(entry) };
  }

  async #addContact(key, accounts) {
    const addresses = await addressesOf(key);
    if (!addresses.length) throw new Error('This key is not tied to an email address.');
    const mine = addresses.find((a) => accounts.map(lower).includes(a));
    if (mine) throw new Error(`This is a public key for your own address, ${mine}. Import the private key instead.`);
    try {
      await key.getEncryptionKey();
    } catch {
      throw new Error('This key has expired or cannot be used for encryption.');
    }
    // Never swap a saved key quietly; that is how a forged key would slip in.
    const clash = this.#contacts.find((k) => k.key.getFingerprint() !== key.getFingerprint() && k.addresses.some((a) => addresses.includes(a)));
    if (clash) throw new Error(`A different key is already saved for ${clash.addresses.find((a) => addresses.includes(a))}. Check with them, then remove the old key first.`);
    const entry = { key, addresses };
    this.#store(this.#own, [...this.#contacts.filter((k) => k.key.getFingerprint() !== key.getFingerprint()), entry]);
    return { own: false, ...describe(entry) };
  }

  remove(id) {
    this.#store(this.#own.filter((k) => k.key.getFingerprint() !== id), this.#contacts.filter((k) => k.key.getFingerprint() !== id));
  }

  publicKey(id) {
    const found = [...this.#own, ...this.#contacts].find((k) => k.key.getFingerprint() === id);
    if (!found) throw new Error('That key is no longer saved.');
    return found.key.toPublic().armor();
  }

  publicKeyFor(address) {
    return this.#ownFor(address)?.key.toPublic().armor() ?? null;
  }

  async backup(id, passphrase) {
    const found = this.#own.find((k) => k.key.getFingerprint() === id);
    if (!found) throw new Error('That key is no longer saved.');
    if (String(passphrase).length < 8) throw new Error('Use a passphrase of at least 8 characters.');
    return (await (await library()).encryptKey({ privateKey: found.key, passphrase })).armor();
  }

  /* ---------- Sending ---------- */

  #signer(address) {
    const own = this.#ownFor(address);
    if (!own) throw new Error(`${address} has no OpenPGP key yet. Create one in Settings, under Encryption keys.`);
    return own.key;
  }

  /** Encrypts an entity to the recipients and the sender. Returns { type, body } for the outer message. */
  async encrypt(entity, { from, to, sign, boundary }) {
    const signer = this.#signer(from);
    const missing = await this.missing(to);
    if (missing.length) throw new Error(`No usable key for ${missing.join(', ')}. Import their public key, or turn off encryption.`);
    const armored = await (await library()).encrypt({
      message: await (await library()).createMessage({ binary: new Uint8Array(entity) }),
      encryptionKeys: [signer.toPublic(), ...to.map((a) => this.#publicFor(a))],
      signingKeys: sign ? signer : undefined,
    });
    return {
      type: `multipart/encrypted; protocol="application/pgp-encrypted";\r\n boundary="${boundary}"`,
      body: Buffer.from([
        `--${boundary}`, 'Content-Type: application/pgp-encrypted', 'Content-Description: PGP/MIME version identification', '', 'Version: 1', '',
        `--${boundary}`, 'Content-Type: application/octet-stream; name="encrypted.asc"', 'Content-Description: OpenPGP encrypted message', 'Content-Disposition: inline; filename="encrypted.asc"', '',
        armored.replace(/\r?\n/g, '\r\n').trimEnd(), '', `--${boundary}--`, '',
      ].join('\r\n'), 'latin1'),
    };
  }

  async sign(entity, { from, boundary }) {
    const signature = await (await library()).sign({ message: await (await library()).createMessage({ binary: new Uint8Array(entity) }), signingKeys: this.#signer(from), detached: true, format: 'object' });
    const hash = HASHES[signature.packets[0].hashAlgorithm];
    return {
      type: `multipart/signed; micalg="pgp-${hash}"; protocol="application/pgp-signature";\r\n boundary="${boundary}"`,
      body: Buffer.concat([
        Buffer.from(`--${boundary}\r\n`), entity,
        Buffer.from([
          '', `--${boundary}`, 'Content-Type: application/pgp-signature; name="signature.asc"', 'Content-Description: OpenPGP digital signature', 'Content-Disposition: attachment; filename="signature.asc"', '',
          signature.armor().replace(/\r?\n/g, '\r\n').trimEnd(), '', `--${boundary}--`, '',
        ].join('\r\n')),
      ]),
    };
  }

  /* ---------- Reading ---------- */

  async #judge(signatures) {
    if (!signatures.length) return null;
    let result = null;
    for (const s of signatures) {
      const known = [...this.#own, ...this.#contacts].find((k) => k.key.getKeys(s.keyID).length);
      if (!known) {
        result ??= { state: 'unknown', id: s.keyID.toHex().toUpperCase() };
        s.verified.catch(() => {});
        continue;
      }
      try {
        await s.verified;
        return { state: 'good', addresses: known.addresses, fingerprint: describe(known).fingerprint };
      } catch {
        result = { state: 'bad', addresses: known.addresses };
      }
    }
    return result;
  }

  get #verifiers() {
    return [...this.#contacts.map((k) => k.key), ...this.#own.map((k) => k.key.toPublic())];
  }

  async #decrypt(armoredMessage) {
    let message;
    try {
      message = await (await library()).readMessage({ armoredMessage });
    } catch {
      throw new Error('The encrypted part of this message is damaged.');
    }
    const wanted = message.getEncryptionKeyIDs();
    const mine = this.#own.filter((k) => wanted.some((id) => id.isWildcard() || k.key.getKeys(id).length));
    if (!mine.length) throw new Error('This message is encrypted for a key that is not on this computer. If you have the key, import it in Settings, under Encryption keys.');
    try {
      return await (await library()).decrypt({ message, decryptionKeys: mine.map((k) => k.key), verificationKeys: this.#verifiers, format: 'binary' });
    } catch {
      // OpenPGP.js also refuses messages without integrity protection, which blocks EFAIL-style tampering.
      throw new Error('This message could not be decrypted. It may have been damaged or altered on the way.');
    }
  }

  /**
   * Opens a raw message. Returns null when OpenPGP is not involved, otherwise
   * { encrypted, signature, error, entity } where entity is the protected content alone.
   * Anything outside the protected part is dropped, so it can never pass as signed or encrypted.
   */
  async open(source, depth = 0) {
    const { head, body } = split(source.toString('latin1'));
    const { type, boundary, protocol } = contentType(head);

    if (type === 'multipart/encrypted' && boundary && (!protocol || protocol === 'application/pgp-encrypted')) {
      const armor = parts(body, boundary).map(unwrap).find((p) => p.includes('-----BEGIN PGP MESSAGE-----'));
      return this.#opened(armor ?? '', depth);
    }

    if (type === 'multipart/signed' && boundary && protocol === 'application/pgp-signature') {
      const [signed, seal] = parts(body, boundary);
      const entity = Buffer.from(signed ?? '', 'latin1');
      const signature = await this.#check(signed ?? '', unwrap(seal ?? ''));
      return { encrypted: false, signature, entity };
    }

    if (type === 'text/plain') {
      const text = unwrap(`${head}\r\n\r\n${body}`).trim();
      if (/^-----BEGIN PGP MESSAGE-----[\s\S]*-----END PGP MESSAGE-----$/.test(text)) {
        const result = await this.#opened(text, 2);
        if (result.entity) result.entity = Buffer.concat([Buffer.from('Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n'), result.entity]);
        return result;
      }
      if (/^-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*-----END PGP SIGNATURE-----$/.test(text)) {
        try {
          const message = await (await library()).readCleartextMessage({ cleartextMessage: Buffer.from(text, 'latin1').toString('utf8') });
          const { data, signatures } = await (await library()).verify({ message, verificationKeys: this.#verifiers });
          return { encrypted: false, signature: await this.#judge(signatures), entity: Buffer.from(`Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${data}`) };
        } catch {
          return { encrypted: false, signature: { state: 'bad', addresses: [] }, entity: null };
        }
      }
    }
    return null;
  }

  async #opened(armor, depth) {
    try {
      const { data, signatures } = await this.#decrypt(armor);
      const entity = Buffer.from(data);
      const signature = await this.#judge(signatures);
      // Some programs sign first and wrap the signed message in encryption.
      const inner = depth < 2 && !signature ? await this.open(entity, depth + 1) : null;
      return inner?.entity ? { ...inner, encrypted: true } : { encrypted: true, signature, entity };
    } catch (err) {
      return { encrypted: true, signature: null, entity: null, error: err.message };
    }
  }

  async #check(signed, armoredSignature) {
    try {
      const signature = await (await library()).readSignature({ armoredSignature });
      const canonical = Buffer.from(signed.replace(/\r?\n/g, '\r\n'), 'latin1');
      const { signatures } = await (await library()).verify({ message: await (await library()).createMessage({ binary: new Uint8Array(canonical) }), signature, verificationKeys: this.#verifiers });
      return (await this.#judge(signatures)) ?? { state: 'bad', addresses: [] };
    } catch {
      return { state: 'bad', addresses: [] };
    }
  }
}
