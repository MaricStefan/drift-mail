import './lean.js';
import { app, BrowserWindow, Notification, Menu, dialog, ipcMain, nativeTheme, net, protocol, session, shell, systemPreferences } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { discover } from './discover.js';
import { GoogleToken, googleClient, sameMailbox, signIn } from './google.js';
import { readLook } from './look.js';
import { MailAccount, friendly } from './mail.js';
import { buildMessage, parseRecipients } from './outgoing.js';
import { Keyring } from './pgp.js';
import { decodeText, viewable } from './preview.js';
import { News } from './news.js';
import { PROVIDERS, buildAccount } from './providers.js';
import { Store } from './store.js';
import { macMenu } from './mac.js';
import { TrayIcon } from './tray.js';
import { Updates } from './updates.js';

const folder = (path) => fileURLToPath(new URL(path, import.meta.url));
const RENDERER = folder('../renderer/');
// drift://viewer is a separate origin that shows attachments. It gets files by message and can load nothing but its own code.
const VIEWER_PAGE = 'drift://viewer/index.html';
const ROOTS = { app: RENDERER, viewer: folder('../viewer/'), pdfjs: folder('../../node_modules/pdfjs-dist/') };
const VIEWER_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors drift://app";
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', svg: 'image/svg+xml' };
const UNDO_MS = 6000;
const RELEASE_MS = 30_000;
const MAC = process.platform === 'darwin';
const MAX_ATTACHMENTS = 25 * 1024 * 1024;

// The demo and the UI test run against a throwaway profile and a local server.
const demo = !app.isPackaged && process.env.DRIFT_DEMO ? JSON.parse(process.env.DRIFT_DEMO) : null;
if (demo) app.setPath('userData', demo.profile);

