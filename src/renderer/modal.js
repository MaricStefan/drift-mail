import { h } from './dom.js';
import { glass } from './glass.js';
import { animate, ended, growFrom, shrink, stagger } from './motion.js';

/** A centred glass sheet over a dimmed wallpaper. swap() morphs it to new content. */
export function modal({ label, source, closable = true, pane = false }) {
  const el = h('section', { class: 'island sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': label });
  // Chromium blurs the contents of a glass element that holds an isolated frame, so there the glass gets its own layer.
  const back = pane ? h('div', { class: 'pane', 'aria-hidden': 'true' }) : null;
  const veil = h('div', { class: 'veil' });
  const close = () => {
    ended(veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170 })).then(() => veil.remove());
    removeEventListener('keydown', keys, true);
    shrink(el);
  };
  const keys = (e) => {
    if (e.key !== 'Escape' || !closable) return;
    e.stopPropagation();
    close();
  };
  const swap = (...content) => {
    const before = el.offsetHeight;
    el.replaceChildren(...(back ? [back] : []), ...content);
    if (!before) return;
    animate(el, [{ height: `${before}px` }, { height: `${el.offsetHeight}px` }], 'bouncy');
    stagger(el.querySelectorAll('[data-in]'));
  };
  const show = () => {
    if (closable) veil.addEventListener('click', close);
    addEventListener('keydown', keys, true);
    document.body.append(veil, el);
    veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 });
    glass(back ?? el, { blur: 16, rim: 26, bend: 70 });
    growFrom(el, source, 'gentle');
    el.querySelector('button, input')?.focus({ preventScroll: true });
  };
  const shake = () => animate(el, [{ translate: '-10px 0' }, { translate: '0 0' }], 'bouncy');
  return { el, close, swap, show, shake };
}
