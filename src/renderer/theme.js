// Works out readable colors for the glass, buttons and highlights from a background or from the system's accent color.
const NAVY = [9, 22, 44];
const TEXT = [244, 248, 255];
const SOFT = [226, 236, 252, 0.74];
const INK = [16, 33, 60];
const GOLD = '#ffd98a';

export const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (color) => `#${color.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
const over = (top, alpha, under) => under.map((c, i) => c + (top[i] - c) * alpha);

function fromHsl(hue, sat, light) {
  const a = sat * Math.min(light, 1 - light);
  return [0, 8, 4].map((n) => {
    const k = (n + hue / 30) % 12;
    return 255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  });
}

export const light = (color) => {
  const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** Whether dark text reads better than white across all of these colors, judged by the worst of them. */
export const wantsInk = (colors) => Math.min(...colors.map((c) => contrast(INK, c))) > Math.min(...colors.map((c) => contrast(TEXT, c)));

/** The least dark glass that keeps the grey text readable on this color. */
export const tintFor = (color, least, tint = NAVY) => {
  for (let a = least; a < 0.9; a += 0.02) {
    const glass = over(tint, a, color);
    if (contrast(over(SOFT, SOFT[3], glass), glass) >= 5.5) return a;
  }
  return 0.9;
};

/** The color that stands out most: { hue, strength }, with a strength of 0 for greys. */
export function toneOf(colors) {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0 }));
  let all = 0;
  for (const [r, g, b] of colors) {
    const top = Math.max(r, g, b);
    const span = top - Math.min(r, g, b);
    if (!span) continue;
    const hue = 60 * (top === r ? ((g - b) / span + 6) % 6 : top === g ? (b - r) / span + 2 : (r - g) / span + 4);
    const bin = bins[Math.floor(hue / 15) % 24];
    const weight = span / 255;
    bin.weight += weight;
    bin.x += weight * Math.cos(hue * Math.PI / 180);
    bin.y += weight * Math.sin(hue * Math.PI / 180);
    all += weight;
  }
  // A color on the border of two bins counts with both.
  const near = bins.map((_, i) => [bins.at(i - 1), bins[i], bins[(i + 1) % 24]]).sort((a, b) => b.reduce((s, c) => s + c.weight, 0) - a.reduce((s, c) => s + c.weight, 0))[0];
  const [x, y] = [near.reduce((s, c) => s + c.x, 0), near.reduce((s, c) => s + c.y, 0)];
  if (all / colors.length < 0.05) return { hue: 0, strength: 0 };
  return { hue: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, strength: Math.min(1, 0.35 + all / colors.length * 2) };
}

/** The glass color and highlight for a tone, both safe to read. No tone means Stemail's own navy and gold. */
export function paletteOf(tone) {
  if (!tone) return { tint: NAVY, accent: GOLD };
  if (!tone.strength) return { tint: [18, 21, 26], accent: '#e6ebf3' };
  // Greens and yellows look lighter than blues, so the glass darkens until all are equally dark, and highlights brighten.
  let l = 0.13;
  while (light(fromHsl(tone.hue, 0.6 * tone.strength, l)) > 0.009) l -= 0.005;
  let high = 0.8;
  while (light(fromHsl(tone.hue, 0.95 * tone.strength, high)) < 0.44) high += 0.01;
  return { tint: fromHsl(tone.hue, 0.6 * tone.strength, l).map(Math.round), accent: hexOf(fromHsl(tone.hue, 0.95 * tone.strength, high)) };
}

/** A gradient in the system's accent color, dark or light like the system itself. */
export function systemColors({ accent, dark }) {
  const color = rgbOf(accent);
  const mix = (other, part) => hexOf(over([other, other, other], part, color));
  return dark ? [mix(0, 0.62), mix(0, 0.15), mix(255, 0.18)] : [mix(255, 0.3), mix(255, 0.62), mix(255, 0.85)];
}
