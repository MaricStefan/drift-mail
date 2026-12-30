import { mismatch } from './links.js';

// Renders a message body in a sandboxed frame: no scripts, no forms, and no remote content unless allowed.
const REMOTE = /(?:src|srcset|background|poster)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\//i;
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const BASE = `html{overflow-x:auto;overflow-y:hidden}html,body{height:auto!important;min-height:0!important}
body{margin:0;padding:26px 30px 32px;font:15px/1.6 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#16233a;overflow-wrap:break-word}
img{max-width:100%;height:auto}a{color:#1c5fc4}a[data-suspect]{cursor:pointer;text-decoration:underline wavy #c4481c}pre{white-space:pre-wrap}blockquote{margin:0 0 0 4px;padding-left:14px;border-left:2px solid #c9d4e3;color:#4b5d78}
.plain{white-space:pre-wrap}
/* Fixed-width mail that no longer fits is allowed to re-wrap, so nobody has to scroll sideways to read. */
html[data-fit] :is(table,tbody,tr,td,th,div,p,section,center){max-width:100%!important;min-width:0!important}html[data-fit] table{width:100%!important;table-layout:auto!important}html[data-fit] :is(td,th,div){white-space:normal!important;box-sizing:border-box}html[data-fit] :is(td,th,p,a,span,h1,h2,h3){overflow-wrap:anywhere}
::selection{background:#bcd7ff}`;

// Turns light emails dark by inverting them, and turns pictures back to normal.
const DARK = '<style>html{background:#fff;filter:invert(.91) hue-rotate(180deg)}img,video,[background],[style*="url("]{filter:invert(1) hue-rotate(180deg)}</style>';

export function hasRemote(message) {
  return Boolean(message.html) && REMOTE.test(message.html);
}

function textToHtml(text) {
  return `<div class="plain">${escape(text).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (url) => `<a href="${url}">${url}</a>`)}</div>`;
}

/** The frame is as tall as its content, so sizes relative to the window would grow it forever. */
const steady = (css) => css
  .replace(/(^|[;{\s"'])((?:min-)?height\s*:\s*)[^;}"']*\d[dsl]?v(?:h|b|min|max)\b[^;}"']*/gi, '$1$2auto')
  .replace(/(\d*\.?\d+)[dsl]?v(?:h|b|min|max)\b/gi, (_, n) => `${n * 6}px`);

/** A blocked picture should not leave a hole the size of the picture. */
function foldImages(doc) {
  for (const img of doc.querySelectorAll('img')) {
    if (/^(data|cid):/i.test(img.getAttribute('src') ?? '')) continue;
    const words = (img.getAttribute('alt') ?? '').trim();
    if (!words) {
      img.remove();
      continue;
    }
    const note = doc.createElement('span');
    note.textContent = words;
    note.style.cssText = 'font-size:13px;opacity:.7';
    img.replaceWith(note);
  }
}

export function frameFor(message, { images, dark, onkeydown, onwheel, onhover, onsuspect }) {
  const doc = new DOMParser().parseFromString(message.html ?? textToHtml(message.text || ''), 'text/html');
  doc.querySelectorAll('script,link,meta,base,iframe,frame,object,embed,noscript').forEach((n) => n.remove());
  for (const n of doc.querySelectorAll('[style]')) n.setAttribute('style', steady(n.getAttribute('style')));
  for (const n of doc.querySelectorAll('style')) n.textContent = steady(n.textContent);
  if (!images) foldImages(doc);
  // A link whose text names another site loses its target until the person confirms it.
  for (const a of doc.querySelectorAll('a[href]')) {
    if (!mismatch(a.textContent, a.getAttribute('href'))) continue;
    a.dataset.suspect = a.getAttribute('href');
    a.removeAttribute('href');
  }
  const styles = [...doc.querySelectorAll('head style')].map((s) => s.outerHTML).join('');
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https: http:' : ''}`;
  const frame = document.createElement('iframe');
  frame.title = 'Message';
  // allow-same-origin only lets the app measure the frame; with no allow-scripts nothing inside can run.
  frame.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer"><base target="_blank"><style>${BASE}</style>${styles}${dark ? DARK : ''}</head>${doc.body.outerHTML}</html>`;
  let zoom = 1;
  let fit = () => {};
  frame.setZoom = (value) => {
    zoom = value;
    if (frame.contentDocument?.documentElement) frame.contentDocument.documentElement.style.zoom = zoom;
    fit();
  };
  frame.addEventListener('load', () => {
    const inner = frame.contentDocument;
    if (!inner?.body) return;
    inner.documentElement.style.zoom = zoom;
    // Newsletters often sit on a coloured page. Carry that colour to the edges instead of framing it in white.
    const page = [...inner.body.querySelectorAll('*')].slice(0, 6).find((n) => n.offsetWidth > inner.body.clientWidth * 0.85 && !/^rgba\(.*, 0\)$/.test(inner.defaultView.getComputedStyle(n).backgroundColor));
    if (page && /^rgba\(.*, 0\)$/.test(inner.defaultView.getComputedStyle(inner.body).backgroundColor)) inner.body.style.backgroundColor = inner.defaultView.getComputedStyle(page).backgroundColor;
    fit = () => {
      const root = inner.documentElement;
      delete root.dataset.fit;
      if (root.scrollWidth > root.clientWidth + 1) root.dataset.fit = '';
      const wide = inner.documentElement.scrollWidth > inner.documentElement.clientWidth ? 16 : 0;
      const height = Math.ceil(inner.body.getBoundingClientRect().height) + wide;
      if (Math.abs(height - frame.offsetHeight) > 1) frame.style.height = `${height}px`;
    };
    fit();
    new ResizeObserver(fit).observe(inner.body);
    inner.addEventListener('keydown', onkeydown);
    inner.addEventListener('wheel', onwheel, { passive: false });
    const linkOf = (e) => e.target.closest?.('a[href], a[data-suspect], area[href]');
    inner.addEventListener('mouseover', (e) => {
      const link = linkOf(e);
      onhover(link ? link.dataset.suspect ?? link.href : '');
    });
    inner.documentElement.addEventListener('mouseleave', () => onhover(''));
    inner.addEventListener('click', (e) => {
      const link = linkOf(e);
      if (link?.dataset.suspect) onsuspect(link.dataset.suspect, mismatch(link.textContent, link.dataset.suspect));
    });
  });
  return frame;
}
