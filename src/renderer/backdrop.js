// What fills the window behind the glass: a painted scene, one to three colors, or a picture: the person's own or the desktop's.
import { ended } from './motion.js';
import { SCENES, paintScene, resolveScene } from './scene.js';
import { light, paletteOf, rgbOf, systemColors, tintFor, toneOf, wantsInk } from './theme.js';

export const COLORS = [['Midnight', '#0f1e3d'], ['Ocean', '#0e4d6e'], ['Forest', '#1d4a3a'], ['Plum', '#43265a'], ['Wine', '#5e1f33'], ['Graphite', '#2b2f36'], ['Sand', '#d9c7a8'], ['Mist', '#dfe7ef']];
export const GRADIENTS = [['Aurora', '#0b2447', '#19736f', '#8fd9a8'], ['Sunset', '#33205f', '#b8436f', '#ffa45e'], ['Lagoon', '#0a3d62', '#3fb8c4'], ['Berry', '#2a1a5e', '#8e3b9e', '#f08bb1'], ['Ember', '#2a0f1c', '#a5331f', '#f2a03d'], ['Meadow', '#14463b', '#7fb069'], ['Lavender', '#5b6bbf', '#c5a8e0'], ['Peach', '#ffd9b8', '#f7a8b8', '#b9a7e8']];
export const MAX_COLORS = 3;

const PICTURE = 'drift://app/background.jpg';
const DESKTOP = 'drift://app/desktop.jpg';
const LARGEST = 2560;
export const pictureUrl = (stamp) => `${PICTURE}?${stamp}`;
export const desktopUrl = (stamp) => `${DESKTOP}?${stamp}`;
export const colorsOf = (value) => (/^#[0-9a-f]{6}(,#[0-9a-f]{6}){0,2}$/i.test(value) ? value.split(',') : null);
export const fillOf = (colors) => (colors.length > 1 ? `linear-gradient(135deg,${colors.join(',')})` : colors[0]);

function accentFor(colors) {
  let best = [0, 0];
  for (const hex of colors) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const top = Math.max(r, g, b);
    const span = top - Math.min(r, g, b);
    if (span <= best[0]) continue;
    best = [span, 60 * (top === r ? ((g - b) / span + 6) % 6 : top === g ? (b - r) / span + 2 : (r - g) / span + 4)];
  }
  return best[0] > 0.08 ? `hsl(${Math.round(best[1])} 95% 80%)` : '#ffd98a';
}

/** The background in 32 by 20 points, enough to judge its colors. */
function sample(canvas) {
  const small = document.createElement('canvas');
  small.width = 32;
  small.height = 20;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, 32, 20);
  return ctx;
}

function pixelsOf(ctx, x = 0, y = 0, w = 32, h = 20) {
  const { data } = ctx.getImageData(x, y, w, h);
  return Array.from({ length: w * h }, (_, i) => [...data.subarray(i * 4, i * 4 + 3)]);
}

/** Adapts glass, greeting and window buttons to how bright the background turned out. */
function adapt(ctx, tint, onlight) {
  const area = (...box) => pixelsOf(ctx, ...box).sort((a, b) => light(a) - light(b));
  const all = area(0, 0, 32, 20);
  const bright = all[Math.floor(all.length * 0.95)];
  const dark = (colors) => wantsInk([0.15, 0.5, 0.85].map((part) => colors[Math.floor(colors.length * part)]));
  const { style, classList } = document.documentElement;
  style.setProperty('--tint', `rgba(${tint},${tintFor(bright, 0.5, tint).toFixed(2)})`);
  style.setProperty('--dock-tint', `rgba(${tint},${tintFor(bright, 0.3, tint).toFixed(2)})`);
  classList.toggle('light-back', dark(area(13, 4, 18, 6)));
  onlight(dark(area(28, 0, 4, 1)));
}

async function loadPicture(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

let current = null;
let asked = 0;

/** Paints the chosen background. onlight(true) means the window buttons must be dark; readLook() tells how the computer looks. */
export async function showBackdrop(settings, onlight, readLook) {
  const w = Math.round(innerWidth * devicePixelRatio);
  const h = Math.round(innerHeight * devicePixelRatio);
  if (!w || !h) return;
  const { scene, theme } = settings;
  asked += 1;
  const turn = asked;
  const look = ['system', 'desktop'].includes(scene) || theme === 'system' ? await readLook().catch(() => null) : null;
  if (turn !== asked) return;
  const desktop = scene === 'desktop' ? look?.desktop : null;
  const colors = scene === 'system' && look ? systemColors(look) : desktop?.color ? [desktop.color] : colorsOf(scene);
  const url = scene === 'picture' ? pictureUrl(settings.picture) : desktop?.stamp ? desktopUrl(desktop.stamp) : null;
  // Where a picture is gone or the computer doesn't tell, the time of day takes over.
  const daytime = () => resolveScene(SCENES[scene] ? scene : 'auto');
  const style = theme === 'system' ? `system-${look?.accent}` : theme;
  let name = colors?.join(',') ?? url ?? daytime();
  if (current === `${name} ${w} ${h} ${style}`) return;
  let image = null;
  if (url) {
    image = await loadPicture(url).catch(() => null);
    if (turn !== asked) return;
    if (!image) name = daytime();
  }
  const swap = current && !current.startsWith(`${name} `);
  current = `${name} ${w} ${h} ${style}`;

  const next = document.createElement('canvas');
  next.width = w;
  next.height = h;
  next.id = 'scene';
  next.setAttribute('aria-hidden', 'true');
  const ctx = next.getContext('2d');
  if (image) {
    const k = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (w - image.naturalWidth * k) / 2, (h - image.naturalHeight * k) / 2, image.naturalWidth * k, image.naturalHeight * k);
  } else if (colors) {
    const fill = ctx.createLinearGradient(0, 0, w, h);
    colors.forEach((c, i) => fill.addColorStop(colors.length > 1 ? i / (colors.length - 1) : 0, c));
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  } else paintScene(ctx, w, h, SCENES[name]);

  const points = sample(next);
  const tone = theme === 'system' && look ? toneOf([rgbOf(look.accent)]) : theme === 'back' ? toneOf(pixelsOf(points)) : null;
  const palette = paletteOf(tone);
  const { style: root, classList } = document.documentElement;
  root.setProperty('--accent', tone ? palette.accent : colors ? accentFor(colors) : image ? palette.accent : SCENES[name].accent);
  root.setProperty('--panel', tone ? `rgba(${palette.tint.map((c) => c + 8)},.95)` : 'rgba(18,36,66,.95)');
  if (colors || image || tone) adapt(points, palette.tint, onlight);
  else {
    root.removeProperty('--tint');
    root.removeProperty('--dock-tint');
    classList.remove('light-back');
    onlight(false);
  }
  const old = document.querySelectorAll('canvas#scene');
  [...old].at(-1).after(next);
  if (swap) ended(next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: colors ? 300 : 900, easing: 'ease-in-out' })).then(() => old.forEach((c) => c.remove()));
  else old.forEach((c) => c.remove());
}

/** Turns any picture the app can show into an upright JPEG no larger than a big screen needs. */
export async function preparePicture(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Stemail can’t open this file as a picture. Try a JPG or PNG.'); });
  const k = Math.min(1, LARGEST / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // behind see-through pictures
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
}