protocol.registerSchemesAsPrivileged([{ scheme: 'drift', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setAppUserModelId('app.drift.mail');

const MAX_PICTURE = 30 * 1024 * 1024;
const pictureFile = () => join(app.getPath('userData'), 'background.jpg');

const google = demo?.google ?? googleClient(folder('./google.json'));

let win = null;
let store = null;
let keyring = null;
let updates = null;
let tray = null;
let quitting = false;
let waiting = null; // an event for a window that is still opening
let release = 0;
let signing = null; // stops the Google sign-in that is waiting for the browser
const down = new Map(); // account id -> why it is offline
const accounts = new Map();
const news = new News(accounts);
const places = new Map(); // account id -> how far its inbox was followed, known once it is online
const files = new Map(); // attachment id -> { filename, path | content, size }
const outbox = new Map(); // send id -> { timer, run }

const emit = (name, data) => { if (win && !win.isDestroyed()) win.webContents.send('event', name, data); };
const publicAccount = ({ id, email, name, provider }) => ({ id, email, name, provider });

function get(id) {
  const found = accounts.get(id);
  if (!found) throw new Error('That account is no longer set up.');
  return found;
}

/** secret is a password, or for Google the saved permission or a whole new sign-in. */
function start(account, secret) {
  const box = new MailAccount(account, account.auth === 'google' ? new GoogleToken(google, typeof secret === 'string' ? { refresh: secret } : secret) : secret, keyring);
  accounts.set(account.id, box);
  box.on('mail', (items) => {
    emit('mail', items);
    const unseen = items.filter((i) => !i.seen);
    news.arrived(account.id, unseen.map((i) => i.uid));
    if (!unseen.length || !store.settings.notifications || win?.isFocused()) return;
    const [first] = unseen;
    const details = store.settings.notifyDetails;
    const note = new Notification({
      title: unseen.length > 1 ? `${unseen.length} new messages` : details ? first.from.name || first.from.address : 'New message',
      body: unseen.length > 1 || !details ? account.email : first.encrypted ? 'Encrypted message' : first.subject || 'No subject',
    });
    note.on('click', () => {
      showWindow('open', first);
    });
    note.show();
  });
  box.on('missed', (uids) => news.arrived(account.id, uids));
  box.on('place', (place) => {
    if (accounts.get(account.id) !== box) return;
    places.set(account.id, place);
    keepNews();
  });
  box.on('changed', () => {
    emit('changed', account.id);
    news.changed(account.id);
  });
  box.on('online', () => {
    down.delete(account.id);
    emit('online', account.id);
    news.changed(account.id);
  });
  box.on('offline', (message, refused) => {
    const again = Boolean(refused && google && account.provider === 'gmail');
    down.set(account.id, { id: account.id, message, again });
    emit('offline', down.get(account.id));
    if (!again || win?.isFocused()) return;
    // Without this, someone who keeps Drift in the tray would just stop getting mail.
    const note = new Notification({ title: 'Sign in to Google again', body: `Drift can’t get new mail for ${account.email}.` });
    note.on('click', () => showWindow());
    note.show();
  });
  box.watch(store.place(account.id));
}

async function register(paths) {
  const added = [];
  for (const path of paths) {
    const info = await stat(path);
    if (!info.isFile()) continue;
    if (info.size > MAX_ATTACHMENTS) throw new Error(`${basename(path)} is larger than 25 MB, which most mail servers refuse.`);
    const id = randomUUID();
    files.set(id, { filename: basename(path), path, size: info.size });
    added.push({ id, name: basename(path), size: info.size });
  }
  return added;
}

async function compose(draft, options = {}) {
  const box = get(draft.accountId);
  const picked = (draft.files ?? []).map((id) => files.get(id)).filter(Boolean);
  if (picked.reduce((sum, f) => sum + f.size, 0) > MAX_ATTACHMENTS) throw new Error('The attachments add up to more than 25 MB, which most mail servers refuse.');
  const attachments = [];
  for (const f of picked) {
    attachments.push({ filename: f.filename, content: f.content ?? (await readFile(f.path)), contentType: f.contentType });
  }
  const original = draft.original ? await get(draft.original.accountId).read(draft.original) : null;
  const secret = original?.pgp?.encrypted && draft.includeQuote !== false;
  if (!draft.encrypt && (secret || picked.some((f) => f.secret))) {
    throw new Error('This would send decrypted text or files without encryption. Turn on encryption, or remove the quoted message and those attachments.');
  }
  const pgp = draft.encrypt || (draft.sign && !options.lenient) ? { keyring, encrypt: Boolean(draft.encrypt), sign: Boolean(draft.sign) } : null;
  // A reopened draft keeps the thread it was written in.
  const previous = !original && draft.draftRef ? await get(draft.draftRef.accountId).read(draft.draftRef) : null;
  return { box, message: await buildMessage(box.account, draft, { pgp, original, mode: draft.mode, includeQuote: draft.includeQuote !== false, previous, attachments, ...options }) };
}

const addresses = () => [...accounts.values()].map((b) => b.account.email);
const forgetOpened = () => { for (const box of accounts.values()) box.forget(); };
const keyName = (id) => {
  const { own, contacts } = keyring.list();
  return ([...own, ...contacts].find((k) => k.id === id)?.addresses[0] ?? 'key').replace(/[^\w@.-]/g, '_');
};
const imported = (result) => {
  forgetOpened();
  return result;
};
async function saveText(name, text) {
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('documents'), name) });
  if (canceled) return null;
  await writeFile(filePath, text);
  return basename(filePath);
}

async function askGoogle(hint) {
  if (!google) throw new Error('This copy of Drift was built without Google sign-in.');
  signing?.abort();
  const mine = new AbortController();
  signing = mine;
  try {
    return await signIn(google, { hint, signal: mine.signal, open: (url) => shell.openExternal(url) });
  } finally {
    if (signing === mine) signing = null;
    if (!mine.signal.aborted) showWindow();
  }
}

/** Signs in to the mail servers before anything is saved. */
async function check(account, secret) {
  const probe = new MailAccount(account, secret);
  try {
    await probe.verify();
  } catch (err) {
    throw friendly(err, account);
  } finally {
    probe.close();
  }
}
const isAdded = (email) => [...accounts.values()].some((b) => b.account.email.toLowerCase() === email.toLowerCase());

