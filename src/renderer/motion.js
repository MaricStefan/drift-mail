// Real spring curves, sampled into CSS linear() easings so everything runs off the main thread.
export const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function spring(stiffness, damping) {
  const dt = 1 / 240;
  const points = [0];
  let x = 0;
  let v = 0;
  let t = 0;
  let calm = 0;
  while (t < 1.6 && calm < 12) {
    v += (stiffness * (1 - x) - damping * v) * dt;
    x += v * dt;
    t += dt;
    points.push(x);
    calm = Math.abs(1 - x) < 0.002 && Math.abs(v) < 0.02 ? calm + 1 : 0;
  }
  const step = Math.max(1, Math.floor(points.length / 44));
  const samples = points.filter((_, i) => i % step === 0).map((p) => p.toFixed(4));
  return { easing: `linear(${samples.join(',')},1)`, duration: Math.round(t * 1000) };
}

export const springs = {
  snappy: spring(520, 36), // hovers, highlights
  bouncy: spring(330, 23), // popovers, pills
  gentle: spring(210, 25), // large panels
};
const EXIT = { easing: 'cubic-bezier(.4,0,.9,.5)', duration: 170 };

for (const [name, s] of Object.entries(springs)) {
  document.documentElement.style.setProperty(`--${name}`, `${s.duration}ms ${s.easing}`);
}

export function animate(el, frames, kind = 'bouncy', options = {}) {
  const timing = kind === 'exit' ? EXIT : springs[kind];
  return el.animate(frames, { fill: 'backwards', ...timing, ...options, ...(reduced.matches ? { duration: 1, delay: 0 } : {}) });
}

/** Waits for an animation to end, but not forever: the system may pause animations in a window it takes for hidden. */
export function ended(animation) {
  return Promise.race([
    animation.finished.catch(() => {}),
    new Promise((done) => { setTimeout(done, Number(animation.effect.getComputedTiming().endTime) + 400); }),
  ]);
}

/** Grows an island out of a point, usually the centre of the button that opened it. */
export function growFrom(el, source, kind = 'bouncy') {
  if (source) {
    const a = source.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    el.style.transformOrigin = `${a.left + a.width / 2 - b.left}px ${a.top + a.height / 2 - b.top}px`;
  }
  animate(el, [{ scale: 0.55, translate: '0 14px' }, { scale: 1, translate: '0 0' }], kind);
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  stagger(el.querySelectorAll('[data-in]'), 60);
}

export async function shrink(el, scale = 0.7) {
  await ended(animate(el, [{ scale: 1, opacity: 1 }, { scale, opacity: 0 }], 'exit', { fill: 'forwards' }));
  el.remove();
}

export function stagger(nodes, delay = 0, gap = 28) {
  [...nodes].slice(0, 16).forEach((n, i) => {
    animate(n, [{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], 'gentle', { delay: delay + i * gap });
  });
}
