import test from 'node:test';
import assert from 'node:assert/strict';
import { contrast, paletteOf, rgbOf, systemColors, tintFor, toneOf, wantsInk } from '../src/renderer/theme.js';

const SOFT = [226, 236, 252];
const over = (top, a, under) => under.map((c, i) => c + (top[i] - c) * a);
const COLORS = ['#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00', '#00ffff', '#0000ff', '#8000ff', '#ff00ff', '#004225', '#ffffff', '#808080', '#000000', '#c8b89a', '#dfe7ef', '#00b7c3'];

test('text stays readable whatever the theme and background', () => {
  for (const theme of COLORS) {
    const { tint, accent } = paletteOf(toneOf([rgbOf(theme)]));
    for (const back of COLORS) {
      for (const least of [0.5, 0.3]) {
        const glass = over(tint, tintFor(rgbOf(back), least, tint), rgbOf(back));
        const grey = contrast(over(SOFT, 0.74, glass), glass);
        assert.ok(grey >= 4.5, `grey text, ${theme} on ${back}: ${grey.toFixed(2)}`);
        const marks = contrast(rgbOf(accent), glass);
        assert.ok(marks >= 4.5, `highlight, ${theme} on ${back}: ${marks.toFixed(2)}`);
      }
    }
    assert.ok(contrast(rgbOf(accent), rgbOf('#1b1408')) >= 4.5, `dark text on the highlight of ${theme}`);
  }
});

test('finds the color that stands out', () => {
  const grey = Array.from({ length: 80 }, () => [120, 122, 121]);
  assert.equal(toneOf(grey).strength, 0);
  const { hue, strength } = toneOf([...grey, ...Array.from({ length: 20 }, () => [20, 160, 60])]);
  assert.ok(Math.abs(hue - 137) < 3 && strength > 0.35, `${hue} ${strength}`);
  assert.ok([0, 360].some((h) => Math.abs(toneOf([[255, 0, 8], [255, 8, 0]]).hue - h) < 3), 'red on both sides of zero');
});

test('picks the greeting color by its hardest spot', () => {
  const [grey, red, white] = [[138, 138, 138], [176, 42, 26], [255, 255, 255]];
  assert.equal(wantsInk([grey, grey, red]), false);
  assert.equal(wantsInk([grey, white, white]), true);
});

test('follows a light or dark system', () => {
  const [dark, pale] = [true, false].map((d) => systemColors({ accent: '#004225', dark: d }));
  assert.ok([...dark, ...pale].every((c) => /^#[0-9a-f]{6}$/.test(c)));
  assert.ok(contrast(rgbOf(dark[0]), [255, 255, 255]) > 15 && contrast(rgbOf(pale[2]), [0, 0, 0]) > 12);
});
