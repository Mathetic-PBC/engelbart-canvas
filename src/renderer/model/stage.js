// The Stage (Claude Design "Add - Mention Stage.dc.html", 2026-09-23): the right pane that opens anything — a page, a
// pdf, a file on disk or in the library — where the Browser and the Paper pane used to split the work. Pure: which tab a
// thing lands in, what the address field suggests, how a table and a markdown file are read. The pane does the loading.

import { kindLabel, isNote } from './kind.js';
import { looksAddable } from './rail.js';
import { kindOf } from './address.js';
import { addressKey, isPreviewAddress } from '../../shared/address-key.cjs';
import { splitTarget } from '../../shared/passage-link.cjs';
import { isLivePage } from '../../shared/live-page.cjs';

/** How one address is spelled for "is it open already": http or https, www. or not, a trailing slash, a #fragment (shared with main). */
export { addressKey };

/**
 * A link's target (2026-09-30, @discover's guide): the address, the passage to find there (`#find=`), where its section
 * ends (`&to=`), and since 2026-10-21 whose words a citation quotes (`&cite=`, `&counter=1`). Shared with main, which
 * checks Chat's citations by it: see shared/passage-link.cjs.
 */
export { splitTarget };

// A link in an answer line as the editor draws one (model/doc.js INLINE): `[text](href)`, inside bold or not; code is not a link.
const GUIDE_LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/**
 * The sections an @discover guide suggests for one paper (2026-10-03): every link with a passage (#find=) to `address` in
 * the reply `replyLines` (its lines' text, after `bart> `), in the order they come, each passage once →
 * [{ label, find, to }], `label` the link's text ("3.2 Design Goals"). The paper's title link has no passage: not a section.
 */
export function guideSections(replyLines, address) {
  const where = String(address || '').trim();
  const out = [], seen = new Set();
  if (!where) return out;
  for (const line of replyLines || []) {
    const text = String(line == null ? '' : line).replace(/`[^`\n]+`/g, '');
    for (const m of text.matchAll(GUIDE_LINK_RE)) {
      const target = splitTarget(m[2]);
      if (!target.find || target.address !== where) continue;
      const key = `${target.find}\n${target.to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ label: m[1].replace(/\s+/g, ' ').trim(), find: target.find, to: target.to });
    }
  }
  return out;
}

/** Which of a tab's sections a passage is the start of (-1: none). */
export function sectionAt(sections, find, to) {
  return (sections || []).findIndex((s) => s.find === find && (s.to || '') === (to || ''));
}

/**
 * A source's sections as the Stage shows them (2026-11-11): those main found in every @discover guide
 * (main/store/guide-sections.cjs, in their order), then any of the clicked guide's (`given`) not among them — a guide
 * just written may not be on disk yet. Each passage once (`find` + `to`).
 */
