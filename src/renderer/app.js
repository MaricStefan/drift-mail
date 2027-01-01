import { CTRL, MAC, avatar, h, icon, iconButton, nameOf, shortDate, size, wheelSteps } from './dom.js';
import { closeComposer, openComposer, recovered } from './composer.js';
import { frameFor, hasRemote } from './message.js';
import { glass } from './glass.js';
import { animate, ended, growFrom, shrink, springs, stagger } from './motion.js';
import { closePopover, togglePopover } from './popover.js';
import { preview } from './preview.js';
import { openKeys } from './keys.js';
import { openSheet } from './sheet.js';
import { Pill } from './pill.js';
import { showBackdrop } from './backdrop.js';
import { openSettings } from './settings.js';

const { mail } = window;
const $ = (s) => document.querySelector(s);
const rowHeight = () => (state.settings.compact ? 62 : 84);
const ROLES = [['inbox', 'Inbox', 'inbox'], ['starred', 'Starred', 'star'], ['sent', 'Sent', 'send'], ['drafts', 'Drafts', 'file-pen'], ['archive', 'Archive', 'archive'], ['junk', 'Junk', 'shield-alert'], ['trash', 'Trash', 'trash-2']];
const LABEL = Object.fromEntries(ROLES.map(([role, label]) => [role, label]));
const EMPTY = { inbox: 'Nothing here. Enjoy the view.', starred: 'Star a message to keep it here.', sent: 'Messages you send land here.', drafts: 'No unfinished messages.', archive: 'Archived messages land here.', junk: 'No junk.', trash: 'Trash is empty.' };

const state = {
  accounts: [],
  settings: {},
  providers: {},
  scope: 'all',
  folder: { role: 'inbox' }, // or { accountId, path, name }
  query: '',
  items: new Map(),
  cursors: new Map(),
  leaving: new Set(), // keys being moved, hidden until the server confirms
  selected: null,
  news: new Set(), // keys of new emails, highlighted until opened or pointed at
  picked: new Map(), // ticked messages: key -> { accountId, path, uid }
  anchor: null, // where a shift-click range starts
  whole: false, // the tick covers the whole folder, not only what is loaded
  unread: new Map(),
  offline: new Map(),
  loading: 0,
  checked: null,
  version: '',
  update: null, // version downloaded and waiting for a restart
};
const keyOf = (i) => `${i.accountId}\n${i.path}\n${i.uid}`;
const subjects = new Map(); // real subjects of encrypted messages opened in this session
const titleOf = (i) => subjects.get(keyOf(i)) ?? (i.encrypted && /^(\.{3}|…|encrypted message)?$/i.test(i.subject) ? 'Encrypted message' : i.subject || 'No subject');
const refOf = ({ accountId, path, uid }) => ({ accountId, path, uid });
const accountOf = (id) => state.accounts.find((a) => a.id === id);
const scoped = () => state.accounts.filter((a) => (state.folder.path ? a.id === state.folder.accountId : state.scope === 'all' || a.id === state.scope));
const pill = new Pill();
const fail = (title, err) => pill.show({ icon: 'triangle-alert', title, sub: err.message, tone: 'bad', ms: 6000 });

/* ---------- Status ---------- */

function drawRest() {
  const count = [...state.unread.values()].reduce((a, b) => a + b, 0);
  mail.badge(count);
  const down = [...state.offline.entries()].filter(([id]) => accountOf(id)).sort((a, b) => b[1].again - a[1].again)[0];
  if (down?.[1].again) pill.rest = { icon: 'triangle-alert', title: 'Sign in to Google again', sub: accountOf(down[0]).email, tone: 'bad', action: { label: 'Sign in', run: () => signInAgain(accountOf(down[0])) } };
  else if (down) pill.rest = { icon: 'triangle-alert', title: `${accountOf(down[0]).email} is offline`, sub: down[1].message, tone: 'bad', run: refresh };
  else if (state.update) pill.rest = { icon: 'download', title: MAC ? 'New version' : 'Update ready', sub: `Version ${state.update}`, tone: 'good', action: MAC ? { label: 'Download', run: () => mail.installUpdate().catch((err) => fail('Not updated', err)) } : { label: 'Restart', run: restart } };
  else if (state.loading) pill.rest = { icon: 'refresh-cw', title: 'Checking mail', spin: true };
  else pill.rest = { icon: count ? 'mail' : 'check', title: count ? `${count} unread` : 'All caught up', sub: state.checked ? `Checked ${state.checked}` : '', run: refresh };
  const hello = $('#hello');
  hello.querySelector('h1').textContent = !state.checked ? '' : count ? `${count} unread` : down ? (down[1].again ? 'Signed out' : 'Offline') : 'All caught up';
  hello.querySelector('p').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  hello.classList.toggle('away', Boolean(state.selected) || !state.accounts.length);
  $('#badge')?.replaceChildren(count > 99 ? '99+' : count ? String(count) : '');
}

const shownAccounts = () => (state.scope === 'all' ? state.accounts : state.accounts.filter((a) => a.id === state.scope));

async function countUnread() {
  await Promise.allSettled(state.accounts.map(async (a) => state.unread.set(a.id, await mail.unread(a.id))));
  drawRest();
}

/* ---------- Updates ---------- */

async function restart() {
  try {
    await closeComposer(); // keeps an unfinished message as a draft
  } catch {
    return; // the composer explains why it could not save
  }
  pill.show({ icon: 'refresh-cw', title: 'Updating', sub: 'Stemail will reopen', spin: true, ms: 60000, replace: true });
  try {
    await mail.installUpdate();
  } catch (err) {
    pill.done();
    fail('Not updated', err);
  }
}

async function checkUpdate(button) {
  button.disabled = true;
  button.textContent = 'Checking…';
  let words;
  try {
    const { state: found, version } = await mail.checkUpdate();
    words = { current: 'You have the latest version', unavailable: 'Updates work in the installed app', ready: `Version ${version} is ready` }[found];
    if (found === 'ready') {
      state.update = version;
      drawRest();
    }
  } catch (err) {
    words = err.message;
  }
  button.textContent = words;
}

/* ---------- Loading ---------- */

let run = 0;

async function fetchPage(account, cursor) {
  const { folder, query } = state;
  return mail.list(account.id, { role: folder.role, path: folder.path, query, cursor });
}

async function guarded(job) {
  state.loading += 1;
  drawRest();
  try {
    await job();
  } finally {
    state.loading -= 1;
    drawRest();
  }
}

/** Shows a folder from scratch. */
async function load() {
  const mine = (run += 1);
  state.items.clear();
  state.cursors.clear();
  clearPicked();
  closeReader();
  drawListHead();
  list.replaceChildren(marker, ...Array.from({ length: 7 }, (_, i) => h('li', { class: 'ghost', 'aria-hidden': 'true', style: `--i:${i}` })));
  marker.hidden = true;
  rows.clear();
  note.hidden = true;
  await guarded(async () => {
    let failure = null;
    await Promise.all(scoped().map(async (a) => {
      try {
        const page = await fetchPage(a, null);
        if (mine !== run) return;
        page.items.forEach((i) => state.items.set(keyOf(i), i));
        state.cursors.set(a.id, page.cursor);
      } catch (err) {
        failure = err;
      }
    }));
    if (mine !== run) return;
    list.querySelectorAll('.ghost').forEach((g) => g.remove());
    state.checked = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    drawList({ entrance: true });
    // The pill already offers to sign in again, which says more than an error.
    if (failure && ![...state.offline.values()].some((d) => d.again)) fail('Some mail could not load', failure);
  });
  countUnread();
}

