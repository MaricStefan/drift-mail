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
const folder = mkdtempSync(join(tmpdir(), 'drift-mac-'));
const disk = join(folder, 'disk');
run('hdiutil', 'attach', `dist/Drift-Mail-${version}.dmg`, '-nobrowse', '-readonly', '-mountpoint', disk);
const home = join(folder, 'Drift Mail.app');
try {
  assert.ok(existsSync(join(disk, 'Applications')), 'a shortcut to drag the app onto');
  run('ditto', join(disk, 'Drift Mail.app'), home);
} finally {
  run('hdiutil', 'detach', disk, '-force');
}
const exe = join(home, 'Contents/MacOS/Drift Mail');
run('codesign', '--verify', '--deep', '--strict', home);
assert.deepEqual(run('lipo', '-archs', exe).split(' ').sort(), ['arm64', 'x86_64']);
console.log('Needs macOS', run('defaults', 'read', join(home, 'Contents/Info.plist'), 'LSMinimumSystemVersion'), 'or newer');

const app = await _electron.launch({ executablePath: exe, args: [`--user-data-dir=${join(folder, 'profile')}`] });
try {
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Welcome to Drift' }).waitFor();
  assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), version);
  assert.equal(await app.evaluate(({ safeStorage }) => safeStorage.decryptString(safeStorage.encryptString('kept safe'))), 'kept safe');
  // The latest release may have no Mac file yet; that must read as "nothing new", not as an error.
  assert.ok(['current', 'ready'].includes((await page.evaluate(() => window.mail.checkUpdate())).state));
  await page.waitForTimeout(1500);
  run('screencapture', '-x', 'shots/40-mac-screen.png');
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
