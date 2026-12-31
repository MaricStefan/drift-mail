// Draws the tray icon with every count on it into one image: a column per count (none, 1 to 9, 9+)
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
      ctx.drawImage(image, left, top, s, s);
      if (!n) continue;
      const text = n === columns - 1 ? '9+' : String(n);
      const d = Math.round(s * 0.66);
      const x = left + s - d / 2;
      const y = top + d / 2;
      ctx.fillStyle = '#e0241f';
      ctx.beginPath();
      ctx.arc(x, y, d / 2, 0, 7);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = `700 ${d * (text.length === 1 ? 0.86 : 0.58)}px "Segoe UI"`;
      const m = ctx.measureText(text);
      ctx.fillText(text, x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    }
    top += s;
  }
  return canvas.toDataURL('image/png');
}, { icon, sizes: SIZES, columns: COLUMNS });
await app.close();
rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
writeFileSync(new URL('../src/main/tray.png', import.meta.url), Buffer.from(url.split(',')[1], 'base64'));
