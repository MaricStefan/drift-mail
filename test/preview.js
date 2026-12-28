// Opens good, locked, damaged and hostile attachments in the real app.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { makePdf, makePng, sitePlan } from './files.js';
import { startServer } from './server.js';

mkdirSync('shots', { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'drift-preview-'));
const SECRET = 'marmalade-lighthouse-7719';
const line = (text) => `BT /F1 20 Tf 60 700 Td (${text}) Tj ET`;
const from = { name: 'Jonas Weber', address: 'jonas@northlight.test' };
const server = await startServer({
  user: 'mila@northlight.test', password: 'demo-only',
  messages: [
    { from, to: 'mila@northlight.test', subject: 'Good files', text: 'Here they are.', date: new Date(), attachments: [
      { filename: 'site-plan.pdf', content: sitePlan() }, { filename: 'view.png', content: makePng() },
      { filename: 'notes.txt', content: `<script>alert(1)</script>\n${SECRET}\n` }, { filename: 'archive.zip', content: Buffer.from('PK\x03\x04zip') },
    ] },
    { from, to: 'mila@northlight.test', subject: 'Odd files', text: 'Careful.', date: new Date(Date.now() - 1e6), attachments: [
      { filename: 'locked.pdf', content: makePdf([line('Inside the locked file')], { password: 'sesame' }) },
      { filename: 'scripted.pdf', content: makePdf([line(`Quiet page ${SECRET}`)], { script: "app.alert\\('x'\\); app.launchURL\\('https://evil.example.test/js'\\);", link: 'https://evil.example.test/link' }) },
      { filename: 'damaged.pdf', content: Buffer.from('%PDF-1.7\nnot really a pdf') },
    ] },
  ],
});
const accounts = [{ id: 'a', provider: 'custom', name: 'Mila', password: 'demo-only', ...server.account }];
const problems = [];
const requests = [];
let app;
try {
  app = await _electron.launch({ executablePath: electronPath, args: ['.'], env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts }) } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy/.test(m.text()) && !/example\.com|unsafe-eval|drift:\/\/app/.test(m.text())) problems.push(m.text()); });
  page.on('dialog', (d) => { problems.push(`dialog ${d.message()}`); d.dismiss(); });
  page.on('request', (r) => requests.push(r.url()));
  // Record instead of really opening the browser.
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (url) => { globalThis.opened.push(url); }; });
  const opened = () => app.evaluate(() => globalThis.opened);
  const shot = (name) => page.screenshot({ path: `shots/${name}.png` });
  const view = page.frameLocator('.preview iframe');
  const sheet = page.locator('.preview');
  const openMail = (subject) => page.locator('.row').filter({ hasText: subject }).locator('.open').click();
  const openFile = (name) => page.getByRole('button', { name: `Open ${name}` }).or(page.locator(`.look[title="Open ${name}"]`)).first().click();
  const gone = () => sheet.waitFor({ state: 'detached' });

  await openMail('Good files');
  await openFile('site-plan.pdf');
  await view.getByText('North entrance').waitFor();
  await sheet.getByText('Page 1 of 2').waitFor();
  await page.waitForTimeout(1200);
  await shot('19-pdf');

  // The glass must not blur what is in front of it.
  const sharp = await app.evaluate(async ({ BrowserWindow }) => {
    const pixels = (await BrowserWindow.getAllWindows()[0].webContents.capturePage({ x: 95, y: 60, width: 300, height: 50 })).toBitmap();
    let most = 0;
    for (let i = 4; i < pixels.length; i += 4) most = Math.max(most, Math.abs(pixels[i] - pixels[i - 4]));
    return most;
  });
  assert.ok(sharp > 120, `the preview looks blurred (${sharp})`);

  // Zoom, scroll, and links that ask first.
  const width = () => view.locator('.page').first().evaluate((el) => el.offsetWidth);
  const before = await width();
  await sheet.getByRole('button', { name: /Zoom in/ }).click();
  await page.waitForTimeout(300);
  assert.ok((await width()) > before);
  await sheet.getByRole('button', { name: /^Fit/ }).click();
  await view.locator('a[href*="constraints"]').first().click();
  await sheet.getByText('Open example.test in your browser?').waitFor();
  assert.deepEqual(await opened(), []);
  await page.waitForTimeout(300);
  await shot('20-pdf-link');
  await sheet.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(await opened(), ['https://example.test/site/constraints']);
  await view.locator('#scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await sheet.getByText('Page 2 of 2').waitFor();

  // The frame is walled off from the app, the disk and the network.
  const frame = page.frames().find((f) => f.url().startsWith('drift://viewer'));
  const walls = await frame.evaluate(async () => {
    const attempt = async (job) => { try { const r = await job(); return r?.status ?? 'ok'; } catch { return 'blocked'; } };
    return {
      bridge: typeof window.mail, node: typeof window.require,
      parent: await attempt(() => parent.document.title),
      web: await attempt(() => fetch('https://example.com/')),
      app: await attempt(() => fetch('drift://app/index.html')),
      escape: await attempt(() => fetch('drift://viewer/pdfjs/%2e%2e%5c%2e%2e%5cpackage.json')),
      escape2: await attempt(() => fetch('drift://viewer/..%2f..%2f..%2fpackage.json')),
      evaluate: await attempt(() => new Function('return 1')()),
      wasm: await attempt(async () => { for (const n of ['openjpeg', 'jbig2', 'qcms_bg']) await WebAssembly.compileStreaming(fetch(`pdfjs/wasm/${n}.wasm`)); }),
    };
  });
  assert.deepEqual(walls, { bridge: 'undefined', node: 'undefined', parent: 'blocked', web: 'blocked', app: 'blocked', escape: 404, escape2: 404, evaluate: 'blocked', wasm: 'ok' });

  await sheet.getByRole('button', { name: 'Next file' }).click();
  await view.locator('img').waitFor();
  await sheet.getByText('900 × 600').waitFor();
  await page.waitForTimeout(500);
  await shot('21-image');
  await sheet.getByRole('button', { name: 'Next file' }).click();
  await view.getByText('<script>alert(1)</script>').waitFor();
  await page.waitForTimeout(400);
  await shot('22-text');
  await page.keyboard.press('Escape');
  await gone();
  assert.equal(await page.locator('.look[title="Open archive.zip"]').count(), 0);
  await page.getByTitle('Save archive.zip').waitFor();

  await openMail('Odd files');
  await openFile('locked.pdf');
  await view.getByText('This file is locked').waitFor();
  await page.waitForTimeout(600);
  await shot('23-locked');
  await view.getByLabel('Password').fill('wrong');
  await view.getByRole('button', { name: 'Open' }).click();
  await view.getByText('did not work').waitFor();
  await view.getByLabel('Password').fill('sesame');
  await view.getByLabel('Password').press('Enter');
  await view.getByText('Inside the locked file').waitFor();
  await sheet.getByRole('button', { name: 'Next file' }).click();
  await view.getByText('Quiet page').waitFor();
  await page.waitForTimeout(1500);
  await sheet.getByRole('button', { name: 'Next file' }).click();
  await sheet.getByText('This file is damaged').waitFor();
  await sheet.getByRole('button', { name: /^Close/ }).click();
  await gone();
  assert.equal((await opened()).length, 1, 'nothing opened by itself');
  assert.deepEqual(requests.filter((u) => !/^(drift|blob|data|about):/.test(u)), [], 'no network requests');
  assert.deepEqual(problems, []);
  await app.close();
  app = null;

  const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const leaked = walk(profile).filter((p) => { const b = readFileSync(p); return b.includes(SECRET) || b.includes(Buffer.from(SECRET, 'utf16le')); });
  assert.deepEqual(leaked, [], 'no attachment content on disk');
  console.log('Preview checks passed.');
} catch (err) {
  console.error(err, problems);
  await app?.windows()[0]?.screenshot({ path: 'shots/failure.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  server.close?.();
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit();