export function mergeSections(found, given) {
  const out = [], seen = new Set();
  for (const section of [...(found || []), ...(given || [])]) {
    if (!section || !section.find) continue;
    const key = `${section.find}\n${section.to || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(section);
  }
  return out;
}

/**
 * A tab a link's passage goes to (Stage claim): it waits there as `pendingFind` / `pendingTo` until what the tab shows is
 * ready. The sections an @discover guide gave with it (guideSections, 2026-10-03) replace the clicked guide's the tab had
 * (`linkSections`); since 2026-11-11 they are shown with every other guide's for the source (`foundSections`, main's), so
 * a passage from anywhere else keeps them all. The section the passage starts, if any, is the one in front
 * (`activeSection`). No passage: the tab as it was.
 */
export function withPassage(tab, find, to, sections, page = null) {
  if (!find) return tab;
  const given = Array.isArray(sections) ? sections : tab.linkSections || [];
  const list = mergeSections(tab.foundSections, given);
  return { ...tab, pendingFind: find, pendingTo: to || null, pendingPage: page || null, linkSections: given, sections: list, activeSection: sectionAt(list, find, to) };
}

/**
 * A tab given the sections main found for its source (2026-11-11), `key` the source they are for (sourceKey): kept beside
 * the clicked guide's, the section in front staying in front. Found for a source the tab no longer shows, or the same as
 * it has: the tab as it was.
 */
export function withFoundSections(tab, key, found) {
  if (!tab || sourceKey(tabSource(tab)) !== key) return tab;
  const list = Array.isArray(found) ? found : [];
  if (tab.sectionsKey === key && JSON.stringify(tab.foundSections || []) === JSON.stringify(list)) return tab;
  // (the clicked guide's go with the source they were clicked for: a page that went on by a link is another source)
  const links = !tab.sectionsKey || tab.sectionsKey === key ? tab.linkSections : null;
  const sections = mergeSections(list, links);
  const was = tab.sections && tab.activeSection >= 0 ? tab.sections[tab.activeSection] : null;
  return { ...tab, sectionsKey: key, foundSections: list, linkSections: links, sections, activeSection: was ? sectionAt(sections, was.find, was.to) : -1 };
}

/** A tab whose passage was found (Stage landed): it waits no longer, and the section it starts is the one in front. */
export function landTab(tab, find) {
  if (!tab || tab.pendingFind !== find) return tab;
  const sections = tab.sections || [];
  return { ...tab, pendingFind: null, pendingTo: null, pendingPage: null, activeSection: sections.length ? sectionAt(sections, find, tab.pendingTo) : -1 };
}

/**
 * Whether a link's passage, found in a pdf, opens the find card with its words: yes, as ever, except when it is one of
 * the source's @discover sections (2026-10-03; since 2026-11-11 any guide's, `activeSection`), where the Sections menu
 * shows what was found instead. (A page or a drawn file never opens it: Stage land, 2026-10-03.)
 */
export const landingFinds = (tab) => !(tab && tab.pdf && tab.sections && tab.sections.length && tab.activeSection >= 0);

/* ------------------------------------------------------- a source's annotation settings and sections (2026-11-11) */

const ANNOTATABLE_PAGE = /^(https?|file):/i;

/**
 * What a tab shows that can be annotated, as main's annotation settings and guide sections take it: `{ rowId, url }`
 * (either may be null) — a pdf by its library row and its address; a page in a native view (the web, an html file) by
 * its address and its library row while it still is that row. null for anything else: a blank tab, a file drawn here,
 * a pdf that failed, a local server or a sandbox's preview (whose address changes from run to run).
 */
export function tabSource(tab) {
  if (!tab) return null;
  if (tab.pdf) {
    if (tab.pdf.error || (!tab.pdf.rowId && !tab.pdf.url)) return null;
    return { rowId: tab.pdf.rowId || null, url: tab.pdf.url || null };
  }
  if (tab.file || tab.restore) return null;
  const k = kindOf(tab.url);
  if (!(k.kind === 'web' || k.kind === 'disk' || tab.opened)) return null;
  const url = (tab.web && tab.web.url) || tab.url;
  if (!url || !ANNOTATABLE_PAGE.test(url) || isPreviewAddress(url)) return null;
  return { rowId: (tab.row && tab.item) || null, url };
}

/** One string for a source ({ rowId, url }), to tell whether what was read is still for what a tab shows; '' for none. */
export const sourceKey = (where) => (where ? `${where.rowId || ''}|${addressKey(where.url || '')}` : '');

/** Whether a change to source `where` (main's announcement) is for the source `mine`: the same row, else the same address. */
export function sameSource(mine, where) {
  if (!mine || !where) return false;
  if (mine.rowId && where.rowId) return mine.rowId === where.rowId;
  const a = addressKey(mine.url || ''), b = addressKey(where.url || '');
  return !!a && a === b;
}

/** The library row a link's address is: one the Stage shows whose path (or file: address) or url is that address. */
export function rowForAddress(library, address) {
  const where = String(address || '').trim();
  if (!where) return null;
  let path = null;
  if (/^file:\/\//i.test(where)) { try { path = decodeURIComponent(new URL(where).pathname); } catch { path = null; } } else if (where.startsWith('/')) path = where;
  const key = /^https?:\/\//i.test(where) ? addressKey(where) : '';
  return (library || []).find((row) => onStage(row) && ((path && row.path === path) || (key && row.url && addressKey(row.url) === key))) || null;
}

// A paper's address as the library spells it (main/store/library.cjs resolveAddition): an arXiv pdf, a version or a
// .pdf is the paper's abstract page, a DOI is doi.org's. Anything else is as it came.
const ARXIV_RE = /^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/i;
const DOI_RE = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i;
export function libraryAddress(address) {
  const where = String(address || '').trim();
  let m;
  if ((m = where.match(ARXIV_RE))) return `https://arxiv.org/abs/${m[1]}`;
  if ((m = where.match(DOI_RE))) return `https://doi.org/${m[1]}`;
  return where;
}

/**
 * The library row a paper's address is (2026-10-02, an @discover guide's title): rowForAddress, and else the row the
 * library made for it, which spells an arXiv pdf as its abstract page (`arxiv.org/pdf/2205.04561` is the row of
 * `arxiv.org/abs/2205.04561`).
 */
export function paperRow(library, address) {
  const spelled = libraryAddress(address);
  return rowForAddress(library, address) || (spelled !== String(address || '').trim() ? rowForAddress(library, spelled) : null);
}

/** A page's save button, by where the page is: not in the library, in it but not this project, here. The Stage's address and an @discover guide's titles (2026-10-02).
 *  It reads Project, not Workspace (2026-11-20, Hudson: "this should say project not workspace since we got rid of workspaces"). */
export const SAVE_LABEL = { none: '+ Save', lib: '+ Project', here: '✓' };

/**
 * Whether Save keeps the page in front as a copy (MATH-17): a page from the web in a tab's view (`page`, what the Stage
 * hands up: its `tabId` and `webPage`) whose address the library takes for a plain page (`found`, lookupItem's: a
 * website with no tags). A repository (`git`) and a paper (`paper`) are added by their address, as before, and so is a
 * page that plays (2026-11-21, shared/live-page.cjs: a YouTube page's copy has no video and renames its own tab).
 */
export const savesPageCopy = (page, found) => !!(page && page.webPage && page.tabId && !page.bytes && found && found.type === 'website' && Array.isArray(found.tags) && !found.tags.length && !isLivePage(page.input));

/**
 * A page from the web the library keeps a copy of (MATH-17): an `html` row with the copy's `path` and the http(s) `url`
 * it came from. (An html file of one's own kept with a file: address is its file, as it was.)
 */
export const keepsCopy = (row) => !!(row && row.type === 'html' && row.path && /^https?:\/\//i.test(row.url || ''));
/**
 * Whether a library row opens at its address (2026-11-21, Hudson: "a lot of these pages are saved as HTML, which is kind
 * of weird, and they don't load"): any row with one, a saved page too. Its copy ran the page's scripts from a file,
 * where Substack answers "Page not found" and YouTube has no video; it stays on disk, what the agents read and what the
 * Stage shows when the address cannot be reached (Stage.jsx). A picture kept with the address it was dragged from still
 * shows its copy (MATH-19); a pdf is the viewer's.
 */
export const opensAtAddress = (row) => !!(row && row.url && !(row.path && (row.type === 'image' || (row.type === 'html' && !keepsCopy(row)))));

const fileAddress = (file) => `file://${String(file).split('/').map(encodeURIComponent).join('/')}`;

/**
 * Where a link opens (Stage.openInput) → { address, find, to, row, key }. A link with a passage to a library row opens that
 * row, ink and all; otherwise the address does. `key` is the tab it comes forward in when that is open already (tabKey;
 * '' always takes a tab of its own, as a path did before passages): a page by its address, a row by its id, and with a
 * passage a file by its path too.
 * A passage in an arXiv pdf opens the paper's row once the library keeps its copy (2026-10-02: a paper saved from its
 * guide reads offline); while the row is still its abstract page, the pdf's address opens, as before.
 */
export function linkPlan(href, library) {
  const { address, find, to, cite, page: at = null } = splitTarget(href);
  // a citation of a whole source (no passage, 2026-10-22) opens its row too
  const passage = !!(find || cite);
  const kept = passage ? paperRow(library, address) : null;
  const row = passage ? rowForAddress(library, address) || (kept && kept.type === 'pdf' && kept.path ? kept : null) : null;
  if (row) return { address, find, to, page: at, row, key: `i:${row.id}` };
  const k = kindOf(address);
  const page = k.kind === 'web' || k.kind === 'local' || k.kind === 'disk';
  let key = page && !/^file:/i.test(address) ? `l:${addressKey(k.url)}` : '';
  if (!key && find && address.startsWith('/')) key = `l:${addressKey(fileAddress(address))}`;
  return { address, find, to, page: at, row: null, key };
}

/**
 * The saved page whose copy a path (or file: address) is, or null: a tab kept while it showed the copy's file comes back
 * as the page (Stage.jsx; 2026-11-21, a saved page opens at its address).
 */
export function copyRowAt(library, address) {
  const where = String(address || '').trim();
  if (!/^file:\/\//i.test(where) && !where.startsWith('/')) return null;
  const row = rowForAddress(library, where);
  return keepsCopy(row) ? row : null;
}

/** A kept tab's key (stageSnapshot's `{ item }` or `{ address }`): a path is spelled as a file: address, as a file's tab is. */
function keptKey(entry) {
  if (!entry) return '';
  if (entry.item) return `i:${entry.item}`;
  const where = String(entry.address || '');
  const key = addressKey(where.startsWith('/') ? `file://${where}` : where);
  return key ? `l:${key}` : '';
}

/**
 * What a tab is for "is it open already": the library row it shows, else where it is; a blank tab is nothing. A tab given
 * back after ⌘R or a relaunch and not shown yet (`restore`, MATH-10) is what it will show.
 */
export function tabKey(tab) {
  if (!tab) return '';
  if (tab.restore) return keptKey(tab.restore);
  if (tab.item) return `i:${tab.item}`;
  const where = tab.file && tab.file.path ? `file://${tab.file.path}` : tab.pdf ? tab.pdf.url : tab.url;
  const key = addressKey(where);
  return key ? `l:${key}` : '';
}

/**
 * Where something being opened goes (the design's openInStage): the tab that already shows it comes forward; a blank tab
 * in front is used; otherwise a new tab at the end, however many there are (Hudson, 2026-11-20: "Get rid of the tab
 * limit"; it was 15 from 2026-09-23). `newTab` (a ⌘-click on a link): a tab of its own even when one already shows it,
 * still the blank tab in front.
 * Answers { focus: index } | { replace: index } | { append: true }.
 */
export function placeTab(tabs, activeIndex, key, { newTab = false, also = '' } = {}) {
  // `also`: another key the same thing may be open under (a library row's address, opened as a page before it was saved).
  const at = key && !newTab ? tabs.findIndex((tab) => tabKey(tab) === key || (!!also && tabKey(tab) === also)) : -1;
  if (at >= 0) return { focus: at };
  const front = tabs[activeIndex];
  if (front && tabKey(front) === '' && !front.pdf && !front.file && !front.claimed) return { replace: activeIndex }; // `claimed`: something is on its way into it
  return { append: true };
}

/* ------------------------------------------------------------------ kept across ⌘R and quitting (MATH-10) */

// A place a tab can be opened at again: a page, a local server, a file. Main keeps http, https and file addresses and
// absolute paths (main/store/projects.cjs cleanStage), never about:; a sandbox: address names nothing to open.
const REOPENS = new Set(['web', 'local', 'disk', 'file']);
const reopens = (address) => !!address && address.length <= 2048 && !/^about:/i.test(address)
  && (/^(https?|file):/i.test(address) || address.startsWith('/')) && REOPENS.has(kindOf(address).kind);

/** What one tab is kept as: `{ item, title }` for a library row, `{ address, title }` for a place; null when it is not kept. */
/** What a tab just closed is brought back by (⌘⇧T, 2026-11-15): as a kept tab, and one a link opened from another tab too. */
export const closedEntry = (tab) => keptTab(tab ? { ...tab, from: null } : tab);
/** How many closed tabs ⌘⇧T can bring back. */
export const CLOSED_MAX = 25;

function keptTab(tab) {
  if (!tab || tab.from) return null; // a popup is its page's: a sign-in, a window it opened
  if (tab.restore) return tab.restore.item ? { item: tab.restore.item, title: tab.restore.title || '' } : { address: tab.restore.address, title: tab.restore.title || '' };
  if (tab.item) return { item: tab.item, title: (tab.row && tab.row.name) || '' };
  if (tab.file && (tab.file.kind === 'loading' || tab.file.kind === 'error')) return null;
  const address = String((tab.pdf ? tab.pdf.input || tab.pdf.url : tab.file && tab.file.path ? tab.file.path : tab.url) || '').trim();
  if (!reopens(address)) return null;
  const title = tab.pdf ? tab.pdf.name : tab.file && tab.file.name ? tab.file.name : (tab.web && tab.web.title) || '';
  return { address, title: String(title || '').slice(0, 200) };
}

/**
 * The Stage's tabs as main keeps them (MATH-10): `{ active, tabs }`, each tab a library row `{ item, title }` or a place
 * `{ address, title }` — a pdf by its input (its address on the web, its path on disk), a file by its path, a page where
 * it is now (`tab.url` follows the page). Blank tabs, popups and files still loading or that failed are not kept; nor is
 * anything a tab holds (bytes, ink, sections, a passage, the page's history). A tab given back and not shown yet is kept
 * as it was given. `active` is the tab in front among those kept (0 when it is not kept).
 */
export function stageSnapshot(tabs, activeId) {
  const list = tabs || [];
  const front = list.find((t) => t.id === activeId) || list[0];
  const out = [];
  let active = 0;
  for (const tab of list) {
    const kept = keptTab(tab);
    if (!kept) continue;
    if (tab === front) active = out.length;
    out.push(kept);
  }
  return { active, tabs: out };
}

/** A tab nothing has been opened in: what the Stage starts with, and what ⌘T makes. */
const untouched = (tab) => !!tab && tabKey(tab) === '' && !tab.pdf && !tab.file && !tab.claimed && !tab.opened && !tab.pendingFind;

/**
 * The kept tabs given back (Stage, MATH-10) to the tabs open now. `saved` is main's `{ active, tabs }`; `make(entry)` a tab
 * for a kept entry that is not shown yet. A library row no longer in `library` is gone. What was opened before the kept
 * tabs came back (a pdf from the all-projects screen, a link) is kept, once: where it was kept, else after the kept ones;
 * a lone untouched tab gives way.
 * → { tabs, front }: `front` the tab to put in front, a kept one, or null to leave the one in front as it is (anything was
 * opened meanwhile, or nothing came back: then `tabs` is `open` itself).
 */
export function restoreTabs(open, saved, library, make) {
  const now = open || [];
  const entries = saved && Array.isArray(saved.tabs) ? saved.tabs : [];
  const lone = now.length === 1 && untouched(now[0]);
  const kept = lone ? [] : now;
  const rows = new Set((library || []).filter(onStage).map((row) => row.id));
  const used = new Set(), keys = new Set();
  const out = [], made = []; // made: [index in saved.tabs, tab] for the tabs made here
  entries.forEach((entry, i) => {
    if (!entry || (entry.item && !rows.has(entry.item))) return;
    const key = keptKey(entry);
    if (!key || keys.has(key)) return;
    keys.add(key);
    const same = kept.find((t) => !used.has(t.id) && tabKey(t) === key);
    if (same) { used.add(same.id); out.push(same); return; }
    const tab = make(entry);
    out.push(tab);
    made.push([i, tab]);
  });
  for (const t of kept) if (!used.has(t.id)) out.push(t);
  if (!made.length) return { tabs: now, front: null }; // nothing new: the tabs as they are
  if (kept.length) return { tabs: out, front: null };
  const want = saved && Number.isInteger(saved.active) ? saved.active : 0;
  const pick = made.find(([i]) => i >= want) || made[made.length - 1];
  return { tabs: out, front: pick[1].id };
}

/** How long a preview's first page is waited for, retried every WAKE_RETRY_MS while it fails. */
export const WAKE_MS = 60_000;
export const WAKE_RETRY_MS = 3_000;

/**
 * What a preview's tab shows before its first page (2026-10-04: a sandbox asleep can take seconds, and its first load can
 * fail while it wakes). `web` the tab's page state (main's browser:state, `drawn` once a page arrived), `since` when this
 * wait began (0: it begins now), `now`. → 'waking' from the click on (the message; a failed load is retried meanwhile),
 * 'failed' after WAKE_MS (Couldn't load, Retry), or null: the page as it is (a page drawn once, a tab that is no preview).
 */
export function previewWait({ preview, web, since, now }) {
  if (!preview || (web && web.drawn)) return null;
  return since && now - since >= WAKE_MS ? 'failed' : 'waking';
}

/** A sandbox preview's repository in a few words: "manifund" for manifund/manifund; '' when it is not known. */
export const previewName = (row) => String((row && row.name) || '').split('/').filter(Boolean).pop() || '';

/** Where a tab is closed from, which tab is in front afterwards (the one to its right, else to its left). */
export function afterClose(count, activeIndex, closedIndex) {
  const left = count - 1;
  if (left <= 0) return -1;
  if (closedIndex < activeIndex) return activeIndex - 1;
  return Math.min(activeIndex, left - 1);
}

// The tab strip's widths, as Chrome's (2026-10-18): a tab is 220px while there is room, shares the room when there is
// not, and stops at 36px (a 20px × with 8px each side); past that the strip scrolls.
export const TAB_MAX_W = 220;
export const TAB_MIN_W = 36;
export const TAB_NARROW_W = 90; // below it the title goes
export const TAB_ICON_X_W = 56; // the tab in front keeps its icon beside the × from here up
export const TAB_ICON_SIDE_W = 50; // a tab not in front keeps its icon beside its × under the pointer from here up

/** How wide each tab is, given the room the strip has for tabs (px) and how many there are. */
export function tabWidth(room, count) {
  if (!(count > 0)) return TAB_MAX_W;
  const share = Math.floor((Number(room) || 0) / count);
  return Math.max(TAB_MIN_W, Math.min(TAB_MAX_W, share));
}

/**
 * What a tab of this width shows: 'full' (icon, title, ×); 'icon', a tab not in front: its icon alone, which the ×
 * takes the place of under the pointer; 'icon-x', the tab in front: icon and × without the title; 'x', the tab in
 * front too narrow for both: the × alone. The icon and the × never share a spot.
 */
export function tabLook(width, active) {
  if (width >= TAB_NARROW_W) return 'full';
  if (!active) return 'icon';
  return width >= TAB_ICON_X_W ? 'icon-x' : 'x';
}

/** What the tab's hover card says under its title: the site for a page, the path for a file. */
export function tabPlace(value) {
  const v = String(value || '');
  if (!v || v === 'about:blank') return '';
  if (/^[~/]/.test(v)) return v;
  if (/^file:\/\//i.test(v)) { try { return decodeURIComponent(new URL(v).pathname); } catch { return v; } }
  const host = v.replace(/^https?:\/\/(www\.)?/i, '').split(/[/?#]/)[0];
  return host || v;
}

/** A library row the Stage can show: anything but a note (notes open in the middle) or a pasted image. */
export function onStage(row) {
  if (!row || isNote(row) || row.type === 'workspace' || row.type === 'child') return false;
  if (row.type === 'folder') return !!(row.url || row.folder_path); // a repository's folder shows its address, a plain one itself
  return !!(row.url || row.path);
}

/** A bare host with a path, as typed into an address bar ("example.com/a"), and not an arXiv id. */
const bareHost = (v) => !/\s/.test(v) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(v) && !/^\d{4}\.\d{4,5}$/.test(v);
/** A path by its spelling: from /, ~/, ./ or ../, a file: address, or a relative name with an extension. */
const pathLike = (v) => /^(\.{0,2}\/|~\/|file:\/\/)/i.test(v) || (/^[\w.-]+(\/[\w.-]+)*\.[a-z0-9]{1,8}$/i.test(v) && !bareHost(v));

/** Something to go to rather than to search for: an address, an id or remote the library knows, a local port, a path. */
export function looksLikePlace(value) {
  const v = String(value || '').trim();
  if (!v || /\s/.test(v)) return false;
  return looksAddable(v) || /^https?:\/\//i.test(v) || /^:?\d{2,5}(\/.*)?$/.test(v) || /^localhost(:\d+)?(\/.*)?$/i.test(v) || bareHost(v) || pathLike(v);
}

const hay = (row) => [row.name, row.url || '', row.path || '', kindLabel(row)].join(' ').toLowerCase();
const SHOWN = 6;

/**
 * The address field's list (the design's stageRows). Typed text that names a place is one row: the library's row for it
 * when there is one (`found`, library.lookupItem's answer, may still be on its way), else the place itself. Anything
 * else lists what this workspace holds, then the rest of the library — never notes, which open in the middle — and a
 * web search for the words. The last row always chooses a file from the computer.
 * Rows: { kind: 'item', key, row, here } | { kind: 'place', key, input } | { kind: 'search', key, input } | { kind: 'disk', key }.
 */
export function stageRows({ query, library, inRail, found }) {
  const typed = String(query || '').trim();
  const rows = [];
  if (typed && looksLikePlace(typed)) {
    if (found && found.row && onStage(found.row)) rows.push({ kind: 'item', key: found.row.id, row: found.row, here: inRail(found.row.id) });
    else rows.push({ kind: 'place', key: `place:${typed}`, input: typed });
  } else {
    const needle = typed.toLowerCase();
    const hit = (row) => onStage(row) && (!needle || hay(row).includes(needle));
    const here = library.filter((row) => inRail(row.id) && hit(row)).slice(0, SHOWN);
    const rest = library.filter((row) => !inRail(row.id) && hit(row)).slice(0, SHOWN);
    for (const row of here) rows.push({ kind: 'item', key: row.id, row, here: true });
    for (const row of rest) rows.push({ kind: 'item', key: row.id, row, here: false });
    if (typed) rows.push({ kind: 'search', key: `search:${typed}`, input: typed });
  }
  rows.push({ kind: 'disk', key: 'disk' });
  return rows;
}

/** A csv or tsv as rows of cells: quoted fields may hold the delimiter, doubled quotes and line breaks. At most `limit` rows. */
export function parseTable(text, delimiter = ',', limit = 5000) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = String(text || '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
      continue;
    }
    if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
      if (rows.length >= limit) return rows;
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
