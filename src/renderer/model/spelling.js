// Spellcheck (2026-12-07, Hudson: "add a setting for spellcheck in settings to toggle on and off and spell check should
// also have an accept all feature or wtv. but it shoud only apply to whatevr note i currently have open when i toggle
// it on/off"). It is on or off per note: Settings › Spelling switches it for the note in front (the pane last clicked),
// and that note's editor underlines what the Mac's spellchecker flags (Chromium's own, the same squiggles as anywhere on
// the Mac). Accept all puts every flagged word's best guess in, as one edit (⌘Z takes it all back). A right-click on a
// flagged word offers its guesses (main/index.cjs).
//
// Only the person's own prose is checked: an agent's answer, a Build, code, links, mentions, citations and math are not
// (spellMarked). Accept all asks the same spellchecker about the same words, so what it changes is what was underlined.

import { INLINE } from './doc.js';

/* ------------------------------------------------------------------ which notes have it on */

const KEY = 'engelbart.spellcheck';
const storage = () => { try { return globalThis.localStorage || null; } catch { return null; } };
let notes = null; // Set of note keys with spellcheck on, read once
let version = 0;
const listeners = new Set();
const emit = () => { version += 1; for (const fn of [...listeners]) fn(); };
function held() {
  if (notes) return notes;
  let list = [];
  try { list = JSON.parse((storage() && storage().getItem(KEY)) || '[]'); } catch { list = []; }
  notes = new Set(Array.isArray(list) ? list.filter((key) => typeof key === 'string' && key) : []);
  return notes;
}

/** The key spellcheck is kept under for a document: its own, but a project's note (docKey 'project') is that project's. */
export const spellKeyOf = (docKey, projectId) => (!docKey ? null : docKey === 'project' ? `project:${projectId || ''}` : docKey);
export const spellOn = (key) => !!key && held().has(key);
export function setSpellOn(key, on) {
  if (!key) return;
  const set = held();
  if (!!on === set.has(key)) return;
  if (on) set.add(key); else set.delete(key);
  try { const s = storage(); if (s) s.setItem(KEY, JSON.stringify([...set])); } catch { /* kept for this window only */ }
  emit();
}
export function subscribeSpelling(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export const spellingVersion = () => version;
// Another window switching it (the same note open there) is read again here.
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', (event) => { if (event.key === KEY) { notes = null; emit(); } });
}

// The note in front, as the project open in the window sees it when asked (Settings opens over it): { key, title,
// editor } or null. Each project kept in the window says, and the one on screen answers.
const fronts = new Set();
export function addFrontNote(get) { if (typeof get !== 'function') return () => {}; fronts.add(get); return () => { fronts.delete(get); }; }
export function frontNote() {
  for (const get of fronts) { try { const note = get(); if (note) return note; } catch { /* that project has none */ } }
  return null;
}

/* ------------------------------------------------------------------ what is not checked */

const WHOLE = new RegExp(`^(?:${INLINE.source})$`);
/** A piece of a line being edited (its source, model/doc.js tokensOf) that is not prose: a link, a mention, code, math, a
 * citation or a footnote mark. Bold and italic are prose. */
export const unchecked = (tok) => !!tok && !tok.startsWith('*') && WHOLE.test(tok);

/** A line's html with what is not checked marked spellcheck="false": all of it (`whole`: an answer, a Build, code), else
 * its code, links, footnote marks, mentions, math, attachments and agent names. */
export function spellMarked(html, whole = false) {
  let out = String(html);
  if (whole) return out.replace(/^<([a-z][\w-]*)/i, '<$1 spellcheck="false"');
  out = out.replace(/<(code|a|sup)(?=[\s>])/g, '<$1 spellcheck="false"');
  out = out.replace(/<span (data-(?:mention|math|attachment|build-icon|cite)[\w-]*=)/g, '<span spellcheck="false" $1');
  return out.replace(/<span style="color:#0070f3;font-weight:500">/g, '<span spellcheck="false" style="color:#0070f3;font-weight:500">');
}

/* ------------------------------------------------------------------ words and their best guess */

const WORD = /[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}]+)*/gu;
/** The words of a run of text the spellchecker reads: { word, from, to }. Not one with a digit or an underscore, a single
 * letter, or one that is part of an address, a path, a handle or a tag. */
