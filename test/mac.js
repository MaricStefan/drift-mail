// Opens the finished Mac installer the way a person would, and checks the app inside it. macOS only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
mkdirSync('shots', { recursive: true });
let stage = 'opening the installer';
let app;
const snap = (name) => { try { run('screencapture', '-x', `shots/${name}.png`); } catch (err) { console.log(`No picture of the screen: ${err.message}`); } };
// Anything that waits for a person, such as a Keychain question, would hang forever here.
setTimeout(() => {
  console.error(`Stuck while ${stage}`);
  snap('failure-mac-screen');
  app?.process().kill('SIGKILL');
  process.exit(1);
}, 150_000);
const folder = mkdtempSync(join(tmpdir(), 'drift-mac-'));
const disk = join(folder, 'disk');
run('hdiutil', 'attach', `dist/Stemail-${version}.dmg`, '-nobrowse', '-readonly', '-mountpoint', disk);
const home = join(folder, 'Stemail.app');
try {
  assert.ok(existsSync(join(disk, 'Applications')), 'a shortcut to drag the app onto');
  run('ditto', join(disk, 'Stemail.app'), home);
} finally {
  run('hdiutil', 'detach', disk, '-force');
}
const exe = join(home, 'Contents/MacOS/Stemail');
run('codesign', '--verify', '--deep', '--strict', home);
assert.deepEqual(run('lipo', '-archs', exe).split(' ').sort(), ['arm64', 'x86_64']);
console.log('Needs macOS', run('defaults', 'read', join(home, 'Contents/Info.plist'), 'LSMinimumSystemVersion'), 'or newer');

stage = 'starting the app';
app = await _electron.launch({ executablePath: exe, args: [`--user-data-dir=${join(folder, 'profile')}`] });
try {
  const page = await app.firstWindow();
  stage = 'waiting for the welcome form';
  await page.getByRole('heading', { name: 'Welcome to Stemail' }).waitFor();
  assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), version);
  stage = 'encrypting with the Keychain';
  assert.equal(await app.evaluate(({ safeStorage }) => safeStorage.decryptString(safeStorage.encryptString('kept safe'))), 'kept safe');
  // The app's first name: another one would lock people out of the accounts they saved before it was renamed.
  run('security', 'find-generic-password', '-s', 'Drift Mail Safe Storage');
  assert.equal(await app.evaluate(({ app: a }) => a.name), 'Drift Mail');
  stage = 'checking for a new version';
  // The latest release may have no Mac file yet; that must read as "nothing new", not as an error.
  assert.ok(['current', 'ready'].includes((await page.evaluate(() => window.mail.checkUpdate())).state));
  await page.waitForTimeout(1500);
  stage = 'looking at the screen';
  snap('40-mac-screen');
  await page.getByRole('button', { name: 'Gmail' }).click();
  const google = await page.getByRole('button', { name: 'Sign in with Google' }).isVisible();
  console.log(`Google sign-in: ${google ? 'included' : 'NOT included, test build only'}`);
  console.log('Mac installer checks passed.');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await app.evaluate(({ app: a }) => a.exit()).catch(() => {});
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit();
