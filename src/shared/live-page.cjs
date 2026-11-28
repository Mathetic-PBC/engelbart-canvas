'use strict';

// A page that plays (2026-11-21, Hudson: "fix the saving of youtube links they like omit the youtube.com and i cant
// create a note from them"). The Stage's Save kept a YouTube page as a copy on disk, as it keeps any plain page
// (library.addPageCopy): the page without its video, whose scripts, run from the copy, renamed the tab to
// file:///watch?v=…, an address the library holds nothing for, so Save and the note button had no row to act on.
// A page of these hosts is saved as its address and opens where it lives. Shared: the Stage's Save (model/stage.js
// savesPageCopy) and main (store/library.cjs addItem, addPageCopy; store/live-pages.cjs for the rows saved before).

const HOSTS = /^(?:[\w-]+\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/i;

/** Whether `address` is a page that plays: any page of YouTube's. */
function isLivePage(address) {
  let url;
  try { url = new URL(String(address || '').trim()); } catch { return false; }
  return (url.protocol === 'http:' || url.protocol === 'https:') && HOSTS.test(url.hostname);
}

/**
 * A page's title as a name for it: without the count of things unseen YouTube puts before it ("(1431) ") and without
 * " - YouTube" after it. '' when nothing is left (the title was "YouTube" alone).
 */
function liveTitle(title) {
  const text = String(title == null ? '' : title).replace(/\s+/g, ' ').trim()
    .replace(/^\(\d+\+?\)\s+/, '')
    .replace(/\s+-\s+YouTube$/i, '');
  return /^YouTube$/i.test(text) ? '' : text;
}

module.exports = { isLivePage, liveTitle };
