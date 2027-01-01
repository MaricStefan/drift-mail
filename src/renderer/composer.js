import { MAC, h, icon, iconButton, size } from './dom.js';
import { glass } from './glass.js';
import { animate, ended, growFrom, shrink, stagger } from './motion.js';

const { mail } = window;
const RECOVERY = 'drift.unsent';
let open = null;

const line = (label, input, extra) => h('div', { class: 'line', 'data-in': true }, h('label', {}, h('span', {}, label), input), extra);

export const recovered = () => {
  try {
    return JSON.parse(localStorage.getItem(RECOVERY));
  } catch {
    return null;
  }
};

/** Closes the open composer, keeping what was written as a draft. */
export async function closeComposer() {
  await open?.close();
}

/**
 * draft: { accountId, to, cc, bcc, subject, text, files: [{id,name,size}], original, mode, includeQuote, draftRef, encrypt, sign }
 * hooks: { accounts, source, pill, people, error, onsent(id, draft, undoMs), ondraft() }
 */
export async function openComposer(draft, hooks) {
  await closeComposer();
  const { accounts, pill, people } = hooks;
  const files = [...(draft.files ?? [])];
  let quote = Boolean(draft.original) && draft.includeQuote !== false;
  let finished = false;
  let encrypt = Boolean(draft.encrypt);
  let sign = Boolean(draft.sign);

  const suggestions = h('datalist', { id: 'people' }, people.map((p) => h('option', { value: p.name && !/[,;"<>]/.test(p.name) ? `${p.name} <${p.address}>` : p.address })));
  const input = (name, props = {}) => h('input', { name, value: draft[name] ?? '', spellcheck: 'false', autocomplete: 'off', ...props });
  const to = input('to');
  const cc = input('cc');
  const bcc = input('bcc');
  for (const i of [to, cc, bcc]) i.setAttribute('list', 'people');
  const subject = input('subject', { spellcheck: 'true' });
  const text = h('textarea', { name: 'text', 'aria-label': 'Message', 'data-in': true });
  text.value = draft.text ?? '';
  const from = h('select', { name: 'accountId', 'aria-label': 'From' }, accounts.map((a) => h('option', { value: a.id, selected: a.id === draft.accountId }, a.email)));
  const chips = h('div', { class: 'chips' });
  const error = h('p', { class: 'error', role: 'alert' }, hooks.error ?? '');
  const ccLine = line('Cc', cc);
  const bccLine = line('Bcc', bcc);
  const more = h('button', { type: 'button', class: 'quiet', onclick: () => {
    more.remove();
    ccLine.hidden = bccLine.hidden = false;
    stagger([ccLine, bccLine]);
    cc.focus();
  } }, 'Cc/Bcc');
  ccLine.hidden = bccLine.hidden = !(draft.cc || draft.bcc);

  const collect = () => ({ ...draft, accountId: from.value, to: to.value, cc: cc.value, bcc: bcc.value, subject: subject.value, text: text.value, includeQuote: quote, encrypt, sign, files: files.map((f) => ({ ...f })) });
  const wire = (d) => ({ ...d, files: d.files.map((f) => f.id) });
  const initial = JSON.stringify(collect());
  const forget = () => localStorage.removeItem(RECOVERY);
  // The recovery copy is plain text on disk, so encrypted messages never get one.
  const remember = () => (encrypt ? forget() : localStorage.setItem(RECOVERY, JSON.stringify({ ...collect(), files: [] })));

  const protection = h('p', { class: 'protection', role: 'status' });
  const lock = iconButton('lock', 'Encrypt', () => { encrypt = !encrypt; if (encrypt) sign = true; error.textContent = ''; remember(); drawProtection(); });
  const pen = iconButton('signature', 'Sign', () => { sign = !sign; drawProtection(); });
  let asked = 0;
  async function drawProtection() {
    const mine = (asked += 1);
    lock.setAttribute('aria-pressed', String(encrypt));
    pen.setAttribute('aria-pressed', String(sign));
    protection.className = 'protection';
    if (!encrypt && !sign) {
      protection.replaceChildren();
      return;
    }
    const status = await mail.keyStatus(from.value, [to.value, cc.value]).catch(() => null);
    if (mine !== asked || !status) return;
    const ready = status.own && !(encrypt && status.missing.length);
    protection.classList.toggle('bad', !ready);
    const note = !status.own ? 'This account has no key yet.'
      : encrypt && status.missing.length ? `No key for ${status.missing.join(', ')}.`
      : encrypt ? `Encrypted${sign ? ' and signed' : ''}. Only the recipients can read it, subject included.`
      : 'Signed, but readable by anyone who handles it.';
    protection.replaceChildren(icon(encrypt ? 'lock' : 'signature'), h('span', {}, note), ready ? '' : h('button', { type: 'button', class: 'quiet', onclick: () => hooks.openKeys(lock, drawProtection) }, 'Open keys'));
  }
  for (const field of [to, cc, from]) field.addEventListener('change', () => { error.textContent = ''; drawProtection(); });

  const drawChips = () => {
    chips.replaceChildren(
      ...(quote ? [h('span', { class: 'chip' }, icon('mail'), draft.mode === 'forward' ? 'Forwarded message' : 'Quoted message', h('button', { type: 'button', 'aria-label': 'Leave out the quoted message', onclick: () => { quote = false; drawChips(); } }, icon('x')))] : []),
      ...files.map((f) => h('span', { class: 'chip' }, icon('paperclip'), f.name, h('small', {}, size(f.size)), h('button', { type: 'button', 'aria-label': `Remove ${f.name}`, onclick: () => { files.splice(files.indexOf(f), 1); drawChips(); } }, icon('x')))),
    );
  };
  const attach = async (promise) => {
    try {
      const added = await promise;
      files.push(...added);
      drawChips();
      stagger([...chips.children].slice(-added.length || chips.children.length));
    } catch (err) {
      error.textContent = err.message;
    }
  };

  const finish = () => {
    finished = true;
    open = null;
    forget();
  };
  const discard = () => {
    finish();
    shrink(el);
    if (draft.draftRef) mail.move(draft.draftRef, { role: 'trash' }).then(hooks.ondraft, (err) => pill.show({ icon: 'triangle-alert', title: 'Draft not deleted', sub: err.message, tone: 'bad' }));
  };
  const close = async () => {
    if (finished || el.inert) return;
    const now = collect();
    if (JSON.stringify(now) === initial && !hooks.error) {
      finish();
      shrink(el);
      return;
    }
    el.inert = true;
    pill.show({ icon: 'refresh-cw', title: 'Saving draft', spin: true, ms: 30000 });
    try {
      await mail.saveDraft(wire(now));
      finish();
      fly(el, pill);
      pill.show({ icon: 'file-pen', title: 'Draft saved' });
      hooks.ondraft();
    } catch (err) {
      el.inert = false;
      pill.done();
      error.textContent = `The draft was not saved: ${err.message}`;
      throw err;
    }
  };
  const send = async () => {
    if (finished || el.inert) return;
    error.textContent = '';
    el.inert = true;
    const now = collect();
    try {
      const { id, undoMs } = await mail.send(wire(now));
      finish();
      fly(el, pill);
      hooks.onsent(id, now, undoMs);
    } catch (err) {
      el.inert = false;
      error.textContent = err.message;
      animate(el, [{ translate: '-10px 0' }, { translate: '0 0' }], 'bouncy');
    }
  };

  const title = { reply: 'Reply', forward: 'Forward' }[draft.mode] ?? 'New message';
  const el = h('section', { class: 'island composer', role: 'dialog', 'aria-label': title },
    h('header', {}, h('h2', {}, title), iconButton('x', 'Close and keep as draft', () => close().catch(() => {}))),
    accounts.length > 1 ? line('From', from) : null,
    line('To', to, ccLine.hidden ? more : null), ccLine, bccLine,
    line('Subject', subject),
    text, chips, protection, error, suggestions,
    h('footer', { 'data-in': true },
      h('button', { type: 'button', class: 'primary', title: MAC ? 'Send (⌘ Enter)' : 'Send (Ctrl+Enter)', onclick: send }, icon('send'), 'Send'),
      iconButton('paperclip', 'Attach files', () => attach(mail.pickFiles())),
      lock, pen,
      iconButton('trash-2', 'Discard', discard, { class: 'end' })));

  el.addEventListener('input', remember);
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close().catch(() => {});
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
  });
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('dropping'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('dropping'); });
  el.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    el.classList.remove('dropping');
    attach(mail.dropFiles(e.dataTransfer.files));
  });

  drawChips();
  drawProtection();
  document.body.append(el);
  glass(el, { blur: 18, rim: 26, bend: 70 });
  growFrom(el, hooks.source, 'gentle');
  open = { close };
  if (!draft.to) to.focus();
  else {
    text.focus();
    text.setSelectionRange(0, 0);
  }
  // Forwarding carries the original's attachments along.
  if (draft.filesFrom) attach(mail.forwardFiles(draft.filesFrom));
}

/** The composer folds up and drops into the pill. */
function fly(el, pill) {
  const a = el.getBoundingClientRect();
  const b = pill.el.getBoundingClientRect();
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  el.style.transformOrigin = 'center';
  el.inert = true;
  ended(animate(el, [
    { translate: '0 0', scale: '1', opacity: 1, easing: 'cubic-bezier(.3,0,.2,1)' },
    { translate: `${dx * 0.35}px ${dy * 0.1 - 24}px`, scale: '.5', opacity: 1, offset: 0.45, easing: 'cubic-bezier(.6,0,.9,.6)' },
    { translate: `${dx}px ${dy}px`, scale: '.05', opacity: 0.2 },
  ], 'exit', { duration: 460, easing: 'linear', fill: 'forwards' })).then(() => {
    el.remove();
    pill.catch();
  });
}
