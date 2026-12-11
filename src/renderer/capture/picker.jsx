// The model and effort selector in the ⌘⌘ bar (2026-12-11, Hudson: "It should also like show the selector picker like a
// Bart chat because I don't see that here. It should also be able to escalate to a harder model, just like a Bart
// chat."): the document's own (../workspace/BartPicker.jsx), drawn in the bar's window. Opened from the chip beside the
// field (the next question or reply), and from the ↻ under an answer, where its round blue button asks that answer again
// on what is marked (`onSend`), as Regenerate does under an answer in a document.
import React from 'react';
import { createRoot } from 'react-dom/client';
import BartPicker from '../workspace/BartPicker.jsx';

let root = null;

/** Draws the selector into `host` (shown again with what changed when it is open). */
export function showPicker(host, { models, current, anchor, onPick, onSend }) {
  if (!root) root = createRoot(host);
  root.render(<BartPicker models={models} current={current} anchor={anchor} onPick={onPick} onSend={onSend} hover={false} />);
}

/** Takes it away. */
export function hidePicker() {
  if (root) root.render(null);
}
