// Reading sizes, the white-space fixes, settings and the tray, in the real app.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { startServer } from './server.js';

const from = { name: 'Shop', address: 'shop@example.test' };
const mail = (subject, html, hours) => ({ from, to: 'me@example.test', subject, html, text: 'x', date: new Date(Date.now() - hours * 36e5) });
const wide = '<table width="700"><tr><td width="700">A line of text that has to wrap when it is shown large, so nobody scrolls sideways to read it to the end.</td></tr></table>';
const server = await startServer({ user: 'me@example.test', password: 'demo-only', messages: [
  mail('Tall page', '<style>.a{min-height:100vh}</style><div class="a" style="height: 100dvh"><p>Hello there</p></div>', 1),
  mail('Blocked pictures', '<p>Sale</p><img src="https://images.example.test/a.jpg" width="600" height="700"><img src="https://images.example.test/b.jpg" height="500" alt="Our shoes">', 2),
  mail('Wide', wide, 3),
  mail('Last one', '<p>End</p>', 4),
] });
const profile = mkdtempSync(join(tmpdir(), 'drift-options-'));
const accounts = [{ id: 'a', provider: 'custom', name: 'Me', password: 'demo-only', ...server.account }];
const problems = [];
const launch = async () => {
  const app = await _electron.launch({ executablePath: electronPath, args: ['.'], env: { ...process.env, DRIFT_DEMO: JSON.stringify({ profile, accounts }) } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.locator('.row').first().waitFor();
  return { app, page };
};
const MAC = process.platform === 'darwin';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let app;
try {
  let page;
  ({ app, page } = await launch());
  const row = (text) => page.locator('.row').filter({ hasText: text });
  const open = async (text) => { await row(text).locator('.open').click(); await page.getByRole('heading', { name: text }).waitFor(); await page.locator('.paper:not(.waiting) iframe').waitFor(); await wait(700); };
  const height = () => page.locator('.paper iframe').evaluate((el) => el.offsetHeight);
  const settings = () => page.getByRole('button', { name: 'Settings' }).click();
  const inside = page.frameLocator('.paper iframe');

  // Mail sized to the window must not grow, and blocked pictures must not leave holes.
  await open('Tall page');
  const first = await height();
  await wait(1200);
  assert.ok(first < 250 && first === (await height()), `grew to ${await height()}`);
  await open('Blocked pictures');
  assert.ok((await height()) < 250);
  await inside.getByText('Our shoes').waitFor();

  // Zoom by button and keyboard; wide mail re-wraps; the size is kept.
  await open('Wide');
  const small = await inside.locator('td').evaluate((el) => el.getBoundingClientRect().height);
  await page.getByRole('button', { name: 'Larger text' }).click();
  await page.keyboard.press('ControlOrMeta+=');
  await page.keyboard.press('ControlOrMeta+=');
  await page.keyboard.press('ControlOrMeta+=');
  await page.locator('.zoom').getByText('175%').waitFor();
  await wait(300);
  assert.ok((await inside.locator('td').evaluate((el) => el.getBoundingClientRect().height)) > small * 1.5);
  assert.ok(await inside.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'no sideways scrolling');

  // Dark mail, reading marks, density and app size.
  await settings();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.getByRole('button', { name: 'Never', exact: true }).click();
  await page.getByText('Compact list').click();
  await page.getByRole('button', { name: 'Large', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('.sheet').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape'); // on a small screen the list is hidden while an email is open
  await page.locator('.reader').waitFor({ state: 'detached' });
  await open('Last one');
  assert.match(await inside.locator('html').evaluate((el) => getComputedStyle(el).filter), /invert/);
  assert.equal(await row('Last one').evaluate((el) => el.classList.contains('unseen')), true);
  await page.getByRole('button', { name: 'Mark read' }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('.row.unseen')].some((r) => r.textContent.includes('Last one')));
  await page.keyboard.press('Escape');
  await page.locator('.reader').waitFor({ state: 'detached' });
  assert.equal(await row('Last one').evaluate((el) => el.offsetHeight), 62);
  assert.ok(Math.abs((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor())) - 1.15) < 0.01);
  const hold = () => page.evaluate(() => {
    const real = Element.prototype.animate;
    window.playAgain = () => { Element.prototype.animate = real; };
    Element.prototype.animate = function paused(...args) { const a = real.apply(this, args); a.pause(); return a; };
  });
  // Things still close when the system has paused animations.
  await page.getByRole('button', { name: 'Compose' }).click();
  await page.locator('.composer textarea').waitFor();
  await hold();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
  await page.evaluate(() => window.playAgain());
  await settings();
  await page.locator('.sheet').waitFor();
  await hold();
  await page.keyboard.press('Escape');
  await page.locator('.sheet').waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.veil').waitFor({ state: 'detached', timeout: 5000 });
  await page.evaluate(() => window.playAgain());
  // Without the tray, closing the window quits. On a Mac it hides, and a click on the Dock icon brings it back.
  if (MAC) {
    const press = (menu, item) => app.evaluate(({ Menu }, [m, i]) => { Menu.getApplicationMenu().items.find((x) => x.label === m).submenu.items.find((x) => x.label === i).click(); }, [menu, item]);
    // Repeated, because macOS does not always notice at once that the window is back, and then holds animations.
    const back = [];
    const missed = [];
    await page.evaluate(() => {
      window.clicks = [];
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        window.addEventListener(type, (e) => {
          const on = e.target.closest?.('button')?.getAttribute('aria-label') ?? e.target.className ?? e.target.nodeName;
          window.clicks.push({ type, on, x: Math.round(e.clientX), y: Math.round(e.clientY), at: Math.round(performance.now()) });
        }, true);
      }
    });
    for (let i = 0; i < 40; i += 1) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
      await wait(i % 3 * 700);
      await app.evaluate(({ app: a }) => { a.emit('activate', {}, false); });
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
      back.push(await page.evaluate(() => Promise.race([
        new Promise((r) => { requestAnimationFrame(() => r('drawing')); }),
        new Promise((r) => { setTimeout(() => r(`${document.visibilityState}, not drawing`), 1000); }),
      ])));
      await press('File', 'New Message');
      await page.locator('.composer textarea').waitFor();
      await page.evaluate(() => { window.clicks = []; });
      await page.getByRole('button', { name: 'Discard' }).click();
      const closed = () => page.locator('.composer').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
      if (await closed()) continue;
      const found = await page.evaluate(() => ({
        clicks: window.clicks, now: Math.round(performance.now()), state: document.visibilityState, focus: document.hasFocus(),
        button: document.querySelector('.composer [aria-label="Discard"]').getBoundingClientRect().toJSON(),
        moving: document.querySelector('.composer').getAnimations().map((a) => [a.playState, a.pending, a.currentTime]),
      }));
      console.log('Still open after Discard:', JSON.stringify(found));
      // A click that reached the button has to close the window. One that macOS or the test lost may be repeated.
      assert.ok(!found.clicks.some((c) => c.type === 'click' && c.on === 'Discard'), 'Discard was clicked, but the message stayed open');
      missed.push(i);
      await page.getByRole('button', { name: 'Discard' }).click();
      assert.ok(await closed(), 'the second Discard closes the message');
    }
    console.log(`Reopened from the Dock ${back.length} times: ${[...new Set(back)].map((b) => `${b} ${back.filter((x) => x === b).length}`).join(', ')}; lost clicks: ${missed.length}`);
    await press(await app.evaluate(({ app: a }) => a.name), 'Settings…');
    await page.getByText('Show in the menu bar').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.some((x) => x.role === 'editmenu')), 'copy and paste need the Edit menu');
    await Promise.all([app.waitForEvent('close'), app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); })]);
  } else {
    await Promise.all([app.waitForEvent('close'), app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 50); })]);
  }

  ({ app, page } = await launch());
  await open('Wide');
  await page.locator('.zoom').getByText('175%').waitFor();
  assert.ok(Math.abs((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor())) - 1.15) < 0.01, 'app size is kept');
  await app.evaluate(({ Menu, Tray }) => {
    const setTip = Tray.prototype.setToolTip;
    Tray.prototype.setToolTip = function remember(text) { globalThis.tip = text; return setTip.call(this, text); };
    const setImage = Tray.prototype.setImage;
    Tray.prototype.setImage = function remember(image) { globalThis.pictures = [...(globalThis.pictures ?? []), image.isEmpty() ? '' : image.toDataURL({ scaleFactor: 2 })]; return setImage.call(this, image); };
    const real = Menu.buildFromTemplate;
    Menu.buildFromTemplate = (items) => { globalThis.trayItems = items; return real(items); };
  });
  const choose = (label) => app.evaluate((_e, name) => { globalThis.trayItems.find((i) => i.label === name).click(); }, label);
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  const close = () => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  await settings();
  await page.getByText(MAC ? 'Show in the menu bar' : 'Keep running in the tray').click();
  await page.keyboard.press('Escape');

  // Closing hides at once and comes straight back.
  await close();
  assert.deepEqual(await windows(), [false]);
  await choose('Open Drift Mail');
  assert.deepEqual(await windows(), [true]);

  // An open message being written keeps the window alive.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Compose' }).click();
  await page.locator('.composer textarea').fill('Not lost');
  await close();
  await wait(33000);
  assert.deepEqual(await windows(), [false], 'kept while writing');
  await choose('Open Drift Mail');
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Not lost');
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.locator('.composer').waitFor({ state: 'detached' });

  // Left alone, the window is released, and mail still arrives.
  await close();
  await wait(33000);
  assert.deepEqual(await windows(), []);
  await wait(6000);
  const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((p) => p.pid));
  const bytes = MAC ? 1024 * execFileSync('ps', ['-o', 'rss=', '-p', pids.join(',')]).toString().trim().split(/\s+/).reduce((sum, n) => sum + Number(n), 0) : execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "${pids.map((p) => `IDProcess=${p}`).join(' OR ')}" | Measure-Object WorkingSetPrivate -Sum).Sum`]);
  console.log(`In the tray: ${Math.round(Number(bytes) / 1048576)} MB`);
  // New emails are counted on the icon, and reading them elsewhere takes them off again.
  const tip = () => app.evaluate(() => globalThis.tip);
  const tipIs = async (text) => { for (let i = 0; i < 40 && (await tip()) !== text; i += 1) await wait(150); assert.equal(await tip(), text); };
  await server.deliver({ from, to: 'me@example.test', subject: 'While away', text: 'Hi', date: new Date() });
  await tipIs('Drift Mail, 1 new email');
  await server.deliver({ from, to: 'me@example.test', subject: 'Another', text: 'Hi', date: new Date() });
  await tipIs('Drift Mail, 2 new emails');
  if (MAC) assert.equal(await app.evaluate(({ app: a }) => a.dock.getBadge()), '2');
  const pictures = await app.evaluate(() => globalThis.pictures.slice(-2));
  assert.ok(pictures.every((p) => p.length > 300) && pictures[0] !== pictures[1], 'each count has its own picture');
  const [again] = await Promise.all([app.waitForEvent('window'), choose('New message')]);
  page = again;
  page.on('pageerror', (e) => problems.push(e.message));
  await page.locator('.composer textarea').waitFor();
  const fresh = page.locator('.row.new');
  await page.locator('.row.new').filter({ hasText: 'While away' }).waitFor();
  assert.equal(await fresh.count(), 2, 'both highlighted, nothing else');
  await tipIs('Drift Mail, 2 new emails'); // opening the window alone changes nothing
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.locator('.composer').waitFor({ state: 'detached' });
  await wait(900);
  await page.screenshot({ path: 'shots/24-new.png' });

  // Passing over does nothing; resting on one, or opening one, takes it off both places.
  const middle = async (text) => { const r = await page.locator('.row').filter({ hasText: text }).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const box = await page.locator('.list').boundingBox();
  await page.mouse.move(...(await middle('Another')));
  await wait(60);
  await page.mouse.move(box.x + box.width + 200, box.y + 100);
  await wait(500);
  assert.equal(await fresh.count(), 2);
  await page.mouse.move(...(await middle('Another')));
  await tipIs('Drift Mail, 1 new email');
  assert.equal(await fresh.count(), 1);
  assert.equal(await page.locator('.row.unseen').filter({ hasText: 'Another' }).count(), 1, 'pointing does not mark as read');
  await page.locator('.row').filter({ hasText: 'While away' }).locator('.open').click();
  await tipIs('Drift Mail');
  assert.equal(await fresh.count(), 0);

  // An email read on another device stops being new here.
  await server.deliver({ from, to: 'me@example.test', subject: 'Read on the phone', text: 'Hi', date: new Date() });
  await tipIs('Drift Mail, 1 new email');
  await page.evaluate(async () => { const { uids, path } = await window.mail.all('a', { query: 'phone' }); await window.mail.setFlag({ accountId: 'a', path, uids }, 'seen', true); });
  await tipIs('Drift Mail');
  await page.waitForFunction(() => !document.querySelector('.row.new'));

  await page.evaluate(() => window.mail.setSetting('trayCount', 'unread'));
  await wait(1500);
  const { uids: left } = await page.evaluate(() => window.mail.all('a', { unseen: true }));
  assert.ok(left.length > 0);
  await tipIs(`Drift Mail, ${left.length} unread ${left.length === 1 ? 'email' : 'emails'}`);
  await page.evaluate(() => window.mail.setSetting('trayCount', 'off'));
  await tipIs('Drift Mail');

  // What was new stays new after a restart, together with what came in between.
  await page.evaluate(() => window.mail.setSetting('trayCount', 'new'));
  await server.deliver({ from, to: 'me@example.test', subject: 'Before closing', text: 'Hi', date: new Date() });
  await tipIs('Drift Mail, 1 new email');
  await Promise.all([app.waitForEvent('close'), app.evaluate(() => { setTimeout(() => globalThis.trayItems.at(-1).click(), 50); })]);
  await server.deliver({ from, to: 'me@example.test', subject: 'Overnight', text: 'Hi', date: new Date() });
  ({ app, page } = await launch());
  for (const text of ['Before closing', 'Overnight']) await page.locator('.row.new').filter({ hasText: text }).waitFor();
  assert.equal(await page.locator('.row.new').count(), 2);
  if (MAC) assert.equal(await app.evaluate(({ app: a }) => a.dock.getBadge()), '2');
  assert.deepEqual(problems, []);
  await Promise.all([app.waitForEvent('close'), app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); })]);
  app = null;
  console.log('Option checks passed.');
} catch (err) {
  console.error(err, problems);
  await app?.windows()[0]?.screenshot({ path: 'shots/failure.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.evaluate(({ app: a }) => a.exit()).catch(() => {});
  server.close?.();
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit();
