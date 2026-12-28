// Glass that bends what is behind it. Each island gets a displacement map shaped like
// a rounded lens: flat in the middle, steep at the rim. Chromium applies it to the live backdrop.
const NS = 'http://www.w3.org/2000/svg';
const defs = document.createElementNS(NS, 'svg');
defs.setAttribute('width', '0');
defs.setAttribute('height', '0');
defs.setAttribute('aria-hidden', 'true');
defs.style.position = 'fixed';
document.documentElement.append(defs);

let count = 0;
const node = (name, attrs, parent) => {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
};

function drawMap(width, height, radius, rim) {
  const k = Math.min(1, 420 / Math.max(width, height));
  const w = Math.max(2, Math.round(width * k));
  const h = Math.max(2, Math.round(height * k));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(w, h);
  const r = Math.min(radius, width / 2, height / 2);
  for (let j = 0; j < h; j += 1) {
    for (let i = 0; i < w; i += 1) {
      const x = (i + 0.5) / k - width / 2;
      const y = (j + 0.5) / k - height / 2;
      const qx = Math.abs(x) - (width / 2 - r);
      const qy = Math.abs(y) - (height / 2 - r);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const depth = r - outside - Math.min(Math.max(qx, qy), 0);
      let nx = 0;
      let ny = 0;
      if (depth < rim) {
        const t = 1 - Math.max(depth, 0) / rim;
        const bend = 1 - Math.sqrt(Math.max(0, 1 - t * t));
        if (qx > 0 && qy > 0) {
          nx = (qx / (outside || 1)) * bend;
          ny = (qy / (outside || 1)) * bend;
        } else if (qx > qy) nx = bend;
        else ny = bend;
        nx *= -Math.sign(x);
        ny *= -Math.sign(y);
      }
      const o = (j * w + i) * 4;
      image.data[o] = 127.5 + nx * 127;
      image.data[o + 1] = 127.5 + ny * 127;
      image.data[o + 2] = 128;
      image.data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const flat = document.createElement('canvas');
  flat.width = w;
  flat.height = h;
  flat.getContext('2d').drawImage(canvas, 0, 0);
  return flat.toDataURL();
}

/** Makes an element glass. Options: blur (px), rim (px of curved edge), bend (px of refraction). */
export function glass(el, { blur = 3, rim = 16, bend = 46 } = {}) {
  el.classList.add('glass');
  const id = `lens-${(count += 1)}`;
  const filter = node('filter', { id, filterUnits: 'userSpaceOnUse', x: 0, y: 0, 'color-interpolation-filters': 'sRGB' }, defs);
  const map = node('feImage', { x: 0, y: 0, preserveAspectRatio: 'none', result: 'map' }, filter);
  node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: bend, xChannelSelector: 'R', yChannelSelector: 'G' }, filter);
  let timer = 0;
  let last = '';
  const fit = () => {
    if (!el.isConnected) {
      observer.disconnect();
      filter.remove();
      return;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (!w || !h || last === `${w}x${h}`) return;
    // While a pill is morphing, stretch the old map and redraw once it settles.
    for (const n of [filter, map]) {
      n.setAttribute('width', w);
      n.setAttribute('height', h);
    }
    const draw = () => {
      last = `${w}x${h}`;
      map.setAttribute('href', drawMap(w, h, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, rim));
      el.style.backdropFilter = `blur(${blur}px) url(#${id}) saturate(1.35)`;
    };
    clearTimeout(timer);
    if (last) timer = setTimeout(draw, 90);
    else draw();
  };
  const observer = new ResizeObserver(fit);
  observer.observe(el);
  return el;
}
