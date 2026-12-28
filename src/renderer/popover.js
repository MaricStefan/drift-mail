import { glass } from './glass.js';
import { growFrom, shrink } from './motion.js';

let open = null;

export function closePopover() {
  if (!open) return false;
  const { el, button } = open;
  open = null;
  button.setAttribute('aria-expanded', 'false');
  button.focus({ preventScroll: true });
  shrink(el);
  return true;
}

/** Springs a panel out of a dock button. `fill` receives the panel and adds its content. */
export function togglePopover(button, label, fill) {
  const again = open?.button === button;
  closePopover();
  if (again) return;
  const el = document.createElement('section');
  el.className = 'island popover';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  fill(el);
  document.body.append(el);
  const b = button.getBoundingClientRect();
  const left = Math.max(16, Math.min(b.left + b.width / 2 - el.offsetWidth / 2, innerWidth - el.offsetWidth - 16));
  el.style.left = `${left}px`;
  // Dock buttons open upwards, buttons in the upper half open downwards.
  if (b.top < innerHeight / 2) el.style.top = `${b.bottom + 10}px`;
  else el.style.bottom = `${innerHeight - b.top + 14}px`;
  glass(el, { blur: 14, rim: 22, bend: 60 });
  growFrom(el, button);
  button.setAttribute('aria-expanded', 'true');
  open = { el, button };
  el.querySelector('input, button')?.focus({ preventScroll: true });
}

addEventListener('pointerdown', (e) => {
  if (open && !open.el.contains(e.target) && !open.button.contains(e.target)) closePopover();
});
addEventListener('blur', () => {
  // Clicking into a message frame moves focus there without a pointer event here.
  setTimeout(() => { if (open && document.activeElement?.tagName === 'IFRAME') closePopover(); });
});
