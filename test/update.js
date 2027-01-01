// Builds two versions of a separately named app, installs the older one and lets it update itself
// from a local server. The newer one also has a new name, as when Drift Mail became Stemail, and has to
// keep the accounts. The real Stemail install is not touched. Windows only; takes a few minutes.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { _electron } from 'playwright-core';
import { demoMail } from './samples.js';

const NAME = 'drift-update-test';
const TITLE = 'Drift Update Test';
const home = join(process.env.LOCALAPPDATA, 'Programs', NAME);
const NEW_TITLE = 'Stemail Update Test';
const oldExe = join(home, `${TITLE}.exe`);
const newExe = join(home, `${NEW_TITLE}.exe`);
let exe = oldExe;
const link = (title) => join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs', `${title}.lnk`);
const data = join(process.env.APPDATA, TITLE);
const cache = join(process.env.LOCALAPPDATA, `${NAME}-updater`);
const out = join('dist', 'update-test');

const seen = [];
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  seen.push({ path: pathname, id: req.headers['x-user-staging-id'] });
  const file = join(out, '9.0.1', basename(decodeURIComponent(pathname)));
  if (!existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  const { size } = statSync(file);
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
  const [start, end] = range ? [Number(range[1]), Math.min(Number(range[2]), size - 1)] : [0, size - 1];
  res.writeHead(range ? 206 : 200, { 'content-length': end - start + 1, ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
  createReadStream(file, { start, end }).pipe(res);
});
server.listen(0, '127.0.0.1');
await new Promise((r) => { server.once('listening', r); });

function build(version, title) {
  const config = JSON.parse(readFileSync('package.json', 'utf8')).build;
  Object.assign(config, {
    appId: `app.drift.${NAME}`, productName: title, extraMetadata: { name: NAME, productName: TITLE, version },
    directories: { output: join(out, version) }, publish: { provider: 'generic', url: `http://127.0.0.1:${server.address().port}` },
  });
  config.nsis = { ...config.nsis, shortcutName: title, createDesktopShortcut: false };
  mkdirSync(out, { recursive: true });
  const file = join(out, `config-${version}.json`);
  writeFileSync(file, JSON.stringify(config));
  execFileSync(process.execPath, ['node_modules/electron-builder/cli.js', '--win', 'nsis', '--x64', '--publish', 'never', '--config', file], { stdio: 'ignore' });
  return join(out, version, `Stemail-Setup-${version}.exe`);
}
const installed = () => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion; exit 0`]).toString().trim();
const running = () => execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-Process | Where-Object { $_.Path -eq '${exe}' }).Count`]).toString().trim() !== '0';
const stop = () => spawnSync('powershell', ['-NoProfile', '-Command', `Get-Process | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`]);
async function until(test, what, ms = 90000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await test()) return;
  throw new Error(`Timed out: ${what}`);
}
const launch = async () => {
  const app = await _electron.launch({ executablePath: exe });
  return { app, page: await app.firstWindow() };
};

assert.ok(!existsSync(home) && !existsSync(data), 'Left over from an earlier run; remove it first');
let mailbox;
try {
  console.log('Building two versions…');
  const old = build('9.0.0', TITLE);
  build('9.0.1', NEW_TITLE);
  execFileSync(old, ['/S']);
  await until(() => existsSync(exe), 'first install');
  assert.match(installed(), /^9\.0\.0/);

  mailbox = await demoMail();
  let { app, page } = await launch();
  await page.getByRole('heading', { name: 'Welcome to Stemail' }).waitFor();
  // Switched off before the first check: nothing may be requested.
  await page.evaluate(() => window.mail.setSetting('updates', false));
  await sleep(14000);
  assert.deepEqual(seen, [], 'no requests while updates are off');
  const { email, user, imap, smtp } = mailbox.home.account;
  await page.evaluate((input) => window.mail.addAccount(input), { provider: 'custom', name: 'Mila', email, user, imap, smtp, password: 'demo-only' });
  await page.reload();
  await page.locator('.row').first().waitFor();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByText('Keep running in the tray').click(); // must not stop the restart
  await page.getByText('Update automatically').click();
  await page.locator('.pill').getByText('Update ready').waitFor({ timeout: 90000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'shots/18-update.png' });
  assert.ok(seen.every((r) => !r.id || /^[0-]+$/.test(r.id)), 'no identifying header');
  await page.keyboard.press('Escape');

  // A message still in its undo window has to leave before the restart.
  await page.getByRole('button', { name: 'Compose' }).click();
  await page.locator('.composer [name=to]').fill('ana@example.test');
  await page.locator('.composer [name=subject]').fill('Before the update');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByText('Sending', { exact: true }).waitFor();
  await page.evaluate(() => { window.mail.installUpdate().catch(() => {}); });
  exe = newExe;
  await until(() => installed().startsWith('9.0.1'), 'the update to install');
  await until(running, 'the app to reopen');
  assert.equal(mailbox.home.received.length, 1);
  assert.ok(!existsSync(oldExe), 'the old program is gone');
  assert.ok(existsSync(link(NEW_TITLE)) && !existsSync(link(TITLE)), 'one shortcut, with the new name');
  await app.close().catch(() => {});
  stop();
  await sleep(1500);

  ({ app, page } = await launch());
  await page.locator('.row').first().waitFor();
  assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), '9.0.1');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await page.getByText('You have the latest version').waitFor();
  await app.close();
  console.log('Update checks passed.');
} catch (err) {
  console.error(err, seen);
  process.exitCode = 1;
} finally {
  stop();
  mailbox?.close();
  server.close();
  await sleep(1000);
  exe = existsSync(newExe) ? newExe : oldExe;
  const remover = join(home, `Uninstall ${exe === newExe ? NEW_TITLE : TITLE}.exe`);
  if (existsSync(remover)) {
    spawn(remover, ['/S', '/currentuser']);
    await until(() => !existsSync(exe), 'uninstall').catch((e) => console.error(e.message));
    await sleep(3000);
  }
  await until(() => !running(), 'the test app to close', 20000).catch(() => {});
  await sleep(2000);
  // Helper processes may write their profile once more while closing, so clear until it stays clear.
  for (let quiet = 0, tries = 0; quiet < 3 && tries < 20; tries += 1) {
    const left = [data, cache, out].filter((dir) => existsSync(dir));
    if (left.length && tries) console.log('Clearing again:', left.join(', '), running() ? '(app still running)' : '');
    quiet = left.length ? 0 : quiet + 1;
    for (const dir of left) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    stop();
    await sleep(1500);
  }
}
process.exit();
