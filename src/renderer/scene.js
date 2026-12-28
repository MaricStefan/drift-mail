// The wallpaper: a lake between mountains, painted in code for four times of day.
export const SCENES = {
  dawn: { label: 'Dawn', sky: ['#24365f', '#7a7fa8', '#f0b99b', '#ffdcb4'], sun: [0.68, 0.5, '#fff0cf', 0.95], far: '#a08fa9', near: '#1c2a3f', water: '#5d6d90', accent: '#ffc79a', stars: 0.12 },
  day: { label: 'Day', sky: ['#0d3f86', '#2c72b8', '#7fb4db', '#d3e6ee'], sun: [0.87, 0.17, '#ffffff', 0.55], far: '#7fa3bd', near: '#14323a', water: '#2a6a94', accent: '#ffd98a', stars: 0 },
  dusk: { label: 'Dusk', sky: ['#0c1a3d', '#273a72', '#a0567c', '#ff9d68'], sun: [0.6, 0.55, '#ffd9a0', 0.9], far: '#67507c', near: '#0d1730', water: '#3b3f6b', accent: '#ffb37a', stars: 0.35 },
  night: { label: 'Night', sky: ['#040a1c', '#0a1a3b', '#173459', '#2f5a7d'], sun: [0.87, 0.17, '#e8f1ff', 0.5], far: '#26486a', near: '#050e1b', water: '#12304c', accent: '#9fd0ff', stars: 1 },
};

export function resolveScene(name, date = new Date()) {
  if (SCENES[name]) return name;
  const h = date.getHours();
  if (h >= 5 && h < 9) return 'dawn';
  if (h >= 9 && h < 16) return 'day';
  if (h >= 16 && h < 20) return 'dusk';
  return 'night';
}

function random(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => rgb(a).map((c, i) => Math.round(c + (rgb(b)[i] - c) * t));
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** Midpoint displacement: a mountain outline from 0 to 1. */
function ridge(rand, rough) {
  let line = [rand(), rand()];
  let amp = 0.5;
  while (line.length < 1025) {
    const next = [];
    for (let i = 0; i < line.length - 1; i += 1) next.push(line[i], (line[i] + line[i + 1]) / 2 + (rand() - 0.5) * amp);
    next.push(line.at(-1));
    line = next;
    amp *= rough;
  }
  const lo = Math.min(...line);
  const hi = Math.max(...line);
  return line.map((v) => (v - lo) / (hi - lo));
}

const lattice = (() => {
  const rand = random(7);
  return Float32Array.from({ length: 65536 }, rand);
})();
function noise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const at = (i, j) => lattice[((j & 255) << 8) | (i & 255)];
  const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * sx;
  const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * sx;
  return a + (b - a) * sy;
}
const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 9, y * 2.1) * 0.28 + noise(x * 4.3 + 31, y * 4.3) * 0.17;