/** Brings the first page up to date without disturbing what is on screen. */
async function refresh() {
  const mine = run;
  await guarded(async () => {
    await Promise.all(scoped().map(async (a) => {
      try {
        const page = await fetchPage(a, null);
        if (mine !== run) return;
        const oldest = page.cursor === null ? -Infinity : Math.min(...page.items.map((i) => i.date));
        for (const [key, item] of state.items) if (item.accountId === a.id && item.date >= oldest) state.items.delete(key);
        page.items.forEach((i) => state.items.set(keyOf(i), i));
        if (!state.cursors.has(a.id)) state.cursors.set(a.id, page.cursor);
      } catch (err) {
        fail(`Could not check ${a.email}`, err);
      }
    }));
    if (mine !== run) return;
    state.checked = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    drawList();
  });
  countUnread();
}

let loadingMore = false;
async function loadMore() {
  const waiting = scoped().filter((a) => state.cursors.get(a.id));
  if (loadingMore || !waiting.length) return;
  loadingMore = true;
  const mine = run;
  try {
    await guarded(() => Promise.all(waiting.map(async (a) => {
      const page = await fetchPage(a, state.cursors.get(a.id));
      if (mine !== run) return;
      page.items.forEach((i) => { if (!state.items.has(keyOf(i))) state.items.set(keyOf(i), i); });
      state.cursors.set(a.id, page.cursor);
    })));
    if (mine === run) drawList({ quiet: true });
  } catch (err) {
    fail('Older mail could not load', err);
  } finally {
    loadingMore = false;
  }
}

/** Newest first. Holds back messages older than the point every account has loaded to. */
function visible() {
  const horizon = Math.max(-Infinity, ...[...state.cursors].filter(([, c]) => c).map(([id]) => Math.min(...[...state.items.values()].filter((i) => i.accountId === id).map((i) => i.date))).filter(Number.isFinite));
  return [...state.items.values()].filter((i) => i.date >= horizon && !state.leaving.has(keyOf(i))).sort((a, b) => b.date - a.date || b.uid - a.uid);
}

/* ---------- List ---------- */

const rows = new Map();
const marker = h('li', { class: 'marker', 'aria-hidden': 'true', hidden: true });
const list = h('ul', { class: 'rows' }, marker);
const note = h('p', { class: 'empty', hidden: true });
const scroller = h('div', { class: 'scroller', onpointermove: (e) => point(e), onpointerleave: () => unpoint(), onscroll: (e) => { if (e.target.scrollHeight - e.target.scrollTop - e.target.clientHeight < rowHeight() * 6) loadMore(); } }, list, note);
const heading = h('h2');
const scopeLabel = h('span');
const searchBox = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search mail', spellcheck: 'false' });
const selectButton = iconButton('list-checks', 'Select', (e) => togglePopover(e.currentTarget, 'Select', selectPanel), { 'aria-expanded': 'false' });
const bulk = h('div', { class: 'bulk', role: 'toolbar', 'aria-label': 'Selected messages', hidden: true });
const listPanel = h('section', { class: 'island list', 'aria-label': 'Messages' }, h('header', {}, h('div', {}, heading, scopeLabel), selectButton, h('label', { class: 'search' }, icon('search'), searchBox)), bulk, scroller);

let typing = 0;
searchBox.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    if (searchBox.value.trim() === state.query) return;
    state.query = searchBox.value.trim();
    load();
  }, 450);
});
searchBox.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key !== 'Escape') return;
  searchBox.value = '';
  searchBox.blur();
  if (state.query) {
    state.query = '';
    load();
  }
});

function drawListHead() {
  heading.textContent = state.folder.name ?? LABEL[state.folder.role];
  scopeLabel.textContent = state.folder.path ? accountOf(state.folder.accountId)?.email ?? '' : state.scope === 'all' ? (state.accounts.length > 1 ? 'All accounts' : state.accounts[0]?.email ?? '') : accountOf(state.scope)?.email ?? '';
}

function drawNews() {
  for (const [key, row] of rows) row.classList.toggle('new', state.news.has(key));
}

/** Takes the highlight off an email, and the email off the count on the tray icon. */
function notice(key) {
  const item = state.items.get(key);
  if (!item || !state.news.delete(key)) return;
  drawNews();
  mail.noticed(refOf(item));
}

// Pointing at a row has to be deliberate: the mouse rests there for a moment after really moving.
let pointed = null;
let resting = 0;
function point(e) {
  const key = e.target.closest?.('.row')?.dataset.key ?? null;
  if (key === pointed || !(e.movementX || e.movementY)) return;
  pointed = key;
  clearTimeout(resting);
  if (state.news.has(key)) resting = setTimeout(() => notice(key), 350);
}
function unpoint() {
  pointed = null;
  clearTimeout(resting);
}

function fillRow(row, item) {
  const outgoing = ['sent', 'drafts'].includes(state.folder.role);
  const person = outgoing ? item.to[0] : item.from;
  const signature = JSON.stringify([item.seen, item.starred, item.answered, item.snippet, titleOf(item)]);
  if (row.dataset.signature === signature) return;
  row.dataset.signature = signature;
  row.className = `row ${item.seen ? '' : 'unseen'}`;
  const who = outgoing ? `To ${item.to.length ? item.to.map(nameOf).join(', ') : 'nobody yet'}` : nameOf(person);
  row.replaceChildren(
    h('button', { type: 'button', class: 'open', onclick: (e) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey) pick(row.dataset.key, e.shiftKey);
      else open(state.items.get(row.dataset.key) ?? item, row);
    } },
      avatar(person),
      h('span', { class: 'words' },
        h('span', { class: 'top' }, h('b', {}, who), item.encrypted ? icon('lock') : null, item.answered ? icon('reply') : null, item.attachments ? icon('paperclip') : null, item.starred ? h('i', { class: 'star' }, icon('star')) : null, h('time', {}, shortDate(item.date))),
        h('span', { class: 'subject' }, titleOf(item)),
        h('span', { class: 'snippet' }, item.snippet || ' '))),
    h('button', { type: 'button', class: 'pick', role: 'checkbox', 'aria-checked': 'false', 'aria-label': `Select ${titleOf(item)}`, onclick: (e) => pick(row.dataset.key, e.shiftKey) }, h('span', {}, icon('check'))),
    h('span', { class: 'quick' },
      state.folder.role === 'archive' ? null : iconButton('archive', 'Archive', () => act(item, 'archive')),
      iconButton('trash-2', 'Delete', () => act(item, 'trash'))));
}

