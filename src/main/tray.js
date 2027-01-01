// The icon next to the clock, or in the menu bar on a Mac, which turns into a red number for new or unread emails.
import { Menu, Tray, nativeImage } from 'electron';
import { fileURLToPath } from 'node:url';
import { COLUMNS, SIZES } from './tray-sprite.js';

export class TrayIcon {
  #tray;
  #sprite = nativeImage.createFromPath(fileURLToPath(new URL('./tray.png', import.meta.url)));
  #words = null;

  constructor({ onopen, menu }) {
    this.#tray = new Tray(this.#picture(0));
    this.#tray.setContextMenu(Menu.buildFromTemplate(menu));
    if (process.platform !== 'darwin') this.#tray.on('click', onopen); // there, a click opens the menu
  }

  /** kind is the word for the tooltip: 'new' or 'unread'. */
  show(count, kind) {
    const words = count ? `Drift Mail, ${count} ${kind} ${count === 1 ? 'email' : 'emails'}` : 'Drift Mail';
    if (words === this.#words) return;
    this.#words = words;
    this.#tray.setImage(this.#picture(count));
    this.#tray.setToolTip(words);
  }

  destroy() { this.#tray.destroy(); }

  /** The number fills the icon to stay readable at 16 pixels. Above 99 it stays at 99; the tooltip has the exact count. */
  #picture(count) {
    const image = nativeImage.createEmpty();
    let y = 0;
    for (const size of SIZES) {
      const part = this.#sprite.crop({ x: Math.min(count, COLUMNS - 1) * SIZES.at(-1), y, width: size, height: size });
      image.addRepresentation({ scaleFactor: size / SIZES[0], width: size, height: size, buffer: part.toPNG() });
      y += size;
    }
    return image;
  }
}
