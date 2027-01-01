// What fills the window behind the glass: a painted scene, one to three colors, or the person's own picture.
import { ended } from './motion.js';
import { SCENES, paintScene, resolveScene } from './scene.js';

export const COLORS = [['Midnight', '#0f1e3d'], ['Ocean', '#0e4d6e'], ['Forest', '#1d4a3a'], ['Plum', '#43265a'], ['Wine', '#5e1f33'], ['Graphite', '#2b2f36'], ['Sand', '#d9c7a8'], ['Mist', '#dfe7ef']];
export const GRADIENTS = [['Aurora', '#0b2447', '#19736f', '#8fd9a8'], ['Sunset', '#33205f', '#b8436f', '#ffa45e'], ['Lagoon', '#0a3d62', '#3fb8c4'], ['Berry', '#2a1a5e', '#8e3b9e', '#f08bb1'], ['Ember', '#2a0f1c', '#a5331f', '#f2a03d'], ['Meadow', '#14463b', '#7fb069'], ['Lavender', '#5b6bbf', '#c5a8e0'], ['Peach', '#ffd9b8', '#f7a8b8', '#b9a7e8']];
export const MAX_COLORS = 3;

const PICTURE = 'drift://app/background.jpg';
const LARGEST = 2560;
const TINT = [9, 22, 44];
const TEXT = [244, 248, 255];
const SOFT = [226, 236, 252, 0.74];
const INK = [16, 33, 60];

export const pictureUrl = (stamp) => `${PICTURE}?${stamp}`;
export const colorsOf = (value) => (/^#[0-9a-f]{6}(,#[0-9a-f]{6}){0,2}$/i.test(value) ? value.split(',') : null);
export const fillOf = (colors) => (colors.length > 1 ? `linear-gradient(135deg,${colors.join(',')})` : colors[0]);

const over = (top, alpha, under) => under.map((c, i) => c + (top[i] - c) * alpha);
const light = (color) => {
  const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** The least dark glass that keeps the grey text readable on this color. */
const tintFor = (color, least) => {
  for (let a = least; a < 0.9; a += 0.02) {
    const glass = over(TINT, a, color);
    if (contrast(over(SOFT, SOFT[3], glass), glass) >= 5.5) return a;
  }
  return 0.9;
};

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

/** Adapts glass, greeting and window buttons to how bright the background turned out. */
function adapt(canvas, onlight) {
  const small = document.createElement('canvas');
  small.width = 32;
  small.height = 20;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, 32, 20);
  const area = (x, y, w, h) => {
    const { data } = ctx.getImageData(x, y, w, h);
    return Array.from({ length: w * h }, (_, i) => [...data.subarray(i * 4, i * 4 + 3)]).sort((a, b) => light(a) - light(b));
  };
  const all = area(0, 0, 32, 20);
  const bright = all[Math.floor(all.length * 0.95)];
  const dark = (colors) => {
    const middle = colors[Math.floor(colors.length / 2)];
    return contrast(INK, middle) > contrast(TEXT, middle);
  };
  const { style, classList } = document.documentElement;
  style.setProperty('--tint', `rgba(${TINT},${tintFor(bright, 0.5).toFixed(2)})`);
  style.setProperty('--dock-tint', `rgba(${TINT},${tintFor(bright, 0.3).toFixed(2)})`);
  classList.toggle('light-back', dark(area(13, 4, 18, 6)));
  onlight(dark(area(28, 0, 4, 1)));
}

async function loadPicture(stamp) {
  const image = new Image();
  image.src = pictureUrl(stamp);
  await image.decode();
  return image;
}

let current = null;
let asked = 0;

/** Paints the chosen background. onlight(true) means the window buttons must be dark. */
export async function showBackdrop(settings, onlight) {
  const w = Math.round(innerWidth * devicePixelRatio);
  const h = Math.round(innerHeight * devicePixelRatio);
  if (!w || !h) return;
  const colors = colorsOf(settings.scene);
  let name = colors ? settings.scene : settings.scene === 'picture' ? `picture-${settings.picture}` : resolveScene(settings.scene);
  asked += 1;
  const turn = asked;
  if (current === `${name} ${w} ${h}`) return;
  let image = null;
  if (settings.scene === 'picture') {
    // If the picture is gone, the time of day takes over.
    image = await loadPicture(settings.picture).catch(() => null);
    if (turn !== asked) return;
    if (!image) name = resolveScene('auto');
  }
  const swap = current && !current.startsWith(`${name} `);
  current = `${name} ${w} ${h}`;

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

  const { style, classList } = document.documentElement;
  style.setProperty('--accent', colors ? accentFor(colors) : image ? '#ffd98a' : SCENES[name].accent);
  if (colors || image) adapt(next, onlight);
  else {
    style.removeProperty('--tint');
    style.removeProperty('--dock-tint');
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
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Drift can’t open this file as a picture. Try a JPG or PNG.'); });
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
