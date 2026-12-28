import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MailAccount } from '../src/main/mail.js';
import { buildMessage } from '../src/main/outgoing.js';
import { Keyring } from '../src/main/pgp.js';
import { startServer } from './server.js';

const ME = 'me@example.test';
const ANA = 'ana@example.test';
const EVE = 'eve@example.test';
const account = (email, name) => ({ id: email, provider: 'custom', email, name });

async function ring(email, name) {
  const keyring = new Keyring();
  const key = await keyring.create({ name, email });
  return { keyring, key };
}
async function pair() {
  const me = await ring(ME, 'Me');
  const ana = await ring(ANA, 'Ana Ilić');
  await me.keyring.import(ana.keyring.publicKey(ana.key.id), [ME]);
  await ana.keyring.import(me.keyring.publicKey(me.key.id), [ANA]);
  return { me, ana };
}
/** Puts raw bytes in a mailbox and reads them through the normal path. */
async function receive(t, raw, keyring, user = ANA) {
  const server = await startServer({ user, password: 'p', raw: [raw] });
  const box = new MailAccount({ ...account(user), ...server.account }, 'p', keyring);
  t.after(() => { box.close(); server.close(); });
  const [item] = (await box.list({})).items;
  return { box, item, message: await box.read(item) };
}
const letter = { to: `Ana <${ANA}>`, subject: 'Tajni plan', text: 'Vidimo se u 8.\nFrom here on, čćžšđ  \n' };
const files = [{ filename: 'map.txt', content: Buffer.from('x marks the spot') }];

test('encrypts, hides the subject, and opens with a good signature', async (t) => {
  const { me, ana } = await pair();
  const { raw, copy } = await buildMessage(account(ME, 'Me'), letter, { pgp: { keyring: me.keyring, encrypt: true, sign: true }, attachments: files });
  for (const secret of ['Tajni', 'Vidimo', 'map.txt', 'x marks']) assert.ok(!raw.includes(secret), `${secret} must not leak`);
  const { item, message, box } = await receive(t, raw, ana.keyring);
  assert.equal(item.encrypted, true);
  assert.equal(item.subject, '...');
  assert.equal(message.subject, 'Tajni plan');
  assert.match(message.text, /Vidimo se u 8\.\nFrom here on, čćžšđ/);
  assert.equal(message.pgp.signature.state, 'good');
  assert.deepEqual(message.attachments.map((a) => [a.name, a.key]), [['map.txt', false], [`${ME}.asc`, true]]);
  assert.equal((await box.attachment(item, 0)).content.toString(), 'x marks the spot');
  // The sender can still read the Sent copy.
  assert.equal((await receive(t, copy, me.keyring, ME)).message.subject, 'Tajni plan');
});

test('explains a message it has no key for', async (t) => {
  const { me } = await pair();
  const { raw } = await buildMessage(account(ME, 'Me'), letter, { pgp: { keyring: me.keyring, encrypt: true, sign: true } });
  const { message } = await receive(t, raw, new Keyring());
  assert.match(message.pgp.error, /not on this computer/);
  assert.equal(message.text, '');
});

test('refuses to encrypt without a key for everyone, or with Bcc', async () => {
  const { me } = await pair();
  const pgp = { keyring: me.keyring, encrypt: true, sign: true };
  await assert.rejects(buildMessage(account(ME), { ...letter, cc: EVE }, { pgp }), /No usable key for eve@/);
  await assert.rejects(buildMessage(account(ME), { ...letter, bcc: ANA }, { pgp }), /Bcc would not stay hidden/);
});

test('an encrypted draft opens only for its author', async (t) => {
  const { me, ana } = await pair();
  const { copy } = await buildMessage(account(ME), { ...letter, to: EVE }, { pgp: { keyring: me.keyring, encrypt: true }, lenient: true });
  assert.equal((await receive(t, copy, me.keyring, ME)).message.subject, 'Tajni plan');
  assert.ok((await receive(t, copy, ana.keyring)).message.pgp.error);
});

test('signed mail: good, altered, unknown signer, wrong sender, added content', async (t) => {
  const { me, ana } = await pair();
  const { raw } = await buildMessage(account(ME, 'Me'), letter, { pgp: { keyring: me.keyring, sign: true }, attachments: files });
  const state = async (bytes, keyring = ana.keyring) => (await receive(t, bytes, keyring)).message.pgp.signature?.state;
  const swap = (a, b) => Buffer.from(raw.toString('latin1').replace(a, b), 'latin1');
  assert.equal(await state(raw), 'good');
  const eml = await buildMessage(account(ME, 'Me'), letter, { pgp: { keyring: me.keyring, sign: true }, attachments: [{ filename: 'old.eml', content: Buffer.from('Subject: x\n\nčć  \nFrom y\n') }] });
  for (const bytes of [raw, eml.raw]) {
    // Nothing left that a server may rewrite: bare LF, trailing spaces, "From " lines, 8-bit bytes, long lines.
    assert.doesNotMatch(bytes.toString('latin1'), /(?<!\r)\n|[ \t]\r\n|^From |[^\x00-\x7f]|[^\r\n]{999}/m);
    assert.equal(await state(bytes), 'good');
  }
  assert.equal(await state(swap('Vidimo se u 8', 'Vidimo se u 9')), 'bad');
  assert.equal(await state(raw, new Keyring()), 'unknown');
  assert.equal(await state(swap(`From: Me <${ME}>`, `From: Me <${EVE}>`)), 'other');
  const boundary = raw.toString('latin1').match(/boundary="(drift-[^"]+)"/)[1];
  const { message } = await receive(t, swap(`--${boundary}--`, `--${boundary}\r\nContent-Type: text/html\r\n\r\n<b>send money</b>\r\n--${boundary}--`), ana.keyring);
  assert.doesNotMatch(`${message.html}${message.text}`, /send money/);
});