function drawList({ entrance = false, quiet = false } = {}) {
  const items = visible();
  if (!state.whole) for (const key of state.picked.keys()) if (!state.items.has(key)) state.picked.delete(key);
  const keep = new Set(items.map(keyOf));
  for (const [key, row] of rows) {
    if (keep.has(key)) continue;
    rows.delete(key);
    row.classList.add('leaving');
    row.inert = true;
    ended(animate(row, [{ height: `${rowHeight()}px`, opacity: 1, translate: '0 0' }, { opacity: 0, translate: '46px 0', offset: 0.5 }, { height: 0, opacity: 0, translate: '46px 0' }], 'exit', { duration: 300, fill: 'forwards' })).then(() => row.remove());
  }
  let at = marker.nextElementSibling;
  const fresh = [];
  for (const item of items) {
    const key = keyOf(item);
    while (at?.classList.contains('leaving')) at = at.nextElementSibling;
    let row = rows.get(key);
    if (!row) {
      row = h('li', {});
      row.dataset.key = key;
      rows.set(key, row);
      fresh.push(row);
    }
    fillRow(row, item);
    row.classList.toggle('current', key === state.selected);
    if (row === at) at = at.nextElementSibling;
    else list.insertBefore(row, at);
  }
  if (entrance) stagger(fresh, 0, 32);
  else if (!quiet) for (const row of fresh) animate(row, [{ height: 0, opacity: 0, scale: 0.9 }, { height: `${rowHeight()}px`, opacity: 1, scale: 1 }], 'bouncy');
  // Only this folder's own first load hides the note; another folder may still be loading behind it.
  note.hidden = items.length > 0 || Boolean(list.querySelector('.ghost'));
  note.textContent = state.query ? `No messages match “${state.query}”.` : (shownAccounts().some((a) => state.offline.has(a.id)) ? 'Your mail can’t be reached right now.' : EMPTY[state.folder.role]) ?? 'This folder is empty.';
  placeMarker(items);
  drawPicked();
  drawNews();
}

/** The highlight glides between rows and stretches a little on the way. */
function placeMarker(items = visible()) {
  const index = items.findIndex((i) => keyOf(i) === state.selected);
  for (const [key, row] of rows) row.classList.toggle('current', key === state.selected);
  if (index < 0) {
    marker.hidden = true;
    return;
  }
  const y = index * rowHeight();
  const from = marker.hidden ? null : Number(marker.dataset.y);
  marker.hidden = false;
  marker.dataset.y = y;
  marker.style.translate = `0 ${y}px`;
  if (from === null) animate(marker, [{ opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1 }], 'bouncy');
  else if (from !== y) animate(marker, [{ translate: `0 ${from}px` }, { translate: `0 ${y}px` }], 'snappy');
}

/* ---------- Reader ---------- */

let reader = null;

function closeReader() {
  state.selected = null;
  marker.hidden = true;
  for (const row of rows.values()) row.classList.remove('current');
  if (reader) shrink(reader.el, 0.92);
  reader = null;
  drawRest();
}

async function open(item, row = rows.get(keyOf(item))) {
  if (state.folder.role === 'drafts') {
    editDraft(item, row);
    return;
  }
  const key = keyOf(item);
  if (state.selected === key && reader) return;
  state.selected = key;
  notice(key);
  placeMarker();
  row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  drawRest();

  const head = h('div', { class: 'subject-line', 'data-in': true }, h('h1', {}, titleOf(item)));
  const people = h('div', { class: 'people', 'data-in': true }, avatar(item.from), h('div', {}, h('b', {}, nameOf(item.from)), h('small', {}, item.from.address)), h('time', {}, new Date(item.date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })));
  const paper = h('div', { class: 'paper waiting', 'data-in': true });
  const body = h('div', { class: 'reader-body', onwheel: zoomWheel }, head, people, paper);
  const actions = h('div', { class: 'actions' });
  const address = h('div', { class: 'address', 'aria-hidden': 'true' });
  if (!reader) {
    const el = h('article', { class: 'island reader', 'aria-label': 'Message' }, actions, body, address);
    $('#stage').append(el);
    glass(el, { blur: 18, rim: 28, bend: 76 });
    growFrom(el, row, 'gentle');
    reader = { el };
  } else {
    reader.el.replaceChildren(actions, body, address);
    stagger(body.children, 0, 40);
  }
  reader.key = key;
  drawActions(actions, item, null);

  let message;
  try {
    message = await mail.read(refOf(item));
  } catch (err) {
    if (reader?.key !== key) return;
    paper.classList.remove('waiting');
    paper.replaceChildren(h('p', { class: 'problem' }, `This message could not be opened. ${err.message}`));
    return;
  }
  if (reader?.key !== key) return;
  const line = (label, list_) => (list_.length ? h('small', {}, `${label} ${list_.map(nameOf).join(', ')}`) : null);
  people.querySelector('div').append(...[line('To', message.to), line('Cc', message.cc)].filter(Boolean));
  if (message.pgp?.encrypted && message.subject && message.subject !== item.subject) {
    subjects.set(key, message.subject);
    head.firstChild.textContent = message.subject;
    drawList();
  }
  if (message.pgp) {
    const lines = seals(message);
    people.after(...lines);
    stagger(lines);
  }
  if (message.pgp?.error) {
    paper.classList.remove('waiting');
    paper.replaceChildren(h('p', { class: 'problem' }, message.pgp.error));
    markOpened(item, key);
    return;
  }
  if (message.attachments.length) {
    const files = h('div', { class: 'chips' }, message.attachments.flatMap((a) => [a.key && message.pgp?.signature?.state !== 'good' ? h('button', { type: 'button', class: 'chip', onclick: (e) => keepKey(item, a, e.currentTarget) }, icon('key-round'), `Save key from ${a.name}`) : null, fileChip(item, a, message.attachments)]));
    paper.before(files);
    stagger(files.children);
  }
  const show = (images) => {
    paper.classList.remove('waiting');
    const frame = frameFor(message, { images, dark: state.settings.emails === 'dark', onkeydown: shortcuts, onwheel: zoomWheel, onhover: (url) => { address.textContent = url; }, onsuspect: warn });
    frame.setZoom(state.settings.textSize);
    paper.classList.toggle('dark', state.settings.emails === 'dark');
    paper.replaceChildren(frame);
    reader.frame = frame;
  };
  // Decrypted mail never loads remote images on its own, whatever the setting says.
  const automatic = state.settings.images && !message.pgp?.encrypted;
  if (hasRemote(message) && !automatic) {
    const bar = h('div', { class: 'blocked' }, icon('image-off'), h('span', {}, 'Remote images are off, so the sender can’t tell you opened this.'), h('button', { type: 'button', class: 'quiet', onclick: () => { bar.remove(); show(true); } }, 'Load images'));
    paper.before(bar);
  }
  show(automatic);
  drawActions(actions, item, message);
  markOpened(item, key);
}

/** One line each for encryption and signature, in words that claim no more than was checked. */
function seals({ pgp, from }) {
  const seal = (glyph, tone, text) => h('div', { class: `seal ${tone}` }, icon(glyph), h('span', {}, text));
  const out = [];
  if (pgp.encrypted) out.push(pgp.error ? seal('lock', 'bad', 'Encrypted, and could not be opened') : seal('lock', 'good', 'Encrypted'));
  const s = pgp.signature;
  if (s?.state === 'good') out.push(seal('shield-check', 'good', `Signed. Matches the key you have for ${from.address}`));
  if (s?.state === 'unknown') out.push(seal('circle-question-mark', '', `Signed with a key you do not have, so the sender is not confirmed (${s.id})`));
  if (s?.state === 'other') out.push(seal('shield-x', 'bad', `Signed by ${s.addresses.join(', ')}, not by ${from.address}`));
  if (s?.state === 'bad') out.push(seal('shield-x', 'bad', 'The signature does not match. This message may have been altered.'));
  return out;
}

