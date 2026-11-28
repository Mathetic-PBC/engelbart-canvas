'use strict';

// The capture bar's page (src/renderer/capture) and the main process (./index.cjs). Sandboxed: only electron is here.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(`capture:${channel}`, ...args);
const subscribe = (channel, callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('captureAPI', Object.freeze({
  onOpen: (callback) => subscribe('capture:open', callback),
  onClosed: (callback) => subscribe('capture:closed', callback),
  // what is in front, asked again while the bar is up (the keyboard came back to it from elsewhere)
  onFront: (callback) => subscribe('capture:front', callback),
  // what is typed so far, for the reader to read ahead of Enter
  prefetch: (text) => ipcRenderer.send('capture:prefetch', String(text || '')),
  openToday: invoke('open-today'),
  close: () => ipcRenderer.send('capture:close'),
  bar: (rect) => ipcRenderer.send('capture:bar', rect),
  solid: (on) => ipcRenderer.send('capture:solid', on === true),
  tree: invoke('tree'),
  find: invoke('find'),
  preview: invoke('preview'),
  link: invoke('link'),
  send: invoke('send'),
  stopAsk: invoke('stop-ask'),
  onAnswer: (callback) => subscribe('capture:answer', callback),
  open: invoke('open'),
  openPlace: invoke('open-place'),
  openLink: invoke('open-link'),
  savePage: invoke('save-page'),
  shot: invoke('shot'),
  clipImage: invoke('clip-image'),
  allowFront: invoke('allow-front'),
}));
