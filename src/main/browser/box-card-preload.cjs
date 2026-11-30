'use strict';
// The card beside a selected box (MATH-70 build 2, 2026-10-07): its own small view (views.cjs `card`, one per window),
// engelbart://app/box-card.html, drawn by src/renderer/box-card/BoxCard.jsx. These are its only channels, on its own
// view's ipc; main binds every one to the box the card is showing, so the card names no box, tab or page.
//   in:  state { mode: 'box', mark: { id, note, asks }, running, type }: the box's note and answers as kept, what is being
//        asked from it, and how its words look (type: { note, answer, soft } declaration lists, the mark's style on white,
//        2026-11-11). A note's exchange in the popup (2026-11-11) is { mode: 'thread', mark: { id, note, quote, asks },
//        running, type, focusAsk (the answer clicked), maxHeight (the page's, CSS px) }. The selection's card of
//        2026-10-18 (mode 'selection', save, cancel, `typed`) is gone: a page's notes are drawn in the page.
//   out: ready(), note(text) (a box's, saved as typed), ask(question), stop(askId), remove(), size({ height, width }); for
//        the popup's answers copy(text), continue(askId) (Continue in project), deleteAsk(askId), and close(); and a link
//        or citation clicked in an answer, openLink(href) (2026-11-30): the card's page never follows one, main hands it to
//        the window's Stage
// Sandboxed and isolated: the card's page gets `window.boxCardAPI` and nothing else.

const CHANNELS = Object.freeze({
  state: 'box-card:state', ready: 'box-card:ready', note: 'box-card:note', ask: 'box-card:ask',
  stop: 'box-card:stop', remove: 'box-card:remove', size: 'box-card:size',
  mention: 'box-card:mention', copy: 'box-card:copy', continue: 'box-card:continue', deleteAsk: 'box-card:delete-ask', close: 'box-card:close',
  openLink: 'box-card:open-link',
});

function runInCard() {
  const { contextBridge, ipcRenderer } = require('electron');
  contextBridge.exposeInMainWorld('boxCardAPI', Object.freeze({
    ready: () => ipcRenderer.send(CHANNELS.ready),
    onState: (fn) => {
      const listener = (_event, value) => fn(value);
      ipcRenderer.on(CHANNELS.state, listener);
      return () => ipcRenderer.removeListener(CHANNELS.state, listener);
    },
    note: (text) => ipcRenderer.send(CHANNELS.note, String(text)),
    ask: (question) => ipcRenderer.send(CHANNELS.ask, String(question)),
    stop: (askId) => ipcRenderer.send(CHANNELS.stop, String(askId)),
    remove: () => ipcRenderer.send(CHANNELS.remove),
    mention: (query) => ipcRenderer.invoke(CHANNELS.mention, String(query)), // the popup's field's @ menu: [{ id, name, type }]
    copy: (text) => ipcRenderer.send(CHANNELS.copy, String(text)),
    continueAsk: (askId) => ipcRenderer.send(CHANNELS.continue, String(askId)),
    deleteAsk: (askId) => ipcRenderer.send(CHANNELS.deleteAsk, String(askId)),
    close: () => ipcRenderer.send(CHANNELS.close),
    openLink: (href) => ipcRenderer.send(CHANNELS.openLink, String(href)),
    size: ({ height, width } = {}) => ipcRenderer.send(CHANNELS.size, { height: Number(height), width: Number(width) }),
  }));
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof require === 'function') runInCard();
else if (typeof module === 'object' && module && module.exports) module.exports = { CHANNELS };
