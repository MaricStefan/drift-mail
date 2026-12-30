import { h, icon, iconButton } from './dom.js';
import { modal } from './modal.js';
import { SCENES } from './scene.js';

/** The settings window. set(key, value) saves and applies one setting. */
export function openSettings({ settings, version, source, set, onkeys, oncheck }) {
  const { el, close, swap, show } = modal({ label: 'Settings', source });
  el.classList.add('settings');

  const section = (title, ...rows) => h('section', { 'data-in': true }, h('h3', {}, title), ...rows);
  const toggle = (key, label, hint) => h('label', { class: 'toggle' }, h('span', {}, label, h('small', {}, hint)), h('input', { type: 'checkbox', role: 'switch', checked: settings[key], onchange: (e) => set(key, e.target.checked) }));
  const choice = (key, label, hint, options) => {
    const group = h('span', { class: 'choice', role: 'group', 'aria-label': label }, options.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(settings[key] === value), onclick: (e) => {
      set(key, value);
      for (const b of group.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    } }, text)));
    return h('div', { class: 'toggle' }, h('span', {}, label, h('small', {}, hint)), group);
  };

  const scenes = [['auto', 'Auto'], ...Object.entries(SCENES).map(([id, s]) => [id, s.label])];
  const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Wallpaper' }, scenes.map(([id, label]) => {
    const sky = SCENES[id]?.sky;
    return h('button', { type: 'button', 'aria-pressed': String(settings.scene === id), onclick: (e) => {
      set('scene', id);
      for (const b of swatches.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    } }, h('i', { style: `background:${sky ? `linear-gradient(${sky.join(',')})` : `linear-gradient(100deg,${SCENES.dawn.sky[2]},${SCENES.day.sky[1]},${SCENES.dusk.sky[2]},${SCENES.night.sky[1]})`}` }), label);
  }));

  swap(h('div', { class: 'scroll' },
    h('header', {}, h('h2', {}, 'Settings'), iconButton('x', 'Close (Esc)', close)),
    section('Text size',
      choice('appSize', 'Whole app', 'Lists, buttons and menus', [[1, 'Normal'], [1.15, 'Large'], [1.3, 'Larger'], [1.5, 'Largest']]),
      choice('textSize', 'Emails', 'Also Ctrl and + or - while reading', [[1, '100%'], [1.25, '125%'], [1.5, '150%'], [2, '200%']])),
    section('Reading',
      choice('emails', 'Email background', 'Dark turns white emails dark', [['light', 'Light'], ['dark', 'Dark']]),
      choice('markRead', 'Mark as read', 'When you open an email', [['now', 'Right away'], ['delay', 'After 5 s'], ['never', 'Never']]),
      toggle('compact', 'Compact list', 'Fits more emails by hiding the preview line'),
      toggle('images', 'Always load remote images', 'Senders can see when you open their mail')),
    section('App',
      toggle('tray', 'Keep running in the tray', 'Closing the window leaves Drift next to the clock, still checking for mail'),
      toggle('notifications', 'Notifications', 'When mail arrives and Drift is in the background'),
      toggle('notifyDetails', 'Show sender and subject', 'Turn off to keep notifications private'),
      toggle('updates', 'Update automatically', 'Gets new versions from GitHub in the background')),
    section('Wallpaper', swatches),
    h('button', { type: 'button', class: 'quiet wide', 'data-in': true, onclick: () => { close(); onkeys(); } }, icon('key-round'), 'Encryption keys'),
    h('p', { class: 'version', 'data-in': true }, `Drift ${version}`, h('button', { type: 'button', class: 'quiet', onclick: (e) => oncheck(e.currentTarget) }, 'Check for updates'))));
  show();
}
