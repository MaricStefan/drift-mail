// Sign in with Google, in the real app, against a stand-in for Google and a mail server that takes its tokens.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { sameMailbox } from '../src/main/google.js';
import { startServer } from './server.js';

assert.ok(sameMailbox('ana.ilic@gmail.com', 'AnaIlic@googlemail.com'));
assert.ok(!sameMailbox('ana.ilic@firma.test', 'anailic@firma.test'));

const email = 'mila@gmail.com';
const token = { accessToken: 'none-yet', sessionTimeout: 3600 * 1000 };
const from = { name: 'Ana', address: 'ana@example.test' };
const mailbox = await startServer({ user: email, password: 'app-password', token, messages: [{ from, to: email, subject: 'Hello from Gmail', text: 'Hi', date: new Date() }] });

// Google, as far as Stemail can tell.
const google = { who: email, scope: 'openid email https://mail.google.com/', expires: 3600, revoked: false, calls: [], asked: null, made: 0 };
const web = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const fields = Object.fromEntries(new URLSearchParams(body));
  google.calls.push(fields.grant_type);
  const reply = (status, data) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
  if (fields.client_id !== 'test-id' || fields.client_secret !== 'test-secret') return reply(401, { error: 'invalid_client' });
  if (fields.grant_type === 'authorization_code') {
    const proof = createHash('sha256').update(fields.code_verifier ?? '').digest('base64url');
    if (fields.code !== 'good-code' || proof !== google.asked.get('code_challenge') || fields.redirect_uri !== google.asked.get('redirect_uri')) return reply(400, { error: 'invalid_grant' });
    google.revoked = false;
  } else if (google.revoked || fields.refresh_token !== 'keep-me-secret') return reply(400, { error: 'invalid_grant' });
  google.made += 1;
  token.accessToken = `access-${google.made}`;
  const id = `x.${Buffer.from(JSON.stringify({ email: google.who })).toString('base64url')}.x`;
  return reply(200, { access_token: token.accessToken, expires_in: google.expires, scope: google.scope, id_token: id, ...(fields.grant_type === 'authorization_code' ? { refresh_token: 'keep-me-secret' } : {}) });
});
web.listen(0, '127.0.0.1');
await once(web, 'listening');
const base = `http://127.0.0.1:${web.address().port}`;
const { imap, smtp } = mailbox.account;

const profile = mkdtempSync(join(tmpdir(), 'drift-google-'));
const problems = [];
const launch = async (accounts = []) => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.'], env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts, google: { id: 'test-id', secret: 'test-secret', authUrl: `${base}/auth`, tokenUrl: `${base}/token`, servers: { imap, smtp } } }) } });
  await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.opened = url; }; });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => problems.push(e.message));
  return { app, page };
};
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let app;
let page;
/** Does what the browser would: reads the address Stemail opened, then comes back with an answer. */
const browser = async (answer = { code: 'good-code' }) => {
  let url = null;
  for (let i = 0; i < 60 && !url; i += 1) {
    await wait(100);
    url = await app.evaluate(() => { const { opened } = globalThis; globalThis.opened = null; return opened; });
  }
  assert.ok(url, 'the browser was opened');
  google.asked = new URL(url).searchParams;
  const back = new URL(google.asked.get('redirect_uri'));
  assert.equal(back.hostname, '127.0.0.1');
  if (!answer) return back;
  back.search = new URLSearchParams({ state: google.asked.get('state'), ...answer });
  const reply = await fetch(back);
  return reply.text();
};

