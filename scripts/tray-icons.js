// Draws the tray icon and every count into one image: a column per count (none, then 1 to 99)
// and a row per size Windows asks for. Run after changing the app icon: node scripts/tray-icons.js
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { SIZES, COLUMNS } from '../src/main/tray-sprite.js';

const icon = readFileSync(new URL('../src/renderer/icon.ico', import.meta.url)).toString('base64');
const folder = mkdtempSync(join(tmpdir(), 'drift-icons-'));
const main = join(folder, 'main.cjs');
writeFileSync(main, "const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL('data:text/html,x'));");
const app = await _electron.launch({ executablePath: electronPath, args: [main] });
const page = await app.firstWindow();
const url = await page.evaluate(async ({ icon: data, sizes, columns }) => {
  const image = new Image();
  image.src = `data:image/x-icon;base64,${data}`;
  await image.decode();
  const cell = sizes.at(-1);
  const canvas = document.createElement('canvas');
  canvas.width = columns * cell;
  canvas.height = sizes.reduce((sum, n) => sum + n, 0);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  let top = 0;
  for (const s of sizes) {
    for (let n = 0; n < columns; n += 1) {
      const left = n * cell;
      if (!n) {
        ctx.drawImage(image, left, top, s, s);
        continue;
      }
      // The number takes the whole icon: a badge in its corner is too small to read.
      ctx.fillStyle = '#d3150f';
      ctx.beginPath();
      ctx.roundRect(left, top, s, s, s * 0.2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = '700 100px "Segoe UI"';
      const text = String(n);
      const m = ctx.measureText(text);
      const wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
      const tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      const edge = Math.round(s / 16);
      const high = (s - 4 * edge) / tall;
      const across = Math.min(high * 1.15, (s - 2 * edge) / wide);
      ctx.save();
      ctx.translate(left + s / 2, top + s / 2);
      ctx.scale(across, high);
      ctx.fillText(text, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      ctx.restore();
    }
    top += s;
  }
  return canvas.toDataURL('image/png');
}, { icon, sizes: SIZES, columns: COLUMNS });
await app.close();
rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
writeFileSync(new URL('../src/main/tray.png', import.meta.url), Buffer.from(url.split(',')[1], 'base64'));
