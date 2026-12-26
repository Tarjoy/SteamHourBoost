'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const METHODS = ['snapshot', 'connect', 'disconnect', 'refresh', 'select', 'start', 'pause', 'resume', 'stop', 'settings', 'lookup', 'saveList', 'deleteList',
  'cardsRefresh', 'cardsStart', 'cardsPriority', 'clearImages', 'openStore', 'openLink', 'trayLabels', 'minimize', 'toggleMaximize', 'close'];
const api = {};
// Results cross as {ok, value | code}; the page turns codes into translated text.
for (const name of METHODS) api[name] = (...args) => ipcRenderer.invoke('shb', name, ...args);
for (const [name, channel] of [['onState', 'shb:state'], ['onLibrary', 'shb:library'], ['onWindow', 'shb:window']]) api[name] = callback => { ipcRenderer.on(channel, (_event, value) => callback(value)); };
contextBridge.exposeInMainWorld('shb', api);
