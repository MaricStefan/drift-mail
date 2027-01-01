import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { MailAccount, friendly, uidSets } from '../src/main/mail.js';
import { buildMessage, parseRecipients } from '../src/main/outgoing.js';
import { buildAccount } from '../src/main/providers.js';
import { parseAutoconfig } from '../src/main/discover.js';
import { mismatch } from '../src/renderer/links.js';
import { startServer } from './server.js';

const from = { name: 'Ana Ilić', address: 'ana@example.test' };
const day = (n) => new Date(Date.UTC(2026, 10, 1) + n * 3600e3);

async function setup(t, messages) {
  const server = await startServer({ user: 'me@example.test', password: 'test-pass', messages, folders: ['Receipts'] });
  const box = new MailAccount({ id: 'a', provider: 'custom', name: 'Me', ...server.account }, 'test-pass');
  t.after(() => { box.close(); server.close(); });
  return { server, box };
}

const bulk = (n) => Array.from({ length: n }, (_, i) => ({ from, to: 'me@example.test', subject: `Message ${i + 1}`, text: `Body čćž ${i + 1}`, date: day(i), flags: i % 2 ? ['\\Seen'] : [] }));

test('signs in, and explains a wrong password', async (t) => {
  const { server, box } = await setup(t, []);
  await box.verify();
  const wrong = new MailAccount({ ...box.account, ...server.account }, 'nope');
  t.after(() => wrong.close());
  const err = await wrong.verify().then(() => null, (e) => e);
  assert.match(friendly(err, box.account).message, /refused this username or password/);
});

test('lists an empty inbox and pages through a full one', async (t) => {
  const empty = await setup(t, []);
  assert.deepEqual(await empty.box.list({}), { items: [], cursor: null });
  const { box } = await setup(t, bulk(95));
  const seen = new Set();
  let cursor = null;
  let pages = 0;
  do {
    const page = await box.list({ cursor });
    page.items.forEach((i) => seen.add(i.uid));
    cursor = page.cursor;
    pages += 1;
  } while (cursor);
  assert.equal(seen.size, 95);
  assert.equal(pages, 3);
  assert.equal(await box.unread(), 48);
});

test('decodes snippets, bodies and attachments', async (t) => {
  const { box } = await setup(t, [
    { from, to: 'me@example.test', subject: 'Šta ima', html: '<style>p{color:red}</style><p>Zdravo &amp; dobrodošli</p>', date: day(1) },
    { from, to: 'me@example.test', subject: 'Files', text: 'See attached', attachments: [{ filename: 'plan.txt', content: 'the plan' }], date: day(2) },
  ]);
  const { items } = await box.list({});
  const [html, file] = items.sort((a, b) => a.uid - b.uid);
  assert.equal(html.subject, 'Šta ima');
  assert.equal(html.from.name, 'Ana Ilić');
  assert.equal(html.snippet, 'Zdravo & dobrodošli');
  assert.equal(file.snippet, 'See attached');
  assert.equal(file.attachments, true);
  const full = await box.read(file);
  assert.equal(full.attachments[0].name, 'plan.txt');
  assert.equal((await box.attachment(file, 0)).content.toString(), 'the plan');
});

test('flags, moves, undoes a move, searches and deletes', async (t) => {
  const { box } = await setup(t, bulk(5));
  const { items } = await box.list({});
  const ref = items.find((i) => i.subject === 'Message 3');
  await box.setFlag(ref, 'starred', true);
  assert.deepEqual((await box.list({ role: 'starred' })).items.map((i) => i.uid), [ref.uid]);
  const moved = await box.move(ref, { role: 'archive' });
  assert.equal(moved.path, 'Archive');
  assert.ok(moved.uid);
  assert.equal((await box.list({})).items.length, 4);
  await box.move(moved, { to: 'INBOX' });
  assert.equal((await box.list({})).items.length, 5);
  const hits = (await box.list({ query: 'message 4' })).items;
  assert.deepEqual(hits.map((i) => i.subject), ['Message 4']);
  await box.destroy(hits[0]);
  assert.equal((await box.list({})).items.length, 4);
});