const api = {
  boot: () => ({
    waiting: takeWaiting(),
    news: news.list,
    down: [...down.values()],
    accounts: [...accounts.values()].map((b) => publicAccount(b.account)),
    settings: store.settings,
    version: app.getVersion(),
    update: store.settings.updates ? updates?.ready ?? null : null,
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { name: p.name, domains: p.domains, note: p.note, help: p.help ?? null, google: id === 'gmail' && Boolean(google) }])),
  }),

  discover: (email) => discover(email),

  async addAccount(input) {
    const account = { id: randomUUID(), ...buildAccount(input) };
    // Google shows app passwords in groups of four; the spaces are not part of them.
    const password = account.provider === 'custom' ? String(input.password ?? '') : String(input.password ?? '').replace(/\s+/g, '');
    if (!password) throw new Error('Enter the password.');
    if (isAdded(account.email)) throw new Error('This account is already added.');
    await check(account, password);
    store.addAccount(account, password);
    start(account, password);
    return publicAccount(account);
  },

  async addGoogle(name) {
    const found = await askGoogle();
    if (isAdded(found.email)) throw new Error(`${found.email} is already added.`);
    const account = { id: randomUUID(), ...buildAccount({ provider: 'gmail', name, email: found.email }), ...google.servers, auth: 'google' };
    await check(account, new GoogleToken(google, found));
    store.addAccount(account, found.refresh);
    start(account, found);
    return publicAccount(account);
  },
  cancelGoogle: () => signing?.abort(),

  /** Renews a Google permission, or moves a Gmail account from an app password to Google sign-in. */
  async signInAgain(id) {
    const { email } = get(id).account;
    const found = await askGoogle(email);
    if (!sameMailbox(found.email, email)) throw new Error(`You signed in as ${found.email}. Choose ${email} instead.`);
    const account = { ...get(id).account, user: found.email, auth: 'google' };
    await check(account, new GoogleToken(google, found));
    get(id).close();
    store.updateAccount(account, found.refresh);
    start(account, found);
  },

  removeAccount(id) {
    get(id).close();
    down.delete(id);
    accounts.delete(id);
    places.delete(id);
    news.forget(id);
    store.removeAccount(id);
  },

  folders: (id) => get(id).folders(true),
  unread: (id) => get(id).unread(),
  list: (id, options) => get(id).list(options),
  all: (id, options) => get(id).all(options),
  noticed: (ref) => news.noticed(ref),
  read: (ref) => get(ref.accountId).read(ref),
  setFlag: (ref, flag, on) => get(ref.accountId).setFlag(ref, flag, on),
  move: (ref, target) => get(ref.accountId).move(ref, target),
  destroy: (ref) => get(ref.accountId).destroy(ref),

  /** Queues a message. It leaves after the undo window, or when the app closes. */
  async send(draft) {
    const { box, message } = await compose(draft);
    const id = randomUUID();
    const run = async () => {
      clearTimeout(outbox.get(id)?.timer);
      outbox.get(id).timer = null;
      try {
        await box.deliver(message);
        emit('sent', { id });
        if (draft.original && draft.mode !== 'forward') await get(draft.original.accountId).setFlag(draft.original, 'answered', true).catch(() => {});
        if (draft.draftRef) await get(draft.draftRef.accountId).destroy(draft.draftRef).catch(() => {});
      } catch (err) {
        // The unsent message is still in the hidden window, so bring that back.
        if (win && !win.isVisible()) showWindow();
        emit('send-failed', { id, message: friendly(err, box.account).message });
        throw err;
      } finally {
        outbox.delete(id);
      }
    };
    const entry = { timer: null, run: () => (entry.promise ??= run()) };
    entry.timer = setTimeout(() => entry.run().catch(() => {}), UNDO_MS);
    outbox.set(id, entry);
    return { id, undoMs: UNDO_MS };
  },

  cancelSend(id) {
    const entry = outbox.get(id);
    if (!entry?.timer) return false;
    clearTimeout(entry.timer);
    outbox.delete(id);
    return true;
  },

  async saveDraft(draft) {
    const { box, message } = await compose(draft, { lenient: true });
    const ref = await box.append('drafts', message.copy, ['\\Draft', '\\Seen']);
    if (draft.draftRef) await get(draft.draftRef.accountId).destroy(draft.draftRef).catch(() => {});
    return ref;
  },

  async pickFiles() {
    const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    return register(filePaths);
  },

  addFiles: (paths) => register(paths.map(String)),

  /** Makes the attachments of an existing message available to a new one. */
  async forwardFiles(ref) {
    const box = get(ref.accountId);
    const { attachments, pgp } = await box.read(ref);
    return Promise.all(attachments.map(async (a) => {
      const id = randomUUID();
      const file = await box.attachment(ref, a.index);
      files.set(id, { ...file, size: a.size, secret: Boolean(pgp?.encrypted) });
      return { id, name: a.name, size: a.size };
    }));
  },

  async saveAttachment(ref, index) {
    const file = await get(ref.accountId).attachment(ref, index);
    const safe = basename(file.filename.replaceAll('\\', '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_') || 'attachment';
    const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), safe) });
    if (canceled) return null;
    await writeFile(filePath, file.content);
    return basename(filePath);
  },

  /** Hands an attachment to the preview. It stays in memory and is not written to disk. */
  async openAttachment(ref, index) {
    const file = await get(ref.accountId).attachment(ref, index);
    const found = viewable(file);
    if (!found) throw new Error('Drift cannot show this kind of file.');
    return { ...found, name: file.filename, ...(found.kind === 'text' ? decodeText(file.content) : { bytes: new Uint8Array(file.content) }) };
  },

  keys: () => keyring.list(),

  async createKey(accountId) {
    const { name, email } = get(accountId).account;
    const made = await keyring.create({ name, email });
    forgetOpened();
    return made;
  },

  /** Returns null if cancelled, { locked: true } if a passphrase is needed, or the saved key. */
  async importKey() {
    const { filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'OpenPGP keys', extensions: ['asc', 'gpg', 'pgp', 'key', 'txt'] }, { name: 'All files', extensions: ['*'] }] });
    if (!filePaths.length) return null;
    if ((await stat(filePaths[0])).size > 1024 * 1024) throw new Error('That file is too large to be a key.');
    return imported(await keyring.import(await readFile(filePaths[0]), addresses()));
  },
  unlockKey: async (passphrase) => imported(await keyring.unlock(String(passphrase))),

  async importAttachedKey(ref, index) {
    const { content } = await get(ref.accountId).attachment(ref, index);
    if (/BEGIN PGP PRIVATE KEY/.test(content.toString('latin1'))) throw new Error('This attachment is a private key. Save it and import it in Settings if it is yours.');
    return imported(await keyring.import(content, addresses()));
  },

  removeKey(id) {
    keyring.remove(id);
    forgetOpened();
  },

  exportKey: (id) => saveText(`${keyName(id)}-public.asc`, keyring.publicKey(id)),
  backupKey: async (id, passphrase) => saveText(`${keyName(id)}-PRIVATE.asc`, await keyring.backup(id, passphrase)),

  /** Tells the composer whether encryption would work right now. */
  async keyStatus(accountId, fields) {
    const own = Boolean(keyring.publicKeyFor(get(accountId).account.email));
    let people = [];
    try {
      people = fields.flatMap((f) => parseRecipients(f, 'the recipients')).map((a) => a.address);
    } catch { /* still typing */ }
    return { own, missing: await keyring.missing(people) };
  },

  async savePicture(bytes) {
    const data = Buffer.from(bytes);
    if (data.length > MAX_PICTURE || data.readUIntBE(0, 3) !== 0xffd8ff) throw new Error('That picture could not be used.');
    await writeFile(`${pictureFile()}.tmp`, data);
    await rename(`${pictureFile()}.tmp`, pictureFile());
  },
  look: async () => {
    look = await readLook(demo?.desktop);
    return look;
  },
  // macOS draws its own buttons, which show up on any background.
  titleButtons: (dark) => MAC || win?.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#10213c' : '#ffffff', height: 40 }),
  setSetting(key, value) {
    store.set(key, value);
    if (key === 'updates') updates.enable(value);
    if (key === 'tray') drawTray();
    if (key === 'trayCount') drawBadge();
    if (key === 'appSize') win?.webContents.setZoomFactor(appSize());
  },

  checkUpdate: () => updates.check(),

  /** The installer closes the app at once, so waiting mail has to leave first. */
  async installUpdate() {
    if (!updates.ready) throw new Error('No update is ready.');
    if (updates.manual) {
      await shell.openExternal(updates.page);
      return;
    }
    const results = await Promise.allSettled([...outbox.values()].map((o) => o.run()));
    if (results.some((r) => r.status === 'rejected')) throw new Error('A message could not be sent, so Drift did not restart.');
    updates.install();
  },
  badge: (count) => {
    win?.setTitle(count ? `Drift Mail (${count})` : 'Drift Mail');
  },
};

