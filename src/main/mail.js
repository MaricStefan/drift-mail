// One MailAccount per mailbox. No Electron imports, so tests can drive it directly.
import { EventEmitter } from 'node:events';
import { ImapFlow } from 'imapflow';
import libqp from 'libqp';
import iconv from 'iconv-lite';
import { viewable } from './preview.js';

// Large libraries, loaded when the first message is opened or sent.
const simpleParser = async (...args) => (await import('mailparser')).simpleParser(...args);
const PAGE = 40;
const KEEP_BYTES = 8 * 1024 * 1024; // opened messages kept in memory, besides the latest one
const SNIPPET_BYTES = 2000;
const ROLE_FLAG = { sent: '\\Sent', drafts: '\\Drafts', trash: '\\Trash', junk: '\\Junk', archive: '\\Archive', starred: '\\Flagged' };
const FLAG_NAME = { seen: '\\Seen', starred: '\\Flagged', answered: '\\Answered' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function walk(node, visit) {
  if (!node) return;
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
}

function describeParts(structure) {
  let text = null;
  let html = null;
  let attachments = false;
  const encrypted = structure?.type === 'multipart/encrypted';
  walk(structure, (n) => {
    if (/^application\/pgp-/.test(n.type)) return;
    if (n.disposition === 'attachment') attachments = true;
    else if (n.type === 'text/plain') text ??= n;
    else if (n.type === 'text/html') html ??= n;
  });
  return encrypted ? { preview: null, attachments: false, encrypted } : { preview: text ?? html, attachments, encrypted };
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", zwnj: '', zwj: '', shy: '', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };

/** Packs UIDs into IMAP ranges, split so that no single command grows too long. */
export function uidSets(uids, limit = 900) {
  const sorted = [...new Set(uids.map(Number))].sort((a, b) => a - b);
  if (!sorted.length || sorted.some((u) => !Number.isInteger(u) || u < 1)) throw new Error('No messages were given.');
  const ranges = [];
  for (const uid of sorted) {
    const last = ranges.at(-1);
    if (last && last[1] === uid - 1) last[1] = uid;
    else ranges.push([uid, uid]);
  }
  const sets = [''];
  for (const [a, b] of ranges) {
    const text = a === b ? String(a) : `${a}:${b}`;
    if (sets.at(-1).length + text.length + 1 > limit) sets.push('');
    sets[sets.length - 1] += (sets.at(-1) ? ',' : '') + text;
  }
  return sets;
}

export function snippetOf(buffer, node) {
  if (!buffer?.length) return '';
  let bytes = buffer;
  const encoding = (node.encoding ?? '').toLowerCase();
  if (encoding === 'base64') {
    const clean = buffer.toString('latin1').replace(/[^A-Za-z0-9+/]/g, '');
    bytes = Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), 'base64');
  } else if (encoding === 'quoted-printable') {
    bytes = libqp.decode(buffer.toString('latin1').replace(/=[0-9A-F]?$/i, ''));
  }
  const charset = node.parameters?.charset ?? 'utf-8';
  let text = iconv.decode(bytes, iconv.encodingExists(charset) ? charset : 'utf-8');
  if (node.type === 'text/html') {
    text = text
      .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
      .replace(/<(style|script|title|head)\b[\s\S]*?(<\/\1>|$)/gi, ' ')
      .replace(/<[^>]*(>|$)/g, ' ')
      .replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name) => {
        if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
        const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      });
  }
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\u200b-\u200f\u034f\u00ad\ufeff\ufffd]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/** Turns library errors into something a person can act on. */
export function friendly(err, account) {
  if (err?.plain) return err;
  if ((err?.authenticationFailed || err?.code === 'EAUTH') && account.auth === 'google') return new Error('Google needs you to sign in again.');
  const text = String(err?.responseText ?? err?.response ?? err?.message ?? err);
  if (err?.authenticationFailed || err?.code === 'EAUTH') {
    return new Error(account.provider === 'custom'
      ? 'The server refused this username or password.'
      : 'Sign-in was refused. Check that you used an app password, not your normal one.');
  }
  if (err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN') return new Error('Could not find the mail server. Check the server name and your connection.');
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'ESOCKET', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'NoConnection'].includes(err?.code)) {
    return new Error(`Could not reach the mail server (${text.slice(0, 120)}).`);
  }
  return new Error(text.slice(0, 200) || 'The mail server returned an error.');
}