test('sends a reply with threading, hides Bcc and files one Sent copy', async (t) => {
  const { server, box } = await setup(t, [{ from, to: 'me@example.test', subject: 'Lunch', text: 'Noon?', messageId: '<orig@example.test>', date: day(1) }]);
  const [item] = (await box.list({})).items;
  const original = await box.read(item);
  const message = await buildMessage(box.account, { to: 'Ana <ana@example.test>', bcc: 'hidden@example.test', subject: 'Re: Lunch', text: 'Yes <b>' }, { original, mode: 'reply' });
  await box.deliver(message);
  assert.equal(server.received.length, 1);
  const [{ raw, to }] = server.received;
  assert.deepEqual(to, ['ana@example.test', 'hidden@example.test']);
  assert.match(raw, /In-Reply-To: <orig@example.test>/);
  assert.match(raw, /> Noon\?/);
  assert.match(raw.replace(/=\r\n/g, ''), /Yes &lt;b&gt;/);
  assert.doesNotMatch(raw, /hidden@example\.test/);
  assert.equal((await box.list({ role: 'sent' })).items.length, 1);
});

test('announces new mail while idling', async (t) => {
  const { server, box } = await setup(t, bulk(2));
  const online = once(box, 'online');
  box.watch();
  await online;
  await new Promise((r) => setTimeout(r, 300));
  const [item] = (await box.list({})).items;
  const quiet = [];
  box.on('mail', (m) => quiet.push(...m));
  await box.move(await box.move(item, { role: 'archive' }), { to: 'INBOX' });
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(quiet, [], 'undoing a move is not new mail');
  const arrival = once(box, 'mail', { signal: AbortSignal.timeout(5000) });
  await server.deliver({ from, to: 'me@example.test', subject: 'Ping', text: 'hi' });
  const [items] = await arrival;
  assert.deepEqual(items.map((i) => i.subject), ['Ping']);
  assert.ok((await box.list({})).items.some((i) => i.subject === 'Ping'));
});

test('finds mail that came while Stemail was closed', async (t) => {
  const { server, box } = await setup(t, bulk(3));
  const arrived = async (since) => {
    const again = new MailAccount(box.account, 'test-pass');
    const missed = [];
    const told = [];
    again.on('missed', (uids) => missed.push(...uids));
    again.on('mail', (m) => told.push(...m));
    const placed = once(again, 'place', { signal: AbortSignal.timeout(5000) });
    again.watch(since);
    const [place] = await placed;
    await new Promise((r) => setTimeout(r, 200));
    again.close();
    assert.deepEqual(told, [], 'no notification for old mail');
    return { missed, place };
  };
  const first = await arrived(null);
  assert.deepEqual(first.missed, [], 'mail from before the first start is not new');
  await server.deliver({ from, to: 'me@example.test', subject: 'Overnight', text: 'hi' });
  await server.deliver({ from, to: 'me@example.test', subject: 'Read on the phone', text: 'hi' });
  const items = (await box.list({})).items;
  const uid = (subject) => items.find((i) => i.subject === subject).uid;
  await box.setFlag({ path: 'INBOX', uid: uid('Read on the phone') }, 'seen', true);
  const old = Math.min(...items.map((i) => i.uid));
  const second = await arrived({ ...first.place, fresh: [old] });
  assert.deepEqual(second.missed, [old, uid('Overnight')], 'what was still new, and what came since');
  assert.deepEqual((await arrived({ ...second.place, fresh: [] })).missed, []);
  assert.deepEqual((await arrived({ ...first.place, validity: 'other', fresh: [old] })).missed, [], 'a renumbered mailbox starts over');
});

test('rejects bad recipients and unsafe servers', () => {
  assert.throws(() => parseRecipients('Ana', 'To'), /not an email address/);
  assert.equal(parseRecipients('a@b.co; c@d.co', 'To').length, 2);
  const server = (security) => ({ host: 'mail.example.com', port: 993, security });
  assert.throws(() => buildAccount({ provider: 'custom', email: 'a@b.co', imap: server('none'), smtp: server('tls') }), /only allowed for a server on this computer/);
});