export function wordsOf(text) {
  const out = [], s = String(text || '');
  for (const m of s.matchAll(WORD)) {
    const word = m[0], from = m.index, to = from + word.length;
    if (word.length < 2 || /[\p{N}_]/u.test(word)) continue;
    const prev = s[from - 1] || '', next = s[to] || '';
    if (/[@#/\\]/.test(prev) || (prev === '.' && /\p{L}/u.test(s[from - 2] || ''))) continue;
    if (/[@/\\]/.test(next) || (next === '.' && /\p{L}/u.test(s[to + 1] || ''))) continue;
    out.push({ word, from, to });
  }
  return out;
}

// Optimal string alignment distance: insertions, deletions, substitutions and swaps of two letters side by side.
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
const caseLike = (word, guess) => {
  if (word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase()) return guess.toUpperCase();
  if (word[0] !== word[0].toLowerCase() && guess[0] === guess[0].toLowerCase()) return guess[0].toUpperCase() + guess.slice(1);
  return guess;
};
/**
 * The guess Accept all puts in for `word`, from the Mac's guesses in its order, or null for none close enough. The Mac's
 * first guess is not always the nearest ("adressing" → "dressing" before "addressing"): the nearest by edits wins, one
 * that starts with the same letter and stays one word before one that does not, then the Mac's order.
 */
export function bestGuess(word, guesses) {
  const w = String(word || ''), lower = w.toLowerCase();
  if (!w) return null;
  let best = null;
  (guesses || []).forEach((guess, rank) => {
    if (typeof guess !== 'string' || !guess || guess === w) return;
    const g = guess.toLowerCase(), edits = distance(lower, g);
    const score = edits + (/[\s-]/.test(guess) && !/[\s-]/.test(w) ? 0.6 : 0) + (g[0] !== lower[0] ? 0.4 : 0) + rank * 0.01;
    if (!best || score < best.score) best = { guess, score, edits };
  });
  if (!best || best.edits > Math.max(2, Math.ceil(w.length / 3))) return null;
  return caseLike(w, best.guess);
}

/** `word`'s place in `line` nearest `offset`, as a whole word: its start, or -1. */
export function wordNear(line, word, offset) {
  const s = String(line || ''), letter = /[\p{L}\p{M}\p{N}_'’]/u;
  let best = -1, gap = Infinity;
  for (let at = s.indexOf(word); at !== -1; at = s.indexOf(word, at + 1)) {
    if ((at > 0 && letter.test(s[at - 1])) || letter.test(s[at + word.length] || '')) continue;
    const away = offset < at ? at - offset : offset > at + word.length ? offset - at - word.length : 0;
    if (away < gap) { gap = away; best = at; }
  }
  return best;
}

/** `line` with each { from, to, fix } put in (they do not overlap). */
export function withFixes(line, fixes) {
  let out = String(line);
  for (const f of [...fixes].sort((a, b) => b.from - a.from)) out = out.slice(0, f.from) + f.fix + out.slice(f.to);
  return out;
}

/* ------------------------------------------------------------------ asking the Mac */

const seen = new Map(); // word → null (spelled right) or { guess } (underlined), for this window
/** A word learned (Learn Spelling) is asked about again; with none, every word is. */
export function forgetSpelling(word) { if (word) seen.delete(word); else seen.clear(); }
/**
 * Which of `words` are misspelled → Map word → { guess } (bestGuess, or null). `look` is { misspelled(word), guesses(word) }
 * (the preload's, which answer at once and take about a millisecond a word): a long note's words are asked `chunk` at a
 * time, letting the window draw between, and each is asked once per window.
 */
export async function checkWords(words, look, { chunk = 40 } = {}) {
  const out = new Map();
  let asked = 0;
  for (const word of words) {
    if (!seen.has(word)) {
      if (asked && asked % chunk === 0) await new Promise((resolve) => { setTimeout(resolve, 0); });
      asked += 1;
      let bad = false;
      try { bad = !!look.misspelled(word); } catch { bad = false; }
      let guesses = [];
      if (bad) { try { guesses = look.guesses(word) || []; } catch { guesses = []; } }
      seen.set(word, bad ? { guess: bestGuess(word, guesses) } : null);
    }
    const hit = seen.get(word);
    if (hit) out.set(word, hit);
  }
  return out;
}
