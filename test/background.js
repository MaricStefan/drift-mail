// Backgrounds: colors, gradients and the person's own picture, and whether text stays readable on them.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { demoMail } from './samples.js';

const demo = await demoMail();
const profile = mkdtempSync(join(tmpdir(), 'drift-background-'));
const problems = [];
const launch = async () => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.'], env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts: demo.accounts }) } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.locator('.row').first().waitFor();
  return { app, page };
};
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let app;
let page;
try {
  ({ app, page } = await launch());
  const shot = async (name) => { await wait(1200); await page.screenshot({ path: `shots/${name}.png` }); };
  /** The colors at the corners and middle, as #rrggbb. */
  const pixels = () => page.evaluate(() => {
    const c = [...document.querySelectorAll('canvas#scene')].at(-1);
    const ctx = c.getContext('2d');
    return [[2, 2], [c.width / 2, c.height / 2], [c.width - 3, c.height - 3], [c.width - 3, 2]].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3));
  });
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 14);
  const tint = () => page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--tint').match(/([\d.]+)\)/)[1]));
  const bright = () => page.evaluate(() => document.documentElement.classList.contains('light-back'));
  const settings = async () => { await page.getByRole('button', { name: 'Settings' }).click(); await page.locator('.settings').waitFor(); await wait(500); };
  const pick = async (name) => { await page.getByRole('button', { name, exact: true }).click(); await wait(500); };

  await settings();
  await pick('Wine');
  assert.ok((await pixels()).every((p) => near(p, [0x5e, 0x1f, 0x33])));
  assert.equal(await bright(), false);
  const dark = await tint();
  await pick('Mist');
  assert.ok((await tint()) > dark + 0.2, 'glass darkens on a light color');
  assert.equal(await bright(), true);
  await pick('Sunset');
  let p = await pixels();
  assert.ok(near(p[0], [0x33, 0x20, 0x5f]) && near(p[1], [0xb8, 0x43, 0x6f]) && near(p[2], [0xff, 0xa4, 0x5e]));

  // Own colors: change one, go up to three, and no further.
  const well = (n) => page.getByLabel(`Color ${n}`, { exact: true });
  await well(1).fill('#ff0000');
  await well(2).fill('#00ff00');
  await page.getByRole('button', { name: 'Add color' }).click();
  await well(3).fill('#0000ff');
  await wait(600);
  p = await pixels();
  assert.ok(near(p[0], [255, 0, 0]) && near(p[1], [0, 255, 0]) && near(p[2], [0, 0, 255]), JSON.stringify(p));
  assert.equal(await page.getByRole('button', { name: 'Add color' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Your colors' }).last().getAttribute('aria-pressed'), 'true');
  await page.locator('.settings .scroll').evaluate((el) => { el.scrollTop = 720; });
  await shot('25-background-settings');
  await page.getByRole('button', { name: 'Remove color 3' }).click();
  await page.getByRole('button', { name: 'Remove color 2' }).click();
  await wait(600);
  assert.ok((await pixels()).every((c) => near(c, [255, 0, 0])), 'one color is plain');

  // A phone photo stored sideways: the left half is red and the right half white, to be turned right.
  const jpeg = Buffer.from(await page.evaluate(async () => {
    const c = new OffscreenCanvas(3000, 1500);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 3000, 1500);
    x.fillStyle = '#c00000'; x.fillRect(0, 0, 1500, 1500);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer())];
  }));
  const exif = Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000000000000000'.slice(0, 72), 'hex');
  const sideways = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
  const input = page.locator('input[type=file]');
  await input.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: sideways });
  await page.getByRole('button', { name: 'Your picture', exact: true }).waitFor();
  await wait(1200);
  p = await pixels();
  assert.ok(near(p[0], [192, 0, 0]) && near(p[3], [192, 0, 0]) && near(p[2], [255, 255, 255]), `upright: ${JSON.stringify(p)}`);
  assert.ok(existsSync(join(profile, 'background.jpg')));

  // Something that is not a picture changes nothing.
  await input.setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await page.getByText('Picture not used').waitFor();
  assert.ok(near((await pixels())[0], [192, 0, 0]));

  // A plain white picture is the hardest case for white text.
  const white = Buffer.from(await page.evaluate(async () => {
    const c = new OffscreenCanvas(400, 300);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 300);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/webp' })).arrayBuffer())];
  }));
  await input.setInputFiles({ name: 'white.webp', mimeType: 'image/webp', buffer: white });
  await wait(1500);
  await page.keyboard.press('Escape');
  await shot('26-white');
  await page.locator('.row .open').first().click();
  await shot('27-white-reader');
  await app.close();

  // Kept after a restart; and the time of day takes over if the file is gone.
  ({ app, page } = await launch());
  await wait(500);
  assert.ok(near((await pixels())[1], [255, 255, 255]));
  assert.equal(await bright(), true);
  for (const [name, file] of [['Peach', '28-peach'], ['Aurora', '29-aurora'], ['Sand', '30-sand']]) {
    await settings();
    await pick(name);
    await page.keyboard.press('Escape');
    await shot(file);
  }
  await settings();
  await pick('Your picture');
  await app.close();
  rmSync(join(profile, 'background.jpg'));
  assert.deepEqual(problems, []);
  ({ app, page } = await launch());
  await wait(500);
  assert.equal(await bright(), false);
  assert.ok(!near((await pixels())[1], [255, 255, 255]));
  await settings();
  await pick('Night');
  assert.equal(await tint(), 0.5);
  await app.close();
  app = null;
  console.log('Background checks passed.');
} catch (err) {
  console.error(err, problems);
  await page?.screenshot({ path: 'shots/failure.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.evaluate(({ app: a }) => a.exit()).catch(() => {});
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit();
