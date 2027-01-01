// The computer's own look: accent color, dark mode and, on Windows, what is behind the desktop icons.
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { nativeTheme, systemPreferences } from 'electron';

const run = promisify(execFile);
const REG = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');

async function registry(key, name) {
  const { stdout } = await run(REG, ['query', `HKCU\\Control Panel\\${key}`, '/v', name], { windowsHide: true });
  return stdout.match(/REG_SZ[ \t]*(.*)/)?.[1].trim() ?? '';
}

/** { file, stamp } for a picture, { color } for a plain desktop, or null where the system doesn't tell. */
async function desktop() {
  if (process.platform !== 'win32') return null;
  try {
    if (await registry('Desktop', 'WallPaper')) {
      // Windows keeps the picture it is showing here, also for slideshows; with several screens there is one for each.
      const folder = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Themes');
      const found = await Promise.all(['TranscodedWallpaper', 'Transcoded_000'].map((n) => describe(join(folder, n)).catch(() => null)));
      return found.filter(Boolean).sort((a, b) => b.time - a.time)[0] ?? null;
    }
    const color = (await registry('Colors', 'Background')).split(/\s+/).map(Number);
    return color.length === 3 && color.every((c) => c >= 0 && c <= 255) ? { color: `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}` } : null;
  } catch {
    return null;
  }
}
async function describe(file) {
  const { mtimeMs, size } = await stat(file);
  return { file, time: mtimeMs, stamp: `${Math.round(mtimeMs)}-${size}` };
}

/** pretend stands in for the desktop in tests: a color or a file. */
export async function readLook(pretend) {
  let accent = '#3b82c4';
  try {
    accent = `#${systemPreferences.getAccentColor().slice(0, 6).toLowerCase()}`;
  } catch { /* keep the default blue */ }
  const back = !pretend ? await desktop() : pretend.startsWith('#') ? { color: pretend } : await describe(pretend).catch(() => null);
  return { accent, dark: nativeTheme.shouldUseDarkColors, desktop: back };
}
