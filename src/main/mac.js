// The menu at the top of the screen on a Mac. Without its Edit menu, copy and paste would not work there.
import { Menu } from 'electron';

// app.name is still the first name, Drift Mail: the accounts folder and the Keychain key are found by it.
const NAME = 'Stemail';

export const macMenu = (show) => Menu.buildFromTemplate([
  { label: NAME, submenu: [
    { role: 'about', label: `About ${NAME}` }, { type: 'separator' },
    { label: 'Settings…', accelerator: 'Cmd+,', click: () => show('settings') }, { type: 'separator' },
    { role: 'services' }, { type: 'separator' },
    { role: 'hide', label: `Hide ${NAME}` }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
    { role: 'quit', label: `Quit ${NAME}` },
  ] },
  { label: 'File', submenu: [
    { label: 'New Message', accelerator: 'Cmd+N', click: () => show('compose') },
    { type: 'separator' }, { role: 'close' },
  ] },
  { role: 'editMenu' },
  { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
  { role: 'windowMenu' },
]);