async function keepKey(item, a, button) {
  try {
    const key = await mail.importAttachedKey(refOf(item), a.index);
    button.disabled = true;
    pill.show({ icon: 'key-round', title: 'Key saved', sub: key.addresses[0], tone: 'good' });
    reopen();
  } catch (err) {
    fail('Key not saved', err);
  }
}

/** Reads the open message again, for when a new key changes what it shows. */
function reopen() {
  const item = reader?.item;
  if (!item) return;
  state.selected = null;
  open(item);
}

function warn(url, names) {
  if (!names) return;
  pill.show({ icon: 'triangle-alert', title: `Opens ${names.real}`, sub: `Not ${names.shown}, as written`, tone: 'bad', ms: 9000, replace: true, action: { label: 'Open anyway', run: () => window.open(url) } });
}

/** Files Stemail can show open on click, with a separate save button. Others are saved on click. */
function fileChip(item, a, all) {
  const label = [a.name, h('small', {}, size(a.size))];
  if (!a.view) return h('button', { type: 'button', class: 'chip', title: `Save ${a.name}`, onclick: () => save(item, a) }, icon('download'), ...label);
  const files = all.filter((f) => f.view);
  const look = (e) => preview({ files, at: files.indexOf(a), source: e.currentTarget.parentElement, load: (f) => mail.openAttachment(refOf(item), f.index), save: (f) => save(item, f) });
  return h('span', { class: 'chip duo' },
    h('button', { type: 'button', class: 'look', title: `Open ${a.name}`, onclick: look }, icon(a.view === 'image' ? 'image' : 'file-text'), ...label),
    h('button', { type: 'button', title: `Save ${a.name}`, 'aria-label': `Save ${a.name}`, onclick: () => save(item, a) }, icon('download')));
}

async function save(item, a) {
  try {
    const name = await mail.saveAttachment(refOf(item), a.index);
    if (name) pill.show({ icon: 'check', title: 'Saved', sub: name });
    return name;
  } catch (err) {
    fail('Attachment not saved', err);
  }
}

const SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** Sets how large emails are shown, now and from here on. */
function zoomEmail(size, save = true) {
  reader?.frame?.setZoom(size);
  const label = $('.zoom b');
  if (label) label.textContent = `${Math.round(size * 100)}%`;
  if (!save) return;
  state.settings.textSize = size;
  mail.setSetting('textSize', size).catch((err) => fail('Setting not saved', err));
}
function zoomBy(by) {
  const now = state.settings.textSize;
  if (!by) zoomEmail(1);
  else zoomEmail((by > 0 ? SIZES.find((s) => s > now + 0.01) : SIZES.findLast((s) => s < now - 0.01)) ?? now);
}
const zoomWheel = wheelSteps(zoomBy);

function markOpened(item, key) {
  if (item.seen || state.settings.markRead === 'never') return;
  const mark = () => { if (!item.seen) setFlag(item, 'seen', true); };
  if (state.settings.markRead === 'now') mark();
  else setTimeout(() => { if (reader?.key === key) mark(); }, 5000);
}

function drawActions(bar, item, message) {
  const wait = { disabled: !message };
  const star = iconButton('star', item.starred ? 'Remove star' : 'Star', () => {
    setFlag(item, 'starred', !item.starred);
    drawActions(bar, item, message);
    animate(bar.querySelector('.starred, [data-star]'), [{ scale: 0.5, rotate: '-70deg' }, { scale: 1, rotate: '0deg' }], 'bouncy');
  }, { class: item.starred ? 'starred' : '' });
  star.dataset.star = '';
  const { role } = state.folder;
  bar.replaceChildren(
    iconButton('chevron-left', 'Close (Esc)', closeReader),
    h('span', { class: 'zoom', role: 'group', 'aria-label': 'Email text size' },
      h('button', { type: 'button', title: `Smaller text (${CTRL} -)`, 'aria-label': 'Smaller text', onclick: () => zoomBy(-1) }, 'A'),
      h('b', { 'aria-live': 'polite' }, `${Math.round(state.settings.textSize * 100)}%`),
      h('button', { type: 'button', title: `Larger text (${CTRL} +)`, 'aria-label': 'Larger text', onclick: () => zoomBy(1) }, 'A')),
    h('span', { class: 'gap' }),
    iconButton('reply', 'Reply (R)', (e) => answer(item, message, 'reply', e.currentTarget), wait),
    message && message.to.length + message.cc.length > 1 ? iconButton('reply-all', 'Reply all (A)', (e) => answer(item, message, 'all', e.currentTarget)) : '',
    iconButton('forward', 'Forward (F)', (e) => answer(item, message, 'forward', e.currentTarget), wait),
    h('span', { class: 'split' }),
    star,
    item.seen || state.settings.markRead === 'now' ? iconButton('mail-open', 'Mark unread (U)', () => { setFlag(item, 'seen', false); closeReader(); })
      : iconButton('mail', 'Mark read', () => { setFlag(item, 'seen', true); drawActions(bar, item, message); }),
    role === 'archive' ? '' : iconButton('archive', 'Archive (E)', () => act(item, 'archive')),
    role === 'junk' ? iconButton('inbox', 'Not junk', () => act(item, 'inbox')) : iconButton('shield-alert', 'Move to junk', () => act(item, 'junk')),
    iconButton('folder-input', 'Move to folder', (e) => togglePopover(e.currentTarget, 'Move to', (el) => movePanel(el, [item])), { 'aria-expanded': 'false' }),
    iconButton('trash-2', 'Delete (Del)', () => act(item, 'trash')));
  if (reader) reader.answer = message ? (mode) => answer(item, message, mode, bar) : null;
  if (reader) reader.item = item;
}

/* ---------- Message actions ---------- */

async function setFlag(item, flag, on) {
  const before = item[flag];
  item[flag] = on;
  drawList();
  if (flag === 'seen' && item.path === 'INBOX') {
    state.unread.set(item.accountId, Math.max(0, (state.unread.get(item.accountId) ?? 0) + (on ? -1 : 1)));
    drawRest();
  }
  try {
    await mail.setFlag(refOf(item), flag, on);
  } catch (err) {
    item[flag] = before;
    drawList();
    countUnread();
    fail('Change not saved', err);
  }
}

const DONE = { archive: ['archive', 'Archived'], trash: ['trash-2', 'Moved to trash'], junk: ['shield-alert', 'Moved to junk'], inbox: ['inbox', 'Moved to inbox'] };
const many = (n) => `${n.toLocaleString('en')} ${n === 1 ? 'message' : 'messages'}`;

/** Sorts messages into one batch per account and folder, which is how servers take them. */
function batches(refs) {
  const groups = new Map();
  for (const { accountId, path, uid } of refs) {
    const key = `${accountId}\n${path}`;
    if (!groups.has(key)) groups.set(key, { accountId, path, uids: [] });
    groups.get(key).uids.push(uid);
  }
  return [...groups.values()];
}

