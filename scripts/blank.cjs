// An empty window to draw icons in.
const { app, BrowserWindow } = require('electron');

app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL('data:text/html,x'));