/** The secret is a password, or an object that hands out tokens. */
export class MailAccount extends EventEmitter {
  #secret;
  #client = null;
  #connecting = null;
  #watcher = null;
  #closed = false;
  #boxes = null;
  #parsed = new Map();
  #sizes = new Map(); // bytes of each opened message
  #returning = Promise.resolve();
  #returned = new Set(); // UIDs this app moved into INBOX, which are not new mail

  #keyring;

  constructor(account, secret, keyring = null) {
    super();
    this.#keyring = keyring;
    this.account = account;
    this.#secret = secret;
  }

  get id() { return this.account.id; }

  async #auth(user) {
    return typeof this.#secret === 'string' ? { user, pass: this.#secret } : { user, accessToken: await this.#secret.get() };
  }

  async #newClient() {
    const { imap, user } = this.account;
    const client = new ImapFlow({
      host: imap.host,
      port: imap.port,
      secure: imap.security === 'tls',
      doSTARTTLS: imap.security === 'starttls' ? true : imap.security === 'none' ? false : undefined,
      auth: await this.#auth(user),
      clientInfo: { name: 'Drift Mail' },
      logger: false,
      maxIdleTime: 5 * 60 * 1000,
      connectionTimeout: 20000,
    });
    client.on('error', () => client.close());
    return client;
  }

  /** Connects a new client. A refused token is renewed once, since it can be withdrawn before it runs out. */
  async #open(created = () => {}) {
    for (let again = false; ; again = true) {
      const client = await this.#newClient();
      if (this.#closed) throw new Error('This account was removed.');
      created(client);
      try {
        await client.connect();
        return client;
      } catch (err) {
        client.close();
        if (!err.authenticationFailed || again || typeof this.#secret === 'string') throw err;
        this.#secret.drop();
      }
    }
  }

  async #transport() {
    const { smtp, user, email, provider } = this.account;
    // iCloud may sign in to IMAP with a short name, but SMTP wants the address.
    const auth = await this.#auth(provider === 'icloud' ? email : user);
    const { default: nodemailer } = await import('nodemailer');
    return nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.security === 'tls',
      requireTLS: smtp.security === 'starttls',
      ignoreTLS: smtp.security === 'none',
      auth: auth.accessToken ? { type: 'OAuth2', ...auth } : auth,
      connectionTimeout: 20000,
    });
  }

  /** Signs in to both servers so a bad setup fails while the form is open. */
  async verify() {
    try {
      await this.#connect();
    } catch (err) {
      // Some iCloud mailboxes only accept the part before the @ for IMAP.
      if (err.authenticationFailed && this.account.provider === 'icloud' && this.account.user.includes('@')) {
        this.account.user = this.account.user.split('@')[0];
        await this.#connect();
      } else throw err;
    }
    const transport = await this.#transport();
    try {
      await transport.verify();
    } finally {
      transport.close();
    }
  }

  async #connect() {
    if (this.#closed) throw new Error('This account was removed.');
    if (this.#client?.usable) return this.#client;
    this.#connecting ??= (async () => {
      const client = await this.#open();
      this.#client = client;
      return client;
    })().finally(() => { this.#connecting = null; });
    return this.#connecting;
  }

  /** Runs a job, reconnecting once if a stale connection dropped underneath it. */
  async #run(job, { retry = true } = {}) {
    const client = await this.#connect();
    try {
      return await job(client);
    } catch (err) {
      if (!retry || client.usable || this.#closed) throw err;
      return job(await this.#connect());
    }
  }

  async #inBox(path, job, options) {
    return this.#run(async (client) => {
      const lock = await client.getMailboxLock(path);
      try {
        return await job(client);
      } finally {
        lock.release();
      }
    }, options);
  }

  async folders(refresh = false) {
    if (!this.#boxes || refresh) {
      this.#boxes = await this.#run(async (client) => (await client.list()).filter((b) => !b.flags?.has('\\Noselect') && !b.flags?.has('\\NonExistent')));
    }
    return this.#boxes.map((b) => ({ path: b.path, name: b.name, use: b.specialUse ?? null }));
  }

  /** Finds the folder playing a role; Gmail's archive is its All Mail folder. */
  async pathFor(role, { create = false } = {}) {
    if (role === 'inbox') return 'INBOX';
    const boxes = await this.folders();
    const match = boxes.find((b) => b.use === ROLE_FLAG[role]) ?? (role === 'archive' ? boxes.find((b) => b.use === '\\All') : null);
    if (match) return match.path;
    if (!create) return null;
    const name = { archive: 'Archive', trash: 'Trash', sent: 'Sent', drafts: 'Drafts', junk: 'Junk' }[role];
    const same = boxes.find((b) => b.name.toLowerCase() === name.toLowerCase());
    if (same) return same.path;
    const made = await this.#run((client) => client.mailboxCreate(name));
    await this.folders(true);
    return made.path;
  }

  async unread() {
    // STATUS on the selected mailbox is unreliable, so search when INBOX is open.
    return this.#inBox('INBOX', async (client) => ((await client.search({ seen: false }, { uid: true })) || []).length);
  }

  /** Finds the folder behind a view, plus any filter the view needs. */
  async #place(role, path) {
    const box = path ?? (await this.pathFor(role));
    return !box && role === 'starred' ? { box: 'INBOX', filter: { flagged: true } } : { box, filter: {} };
  }

  #match(client, filter, text) {
    if (!text) return;
    if (client.capabilities.has('X-GM-EXT-1')) filter.gmraw = text;
    else filter.or = [{ subject: text }, { from: text }, { to: text }, { body: text }];
  }

  /** Every message in a view, not only the loaded ones. */
  async all({ role = 'inbox', path, query = '', unseen = false }) {
    const { box, filter } = await this.#place(role, path);
    if (!box) return { path: null, uids: [] };
    return this.#inBox(box, async (client) => {
      this.#match(client, filter, query.trim());
      if (unseen) filter.seen = false;
      if (!Object.keys(filter).length) filter.all = true;
      return { path: box, uids: (await client.search(filter, { uid: true })) || [] };
    });
  }

  /** Lists one page, newest first. Pass the returned cursor back for the next page. */
  async list({ role = 'inbox', path, query = '', cursor = null }) {
    const { box, filter } = await this.#place(role, path);
    if (!box) return { items: [], cursor: null };

    return this.#inBox(box, async (client) => {
      // An already open mailbox only learns about new mail when it talks to the server.
      if (cursor === null) await client.noop();
      const total = client.mailbox.exists;
      if (!total) return { items: [], cursor: null };
      let range;
      let next = null;
      const text = query.trim();
      const byUid = Boolean(text) || filter.flagged;
      if (byUid) {
        this.#match(client, filter, text);
        const uids = ((await client.search(filter, { uid: true })) || []).sort((a, b) => b - a).filter((uid) => cursor === null || uid < cursor);
        if (!uids.length) return { items: [], cursor: null };
        const page = uids.slice(0, PAGE);
        range = page.join(',');
        if (uids.length > PAGE) next = page.at(-1);
      } else {
        const end = Math.min(cursor ?? total, total);
        const start = Math.max(1, end - PAGE + 1);
        range = `${start}:${end}`;
        if (start > 1) next = start - 1;
      }
      const items = await this.#fetchItems(client, range, box, byUid);
      return { items, cursor: next };
    });
  }

  async #fetchItems(client, range, path, uid) {
    const messages = await client.fetchAll(range, { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true }, { uid });
    const groups = new Map();
    const items = messages.filter((m) => m.envelope).map((m) => {
      const { preview, attachments, encrypted } = describeParts(m.bodyStructure);
      if (preview) {
        const key = preview.part ?? '1';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ uid: m.uid, node: preview });
      }
      const people = (list) => (list ?? []).map((a) => ({ name: a.name || '', address: a.address || '' }));
      return {
        accountId: this.id,
        path,
        uid: m.uid,
        subject: m.envelope.subject || '',
        from: people(m.envelope.from)[0] ?? { name: '', address: '' },
        to: people(m.envelope.to),
        date: new Date(m.internalDate ?? m.envelope.date ?? 0).getTime(),
        seen: m.flags.has('\\Seen'),
        starred: m.flags.has('\\Flagged'),
        answered: m.flags.has('\\Answered'),
        attachments,
        encrypted,
        snippet: '',
      };
    });
    const byUid = new Map(items.map((i) => [i.uid, i]));
    for (const [key, entries] of groups) {
      const nodes = new Map(entries.map((e) => [e.uid, e.node]));
      const parts = await client.fetchAll(entries.map((e) => e.uid).join(','), { uid: true, bodyParts: [{ key, start: 0, maxLength: SNIPPET_BYTES }] }, { uid: true });
      for (const m of parts) {
        const node = nodes.get(m.uid);
        const body = m.bodyParts && [...m.bodyParts.values()][0];
        if (node && body) byUid.get(m.uid).snippet = snippetOf(body, node);
      }
    }
    return items;
  }

  async #parse(path, uid) {
    const key = `${path}\n${uid}`;
    if (this.#parsed.has(key)) return this.#parsed.get(key);
    const source = await this.#inBox(path, async (client) => {
      const message = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!message?.source) throw new Error('This message is no longer on the server.');
      return message.source;
    });
    let parsed = await simpleParser(source, { skipTextToHtml: true });
    const opened = await this.#keyring?.open(source);
    if (opened) {
      // From here on only the protected content counts, plus the outer addressing.
      const inner = opened.entity ? await simpleParser(opened.entity, { skipTextToHtml: true }) : { attachments: [] };
      const { encrypted, error = null } = opened;
      let { signature } = opened;
      const sender = parsed.from?.value?.[0]?.address?.toLowerCase();
      if (signature?.state === 'good' && !signature.addresses.includes(sender)) signature = { ...signature, state: 'other' };
      parsed = { ...parsed, html: inner.html, text: inner.text, attachments: inner.attachments, subject: (encrypted && inner.subject) || parsed.subject, pgp: { encrypted, signature, error } };
    }
    this.#parsed.set(key, parsed);
    this.#sizes.set(key, source.length);
    // The oldest go first. The latest always stays, however large, for its attachments.
    let total = [...this.#sizes.values()].reduce((sum, n) => sum + n, 0);
    for (const old of this.#parsed.keys()) {
      if (old === key || (total <= KEEP_BYTES && this.#parsed.size <= 12)) break;
      total -= this.#sizes.get(old);
      this.#parsed.delete(old);
      this.#sizes.delete(old);
    }
    return parsed;
  }

  /** Drops opened messages, so they are read again with the current keys. */
  forget() {
    this.#parsed.clear();
    this.#sizes.clear();
  }

  async read({ path, uid }) {
    const m = await this.#parse(path, uid);
    const people = (field) => [].concat(field ?? []).flatMap((f) => f.value).flatMap((a) => a.group ?? [a]).map((a) => ({ name: a.name || '', address: a.address || '' }));
    return {
      subject: m.subject ?? '',
      from: people(m.from)[0] ?? { name: '', address: '' },
      replyTo: people(m.replyTo),
      to: people(m.to),
      cc: people(m.cc),
      bcc: people(m.bcc),
      date: m.date?.getTime() ?? null,
      messageId: m.messageId ?? null,
      references: [].concat(m.references ?? []),
      inReplyTo: m.inReplyTo ?? null,
      pgp: m.pgp ?? null,
      html: m.html || null,
      text: m.text ?? '',
      attachments: m.attachments.map((a, index) => ({ index, name: a.filename || 'attachment', size: a.size, type: a.contentType, view: viewable(a)?.kind ?? null, inline: Boolean(a.related), key: a.contentType === 'application/pgp-keys' || (/\.(asc|gpg|pgp|key)$/i.test(a.filename ?? '') && /BEGIN PGP PUBLIC KEY BLOCK/.test(a.content.subarray(0, 200).toString('latin1'))) })).filter((a) => !a.inline && a.type !== 'application/pgp-signature'),
    };
  }

  async attachment({ path, uid }, index) {
    const found = (await this.#parse(path, uid)).attachments[index];
    if (!found) throw new Error('That attachment is missing.');
    return { filename: found.filename || 'attachment', content: found.content, contentType: found.contentType };
  }

  // These take { path, uid } for one message or { path, uids } for many.

  async setFlag({ path, uid, uids = [uid] }, flag, on) {
    const name = FLAG_NAME[flag];
    if (!name) throw new Error('Unknown flag.');
    const sets = uidSets(uids);
    await this.#inBox(path, async (client) => {
      for (const set of sets) {
        if (!(await client[on ? 'messageFlagsAdd' : 'messageFlagsRemove'](set, [name], { uid: true }))) throw new Error('The server did not save that change.');
      }
    });
  }

  /** Moves messages and returns where they landed, so the move can be undone. */
  async move({ path, uid, uids = [uid] }, { role, to }) {
    const target = to ?? (await this.pathFor(role, { create: true }));
    if (target === path) throw new Error('The message is already in that folder.');
    const sets = uidSets(uids);
    const moving = this.#inBox(path, async (client) => {
      const landed = [];
      for (const set of sets) {
        const result = await client.messageMove(set, target, { uid: true });
        if (!result) throw new Error('The server did not move the message.');
        for (const now of result.uidMap?.values() ?? []) {
          landed.push(now);
          if (target === 'INBOX') this.#returned.add(now);
        }
      }
      return { path: target, uid: landed[0] ?? null, uids: landed };
    }, { retry: false });
    if (target === 'INBOX') this.#returning = moving.catch(() => {});
    return moving;
  }

  async destroy({ path, uid, uids = [uid] }) {
    const sets = uidSets(uids);
    await this.#inBox(path, async (client) => {
      for (const set of sets) {
        if (!(await client.messageDelete(set, { uid: true }))) throw new Error('The server did not delete the message.');
      }
    }, { retry: false });
  }

  async append(role, raw, flags) {
    const path = await this.pathFor(role, { create: true });
    const result = await this.#run((client) => client.append(path, raw, flags), { retry: false });
    if (!result) throw new Error('The server did not save the message.');
    return { accountId: this.id, path, uid: result.uid ?? null };
  }

  async deliver({ envelope, raw, copy, messageId }) {
    const send = async () => {
      const transport = await this.#transport();
      try {
        await transport.sendMail({ envelope, raw });
      } finally {
        transport.close();
      }
    };
    try {
      await send();
    } catch (err) {
      // A token refused at sign-in means nothing was sent yet, so a new one may try again.
      if (err.code !== 'EAUTH' || typeof this.#secret === 'string') throw err;
      this.#secret.drop();
      await send();
    }
    // Some providers file sent mail themselves. Only add a copy if none shows up.
    const sent = await this.pathFor('sent', { create: true });
    if (this.account.provider !== 'custom') await sleep(2500);
    const present = await this.#inBox(sent, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).length > 0);
    if (!present) await this.append('sent', copy, ['\\Seen']);
  }

  /**
   * Keeps a second connection idling on INBOX and emits 'mail' and 'changed'.
   * since is the place reached last time, { validity, uid, fresh }. Unread mail after it, and the mail that was
   * still new then, is emitted as 'missed'. 'place' tells how far this account has got.
   */
  async watch(since = null) {
    let wait = 2000;
    let lastUid = null;
    while (!this.#closed) {
      let client = null;
      try {
        client = await this.#open((made) => { this.#watcher = made; });
        const gone = new Promise((resolve) => { client.once('close', resolve); });
        const box = await client.mailboxOpen('INBOX', { readOnly: true });
        this.emit('online');
        wait = 2000;
        let checking = Promise.resolve();
        const check = async () => {
          await this.#returning;
          const arrived = (await this.#fetchItems(client, `${lastUid + 1}:*`, 'INBOX', true)).filter((i) => i.uid > lastUid);
          if (!arrived.length) return;
          lastUid = Math.max(...arrived.map((i) => i.uid));
          const fresh = arrived.filter((i) => !this.#returned.delete(i.uid));
          if (fresh.length) this.emit('mail', fresh);
          else this.emit('changed');
          place();
        };
        const queue = () => { checking = checking.then(check).catch(() => {}); };
        client.on('exists', (e) => { if (e.count > e.prevCount) queue(); });
        client.on('expunge', () => this.emit('changed'));
        client.on('flags', () => this.emit('changed'));
        const place = () => this.emit('place', { validity: String(box.uidValidity), uid: lastUid });
        if (lastUid === null) {
          const last = box.uidNext - 1;
          // The server renumbers a mailbox by changing its validity, and then old numbers mean nothing.
          if (since?.validity === String(box.uidValidity)) {
            const later = since.uid < last ? (await client.search({ uid: `${since.uid + 1}:${last}`, seen: false }, { uid: true })) || [] : [];
            const missed = [...new Set([...since.fresh, ...later])];
            if (missed.length) this.emit('missed', missed);
          }
          lastUid = last;
          place();
          queue(); // Anything that arrived during the search.
        } else queue(); // Catch up on anything that arrived while offline.
        while (client.usable && !this.#closed) {
          await checking;
          await Promise.race([client.idle(), gone]);
        }
      } catch (err) {
        client?.close();
        if (this.#closed) return;
        const refused = Boolean(err.authenticationFailed || err.refused);
        this.emit('offline', friendly(err, this.account).message, refused);
        if (refused) return;
      }
      if (this.#closed) return;
      await sleep(wait);
      wait = Math.min(wait * 2, 120000);
    }
  }

  close() {
    this.#closed = true;
    this.#client?.close();
    this.#watcher?.close();
  }
}