/** Archives, deletes or files messages. Takes one message or a list; target is a role or { path, name }. */
function act(what, target) {
  const refs = [].concat(what);
  const about = refs.length === 1 && refs[0].subject !== undefined ? titleOf(refs[0]) : many(refs.length);
  if (target === 'trash' && state.folder.role === 'trash') {
    destroy(refs);
    return;
  }
  const [glyph, title] = DONE[target] ?? ['folder-input', `Moved to ${target.name}`];
  const wanted = target.path ? { to: target.path } : { role: target };
  take(refs, title, (batch) => mail.move(batch, wanted), (results) => {
    const undoable = results.every(({ batch, result }) => result.uids.length === batch.uids.length);
    pill.show({
      icon: glyph,
      title,
      sub: about,
      ms: refs.length > 1 ? 9000 : 6000,
      replace: true,
      action: undoable ? { label: 'Undo', run: () => Promise.all(results.map(({ batch, result }) => mail.move({ accountId: batch.accountId, path: result.path, uids: result.uids }, { to: batch.path }))).catch((err) => fail('Could not undo', err)).then(refresh) } : null,
    });
  });
}

function destroy(refs) {
  pill.show({
    icon: 'triangle-alert', title: refs.length === 1 ? 'Delete forever?' : `Delete ${many(refs.length)} forever?`, sub: 'This cannot be undone', tone: 'bad', ms: 9000, replace: true,
    action: { label: 'Delete', run: () => take(refs, 'Deleted', (batch) => mail.destroy(batch), () => pill.show({ icon: 'trash-2', title: 'Deleted', sub: many(refs.length) })) },
  });
}

/** Takes messages out of the list at once, and puts back whatever the server refuses. */
async function take(refs, title, job, done) {
  const keys = refs.map(keyOf);
  const gone = new Set(keys);
  const items = visible();
  const at = items.findIndex((i) => keyOf(i) === state.selected);
  keys.forEach((k) => state.leaving.add(k));
  clearPicked();
  if (gone.has(state.selected)) {
    // After a single message, move on to its neighbour. After a batch, go back to the view.
    const next = refs.length === 1 ? items[at + 1] ?? items[at - 1] : null;
    if (next) open(next);
    else closeReader();
  }
  drawList();
  if (refs.length > 100) pill.show({ icon: 'refresh-cw', title: 'Working', sub: many(refs.length), spin: true, ms: 120000, replace: true });
  const groups = batches(refs);
  const settled = await Promise.allSettled(groups.map(job));
  const worked = [];
  let error = null;
  settled.forEach((s, i) => {
    const batch = groups[i];
    if (s.status === 'fulfilled') {
      worked.push({ batch, result: s.value });
      batch.uids.forEach((uid) => state.items.delete(keyOf({ ...batch, uid })));
    } else error = s.reason;
  });
  if (refs.length > 100) pill.done();
  if (worked.length) done(worked);
  if (error) fail(`${title}: some or all failed`, error);
  keys.forEach((k) => state.leaving.delete(k));
  drawList();
  if (error) refresh();
  else countUnread();
  if (visible().length < 12) loadMore();
}

/* ---------- Selecting several ---------- */

function clearPicked() {
  state.picked.clear();
  state.whole = false;
  state.anchor = null;
  drawPicked();
}

function pick(key, range = false) {
  const items = visible();
  const keys = items.map(keyOf);
  const on = !state.picked.has(key);
  const from = range ? keys.indexOf(state.anchor) : -1;
  const to = keys.indexOf(key);
  const span = from < 0 ? [to, to] : [Math.min(from, to), Math.max(from, to)];
  // A range always ticks; a plain click toggles.
  for (const item of items.slice(span[0], span[1] + 1)) {
    if (from >= 0 || on) state.picked.set(keyOf(item), refOf(item));
    else state.picked.delete(keyOf(item));
  }
  state.whole = false;
  state.anchor = key;
  drawPicked();
}

function pickWhere(test) {
  state.picked = new Map(visible().filter(test).map((i) => [keyOf(i), refOf(i)]));
  state.whole = false;
  state.anchor = null;
  drawPicked();
  if (!state.picked.size) pill.show({ icon: 'list-checks', title: 'Nothing to select' });
}

async function everything(unseen = false) {
  const { folder, query } = state;
  const found = await Promise.all(scoped().map(async (a) => {
    const { path, uids } = await mail.all(a.id, { role: folder.role, path: folder.path, query, unseen });
    return uids.map((uid) => ({ accountId: a.id, path, uid }));
  }));
  return found.flat();
}

/** Ticks every message in the folder or search, loaded or not. */
async function pickWhole() {
  const mine = run;
  try {
    const refs = await everything();
    if (mine !== run) return;
    state.picked = new Map(refs.map((ref) => [keyOf(ref), ref]));
    state.whole = true;
    drawPicked();
  } catch (err) {
    fail('Could not select everything', err);
  }
}

/** Sets a flag on many messages, showing it at once and rolling back if the server objects. */
async function flagMany(refs, flag, on) {
  const before = refs.map((ref) => state.items.get(keyOf(ref))).filter(Boolean).map((item) => [item, item[flag]]);
  before.forEach(([item]) => { item[flag] = on; });
  drawList();
  try {
    await Promise.all(batches(refs).map((batch) => mail.setFlag(batch, flag, on)));
    const words = flag === 'starred' ? (on ? 'Starred' : 'Stars removed') : on ? 'Marked as read' : 'Marked as unread';
    pill.show({ icon: flag === 'starred' ? 'star' : on ? 'mail-open' : 'mail', title: words, sub: many(refs.length) });
  } catch (err) {
    before.forEach(([item, value]) => { item[flag] = value; });
    drawList();
    fail('Change not saved', err);
  }
  countUnread();
}

function drawPicked() {
  const { picked } = state;
  for (const [key, row] of rows) {
    row.classList.toggle('picked', picked.has(key));
    row.querySelector('.pick')?.setAttribute('aria-checked', String(picked.has(key)));
  }
  listPanel.classList.toggle('picking', picked.size > 0);
  if (!picked.size) {
    bulk.hidden = true;
    return;
  }
  const refs = [...picked.values()];
  const loaded = refs.map((ref) => state.items.get(keyOf(ref))).filter(Boolean);
  const unread = loaded.some((i) => !i.seen) || loaded.length < refs.length;
  const starring = loaded.some((i) => !i.starred);
  const { role } = state.folder;
  const items = visible();
  const all = items.length > 0 && items.every((i) => picked.has(keyOf(i)));
  const more = all && !state.whole && [...state.cursors.values()].some(Boolean);
  const name = state.query ? 'this search' : heading.textContent;
  const first = bulk.hidden;
  bulk.hidden = false;
  bulk.replaceChildren(
    h('div', { class: 'bulk-top' },
      h('button', { type: 'button', class: 'tick', role: 'checkbox', 'aria-checked': all ? 'true' : 'mixed', 'aria-label': 'Select all loaded', onclick: () => (all ? clearPicked() : pickWhere(() => true)) }, icon(all ? 'check' : 'list-checks')),
      h('b', {}, `${picked.size.toLocaleString('en')} selected`),
      iconButton('x', 'Clear selection (Esc)', clearPicked)),
    more ? h('button', { type: 'button', class: 'quiet', onclick: pickWhole }, `Select everything in ${name}`) : '',
    h('div', { class: 'bulk-actions' },
      role === 'archive' ? '' : iconButton('archive', 'Archive selected', () => act(refs, 'archive')),
      iconButton('trash-2', role === 'trash' ? 'Delete selected forever' : 'Delete selected', () => act(refs, 'trash')),
      role === 'junk' ? iconButton('inbox', 'Selected are not junk', () => act(refs, 'inbox')) : iconButton('shield-alert', 'Move selected to junk', () => act(refs, 'junk')),
      h('span', { class: 'split' }),
      unread ? iconButton('mail-open', 'Mark selected as read', () => flagMany(refs, 'seen', true)) : iconButton('mail', 'Mark selected as unread', () => flagMany(refs, 'seen', false)),
      iconButton('star', starring ? 'Star selected' : 'Remove stars from selected', () => flagMany(refs, 'starred', starring), { class: starring ? '' : 'starred' }),
      iconButton('folder-input', 'Move selected to folder', (e) => togglePopover(e.currentTarget, 'Move to', (el) => movePanel(el, refs)), { 'aria-expanded': 'false' })));
  if (first) {
    animate(bulk, [{ height: 0, opacity: 0 }, { height: `${bulk.offsetHeight}px`, opacity: 1 }], 'snappy');
    stagger(bulk.querySelectorAll('.bulk-actions > *'), 30, 18);
  }
}

