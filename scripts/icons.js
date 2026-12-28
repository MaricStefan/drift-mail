// Collects the handful of Lucide icons the app uses into one sprite.
import { readFileSync, writeFileSync } from 'node:fs';
const names = ['inbox','star','send','file-pen','archive','trash-2','folder','search','pen-line','settings-2','reply','reply-all','forward','mail-open','shield-alert','paperclip','x','check','refresh-cw','plus','chevron-left','download','triangle-alert','undo-2','image','mail','at-sign','image-off','layers','list-checks','folder-input','check-check','file-text','zoom-in','zoom-out','scan','lock','lock-open','key-round','signature','shield-check','shield-x','circle-question-mark'];
const symbols = names.map((n) => {
  const svg = readFileSync(new URL(`../node_modules/lucide-static/icons/${n}.svg`, import.meta.url), 'utf8');
  const body = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s*\n\s*/g, '');
  return `<symbol id="${n}" viewBox="0 0 24 24">${body}</symbol>`;
});
writeFileSync(new URL('../src/renderer/icons.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg">\n<!-- Icons from Lucide (ISC licence), lucide.dev -->\n${symbols.join('\n')}\n</svg>\n`);
