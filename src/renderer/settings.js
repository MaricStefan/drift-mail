import { CTRL, MAC, h, icon, iconButton } from './dom.js';
import { modal } from './modal.js';
import { SCENES } from './scene.js';
import { COLORS, GRADIENTS, MAX_COLORS, colorsOf, desktopUrl, fillOf, pictureUrl, preparePicture } from './backdrop.js';
import { systemColors } from './theme.js';

/** The settings window. set(key, value) saves and applies one setting. */
export function openSettings({ settings, version, source, set, savePicture, look, onkeys, oncheck, onfail }) {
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

  const tiles = [];
  const mark = () => { for (const [b, value] of tiles) b.setAttribute('aria-pressed', String(settings.scene === value())); };
  let saving = 0;
  const use = (value) => {
    clearTimeout(saving);
    set('scene', value);
    mark();
  };
  const tile = (value, label, look, onclick = () => use(value())) => {
    const b = h('button', { type: 'button', title: label, 'aria-label': label, onclick }, look);
    tiles.push([b, value]);
    return b;
  };
  const fill = (background) => h('i', { style: `background:${background}` });
  const group = (label, ...content) => h('div', { class: 'swatches', role: 'group', 'aria-label': label }, ...content);

  const { dawn, day, dusk, night } = SCENES;
  const scenes = [['auto', 'Auto', `linear-gradient(100deg,${dawn.sky[2]},${day.sky[1]},${dusk.sky[2]},${night.sky[1]})`], ...Object.entries(SCENES).map(([id, s]) => [id, s.label, `linear-gradient(${s.sky.join(',')})`])]
    .map(([id, label, look]) => {
      const b = tile(() => id, label, fill(look));
      b.append(label);
      return b;
    });
  // The computer's own look, filled in once it is known. macOS does not tell what the desktop shows.
  const system = tile(() => 'system', MAC ? 'Mac colors' : 'Windows colors', fill('var(--fill)'));
  const desktop = tile(() => 'desktop', 'Desktop background', fill('var(--fill)'));
  system.append(MAC ? 'Mac colors' : 'Windows colors');
  desktop.append('Desktop background');
  desktop.hidden = MAC;
  const previews = (found) => {
    system.firstChild.style.background = fillOf(systemColors(found));
    if (found.desktop?.color) desktop.firstChild.replaceWith(fill(found.desktop.color));
    else if (found.desktop) desktop.firstChild.replaceWith(h('img', { alt: '', src: desktopUrl(found.desktop.stamp) }));
    desktop.hidden = !found.desktop;
  };
  const refresh = () => look().then(previews, () => { desktop.hidden = true; });
  const changed = () => (el.isConnected ? refresh() : removeEventListener('look', changed));
  addEventListener('look', changed);
  refresh();

  const ready = (list) => list.map(([label, ...colors]) => tile(() => colors.join(','), label, fill(fillOf(colors))));

  // The person's own colors, one to three of them.
  let mix = colorsOf(settings.mix) ?? ['#0a3d62'];
  const mixed = tile(() => mix.join(','), 'Your colors', fill(fillOf(mix)));
  const wells = h('div', { class: 'wells' });
  const mixChanged = () => {
    mixed.firstChild.style.background = fillOf(mix);
    clearTimeout(saving);
    saving = setTimeout(() => {
      set('mix', mix.join(','));
      use(mix.join(','));
    }, 120);
  };
  const drawWells = () => wells.replaceChildren(
    ...mix.map((color, i) => h('span', { class: 'well' },
      h('input', { type: 'color', value: color, 'aria-label': `Color ${i + 1}`, oninput: (e) => {
        mix[i] = e.target.value;
        mixChanged();
      } }),
      mix.length > 1 ? iconButton('x', `Remove color ${i + 1}`, () => {
        mix = mix.filter((_, k) => k !== i);
        drawWells();
        mixChanged();
      }) : null)),
    mix.length < MAX_COLORS ? h('button', { type: 'button', class: 'quiet', onclick: () => {
      mix = [...mix, mix.at(-1) === '#ffffff' ? '#0a3d62' : '#ffffff'];
      drawWells();
      mixChanged();
    } }, icon('plus'), 'Add color') : '');
  drawWells();

  const photo = tile(() => 'picture', 'Your picture', h('img', { alt: '', src: settings.picture ? pictureUrl(settings.picture) : null }));
  photo.hidden = !settings.picture;
  const chooser = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const [file] = chooser.files;
    chooser.value = '';
    if (!file) return;
    choose.disabled = true;
    try {
      await savePicture(await preparePicture(file));
      set('picture', Date.now());
      photo.firstChild.src = pictureUrl(settings.picture);
      photo.hidden = false;
      choose.lastChild.data = 'Change picture';
      use('picture');
    } catch (err) {
      onfail(err);
    } finally {
      choose.disabled = false;
    }
  } });
  const choose = h('button', { type: 'button', class: 'quiet', onclick: () => chooser.click() }, icon('image'), settings.picture ? 'Change picture' : 'Choose picture');
  // One kind of background at a time. Opening a tab changes nothing until something in it is picked.
  const SYSTEM = MAC ? 'Mac' : 'Windows';
  const panel = (...content) => h('div', { class: 'panel', role: 'tabpanel' }, ...content);
  const panels = [
    ['scenes', 'Scenes', panel(group('Scenes', scenes), h('p', { class: 'hint' }, 'Auto follows the time of day'))],
    ['colors', 'Colors', panel(group('Colors', ready(COLORS)), group('Gradients', ready(GRADIENTS)), h('div', { class: 'own' }, group('Your own colors', mixed), wells), h('p', { class: 'hint' }, 'Or mix your own, with up to three colors'))],
    ['picture', 'My picture', panel(h('div', { class: 'own' }, group('Your own picture', photo), choose, chooser), h('p', { class: 'hint' }, 'Your picture stays on this computer'))],
    ['computer', SYSTEM, panel(group('Your computer', system, desktop), h('p', { class: 'hint' }, `Changes when you change it in ${MAC ? 'macOS' : 'Windows'}`))],
  ];
  const kindOf = (scene) => (scene === 'picture' ? 'picture' : ['system', 'desktop'].includes(scene) ? 'computer' : colorsOf(scene) ? 'colors' : 'scenes');
  const tabs = h('div', { class: 'choice tabs', role: 'tablist', 'aria-label': 'Kind of background' }, panels.map(([id, label]) => h('button', { type: 'button', role: 'tab', onclick: () => openTab(id) }, label)));
  const openTab = (id) => panels.forEach(([key, label, el], i) => {
    el.hidden = key !== id;
    el.setAttribute('aria-label', label);
    tabs.children[i].setAttribute('aria-selected', String(key === id));
  });
  openTab(kindOf(settings.scene));
  const match = h('label', { class: 'toggle' }, h('span', {}, 'Match the app to the background', h('small', {}, 'Panels and buttons take its colors')),
    h('input', { type: 'checkbox', role: 'switch', checked: settings.theme !== 'drift', onchange: (e) => set('theme', e.target.checked ? 'back' : 'drift') }));

  swap(h('div', { class: 'scroll' },
    h('header', {}, h('h2', {}, 'Settings'), iconButton('x', 'Close (Esc)', close)),
    section('Text size',
      choice('appSize', 'Whole app', 'Lists, buttons and menus', [[1, 'Normal'], [1.15, 'Large'], [1.3, 'Larger'], [1.5, 'Largest']]),
      choice('textSize', 'Emails', `Also ${CTRL} and + or - while reading`, [[1, '100%'], [1.25, '125%'], [1.5, '150%'], [2, '200%']])),
    section('Reading',
      choice('emails', 'Email background', 'Dark turns white emails dark', [['light', 'Light'], ['dark', 'Dark']]),
      choice('markRead', 'Mark as read', 'When you open an email', [['now', 'Right away'], ['delay', 'After 5 s'], ['never', 'Never']]),
      toggle('compact', 'Compact list', 'Fits more emails by hiding the preview line'),
      toggle('images', 'Always load remote images', 'Senders can see when you open their mail')),
    section('App',
      MAC ? toggle('tray', 'Show in the menu bar', 'Closing the window keeps Stemail running either way')
        : toggle('tray', 'Keep running in the tray', 'Closing the window leaves Stemail next to the clock, still checking for mail'),
      choice('trayCount', MAC ? 'Number on the Stemail icon' : 'Number on the tray icon', 'New ones count until you open or point at them', [['new', 'New'], ['unread', 'All unread'], ['off', 'None']]),
      toggle('notifications', 'Notifications', 'When mail arrives and Stemail is in the background'),
      toggle('notifyDetails', 'Show sender and subject', 'Turn off to keep notifications private'),
      MAC ? toggle('updates', 'Look for new versions', 'Checks GitHub in the background') : toggle('updates', 'Update automatically', 'Gets new versions from GitHub in the background')),
    section('Background',
      tabs, ...panels.map(([, , panel]) => panel),
      match),
    h('button', { type: 'button', class: 'quiet wide', 'data-in': true, onclick: () => { close(); onkeys(); } }, icon('key-round'), 'Encryption keys'),
    h('p', { class: 'version', 'data-in': true }, `Stemail ${version}`, h('button', { type: 'button', class: 'quiet', onclick: (e) => oncheck(e.currentTarget) }, 'Check for updates'))));
  mark();
  show();
}