function selectPanel(el) {
  const { role } = state.folder;
  const entry = (glyph, label, job) => h('button', { type: 'button', class: 'entry', 'data-in': true, onclick: () => { closePopover(); job(); } }, icon(glyph), h('span', {}, label));
  el.append(h('h3', { 'data-in': true }, 'Select'), h('div', { class: 'folder-list' },
    entry('list-checks', 'All', () => pickWhere(() => true)),
    entry('mail', 'Unread', () => pickWhere((i) => !i.seen)),
    entry('mail-open', 'Read', () => pickWhere((i) => i.seen)),
    entry('star', 'Starred', () => pickWhere((i) => i.starred)),
    h('hr'),
    entry('check-check', `Mark all in ${state.query ? 'this search' : heading.textContent} as read`, async () => {
      try {
        const refs = await everything(true);
        if (refs.length) await flagMany(refs, 'seen', true);
        else pill.show({ icon: 'check-check', title: 'Already all read' });
      } catch (err) {
        fail('Could not mark all as read', err);
      }
    }),
    ['trash', 'junk'].includes(role) && !state.query ? entry('trash-2', `Empty ${LABEL[role].toLowerCase()}`, async () => {
      try {
        const refs = await everything();
        if (refs.length) destroy(refs);
        else pill.show({ icon: 'check', title: 'Already empty' });
      } catch (err) {
        fail('Could not empty the folder', err);
      }
    }) : ''));
}

function movePanel(el, refs) {
  const owners = new Set(refs.map((r) => r.accountId));
  const box = h('div', { class: 'folder-list' }, h('p', { class: 'lead' }, 'Looking for folders…'));
  el.append(h('h3', { 'data-in': true }, 'Move to'), box);
  if (owners.size > 1) {
    box.replaceChildren(h('p', { class: 'lead' }, 'These messages belong to different accounts. Select messages from one account to move them.'));
    return;
  }
  const from = new Set(refs.map((r) => r.path));
  const hidden = new Set(['\\Drafts', '\\Sent', '\\All', '\\Flagged', '\\Important']);
  mail.folders([...owners][0]).then((folders) => {
    const targets = folders.filter((f) => !hidden.has(f.use) && !from.has(f.path));
    box.replaceChildren(...targets.map((f) => h('button', { type: 'button', class: 'entry', 'data-in': true, onclick: () => { closePopover(); act(refs, f.path === 'INBOX' ? 'inbox' : f); } }, icon(f.path === 'INBOX' ? 'inbox' : 'folder'), h('span', {}, f.path === 'INBOX' ? 'Inbox' : f.path))));
    stagger(box.children);
  }, (err) => box.replaceChildren(h('p', { class: 'lead' }, `Folders could not load. ${err.message}`)));
}

/* ---------- Writing ---------- */

function knownPeople() {
  const seen = new Map();
  for (const i of state.items.values()) for (const p of [i.from, ...i.to]) if (p.address && !accountByEmail(p.address)) seen.set(p.address.toLowerCase(), p);
  return [...seen.values()].slice(0, 300);
}
const accountByEmail = (email) => state.accounts.find((a) => a.email.toLowerCase() === email.toLowerCase());

function write(draft = {}, source = $('#compose'), error = '') {
  if (!state.accounts.length) return;
  closePopover();
  const accountId = accountOf(draft.accountId)?.id ?? (state.scope === 'all' ? state.accounts[0].id : state.scope);
  openComposer({ ...draft, accountId }, {
    accounts: state.accounts,
    source: source?.isConnected ? source : $('#compose'),
    pill,
    people: knownPeople(),
    error,
    openKeys: (from, onchange) => showKeys(from, onchange),
    onsent: sent,
    ondraft: () => { if (state.folder.role === 'drafts') refresh(); },
  }).catch(() => {}); // The composer already open could not save, and says so itself.
}

const outgoing = new Map();
function sent(id, draft, undoMs) {
  outgoing.set(id, draft);
  pill.show({
    icon: 'send', title: 'Sending', sub: draft.to || draft.cc || draft.bcc, ring: undoMs, ms: undoMs, replace: true,
    action: { label: 'Undo', run: async () => {
      if (await mail.cancelSend(id)) {
        outgoing.delete(id);
        write(draft, pill.el);
      } else pill.show({ icon: 'send', title: 'Already on its way' });
    } },
  });
}

