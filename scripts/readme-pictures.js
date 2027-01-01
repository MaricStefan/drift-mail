// Makes the pictures for the GitHub page, without showing any window. Run after npm run test:ui:
// node scripts/readme-pictures.js
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { demoMail } from '../test/samples.js';
import { SIZES } from '../src/main/tray-sprite.js';

const OUT = '.github/assets';
// From the app tests, which use sample mail only.
const SHOTS = { hero: '04-message', reply: '07-reply', new: '09-new-mail', bulk: '16-bulk', pdf: '19-pdf', encrypted: '15-decrypted' };
const THEMES = ['Berry', 'Aurora', 'Ember', 'Peach'];

mkdirSync(OUT, { recursive: true });
const base64 = (file) => readFileSync(file).toString('base64');
const demo = await demoMail();
const profile = mkdtempSync(join(tmpdir(), 'drift-pictures-'));
const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts: demo.accounts, hidden: true }) } });
try {
  const page = await app.firstWindow();
  await page.locator('.row').first().waitFor();
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const grab = () => app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64'));
  // A hidden window hands out the frame before the last one, so the second picture counts.
  const picture = async () => { await grab(); await wait(500); await grab(); await wait(500); return grab(); };

  const themes = [];
  for (const name of THEMES) {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.locator('.settings').waitFor();
    await page.getByRole('switch', { name: 'Match the app to the background' }).setChecked(true);
    await page.getByRole('tab', { name: 'Colors', exact: true }).click();
    await page.getByRole('button', { name, exact: true }).click();
    await wait(600);
    await page.keyboard.press('Escape');
    await page.locator('.sheet').waitFor({ state: 'detached' });
    await wait(900);
    themes.push(await picture());
  }

  const save = (name, data) => writeFileSync(join(OUT, name), Buffer.from(data.split(',')[1], 'base64'));
  const draw = (job, input) => page.evaluate(async ([source, data]) => {
    const load = async (b) => { const i = new Image(); i.src = `data:image/png;base64,${b}`; await i.decode(); return i; };
    const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; return [c, x]; };
    const jobs = {
      async plain(b) {
        const i = await load(b);
        const [c, x] = canvas(i.width, i.height);
        x.roundRect(0, 0, i.width, i.height, 14);
        x.clip();
        x.drawImage(i, 0, 0);
        return c.toDataURL('image/webp', 0.9);
      },
      // The same window in four looks, cut into slanted strips.
      async themes(list) {
        const images = await Promise.all(list.map(load));
        const { width: w, height: h } = images[0];
        const [c, x] = canvas(w, h);
        x.roundRect(0, 0, w, h, 14);
        x.clip();
        const slant = 90;
        images.forEach((i, n) => {
          const from = n ? (w * n) / images.length : -slant;
          x.save();
          x.beginPath();
          x.moveTo(from + (n ? slant / 2 : 0), 0); x.lineTo(w + slant, 0); x.lineTo(w + slant, h); x.lineTo(from - (n ? slant / 2 : 0), h);
          x.clip();
          x.drawImage(i, 0, 0);
          x.restore();
          if (!n) return;
          x.strokeStyle = 'rgba(255,255,255,.85)';
          x.lineWidth = 3;
          x.beginPath();
          x.moveTo(from + slant / 2, 0); x.lineTo(from - slant / 2, h);
          x.stroke();
        });
        return c.toDataURL('image/webp', 0.9);
      },
      async tray({ sprite, top, cell }) {
        const i = await load(sprite);
        const [c, x] = canvas(1348, 865);
        x.roundRect(0, 0, 1348, 865, 14);
        x.clip();
        const back = x.createLinearGradient(0, 0, 1348, 865);
        back.addColorStop(0, '#0d3f86'); back.addColorStop(1, '#7fb4db');
        x.fillStyle = back; x.fillRect(0, 0, 1348, 865);
        x.fillStyle = 'rgba(18,24,38,.92)'; x.beginPath(); x.roundRect(90, 300, 1168, 265, 40); x.fill();
        [0, 3, 12, 28].forEach((n, k) => x.drawImage(i, n * cell, top, cell, cell, 160 + k * 285, 346, 172, 172));
        return c.toDataURL('image/webp', 0.9);
      },
      async logo(b) {
        const i = await load(b);
        const [c, x] = canvas(256, 256);
        x.drawImage(i, 0, 0, 256, 256);
        return c.toDataURL('image/png');
      },
    };
    return jobs[source](data);
  }, [job, input]);

  for (const [name, shot] of Object.entries(SHOTS)) save(`${name}.webp`, await draw('plain', base64(`shots/${shot}.png`)));
  save('themes.webp', await draw('themes', themes));
  save('tray.webp', await draw('tray', { sprite: base64('src/main/tray.png'), top: SIZES.slice(0, -1).reduce((a, b) => a + b, 0), cell: SIZES.at(-1) }));
  save('logo.png', await draw('logo', base64('scripts/mac-icon.png')));
} finally {
  await app.evaluate(({ app: a }) => a.exit()).catch(() => {});
  demo.close();
  await new Promise((r) => { setTimeout(r, 1500); });
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit();