ipcMain.handle('mail', async (event, method, args) => {
  try {
    // Only the app's own top frame may call in; message bodies live in subframes.
    if (event.senderFrame !== win?.webContents.mainFrame || !event.senderFrame.url.startsWith('drift://app/')) throw new Error('Blocked.');
    if (!Object.hasOwn(api, method)) throw new Error('Unknown request.');
    return { value: await api[method](...args) };
  } catch (err) {
    const known = err.code || err.authenticationFailed || err.responseText;
    const account = accounts.get(args?.[0]?.accountId ?? args?.[0])?.account;
    return { error: (known ? friendly(err, account ?? { provider: 'custom' }) : err).message };
  }
});

function openOutside(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  else if (/^mailto:/i.test(url)) emit('mailto', url);
}

const appSize = () => Math.min(1.5, Math.max(1, Number(store.settings.appSize) || 1));

function takeWaiting() {
  const event = waiting;
  waiting = null;
  return event;
}

/** Brings the window up, opening it again if it was released, and passes an event on to it. */
function showWindow(name, data) {
  clearTimeout(release);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (name) emit(name, data);
  } else {
    waiting = name ? [name, data] : null;
    createWindow();
  }
}

let look = null; // what the window was last told about the computer's look
let looking = 0;
/** Tells the window when the accent color, dark mode or desktop changed, if it uses any of them. */
function lookAgain() {
  const { scene, theme } = store.settings;
  if (!win || !(theme === 'system' || ['system', 'desktop'].includes(scene))) return;
  clearTimeout(looking);
  looking = setTimeout(async () => {
    const before = JSON.stringify(look);
    look = await readLook(demo?.desktop);
    if (JSON.stringify(look) !== before) emit('look');
  }, 400);
}