const format = (p) => (p.name && !/[,;"<>]/.test(p.name) ? `${p.name} <${p.address}>` : p.address);

function answer(item, message, mode, source) {
  const forward = mode === 'forward';
  const mine = (p) => Boolean(accountByEmail(p.address));
  const direct = mine(message.from) ? message.to : message.replyTo.length ? message.replyTo : [message.from];
  const taken = new Set(direct.map((p) => p.address.toLowerCase()));
  const others = [...message.to, ...message.cc].filter((p) => !mine(p) && !taken.has(p.address.toLowerCase()));
  const prefix = forward ? 'Fwd: ' : 'Re: ';
  const has = forward ? /^(fwd?|fw):/i : /^re:/i;
  write({
    accountId: item.accountId,
    to: forward ? '' : direct.map(format).join(', '),
    cc: mode === 'all' ? others.map(format).join(', ') : '',
    subject: has.test(message.subject) ? message.subject : prefix + message.subject,
    original: refOf(item),
    mode: forward ? 'forward' : 'reply',
    filesFrom: forward && message.attachments.length ? refOf(item) : null,
    encrypt: Boolean(message.pgp?.encrypted),
    sign: Boolean(message.pgp?.encrypted),
  }, source);
}

async function editDraft(item, row) {
  try {
    const m = await mail.read(refOf(item));
    if (m.pgp?.error) throw new Error(m.pgp.error);
    write({ accountId: item.accountId, to: m.to.map(format).join(', '), cc: m.cc.map(format).join(', '), bcc: m.bcc.map(format).join(', '), subject: m.subject, text: m.text.replace(/\n$/, ''), draftRef: refOf(item), encrypt: Boolean(m.pgp?.encrypted), sign: Boolean(m.pgp?.encrypted), filesFrom: m.attachments.length ? refOf(item) : null }, row);
  } catch (err) {
    fail('Draft could not open', err);
  }
}

/* ---------- Dock ---------- */

function go(folder, scope = state.scope) {
  const same = JSON.stringify([folder, scope]) === JSON.stringify([state.folder, state.scope]) && !state.query;
  closePopover();
  if (same) {
    refresh();
    return;
  }
  Object.assign(state, { folder, scope, query: '' });
  searchBox.value = '';
  drawDockState();
  animate(heading.parentElement, [{ opacity: 0, translate: '-14px 0' }, { opacity: 1, translate: '0 0' }], 'snappy');
  load();
}

function drawDockState() {
  const { role } = state.folder;
  const index = ROLES.findIndex(([r]) => r === role);
  for (const b of document.querySelectorAll('[data-role]')) b.setAttribute('aria-current', b.dataset.role === role ? 'page' : 'false');
  const dot = $('.apps .dot');
  if (dot) {
    dot.style.opacity = index < 0 ? 0 : 1;
    if (index >= 0) dot.style.translate = `${index * 42}px 0`;
  }
  const who = $('#who');
  if (!who) return;
  const shown = state.scope === 'all' ? state.accounts : [accountOf(state.scope)];
  who.replaceChildren(h('span', { class: 'stack' }, shown.slice(0, 3).map((a) => avatar({ address: a.email, name: a.name || a.email }))), h('span', { class: 'who-text' }, state.scope === 'all' && state.accounts.length > 1 ? 'All accounts' : shown[0].email));
}

function buildDock() {
  const dock = $('#dock');
  const who = h('button', { type: 'button', id: 'who', class: 'island', 'aria-label': 'Accounts', 'aria-expanded': 'false', onclick: (e) => togglePopover(e.currentTarget, 'Accounts', accountsPanel) });
  const apps = h('div', { class: 'island apps', role: 'group', 'aria-label': 'Folders' },
    ROLES.map(([role, label, glyph]) => h('button', { type: 'button', 'data-role': role, title: label, 'aria-label': label, onclick: () => go({ role }) }, icon(glyph), role === 'inbox' ? h('span', { id: 'badge' }) : null)),
    h('button', { type: 'button', title: 'More folders', 'aria-label': 'More folders', 'aria-expanded': 'false', onclick: (e) => togglePopover(e.currentTarget, 'More folders', foldersPanel) }, icon('folder')),
    h('span', { class: 'dot', 'aria-hidden': 'true' }));
  // Icons swell under the pointer and lift their neighbours, as a dock should.
  const icons = [...apps.querySelectorAll('button')];
  apps.addEventListener('pointermove', (e) => {
    for (const b of icons) {
      const box = b.getBoundingClientRect();
      const near = Math.max(0, 1 - Math.abs(e.clientX - (box.left + box.width / 2)) / 88);
      b.style.setProperty('--near', (near * near).toFixed(3));
    }
  });
  apps.addEventListener('pointerleave', () => icons.forEach((b) => b.style.setProperty('--near', 0)));
  const settings = h('button', { type: 'button', class: 'island single', title: 'Settings', 'aria-label': 'Settings', onclick: (e) => showSettings(e.currentTarget) }, icon('settings-2'));
  const compose = h('button', { type: 'button', id: 'compose', class: 'island', title: 'New message (C)', onclick: () => write() }, icon('pen-line'), 'Compose');
  const modules = [who, pill.el, apps, settings, compose];
  dock.replaceChildren(...modules);
  drawDockState();
  drawRest();
  modules.forEach((m, i) => {
    glass(m, { blur: 3, rim: 15, bend: 44 });
    animate(m, [{ translate: '0 90px', scale: 0.8 }, { translate: '0 0', scale: 1 }], 'bouncy', { delay: 90 + i * 55 });
  });
}

function accountsPanel(el) {
  const entry = (scope, label, person, count) => h('button', { type: 'button', class: 'entry', 'aria-current': String(state.scope === scope && !state.folder.path), onclick: () => go(state.folder.path ? { role: 'inbox' } : state.folder, scope) }, person ? avatar(person) : h('span', { class: 'avatar plain' }, icon('layers')), h('span', {}, label), count ? h('em', {}, String(count)) : null);
  const removal = (a) => {
    const button = iconButton('x', `Remove ${a.email}`, () => {
      if (button.dataset.sure) {
        removeAccount(a);
        return;
      }
      button.dataset.sure = '1';
      button.replaceChildren('Remove?');
      button.classList.add('sure');
    }, { class: 'small' });
    return button;
  };
  el.append(h('h3', { 'data-in': true }, 'Accounts'),
    state.accounts.length > 1 ? h('div', { class: 'entry-row', 'data-in': true }, entry('all', 'All accounts')) : '',
    ...state.accounts.map((a) => h('div', { class: 'entry-row', 'data-in': true }, entry(a.id, a.email, { address: a.email, name: a.name || a.email }, state.unread.get(a.id)), removal(a))),
    h('button', { type: 'button', class: 'quiet wide', 'data-in': true, onclick: () => { closePopover(); addAccount($('#who')); } }, icon('plus'), 'Add account'));
}

function foldersPanel(el) {
  const known = new Set(['\\Inbox', '\\Sent', '\\Drafts', '\\Trash', '\\Junk', '\\Archive', '\\All', '\\Flagged']);
  const box = h('div', { class: 'folder-list' }, h('p', { class: 'lead' }, 'Looking for folders…'));
  el.append(h('h3', { 'data-in': true }, 'More folders'), box);
  const accounts = state.scope === 'all' ? state.accounts : [accountOf(state.scope)];
  Promise.all(accounts.map(async (a) => ({ a, folders: (await mail.folders(a.id)).filter((f) => !known.has(f.use) && f.path.toUpperCase() !== 'INBOX') }))).then((groups) => {
    const filled = groups.filter((g) => g.folders.length);
    box.replaceChildren(...(filled.length ? filled.flatMap(({ a, folders }) => [accounts.length > 1 ? h('small', {}, a.email) : '', ...folders.map((f) => h('button', { type: 'button', class: 'entry', 'data-in': true, onclick: () => go({ accountId: a.id, path: f.path, name: f.name }) }, icon('folder'), h('span', {}, f.path)))]) : [h('p', { class: 'lead' }, 'No other folders in this mailbox.')]));
    stagger(box.children);
  }, (err) => box.replaceChildren(h('p', { class: 'lead' }, `Folders could not load. ${err.message}`)));
}

function applySetting(key, value) {
  state.settings[key] = value;
  mail.setSetting(key, value).catch((err) => fail('Setting not saved', err));
  if (key === 'updates' && !value) {
    state.update = null;
    drawRest();
  }
  if (key === 'scene' || key === 'theme') drawScene();
  if (key === 'textSize') zoomEmail(value, false);
  if (key === 'emails') reopen();
  if (key === 'compact') {
    applyLook();
    drawList({ quiet: true });
  }
}

/** Settings that change the look of the whole window. */
function applyLook() {
  document.documentElement.classList.toggle('compact', state.settings.compact);
}

function showSettings(source) {
  closePopover();
  openSettings({ settings: state.settings, version: state.version, source, set: applySetting, oncheck: checkUpdate, onkeys: () => showKeys(source), savePicture: mail.savePicture, look: mail.look, onfail: (err) => fail('Picture not used', err) });
}

/* ---------- Accounts ---------- */

function showKeys(source, onchange = () => {}) {
  openKeys({ accounts: state.accounts, source, pill, onchange: () => { onchange(); reopen(); } });
}


function addAccount(source) {
  openSheet({ providers: state.providers, source, first: !state.accounts.length, onadded: (account) => {
    const first = !state.accounts.length;
    state.accounts.push(account);
    if (first) begin();
    else {
      go({ role: 'inbox' }, account.id);
      drawDockState();
    }
    pill.show({ icon: 'check', title: 'Account added', sub: account.email });
  } });
}

async function signInAgain(account) {
  pill.show({ icon: 'refresh-cw', title: 'Waiting for Google', sub: 'Sign in in your browser', spin: true, ms: 11 * 60 * 1000, replace: true, action: { label: 'Cancel', run: () => mail.cancelGoogle() } });
  try {
    await mail.signInAgain(account.id);
    pill.show({ icon: 'check', title: 'Signed in', sub: account.email, tone: 'good', replace: true });
  } catch (err) {
    if (/cancelled/.test(err.message)) pill.done();
    else pill.show({ icon: 'triangle-alert', title: 'Not signed in', sub: err.message, tone: 'bad', ms: 8000, replace: true });
  }
}

async function removeAccount(account) {
  closePopover();
  try {
    await mail.removeAccount(account.id);
  } catch (err) {
    fail('Account not removed', err);
    return;
  }
  state.accounts = state.accounts.filter((a) => a.id !== account.id);
  state.unread.delete(account.id);
  state.offline.delete(account.id);
  Object.assign(state, { scope: 'all', folder: { role: 'inbox' }, query: '' });
  if (state.accounts.length) {
    drawDockState();
    load();
  } else {
    run += 1;
    closeReader();
    shrink(listPanel);
    $('#dock').replaceChildren();
    addAccount();
  }
}

/* ---------- Start ---------- */

function drawScene() {
  return showBackdrop(state.settings, (dark) => mail.titleButtons(dark), mail.look);
}

function begin() {
  $('#stage').append(listPanel);
  glass(listPanel, { blur: 16, rim: 26, bend: 70 });
  animate(listPanel, [{ translate: '-60px 0', scale: 0.94 }, { translate: '0 0', scale: 1 }], 'gentle');
  buildDock();
  load();
}

function step(by) {
  const items = visible();
  if (!items.length) return;
  const index = items.findIndex((i) => keyOf(i) === state.selected);
  const next = items[index < 0 ? 0 : Math.max(0, Math.min(items.length - 1, index + by))];
  if (state.folder.role !== 'drafts') open(next);
}

function shortcuts(e) {
  const typingNow = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key === 'a' && !typingNow && !$('.sheet') && e.target.ownerDocument === document) {
    e.preventDefault();
    if (visible().length) pickWhere(() => true);
    return;
  }
  const by = { '+': 1, '=': 1, '-': -1, 0: 0 }[e.key];
  if ((e.ctrlKey || e.metaKey) && by !== undefined && reader && !$('.sheet')) {
    e.preventDefault();
    zoomBy(by);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || typingNow || !state.accounts.length || $('.sheet')) return;
  // Ticked messages take precedence over the open one.
  const ticked = [...state.picked.values()];
  const item = ticked.length ? ticked : reader?.item;
  const keys = {
    x: () => state.selected && pick(state.selected),
    j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1),
    c: () => write(), '/': () => searchBox.focus(),
    r: () => reader?.answer?.('reply'), a: () => reader?.answer?.('all'), f: () => reader?.answer?.('forward'),
    e: () => item && state.folder.role !== 'archive' && act(item, 'archive'),
    Delete: () => item && act(item, 'trash'),
    ...(MAC && { Backspace: () => item && act(item, 'trash') }), // the key labelled delete
    u: () => { if (ticked.length) flagMany(ticked, 'seen', false); else if (item) { setFlag(item, 'seen', false); closeReader(); } },
    Escape: () => {
      if (closePopover()) return;
      if (ticked.length) clearPicked();
      else if (reader) closeReader();
    },
  };
  if (!Object.hasOwn(keys, e.key)) return;
  e.preventDefault();
  keys[e.key]();
}
addEventListener('keydown', shortcuts);
// Dropping a file outside the composer must not navigate the window to it.
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => e.preventDefault());