test('spots links that name one site and open another', () => {
  assert.deepEqual(mismatch('www.bank.com/login', 'https://evil.example/x'), { shown: 'bank.com', real: 'evil.example' });
  assert.equal(mismatch('https://bank.com', 'https://login.bank.com/a'), null);
  assert.equal(mismatch('See your account', 'https://evil.example'), null);
  assert.ok(mismatch('bank.com', 'https://bank.com.evil.example'));
});

test('reads a published server configuration and ignores unencrypted entries', () => {
  const server = (tag, type, host, port, socket) => `<${tag} type="${type}"><hostname>${host}</hostname><port>${port}</port><socketType>${socket}</socketType><username>%EMAILADDRESS%</username></${tag}>`;
  const smtp = server('outgoingServer', 'smtp', 'out.%EMAILDOMAIN%', 587, 'STARTTLS');
  const found = parseAutoconfig(server('incomingServer', 'imap', 'plain.a.co', 143, 'plain') + server('incomingServer', 'imap', 'in.a.co', 993, 'SSL') + smtp, 'me@a.co');
  assert.deepEqual(found.imap, { host: 'in.a.co', port: 993, security: 'tls', user: 'me@a.co' });
  assert.equal(found.smtp.host, 'out.a.co');
  assert.equal(parseAutoconfig(smtp, 'me@a.co'), null);
});

test('packs message numbers into short ranges', () => {
  assert.deepEqual(uidSets([5, 1, 2, 3, 9, 3]), ['1:3,5,9']);
  const odd = Array.from({ length: 2000 }, (_, i) => i * 2 + 1);
  const sets = uidSets(odd);
  assert.ok(sets.length > 1 && sets.every((s) => s.length <= 900));
  assert.deepEqual(sets.flatMap((s) => s.split(',').map(Number)), odd);
  assert.throws(() => uidSets([]));
  assert.throws(() => uidSets([1, undefined]));
});

test('handles many messages at once, across several commands', async (t) => {
  const { box } = await setup(t, bulk(700));
  const { path, uids } = await box.all({});
  assert.equal(uids.length, 700);
  assert.equal((await box.all({ unseen: true })).uids.length, 350);
  const odd = uids.filter((_, i) => i % 2 === 0);
  assert.ok(uidSets(odd).length > 1);
  await box.setFlag({ path, uids: odd }, 'seen', true);
  assert.equal(await box.unread(), 0);
  const landed = await box.move({ path, uids: odd }, { role: 'archive' });
  assert.equal(landed.uids.length, 350);
  assert.equal((await box.all({})).uids.length, 350);
  await box.move(landed, { to: 'INBOX' });
  assert.equal((await box.all({})).uids.length, 700);
  assert.equal((await box.all({ query: 'Message 70' })).uids.length, 2);
  await box.destroy({ path, uids: (await box.all({})).uids });
  assert.equal((await box.all({})).uids.length, 0);
});

test('lets go of large opened messages, and reads them again when needed', async (t) => {
  const from = { name: 'Ana', address: 'ana@example.test' };
  const big = Array.from({ length: 6 }, (_, i) => ({ from, to: 'me@example.test', subject: `Big ${i}`, text: 'x', attachments: [{ filename: `${i}.bin`, content: Buffer.alloc(5_000_000, i + 1) }], date: new Date(2026, 0, i + 1) }));
  const { box } = await setup(t, big);
  const { items } = await box.list({});
  assert.equal(items.length, 6);
  const held = [];
  for (const item of items) {
    await box.read(item);
    const { content } = await box.attachment(item, 0);
    held.push(new WeakRef(content));
    // The latest message answers from memory.
    assert.equal((await box.attachment(item, 0)).content, content);
  }
  const again = (await box.attachment(items[0], 0)).content;
  assert.notEqual(again, held[0].deref());
  assert.equal(again.length, 5_000_000);
  assert.equal(again[0], Number(items[0].subject.split(' ')[1]) + 1);
});
