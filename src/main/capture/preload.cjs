'use strict';

// The capture bar's page (src/renderer/capture) and the main process (./index.cjs). Sandboxed: only electron is here.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(`capture:${channel}`, ...args);
const subscribe = (channel, callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// The platform on <html> (2026-12-09): off the Mac there is no glass under the bar, so the page paints the bar's own ground
// (capture.css [data-platform]); on Linux the mouse cannot pass through the window, so a press beside the bar closes it.
const markPlatform = () => { if (document.documentElement) document.documentElement.dataset.platform = process.platform; };
if (document.documentElement) markPlatform(); else document.addEventListener('DOMContentLoaded', markPlatform, { once: true });

contextBridge.exposeInMainWorld('captureAPI', Object.freeze({
  onOpen: (callback) => subscribe('capture:open', callback),
  onClosed: (callback) => subscribe('capture:closed', callback),
  // what is in front, asked again while the bar is up (⌘⌘ gave the keyboard back to it)
  onFront: (callback) => subscribe('capture:front', callback),
  // what is typed so far, for the reader to read ahead of Enter
  prefetch: (text) => ipcRenderer.send('capture:prefetch', String(text || '')),
  openToday: invoke('open-today'),
  close: () => ipcRenderer.send('capture:close'),
  platform: process.platform,
  bar: (rect) => ipcRenderer.send('capture:bar', rect),
  solid: (on) => ipcRenderer.send('capture:solid', on === true),
  // the bar dragged by its own surface: { start: true }, then { dx, dy } from where it began, then { end: true }
  drag: (at) => ipcRenderer.send('capture:drag', at && typeof at === 'object' ? { start: at.start === true, end: at.end === true, dx: Number(at.dx), dy: Number(at.dy) } : {}),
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
