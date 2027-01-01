// Remembers which emails are new: they arrived since Stemail was set up and were not opened or pointed at yet.
// Main keeps the list on disk, so it also covers mail that came while Stemail was closed.
import { EventEmitter } from 'node:events';

const SETTLE = 700;

export class News extends EventEmitter {
  #boxes; // the live map of accounts
  #fresh = new Map(); // account id -> Set of UIDs in the inbox
  #unread = new Map(); // account id -> number, kept only while countUnread is on
  #timers = new Map();
  #countUnread = false;

  constructor(boxes) {
    super();
    this.#boxes = boxes;
  }

  get list() { return [...this.#fresh].flatMap(([accountId, uids]) => [...uids].map((uid) => ({ accountId, path: 'INBOX', uid }))); }
  of(id) { return [...(this.#fresh.get(id) ?? [])]; }
  get unread() { return [...this.#unread.values()].reduce((sum, n) => sum + n, 0); }

  set countUnread(on) {
    if (on === this.#countUnread) return;
    this.#countUnread = on;
    if (on) for (const id of this.#boxes.keys()) this.changed(id);
  }

  arrived(id, uids) {
    if (uids.length) {
      this.#fresh.set(id, new Set([...(this.#fresh.get(id) ?? []), ...uids]));
      this.emit('change');
    }
    this.changed(id);
  }

  /** The person opened this email or pointed at it. */
  noticed({ accountId, path, uid }) {
    if (path === 'INBOX' && this.#fresh.get(accountId)?.delete(uid)) this.emit('change');
  }

  /** Mail was read, moved or deleted, here or on another device. */
  changed(id) {
    clearTimeout(this.#timers.get(id));
    this.#timers.set(id, setTimeout(() => this.#check(id), SETTLE));
  }

  forget(id) {
    clearTimeout(this.#timers.get(id));
    this.#fresh.delete(id);
    this.#unread.delete(id);
    this.emit('change');
  }

  async #check(id) {
    if (!this.#countUnread && !this.#fresh.get(id)?.size) return;
    try {
      const asked = [...(this.#fresh.get(id) ?? [])];
      const { uids } = await this.#boxes.get(id).all({ unseen: true });
      if (!this.#boxes.has(id)) return;
      const still = new Set(uids);
      for (const uid of asked) if (!still.has(uid)) this.#fresh.get(id)?.delete(uid);
      this.#unread.set(id, uids.length);
      this.emit('change');
    } catch { /* offline; checked again once the account is back */ }
  }
}
