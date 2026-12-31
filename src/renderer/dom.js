export const MAC = navigator.platform.startsWith('Mac');
export const CTRL = MAC ? '⌘' : 'Ctrl';

/** Turns wheel movement into steps. A trackpad sends many small moves where a mouse wheel sends one big one. */
export function wheelSteps(run) {
  let sum = 0;
  let last = 0;
  return (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.timeStamp - last > 400 || Math.sign(e.deltaY) !== Math.sign(sum)) sum = 0;
    last = e.timeStamp;
    sum += e.deltaY;
    if (Math.abs(sum) < 20) return;
    run(sum < 0 ? 1 : -1);
    sum = 0;
  };
}

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `icons.svg#${name}`);
  svg.append(use);
  return svg;
}

export const iconButton = (name, label, onclick, props = {}) => h('button', { type: 'button', title: label, 'aria-label': label, onclick, ...props, class: `round ${props.class ?? ''}` }, icon(name));

export const nameOf = (person) => person?.name || person?.address || 'Unknown sender';

export function avatar(person) {
  const label = nameOf(person);
  let hash = 0;
  for (const c of person?.address || label) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
  const words = label.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
  const letters = (words.length > 1 && person?.name ? [...words[0]][0] + [...words.at(-1)][0] : [...(words[0] || '?')][0] ?? '?').toUpperCase();
  return h('span', { class: 'avatar', 'aria-hidden': 'true', style: `--hue:${hash % 360}` }, letters);
}

export function shortDate(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (now - d < 6 * 864e5 && now > d) return d.toLocaleDateString('en', { weekday: 'short' });
  return d.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export const size = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
