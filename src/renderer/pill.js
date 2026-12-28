// The pill in the middle of the dock. It rests on a status line and morphs for whatever just happened.
import { h, icon } from './dom.js';
import { animate } from './motion.js';

export class Pill {
  #body = h('div', { class: 'pill-body' });
  #rest = null;
  #now = null;
  #queue = [];
  #timer = 0;

  constructor() {
    this.el = h('div', { class: 'island pill', role: 'status' }, this.#body);
  }

  /** The resting content: { icon, title, sub, run, spin } */
  set rest(content) {
    const same = JSON.stringify(content) === JSON.stringify(this.#rest);
    this.#rest = content;
    if (!this.#now && !same) this.#draw(content);
  }

  /** Shows something briefly. Messages that offer an action are never cut short by later ones. */
  show(content) {
    if (this.#now?.action && !content.replace) {
      this.#queue.push(content);
      return;
    }
    this.#now = content;
    this.#draw(content);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#next(), content.ms ?? 3200);
  }

  #next() {
    this.#now = null;
    if (this.#queue.length) this.show(this.#queue.shift());
    else if (this.#rest) this.#draw(this.#rest);
  }

  done() {
    clearTimeout(this.#timer);
    this.#next();
  }

  #draw({ icon: glyph, title, sub, run, action, ring, spin, tone }) {
    const before = this.el.offsetWidth;
    const badge = h('span', { class: `pill-icon ${spin ? 'spin' : ''} ${tone ?? ''}` }, icon(glyph));
    if (ring) badge.style.setProperty('--ring', `${ring}ms`);
    if (ring) badge.classList.add('ring');
    const text = h('span', { class: 'pill-text' }, h('b', {}, title), sub ? h('small', {}, sub) : null);
    const main = run
      ? h('button', { type: 'button', class: 'pill-main', onclick: () => { if (this.#now) this.done(); run(); } }, badge, text)
      : h('div', { class: 'pill-main' }, badge, text);
    this.#body.replaceChildren(main, ...(action ? [h('button', { type: 'button', class: 'pill-action', onclick: () => { this.done(); action.run(); } }, action.label)] : []));
    const after = this.el.offsetWidth;
    if (before && before !== after) animate(this.el, [{ width: `${before}px` }, { width: `${after}px` }], 'bouncy');
    animate(this.#body, [{ opacity: 0, translate: '0 10px', filter: 'blur(4px)' }, { opacity: 1, translate: '0 0', filter: 'blur(0)' }], 'snappy');
  }

  /** A small bounce, for when something lands in the pill. */
  catch() {
    animate(this.el, [{ scale: 1.14 }, { scale: 1 }], 'bouncy');
  }
}