function paint(ctx, w, h, p) {
  const rand = random(41);
  const horizon = Math.round(h * 0.64);
  const [sx, sy, sunColor, sunPower] = p.sun;
  const sun = { x: sx * w, y: sy * h };

  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  p.sky.forEach((c, i) => sky.addColorStop([0, 0.42, 0.8, 1][i], c));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 260 * p.stars; i += 1) {
    ctx.fillStyle = `rgba(255,255,255,${0.15 + rand() * 0.75})`;
    const size = rand() < 0.08 ? 1.7 : 0.9;
    ctx.fillRect(rand() * w, rand() ** 1.6 * horizon * 0.85, size, size);
  }

  const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, w * 0.42);
  glow.addColorStop(0, css(rgb(sunColor), sunPower));
  glow.addColorStop(0.08, css(rgb(sunColor), sunPower * 0.5));
  glow.addColorStop(0.4, css(rgb(sunColor), sunPower * 0.13));
  glow.addColorStop(1, css(rgb(sunColor), 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, horizon);
  ctx.fillStyle = sunColor;
  ctx.beginPath();
  ctx.arc(sun.x, sun.y, h * 0.022, 0, 7);
  ctx.fill();

  // Thin, wind-drawn cloud.
  for (let c = 0; c < 9; c += 1) {
    const cx = rand() * w;
    const cy = h * (0.08 + rand() * 0.3);
    for (let s = 0; s < 26; s += 1) {
      const x = cx + (rand() - 0.5) * w * 0.3;
      const y = cy + (x - cx) * -0.07 + (rand() - 0.5) * h * 0.02;
      const len = w * (0.03 + rand() * 0.09);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, css(mix(p.sky[3], '#ffffff', 0.5), 0.05));
      g.addColorStop(1, css(rgb(p.sky[3]), 0));
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-0.07);
      ctx.scale(len, h * 0.007);
      ctx.fillStyle = g;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }

  const layers = 6;
  // Rock faces are shaded per pixel at reduced size: noise stretched down the slope gives gullies.
  const k = Math.min(1, 1100 / w);
  const mw = Math.round(w * k);
  const mh = Math.round(horizon * k);
  const lightDir = (x) => Math.max(-1, Math.min(1, (sun.x * k - x) / (mw * 0.3)));
  for (let l = 0; l < layers; l += 1) {
    const t = l / (layers - 1);
    const line = ridge(rand, 0.47);
    const base = mix(p.far, p.near, t ** 0.85);
    const lit = rgb(sunColor);
    const tall = h * (0.44 - t * 0.27);
    // Mountains rise towards both sides and leave the middle open.
    const top = (u) => {
      const side = Math.min(1, Math.abs(u - (0.56 - t * 0.05)) * 1.9);
      const peak = 1 - Math.abs(2 * line[Math.round(Math.min(1, u) * 1024)] - 1);
      return horizon + 2 - tall * (0.12 + 0.88 * side ** 1.25) * (0.3 + 0.7 * peak);
    };
    const image = new ImageData(mw, mh);
    const grain = 1 / (mh * (0.2 - t * 0.09));
    for (let x = 0; x < mw; x += 1) {
      const start = top(x / mw) * k;
      const toward = lightDir(x);
      for (let y = Math.max(0, Math.floor(start)); y < mh; y += 1) {
        const down = (y - start) * grain;
        const nx = x * grain + l * 37 + down * 0.35;
        const relief = fbm(nx + 0.09, down * 0.42) - fbm(nx, down * 0.42);
        const slump = fbm(nx, down * 0.42 + 0.09) - fbm(nx, down * 0.42);
        const shade = Math.max(-1, Math.min(1, relief * -11 * toward + slump * 5)) * (0.42 - t * 0.22);
        const snow = t < 0.5 ? Math.max(0, 1 - down * 1.5 - fbm(nx * 2, down * 2) * 0.9) * (0.5 - t) : 0;
        const o = (y * mw + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          const v = shade > 0 ? base[c] + (lit[c] - base[c]) * shade : base[c] * (1 + shade);
          image.data[o + c] = v + (lit[c] - v) * snow;
        }
        image.data[o + 3] = 255 * Math.min(1, y + 1 - start);
      }
    }
    const face = new OffscreenCanvas(mw, mh);
    face.getContext('2d').putImageData(image, 0, 0);
    ctx.drawImage(face, 0, 0, w, horizon);
    // Mist pooling at the foot of each range.
    const mist = ctx.createLinearGradient(0, horizon - tall * 0.55, 0, horizon);
    const haze = mix(p.sky[3], p.far, 0.35);
    mist.addColorStop(0, css(haze, 0));
    mist.addColorStop(1, css(haze, 0.34 * (1 - t) + 0.05));
    ctx.fillStyle = mist;
    ctx.fillRect(0, horizon - tall * 0.55, w, tall * 0.55);
  }

  // Pines along both shores.
  const pine = css(mix(p.near, '#000000', 0.3));
  ctx.fillStyle = pine;
  const tree = (x, y, size) => {
    ctx.fillRect(x - size * 0.02, y - size * 0.3, size * 0.04, size * 0.32);
    for (let b = 0; b < 7; b += 1) {
      const by = y - size * (0.12 + b * 0.125);
      const bw = size * (0.23 - b * 0.03) * (0.85 + rand() * 0.3);
      ctx.beginPath();
      ctx.moveTo(x, by - size * 0.2);
      ctx.lineTo(x + bw, by + size * 0.02);
      ctx.lineTo(x - bw, by + size * 0.02);
      ctx.fill();
    }
  };
  for (let i = 0; i < 90; i += 1) {
    const u = rand() ** 1.7 * 0.3;
    tree((rand() < 0.5 ? u : 1 - u) * w, horizon + 2, h * (0.022 + rand() * 0.04 * (1 - u * 2.4)));
  }

  // Water: the land mirrored, squashed and rippled, one strip at a time.
  const copy = new OffscreenCanvas(w, horizon);
  copy.getContext('2d').drawImage(ctx.canvas, 0, 0, w, horizon, 0, 0, w, horizon);
  const deep = h - horizon;
  for (let y = 0; y < deep; y += 1) {
    const d = y / deep;
    const from = Math.max(0, horizon - 2 - y * 1.45);
    const sway = (Math.sin(y * 0.5 / (1 + d * 3)) + Math.sin(y * 0.17 + 1)) * (0.5 + d * 5);
    ctx.drawImage(copy, 0, from, w, 1.5, sway - 8, horizon + y, w + 16, 1.5);
  }
  const tint = ctx.createLinearGradient(0, horizon, 0, h);
  tint.addColorStop(0, css(rgb(p.water), 0.18));
  tint.addColorStop(1, css(mix(p.water, '#020814', 0.62), 0.9));
  ctx.fillStyle = tint;
  ctx.fillRect(0, horizon, w, deep);
  for (let i = 0; i < 900; i += 1) {
    const d = rand() ** 1.4;
    const spread = w * (0.02 + d * 0.13);
    const lit = i < 420;
    const x = lit ? sun.x + (rand() + rand() - 1) * spread : rand() * w;
    ctx.fillStyle = css(rgb(sunColor), lit ? (0.42 - d * 0.28) * sunPower : 0.05);
    ctx.fillRect(x, horizon + 2 + d * deep, 6 + d * 44 * rand(), 0.8 + d * 1.2);
  }

  // Keep the edges quiet so white text stays readable.
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(4,10,24,.34)');
  shade.addColorStop(0.35, 'rgba(4,10,24,.05)');
  shade.addColorStop(0.7, 'rgba(4,10,24,0)');
  shade.addColorStop(1, 'rgba(4,10,24,.35)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
}

let current = null;

export function showScene(canvas, name) {
  const p = SCENES[name];
  const w = Math.round(innerWidth * devicePixelRatio);
  const h = Math.round(innerHeight * devicePixelRatio);
  if (!w || !h || current === `${name} ${w} ${h}`) return canvas;
  const swap = current && !current.startsWith(`${name} `);
  current = `${name} ${w} ${h}`;
  const next = document.createElement('canvas');
  next.width = w;
  next.height = h;
  paint(next.getContext('2d'), w, h, p);
  next.id = 'scene';
  next.setAttribute('aria-hidden', 'true');
  canvas.after(next);
  document.documentElement.style.setProperty('--accent', p.accent);
  if (swap) next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, easing: 'ease-in-out' }).finished.finally(() => canvas.remove());
  else canvas.remove();
  return next;
}