function drawTray() {
  if (!store.settings.tray) {
    tray?.destroy();
    tray = null;
    drawBadge();
    return;
  }
  tray ??= new TrayIcon({ onopen: () => showWindow(), menu: [
    { label: 'Open Drift Mail', click: () => showWindow() },
    { label: 'New message', click: () => showWindow('compose') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ] });
  drawBadge();
}

function drawBadge() {
  const { trayCount } = store.settings;
  news.countUnread = (MAC || Boolean(tray)) && trayCount === 'unread';
  const count = { new: news.list.length, unread: news.unread }[trayCount] ?? 0;
  tray?.show(count, trayCount);
  if (MAC) app.dock.setBadge(count ? String(count) : '');
}
/** An account that is not online yet keeps what was saved for it last time. */
function keepNews() {
  for (const [id, place] of places) store.setPlace(id, { ...place, fresh: news.of(id) });
}
news.on('change', () => {
  keepNews();
  emit('news', news.list);
  drawBadge();
});

/** Once hidden for a while, the window is closed for real, which frees most of the memory. */
async function releaseWindow() {
  const hidden = win;
  if (!hidden || hidden.isVisible()) return;
  // Not while a message is being written or sent, or an account is being added.
  const busy = outbox.size || (await hidden.webContents.executeJavaScript("Boolean(document.querySelector('.composer, .sheet'))").catch(() => false));
  if (hidden.isDestroyed() || hidden.isVisible()) return;
  if (busy) release = setTimeout(releaseWindow, RELEASE_MS);
  else hidden.destroy();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 600,
    show: false,
    title: 'Drift Mail',
    backgroundColor: '#0b1a30',
    icon: join(RENDERER, 'icon.ico'),
    titleBarStyle: 'hidden',
    ...(MAC ? { trafficLightPosition: { x: 20, y: 15 } } : { titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 40 } }),
    webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, zoomFactor: appSize() },
  });
  if (!demo?.hidden) win.once('ready-to-show', () => win.show());
  win.on('focus', lookAgain); // slideshows change the desktop without telling
  if (process.platform === 'win32') win.hookWindowMessage(0x001a, lookAgain); // WM_SETTINGCHANGE, sent for a new desktop background
  win.on('page-title-updated', (e) => e.preventDefault());
  const mine = win;
  win.on('close', (e) => {
    // On a Mac, closing the window never quits: the app stays in the Dock.
    if (quitting || (!tray && !MAC)) return;
    e.preventDefault();
    if (mine.isFullScreen()) {
      // Hiding a full-screen window would leave its empty black space behind.
      mine.once('leave-full-screen', () => mine.close());
      mine.setFullScreen(false);
      return;
    }
    mine.hide();
    clearTimeout(release);
    release = setTimeout(releaseWindow, RELEASE_MS);
    if (MAC || store.settings.trayTold) return;
    store.set('trayTold', true);
    const note = new Notification({ title: 'Drift is still running', body: 'Find it next to the clock. Right-click it there to quit.' });
    note.on('click', () => showWindow());
    note.show();
  });
  win.on('session-end', () => { quitting = true; });
  win.on('closed', () => { if (win === mine) win = null; });
  const { webContents } = win;
  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  webContents.on('will-frame-navigate', (e) => {
    if (!e.url.startsWith('drift://app/index.html') && !(e.url === VIEWER_PAGE && !e.isMainFrame)) e.preventDefault();
  });
  win.loadURL('drift://app/index.html');
}

