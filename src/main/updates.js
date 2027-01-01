// Background updates from GitHub Releases. Only the installed app updates itself.
// macOS only installs updates signed with a paid Apple certificate, so there Stemail points to the download instead.
import { app } from 'electron';
import updater from 'electron-updater';

const FIRST_CHECK = 10_000;
const EVERY = 4 * 60 * 60 * 1000;
// What the library reports for a repository without any release, whatever code it attaches.
const noneYet = (err) => /^No published versions on GitHub/.test(err.message);
// A release that has only the Windows files.
const noMacFile = (err) => err.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND';

export class Updates {
  ready = null; // version waiting to be installed, or on a Mac to be downloaded
  manual = process.platform === 'darwin';
  page = 'https://github.com/MaricStefan/drift-mail/releases/latest';
  #on = false;
  #timers = [];
  #engine = null;

  constructor({ enabled, onready }) {
    if (!app.isPackaged) return;
    const engine = updater.autoUpdater;
    this.#engine = engine;
    engine.logger = null;
    engine.autoDownload = !this.manual;
    engine.allowDowngrade = false;
    engine.allowPrerelease = false;
    // The library would send a unique ID with every check. Send the same blank one for everybody.
    engine.requestHeaders = { 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' };
    engine.on('error', () => {}); // Background checks fail quietly; check() reports its own errors.
    engine.on(this.manual ? 'update-available' : 'update-downloaded', ({ version }) => {
      this.ready = version;
      if (this.#on) onready(version);
    });
    this.enable(enabled);
  }

  enable(on) {
    if (!this.#engine) return;
    this.#on = Boolean(on);
    this.#engine.autoInstallOnAppQuit = this.#on && !this.manual;
    this.#timers.forEach(clearTimeout);
    this.#timers = [];
    if (!this.#on) return;
    const quietly = () => this.#engine.checkForUpdates().then((r) => r?.downloadPromise).catch(() => {});
    this.#timers = [setTimeout(quietly, FIRST_CHECK), setInterval(quietly, EVERY)];
  }

  /** A check the person asked for. Returns { state, version }. */
  async check() {
    if (!this.#engine) return { state: 'unavailable' };
    if (this.ready) return { state: 'ready', version: this.ready };
    try {
      const result = await this.#engine.checkForUpdates();
      if (!result?.isUpdateAvailable) return { state: 'current' };
      await result.downloadPromise;
      return { state: 'ready', version: result.updateInfo.version };
    } catch (err) {
      if (noneYet(err) || (this.manual && noMacFile(err))) return { state: 'current' };
      throw new Error('Could not get the update. Check your connection and try again later.');
    }
  }

  /** Closes the app, installs and opens it again. */
  install() {
    if (!this.ready) throw new Error('No update is ready.');
    this.#engine.quitAndInstall(true, true);
  }
}