try {
  ({ app, page } = await launch());
  const start = page.getByRole('button', { name: 'Sign in with Google' });
  await page.getByRole('button', { name: 'Gmail' }).click();
  await page.locator('[name=name]').fill('Mila');
  await wait(900);
  await page.screenshot({ path: 'shots/31-google.png' });

  // Cancelled in Stemail, refused at Google, the mail box left unticked, and an answer from a stranger.
  await start.click();
  const back = await browser(null);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await start.waitFor();
  await assert.rejects(fetch(back), 'nothing keeps listening');
  await start.click();
  assert.match(await browser({ error: 'access_denied' }), /Nothing was changed/);
  await start.waitFor();
  google.scope = 'openid email';
  await start.click();
  await browser();
  await page.getByText('tick the box for Gmail').waitFor();
  google.scope = 'openid email https://mail.google.com/';
  await start.click();
  const open = await browser(null);
  const calls = google.calls.length;
  open.search = new URLSearchParams({ state: 'guessed', code: 'good-code' });
  assert.equal((await fetch(open)).status, 404);
  assert.equal(google.calls.length, calls, 'an answer with the wrong state is ignored');
  open.search = new URLSearchParams({ state: google.asked.get('state'), code: 'good-code' });
  assert.match(await (await fetch(open)).text(), /Almost done/);
  assert.equal(google.asked.get('code_challenge_method'), 'S256');

  await page.locator('.row').filter({ hasText: 'Hello from Gmail' }).waitFor();
  assert.ok(!readFileSync(join(profile, 'drift.json'), 'utf8').includes('keep-me-secret'), 'the permission is stored encrypted');
  assert.ok(!(await page.evaluate(async () => JSON.stringify(await window.mail.boot()))).includes('keep-me-secret'), 'and never reaches the window');

  // Sending uses the token too.
  await page.getByRole('button', { name: 'Compose' }).click();
  await page.locator('.composer [name=to]').fill('ana@example.test');
  await page.locator('.composer [name=subject]').fill('With a token');
  await page.locator('.composer textarea').fill('Hi Ana');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('Sent', { exact: true }).last().waitFor({ timeout: 15000 });
  assert.equal(mailbox.received.length, 1);
  // The same address cannot be added twice.
  await assert.rejects(Promise.all([page.evaluate(() => window.mail.addGoogle('Again')), browser()]), /already added/);
  await app.close();

  // After a restart the saved permission is renewed without asking.
  const made = google.made;
  ({ app, page } = await launch());
  await page.locator('.row').filter({ hasText: 'Hello from Gmail' }).waitFor();
  assert.ok(google.made > made);
  await app.close();

  // Withdrawn at Google: Stemail says so, and signing in once brings the mail back.
  google.revoked = true;
  token.accessToken = 'withdrawn';
  ({ app, page } = await launch());
  await page.getByText('Sign in to Google again').waitFor();
  await page.getByText('Your mail can’t be reached right now.').waitFor();
  assert.equal(await page.getByText('All caught up').count(), 0);
  await wait(700);
  await page.screenshot({ path: 'shots/32-google-again.png' });
  const again = page.getByRole('button', { name: 'Sign in', exact: true });
  google.who = 'someone.else@gmail.com';
  await again.click();
  await browser();
  await page.getByText('Not signed in').waitFor();
  google.who = email;
  await wait(8500);
  await again.click();
  await browser();
  assert.equal(google.asked.get('login_hint'), email);
  await page.getByText('Signed in', { exact: true }).waitFor();
  await page.locator('.row').filter({ hasText: 'Hello from Gmail' }).waitFor();

  // A token refused before its time is replaced quietly.
  token.accessToken = 'changed-behind-our-back';
  mailbox.imap.connections?.forEach?.((c) => c.socket?.destroy());
  const before = google.made;
  await page.evaluate(async () => { const { accounts } = await window.mail.boot(); await window.mail.unread(accounts[0].id); });
  await page.getByRole('button', { name: 'Compose' }).click();
  await page.locator('.composer [name=to]').fill('ana@example.test');
  await page.locator('.composer textarea').fill('Second');
  await page.locator('.composer [name=subject]').fill('Second');
  token.accessToken = 'changed-once-more';
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('Sent', { exact: true }).last().waitFor({ timeout: 15000 });
  assert.ok(google.made > before);
  assert.equal(mailbox.received.length, 2);
  assert.deepEqual(problems, []);
  await app.close();
  app = null;
  console.log('Google sign-in checks passed.');
} catch (err) {
  console.error(err, problems, google.calls);
  await page?.screenshot({ path: 'shots/failure.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.evaluate(({ app: a }) => a.exit()).catch(() => {});
  web.close();
  mailbox.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit();
