import { CTRL, h, icon, iconButton } from './dom.js';
import { modal } from './modal.js';

const VIEWER = 'drift://viewer';
const GLYPH = { pdf: 'file-text', image: 'image', text: 'file-text' };

/** Shows attachments in a separate, isolated frame. load(file) fetches one, save(file) returns the saved name. */
export function preview({ files, at, source, load, save }) {
  let index = at;
  let frame = null;
  let turn = 0;
  const name = h('b', {});
  const note = h('small', { 'aria-live': 'polite' });
  const glyph = h('span', { class: 'glyph' });
  const stage = h('div', { class: 'preview-stage' });
  const ask = h('div', { class: 'preview-ask', hidden: true });
  const post = (message, transfer) => frame?.contentWindow?.postMessage(message, VIEWER, transfer);
  const saver = iconButton('download', 'Save', async () => {
    if (await save(files[index])) saver.replaceChildren(icon('check'));
  });
  const go = (by) => { index = (index + by + files.length) % files.length; show(); };
  const sheet = modal({ label: 'Attachment', source, pane: true });
  const close = () => {
    removeEventListener('message', hear);
    sheet.close();
  };

  function problem(text) {
    frame?.remove();
    frame = null;
    stage.classList.remove('waiting');
    stage.replaceChildren(h('div', { class: 'preview-problem' }, icon('triangle-alert'), h('p', {}, text), h('button', { type: 'button', class: 'quiet', onclick: () => saver.click() }, 'Save it instead')));
  }

  function offer(url) {
    if (!/^(https?|mailto):/i.test(url)) return;
    const { protocol, hostname, pathname } = new URL(url);
    const mail = protocol === 'mailto:';
    ask.hidden = false;
    ask.replaceChildren(
      h('span', { title: url }, mail ? `Write to ${decodeURIComponent(pathname)}?` : `Open ${hostname} in your browser?`, h('small', {}, url)),
      h('button', { type: 'button', class: 'quiet', onclick: () => { ask.hidden = true; if (mail) close(); window.open(url); } }, mail ? 'Write' : 'Open'),
      iconButton('x', 'Dismiss', () => { ask.hidden = true; }));
  }

  let ready = () => {};
  function hear(e) {
    if (!sheet.el.isConnected) {
      removeEventListener('message', hear);
      return;
    }
    if (!frame || e.source !== frame.contentWindow || e.origin !== VIEWER) return;
    const { type } = e.data;
    if (type === 'ready') ready();
    else if (type === 'shown' || type === 'waiting') stage.classList.remove('waiting');
    else if (type === 'page') note.textContent = `Page ${Number(e.data.page)} of ${Number(e.data.pages)}`;
    else if (type === 'note') note.textContent = String(e.data.text);
    else if (type === 'link') offer(String(e.data.url));
    else if (type === 'close') close();
    else if (type === 'failed') problem('This file is damaged or uses something Stemail cannot show.');
  }

  async function show() {
    const mine = (turn += 1);
    const file = files[index];
    name.textContent = file.name;
    name.title = file.name;
    note.textContent = files.length > 1 ? `${index + 1} of ${files.length} files` : '';
    glyph.replaceChildren(icon(GLYPH[file.view]));
    saver.replaceChildren(icon('download'));
    ask.hidden = true;
    stage.classList.add('waiting');
    // A fresh frame for every file, so one file can never affect the next.
    frame = h('iframe', { title: file.name, sandbox: 'allow-scripts allow-same-origin', referrerpolicy: 'no-referrer' });
    const loaded = new Promise((r) => { ready = r; });
    frame.src = `${VIEWER}/index.html`;
    stage.replaceChildren(frame);
    try {
      const [data] = await Promise.all([load(file), loaded]);
      if (mine !== turn) return;
      post({ type: 'open', ...data }, data.bytes ? [data.bytes.buffer] : []);
      frame.focus();
    } catch (err) {
      if (mine === turn) problem(`This file could not be opened. ${err.message}`);
    }
  }

  addEventListener('message', hear);
  sheet.el.classList.add('preview');
  sheet.swap(
    h('header', {}, glyph, h('div', { class: 'preview-name' }, name, note),
      files.length > 1 ? iconButton('chevron-left', 'Previous file', () => go(-1)) : null,
      files.length > 1 ? iconButton('chevron-left', 'Next file', () => go(1), { class: 'flip' }) : null,
      iconButton('zoom-out', `Zoom out (${CTRL} -)`, () => post({ type: 'zoom', by: -1 })),
      iconButton('scan', `Fit (${CTRL} 0)`, () => post({ type: 'zoom', by: 0 })),
      iconButton('zoom-in', `Zoom in (${CTRL} +)`, () => post({ type: 'zoom', by: 1 })),
      saver,
      iconButton('x', 'Close (Esc)', close)),
    stage, ask);
  sheet.show();
  show();
}