test('keys: survives saving, locked backup, and never swaps a contact key', async () => {
  let saved;
  const keyring = new Keyring((keys) => { saved = keys; });
  const key = await keyring.create({ name: 'Me', email: ME });
  const backup = await keyring.backup(key.id, 'long passphrase');
  await assert.rejects(keyring.backup(key.id, 'short'), /at least 8/);
  const again = new Keyring();
  await again.load(saved);
  assert.equal(again.list().own[0].id, key.id);

  const fresh = new Keyring();
  assert.deepEqual(await fresh.import(backup, [ME]), { locked: true });
  await assert.rejects(fresh.unlock('wrong'), /does not open/);
  assert.equal((await fresh.unlock('long passphrase')).id, key.id);
  await assert.rejects(fresh.import(await ring(ANA).then((a) => a.keyring.backup(a.key.id, 'long passphrase')), [ME]).then(() => fresh.unlock('long passphrase')), /not one of your accounts/);

  const [one, two] = [await ring(ANA), await ring(ANA)];
  await fresh.import(one.keyring.publicKey(one.key.id), [ME]);
  await assert.rejects(fresh.import(two.keyring.publicKey(two.key.id), [ME]), /different key is already saved/);
  await assert.rejects(fresh.import('hello', [ME]), /does not contain/);
});

test('works both ways with GnuPG', async (t) => {
  // A throwaway GnuPG home; the user's own keyring is never touched.
  const home = mkdtempSync(join(tmpdir(), 'drift-gpg-'));
  const gpg = (args, input) => execFileSync('gpg', ['--homedir', '.', '--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase', '', '--trust-model', 'always', ...args], { input, cwd: home, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    gpg(['--version']);
  } catch {
    t.skip('GnuPG is not installed');
    return;
  }
  t.after(() => {
    try { execFileSync('gpgconf', ['--homedir', '.', '--kill', 'all'], { cwd: home }); } catch { /* agent already gone */ }
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const me = await ring(ME, 'Me');
  gpg(['--quick-gen-key', `Ana <${ANA}>`, 'default', 'default', 'never']);
  gpg(['--import'], me.keyring.publicKey(me.key.id));
  await me.keyring.import(gpg(['--armor', '--export', ANA]), [ME]);

  const pgp = { keyring: me.keyring, sign: true };
  const sealed = (await buildMessage(account(ME, 'Me'), letter, { pgp: { ...pgp, encrypt: true } })).raw.toString('latin1');
  writeFileSync(join(home, 'in.asc'), sealed.match(/-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/)[0]);
  const plain = gpg(['--status-fd', '1', '--decrypt', 'in.asc']).toString();
  assert.match(plain, /GOODSIG/);
  assert.match(plain, /Subject: Tajni plan/);

  const signed = (await buildMessage(account(ME, 'Me'), letter, { pgp })).raw.toString('latin1');
  const boundary = signed.match(/boundary="(drift-[^"]+)"/)[1];
  const [, body, seal] = signed.split(`--${boundary}`);
  writeFileSync(join(home, 'body'), Buffer.from(body.slice(2, -2), 'latin1'));
  writeFileSync(join(home, 'body.asc'), seal.slice(seal.indexOf('-----BEGIN')));
  assert.match(gpg(['--status-fd', '1', '--verify', 'body.asc', 'body']).toString(), /GOODSIG/);

  const armor = gpg(['--armor', '--sign', '--encrypt', '-r', ME], 'Content-Type: text/plain; charset=utf-8\r\n\r\nZdravo iz GnuPG').toString().replace(/\r?\n/g, '\r\n');
  const incoming = [`From: Ana <${ANA}>`, `To: ${ME}`, 'Subject: ...', 'MIME-Version: 1.0', 'Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary=xx', '', '--xx', 'Content-Type: application/pgp-encrypted', '', 'Version: 1', '', '--xx', 'Content-Type: application/octet-stream', '', armor, '--xx--', ''].join('\r\n');
  const { message } = await receive(t, Buffer.from(incoming), me.keyring, ME);
  assert.equal(message.text.trim(), 'Zdravo iz GnuPG');
  assert.equal(message.pgp.signature.state, 'good');

  const inline = `From: Ana <${ANA}>\r\nTo: ${ME}\r\nSubject: Inline\r\nContent-Type: text/plain\r\n\r\n${gpg(['--armor', '--encrypt', '-r', ME], 'staro ali radi').toString().replace(/\r?\n/g, '\r\n')}`;
  assert.equal((await receive(t, Buffer.from(inline), me.keyring, ME)).message.text.trim(), 'staro ali radi');
});
