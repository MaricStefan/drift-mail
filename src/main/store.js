// Accounts and settings on disk. Passwords are encrypted by the OS (DPAPI on Windows, a Keychain key on macOS).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';

const DEFAULTS = { scene: 'auto', theme: 'drift', mix: '#0a3d62,#3fb8c4', picture: 0, images: false, notifications: true, updates: true, appSize: 1, textSize: 1, emails: 'light', markRead: 'now', compact: false, tray: false, trayTold: false, trayCount: 'new', notifyDetails: true };

export class Store {
  #file;
  #data = { accounts: [], settings: {}, keys: { own: [], contacts: [] } };

  constructor(dir) {
    mkdirSync(dir, { recursive: true });
    this.#file = join(dir, 'drift.json');
    let raw = null;
    try {
      raw = readFileSync(this.#file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (raw === null) return;
    try {
      this.#data = { ...this.#data, ...JSON.parse(raw) };
    } catch {
      // Keep the damaged file for recovery instead of overwriting it.
      renameSync(this.#file, `${this.#file}.damaged-${Date.now()}`);
    }
  }

  #save() {
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#data, null, 2));
    renameSync(`${this.#file}.tmp`, this.#file);
  }

  get accounts() {
    return this.#data.accounts.map(({ secret, ...account }) => account);
  }

  password(id) {
    const { secret } = this.#data.accounts.find((a) => a.id === id);
    return safeStorage.decryptString(Buffer.from(secret, 'base64'));
  }

  addAccount(account, password) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer could not encrypt the password, so the account was not saved.');
    this.#data.accounts.push({ ...account, secret: safeStorage.encryptString(password).toString('base64') });
    this.#save();
  }

  /** Where new mail starts for an account: { validity, uid, fresh }. */
  place(id) { return this.#data.places?.[id] ?? null; }

  setPlace(id, place) {
    if (JSON.stringify(this.place(id)) === JSON.stringify(place)) return;
    this.#data.places = { ...this.#data.places, [id]: place };
    this.#save();
  }

  updateAccount(account, password) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer could not encrypt the sign-in, so it was not saved.');
    this.#data.accounts = this.#data.accounts.map((a) => (a.id === account.id ? { ...account, secret: safeStorage.encryptString(password).toString('base64') } : a));
    this.#save();
  }

  removeAccount(id) {
    this.#data.accounts = this.#data.accounts.filter((a) => a.id !== id);
    delete this.#data.places?.[id];
    this.#save();
  }

  get keys() {
    const { own, contacts } = this.#data.keys;
    return { own: own.map((k) => safeStorage.decryptString(Buffer.from(k, 'base64'))), contacts };
  }

  saveKeys({ own, contacts }) {
    if (own.length && !safeStorage.isEncryptionAvailable()) throw new Error('This computer could not encrypt the private key, so it was not saved.');
    this.#data.keys = { own: own.map((k) => safeStorage.encryptString(k).toString('base64')), contacts };
    this.#save();
  }

  get settings() { return { ...DEFAULTS, ...this.#data.settings }; }

  set(key, value) {
    if (!Object.hasOwn(DEFAULTS, key)) throw new Error('Unknown setting.');
    this.#data.settings[key] = value;
    this.#save();
  }
}
