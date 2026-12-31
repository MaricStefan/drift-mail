// The menu at the top of the screen on a Mac. Without its Edit menu, copy and paste would not work there.
import { Menu, app } from 'electron';

export const macMenu = (show) => Menu.buildFromTemplate([
  { label: app.name, submenu: [
    { role: 'about' }, { type: 'separator' },
    { label: 'Settings…', accelerator: 'Cmd+,', click: () => show('settings') }, { type: 'separator' },
    { role: 'services' }, { type: 'separator' },
    { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
    { role: 'quit' },
  ] },
  { label: 'File', submenu: [
    { label: 'New Message', accelerator: 'Cmd+N', click: () => show('compose') },
    { type: 'separator' }, { role: 'close' },
  ] },
  { role: 'editMenu' },
  { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
  { role: 'windowMenu' },
]);