let resizing = 0;
addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = setTimeout(drawScene, 160);
  closePopover();
});
setInterval(() => { if (state.settings.scene === 'auto') drawScene(); }, 5 * 60 * 1000);

let settling = 0;
const inInbox = (accountId) => state.folder.role === 'inbox' && (state.scope === 'all' || state.scope === accountId);
const happen = (name, data) => {
  if (name === 'mail') {
    const [first] = data;
    if (inInbox(first.accountId) && !state.query) refresh();
    else countUnread();
    pill.show({ icon: 'mail', title: data.length > 1 ? `${data.length} new messages` : nameOf(first.from), sub: data.length > 1 ? accountOf(first.accountId)?.email : titleOf(first), tone: 'good', ms: 6000, run: () => reveal(first) });
    pill.catch();
  } else if (name === 'changed') {
    clearTimeout(settling);
    settling = setTimeout(() => { if (inInbox(data) && !state.query) refresh(); else countUnread(); }, 700);
  } else if (name === 'news') {
    state.news = new Set(data.map(keyOf));
    drawNews();
  } else if (name === 'look') {
    drawScene();
    dispatchEvent(new Event('look'));
  } else if (name === 'update-ready') {
    state.update = data;
    drawRest();
  } else if (name === 'online') {
    if (state.offline.delete(data)) refresh();
  } else if (name === 'offline') {
    state.offline.set(data.id, data);
    if (!state.items.size) drawList({ quiet: true });
    if (data.again) pill.done();
    drawRest();
  } else if (name === 'sent') {
    outgoing.delete(data.id);
    pill.show({ icon: 'check', title: 'Sent', tone: 'good' });
    if (state.folder.role === 'sent') refresh();
  } else if (name === 'send-failed') {
    const draft = outgoing.get(data.id);
    outgoing.delete(data.id);
    fail('Message not sent', data);
    if (draft) write(draft, pill.el, `Not sent: ${data.message}`);
  } else if (name === 'open') reveal(data);
  else if (name === 'mailto') {
    const url = new URL(data);
    write({ to: decodeURIComponent(url.pathname), cc: url.searchParams.get('cc') ?? '', subject: url.searchParams.get('subject') ?? '', text: url.searchParams.get('body') ?? '' });
  } else if (name === 'compose') write();
  else if (name === 'settings') {
    if (!$('.sheet')) showSettings($('#dock button[aria-label="Settings"]'));
  }
};
mail.on(happen);

async function reveal(item) {
  if (!inInbox(item.accountId) || state.query) {
    Object.assign(state, { folder: { role: 'inbox' }, scope: 'all', query: '' });
    searchBox.value = '';
    drawDockState();
    await load();
  }
  if (!state.items.has(keyOf(item))) state.items.set(keyOf(item), item);
  drawList();
  open(state.items.get(keyOf(item)));
}

document.documentElement.style.setProperty('--spring-ms', `${springs.snappy.duration}ms`);
document.documentElement.classList.toggle('mac', MAC);
Object.assign(state, await mail.boot());
state.news = new Set(state.news.map(keyOf));
state.offline = new Map(state.down.map((d) => [d.id, d]));
applyLook();
await drawScene();
if (state.accounts.length) {
  begin();
  // Something chosen while the window was closed, such as a notification.
  if (state.waiting) happen(...state.waiting);
  const left = recovered();
  if (left) write(left);
} else {
  drawRest();
  addAccount();
}
