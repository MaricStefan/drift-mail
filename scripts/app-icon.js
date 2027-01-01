// Makes the app icons for Windows and macOS from scripts/icon.webp, and the extension's icons, in a hidden Chrome.
// node scripts/app-icon.js [folder of stemail-extension], then node scripts/tray-icons.js
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const extension = process.argv[2];
const WINDOWS = [16, 20, 24, 32, 48, 64, 128, 256];
const EXTENSION = [16, 32, 48, 128];

// Up to 24 pixels the picture gets too faint, so those sizes have a larger envelope and a darker flap.
const SMALL = 24;
const small = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">
<defs><linearGradient id="tile" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5a3fb8"/><stop offset=".55" stop-color="#33207f"/><stop offset="1" stop-color="#2a1050"/></linearGradient></defs>
<rect width="16" height="16" rx="3.6" fill="url(#tile)"/>
<rect x="2" y="3" width="12" height="10" rx="1.8" fill="#e4deff"/>
<path d="M3.4 5 8 8.7 12.6 5" fill="none" stroke="#5b32dc" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const sizes = [...new Set([...WINDOWS, ...EXTENSION])];
const pictures = await page.evaluate(async ({ picture, drawing, list, limit }) => {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const canvas = (size) => { const c = Object.assign(document.createElement('canvas'), { width: size, height: size }); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; return [c, x]; };
  const art = await load(picture);

  // Clears the almost invisible specks around the tile and finds its edges.
  const [clean, pen] = canvas(art.width);
  pen.drawImage(art, 0, 0);
  const data = pen.getImageData(0, 0, art.width, art.width);
  let [left, top, right, bottom] = [art.width, art.width, 0, 0];
  for (let i = 3; i < data.data.length; i += 4) {
    if (data.data[i] < 24) { data.data[i] = 0; continue; }
    if (data.data[i] < 128) continue;
    const x = ((i - 3) / 4) % art.width;
    const y = Math.floor((i - 3) / 4 / art.width);
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  pen.putImageData(data, 0, 0);

  const out = {};
  for (const size of list) {
    const [c, x] = canvas(size);
    x.drawImage(size <= limit ? await load(`data:image/svg+xml,${encodeURIComponent(drawing.replace('width="16" height="16">', `width="${size}" height="${size}">`))}`) : clean, 0, 0, size, size);
    out[size] = c.toDataURL('image/png').split(',')[1];
  }
  // macOS wants the tile 824 pixels wide on a 1024 canvas, with a soft shadow.
  const [c, x] = canvas(1024);
  const scale = 824 / Math.max(right - left, bottom - top);
  const [w, h] = [(right - left) * scale, (bottom - top) * scale];
  Object.assign(x, { shadowColor: 'rgba(0,0,0,.32)', shadowBlur: 28, shadowOffsetY: 12 });
  x.drawImage(clean, left, top, right - left, bottom - top, (1024 - w) / 2, (1024 - h) / 2, w, h);
  out.mac = c.toDataURL('image/png').split(',')[1];
  return out;
}, { picture: `data:image/webp;base64,${readFileSync(new URL('./icon.webp', import.meta.url), 'base64')}`, drawing: small, list: sizes, limit: SMALL });
await browser.close();

const png = (key) => Buffer.from(pictures[key], 'base64');
const list = Buffer.alloc(6 + 16 * WINDOWS.length);
list.writeUInt16LE(1, 2);
list.writeUInt16LE(WINDOWS.length, 4);
let at = list.length;
WINDOWS.forEach((size, n) => {
  const entry = 6 + 16 * n;
  list.writeUInt8(size % 256, entry); // 0 stands for 256
  list.writeUInt8(size % 256, entry + 1);
  list.writeUInt16LE(1, entry + 4);
  list.writeUInt16LE(32, entry + 6);
  list.writeUInt32LE(png(size).length, entry + 8);
  list.writeUInt32LE(at, entry + 12);
  at += png(size).length;
});
writeFileSync(new URL('../src/renderer/icon.ico', import.meta.url), Buffer.concat([list, ...WINDOWS.map(png)]));
writeFileSync(new URL('./mac-icon.png', import.meta.url), png('mac'));
if (extension) for (const size of EXTENSION) writeFileSync(join(extension, 'src/icons', `${size}.png`), png(size));
