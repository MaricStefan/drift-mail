// Draws the app icon in the shape macOS expects. Run after changing the design: node scripts/mac-icon.js
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright-core';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b3a72"/><stop offset=".5" stop-color="#8b4c82"/><stop offset=".85" stop-color="#e58a80"/></linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset=".5" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity=".45"/></linearGradient>
<clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="186"/></clipPath>
<filter id="shade" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-opacity=".32"/></filter>
</defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="#3b3a72" filter="url(#shade)"/>
<g clip-path="url(#tile)">
<rect x="100" y="100" width="824" height="824" fill="url(#sky)"/>
<circle cx="512" cy="560" r="112" fill="#ffe2ad"/>
<path d="M100 780 L300 520 L440 700 L540 780 L690 570 L924 800 V924 H100Z" fill="#132347"/>
<path d="M100 226 L512 560 L924 226" fill="none" stroke="#fff" stroke-width="62" stroke-linejoin="round"/>
</g>
<rect x="106" y="106" width="812" height="812" rx="180" fill="none" stroke="url(#rim)" stroke-width="12"/>
</svg>`;
const app = await _electron.launch({ executablePath: electronPath, args: [fileURLToPath(new URL('./blank.cjs', import.meta.url))] });
const page = await app.firstWindow();
const url = await page.evaluate(async (source) => {
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 });
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas.toDataURL('image/png');
}, svg);
await app.close();
writeFileSync(new URL('./mac-icon.png', import.meta.url), Buffer.from(url.split(',')[1], 'base64'));