if (!demo && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (store) showWindow();
  });

  // A click on the Dock icon.
  app.on('activate', (_e, visible) => {
    if (!visible && store && updates) showWindow();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(MAC ? macMenu(showWindow) : null);
    protocol.handle('drift', async (request) => {
      const { host, pathname } = new URL(request.url);
      if (host === 'app' && pathname === '/desktop.jpg') {
        if (!look?.desktop?.file) return new Response('Not found', { status: 404 });
        return readFile(look.desktop.file).then((bytes) => new Response(bytes, { headers: { 'content-type': 'image/jpeg' } }), () => new Response('Not found', { status: 404 }));
      }
      if (host === 'app' && pathname === '/background.jpg') return net.fetch(pathToFileURL(pictureFile()).href).catch(() => new Response('Not found', { status: 404 }));
      const library = host === 'viewer' && pathname.startsWith('/pdfjs/');
      const root = library ? ROOTS.pdfjs : Object.hasOwn(ROOTS, host) && host !== 'pdfjs' ? ROOTS[host] : null;
      const file = root && normalize(join(root, decodeURIComponent(library ? pathname.slice(6) : pathname)));
      if (!root || !file.startsWith(normalize(root).replace(/[\\/]?$/, sep))) return new Response('Not found', { status: 404 });
      const found = await net.fetch(pathToFileURL(file).href).catch(() => null);
      if (!found) return new Response('Not found', { status: 404 });
      if (host === 'app') return found;
      const type = TYPES[file.split('.').pop()] ?? 'application/octet-stream';
      return new Response(found.body, { status: found.status, headers: { 'content-type': type, 'content-security-policy': VIEWER_POLICY, 'x-content-type-options': 'nosniff' } });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));

    store = new Store(app.getPath('userData'));
    keyring = new Keyring((keys) => store.saveKeys(keys));
    let keyTrouble = false;
    try {
      await keyring.load(store.keys);
    } catch {
      // Never run with an empty keyring here: saving it would erase the keys on disk.
      keyring = new Keyring(() => { throw new Error('The saved keys could not be read, so key changes are off to protect them.'); });
      keyTrouble = true;
    }
    nativeTheme.on('updated', lookAgain);
    systemPreferences.on('accent-color-changed', lookAgain);
    updates = new Updates({ enabled: store.settings.updates, onready: (version) => emit('update-ready', version) });
    drawTray();
    createWindow();
    if (keyTrouble) dialog.showErrorBox('Drift Mail', 'Your saved OpenPGP keys could not be read under this user account. They were left untouched.');
    for (const account of store.accounts) {
      try {
        start(account, store.password(account.id));
      } catch {
        // The saved password cannot be read under this user account any more.
        dialog.showErrorBox('Drift Mail', `The saved password for ${account.email} could not be read. Remove the account's entry and add it again.`);
      }
    }
    for (const { password, ...account } of demo?.accounts ?? []) start(account, password);
  });

  let flushed = false;
  app.on('before-quit', (e) => {
    quitting = true;
    if (flushed || !outbox.size) return;
    // Messages still in their undo window go out before the app closes.
    e.preventDefault();
    Promise.allSettled([...outbox.values()].map((o) => o.run())).then((results) => {
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length) dialog.showErrorBox('Message not sent', friendly(failed[0].reason, { provider: 'custom' }).message);
      flushed = true;
      app.quit();
    });
  });
  app.on('window-all-closed', () => { if ((!tray && !MAC) || quitting) app.quit(); });
}
