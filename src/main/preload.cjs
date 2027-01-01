const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (method, ...args) => {
  const reply = await ipcRenderer.invoke('mail', method, args);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
};

const methods = ['boot', 'discover', 'addAccount', 'addGoogle', 'cancelGoogle', 'signInAgain', 'removeAccount', 'folders', 'unread', 'list', 'all', 'noticed', 'read', 'setFlag', 'move', 'destroy', 'send', 'cancelSend', 'saveDraft', 'pickFiles', 'forwardFiles', 'saveAttachment', 'openAttachment', 'keys', 'createKey', 'importKey', 'unlockKey', 'importAttachedKey', 'removeKey', 'exportKey', 'backupKey', 'keyStatus', 'checkUpdate', 'installUpdate', 'setSetting', 'savePicture', 'look', 'titleButtons', 'badge'];
const api = Object.fromEntries(methods.map((m) => [m, (...args) => call(m, ...args)]));

api.dropFiles = (files) => call('addFiles', [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean));
api.on = (handler) => { ipcRenderer.on('event', (_e, name, data) => handler(name, data)); };

contextBridge.exposeInMainWorld('mail', api);
