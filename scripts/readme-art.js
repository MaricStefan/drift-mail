// Draws the banner, the download buttons and the link previews for the GitHub pages, in a hidden Chrome.
// node scripts/readme-art.js [folder of stemail-extension, after node pictures.js there]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const OUT = '.github/assets';
const extension = process.argv[2];
const url = (file) => `data:image/${file.endsWith('png') ? 'png' : 'webp'};base64,${readFileSync(file, 'base64')}`;
const logo = url(join(OUT, 'logo.png'));
const hero = url(join(OUT, 'hero.webp'));

const ridge = (fill, points) => `<path fill="${fill}" d="M0 400 ${points} L1600 400Z"/>`;
const scene = `<svg class="scene" viewBox="0 0 1600 400" preserveAspectRatio="none">
  ${ridge('#7a3b7e', 'L0 190 L190 90 L330 175 L520 40 L700 170 L850 95 L1010 190 L1190 50 L1360 165 L1480 105 L1600 180')}
  ${ridge('#4b2a68', 'L0 270 L160 200 L340 275 L560 150 L760 270 L930 205 L1120 290 L1330 165 L1600 285')}
  ${ridge('#251a48', 'L0 340 L240 275 L470 345 L720 260 L990 350 L1260 270 L1600 345')}</svg>`;
const css = `*{box-sizing:border-box;margin:0}body{width:max-content;background:transparent;color:#fff;font-family:"Segoe UI Variable Display","Segoe UI",sans-serif}
#art{position:relative;overflow:hidden;background:radial-gradient(circle at 50% 46%,#ffd9a0 0,#ffb37a66 12%,transparent 34%),linear-gradient(#1d1747,#4a2a72 30%,#b8436f 62%,#ffa45e)}
.scene{position:absolute;left:0;bottom:0;width:100%}
h1{font-weight:700;letter-spacing:-.03em;line-height:1}
.num{display:inline-grid;place-items:center;background:#d3150f;font-weight:700}
.shot{display:block;box-shadow:0 30px 80px #0b0a2acc,0 0 0 1.5px #ffffff38}`;

const banner = `<div id="art" style="width:1600px;height:1180px;border-radius:36px;text-align:center;padding-top:64px">
  <div style="height:560px;position:absolute;inset:auto 0 0">${scene.replace('class="scene"', 'class="scene" style="height:100%"')}</div>
  <div style="position:relative"><div style="display:flex;justify-content:center;align-items:center;gap:30px"><img src="${logo}" width="118"><h1 style="font-size:118px;padding-bottom:12px">Stemail</h1></div>
  <p style="font-size:38px;margin:20px 0 46px;font-weight:600">A calm, beautiful email app for your desktop</p>
  <img class="shot" src="${hero}" style="width:1320px;margin:auto;border-radius:22px"></div></div>`;

const windows = '<path d="M2 5.2 10.6 4v8H2zM11.8 3.8 22 2.3V12H11.8zM2 13.2h8.6v8L2 20zM11.8 13.2H22v9.7l-10.2-1.5z"/>';
const down = '<path d="M12 3v12m-5-5 5 5 5-5M4 20.5h16" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
const browser = '<path d="M3 5.5h18v13H3zM3 9.5h18M6 7.5h.01" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>';
const button = (icon, top, small, fill) => `<div id="art" style="display:flex;align-items:center;gap:24px;width:560px;height:132px;white-space:nowrap;padding:0 36px;border-radius:66px;background:${fill};box-shadow:inset 0 0 0 2px #ffffff40">
  <svg viewBox="0 0 24 24" width="52" fill="#fff">${icon}</svg><div><b style="display:block;font-size:36px;line-height:1.15">${top}</b><span style="font-size:24px">${small}</span></div></div>`;

const social = (title, line, side) => `<div id="art" style="width:1280px;height:640px"><div style="height:330px;position:absolute;inset:auto 0 0">${scene.replace('class="scene"', 'class="scene" style="height:100%"')}</div>
  <div style="position:absolute;left:76px;top:150px;width:500px"><img src="${logo}" width="120"><h1 style="font-size:${title.length > 9 ? 76 : 104}px;margin:26px 0 20px">${title}</h1><p style="font-size:33px;line-height:1.3;font-weight:600">${line}</p></div>${side}</div>`;

