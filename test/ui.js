// Drives the real app against local mail servers and saves screenshots to shots/.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { simpleParser } from 'mailparser';
import { buildMessage } from '../src/main/outgoing.js';
import { Keyring } from '../src/main/pgp.js';
import { demoMail } from './samples.js';

mkdirSync('shots', { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'drift-ui-'));
const demo = await demoMail();
const problems = [];
const launch = async (accounts, args = []) => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.', ...args], env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts }) } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/images\.example\.test/.test(m.text())) problems.push(m.text()); });
  return { app, page, shot: (name) => page.screenshot({ path: `shots/${name}.png` }) };
};
const pause = (page, ms = 900) => page.waitForTimeout(ms);

let app;
try {
  let page;
  let shot;
  ({ app, page, shot } = await launch([]));
  await page.getByRole('heading', { name: 'Welcome to Stemail' }).waitFor();
  await pause(page);
  await shot('01-welcome');
  await page.getByRole('button', { name: 'Other' }).click();
  await page.getByLabel('Your name').fill('Mila');
  await page.getByLabel('Email address').fill(demo.home.account.email);
  assert.equal(await page.locator('[name=imapHost]').inputValue(), 'imap.home.test');
  await page.getByLabel('Password', { exact: true }).fill('wrong');
  for (const k of ['imap', 'smtp']) {
    await page.locator(`[name=${k}Host]`).fill('127.0.0.1');
    await page.locator(`[name=${k}Port]`).fill(String(demo.home.account[k].port));
    await page.locator(`[name=${k}Security]`).selectOption('none');
  }
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.getByText('refused this username or password').waitFor();
  await pause(page);
  await shot('02-refused');
  await page.getByLabel('Password', { exact: true }).fill('demo-only');
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.getByText('Nedelja kod mame?').first().waitFor();
  await app.close();

  // The account must survive a restart, password included.
  ({ app, page, shot } = await launch([]));
  await page.getByText('Nedelja kod mame?').first().waitFor();
  await page.getByRole('button', { name: 'Accounts' }).click();
  await page.getByRole('button', { name: /^Remove mila/ }).click();
  await page.getByText('Remove?').click();
  await page.getByRole('heading', { name: 'Welcome to Stemail' }).waitFor();
  await app.close();

  ({ app, page, shot } = await launch(demo.accounts));
  await page.getByText('Site plan, second pass').first().waitFor();
  await pause(page, 4000);
  await shot('03-inbox');
  assert.match(await page.locator('#hello h1').textContent(), /4 unread/);

  await page.locator('.row').filter({ hasText: 'Site plan' }).locator('.open').click();
  await page.frameLocator('.paper iframe').getByText('turning circle').waitFor();
  await pause(page);
  await shot('04-message');
  await page.keyboard.press('j');
  await page.frameLocator('.paper iframe').getByText('Three huts, one weekend').waitFor();
  await page.getByRole('button', { name: 'Load images' }).waitFor();
  await pause(page);
  await shot('05-html');
  assert.equal(await page.frameLocator('.paper iframe').locator('script').count(), 0);

  await page.keyboard.press('e');
  await page.getByText('Archived', { exact: true }).waitFor();
  await pause(page, 500);
  await shot('06-archived');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('.row').filter({ hasText: 'Three huts' }).waitFor();

  await page.locator('.row').filter({ hasText: 'Site plan' }).locator('.open').click();
  await page.getByRole('button', { name: 'Reply all (A)' }).click();
  await page.locator('.composer textarea').fill('Looks right to me. Drop the bay.');
  await pause(page);
  await shot('07-reply');
  assert.match(await page.locator('.composer [name=cc]').inputValue(), /tara@/);
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('Sending', { exact: true }).waitFor();
  await pause(page, 700);
  await shot('08-sending');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('.composer textarea').waitFor();
  assert.equal(demo.work.received.length, 0);
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Looks right to me. Drop the bay.');
  await page.locator('.composer textarea').focus();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('Sent', { exact: true }).last().waitFor({ timeout: 12000 });
  assert.equal(demo.work.received.length, 1);
  assert.match(demo.work.received[0].raw, /Drop the bay/);

  await page.getByRole('button', { name: 'Compose' }).click();
  await page.locator('.composer [name=subject]').fill('Half a thought');
  await page.keyboard.press('Escape');
  await page.getByText('Draft saved').waitFor();
  await page.locator('.composer').waitFor({ state: 'detached' }); // the closed one fades out first
  await page.getByRole('button', { name: 'Drafts' }).click();
  await page.locator('.row').filter({ hasText: 'Half a thought' }).locator('.open').click();
  assert.equal(await page.locator('.composer [name=subject]').inputValue(), 'Half a thought');
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.getByText('No unfinished messages.').waitFor();

  // An empty folder says so even while the folder shown before it is still loading.
  await app.evaluate(({ ipcMain }) => {
    const handle = ipcMain._invokeHandlers.get('mail');
    globalThis.held = 0;
    globalThis.letGo = new Promise((r) => { globalThis.release = r; });
    ipcMain.removeHandler('mail');
    ipcMain.handle('mail', async (event, method, args) => {
      if (method === 'list' && args[1].role === 'inbox') {
        globalThis.held += 1;
        await globalThis.letGo;
      }
      return handle(event, method, args);
    });
  });
  await page.getByRole('button', { name: 'Inbox' }).click();
  await page.getByRole('button', { name: 'Drafts' }).click();
  await page.getByText('No unfinished messages.').waitFor({ timeout: 10000 });
  assert.ok(await app.evaluate(() => { globalThis.release(); return globalThis.held; }) > 0);

  await page.getByRole('button', { name: 'Inbox' }).click();
  await page.getByText('Site plan').first().waitFor();
  await demo.home.deliver({ from: { name: 'Ana Ilić', address: 'ana@example.test' }, to: 'mila.novak@home.test', subject: 'Zaboravila sam', text: 'Ponesi kafu!' });
  await page.locator('.pill').getByText('Zaboravila sam').waitFor();
  await page.locator('.row').filter({ hasText: 'Zaboravila sam' }).waitFor();
  await pause(page);
  await shot('09-new-mail');

  await page.locator('.scroller').evaluate((s) => s.scrollTo(0, 1e6));
  await page.getByText('Nightly build 363 passed').waitFor();
  await page.getByLabel('Search mail').fill('invoice');
  await page.locator('.row').filter({ hasText: 'Invoice 2041' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.row:not(.leaving)').length === 1);
  await page.keyboard.press('Escape');

  await page.locator('.row').filter({ hasText: 'Invoice 2041' }).locator('.open').click();
  const link = page.frameLocator('.paper iframe').getByText('www.ledger.test/invoices');
  await link.hover();
  await page.locator('.address').filter({ hasText: 'login.example.test' }).waitFor({ state: 'attached', timeout: 10_000 });
  await link.click();
  await page.getByText('Opens login.example.test').waitFor();
  await pause(page);
  await shot('09b-link-warning');

  // Bulk actions
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const row = (text) => page.locator('.row:not(.leaving)').filter({ hasText: text });
  await row('Nightly build 412').locator('.pick').click();
  await row('Nightly build 408').locator('.open').click({ modifiers: ['Shift'] });
  await page.getByText('5 selected').waitFor();
  await row('Nightly build 410').locator('.open').click({ modifiers: ['ControlOrMeta'] });
  await page.getByText('4 selected').waitFor();
  await pause(page);
  await shot('16-bulk');
  await page.getByRole('button', { name: 'Archive selected' }).click();
  await page.locator('.pill').getByText('4 messages').waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll('.row')].some((r) => r.textContent.includes('build 412')));
  assert.equal(await row('Nightly build 410').count(), 1);
  await page.locator('.pill').getByRole('button', { name: 'Undo' }).click();
  await row('Nightly build 412').waitFor();

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await pause(page);
  await shot('17-select-menu');
  await page.locator('.popover').getByRole('button', { name: 'Unread' }).click();
  await page.getByText('2 selected').waitFor();
  await page.getByRole('button', { name: 'Move selected to folder' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.bulk').waitFor({ state: 'hidden' });

  // One account: tick what is loaded, then the whole folder, and file it.
  await page.getByRole('button', { name: 'Accounts' }).click();
  await page.locator('.popover .entry').filter({ hasText: 'mila@northlight.test' }).click();
  await row('Site plan').waitFor();
  await page.waitForFunction(() => !document.querySelector('.ghost'));
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByText('40 selected').waitFor();
  await page.getByRole('button', { name: 'Select everything in Inbox' }).click();
  await page.getByText('54 selected').waitFor();
  await page.getByRole('button', { name: 'Move selected to folder' }).click();
  await page.locator('.popover').getByRole('button', { name: 'Receipts' }).click();
  await page.locator('.pill').getByText('Moved to Receipts').waitFor();
  await page.getByText('Nothing here. Enjoy the view.').waitFor();
  await page.locator('.pill').getByRole('button', { name: 'Undo' }).click();
  await row('Site plan').waitFor();

  // Trash asks before deleting for good.
  await row('Nightly build 412').locator('.pick').click();
  await row('Nightly build 411').locator('.pick').click();
  await page.keyboard.press('Delete');
  await page.locator('.pill').getByText('Moved to trash').waitFor();
  await page.getByRole('button', { name: 'Trash' }).click();
  await row('Nightly build 412').waitFor();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Empty trash' }).click();
  await page.getByText('Delete 3 messages forever?').waitFor();
  assert.equal(await row('Nightly').count(), 2);
  await page.locator('.pill').getByRole('button', { name: 'Delete' }).click();
  await page.getByText('Trash is empty.').waitFor();
  await page.getByRole('button', { name: 'Inbox' }).click();
  await page.getByRole('button', { name: 'Accounts' }).click();
  await page.locator('.popover .entry').filter({ hasText: 'All accounts' }).click();
  await row('Zaboravila sam').waitFor();

  // OpenPGP: Ana lives in this test, with her own keyring.
  const ana = new Keyring();
  const anaAccount = { email: 'ana@example.test', name: 'Ana Ilić', provider: 'custom' };
  await ana.create({ name: anaAccount.name, email: anaAccount.email });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Encryption keys' }).click();
  await page.locator('.key').filter({ hasText: 'mila.novak@home.test' }).getByRole('button', { name: 'Create key' }).click();
  await page.locator('.key code').waitFor();
  await pause(page);
  await shot('13-keys');
  await page.keyboard.press('Escape');

  // Her signed message carries her public key; saving it confirms the signature.
  await demo.home.deliverRaw((await buildMessage(anaAccount, { to: 'mila.novak@home.test', subject: 'Moj ključ', text: 'Evo ključa.' }, { pgp: { keyring: ana, sign: true } })).raw);
  await page.locator('.row').filter({ hasText: 'Moj ključ' }).locator('.open').click();
  await page.getByText('Signed with a key you do not have').waitFor();
  await page.getByRole('button', { name: /^Save key from/ }).click();
  await page.getByText('Signed. Matches the key you have for ana@example.test').waitFor();

  // Refuse to encrypt to someone without a key, then encrypt to Ana.
  await page.getByRole('button', { name: 'Reply (R)' }).click();
  await page.locator('.composer').getByRole('button', { name: 'Encrypt' }).click();
  await page.locator('.composer [name=to]').fill('tara@northlight.test');
  await page.locator('.composer textarea').fill('Tajna poruka');
  await page.getByText('No key for tara@northlight.test.').waitFor();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('No usable key for tara@northlight.test').waitFor();
  await page.locator('.composer [name=to]').fill('ana@example.test');
  await page.locator('.composer textarea').focus();
  await page.getByText('Encrypted and signed.').waitFor();
  assert.equal(await page.locator('.composer .error').textContent(), '');
  assert.equal(await page.getByRole('button', { name: /^Save key from/ }).count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('drift.unsent')), null);
  await pause(page);
  await shot('14-encrypting');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('Sending', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.pill').textContent.includes('Sent'), null, { timeout: 12000 });
  const { raw } = demo.home.received.at(-1);
  // Random ciphertext can spell a short word by chance, so look only at what is readable around it.
  const readable = raw.replace(/-----BEGIN PGP MESSAGE-----[A-Za-z0-9+/=\s]*-----END PGP MESSAGE-----/, '');
  assert.notEqual(readable, raw);
  assert.doesNotMatch(readable, /Tajna|Moj ključ|Evo/);
  const opened = await ana.open(Buffer.from(raw, 'latin1'));
  assert.match(opened.entity.toString(), /Tajna poruka/);
  assert.equal(opened.signature.state, 'unknown');

  // Ana answers encrypted, using the key that came attached.
  const attached = Buffer.from((await simpleParser(opened.entity)).attachments.find((a) => a.contentType === 'application/pgp-keys').content);
  await ana.import(attached, [anaAccount.email]);
  await demo.home.deliverRaw((await buildMessage(anaAccount, { to: 'mila.novak@home.test', subject: 'Samo za tebe', text: 'Vidimo se u podne.' }, { pgp: { keyring: ana, encrypt: true, sign: true } })).raw);
  await page.locator('.row').filter({ hasText: 'Encrypted message' }).locator('.open').click();
  await page.frameLocator('.paper iframe').getByText('Vidimo se u podne.').waitFor();
  await page.getByRole('heading', { name: 'Samo za tebe' }).waitFor();
  await page.getByText('Signed. Matches the key').waitFor();
  await pause(page);
  await shot('15-decrypted');

  // An answer starts encrypted, and the quote cannot leave without encryption.
  await page.keyboard.press('r');
  await page.locator('.composer textarea').waitFor();
  assert.equal(await page.locator('.composer').getByRole('button', { name: 'Encrypt' }).getAttribute('aria-pressed'), 'true');
  await page.locator('.composer').getByRole('button', { name: 'Encrypt' }).click();
  await page.locator('.composer textarea').press('ControlOrMeta+Enter');
  await page.getByText('would send decrypted text').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();

  for (const scene of ['Dawn', 'Day', 'Night', 'Dusk']) {
    if (!(await page.locator('.sheet').count())) await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: scene, exact: true }).click();
    await pause(page, 1300);
    await shot(`10-${scene.toLowerCase()}`);
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More folders' }).click();
  await page.getByRole('button', { name: 'Receipts' }).waitFor();
  await pause(page);
  await shot('11-folders');
  await app.close();

  ({ app, page, shot } = await launch(demo.accounts, ['--force-device-scale-factor=1.5']));
  await page.getByText('Site plan, second pass').first().waitFor();
  await pause(page, 1800);
  await shot('12-scaled');
  assert.deepEqual(problems, []);
  console.log('UI checks passed.');
} catch (err) {
  await app?.windows()[0]?.screenshot({ path: 'shots/failure.png' }).catch(() => {});
  console.error(err, problems);
  console.error(await app?.windows()[0]?.locator('.island.list, .pill').allInnerTexts().catch(() => {}));
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  demo.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit();