const art = {
  'banner.webp': [banner, 1.25],
  'get-windows.webp': [button(windows, 'Download for Windows', 'Windows 10 or 11', '#7a2f66'), 1],
  'get-mac.webp': [button(down, 'Download for Mac', 'macOS 13 or newer, beta', '#4b2a68'), 1],
  'social.png': [social('Stemail', 'A calm, beautiful email app for Windows and Mac', `<img class="shot" src="${hero}" style="position:absolute;left:620px;top:86px;width:900px;border-radius:18px">`), 1],
};
const jobs = [[OUT, art]];
if (extension) {
  const popup = (name) => url(join(extension, 'shots', `${name}.png`));
  const bar = `<div style="display:flex;align-items:center;gap:26px;height:92px;padding:0 30px;border-radius:26px;background:#f3eef8;color:#3a3350;box-shadow:0 20px 50px #0b0a2a99">
    <div style="flex:1;height:52px;border-radius:26px;background:#fff;padding:0 26px;font-size:24px;line-height:50px;text-align:left">mail.google.com</div><div class="num" style="width:62px;height:62px;border-radius:13px;color:#fff;font-size:44px">8</div></div>`;
  const wide = `<div id="art" style="width:1600px;height:1040px;border-radius:36px"><div style="height:480px;position:absolute;inset:auto 0 0">${scene.replace('class="scene"', 'class="scene" style="height:100%"')}</div>
    <div style="position:absolute;left:96px;top:210px;width:660px"><img src="${logo}" width="130"><h1 style="font-size:92px;margin:30px 0 26px">Stemail<br>for Gmail</h1><p style="font-size:38px;line-height:1.35;font-weight:600">Your unread emails on the browser’s toolbar, in a number you can read</p></div>
    <div style="position:absolute;right:90px;top:80px;width:640px">${bar}<div class="shot" style="width:560px;height:758px;margin:22px 0 0 80px;border-radius:26px;background:url(${popup('art-mail')}) top/100% no-repeat #0b1a30"></div></div></div>`;
  jobs[0][1]['gmail-extension.webp'] = [wide, 1];
  jobs.push([join(extension, '.github/assets'), {
    'banner.webp': [wide, 1.25],
    'get-chrome.webp': [button(browser, 'Chrome and Edge', 'Download the zip file', '#7a2f66'), 1],
    'get-firefox.webp': [button(browser, 'Firefox', 'Download the zip file', '#4b2a68'), 1],
    'sunset.webp': [`<img id="art" src="${popup('art-sunset')}" width="390" style="border-radius:20px">`, 2],
    'settings.webp': [`<img id="art" src="${popup('art-settings')}" width="390" style="border-radius:20px">`, 2],
    'social.png': [social('Stemail<br>for Gmail', 'Unread Gmail on your browser’s toolbar', `<div class="shot" style="position:absolute;left:740px;top:60px;width:430px;height:584px;border-radius:22px;background:url(${popup('art-mail')}) top/100% no-repeat #0b1a30"></div>`), 1],
  }]);
}

const app = await chromium.launch({ channel: 'chrome' });
try {
  for (const [folder, pictures] of jobs) {
    mkdirSync(folder, { recursive: true });
    for (const [name, [html, scale]] of Object.entries(pictures)) {
      const page = await app.newPage({ viewport: { width: 1700, height: 1300 }, deviceScaleFactor: scale });
      await page.setContent(`<style>${css}</style>${html}`);
      await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
      let data = await page.locator('#art').screenshot({ omitBackground: true });
      if (name.endsWith('webp')) {
        const packed = await page.evaluate(async (src) => {
          const i = new Image();
          i.src = src;
          await i.decode();
          const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height });
          c.getContext('2d').drawImage(i, 0, 0);
          return c.toDataURL('image/webp', 0.9).split(',')[1];
        }, `data:image/png;base64,${data.toString('base64')}`);
        data = Buffer.from(packed, 'base64');
      }
      writeFileSync(join(folder, name), data);
      console.log(join(folder, name), `${Math.round(data.length / 1024)} KB`);
      await page.close();
    }
  }
} finally {
  await app.close();
}
