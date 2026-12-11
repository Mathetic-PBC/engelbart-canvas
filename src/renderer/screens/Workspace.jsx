import React from 'react';
import { api, errorMessage } from '../api.js';
import { shortcutsNow } from '../model/shortcuts.js';
import { matches as matchesShortcut } from '../../shared/shortcuts.cjs';
import Rail from '../workspace/Rail.jsx';
import DocTabs from '../workspace/DocTabs.jsx';
import NotePicker from '../workspace/NotePicker.jsx';
import { noteClosed, closedNotes } from '../model/closed-notes.js'; // ⌘T's closed notes (2026-12-11)
import { BART_ITEM, CHAT_ITEM, BRAINSTORM_ITEM, DISCOVER_ITEM, CREATE_ITEM, askStarted, askProgressed, madeToOpen } from '../workspace/DocEditor.jsx';
import DocPane from '../workspace/DocPane.jsx';
import DocEditor from '../workspace/DocEditor.jsx';
import BartWindow from '../workspace/BartWindow.jsx';
import { threadAt, threadLines, placeWindow, pulledBox, within, readWindows, writeWindows, refOfKey, WINDOWS_KEY } from '../model/bart-window.js';
import GettingStarted from '../workspace/GettingStarted.jsx';
import { EMPTY_HINT, discoverPapers, stepsHere } from '../model/getting-started.js';
import RightPane, { RIGHT_MODES } from '../workspace/RightPane.jsx';
import { kindOf, Expand, Collapse } from '../ui/Icons.jsx';
import { PanelCloseIcon, PanelOpenIcon } from '../ui/SidebarIcons.jsx';
import { hasTag, isNote } from '../model/kind.js';
import { nextUntitled } from '../model/names.js';
import { OPEN_IN_BROWSER } from '../model/address.js';
import { adoptSession, dropSession, SHOW_TERMINAL } from '../terminal/sessions.js';
import { letGoNotes, mentionRows, mentionedIds, pickedChanges, contentHolds, ZOTERO_ROW } from '../model/rail.js';
import { useAskedSearch } from '../workspace/useContentSearch.js';
import { useFolderFiles } from '../workspace/useFolderFiles.js';
import { useZoteroStatus, useZoteroFinding, useZoteroWaiting } from '../workspace/useZoteroStatus.js';
import { zoteroChipAction } from '../model/zotero.js';
import { atLeast, dayPlaces, flatWorkspaces, nextPlace } from '../model/nav.js';
import { READY_STATES, agentEntries, byOpened, firstMade, indexTree, keptAgents, markAgent, noteOpened, repoEntries, rollUp, shortcutProjects, summarize, visited } from '../model/sidebar.js';
import { connectInbox, dockLine } from '../model/connect.js';
import RecentPages from '../workspace/RecentPages.jsx';
import { onStage, savesPageCopy } from '../model/stage.js';
import { paperState, savePaper } from '../model/guide.js';
import { buildLine, placeAnswer, placeTitle, retitle, askedAt, migrateChatLines, madeKey, madeMentionOf, researchLine, REPLY_RE, libMention } from '../model/doc.js';
import { cardOfAnswer, questionOf } from '../../main/bart/card.cjs';
import { fallbackAgent } from '../model/route.js';
// An ask's id, as the editor makes them (DocEditor newAskId): a research box this window puts in (askBart) takes one.
const newAskId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
import { findAskLine, findBuildLine } from '../model/askLine.js';
import { openBeside, closePane, panesFor, withPanes } from '../model/panes.js';
import { citedDoc, passageLine } from '../model/cite-open.js';
import { createSideTracker, docClose, docHasKeys } from '../model/key-side.js';
import { spellKeyOf, spellOn, subscribeSpelling, spellingVersion, addFrontNote } from '../model/spelling.js';
import DocFind from '../workspace/DocFind.jsx';
import { addDropped } from '../model/drop.js';
import { addOrFind } from '../model/add-or-find.js';
import { createDocSync } from '../model/doc-sync.js';
import { askEntry, answerOf, continueLines, importedInto, runningBack } from '../pdf/canvas.js';
import { buildRequestOf } from '../../main/bart/question.cjs';
import ProjectPostIts from '../post-its/ProjectPostIts.jsx';
import BuildPanel from '../workspace/BuildPanel.jsx';
import BuildReject from '../workspace/BuildReject.jsx';
import BuildReview from '../workspace/BuildReview.jsx';
import PostItBuild from '../post-its/PostItBuild.jsx';
import PostItTask from '../post-its/PostItTask.jsx';
import { useSandboxes } from '../ui/SandboxProgress.jsx';
import { availableBuildNotifications, canOpenPreview, canOpenTerminal, repositoryClick, OPEN_SANDBOX_TERMINAL } from '../model/sandbox-notifications.js';
import SidebarTour, { TOUR_STEPS, tourSeen, markTourSeen } from '../workspace/SidebarTour.jsx';

// The import's "Open library" requests (App.jsx tourRequest) already taken, by their n: a project opened again later
// must not go back to its Welcome page or start the tour again.
let tourTaken = 0;

// The workspace screen (design 2026-09-17): a header in three columns — over the sidebar the window's lights and the
// sidebar's toggle (2026-10-07; Engelbart / project / parent workspaces until the sidebar took the project's name and the
// workspaces), the document tabs over the document, the Stage · Terminal switcher over the right pane — then sidebar,
// document, right pane. The sidebar folds away from its toggle or ⌘\, and stays folded across launches. The Stage
// (2026-09-23, Add - Mention Stage.dc.html) opens everything that is not a note: a sidebar row, an @mention, a link in
// the document or the terminal; its full screen takes the document's place, never the sidebar's.
// A project is a tree of workspaces (2026-09-18). Each workspace keeps its own view (2026-09-22): the note tabs it had
// open, the document in front, and where each document was scrolled to. Leaving a workspace and coming back — or
// quitting and reopening — shows it as it was left (state.json `views`, main/store/projects.cjs).
// The sidebar (workspace/Rail.jsx, 2026-10-07): the project and its switcher, Inbox, Agents, Connections, Library and Add
// sources, the workspaces worked in last, and this workspace's sources. Its Library and Search bring library items in, Add
// sources adds new ones, and a source's minus takes it out (meta.json `removed`); the Browser's Save and the @ menu add the
// page in front. ⌘J goes to the workspace an agent waits in, else round the ones used last (state.json `recent` and
// `agents`, model/nav.js); going to a workspace records it as used, typing in a document here as written in.
// Dragging the sidebar's edge resizes only the document; the right pane keeps its width until its own edge is dragged.
// Post-its (2026-09-22) float over all of it (post-its/ProjectPostIts.jsx).
// The middle column (MATH-23) can take the whole window: the document's full screen hides the sidebar and the right pane,
// the reverse of the Stage's. A note's or a workspace's mention clicked in a document opens its document in a pane to the
// right, Andy Matuschak's working notes style (model/panes.js, workspace/DocPane.jsx): two panes at most, side by side,
// each half the column; a mention clicked in the right one replaces it. Switching tab or workspace closes it.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const IMAGE_REF_RE = /\]\(img:([\w-]+)\)/g;
// A note or a library row by its name; `@[Name](ws:<id>)` is a workspace, `@[Name](lib:<folderId>:<path>)` a file in a
// library folder (MATH-22), which is no row of its own, and `@[Title](zotero:<key>)` a Zotero item (MATH-65), no row either.
const MENTION_RE = /@\[([^\]\n]+)\](?!\(ws:|\(lib:[\w-]+:|\(zotero:)/g;
const LIB_ID_RE = /@\[[^\]\n]+\]\(lib:([\w-]+)\)/g;
const SAVE_DELAY = 400;
// The files a run's answer stands for: its `bart> @[name](made:<askId>/<path>)` rows (main/bart/create.cjs), this run's only.
const madeIn = (lines, askId) => (lines || []).map((line) => { const m = REPLY_RE.exec(String(line)); return m ? madeMentionOf(m[2]) : null; }).filter((made) => made && made.askId === askId);
const EASE = 'cubic-bezier(.25,.1,.25,1)';

const basename = (value) => String(value || '').split('/').pop();
// Why a question from a highlight's note got no answer, as its box says it: the reply's words without "No answer.".
const paperFailure = (lines) => answerOf(lines).answer.replace(/^\*\*No answer\.\*\*\s*/, '');
// An answer's words, for naming the conversation an empty line started (2026-10-14): a card's question, else its text.
const answerText = (lines) => { const { answer } = answerOf(lines), asked = questionOf(cardOfAnswer(answer)); return (asked ? asked.title : answer).slice(0, 4000); };

function copiedLabel(copied) {
  const parts = ['Copied'];
  if (copied.files) parts.push(`${copied.files} file${copied.files === 1 ? '' : 's'}`);
  if (copied.missing) parts.push(`${copied.missing} missing`);
  return parts.join(' · ');
}

// `projectId`: the project open here. A note of another one is mentioned too (2026-10-16), and its card says so.
function describe(row, projectId) {
  const kind = kindOf(row);
  let summary;
  if (isNote(row)) summary = row.project_id === projectId ? 'A note in this project.' : 'A note in another project.';
  else if (hasTag(row, 'git')) summary = row.folder_path ? `Cloned at ${row.folder_path}` : (row.url || 'A repository.');
  else if (row.type === 'website') summary = row.url || 'A linked page.';
  else summary = row.folder_path || (row.path ? basename(row.path) : '');
  if (row.summary) summary = row.summary; // the catalog blurb, or a paper's abstract, once the sweep has written one
  return { ...row, title: row.name, summary, facts: `${kind.label}${row.last_edited ? ` · edited ${String(row.last_edited).slice(0, 10)}` : ''}` };
}

function Separator({ onDown, onMove, onUp, onReset, bare = false }) {
  return (
    <div role="separator" aria-orientation="vertical" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onReset} style={{ position: 'relative', flex: 'none', width: 1, background: bare ? 'transparent' : '#eaeaea', cursor: 'col-resize', touchAction: 'none' }}>
      <div style={{ position: 'absolute', inset: '0 -6px', zIndex: 4 }} />
    </div>
  );
}

const WS_TAB = { id: 'ws', title: 'Project' };
const ARCHIVE_TAB = 'archive:'; // an archived version's tab (2026-09-27: it opens in the middle, read-only, not on the Stage)
// The top-level project's page (2026-10-13): its own tab, opened from the project menu's Project page or the clock.
const PROJECT_TAB = 'project';
const VISITS_KEY = 'engelbart.recentPages'; // top-level project id → the pages opened there, for the clock (RecentPages.jsx)
// This machine's marks on the rows of Agents ({ [entry id]: { clicked, dismissed } }, model/sidebar.js keptAgents) and
// when each source was last opened ({ [library id]: ISO }, byOpened: a project's folder lists the newest first).
const AGENT_MARKS_KEY = 'engelbart.agentMarks';
const OPENED_KEY = 'engelbart.openedAt';
const readStored = (key) => { try { const held = JSON.parse(window.localStorage.getItem(key) || '{}'); return held && typeof held === 'object' && !Array.isArray(held) ? held : {}; } catch { return {}; } };
const writeStored = (key, value) => { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered */ } };
const BART_WINDOW_KEY = 'engelbart.bartWindow'; // where a Bart conversation's window was put last, and how large ({ x, y, w, h })
const BESIDE_KEY = 'engelbart.besidePanes'; // top-level project id → { "<workspace>\n<tab>": the panes open beside it } (model/panes.js)
const readBesides = (projectId) => { const held = readStored(BESIDE_KEY)[projectId]; return held && typeof held === 'object' && !Array.isArray(held) ? held : {}; };
const readVisits = (projectId) => { try { const all = JSON.parse(window.localStorage.getItem(VISITS_KEY) || '{}'); return Array.isArray(all[projectId]) ? all[projectId] : []; } catch { return []; } };
const AGENT_RANK = { failed: 4, needs: 3, unseen: 2 };
const FOOT_BUTTON = { padding: '3px 6px', border: 0, borderRadius: 5, background: '#fff', cursor: 'pointer', font: '400 15px/1.4 var(--font-sans)', color: '#8f8f8f', transition: 'color 120ms' };
const VIEW_SAVE_DELAY = 400;
const PANE_MIN = 240; // px: a column too narrow for two of these side by side scrolls sideways instead (MATH-23)
const NO_PANES = [];
const noChange = () => {}; // a Bart conversation's window is read, not written in (BartWindow.jsx)
// what of a window is remembered (model/bart-window.js windowEntry), to know when to write it again
const windowEntryKey = (win) => [win.id, win.docKey, win.found.anchor, win.found.nth, win.at, win.title, win.box, win.out, win.kept];
const noView = () => null; // a document beside the one in front keeps no scroll position: it opens at its top
const BESIDE_FIND = { right: 52 }; // ⌘F's card over the pane beside stops short of its × (DocPane)
const POST_ITS_HIDDEN = 'engelbart.postIts.hidden';
const TITLE_LINE = 27; // px from the window's top to the middle of its lights (src/main/index.cjs trafficLightPosition)
const TITLE_BAR = TITLE_LINE + 17; // a tab is 34px, its title in its middle
const SIDEBAR_HIDDEN = 'engelbart.sidebar.hidden';

/**
 * The document a tab stands for in this workspace (`topic`): its key in `docs` and what main reads it by (`ref`), with
 * the workspace whose document it is or the archived version's file. A note beside the document is its note's tab.
 */
const workspaceDoc = (id) => ({ key: `ws:${id}`, ref: { kind: 'workspace', workspaceId: id }, workspaceId: id, archive: null });
function docOf(tabId, topic) {
  if (tabId === 'ws') return topic ? workspaceDoc(topic.id) : { key: null, ref: null, workspaceId: null, archive: null };
  if (tabId === PROJECT_TAB) return { key: 'project', ref: { kind: 'project' }, workspaceId: null, archive: null };
  if (tabId.startsWith(ARCHIVE_TAB)) {
    if (!topic) return { key: null, ref: null, workspaceId: null, archive: null };
    const file = tabId.slice(ARCHIVE_TAB.length);
    return { key: `archive:${topic.id}:${file}`, ref: { kind: 'archive', workspaceId: topic.id, file }, workspaceId: null, archive: file };
  }
  return { key: `note:${tabId}`, ref: { kind: 'note', id: tabId }, workspaceId: null, archive: null };
}

/**
 * A workspace's remembered tabs, less notes that are gone, with their current names; `extra` is a note being opened
 * into it. The Workspace tab is the only workspace document in the strip (2026-09-25: "I should not be able to have two
 * workspace tabs open"); another workspace's tab remembered from the 2026-09-23 build is left behind.
 */
function restoredTabs(view, notesById, extra) {
  const tabs = [WS_TAB];
  for (const tab of (view && view.tabs) || []) {
    if (tabs.some((held) => held.id === tab.id) || tab.kind === 'workspace') continue;
    if (tab.id === PROJECT_TAB) { tabs.push({ id: PROJECT_TAB, title: tab.title || 'Project page' }); continue; }
    const row = notesById.get(tab.id);
    if (row) tabs.push({ id: tab.id, title: row.name });
  }
  if (extra && !tabs.some((held) => held.id === extra.id)) tabs.push(extra);
  const active = extra ? extra.id : view && tabs.some((tab) => tab.id === view.active) ? view.active : 'ws';
  return { tabs, active };
}

/** Every workspace of the tree by id, with its parent. */
function indexWorkspaces(roots) {
  const map = new Map();
  const walk = (list, parent) => { for (const node of list || []) { map.set(node.id, { node, parent }); walk(node.children, node); } };
  walk(roots, null);
  return map;
}

// A made file a Stage tab shows (its path, or its file:// address), as the editor knows it: { askId, rel, name } | null.
const MADE_PLACE = /\/\.created\/([\w-]+)\/(.+)$/;
function madeAt(place) {
  let where = String(place || '');
  if (/^file:/i.test(where)) { try { where = decodeURIComponent(new URL(where).pathname); } catch { return null; } }
  const m = MADE_PLACE.exec(where.replace(/\\/g, '/'));
  return m && !m[2].split('/').includes('..') ? { askId: m[1], rel: m[2], name: m[2].split('/').pop() } : null;
}
const MADE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

export default function Workspace({ tree, library, initialWorkspaceId, initialTab, initialViews, initialStage, style, active, reload, onClose, onHome, onOpenProject, onNewProject, onVisit, onError, connectSessions = [], onOpenConnect = () => {}, tourRequest = null, tourPaused = false }) {
  const project = tree.project;
  const index = React.useMemo(() => indexWorkspaces(tree.workspaces), [tree.workspaces]);
  const notesById = React.useMemo(() => new Map(library.filter(isNote).map((row) => [row.id, row])), [library]);
  const notesByIdRef = React.useRef(notesById); // as it is now, for a reveal that waits on the library
  notesByIdRef.current = notesById;
  const views = React.useRef(initialViews || {}); // workspace id → { active, tabs, positions }
  const [wantedId, setTopicId] = React.useState(initialWorkspaceId || null);
  const topicId = wantedId && index.has(wantedId) ? wantedId : (firstMade(tree.workspaces) ? firstMade(tree.workspaces).id : null);
  const here = topicId ? index.get(topicId) : null;
  const topics = here ? (here.parent ? here.parent.children : tree.workspaces) : tree.workspaces; // the current workspace's siblings
  const allWorkspaces = React.useMemo(() => flatWorkspaces(tree.workspaces), [tree.workspaces]);
  const [railWidth, setRailWidth] = React.useState(300);
  const [notePlus, setNotePlus] = React.useState(null); // the +'s note menu beside the tabs: the +'s rect while it is open
  const notePlusRef = React.useRef(null); // the + itself, for ⌘T in the middle canvas
  const [rightWidth, setRightWidth] = React.useState(null); // px, or null: half of what the sidebar leaves
  const [viewWidth, setViewWidth] = React.useState(() => window.innerWidth || 1440);
  React.useEffect(() => {
    const measure = () => setViewWidth(window.innerWidth || 1440);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const [opening] = React.useState(() => restoredTabs(topicId ? views.current[topicId] : null, notesById, initialTab || null));
  const [tabs, setTabs] = React.useState(opening.tabs);
  const [activeTab, setActiveTab] = React.useState(opening.active);
  const [docs, setDocs] = React.useState({});
  const [rightMode, setRightMode] = React.useState('stage');
  const stageRef = React.useRef(null);
  const [stageFull, setStageFull] = React.useState(false); // the right pane (the Stage or the terminal) takes the document's place
  // The document takes the whole window (MATH-23): no sidebar, no right pane. Never with the Stage's full screen: turning
  // either on turns the other off.
  const [docFull, setDocFull] = React.useState(false);
  const toggleStageFull = () => { if (!stageFull) setDocFull(false); setStageFull(!stageFull); };
  // What is in front in the Stage when @bart is asked (MATH-27): only while the Stage shows; main reads a pdf's ink from it.
  const stageShown = React.useRef(false);
  stageShown.current = rightMode === 'stage' && !docFull;
  const stageNow = React.useCallback(() => {
    if (!stageShown.current || !stageRef.current || typeof stageRef.current.front !== 'function') return null;
    try { return stageRef.current.front(); } catch { return null; }
  }, []);
  const toggleDocFull = () => { if (!docFull) setStageFull(false); setDocFull(!docFull); };
  // What opens on the right (the Stage or the terminal) brings the right pane back from the document's full screen.
  const showRight = React.useCallback((mode) => { setRightMode(mode); setDocFull(false); }, []);
  const [stageFront, setStageFront] = React.useState(null); // the library row the Stage shows in front, for the sidebar
  const showStage = React.useCallback(() => showRight('stage'), [showRight]);
  // A link clicked in the terminal opens on the Stage (which adds the tab); the pane turns to show it.
  React.useEffect(() => {
    const show = () => showRight('stage');
    window.addEventListener(OPEN_IN_BROWSER, show);
    return () => window.removeEventListener(OPEN_IN_BROWSER, show);
  }, [showRight]);
  // What a Build's run step got running (main/build/run-step.cjs), opened from Review: a web UI in a Stage tab, a terminal
  // program's session (main's) in the terminal. A desktop app's window comes forward by itself (main).
  React.useEffect(() => api.onBuildRun((event) => {
    if (event && event.kind === 'closed' && event.sessionId) { dropSession(event.sessionId); return; }
    if (!event || event.projectId !== project.id) return;
    if (event.kind === 'ui' && event.url) window.dispatchEvent(new CustomEvent(OPEN_IN_BROWSER, { detail: { url: event.url } }));
    else if (event.kind === 'terminal' && event.session) {
      adoptSession(event.session, project.id).then(() => {
        showRight('terminal');
        window.dispatchEvent(new CustomEvent(SHOW_TERMINAL, { detail: { id: event.session.id } }));
      }).catch(() => {});
    }
  }), [project.id, showRight]);
  // A shell in a repository's sandbox (SandboxProgress.jsx's openTerminal): a tab of this project's terminal pane, the
  // one already there when it was open, shown in front unless the preview is (`show`).
  React.useEffect(() => {
    const onOpen = (event) => {
      const { session, show } = event.detail || {};
      if (!session || !session.id) return;
      adoptSession(session, project.id).then(() => {
        if (show) showRight('terminal');
        window.dispatchEvent(new CustomEvent(SHOW_TERMINAL, { detail: { id: session.id } })); // its tab, in front in the pane
      }).catch(() => {});
    };
    window.addEventListener(OPEN_SANDBOX_TERMINAL, onOpen);
    return () => window.removeEventListener(OPEN_SANDBOX_TERMINAL, onOpen);
  }, [project.id, showRight]);
  const [flashId, setFlashId] = React.useState(null); // a row that just arrived in the sidebar
  const flashTimer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(flashTimer.current), []);
  const flash = React.useCallback((id) => { clearTimeout(flashTimer.current); setFlashId(id); flashTimer.current = setTimeout(() => setFlashId(null), 1700); }, []);
  const [postItDrag, setPostItDrag] = React.useState({ active: false, over: false });
  const [postItTrash, setPostItTrash] = React.useState(0); // how many post-its are in the trash (main keeps them a week)
  const onPostItDrag = React.useCallback((drag) => { setPostItDrag({ active: !!drag.active, over: !!drag.over }); }, []);
  // The toggle at the sticky note's lower right (2026-09-25): all post-its out of sight or back, remembered across launches.
  const [postItsHidden, setPostItsHidden] = React.useState(() => { try { return window.localStorage.getItem(POST_ITS_HIDDEN) === '1'; } catch { return false; } });
  React.useEffect(() => { try { window.localStorage.setItem(POST_ITS_HIDDEN, postItsHidden ? '1' : '0'); } catch { /* not remembered */ } }, [postItsHidden]);
  const showPostIts = React.useCallback(() => setPostItsHidden(false), []);
  // The sidebar folded away (2026-10-07: its toggle in the title bar, or ⌘\), remembered across launches.
  const [railHidden, setRailHidden] = React.useState(() => { try { return window.localStorage.getItem(SIDEBAR_HIDDEN) === '1'; } catch { return false; } });
  React.useEffect(() => { try { window.localStorage.setItem(SIDEBAR_HIDDEN, railHidden ? '1' : '0'); } catch { /* not remembered */ } }, [railHidden]);
  // Starred sources (the sidebar's Starred): this project's, kept by main in state.json; another window's stars arrive too.
  const [starred, setStarred] = React.useState([]);
  React.useEffect(() => {
    let live = true;
    setStarred([]);
    api.starred(project.id).then((ids) => { if (live && Array.isArray(ids)) setStarred(ids); }).catch(() => {});
    const off = api.onStarred((change) => { if (live && change && change.projectId === project.id && Array.isArray(change.ids)) setStarred(change.ids); });
    return () => { live = false; off(); };
  }, [project.id]);
  const starRow = React.useCallback((row, on) => {
    setStarred((now) => (on ? [...now.filter((id) => id !== row.id), row.id] : now.filter((id) => id !== row.id))); // at once; main's answer follows
    api.setStarred(project.id, row.id, on).then((ids) => { if (Array.isArray(ids)) setStarred(ids); }).catch(onError);
  }, [project.id, onError]);
  const [openPage, setOpenPage] = React.useState(null); // the page in front in the Browser: { input, title, bytes, tabId, webPage } | null
  const [pageInfo, setPageInfo] = React.useState(null); // what the library holds for it: { input, row, addable, found }
  const [images, setImages] = React.useState({}); // library image id → object URL
  // Each pane's editor (pane 0: the document in front), for Escape and the title's Enter.
  const editorRefs = React.useRef([]);
  const editorRefAt = (i) => editorRefs.current[i] || (editorRefs.current[i] = React.createRef());
  const wantTitleFocus = React.useRef(false); // a topic or note was just created: the caret belongs in its title
  const wantEndFocus = React.useRef(null); // the id of a note made on the Stage's page (noteOnPage): the caret belongs at its end
  const pending = React.useRef(new Map());
  const railBox = React.useRef(null);
  const rightBox = React.useRef(null);

  const topic = topics.find((candidate) => candidate.id === topicId) || null;
  // The document open beside the one in front (model/panes.js). It stays with the workspace and the tab it was opened
  // beside (2026-11-22, Hudson: "If I go to a new tab and then go back, it gets rid of the side by side. So that needs to
  // save somewhere"; until then it closed whenever either changed): one list for each, kept in this machine's storage
  // beside the clock's pages, so it is there after the tab is left and come back to, and when the app opens again. One
  // whose note or workspace is gone is not shown.
  const [besides, setBesides] = React.useState(() => readBesides(project.id));
  const besideFor = `${topicId || ''}\n${activeTab}`;
  const besideForRef = React.useRef(besideFor);
  besideForRef.current = besideFor;
  const beside = React.useMemo(() => panesFor(besides, besideFor, (pane) => (pane.kind === 'workspace' ? index.has(pane.id) : notesById.has(pane.id))), [besides, besideFor, index, notesById]);
  const setBeside = React.useCallback((next) => setBesides((all) => {
    const key = besideForRef.current, now = panesFor(all, key);
    return withPanes(all, key, typeof next === 'function' ? next(now) : next);
  }), []);
  React.useEffect(() => { const all = readStored(BESIDE_KEY); all[project.id] = besides; writeStored(BESIDE_KEY, all); }, [besides, project.id]);
  // Every pane's document. Pane 0 is the one in front: this workspace's (the Workspace tab), an archived version of it
  // (read-only), or a note's. Pane 1, beside it, is a note's, as that note's tab would be, or another workspace's.
  const paneDocs = React.useMemo(() => [docOf(activeTab, topic), ...beside.map((pane) => (pane.kind === 'workspace' ? workspaceDoc(pane.id) : docOf(pane.id, topic)))], [activeTab, topic && topic.id, beside]); // eslint-disable-line react-hooks/exhaustive-deps
  const { key: docKey, ref: docRef, workspaceId: docWorkspaceId, archive: docArchive } = paneDocs[0];

  // Remember where we are, so the app reopens here.
  React.useEffect(() => { if (topic && onVisit) onVisit(topic.id); }, [topic && topic.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------------------------------------- views */

  // A workspace's view is saved a moment after it changes, and at once when the editor lets go of a document.
  const viewTimers = React.useRef(new Map());
  const saveView = React.useCallback((workspaceId, now) => {
    clearTimeout(viewTimers.current.get(workspaceId));
    viewTimers.current.delete(workspaceId);
    const send = () => { viewTimers.current.delete(workspaceId); const view = views.current[workspaceId]; if (view) api.setView(project.id, workspaceId, view).catch(() => {}); };
    if (now) send(); else viewTimers.current.set(workspaceId, setTimeout(send, VIEW_SAVE_DELAY));
  }, [project.id]);
  React.useEffect(() => () => {
    for (const [workspaceId, timer] of viewTimers.current) { clearTimeout(timer); const view = views.current[workspaceId]; if (view) api.setView(project.id, workspaceId, view).catch(() => {}); }
    viewTimers.current.clear();
  }, [project.id]);
  // The tabs and the document in front, whenever either changes (switching workspace swaps both at once).
  React.useEffect(() => {
    if (!topicId) return;
    const held = views.current[topicId] || { positions: {} };
    const open = tabs.filter((tab) => tab.id !== 'ws').map((tab) => ({ id: tab.id, title: tab.title }));
    if (held.active === activeTab && JSON.stringify(held.tabs) === JSON.stringify(open)) return;
    views.current[topicId] = { ...held, active: activeTab, tabs: open };
    saveView(topicId);
  }, [topicId, tabs, activeTab, saveView]);
  // Where a document was scrolled to, in the workspace it was read in (the editor says which).
  const recordPosition = React.useCallback(({ scope, key, position, now }) => {
    const held = views.current[scope] || { active: 'ws', tabs: [], positions: {} };
    const positions = { ...held.positions };
    delete positions[key]; // the most recent last: the oldest go first when there are too many
    positions[key] = position;
    views.current[scope] = { ...held, positions };
    saveView(scope, now);
  }, [saveView]);
  const viewOf = React.useCallback((scope, key) => (views.current[scope] && views.current[scope].positions[key]) || null, []);

  /* ------------------------------------------------------------ documents */

  // Every pane's document is read once, when first shown; a read under way is not asked again while another pane is typed in.
  const reading = React.useRef(new Set()); // doc keys being read
  const changeDocRef = React.useRef(null); // changeDoc, defined below
  React.useEffect(() => {
    for (const { key, ref } of paneDocs) {
      if (!key || !ref || docs[key] !== undefined || reading.current.has(key)) continue;
      reading.current.add(key);
      const read = ref.kind === 'archive' ? api.readArchive(project.id, ref.workspaceId, ref.file).then((got) => got.text) : api.readDoc(project.id, ref);
      read.then((text) => {
        // A document from before the router (2026-10-12, doc.js migrateChatLines): its answered `@bart` lines become
        // `@chat`, saved as an ordinary edit. An archived version is read as it was.
        const moved = ref.kind === 'archive' ? { text, count: 0 } : migrateChatLines(text);
        setDocs((current) => (current[key] === undefined ? { ...current, [key]: moved.text } : current));
        if (moved.count) changeDocRef.current(key, ref, moved.text);
      }).catch((error) => onError(error)).finally(() => { reading.current.delete(key); });
    }
  }, [paneDocs, docs, project.id, onError]);

  // The same document open in another window (2026-10-03, model/doc-sync.js): main announces each save that changed it.
  // With no edits of this window's own waiting to be saved, the new text is taken. With some, nothing is lost silently:
  // their save waits until the person picks, in a notice over the document, Keep mine (written over theirs) or Take
  // theirs (these edits are dropped).
  const conflictsRef = React.useRef({}); // doc key → { text, revision }: saved elsewhere over edits here
  const [conflicts, setConflicts] = React.useState({});
  const putConflict = React.useCallback((key, change) => {
    const next = { ...conflictsRef.current };
    if (change) next[key] = change; else delete next[key];
    conflictsRef.current = next;
    setConflicts(next);
  }, []);
  const docSync = React.useRef(null);
  if (!docSync.current) {
    docSync.current = createDocSync({
      hasEdits: (key) => pending.current.has(key),
      take: (key, text) => setDocs((current) => (current[key] === undefined || current[key] === text ? current : { ...current, [key]: text })),
      conflict: (key, change) => putConflict(key, change),
    });
  }
  React.useEffect(() => api.onDocChanged((change) => {
    // `loose`: a note that is no project's (a daily note), whichever project's window saved it.
    if (change && (change.projectId === project.id || change.loose) && typeof change.key === 'string') docSync.current.announced(change.key, change);
  }), [project.id]);

  const flush = React.useCallback((key) => {
    const entry = pending.current.get(key);
    if (!entry) return undefined;
    clearTimeout(entry.timer);
    if (conflictsRef.current[key]) return undefined; // until Keep mine or Take theirs
    pending.current.delete(key);
    docSync.current.saving(key);
    let revision;
    return api.writeDoc(project.id, entry.ref, entry.text)
      .then((out) => { revision = out && out.revision; })
      .catch((error) => onError(error))
      .finally(() => { docSync.current.saved(key, revision); });
  }, [project.id, onError]);

  const keepMine = React.useCallback((key) => {
    const held = conflictsRef.current[key];
    if (!held) return;
    docSync.current.seen(key, held.revision);
    putConflict(key, null);
    flush(key);
  }, [flush, putConflict]);
  const takeTheirs = React.useCallback((key) => {
    const held = conflictsRef.current[key];
    if (!held) return;
    const entry = pending.current.get(key);
    if (entry) { clearTimeout(entry.timer); pending.current.delete(key); }
    putConflict(key, null);
    docSync.current.seen(key, held.revision);
    setDocs((current) => ({ ...current, [key]: held.text }));
  }, [putConflict]);

  // A document's text changes: from an editor (any pane's), or from an @bart answer (any document).
  const changeDoc = React.useCallback((key, ref, text) => {
    setDocs((current) => ({ ...current, [key]: text }));
    const previous = pending.current.get(key);
    if (previous) clearTimeout(previous.timer);
    pending.current.set(key, { ref, text, timer: setTimeout(() => flush(key), SAVE_DELAY) });
  }, [flush]);
  changeDocRef.current = changeDoc;

  // Typing here makes this the workspace written in last (state.json `recent`): told at once when it was another one, then
  // at most every half minute. Only what is typed counts, not an answer landing or the editor tidying its ends.
  const mainRef = React.useRef(null);
  const lastEdit = React.useRef({ id: null, at: 0 });
  // A pane's editor changed its document (`key`, `ref`): a note typed in beside the document is still this workspace
  // written in; another workspace's document beside it is that workspace.
  const onDocChange = React.useCallback((key, ref, text) => {
    if (ref && ref.kind === 'archive') return; // an archived version is only read
    if (ref && ref.kind === 'workspace' && unmentionRef.current) unmentionRef.current(ref.workspaceId, docsRef.current[key], text);
    if (key && ref) changeDoc(key, ref, text);
    const typed = mainRef.current && mainRef.current.contains(document.activeElement);
    const now = Date.now(), last = lastEdit.current;
    const wrote = ref && ref.kind === 'workspace' ? ref.workspaceId : topic && topic.id;
    if (!typed || !wrote || (last.id === wrote && now - last.at < 30000)) return;
    lastEdit.current = { id: wrote, at: now };
    api.recordEdit(project.id, wrote).catch(() => {});
  }, [changeDoc, topic, project.id]);

  React.useEffect(() => () => {
    for (const key of [...pending.current.keys()]) flush(key);
  }, [flush]);
  // Leaving the project with a notice unanswered: the edits made here are what was on screen last, so they are saved.
  const flushRef = React.useRef(flush);
  flushRef.current = flush;
  React.useEffect(() => () => {
    const held = Object.keys(conflictsRef.current);
    conflictsRef.current = {};
    for (const key of held) flushRef.current(key);
  }, []);

  /* ------------------------------------------------------ the Welcome walkthrough */

  // A new user's first project (2026-10-09, workspace/GettingStarted.jsx; main's store/getting-started.cjs): steps 1 and 2
  // under the title of the Welcome workspace, 3 to 5 under the one picked at step 2. A step is ticked here when it is done:
  // the Library opened (1), @brainstorm (3) and @discover (4) sent, a question asked about a highlight (5).
  const [walk, setWalk] = React.useState(null);
  const walkRef = React.useRef(null);
  walkRef.current = walk;
  React.useEffect(() => {
    let alive = true;
    setWalk(null);
    api.gettingStarted(project.id).then((value) => { if (alive) setWalk(value || null); }).catch(() => {});
    return () => { alive = false; };
  }, [project.id]);
  const changeWalk = React.useCallback((change) => {
    const now = walkRef.current;
    if (!now || now.hidden) return;
    const tick = (change.tick || []).filter((n) => !now.ticked.includes(n));
    const untick = (change.untick || []).filter((n) => now.ticked.includes(n));
    if (!tick.length && !untick.length && !change.hidden) return;
    setWalk({ ...now, ticked: [...now.ticked, ...tick].filter((n) => !untick.includes(n)).sort((a, b) => a - b), hidden: !!change.hidden });
    api.setGettingStarted(project.id, { tick, untick, hidden: !!change.hidden }).then((next) => { if (next) setWalk(next); }).catch(() => {});
  }, [project.id]);
  const tickWalk = React.useCallback((n) => changeWalk({ tick: [n] }), [changeWalk]);

  /* ----------------------------------------------------------------- @bart */

  // A question leaves the editor as { askId, text } with a pending line `bart~> <askId>` already under it. The agent reads
  // the documents from disk, so everything is saved first. Its answer replaces the pending line in whatever that document's
  // text is by then, open or not; Stop removes the line; progress (which model, what it is doing, the answer so far) shows on the pending row.
  // A follow-up also carries `turns`, the earlier turns of its exchange as the document holds them, and Regenerate may carry
  // `choice`, a model and effort for that run alone. `agent` is 'brainstorm' for an @brainstorm line (2026-09-30), and for
  // an older document's @orient line (2026-10-05), whose answers are cards the editor draws, and 'discover' for an
  // @discover line (a card or a reading guide); everything else about the run is the same. A question is asked of the pane it
  // was written in (`key`, `ref`): one in a note beside the document is answered in that note (MATH-23).
  const [asks, setAsks] = React.useState({});
  // What the @bart line's chip offers and what its flags are checked against. The files behind it are read again for every
  // question, so this is read again whenever the window comes back to the front, once a question has been sent (one
  // asked with a model picked by hand makes that where the next one starts; main: bart/choices.cjs), and after Settings
  // saves a default or clears a pick (ui/Settings.jsx, in any window).
  const [bartModels, setBartModels] = React.useState(null);
  const liveRef = React.useRef(true);
  const loadBartModels = React.useCallback(() => api.bartModels().then((models) => { if (liveRef.current) setBartModels(models); }).catch(() => {}), []);
  React.useEffect(() => {
    liveRef.current = true;
    loadBartModels();
    window.addEventListener('focus', loadBartModels);
    const off = api.onModelsChanged ? api.onModelsChanged(loadBartModels) : () => {};
    return () => { liveRef.current = false; window.removeEventListener('focus', loadBartModels); off(); };
  }, [loadBartModels]);
  const docsRef = React.useRef(docs);
  docsRef.current = docs;
  const unmentionRef = React.useRef(null); // set beside mentionPicked

  // Progress is of three kinds: a step of the ladder begins ({ step, name, effort, movedUp }: whatever the last step showed
  // is dropped), what the agent is doing ({ activity }, kept in `log` when it is a thing done rather than a state), and the
  // answer so far ({ lines }). All of it lives here, never in the document: only the finished answer is written there.
  // A question asked from a highlight's note on a pdf (MATH-27) is kept the same way in `paperAsks`, for the Stage.
  React.useEffect(() => api.onBartProgress(({ askId, ...progress }) => {
    const apply = (current) => {
      const ask = current[askId];
      if (!ask) return current;
      return { ...current, [askId]: askProgressed(ask, progress) };
    };
    setAsks(apply);
    setPaperAsks(apply);
  }), []);

  // @bart from a note on a pdf's highlight (MATH-27): asked of this workspace with the mark as its place ({ kind: 'mark',
  // id, rowId | url, page }), the passage, the note and the page's text around the passage with it, and written into no
  // document. The entry here holds which mark and pdf it is for ({ markId, page, rowId | url }) and what it is doing,
  // which the Stage shows on the pdf; the
  // finished answer is returned to the Stage as the mark keeps it (pdf/canvas.js askEntry; main's own, which it has put on
  // the mark already). Stopped, it leaves nothing; a failure stays here, with its error, until it is closed.
  const [paperAsks, setPaperAsks] = React.useState({});
  const dropPaperAsk = React.useCallback((askId) => setPaperAsks((current) => {
    if (!current[askId]) return current;
    const next = { ...current };
    delete next[askId];
    return next;
  }), []);
  const failPaperAsk = React.useCallback((askId, message) => setPaperAsks((current) => (current[askId] ? { ...current, [askId]: { ...current[askId], error: message || 'The run failed.', activity: '', lines: [] } } : current)), []);
  // A box on a web page (MATH-70 build 2) asks the same way from its card, `source` 'web': its mark is in the page's "web"
  // list and has no page; main reads the box itself from the page's ink.
  const askHighlight = React.useCallback(async ({ markId, page, quote, note, question, turns, rowId, url, paper, pageText, source, agent: asks }) => {
    const agent = asks === 'create' ? 'create' : 'bart'; // a note that starts with @create makes a file (2026-11-11)
    const text = String(question || '').trim();
    if (!topic || !markId || !text || (!rowId && !url)) return null;
    const askId = `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const web = source === 'web';
    setPaperAsks((current) => ({ ...current, [askId]: { askId, markId, page: web ? null : page, rowId: rowId || null, url: rowId ? null : url, question: text, agent, ...(web ? { source: 'web' } : {}) } }));
    try {
      const on = web ? { source: 'web' } : { page };
      const ref = rowId ? { kind: 'mark', id: markId, rowId, ...on } : { kind: 'mark', id: markId, url, ...on };
      const asked = api.askBart(project.id, { askId, ref, workspaceId: topic.id, agent, text, turns: turns || [], highlight: { quote: quote || '', note: note || '', paper: paper || null, pageText: pageText || '' }, stage: stageNow() });
      loadBartModels(); // main has kept a pick by hand before this is read
      const out = await asked;
      if (out && out.stopped) { dropPaperAsk(askId); return null; }
      if (!out || out.failed || !Array.isArray(out.lines)) { failPaperAsk(askId, paperFailure(out && out.lines)); return null; }
      dropPaperAsk(askId);
      return out.entry || askEntry({ id: askId, question: text, lines: out.lines, meta: out.meta, at: new Date().toISOString() });
    } catch (error) {
      failPaperAsk(askId, errorMessage(error));
      return null;
    }
  }, [topic, project.id, loadBartModels, dropPaperAsk, failPaperAsk, stageNow]);
  // After ⌘R, or back in the project, the questions this window asked from highlights that are still running show their
  // boxes again as main keeps them (running-paper-asks), and their progress goes on into them. How each ended main tells
  // every window (paper-ask-done, second pass 2026-10-06): its box goes, its answer already on the mark (the Stage shows
  // it), or it says "No answer" and why. Ended ones are remembered, so a list read just before one ended brings back no box.
  const paperEnded = React.useRef(new Set());
  React.useEffect(() => {
    let live = true;
    const off = api.onPaperAskDone ? api.onPaperAskDone((done) => {
      if (!done || !done.askId) return;
      paperEnded.current.add(done.askId);
      if (done.failed) failPaperAsk(done.askId, paperFailure(done.lines)); else dropPaperAsk(done.askId);
    }) : () => {};
    if (api.runningPaperAsks) {
      api.runningPaperAsks(project.id).then((list) => {
        if (!live) return;
        setPaperAsks((current) => runningBack(current, list, paperEnded.current));
      }).catch(() => {});
    }
    return () => { live = false; off(); };
  }, [project.id, dropPaperAsk, failPaperAsk]);
  const pendingPaperAsks = React.useMemo(() => Object.values(paperAsks), [paperAsks]);

  // The editor showing the document `key` asks @discover on its last brainstorm result, once the result is in it (the
  // document reaches the editor a render after `place`): tried again a few times until it is.
  const handOff = React.useCallback((key, askId) => {
    let tries = 0;
    const attempt = () => {
      const editor = editorRefs.current.map((ref) => ref && ref.current).find((held) => held && held.props && held.props.docKey === key);
      if (editor && editor.discoverLastResult && editor.discoverLastResult(askId)) return;
      tries += 1;
      if (tries < 30) setTimeout(attempt, 100);
    };
    setTimeout(attempt, 0);
  }, []);

  // A Build started from a line (2026-10-12; was askBart's alone): `@chat --build …` and `@bart --build …`, an `@bart`
  // line Bart, the router, handed to Build, and an answer's footer Build. Everything open is saved first; the Build is
  // given `text` as a request typed on a line of the workspace. `routedFrom`: the router's record, told where the line went.
  // `place`: the line it was typed on ({ line, text }), kept on its record for the Agent Viewer's click.
  const buildFrom = React.useCallback(async (ref, text, routedFrom = null, place = null) => {
    const workspaceId = ref.kind === 'workspace' ? ref.workspaceId : topic.id;
    await new Promise((resolve) => { setTimeout(resolve, 0); }); // the pending line (or the edit) reaches `pending` first
    await Promise.all([...pending.current.keys()].map((held) => flush(held)));
    const task = await api.buildStart(project.id, { workspaceId, text, fromLine: true, ...(routedFrom ? { routedFrom } : {}), ...(place ? { place: { ...place, ref } } : {}) });
    setBuilds((current) => ({ ...current, [task.id]: task }));
    if (routedFrom && api.routeHanded) api.routeHanded(routedFrom, `build:${task.id}`).catch(() => {});
    return task;
  }, [topic, project.id, flush]);

  // A research box Discover settled on (2026-10-14) is asked by the editor showing the document `key` once its lines are
  // in it (DocEditor askBoxed): tried again until they are, as handOff does, but sooner, since its row waits on it.
  const boxOff = React.useCallback((key, askId) => {
    let tries = 0;
    const attempt = () => {
      const editor = editorRefs.current.map((ref) => ref && ref.current).find((held) => held && held.props && held.props.docKey === key);
      if (editor && editor.askBoxed && editor.askBoxed(askId)) return;
      tries += 1;
      if (tries < 120) setTimeout(attempt, 16);
    };
    setTimeout(attempt, 0);
  }, []);

  // `research`: a research box's search (2026-10-13), which says so when stopped by hand, so it stays a turn of its
  // conversation.
  // `steer`: a reply sent under a running search (2026-10-16, DocEditor steerResearch), { after, words }: main stops that
  // search and goes on from it in its session, told what was added (bart/ask.cjs pausedFor), under this ask's pending line.
  // `refine`: a turn of Discover's Refine (2026-10-15, the editor's refiningAt): the direction it settles waits in its box
  // until the person presses Start research or Restart research there (DocEditor startResearch); nothing is searched.
  // Set once saveMade and openMade are (the @create section below): what Create made, kept and opened as it lands.
  const madeLanded = React.useRef(() => {});
  // Which file it opens (2026-10-16, David; DocEditor madeToOpen): where the person is now (null once this project is
  // closed), and the asks that opened theirs.
  const hereRef = React.useRef(null);
  hereRef.current = topic ? topic.id : null;
  React.useEffect(() => () => { hereRef.current = null; }, []);
  const madeOpened = React.useRef(new Set());
  const askBart = React.useCallback(async (key, ref, { askId, text, turns, choice, agent, name, routed = null, place: typed = null, research = false, refine = false, steer = null }) => {
    if (!key || !ref || !topic) return;
    const askedIn = topic.id;
    // Where the question stood when its answer replaced the pending line, for a title that comes back after that.
    let answered = null;
    const place = (lines) => {
      const held = docsRef.current[key];
      if (typeof held !== 'string') return;
      answered = askedAt(held, askId) || answered;
      const next = placeAnswer(held, askId, lines);
      if (next !== null) changeDoc(key, ref, next);
    };
    const workspaceId = ref.kind === 'workspace' ? ref.workspaceId : topic.id;
    // Merged, not replaced (2026-10-13): a routed line's entry shows the level it was sent at until the run's first step.
    setAsks((current) => askStarted(current, askId, { docKey: key, agent: agent || 'bart', at: (current[askId] && current[askId].at) || Date.now() }));
    if (agent === 'brainstorm') tickWalk(2);
    if (agent === 'discover') tickWalk(3);
    // A question that starts a thread has an empty `bart# ` line above it (DocEditor askInline): its title is asked for
    // alongside the answer, never waited on, and written into that line when it comes (2026-10-12, bart/name-chat.cjs).
    // The line is found by the ask, not by an index: the answer may land first, or the person type above it meanwhile. The
    // document reaches docsRef a render after the editor wrote the line, so a title quicker than that tries again.
    // `@bart --build <request>` (2026-10-02): not a question. A full Build of only what follows the flag starts, and its
    // card takes the pending line's place, under the request. Its conversation's title (2026-10-13) is named from that
    // request, by Chat's namer, and stays when the Build could not start.
    const build = buildRequestOf({ agent, text }, bartModels || await api.bartModels().catch(() => null));
    // An empty line (an @brainstorm or @discover started from the workspace) has nothing to be named by (2026-10-14: every
    // one was "New conversation"): it is named from its first answer once that lands, or "New conversation" without one.
    const later = name && !build && !String(text || '').trim();
    // A Brainstorm conversation (2026-10-14) names its own topic: its title stays unset until the person says what they
    // want to talk about, and Brainstorm's reply marks it (main's bart/ask.cjs takeTopic, `out.topic`), then or whenever
    // they change to another. A first line with words and no topic marked is named from those words, as any thread is.
    const ownTopic = agent === 'brainstorm' && !build;
    // A Discover conversation started empty (2026-10-14) is named from what it settles to research, not from its opening.
    const ownDirection = agent === 'discover' && !build;
    // The answer is in the document a render after it is placed: the title changes once it is there.
    const retitleTo = (title) => {
      let tries = 0;
      const fill = () => {
        const held = docsRef.current[key];
        if (typeof held === 'string' && !held.includes(`bart~> ${askId}`)) { const next = retitle(held, answered, title); if (next !== null) changeDoc(key, ref, next); return; }
        tries += 1;
        if (tries < 20) setTimeout(fill, 100);
      };
      fill();
    };
    const nameAs = (said) => {
      api.nameChat(build ? { text: build.request || text, agent: 'bart' } : { text: said, agent: agent || 'bart' }).then((named) => {
        let tries = 0;
        const fill = () => {
          const held = docsRef.current[key];
          const next = typeof held === 'string' && named && named.title ? placeTitle(held, askId, named.title, answered) : null;
          if (next !== null) { changeDoc(key, ref, next); return; }
          tries += 1;
          if (tries < 20) setTimeout(fill, 100);
        };
        fill();
      }).catch(() => {});
    };
    if (name && !later && !ownTopic) nameAs(text);
    // Its title, while it has none, from the direction (retitle's `unset`).
    const nameDirection = (said) => {
      api.nameChat({ text: said, agent: 'discover' }).then((named) => {
        let tries = 0;
        const fill = () => {
          const held = docsRef.current[key];
          if (typeof held === 'string' && named && named.title && !held.includes(`bart~> ${askId}`)) { const next = retitle(held, answered, named.title, { unset: true }); if (next !== null) changeDoc(key, ref, next); return; }
          tries += 1;
          if (tries < 20) setTimeout(fill, 100);
        };
        fill();
      }).catch(() => {});
    };
    if (build) {
      try {
        if (!build.request) { place(['bart> **No Build.** Write what to build after --build.']); return; }
        const task = await buildFrom(ref, build.request, routed && routed.id, typed);
        place([buildLine(task.id)]);
      } catch (error) {
        place([`bart> **No Build.** ${errorMessage(error)}`]);
      } finally {
        setAsks((current) => { const next = { ...current }; delete next[askId]; return next; });
      }
      return;
    }
    try {
      await new Promise((resolve) => { setTimeout(resolve, 0); }); // let the pending line reach `pending` before flushing it
      await Promise.all([...pending.current.keys()].map((held) => flush(held)));
      const asked = api.askBart(project.id, { askId, ref, workspaceId, text, turns: turns || [], choice: choice || null, agent: agent || 'bart', stage: stageNow(), ...(routed ? { routed } : {}), ...(typed ? { place: typed } : {}), ...(steer ? { steer } : {}) });
      loadBartModels(); // main has kept a pick by hand before this is read
      const out = await asked;
      // Discover settled what to research (2026-10-14; main's bart/ask.cjs takeResearch, `out.research`): its research box
      // goes under the reply in the same change, the line keeping the direction, and the editor asks it (boxOff).
      const box = !out.stopped && out.research ? { askId: newAskId(), line: researchLine(out.research) } : null;
      place(out.stopped ? (research ? ['bart> Stopped.'] : []) : box ? [...out.lines, box.line, ...(refine ? [] : [`bart~> ${box.askId}`])] : out.lines);
      // Its first file, for a Stage tab as clicking its name does; only here, while they are still in this workspace.
      const made = madeToOpen(out, { askId, askedIn, here: hereRef.current, active: hereRef.current !== null, opened: madeOpened.current });
      if (box && !refine) boxOff(key, box.askId);
      if (box && ownDirection) nameDirection(out.research);
      if (later && !ownTopic && !ownDirection) nameAs(out.stopped ? '' : answerText(out.lines));
      if (ownTopic && !out.stopped && !out.failed) { if (out.topic) retitleTo(out.topic); else if (name && !later) nameAs(text); }
      // The Welcome walkthrough's last card answered (main's ask.cjs, the welcome path): Discover starts on their next steps.
      if (out.welcome === 'result') handOff(key, askId);
      // What Create made (2026-10-16, David): saved to the library and this workspace, and opened in the Stage, without
      // its row's Save or name being clicked (madeLanded); the file opened is `made`, none if they have left.
      if (!out.stopped && answered != null) madeLanded.current(madeIn(out.lines, out.ranAs || askId), made); // a line another agent passed to Create ran as its own run (main's bart/handoff.cjs)
    } catch (error) {
      place([`bart> **No answer.** ${errorMessage(error)}`]);
      if (later && !ownTopic) nameAs('');
    } finally {
      setAsks((current) => { const next = { ...current }; delete next[askId]; return next; });
    }
  }, [topic, project.id, flush, changeDoc, loadBartModels, bartModels, stageNow, tickWalk, handOff, boxOff, buildFrom]);

  // Bart, the router (2026-10-12; main/bart/route.cjs): which agent an `@bart` line is for. Its pending line says what
  // the editor's says for any run, "Thinking · <name> <effort>" with the level the line would start on if he could not
  // pick (`level`, DocEditor routingLevel; 2026-10-13), until the editor hands the line over (DocEditor handOff), which
  // asks under the same id and keeps that level until the run's first step (askStarted). A rule's pick (`rule`) is only logged. `current` is the agent a follow-up's conversation is
  // with (route.js routeInputs), which Bart stays with unless the line clearly wants another. Failing, the line goes to
  // that agent, else Chat (or to its rule's agent), the pick saying `by: 'error'` and why, so the run it is handed to
  // shows the classifier failed rather than that it chose Chat (DocEditor handOff).
  const routeLine = React.useCallback(async (key, { askId, text, section, threads, specAbove, specTitle = '', rule, current = null, place = null, level = null }, ref = null) => {
    setAsks((held) => ({ ...held, [askId]: { docKey: key, agent: 'router', ...(level ? { name: level.name, effort: level.effort } : {}) } }));
    const fallback = rule ? { agent: rule.agent, sure: 1, by: 'rule', rule: rule.rule } : { agent: fallbackAgent(current), sure: 0, by: 'none' };
    try {
      return (await api.routeLine(project.id, { text, section, workspaceName: topic ? topic.name : '', threads, specAbove, specTitle, rule, ...(current ? { current } : {}), ...(ref ? { ref } : {}), ...(place ? { place } : {}) })) || fallback;
    } catch (error) {
      console.warn('Bart could not route the line:', error);
      return { ...fallback, by: 'error', error: errorMessage(error) };
    }
  }, [project.id, topic]);
  const routeGone = React.useCallback((askId) => { setAsks((current) => { const next = { ...current }; delete next[askId]; return next; }); }, []);

  // A Build from the editor (2026-10-12): an `@bart` line Bart handed to Build, whose card takes its pending line's place
  // (`askId`), or an answer's footer Build, whose card goes on a line of its own after the thread: after line `after`,
  // found again by its words (`afterLine`) if the document moved meanwhile, else at the end.
  const buildFromEditor = React.useCallback(async (key, ref, { text, askId = null, routedFrom = null, after = null, afterLine = null, place = null }) => {
    if (!key || !ref || !topic) return;
    const put = (lines) => {
      const held = docsRef.current[key];
      if (typeof held !== 'string') return;
      if (askId) { const next = placeAnswer(held, askId, lines); if (next !== null) changeDoc(key, ref, next); return; }
      const ls = held.split('\n');
      let at = after != null && ls[after] === afterLine ? after : -1;
      if (at < 0 && afterLine != null) ls.forEach((line, k) => { if (line === afterLine && (at < 0 || Math.abs(k - after) < Math.abs(at - after))) at = k; });
      if (at < 0) { while (ls.length && !ls[ls.length - 1].trim()) ls.pop(); at = ls.length - 1; }
      ls.splice(at + 1, 0, ...lines);
      changeDoc(key, ref, ls.join('\n'));
    };
    if (askId) setAsks((current) => ({ ...current, [askId]: { docKey: key, agent: 'router', activity: 'Starting a Build' } }));
    try {
      const task = await buildFrom(ref, text, routedFrom, place);
      put([buildLine(task.id)]);
    } catch (error) {
      if (askId) put([`bart> **No Build.** ${errorMessage(error)}`]); else onError(error);
    } finally {
      if (askId) setAsks((current) => { const next = { ...current }; delete next[askId]; return next; });
    }
  }, [topic, buildFrom, changeDoc, onError]);

  /* ----------------------------------------------------------------- Build */

  // Build (2026-09-25; docs/superpowers/specs/2026-09-25-build-workflow-design.md): the project's Builds by id, as main
  // announces them, and what each running turn is doing. A workspace document holds a `build> <id>` line per Build, which
  // the editor draws as its card from these; the conversation lives in the Build's record, never in the document.
  const [builds, setBuilds] = React.useState({});
  const buildsRef = React.useRef(builds);
  buildsRef.current = builds;
  const [buildProgress, setBuildProgress] = React.useState({});
  // { anchor } while the workspace's Build panel is open above its Build button
  const [buildDialog, setBuildDialog] = React.useState(null);
  // What each Build has changed, for its card (2026-09-29: it replaced the Review dialog): { files, patch, truncated,
  // running } by id, sent by main after each thing a turn does and when it ends; read once for a card drawn before any.
  const [buildDiffs, setBuildDiffs] = React.useState({});
  const diffAsked = React.useRef(new Set());
  const [rejecting, setRejecting] = React.useState(null); // { id, title } while Reject asks to confirm
  const [review, setReview] = React.useState(null); // { id, title, review, error } while Preview's fallback dialog is open
  // A post-it's Build popup, and its quick task's card (Claude Design "Post-it Quick Task", 2026-09-27), each hanging from
  // the card's button that opened it: { postItId, text, anchor } and { id, postItId, anchor }. A second press on the same
  // button closes what it opened.
  const [postItBuild, setPostItBuild] = React.useState(null);
  const [quickTask, setQuickTask] = React.useState(null);
  const cardAnchor = (rect) => (rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) ? { left: rect.x, right: rect.x + rect.width, top: rect.y, bottom: rect.y + rect.height, width: rect.width } : null);
  // A post-it that was added to a workspace is a Build there: its state goes to the version it was put in as (2026-09-27).
  const goToVersionRef = React.useRef(null);
  React.useEffect(() => {
    if (!active) return undefined;
    const offAsk = api.onBuildQuick(({ projectId, postItId, text, button }) => {
      if (projectId !== project.id) return;
      setQuickTask(null);
      setPostItBuild((now) => (now && now.postItId === postItId ? null : { postItId, text, anchor: cardAnchor(button) }));
    });
    const offOpen = api.onBuildQuickOpen(({ projectId, id, postItId, button }) => {
      if (projectId !== project.id) return;
      const task = buildsRef.current[id];
      setPostItBuild(null);
      if (task && task.kind === 'build' && task.workspaceId && task.version) { setQuickTask(null); void goToVersionRef.current(task.workspaceId, task.version); }
      else setQuickTask((now) => (now && now.id === id ? null : { id, postItId, anchor: cardAnchor(button) }));
    });
    return () => { offAsk(); offOpen(); };
  }, [active, project.id]);
  React.useEffect(() => {
    let live = true;
    setBuilds({});
    api.buildList(project.id).then((list) => { if (live) setBuilds(Object.fromEntries(list.map((task) => [task.id, task]))); }).catch(() => {});
    const offBuild = api.onBuild((task) => {
      if (!task || task.projectId !== project.id) return;
      setBuilds((current) => ({ ...current, [task.id]: task }));
      // a turn that ended leaves nothing to show as progress
      if (!['running', 'queued', 'setting-up', 'accepting'].includes(task.status)) setBuildProgress((current) => { if (!current[task.id]) return current; const next = { ...current }; delete next[task.id]; return next; });
    });
    const offProgress = api.onBuildProgress(({ projectId, id, log, lines, ...progress }) => { // the card shows what it is doing, not the text so far
      if (projectId !== project.id || !progress.activity) return;
      setBuildProgress((current) => {
        const held = current[id] || {};
        const next = { ...held, ...progress };
        if (log && progress.activity) next.log = [...(held.log || []), progress.activity].slice(-80);
        return { ...current, [id]: next };
      });
    });
    const offDiff = api.onBuildDiff(({ projectId, id, ...diff }) => {
      if (projectId === project.id) setBuildDiffs((current) => ({ ...current, [id]: diff }));
    });
    return () => { live = false; offBuild(); offProgress(); offDiff(); };
  }, [project.id]);
  React.useEffect(() => { setBuildDiffs({}); diffAsked.current = new Set(); }, [project.id]);
  const wantBuildDiff = React.useCallback((id) => {
    if (diffAsked.current.has(id)) return;
    diffAsked.current.add(id);
    api.buildReview(project.id, id).then((diff) => setBuildDiffs((current) => (current[id] ? current : { ...current, [id]: diff }))).catch(() => {});
  }, [project.id]);

  // A post-it added to a workspace (2026-09-27: "it should take me to that workspace"): that workspace, with the archived
  // version the post-it was put in as open in the middle, where its Build's card is. Main has already made it one of ⌘J's
  // recent workspaces.
  const selectRef = React.useRef(null); // selectTopic and openTab, defined further down
  const openTabRef = React.useRef(null);
  const goToVersion = React.useCallback(async (workspaceId, version) => {
    await reload();
    if (!version) return;
    selectRef.current(workspaceId);
    openTabRef.current(`${ARCHIVE_TAB}${version.file}`, version.title);
  }, [reload]);
  goToVersionRef.current = goToVersion;

  // Send in the panel: the Build starts from what is saved, so everything open is saved first; its line goes at the end
  // of the workspace's document, and its card shows there at once. "Automatically clear workspace" then clears it, as
  // Clear does, after the Build froze what it is given: the blank document keeps the new card (2026-09-27).
  const startBuild = React.useCallback(async ({ clear = false, ...input }) => {
    await Promise.all([...pending.current.keys()].map((key) => flush(key)));
    if (!topic) throw new Error('Open a project first');
    const task = await api.buildStart(project.id, { workspaceId: topic.id, ...input });
    setBuilds((current) => ({ ...current, [task.id]: task }));
    const key = `ws:${topic.id}`, ref = { kind: 'workspace', workspaceId: topic.id };
    const held = docsRef.current[key] !== undefined ? docsRef.current[key] : await api.readDoc(project.id, ref);
    const body = String(held || '').replace(/\n+$/, '');
    changeDoc(key, ref, `${body ? `${body}\n\n` : ''}${buildLine(task.id)}\n`);
    setBuildDialog(null);
    if (clear && conflictsRef.current[key]) onError(new Error('Not cleared: this document was changed in another window. Keep yours or take theirs, then Clear.'));
    else if (clear) {
      try {
        await flush(key);
        const out = await api.clearWorkspace(project.id, topic.id);
        docSync.current.seen(key, out.revision);
        setDocs((current) => ({ ...current, [key]: out.text }));
        await reload();
      } catch (error) {
        onError(error);
      }
    } else if (input.attach && input.attach.length) await reload(); // what was attached is linked to the workspace: the sidebar shows it
  }, [flush, project.id, topic, changeDoc, reload, onError]);

  // The post-it's popup sends it as a quick task.
  const startQuick = React.useCallback(async (input) => {
    const quick = postItBuild;
    if (!quick) return;
    const task = await api.buildStart(project.id, { kind: 'quick', postItId: quick.postItId, text: quick.text, ...input });
    setBuilds((current) => ({ ...current, [task.id]: task }));
    setPostItBuild(null);
  }, [postItBuild, project.id]);

  // What a card's buttons do. Accept's refusals and a turn's failures are on the card (the record carries them); only a
  // call that could not be made at all is reported. → false when the call failed (the reply field keeps its text)
  const onBuildAction = React.useCallback(async (id, action, payload = {}) => {
    try {
      if (action === 'reply') await api.buildReply(project.id, id, payload.text, { interrupt: !!payload.interrupt, images: payload.images || [] });
      else if (action === 'stop') await api.buildStop(project.id, id);
      else if (action === 'resume') await api.buildResume(project.id, id);
      else if (action === 'fix') await api.buildFix(project.id, id);
      else if (action === 'discard') await api.buildDiscard(project.id, id);
      else if (action === 'accept') await api.buildAccept(project.id, id).catch(() => {}); // refused: the card says why
      else if (action === 'reject') setRejecting({ id, title: (builds[id] && builds[id].title) || '' });
      else if (action === 'runshow') await api.buildRunShow(project.id, id, payload.name); // its Stage tab or its terminal, again
      else if (action === 'runstop') await api.buildRunStop(project.id, id);
      else if (action === 'runstopone') await api.buildRunStopRunnable(project.id, id, payload.name); // an accepted Build's, on what landed
      else if (action === 'runstopall') await api.buildRunStopRunnable(project.id, id, null);
      else if (action === 'review') {
        const task = builds[id];
        const title = (task && task.title) || '';
        // The card's Preview (2026-09-29): what its run step got running opens in the Stage, and that is all it does; the
        // Review dialog (what did not run and why, the diff) opens only when nothing runs, or what runs could not be opened.
        const shown = ((task && task.runStep && task.runStep.runnables) || []).filter((item) => item.status === 'running' && item.type === 'ui');
        if (shown.length) {
          try {
            for (const item of [...shown].reverse()) await api.buildRunShow(project.id, id, item.name); // the first ends in front
            return true;
          } catch { /* stopped meanwhile: the dialog instead */ }
        }
        setReview({ id, title, review: null, error: '' });
        try { const got = await api.buildReview(project.id, id); setReview((now) => (now && now.id === id ? { ...now, review: got } : now)); } catch (error) { setReview((now) => (now && now.id === id ? { ...now, error: errorMessage(error) } : now)); }
      }
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }, [project.id, builds, onError]);

  // A quick task added to a workspace (the "Needs you" card): it becomes a Build of the workspace picked there, on the model
  // picked there, and its session goes on (main/build promote). Its post-it is put in as an archived version of that
  // workspace, and the workspace, with that version open, is where Engelbart goes; the post-it is thrown out (2026-09-29).
  const promoteQuick = React.useCallback(async (id, workspaceId, choice) => {
    const task = await api.buildPromote(project.id, id, workspaceId, choice);
    setBuilds((current) => ({ ...current, [task.id]: task }));
    return task;
  }, [project.id]);
  const goToTask = React.useCallback((task) => { if (task && task.version) goToVersion(task.workspaceId, task.version).catch(onError); }, [goToVersion, onError]);

  const closeBuildDialog = React.useCallback(() => setBuildDialog(null), []);
  const closePostItBuild = React.useCallback(() => setPostItBuild(null), []);
  const closeQuickTask = React.useCallback(() => setQuickTask(null), []);

  /* ----------------------------------------------------------------- Clear */

  // Clear (B21): the document is archived and starts blank (Builds still open keep their lines); everything it mentioned
  // stays on the sidebar. The editor's undo can still bring the text back, and Restore brings back any archived version.
  const clearDoc = React.useCallback(async () => {
    if (!topic || docKey !== `ws:${topic.id}`) return;
    const key = docKey;
    if (conflictsRef.current[key]) { onError(new Error('This document was changed in another window: keep yours or take theirs first.')); return; }
    try {
      await flush(key);
      const out = await api.clearWorkspace(project.id, topic.id);
      docSync.current.seen(key, out.revision);
      setDocs((current) => ({ ...current, [key]: out.text }));
      await reload();
    } catch (error) {
      onError(error);
    }
  }, [topic, docKey, flush, project.id, reload, onError]);

  // Restore (B22): the current document is archived first, then the chosen version is the document again.
  const restoreVersion = React.useCallback(async (file) => {
    if (!topic) return;
    const key = `ws:${topic.id}`;
    if (conflictsRef.current[key]) { onError(new Error('This document was changed in another window: keep yours or take theirs first.')); return; }
    try {
      await flush(key);
      const out = await api.restoreArchive(project.id, topic.id, file);
      docSync.current.seen(key, out.revision);
      setDocs((current) => ({ ...current, [key]: out.text }));
      showWs();
      await reload();
    } catch (error) {
      onError(error);
    }
  }, [topic, flush, project.id, reload, onError]); // eslint-disable-line react-hooks/exhaustive-deps

  // Copy (the document's lower left, plain text since 2026-09-23; it was a picture in the sidebar): the open document with
  // every @mentioned file's content placed where it is mentioned. It is read from disk, so every open tab is saved first.
  const [copied, setCopied] = React.useState(null);
  const copiedTimer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const copyDoc = React.useCallback(async () => {
    if (!docRef) return;
    try {
      await Promise.all([...pending.current.keys()].map((key) => flush(key)));
      setCopied(await api.copyDoc(project.id, docRef));
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 1800);
    } catch (error) {
      onError(error);
    }
  }, [docRef, flush, project.id, onError]);

  /* ---------------------------------------------------------------- images */

  const openText = paneDocs.map((pane) => (pane.key ? docs[pane.key] || '' : '')).join('\n'); // every pane's
  React.useEffect(() => {
    const ids = [...String(openText || '').matchAll(IMAGE_REF_RE)].map((match) => match[1]).filter((id) => !(id in images));
    if (!ids.length) return;
    setImages((current) => ({ ...Object.fromEntries(ids.map((id) => [id, ''])), ...current }));
    for (const id of ids) {
      api.readImage(id).then((file) => {
        const url = URL.createObjectURL(new Blob([file.bytes], { type: file.mime }));
        setImages((current) => ({ ...current, [id]: url }));
      }).catch(() => {});
    }
  }, [openText]); // eslint-disable-line react-hooks/exhaustive-deps
  const imagesRef = React.useRef(images);
  imagesRef.current = images;
  React.useEffect(() => () => { for (const url of Object.values(imagesRef.current)) if (url) URL.revokeObjectURL(url); }, []);

  const pasteImage = React.useCallback(async (file, name) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const row = await api.saveImage(project.id, { bytes, mime: file.type, name });
      setImages((current) => ({ ...current, [row.id]: URL.createObjectURL(file) }));
      await reload();
      return row;
    } catch (error) {
      onError(error);
      return null;
    }
  }, [project.id, reload, onError]);

  /* ---------------------------------------------------------- context rows */

  const byId = React.useMemo(() => new Map(library.map((row) => [row.id, row])), [library]);

  const mentioned = React.useMemo(() => {
    const text = topic ? docs[`ws:${topic.id}`] || '' : '';
    const names = new Set([...text.matchAll(MENTION_RE)].map((match) => match[1].toLowerCase()));
    // A library mention is its item whatever name it was written with: a web page's is never its address (2026-10-17).
    const ids = new Set([...text.matchAll(LIB_ID_RE)].map((match) => match[1]));
    const shown = new Set([...text.matchAll(IMAGE_REF_RE)].map((match) => match[1])); // pasted images are context without an @mention
    // A picture is mentioned by its id alone (2026-10-17): pasted ones share names ("Attachment 1").
    return library.filter((row) => (row.type === 'image' ? shown.has(row.id) || ids.has(row.id) : names.has(row.name.toLowerCase()) || ids.has(row.id)));
  }, [docs, topic, library]);

  const activeRowId = activeTab !== 'ws' ? activeTab : (rightMode === 'stage' && stageFront ? stageFront : 'ws');

  // When each source was opened last (2026-10-16): a note put in front in the middle, a row the Stage shows in front, a
  // sidebar row clicked. The project's folder lists the newest first (railRows).
  const [opened, setOpened] = React.useState(() => readStored(OPENED_KEY));
  const noteOpen = React.useCallback((id) => { if (id) setOpened((now) => noteOpened(now, id)); }, []);
  React.useEffect(() => { writeStored(OPENED_KEY, opened); }, [opened]);
  React.useEffect(() => { if (activeTab && activeTab !== 'ws' && !activeTab.startsWith(ARCHIVE_TAB) && activeTab !== PROJECT_TAB) noteOpen(activeTab); }, [activeTab, noteOpen]);
  React.useEffect(() => { if (stageFront) noteOpen(stageFront); }, [stageFront, noteOpen]);

  // This workspace's sources (the sidebar's Your sources): its context, the notes made in it and what its document
  // mentions. Its sub-workspaces are under it in Workspaces, and its archived versions are indented under it with them (2026-10-08; all of them in Workspaces' More).
  const rows = React.useMemo(() => {
    const out = [];
    if (!topic) return out;
    const present = new Set(topic.removed || []); // thrown away (the trash): not on this rail, whatever would put it there
    for (const id of topic.context) {
      const row = byId.get(id);
      if (!row || present.has(row.id)) continue;
      present.add(row.id);
      out.push(row);
    }
    for (const note of tree.notes || []) {
      if (note.workspaceId === topic.id && !present.has(note.id)) {
        present.add(note.id);
        out.push(byId.get(note.id) || { id: note.id, name: note.name, type: 'md', tags: ['note'] });
      }
    }
    for (const row of mentioned) {
      if (!present.has(row.id)) {
        present.add(row.id);
        out.push(row);
      }
    }
    return out;
  }, [topic, byId, tree.notes, mentioned]);
  const railRows = React.useMemo(() => byOpened(rows, opened), [rows, opened]);

  // What the @ menu and the sidebar's search offer (MATH-58): the library less the notes trashed from their last
  // workspace. `mentionable`, which an @mention already written is opened by, keeps the whole library, those notes marked
  // `trashed` so their mentions show grey (still opened by a click). Pictures are in both (2026-10-17).
  const letGo = React.useMemo(() => letGoNotes({ workspaces: tree.workspaces, notes: tree.notes }), [tree.workspaces, tree.notes]);
  const findable = React.useMemo(() => (letGo.size ? library.filter((row) => !letGo.has(row.id)) : library), [library, letGo]);

  const mentionable = React.useMemo(() => [BART_ITEM, CHAT_ITEM, BRAINSTORM_ITEM, DISCOVER_ITEM, CREATE_ITEM, ...library.map((row) => (letGo.has(row.id) ? { ...describe(row, project.id), trashed: true } : describe(row, project.id)))], [library, letGo, project.id]);

  // On the rail: what the search does not offer again, and what makes the Browser's Save read ✓.
  const railIds = React.useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
  const inRail = React.useCallback((id) => railIds.has(id), [railIds]);

  // The page in front in the Browser, and what the library holds for it (asked again whenever the library changes).
  React.useEffect(() => {
    if (!openPage) { setPageInfo(null); return undefined; }
    let live = true;
    const input = openPage.input;
    api.lookupLibraryItem(input)
      .then((answer) => { if (live) setPageInfo({ input, row: answer.row || null, addable: !answer.error, found: answer.found || null }); })
      .catch(() => { if (live) setPageInfo({ input, row: null, addable: false, found: null }); });
    return () => { live = false; };
  }, [openPage && openPage.input, library]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageKnown = openPage && pageInfo && pageInfo.input === openPage.input && pageInfo.addable ? pageInfo : null;
  const pageState = pageKnown ? (pageKnown.row ? (railIds.has(pageKnown.row.id) ? 'here' : 'lib') : 'none') : null;
  // The same three states for each paper of an @discover guide (2026-10-02, model/guide.js), read again whenever the
  // library or the rail changes: a paper saved from the Stage reads ✓ in the guide too.
  const guidePaperState = React.useCallback((address) => paperState(library, address, inRail).state, [library, inRail]);

  /* --------------------------------------------------------------- opening */

  // A note as a tab; `behind` adds it without bringing it to the front.
  const openTab = React.useCallback((id, title, behind) => {
    setTabs((current) => (current.some((tab) => tab.id === id) ? current : [...current, { id, title }]));
    if (!behind) setActiveTab(id);
  }, []);

  openTabRef.current = openTab;
  // A note made on the Stage's page (noteOnPage) takes the keyboard once its text is there: the caret under its first line.
  React.useEffect(() => {
    const id = wantEndFocus.current;
    if (!id || activeTab !== id || docs[`note:${id}`] === undefined) return;
    wantEndFocus.current = null;
    setTimeout(() => { const editor = editorRefAt(0).current; if (editor && editor.focusEnd) editor.focusEnd(); }, 80);
  }, [activeTab, docs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Any note's tab closes; Workspace is always there (2026-09-25; from 2026-09-23 it closed too while another tab was left).
  const closeTab = (id) => {
    if (id === 'ws') return;
    flush(id === PROJECT_TAB ? 'project' : `note:${id}`);
    // A note's tab is kept for ⌘T to bring back (2026-12-11, model/closed-notes.js); not the project page or an archive.
    if (id !== PROJECT_TAB && !id.startsWith(ARCHIVE_TAB) && tabs.length > 1) noteClosed(project.id, tabs.find((tab) => tab.id === id));
    setTabs((current) => {
      if (current.length < 2 && current.some((tab) => tab.id === id)) return current;
      const next = current.filter((tab) => tab.id !== id);
      if (activeTab === id) setActiveTab(next[next.length - 1].id);
      return next;
    });
  };
  const closeNotePlus = React.useCallback(() => setNotePlus(null), []);
  const showWs = React.useCallback(() => {
    setTabs((current) => (current.some((tab) => tab.id === 'ws') ? current : [WS_TAB, ...current]));
    setActiveTab('ws');
  }, []);

  // Dragging a note tab onto another takes its place; Workspace is not part of the shuffle.
  const moveTab = React.useCallback((id, overId) => {
    setTabs((current) => {
      const from = current.findIndex((tab) => tab.id === id);
      const to = current.findIndex((tab) => tab.id === overId);
      if (from < 0 || to < 0 || id === 'ws' || overId === 'ws' || from === to) return current;
      const next = [...current];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  }, []);

  // Anything that is not a note opens on the Stage: a pdf, a page, a repository's address, a file of any kind.
  // `{ newTab: true }` (⌘-click in the library, MATH-16): a tab of its own even when one already shows it.
  const openItem = React.useCallback((row, options = {}) => {
    if (!row || row.id === 'chat') return;
    if (row.type === 'workspace') { showWs(); return; }
    if (isNote(row)) { openTab(row.id, row.name); return; }
    if (!onStage(row) || !stageRef.current) return;
    showRight('stage');
    stageRef.current.openRow(row, '', '', { newTab: !!options.newTab });
  }, [openTab, showWs, showRight]);
  // A file inside a library folder, mentioned (MATH-22): found on disk now and opened in the Stage (a pdf in the paper
  // viewer, its ink kept by its address as for any pdf opened from disk); one that is gone says so, and its chips
  // turn grey.
  const folderFiles = useFolderFiles();
  const openFolderFile = React.useCallback(async ({ folderId, rel, name }, options = {}) => {
    try {
      const found = await api.folderFile(folderId, rel);
      if (!found.exists) {
        folderFiles.recheck(folderId, rel);
        onError(new Error(`"${name || rel}" is no longer in ${found.folder || 'its folder'} (${rel})`));
        return;
      }
      if (!stageRef.current) return;
      showRight('stage');
      stageRef.current.openFile(found.path, { newTab: !!options.newTab });
    } catch (error) {
      onError(error);
    }
  }, [folderFiles.recheck, showRight, onError]); // eslint-disable-line react-hooks/exhaustive-deps
  // A link in a document goes to the Stage too, never to the default browser; `{ newTab: true }` (⌘-click), in a tab of its own.
  // A citation of a workspace's document or a note goes beside the document instead (openCited, below).
  // → whether it was one: a highlight's answer in the Stage asks too (Stage onOpenCited).
  const citedRef = React.useRef(null);
  const openIfCited = React.useCallback((href) => {
    const cited = citedRef.current && citedDoc(href, citedRef.current.where);
    if (cited) citedRef.current.open(cited);
    return !!cited;
  }, []);
  const openLink = React.useCallback((href, options) => {
    if (openIfCited(href)) return;
    if (!stageRef.current) return;
    showRight('stage');
    stageRef.current.openInput(href, options);
  }, [showRight]);
  // The connected Zotero library (MATH-65 build 2): its row in the @ menu while connected, opened as a library folder is
  // (main lists its collections and items from the mirror), and a mentioned item's chip opens its pdf in the Stage's
  // paper viewer (main downloads the file when it is not on this Mac, or finds a free copy, build 3), or, with no pdf to
  // be had, its DOI's page or URL in the default browser: publishers' bot checks block them in the Stage. While a free
  // copy is looked for its chips say so (zoteroFinding). Build 4: while main waits for the paper in the Downloads folder
  // they say so too (zoteroWaiting), and the download, once it is the paper, opens here; a pdf dropped on a chip becomes
  // the item's pdf and opens (dropOnZotero).
  const [zotero] = useZoteroStatus();
  const zoteroFinding = useZoteroFinding();
  const zoteroWaiting = useZoteroWaiting();
  const zoteroOn = !!(zotero && zotero.connected);
  const listFolder = React.useCallback((id, rel) => (id === ZOTERO_ROW.id ? api.zoteroList(rel) : api.listFolder(id, rel)), []);
  const openZotero = React.useCallback(async ({ key, name }, options = {}) => {
    try {
      const action = zoteroChipAction(await api.zoteroOpen(key), name || key);
      if (action.pdf) {
        if (!stageRef.current) return;
        showRight('stage');
        stageRef.current.openFile(action.pdf, { newTab: !!options.newTab });
      } else if (action.external) await api.openExternal(action.external);
      else onError(new Error(action.error));
    } catch (error) {
      onError(error);
    }
  }, [showRight, onError]); // eslint-disable-line react-hooks/exhaustive-deps
  /* ------------------------------------------------- @create's files (2026-10-14) */
  // What each file a Create answer stands for is (main's bart/create.cjs readCreated), by madeKey: read once when an editor
  // shows it, its drawing, picture or page's picture as a blob: address for the row's thumbnail and the inline frame.
  const [madeFiles, setMadeFiles] = React.useState({});
  const madeAsked = React.useRef(new Set());
  const madeUrls = React.useRef([]);
  React.useEffect(() => () => { for (const url of madeUrls.current) URL.revokeObjectURL(url); }, []);
  const blobOf = (bytes, type) => { const url = URL.createObjectURL(new Blob([bytes], { type })); madeUrls.current.push(url); return url; };
  const readMade = React.useCallback(async (made) => {
    const key = madeKey(made);
    try {
      const file = await api.createdFile(project.id, made.askId, made.rel);
      const shown = { name: file.name, type: file.type, ext: file.ext, path: file.path, saved: file.saved, missing: !!file.missing, text: typeof file.text === 'string' ? file.text : null };
      if (file.ext === 'svg' && typeof file.text === 'string') shown.url = blobOf(file.text, 'image/svg+xml');
      else if (file.type === 'image' && file.bytes) shown.url = blobOf(file.bytes, MADE_MIME[file.ext] || 'application/octet-stream');
      if (file.preview) shown.previewUrl = blobOf(file.preview, 'image/png');
      setMadeFiles((current) => ({ ...current, [key]: { ...(current[key] || {}), ...shown, saving: false } }));
    } catch (error) {
      setMadeFiles((current) => ({ ...current, [key]: { name: made.name, error: errorMessage(error) } }));
    }
  }, [project.id]);
  const needMade = React.useCallback((list) => {
    for (const made of list) {
      const key = madeKey(made);
      if (madeAsked.current.has(key)) continue;
      madeAsked.current.add(key);
      readMade(made);
    }
  }, [readMade]);
  // Save: into the library, its source `create` (the Assets chip), linked here. It reads Saved wherever the file shows.
  const saveMade = React.useCallback(async (made) => {
    const key = madeKey(made);
    setMadeFiles((current) => ({ ...current, [key]: { ...(current[key] || { name: made.name }), saving: true } }));
    try {
      const row = await api.saveCreated(project.id, made.askId, made.rel, topic ? topic.id : null);
      setMadeFiles((current) => ({ ...current, [key]: { ...(current[key] || { name: made.name }), saving: false, saved: { id: row.id, name: row.name } } }));
      reload();
      return row; // the row it is (one saved already is that row, nothing new): a note on the file mentions it
    } catch (error) {
      setMadeFiles((current) => ({ ...current, [key]: { ...(current[key] || { name: made.name }), saving: false } }));
      onError(error);
      return null;
    }
  }, [project.id, topic, reload, onError]);
  // The name, or Open in Stage: the file in a Stage tab (one already showing it comes to the front).
  const openMade = React.useCallback(async (made) => {
    try {
      const held = madeFiles[madeKey(made)];
      const file = held && held.path ? held : await api.createdFile(project.id, made.askId, made.rel);
      if (file.missing) { onError(new Error(`"${made.name}" is no longer there`)); return; }
      if (!stageRef.current) return;
      showRight('stage');
      stageRef.current.openFile(file.path, {});
    } catch (error) {
      onError(error);
    }
  }, [madeFiles, project.id, showRight, onError]);
  // A Create run's answer placed (askBart, 2026-10-16, David): each file it made saved (into the library, linked here, as
  // its row's Save does), then `open`, its first (madeToOpen), in the Stage (as its name's click does). A save that fails
  // is told and the file is still opened.
  madeLanded.current = (list, open) => {
    if (!list.length) return;
    (async () => {
      for (const made of list) await saveMade(made);
      if (open) await openMade(open);
    })();
  };
  // Which made files a Stage tab shows (the editor greys their rows), and the one in front, whose Save is the row's.
  const [stagePlaces, setStagePlaces] = React.useState([]);
  const madeOpen = React.useMemo(() => new Set(stagePlaces.map(madeAt).filter(Boolean).map(madeKey)), [stagePlaces]);
  const pageMade = openPage ? madeAt(openPage.input) : null;
  const pageMadeFile = pageMade ? madeFiles[madeKey(pageMade)] : null;
  React.useEffect(() => { if (pageMade && !pageMadeFile) needMade([pageMade]); }); // eslint-disable-line react-hooks/exhaustive-deps
  const madeSave = pageMade && pageMadeFile && !pageMadeFile.missing && !pageMadeFile.error
    ? pageMadeFile.saved
      ? { state: 'made-saved', crumb: `Library / Assets / ${pageMadeFile.saved.name}`, onSave: () => {}, onNote: topic ? () => noteOnMade({ ...pageMade, name: pageMadeFile.name || pageMade.name }) : null }
      : { state: 'made', busy: !!pageMadeFile.saving, crumb: '', onSave: () => saveMade({ ...pageMade, name: pageMadeFile.name || pageMade.name }), onNote: topic ? () => noteOnMade({ ...pageMade, name: pageMadeFile.name || pageMade.name }) : null }
    : null;

  // Recordings (2026-12-11, workspace/RecordingsPanel.jsx): the readable page main made of a session, on the Stage.
  const openRecording = React.useCallback((file) => {
    if (!stageRef.current || !file) return;
    showRight('stage');
    stageRef.current.openFile(file, {});
  }, [showRight]);
  const openZoteroPdf = React.useCallback((file) => {
    if (!stageRef.current || !file) return;
    showRight('stage');
    stageRef.current.openFile(file, {});
  }, [showRight]);
  const dropOnZotero = React.useCallback(async ({ key, name }, file) => {
    try {
      const action = zoteroChipAction(await api.zoteroAttach(key, file), name || key);
      if (action.pdf) openZoteroPdf(action.pdf);
      else onError(new Error(action.error));
    } catch (error) {
      onError(error);
    }
  }, [openZoteroPdf, onError]);
  React.useEffect(() => {
    if (!active || typeof api.onZoteroDownloaded !== 'function') return undefined;
    return api.onZoteroDownloaded((found) => { if (found && typeof found.path === 'string') openZoteroPdf(found.path); });
  }, [active, openZoteroPdf]);
  // What the window itself would open in a new window or tab (a ⌘-click on a link the editor does not handle): main sends
  // it here while this listens, not to the default browser (src/main/index.cjs, 2026-10-02). Not while the project's folder
  // is being asked for: the Stage under that is out of reach.
  React.useEffect(() => {
    if (!active) return undefined;
    return api.onStageOpenLink((link) => { if (link && link.url) openLink(link.url, { newTab: !!link.newTab }); });
  }, [active, openLink]);
  // Settings' Import sign-ins (2026-11-15) asks whether a Stage is here (no `url`) and has a site opened on it to sign in
  // to again (`url`), a tab of its own: taking the event says so (ui/Settings.jsx OPEN_ON_STAGE).
  React.useEffect(() => {
    if (!active) return undefined;
    const onOpen = (event) => { event.preventDefault(); const url = event.detail && event.detail.url; if (url) openLink(url, { newTab: true }); };
    window.addEventListener('engelbart:open-on-stage', onOpen);
    return () => window.removeEventListener('engelbart:open-on-stage', onOpen);
  }, [active, openLink]);
  // Opened from the all-projects screen: shown once the Stage is there. `{ links }`: sites Onboarding's sign-in import said
  // to sign in to again, the first in the tab in front and the rest in tabs of their own.
  React.useEffect(() => {
    if (!initialStage || !stageRef.current) return;
    if (Array.isArray(initialStage.links)) initialStage.links.forEach((url, index) => openLink(url, { newTab: index > 0 }));
    else openItem(initialStage);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sandboxes = useSandboxes();
  const onRowClick = (row, event) => {
    if (row.type === 'child') { selectTopic(row.id); return; }
    if (row.type !== 'archive') noteOpen(row.id);
    if (row.type === 'archive') { openTab(`${ARCHIVE_TAB}${row.file}`, row.name); return; }
    // A GitHub repository opens its live preview in the Stage, its sandbox's shell in the terminal pane, or both (the
    // preview in front, the terminal a tab behind it); one still building (or failed, or stopped) shows its build, and
    // one ended after a week unopened is built again, its progress in the same build details.
    const sandbox = sandboxes && hasTag(row, 'git') ? sandboxes.items[row.id] : null;
    const click = repositoryClick(sandbox);
    if (click === 'preview') { sandboxes.open(sandbox.run); return; }
    if (click === 'terminal') { sandboxes.openTerminal(sandbox.run); return; }
    if (click === 'both') { sandboxes.openTerminal(sandbox.run, { show: false }); sandboxes.open(sandbox.run); return; }
    if (click === 'start') { sandboxes.openBuild(row); sandboxes.act(sandbox.run, () => api.startSandbox(row.id)); return; }
    if (click === 'details') { sandboxes.openBuild(row); return; }
    openItem(row, { newTab: !!event && (event.metaKey || event.ctrlKey) });
  };

  /* ------------------------------------------------------- the pane beside */

  // A note's or a workspace's mention clicked in either pane opens its document in the pane beside the one in front
  // (model/panes.js), in place of what was there. One already in front is not opened again: the strip shows the pane in
  // front, as it does the pane beside once it is drawn (they move only when the column is too narrow for both). ⌘-click
  // still opens a note's tab and goes to a workspace (DocEditor).
  const besideFront = activeTab === 'ws' ? (topic ? { kind: 'workspace', id: topic.id } : null) : activeTab.startsWith(ARCHIVE_TAB) || activeTab === PROJECT_TAB ? null : { kind: 'note', id: activeTab };
  const reveal = React.useRef(null); // the pane to scroll to after the next draw
  const revealPane = (i) => {
    const main = mainRef.current;
    if (main && main.scrollTo && main.scrollWidth > main.clientWidth) main.scrollTo({ left: i ? main.scrollWidth : 0, behavior: 'smooth' });
  };
  const openDocBeside = (item, link) => {
    if (!item || !item.id) return;
    const workspace = item.kind === 'workspace' ? index.get(item.id) : null;
    if (item.kind === 'workspace' && !workspace) return; // a workspace that is gone
    const { panes: next, at } = openBeside(beside, besideFront, { kind: item.kind, id: item.id, title: workspace ? workspace.node.name : item.name }, link);
    if (at == null) return;
    if (next === beside) { revealPane(at); return; }
    reveal.current = at;
    setBeside(next);
  };
  // A citation of the person's own thinking (2026-10-21, model/cite-open.js): its workspace or note opened beside the
  // document in front, or the one in front scrolled when it is that, to the passage it quotes, lit up (DocEditor
  // showPassage). A passage no longer in the document opens the document alone.
  const openCited = (cited) => {
    openDocBeside({ kind: cited.kind, id: cited.id, name: cited.name }, '');
    if (!cited.find) return; // the whole document: nothing to light
    const key = cited.kind === 'workspace' ? `ws:${cited.id}` : `note:${cited.id}`;
    let tries = 0;
    const attempt = () => {
      const editor = editorRefs.current.map((held) => held && held.current).find((held) => held && held.props && held.props.docKey === key);
      if (!editor || typeof docsRef.current[key] !== 'string') { tries += 1; if (tries < 60) setTimeout(attempt, 100); return; }
      const at = passageLine(editor.lines(), cited.find, cited.cite);
      if (at < 0) return;
      let drawn = 0;
      const show = () => { if (!editor.showPassage(at, cited.find) && (drawn += 1) < 20) setTimeout(show, 100); };
      setTimeout(show, 50);
    };
    setTimeout(attempt, 0);
  };
  citedRef.current = { open: openCited, where: { projectDir: project.dir, index, notes: [...notesById.values()] } };
  React.useEffect(() => {
    if (reveal.current == null) return;
    const at = reveal.current;
    reveal.current = null;
    revealPane(at);
  }, [beside]);
  // Its ×: the pane beside closes; what was typed in it is saved now.
  const closeBeside = (at) => {
    for (const doc of paneDocs.slice(at)) if (doc.key) flush(doc.key);
    setBeside((current) => closePane(current, at));
  };
  // A note renamed from its title, in front or beside: its tab, if it has one, and its pane take the new name.
  const renameNoteDoc = async (id, name) => {
    try {
      const renamed = await api.renameNote(project.id, id, name);
      setTabs((current) => current.map((tab) => (tab.id === id ? { ...tab, title: renamed.name } : tab)));
      setBeside((current) => current.map((pane) => (pane.kind !== 'workspace' && pane.id === id ? { ...pane, title: renamed.name } : pane)));
      await reload();
    } catch (error) {
      onError(error);
    }
  };
  // Another workspace's document beside, renamed from its title: its pane takes the name the tree has after it.
  const renameWorkspaceBeside = async (id, name) => {
    try {
      await api.renameWorkspace(project.id, id, name);
      setBeside((current) => current.map((pane) => (pane.kind === 'workspace' && pane.id === id ? { ...pane, title: name } : pane)));
      await reload();
    } catch (error) {
      onError(error);
    }
  };

  /* ---------------------------------------------------------------- topics */

  // Going to another workspace opens what it had open when it was left; its own name again opens its document.
  const selectTopic = (id) => {
    if (id === topicId) { showWs(); return; }
    const restored = restoredTabs(views.current[id], notesById, null);
    setTopicId(id);
    setTabs(restored.tabs);
    setActiveTab(restored.active);
  };
  selectRef.current = selectTopic;

  /* ------------------------------------------------------- the Agent Viewer */

  // A row clicked in the Agent Viewer (2026-10-12; main's agentMap:reveal): the workspace or note the ask was on comes to
  // the front and its line is shown (model/askLine.js finds it where it is now) and lit up; a highlight's paper opens in
  // the Stage at its passage; a Build with no line of its own shows its card. A line that is gone says so. `flash: false`
  // shows the line without lighting it up (a Build from the Agents dropdown or the Inbox, 2026-10-13).
  const revealAsk = (target) => {
    if (!target || !target.place || target.place.projectId !== project.id) return;
    const { place, routedTo, buildId } = target, ref = place.ref;
    if (!ref) return; // a post-it's quick task: nowhere in a document
    // A citation or a link clicked in the capture bar's answer (2026-11-22): opened as the same link in a document is.
    if (ref.kind === 'link') { if (typeof ref.href === 'string' && ref.href) openLink(ref.href); return; }
    if (ref.kind === 'mark') {
      const row = ref.rowId ? library.find((held) => held.id === ref.rowId) : null;
      // A row saved a moment ago (quick capture's ⌘S, then "Open in Engelbart") may not have reached this window's
      // library yet: looked for again for three seconds, as a note made a moment ago is.
      if (stageRef.current && !row && !ref.url && ref.rowId && (target.waited = (target.waited || 0) + 1) < 30) { setTimeout(() => revealRef.current(target), 100); return; }
      if (!stageRef.current || (!row && !ref.url)) { onError(new Error('This highlight\'s paper is no longer here')); return; }
      showRight('stage');
      if (row) stageRef.current.openRow(row, place.quote || '', ''); else stageRef.current.openInput(ref.url);
      return;
    }
    let key;
    if (ref.kind === 'note') {
      const note = notesByIdRef.current.get(ref.id);
      if (!note) {
        // A note made a moment ago (quick capture's daily note) may not have reached this window's library yet.
        target.waited = (target.waited || 0) + 1;
        if (target.waited < 30) setTimeout(() => revealRef.current(target), 100); else onError(new Error('This note is no longer here'));
        return;
      }
      openTab(note.id, note.name);
      key = `note:${note.id}`;
    } else {
      if (!index.get(ref.workspaceId)) { onError(new Error('This workspace is no longer here')); return; }
      selectTopic(ref.workspaceId);
      showWs();
      key = `ws:${ref.workspaceId}`;
    }
    // The document reaches its editor a few renders later (and is read first when it was not open).
    let tries = 0;
    const attempt = () => {
      const editor = editorRefs.current.map((held) => held && held.current).find((held) => held && held.props && held.props.docKey === key);
      if (!editor || typeof docsRef.current[key] !== 'string') { tries += 1; if (tries < 60) setTimeout(attempt, 100); return; }
      const lines = editor.lines();
      let at = place.text ? findAskLine(lines, { text: place.text, line: place.line, routedTo }) : -1;
      if (at < 0 && buildId) at = findBuildLine(lines, buildId);
      // A line to be asked (quick capture's question) was written by main a moment ago: this window may still hold the
      // document from before it.
      if (at < 0 && target.ask && (tries += 1) < 60) { setTimeout(attempt, 100); return; }
      if (at < 0) { if (target.onMissing) target.onMissing(); else if (place.text) onError(new Error('This line is no longer here')); return; }
      let drawn = 0;
      const show = () => {
        if (!editor.showLine(at, { flash: target.flash !== false }) && (drawn += 1) < 20) { setTimeout(show, 100); return; }
        // Asked as Enter on the line asks it (DocEditor askInline), once.
        if (target.ask && !target.asked) { target.asked = true; editor.askInline(at); }
      };
      setTimeout(show, 50);
    };
    setTimeout(attempt, 0);
  };
  const revealRef = React.useRef(revealAsk);
  revealRef.current = revealAsk;
  // What is being done here, for the capture bar opened over Engelbart (2026-11-22, Hudson: "it should know the state of
  // what im doingh in eenegelbart like the project and stuff and what is open in stage and that should be saved as well.
  // we wanna presrve combinations of context"): the project, the document in front, what the Stage shows and the text
  // selected, with whether it is selected on the Stage or in a document. Main asks for it (capture/index.cjs ownFront).
  const captureState = React.useRef(null);
  captureState.current = () => {
    const note = activeTab !== 'ws' ? notesByIdRef.current.get(activeTab) : null;
    const doc = note ? { kind: 'note', id: note.id, name: note.name } : activeTab === 'ws' && topic ? { kind: 'workspace', id: topic.id, name: topic.name } : null;
    let stage = null;
    if (stageShown.current && stageRef.current && typeof stageRef.current.shown === 'function') { try { stage = stageRef.current.shown(); } catch { stage = null; } }
    const picked = typeof window.getSelection === 'function' ? window.getSelection() : null;
    // Text selected in a document is read by its editor, as ⌘C copies it: the browser's String() of the selection ends
    // at the first line of an answer it crosses (2026-12-11; Hudson, 2026-11-28: "Figure out why these were not highlighted").
    const inDoc = picked && !picked.isCollapsed ? editorRefs.current.map((held) => held && held.current).find((held) => held && typeof held.selectedText === 'function' && held.selectedText()) : null;
    const text = picked && !picked.isCollapsed ? String(inDoc ? inDoc.selectedText() : picked).trim().slice(0, 5000) : '';
    const at = text && picked.anchorNode ? (picked.anchorNode.nodeType === 1 ? picked.anchorNode : picked.anchorNode.parentElement) : null;
    return { projectId: project.id, project: project.name, doc, stage, selection: text, selectionIn: text ? (at && at.closest && at.closest('[data-stage="1"]') ? 'stage' : 'doc') : '' };
  };
  React.useEffect(() => {
    if (!active) return undefined;
    const say = () => { try { return captureState.current(); } catch { return null; } };
    window.__engelbartCaptureState = say;
    // Quick capture's ⌘S with text selected in a document (2026-12-11): that text highlighted in it, by its editor
    // (DocEditor.highlightSelection, as ⌘⇧H), so the note is saved and undone as any edit is. → whether it was
    const mark = () => { try { const held = editorRefs.current.map((ref) => ref && ref.current).find((ed) => ed && typeof ed.selectedText === 'function' && ed.selectedText()); return !!held && held.highlightSelection({ onlyOn: true }); } catch { return false; } };
    window.__engelbartHighlightSelection = mark;
    return () => {
      if (window.__engelbartCaptureState === say) delete window.__engelbartCaptureState;
      if (window.__engelbartHighlightSelection === mark) delete window.__engelbartHighlightSelection;
    };
  }, [active]);
  // Taken from main when this window is told of one, and once when the project opens (a click that opened it).
  React.useEffect(() => {
    if (!api.takeAgentReveal) return undefined;
    const take = () => api.takeAgentReveal(project.id).then((target) => { if (target) revealRef.current(target); }).catch(() => {});
    take();
    return api.onAgentReveal ? api.onAgentReveal(take) : undefined;
  }, [project.id]);

  /* ------------------------------------------------------------ next place */

  // The recent workspaces and the agents (state.json, read again whenever the main process says they changed).
  const [nav, setNav] = React.useState({ recent: [], agents: [] });
  React.useEffect(() => {
    let live = true;
    const load = () => api.nav().then((value) => { if (live && value) setNav(value); }).catch(() => {});
    load();
    const off = api.onNav(load);
    return () => { live = false; off(); };
  }, []);
  // Being in a workspace is looking at whatever an agent left there.
  React.useEffect(() => {
    if (!active || !topic) return;
    if (nav.agents.some((agent) => agent.status === 'waiting' && agent.projectId === project.id && agent.workspaceId === topic.id)) api.seenAgents(project.id, topic.id).catch(() => {});
  }, [active, nav, topic && topic.id, project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Going to a workspace is not using it (2026-11-22, Hudson: "I don't like how Command+J includes ones that I just click
  // on. So I should actually have to edit it or rename it or do something with it"; from 2026-11-13 a visit was told to
  // the main process as a use). What is done in one is recorded where it is done: typing (recordEdit, above), making,
  // renaming and building in the main process. ⌘J's turns then go through the places worked in, in their order.
  // ⌘J went only to this project's workspaces from 2026-10-01 to 2026-12-11; since then to every top-level project's
  // places worked in during the last day, and one in another project opens that project there (goTo). Never fewer than
  // three places (2026-11-22: "There should always be at least three"): past the ones worked in, this project's others by
  // when each last changed on disk (model/nav.js atLeast). Agents waiting stay this project's.
  const navHere = React.useMemo(() => ({
    // Since 2026-12-11 ⌘J goes through every place worked in during the last day, of every project, at least three (model/nav.js dayPlaces).
    recent: atLeast(dayPlaces(nav.recent), allWorkspaces, { projectId: project.id, projectName: project.name }),
    // with the ones of no project: questions the capture bar left answering in today's note (model/sidebar.js agentEntries)
    agents: nav.agents.filter((agent) => agent.projectId === project.id || !agent.projectId),
  }), [nav, project.id, project.name, allWorkspaces]);
  const next = React.useMemo(() => {
    const place = nextPlace({ here: topic ? { projectId: project.id, workspaceId: topic.id } : null, recent: navHere.recent, agents: navHere.agents });
    if (place && place.projectId !== project.id) return place; // another project's (2026-12-11): named as main read it
    const held = place && index.get(place.workspaceId);
    return held ? { ...place, name: held.node.name } : null; // the names are the tree's, current after a rename
  }, [navHere, topic, project.id, index]);
  // The @ menu: Bart, Task, Note, the open page, the project's other workspaces (written in last first), then the library,
  // all of it, what this workspace holds first (model/rail.js).
  const mentionSpaces = React.useMemo(() => {
    const order = new Map();
    nav.recent.forEach((entry, i) => { if (entry.projectId === project.id && !order.has(entry.workspaceId)) order.set(entry.workspaceId, i); });
    const rank = (workspace) => (order.has(workspace.id) ? order.get(workspace.id) : Infinity);
    return allWorkspaces.map((workspace, i) => ({ workspace, i })).sort((a, b) => rank(a.workspace) - rank(b.workspace) || a.i - b.i).map(({ workspace }) => workspace);
  }, [allWorkspaces, nav.recent, project.id]);
  // What the project's things say, asked for while the menu is open (MATH-29): a pdf, a note or a workspace is found by a
  // phrase inside it too.
  const [mentionOpen, setMentionOpen] = React.useState(false);
  // Since 2026-11-11 the main process's search (store/search.cjs) for what is typed after the @: the whole library's things,
  // by their names with a typo, their notes and their text, whichever project holds them.
  const [mentionBodies, askMention] = useAskedSearch(project.id, mentionOpen);
  // `mentionItems.holds(query)`: whether the search's answer keeps the menu open past a space (model/rail.js contentHolds),
  // carried on the function so every editor that is given the list has it.
  const mentionItems = React.useMemo(() => {
    const rows = (query) => { askMention(query); return mentionRows({ query, library: findable, page: pageKnown ? openPage : null, pageRow: pageKnown ? pageKnown.row : null, workspaces: mentionSpaces, hereId: topic ? topic.id : null, bodies: mentionBodies, zotero: zoteroOn, here: railIds }); };
    rows.holds = (query) => contentHolds(mentionBodies, query);
    return rows;
  }, [findable, openPage, pageKnown, mentionSpaces, topic, mentionBodies, askMention, zoteroOn, railIds]);
  // A mentioned workspace's peek (workspace/WorkspacePeek.jsx): the tree, state.json's agents and recent edits, and its
  // document as open here (unsaved words included) or as saved.
  const peekRef = React.useRef(null);
  peekRef.current = { nav, docs, index };
  const workspacePeek = React.useMemo(() => ({
    info: (id) => {
      const { nav: held, index: tree } = peekRef.current;
      const at = tree.get(id);
      if (!at) return null;
      const above = [];
      for (let up = at.parent; up; up = tree.get(up.id).parent) above.unshift(up.name);
      const theirs = held.agents.filter((agent) => agent.projectId === project.id && agent.workspaceId === id);
      const bart = theirs.some((agent) => agent.status === 'waiting') ? 'waiting' : theirs.some((agent) => agent.status === 'running') ? 'running' : null;
      const edit = held.recent.find((entry) => entry.projectId === project.id && entry.workspaceId === id);
      return { name: at.node.name, above, bart, editedAt: edit ? (edit.wrote === undefined ? edit.at : edit.wrote) : null }; // written in, not only gone to
    },
    read: (id) => {
      const open = peekRef.current.docs[`ws:${id}`];
      return open !== undefined ? Promise.resolve(open) : api.readDoc(project.id, { kind: 'workspace', workspaceId: id });
    },
  }), [project.id]);
  // A ⌘-click on a workspace's mention goes there (the one workspace in the strip changes); a click opens its document
  // beside this one (openDocBeside).
  const openMentionedWorkspace = (id) => { if (index.has(id)) selectTopic(id); };
  const goTo = (place) => {
    if (place && place.projectId && place.projectId !== project.id) onOpenProject(place.projectId, place.workspaceId); // ⌘J into another project (2026-12-11)
    else if (place) selectTopic(place.workspaceId);
  };
  // ⌘J, wherever the keyboard is: the app's pages see it in the capture phase, before the editor or a terminal can; a
  // Browser page has the main process send it (src/main/browser/views.cjs).
  const goNext = React.useRef(null);
  goNext.current = () => goNextAgentRef.current();
  React.useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      if (!matchesShortcut(event, shortcutsNow().next)) return; // ⌘J unless changed (Settings › Keyboard shortcuts)
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) goNext.current();
    };
    window.addEventListener('keydown', onKey, true);
    const off = api.onNextWorkspace(() => goNext.current());
    return () => { window.removeEventListener('keydown', onKey, true); off(); };
  }, [active]);

  // A workspace made from the sidebar (2026-10-07: Workspaces' +, a workspace's + or its More), named in its dialog, at the
  // top or in `parentId`; with no name it is untitled and the caret goes to its title. Then it is gone into. What went
  // wrong is the dialog's to say. A project with none makes one at the top (the empty document's + Workspace).
  const createWorkspace = async ({ name = '', parentId = null } = {}) => {
    const level = parentId ? ((index.get(parentId) || {}).node || {}).children || [] : tree.workspaces;
    const given = String(name || '').trim();
    const created = await api.createWorkspace(project.id, { name: given || nextUntitled('Project', level.map((candidate) => candidate.name)), parentId });
    await reload();
    if (!given) wantTitleFocus.current = true;
    selectTopic(created.id);
    return created;
  };
  const addTopic = () => createWorkspace().catch(onError);

  // A project's menu, Create daily journal (2026-11-13): it is marked, today's project is made in it when it has none,
  // and that one is gone to; Stop daily journal only unmarks it. Each later day's is made by the main process.
  const setJournal = async (id, on) => {
    try {
      const out = await api.setJournal(project.id, id, on);
      await reload();
      if (on && out && out.today) selectTopic(out.today.id);
    } catch (error) {
      onError(error);
    }
  };

  const renameWorkspace = async (id, name) => {
    try {
      await api.renameWorkspace(project.id, id, name);
      await reload();
    } catch (error) {
      onError(error);
    }
  };
  // A project dragged onto another in the sidebar, or onto the Projects heading (the top): moved there (2026-11-24).
  const moveWorkspace = async (id, parentId) => {
    try {
      await api.moveWorkspace(project.id, id, parentId || null);
      await reload();
    } catch (error) {
      onError(error);
    }
  };

  // Delete, from the switcher (2026-09-30): the workspace and all nested in it go into the trash, restorable there for a
  // week. When the one open here is among them, the one above it opens instead (else the one below, else its parent).
  const deleteTopic = async (id) => {
    const at = index.get(id);
    if (!at) return;
    try {
      await Promise.all([...pending.current.keys()].map((key) => flush(key)));
      await api.trashWorkspace(project.id, id);
      let inside = false;
      for (let up = here; up && !inside; up = up.parent ? index.get(up.parent.id) : null) inside = up.node.id === id;
      if (inside) {
        const level = at.parent ? at.parent.children : tree.workspaces;
        const i = level.findIndex((candidate) => candidate.id === id);
        const instead = level[i - 1] || level[i + 1] || at.parent;
        if (instead) selectTopic(instead.id);
        else { setTopicId(null); setTabs([WS_TAB]); setActiveTab('ws'); }
      }
      await reload();
    } catch (error) {
      onError(error);
    }
  };

  // Restore, in the trash: the workspace back where it was, and open.
  const restoreTopic = async (id) => {
    await api.restoreWorkspace(project.id, id);
    await reload();
    selectTopic(id);
  };

  // The project's name, from the sidebar's project menu (Rename).
  const renameProject = async (name) => {
    try {
      await api.renameProject(project.id, name);
      await reload();
    } catch (error) {
      onError(error);
    }
  };
  // The project's Builds, for the sidebar's Agents.
  const buildList = React.useMemo(() => Object.values(builds), [builds]);

  /* ------------------------------------------------- agents, pages, folders */

  // The Agents list (model/sidebar.js agentEntries, 2026-10-13: the Inbox folded in): this project's asks, Builds and Connect
  // your library's notes, each counted where it is; the switcher counts the other top-level projects from state.json.
  const connectHere = React.useMemo(() => connectInbox(connectSessions, project.id).map((entry) => {
    const line = dockLine(connectSessions.find((session) => session.id === entry.sessionId));
    return { ...entry, tone: line ? line.tone : 'done' };
  }), [connectSessions, project.id]);
  // The repositories' builds the bell held are rows among them (2026-10-16), and every row goes three days after it last
  // changed, a day after it was clicked, or when its × puts it away (model/sidebar.js keptAgents; checked each minute).
  const repoRows = React.useMemo(() => (sandboxes ? repoEntries(availableBuildNotifications(sandboxes.notifications, sandboxes.items), sandboxes.items, sandboxes.library || []) : []), [sandboxes]);
  const [agentMarks, setAgentMarks] = React.useState(() => readStored(AGENT_MARKS_KEY));
  React.useEffect(() => { writeStored(AGENT_MARKS_KEY, agentMarks); }, [agentMarks]);
  const [minute, setMinute] = React.useState(() => Date.now());
  React.useEffect(() => { const timer = setInterval(() => setMinute(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const entries = React.useMemo(
    () => keptAgents([...agentEntries({ agents: navHere.agents, builds: buildList, connect: connectHere, projectId: project.id }), ...repoRows], agentMarks, minute),
    [navHere.agents, buildList, connectHere, project.id, repoRows, agentMarks, minute],
  );
  const treeIndex = React.useMemo(() => indexTree(tree.workspaces), [tree.workspaces]);
  const projectCounts = React.useMemo(() => {
    const by = new Map();
    for (const agent of nav.agents) {
      if (!agent || !agent.projectId || agent.projectId === project.id || (agent.status !== 'running' && agent.status !== 'waiting')) continue;
      if (!by.has(agent.projectId)) by.set(agent.projectId, []);
      by.get(agent.projectId).push({ id: `agent:${agent.id}`, state: agent.status === 'running' ? 'running' : 'unseen', at: agent.status === 'running' ? agent.started : (agent.finished || agent.started) });
    }
    const out = new Map([...by].map(([id, list]) => [id, summarize(keptAgents(list, agentMarks, minute))]));
    out.set(project.id, summarize(entries));
    return out;
  }, [nav.agents, entries, project.id, agentMarks, minute]);
  const nodeCounts = React.useMemo(() => rollUp(treeIndex, entries), [treeIndex, entries]);
  // Going to an agent (2026-10-16: "Clicking on an agent should take me to the note or project where the agent ran/is
  // running"): an ask, the note or project it was asked in (revealAsk); a Build, its project's document at its card, or the
  // archived version it was put in as when its card is not in the document now; a sticky's quick task, its card, the
  // stickies brought into sight; a repository's build, its preview, its terminal or its build details, as its row in the
  // sidebar opens; a Connect note, its popup. The row is marked clicked (keptAgents: viewed, gone a day later). `rect`:
  // the row's, for the quick task's card.
  const markAgentRow = (id, what) => setAgentMarks((now) => markAgent(now, id, what));
  const goAgent = (entry, rect = null) => {
    if (!entry) return;
    markAgentRow(entry.id, 'clicked');
    if (entry.kind === 'connect') { onOpenConnect(entry.sessionId); return; }
    if (entry.kind === 'repo') {
      if (!sandboxes) return;
      sandboxes.markNotificationsRead([entry.notification.id]);
      if (canOpenPreview(entry.run)) sandboxes.open(entry.run);
      else if (canOpenTerminal(entry.run)) sandboxes.openTerminal(entry.run);
      else if (entry.repo) sandboxes.openBuild(entry.repo, null);
      return;
    }
    const task = entry.task;
    if (task && task.kind === 'quick') {
      setPostItsHidden(false);
      setPostItBuild(null);
      setQuickTask({ id: task.id, postItId: task.postItId || null, anchor: rect });
      return;
    }
    if (task && task.workspaceId && index.has(task.workspaceId)) {
      const version = task.version ? { file: task.version.file, title: task.version.title } : null;
      revealAsk({ place: { projectId: project.id, ref: { kind: 'workspace', workspaceId: task.workspaceId } }, buildId: task.id, flash: false, onMissing: version ? () => { goToVersion(task.workspaceId, version).catch(onError); } : null });
      return;
    }
    if (entry.doc) {
      // a note asked in from a project: that project, with the note in front
      if (entry.doc.kind === 'note' && entry.node && index.has(entry.node) && entry.node !== topicId) selectTopic(entry.node);
      revealAsk({ place: { projectId: project.id, ref: entry.doc }, flash: false });
      return;
    }
    if (entry.node && index.has(entry.node)) selectTopic(entry.node);
  };
  // A row's × (2026-10-16): put away until it changes again; a Connect note that is done is dismissed for good, a
  // repository's notification cleared.
  const dismissAgent = (entry) => {
    if (!entry) return;
    markAgentRow(entry.id, 'dismissed');
    if (entry.kind === 'connect' && entry.state !== 'running') api.connectDismiss(entry.sessionId).catch(() => {});
    if (entry.kind === 'repo' && sandboxes) sandboxes.clearNotifications([entry.notification.id]);
  };
  // ⌘J (2026-10-13: "Next agent needing attention"): what failed, then what needs you, then what finished, oldest first,
  // never the one just gone to; with nothing waiting, the recent projects in turn (model/nav.js nextPlace).
  const lastAgent = React.useRef(null);
  const goNextAgentRef = React.useRef(() => {});
  goNextAgentRef.current = () => {
    const time = (iso) => Date.parse(iso || '') || 0;
    const queue = entries
      .filter((entry) => READY_STATES.has(entry.state) && !entry.viewed && entry.id !== lastAgent.current && (entry.kind === 'connect' || (entry.node && index.has(entry.node))))
      .sort((a, b) => AGENT_RANK[b.state] - AGENT_RANK[a.state] || time(a.at) - time(b.at));
    if (queue.length) { lastAgent.current = queue[0].id; goAgent(queue[0]); return; }
    lastAgent.current = null;
    goTo(next);
  };
  const seenAll = () => {
    for (const id of new Set(entries.filter((entry) => entry.state === 'unseen' && entry.node).map((entry) => entry.node))) api.seenAgents(project.id, id).catch(() => {});
    for (const entry of connectHere) if (entry.tone === 'done') api.connectDismiss(entry.sessionId).catch(() => {});
    const unseenIds = entries.filter((entry) => entry.state === 'unseen' && !entry.viewed).map((entry) => entry.id);
    if (unseenIds.length) setAgentMarks((now) => unseenIds.reduce((marks, id) => markAgent(marks, id, 'clicked'), now));
    const unreadRepos = entries.filter((entry) => entry.kind === 'repo' && !entry.viewed).map((entry) => entry.notification.id);
    if (unreadRepos.length && sandboxes) sandboxes.markNotificationsRead(unreadRepos);
  };
  // Ctrl+1–9 (2026-10-13): this top-level project's level-2 projects, in its order, wherever the keyboard is.
  React.useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      const digit = matchesShortcut(event, shortcutsNow().projects); // ⌃1–9 unless changed (Settings › Keyboard shortcuts)
      if (!digit) return;
      const id = shortcutProjects(tree.workspaces)[digit - 1];
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && selectRef.current) selectRef.current(id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, tree.workspaces]);

  // The pages opened here, for the clock: projects gone to and notes put in front (this machine's, per top-level project).
  const [visits, setVisits] = React.useState(() => readVisits(project.id));
  React.useEffect(() => { if (topic) setVisits((now) => visited(now, { kind: 'project', id: topic.id })); }, [topic && topic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (notesById.has(activeTab)) setVisits((now) => visited(now, { kind: 'note', id: activeTab })); }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    try { const all = JSON.parse(window.localStorage.getItem(VISITS_KEY) || '{}'); all[project.id] = visits; window.localStorage.setItem(VISITS_KEY, JSON.stringify(all)); } catch { /* not remembered */ }
  }, [visits, project.id]);
  const openProjectPage = React.useCallback(() => {
    setTabs((current) => (current.some((tab) => tab.id === PROJECT_TAB) ? current : [...current, { id: PROJECT_TAB, title: project.name }]));
    setActiveTab(PROJECT_TAB);
  }, [project.name]);
  const openRecent = (page) => {
    if (page.kind === 'top') openProjectPage();
    else if (page.kind === 'project') selectTopic(page.id);
    else if (page.kind === 'note') { const note = notesById.get(page.id); if (note) openTab(note.id, note.name); }
  };

  // The person's folders (2026-10-13): the same in every project, each a list of library items (main keeps them).
  const [folders, setFolders] = React.useState([]);
  React.useEffect(() => {
    if (!api.folders) return undefined;
    let live = true;
    api.folders().then((list) => { if (live && Array.isArray(list)) setFolders(list); }).catch(() => {});
    const off = api.onFolders ? api.onFolders((change) => { if (live && change && Array.isArray(change.folders)) setFolders(change.folders); }) : () => {};
    return () => { live = false; off(); };
  }, []);
  const addToFolder = async (folderId, ids) => {
    const next = await api.addToFolder(folderId, ids);
    if (Array.isArray(next)) setFolders(next);
    if (ids.length) flash(ids[ids.length - 1]);
  };
  const removeFromFolder = (folderId, id) => { api.removeFromFolder(folderId, id).then((next) => { if (Array.isArray(next)) setFolders(next); }).catch(onError); };
  const createFolder = async (name) => { const made = await api.createFolder(name); if (made && Array.isArray(made.folders)) setFolders(made.folders); };
  const renameFolder = (folderId, name) => { api.renameFolder(folderId, name).then((next) => { if (Array.isArray(next)) setFolders(next); }).catch(onError); };
  const deleteFolder = (folderId) => { api.deleteFolder(folderId).then((next) => { if (Array.isArray(next)) setFolders(next); }).catch(onError); };

  /* --------------------------------------------------------------- sidebar */
  // Everything that brings a library item into this workspace links it (context, and off `removed`); adding makes the
  // row first, or finds the library's own when it already holds the thing (addOrFind, MATH-67). The row that arrives flashes.

  // A GitHub repository that comes in starts its sandbox (src/main/sandbox); one that could not start is still added and
  // linked, and says why.
  // `opts.picked`: the @ menu linked them (MATH-57), so they leave with their last mention.
  const linkIds = async (ids, opts) => {
    if (!topic || !ids.length) return;
    const linked = await api.linkToWorkspace(project.id, topic.id, ids, opts);
    await reload();
    flash(ids[ids.length - 1]);
    if (linked && linked.sandbox_error) onError(new Error(linked.sandbox_error));
  };

  const addInput = async (input, name, opts) => {
    if (!topic) throw new Error('Open a workspace first');
    const row = await addOrFind(api, input, name ? { name } : undefined);
    await linkIds([row.id], opts);
    if (row.sandbox_error) onError(new Error(row.sandbox_error));
    return row;
  };

  // "Choose from disk…": every file and folder picked, each its own row; what could not be added is said, the rest is linked.
  const pickFromDisk = async () => {
    const paths = await api.pickLibraryPaths();
    const problems = [];
    const ids = [];
    for (const file of paths || []) {
      try { ids.push((await addOrFind(api, file)).id); } catch (error) { problems.push(errorMessage(error)); }
    }
    await linkIds(ids);
    return problems;
  };

  // Dropped on the sidebar's library rows or into the document (MATH-19): files from Finder, a picture or a link from a
  // browser (model/drop.js), each its own row, in order, then all linked here; what could not be added is said.
  const addDroppedHere = async (items) => {
    const { rows: made, problems } = await addDropped(items, { api, errorMessage });
    try {
      if (topic) await linkIds(made.map((row) => row.id));
      else if (made.length) await reload();
    } catch (error) {
      problems.push(errorMessage(error));
    }
    for (const row of made) if (row.sandbox_error) problems.push(`${row.name}: ${row.sandbox_error}`);
    if (problems.length) onError(new Error(problems.join(' · ')));
  };

  // A note made from the sidebar's + or the @ menu's Note: named after what was typed, else untitled; made here. Every new
  // note opens as a tab (2026-09-23): in front with the caret in its title from the +, behind the document from the @
  // menu, whose line is still being typed.
  const makeNote = async (name, openIt) => {
    const given = String(name || '').trim();
    const note = await api.createNote(project.id, { name: given || nextUntitled('Note', (tree.notes || []).map((candidate) => candidate.name)), workspaceId: topic.id });
    await linkIds([note.id]);
    if (openIt && !given) wantTitleFocus.current = true;
    openTab(note.id, note.name, !openIt);
    return note;
  };

  // A repository picked from the +'s GitHub view: the library's row for it comes in, else it is added by its address
  // (signed in, so a private one gets its GitHub id too).
  const pickRepo = async ({ repo, row }) => {
    if (row) await linkIds([row.id]);
    else await addInput(repo.url);
  };

  // What + on a folder of Sources adds goes into that folder (the library's row, made or found); with no folder, here.
  const addInputTo = async (input, folderId) => {
    if (!folderId) return addInput(input);
    const row = await addOrFind(api, input);
    await reload();
    await addToFolder(folderId, [row.id]);
    if (row.sandbox_error) onError(new Error(row.sandbox_error));
    return row;
  };
  const pickFromDiskTo = async (folderId) => {
    if (!folderId) return pickFromDisk();
    const paths = await api.pickLibraryPaths();
    const problems = [], ids = [];
    for (const file of paths || []) {
      try { ids.push((await addOrFind(api, file)).id); } catch (error) { problems.push(errorMessage(error)); }
    }
    if (ids.length) { await reload(); await addToFolder(folderId, ids); }
    return problems;
  };
  const pickRepoTo = async (entry, folderId) => {
    if (!folderId) return pickRepo(entry);
    const row = entry.row || await addOrFind(api, entry.repo.url);
    await reload();
    await addToFolder(folderId, [row.id]);
  };
  const newNoteIn = async (folderId) => {
    const note = await makeNote('', true);
    if (folderId && note) await addToFolder(folderId, [note.id]);
    return note;
  };

  // The trash: off this workspace, not out of the library. A note's tab closes and a paper leaves the right pane.
  const trashRow = async (row) => {
    if (!topic) return;
    try {
      await api.unlinkFromWorkspace(project.id, topic.id, row.id);
      if (tabs.some((tab) => tab.id === row.id)) closeTab(row.id);
      await reload();
    } catch (error) {
      onError(error);
    }
  };

  // An item picked from the @ menu comes into this workspace; the open page is added to the library first, under the name the mention carries.
  // Linked so, it is unlinked again when the document's last mention of it goes, and linked once more when ⌘Z brings that
  // back (MATH-57); an item already linked, from the sidebar or elsewhere, is not (main: projects.cjs linkToWorkspace).
  const mentionPicked = (item) => {
    if (!topic) return;
    const done = item.kind === 'fresh' ? addInput(item.input, item.name, { picked: true }) : item.row ? linkIds([item.row.id], { picked: true }) : null;
    if (done) done.catch((error) => onError(error));
  };
  // This workspace's document edited (onDocChange): the mentions before and after it decide (model/rail.js pickedChanges).
  // `dropped` holds what was unlinked here for that, workspace id and item id, for the undo that brings it back.
  const dropped = React.useRef(new Set());
  unmentionRef.current = (workspaceId, before, after) => {
    if (!topic || workspaceId !== topic.id || typeof before !== 'string') return; // not yet read: nothing was removed
    if (!before.includes('@[') && !after.includes('@[')) return;
    const mine = new Set([...dropped.current].filter((key) => key.startsWith(`${topic.id} `)).map((key) => key.slice(topic.id.length + 1)));
    const { unlink, relink } = pickedChanges({ before: mentionedIds(before, library), after: mentionedIds(after, library), picked: topic.picked || [], dropped: mine });
    for (const id of unlink) {
      dropped.current.add(`${topic.id} ${id}`);
      api.unlinkFromWorkspace(project.id, topic.id, id, { unmentioned: true }).then(() => reload()).catch((error) => onError(error));
    }
    for (const id of relink) dropped.current.delete(`${topic.id} ${id}`);
    if (relink.length) linkIds(relink, { picked: true }).catch((error) => onError(error));
  };

  // Continue in workspace on a highlight's answer (MATH-27): the passage, the @bart question and the answer at the end of
  // this workspace's document as a thread like any other (pdf/canvas.js continueLines), so it goes on here. The paper is
  // mentioned, and a library paper comes into the workspace as a mention brings it.
  // It goes on in whatever document is in front (Hudson, 2026-11-11: "continue in whatever i have open at that time,
  // whether it is a project or a note"): a note's tab, the project's page, else this workspace's document. An archived
  // version is read-only, so from one it goes to the workspace's.
  const continueAsk = async ({ quote, question, answer, foot, paper, page }) => {
    if (!topic) return;
    const front = docOf(activeTab, topic), here = front.key && front.ref && !front.archive ? front : workspaceDoc(topic.id);
    const key = here.key, ref = here.ref;
    try {
      const held = docsRef.current[key] !== undefined ? docsRef.current[key] : await api.readDoc(project.id, ref);
      changeDoc(key, ref, importedInto(held, continueLines({ quote, question, answer, foot, paper, page }))); // under "# Imported
      if (here !== front) showWs();
      if (paper && paper.rowId && !inRail(paper.rowId)) await linkIds([paper.rowId]);
    } catch (error) {
      onError(error);
    }
  };

  // A paper's button in an @discover guide (2026-10-02): + Save adds it as the Stage's Save with Enter does when the tab
  // has no copy (the address, named with its title, linked here; main keeps its pdf straight away), + Workspace links the
  // library's row. Two clicks never make two rows: the second finds it here, or main refuses it as already in the library.
  const saveGuidePaper = ({ address, title }) => savePaper({ address, title, library, inRail }, { addInput, linkIds });
  // Its filled bookmark clicked (2026-10-16, David: unbookmark): the paper leaves this workspace and stays in the library,
  // as the rail's trash does; the bookmark then reads + (in the library, not here).
  const unsaveGuidePaper = async ({ address }) => {
    const { state, row } = paperState(library, address, inRail);
    if (state !== 'here' || !topic) return;
    await api.unlinkFromWorkspace(project.id, topic.id, row.id);
    if (tabs.some((tab) => tab.id === row.id)) closeTab(row.id);
    await reload();
  };
  // The Browser's Save: the page as a new row, named in the card, into the library alone or also into this workspace.
  const savePage = async (name, here) => { await savePageRow(name, here); };
  // → the library's new row, or null when the page could not be kept (said by onError).
  const savePageRow = async (name, here) => {
    if (!openPage) return null;
    // A pdf read from the web is kept as a copy (<data root>/assets/pdfs), and so is a plain web page, as its tab shows it
    // (assets/pages, MATH-17), each with its address beside it; anything else is linked. A page that cannot be kept says
    // why and adds nothing: it is not linked instead.
    let row;
    if (openPage.bytes) row = await api.addLibraryPdf(openPage.input, openPage.bytes, { name });
    else if (savesPageCopy(openPage, pageKnown && pageKnown.found)) {
      try { row = await api.addLibraryPage(openPage.tabId, openPage.input, { name }); } catch (error) { onError(error); return null; }
    } else row = await api.addLibraryItem(openPage.input, { name });
    if (here) await linkIds([row.id]);
    else await reload();
    if (row.sandbox_error) onError(new Error(row.sandbox_error));
    toCurius(name);
    return row;
  };
  // A web page saved here goes to Curius too (2026-12-11, Hudson: "when I do Command+S and save a website, that should
  // also save it to my Curius if it's a website"): main decides whether it goes (connected, the switch in Curius's
  // settings, the page not switched off); a pdf is not a website.
  const toCurius = (name) => {
    if (!openPage || openPage.bytes || !openPage.webPage || !/^https?:\/\//i.test(openPage.input || '') || typeof api.curiusSaved !== 'function') return;
    api.curiusSaved(openPage.input, name || openPage.title || '').catch(() => {});
  };
  // A note on what is in front on the Stage (Hudson, 2026-11-15: "create a new note for the current resource. title it
  // the name of what im reading and then the first body text should automatically be @source and if i make a note for
  // that resource it should be auto-added to library"). What the library does not hold is saved first, as Save with
  // "also here" does (a pdf from the web and a plain page as a copy); one it holds comes into this workspace. The note
  // is named after it, made in this workspace, its first line the item's mention, and opens in front with the caret
  // under that line. A note of this workspace whose first line mentions the item already is opened, not made again.
  const noteOnPage = async () => {
    if (!topic || !openPage || !pageKnown) return;
    let row = pageKnown.row || null;
    if (!row) row = await savePageRow(openPage.title, true);
    else if (!railIds.has(row.id)) await linkIds([row.id]);
    if (row) await noteOnRow(row, row.name);
  };
  // The same for a file @create made (2026-12-05, Hudson: "make a new note from an HTML, not just a website or a paper"):
  // its Save first when it is not in the library yet (saveMade), into this workspace when it is somewhere else. The note
  // is named as the Stage names the file, a page by its own title, since its row is named after the file
  // ("10x-agency-second-pass" for the page "if i had 10x the agency: a second pass").
  const noteOnMade = async (made) => {
    if (!topic || !made) return;
    const row = await saveMade(made);
    if (!row) return;
    if (!railIds.has(row.id)) await linkIds([row.id]);
    await noteOnRow(row, (openPage && openPage.title) || row.name);
  };
  const noteOnRow = async (row, name) => {
    const first = (text) => (String(text || '').split('\n').find((line) => line.trim()) || '');
    let note = null;
    for (const candidate of (tree.notes || []).filter((each) => each.workspaceId === topic.id)) {
      const key = `note:${candidate.id}`;
      let text = docsRef.current[key];
      if (text === undefined) { try { text = await api.readDoc(project.id, { kind: 'note', id: candidate.id }); } catch { text = ''; } }
      if (first(text).includes(`](lib:${row.id})`)) { note = candidate; break; }
    }
    if (!note) {
      note = await api.createNote(project.id, { name: name || row.name, workspaceId: topic.id });
      await api.writeDoc(project.id, { kind: 'note', id: note.id }, `${libMention(row.name, row.id)}\n`);
      await linkIds([note.id]);
    }
    setStageFull(false); // the note is written beside what it is about: a Stage that had the whole window gives the document its side back
    openTab(note.id, note.name, false);
    wantEndFocus.current = note.id;
  };

  const renameRow = async (row, name) => {
    try {
      if (row.type === 'child') {
        await api.renameWorkspace(project.id, row.id, name);
        await reload();
        return;
      }
      const updated = await api.renameLibraryItem(row.id, name);
      setTabs((current) => current.map((tab) => (tab.id === row.id ? { ...tab, title: updated.name } : tab)));
      await reload();
    } catch (error) {
      onError(error);
    }
  };

  /* ----------------------------------------------------------------- title */

  const currentTab = tabs.find((tab) => tab.id === activeTab);
  const docTitle = activeTab === 'ws' ? (topic ? topic.name : '') : activeTab === PROJECT_TAB ? project.name : (currentTab ? currentTab.title : '');
  // The title of the document in front named anew (its pane, DocPane, holds the draft): the workspace, or the note.
  const renameDoc = async (next) => {
    if (docArchive) return;
    if (activeTab === PROJECT_TAB) { await renameProject(next); return; } // the project page's title is the project's name
    if (activeTab !== 'ws') { await renameNoteDoc(activeTab, next); return; }
    try {
      if (docWorkspaceId) await api.renameWorkspace(project.id, docWorkspaceId, next);
      await reload();
    } catch (error) {
      onError(error);
    }
  };

  /* --------------------------------------------------------------- keyboard */

  // ⌘1–9 switch the tabs of whichever side was clicked last (MATH-12, 2026-10-06): the documents in the middle, or the Stage.
  // A press anywhere else (the library, the header) leaves it as it was. Since 2026-10-16 ⌘T, ⌘W and ⌘F go the same way
  // ("cmd + w and cmd + t should work in middle canvas or stage or terminal, depending on where i clicked";
  // model/key-side.js), and the keyboard moving into one of the three counts as a click there. A page on the Stage is a
  // native view this page never sees a click in: main says when one takes the keyboard (browser:focused).
  const sides = React.useRef(null);
  if (!sides.current) sides.current = createSideTracker();
  React.useEffect(() => {
    const t = sides.current;
    const onDown = (event) => t.pressed(event.target);
    const onFocus = (event) => t.focused(event.target);
    const onLeave = (event) => { if (event.target === window) t.left(document.activeElement); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('focusin', onFocus, true);
    window.addEventListener('blur', onLeave);
    const offPage = api.onBrowserFocused ? api.onBrowserFocused(() => t.page()) : null;
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('blur', onLeave);
      if (offPage) offPage();
    };
  }, []);
  // Whether the middle canvas has ⌘T, ⌘W and ⌘F now: the Stage and the terminal ask it too (RightPane keysToDoc) and step
  // aside while it does.
  const docShown = React.useRef(null);
  docShown.current = { docShown: !!active && !stageFull, docFull };
  const keysToDoc = React.useCallback(() => docHasKeys(sides.current.side(), docShown.current), []);

  // Spellcheck is per note (2026-12-07, model/spelling.js): each pane's editor checks its note when that note has it on,
  // and Settings › Spelling switches it for the note in front, the pane last clicked (as ⌘F picks it), asked when it opens.
  React.useSyncExternalStore(subscribeSpelling, spellingVersion);
  const frontNoteRef = React.useRef(null);
  frontNoteRef.current = () => {
    if (!active) return null;
    const at = Math.max(0, Math.min(sides.current.pane(), paneDocs.length - 1)), doc = paneDocs[at];
    if (!doc || !doc.key || doc.archive) return null;
    const pane = at ? beside[at - 1] : null, ws = pane && pane.kind === 'workspace' ? index.get(pane.id) : null;
    const title = !pane ? docTitle : ws ? ws.node.name : pane.kind === 'workspace' ? pane.title : ((notesById.get(pane.id) || {}).name || pane.title);
    return { key: spellKeyOf(doc.key, project.id), title: title || 'Untitled', editor: () => (editorRefs.current[at] || {}).current || null };
  };
  React.useEffect(() => addFrontNote(() => frontNoteRef.current && frontNoteRef.current()), []);

  // The middle canvas's ⌘T opens the +'s note menu on the notes closed in this project, newest first (2026-12-11; Hudson,
  // 2026-12-01: "add cmd t support for middle canvas so i can bring up closed notes"), the +'s own list when none was; ⌘W closes the pane beside when it was clicked last, else
  // the tab in front, never Workspace or the last tab (docClose); ⌘F opens find over the pane clicked last (DocFind.jsx),
  // and ⌘G / ⇧⌘G step through it while it is open.
  const [docFind, setDocFind] = React.useState(null); // { pane, focus, back } while ⌘F's card is open
  const [docFindText, setDocFindText] = React.useState('');
  const docFindStep = React.useRef(null);
  const closeDocFind = React.useCallback(() => setDocFind(null), []);
  React.useEffect(() => { if (docFind && docFind.pane >= paneDocs.length) setDocFind(null); }, [docFind, paneDocs.length]);
  const docKeys = React.useRef(null);
  docKeys.current = {
    finding: !!docFind,
    newTab: () => {
      const plus = notePlusRef.current;
      if (!plus || notePlus) return;
      const r = plus.getBoundingClientRect();
      setNotePlus({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, closed: true });
    },
    closeTab: () => {
      const what = docClose({ tabs, active: activeTab, pane: sides.current.pane(), beside: beside.length });
      if (what && what.pane) closeBeside(what.pane);
      else if (what) closeTab(what.tab);
    },
    find: () => {
      const at = Math.max(0, Math.min(sides.current.pane(), paneDocs.length - 1));
      const editor = (editorRefs.current[at] || {}).current;
      const back = editor && editor.caretNow ? editor.caretNow() : null; // where the caret goes back to if no match can take it
      setDocFind((now) => ({ pane: at, focus: (now ? now.focus : 0) + 1, back: back || (now && now.pane === at ? now.back : null) }));
    },
    step: (by) => { if (docFindStep.current) docFindStep.current(by); },
  };
  React.useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || !keysToDoc()) return;
      const key = String(event.key).toLowerCase(), k = docKeys.current;
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      if (key === 'g') { if (k.finding) { take(); k.step(event.shiftKey ? -1 : 1); } return; }
      if (event.shiftKey) return; // ⇧⌘W is the window's
      if (key === 't') { take(); k.newTab(); }
      else if (key === 'w') { take(); k.closeTab(); }
      else if (key === 'f') { take(); k.find(); }
    };
    window.addEventListener('keydown', onKey, true);
    // The Edit menu's Find items, when no key in this page took them (main's views.cjs shortcut; a tab named: a page's).
    const offMenu = api.onBrowserShortcut ? api.onBrowserShortcut(({ name, tab }) => {
      if (tab || !keysToDoc()) return;
      const k = docKeys.current;
      if (name === 'find') k.find();
      else if ((name === 'find-next' || name === 'find-previous') && k.finding) k.step(name === 'find-next' ? 1 : -1);
    }) : null;
    return () => { window.removeEventListener('keydown', onKey, true); if (offMenu) offMenu(); };
  }, [active, keysToDoc]);

  React.useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      const target = event.target;
      const inTerminal = target && target.closest && target.closest('[data-terminal]');
      const mod = event.metaKey && !event.ctrlKey; // Ctrl+1–9 goes to the level-2 projects (2026-10-13)
      if (mod && !inTerminal && /^[1-9]$/.test(event.key)) {
        const side = sides.current.side();
        if (side === 'terminal' && rightMode === 'terminal') return; // the Terminal's own tabs (TerminalPane)
        if (side === 'stage' && rightMode === 'stage' && stageRef.current) {
          event.preventDefault();
          stageRef.current.tabAt(Number(event.key) - 1);
          return;
        }
        const tab = tabs[Number(event.key) - 1];
        if (tab) {
          event.preventDefault();
          setActiveTab(tab.id);
        }
        return;
      }
      if (event.key !== 'Escape') return;
      // The document's full screen (MATH-23): Escape leaves it only when nothing else used it. What had the key goes first:
      // the caret leaves its line, the @ menu or a card's field shuts (DocEditor marks those as used), a dialog closes
      // (they stop the key). Then a menu open with the key elsewhere shuts, then a focused field is left; the next Escape
      // leaves the full screen. From there it never closes the workspace.
      if (docFull) {
        if (event.defaultPrevented) return;
        if (notePlus) { setNotePlus(null); return; }
        if (editorRefs.current.some((ref) => ref && ref.current && ref.current.shutMenus && ref.current.shutMenus())) return;
        if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) { if (target.blur) target.blur(); return; }
        setDocFull(false);
        return;
      }
      if (event.defaultPrevented) return;
      // The editor of the pane the key was pressed in (the document's, when it was pressed outside them all).
      const pane = target && target.closest ? target.closest('[data-doc-pane]') : null;
      const editor = (editorRefs.current[pane ? Number(pane.dataset.docPane) : 0] || {}).current;
      if (editor && editor.isActive && editor.isActive()) return;
      if (inTerminal) return;
      if (target && target.closest && target.closest('input, textarea, [contenteditable="true"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, tabs, rightMode, docFull, notePlus, onClose]);

  /* --------------------------------------------------------------- resizing */

  // (Add - Mention.dc.html, 2026-09-22) The sidebar is 220–520px; dragging its edge resizes the document only, the right
  // pane keeping its width. The right pane's own edge moves between the document and it (the right pane at least 320px,
  // the document at least 280px). The header's columns follow both. Double-click an edge for its default.
  const RAIL_MIN = 220, RAIL_MAX = 520, DOC_MIN = 280, RIGHT_MIN = 320;
  const railRoom = Math.max(RAIL_MIN, viewWidth - 2 - DOC_MIN - RIGHT_MIN);
  const rail = clamp(railWidth, RAIL_MIN, Math.min(RAIL_MAX, railRoom));
  // Folded away, the sidebar and its edge take no room: the document and the right pane share the window. The document's
  // full screen keeps it (2026-10-15, David): only the right pane gives way.
  const railShown = !railHidden;
  const railSpace = railShown ? rail + 1 : 0;
  const rightRoom = Math.max(RIGHT_MIN, viewWidth - railSpace - 1 - DOC_MIN);
  const right = clamp(rightWidth == null ? Math.round((viewWidth - railSpace - 1) / 2) : rightWidth, RIGHT_MIN, rightRoom);
  const pointerUp = (event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); };
  const railDown = (event) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    railBox.current = event.currentTarget.parentElement.getBoundingClientRect();
    if (rightWidth == null) setRightWidth(right); // from here the right pane keeps the width it has
  };
  const railMove = (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = railBox.current || event.currentTarget.parentElement.getBoundingClientRect();
    setRailWidth(clamp(event.clientX - box.left, RAIL_MIN, Math.min(RAIL_MAX, Math.max(RAIL_MIN, viewWidth - 2 - DOC_MIN - right))));
  };
  const rightDown = (event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); rightBox.current = event.currentTarget.parentElement.getBoundingClientRect(); };
  const rightMove = (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = rightBox.current || event.currentTarget.parentElement.getBoundingClientRect();
    setRightWidth(clamp(Math.round(box.right - event.clientX - 1), RIGHT_MIN, rightRoom));
  };
  // The right pane's full screen: the Stage or the terminal, whichever is in front, takes the document's place (its header
  // column too); the sidebar stays. Switching between them keeps it.
  const full = stageFull;
  const paneWidth = full ? Math.max(RIGHT_MIN, viewWidth - railSpace) : right;
  // The sidebar's toggle and ⌘\ (2026-10-07), the same under the document's full screen.
  const toggleRail = () => { setRailHidden((now) => !now); };
  const toggleRailRef = React.useRef(toggleRail);

  /* ------------------------------------------------------- the sidebar tour */

  // After an import's "Open library" (2026-10-14, workspace/SidebarTour.jsx): its Welcome workspace's page (or the note App
  // chose), then three cards over the sidebar, once. The sidebar comes back from hiding for it. window.__engelbartTour
  // starts it by hand (start() ignores whether it was seen), for testing.
  const [tourStep, setTourStep] = React.useState(null);
  const startTour = React.useCallback(() => { setDocFull(false); setRailHidden(false); setTourStep(0); }, []);
  const endTour = React.useCallback(() => { markTourSeen(); setTourStep(null); }, []);
  const nextTour = React.useCallback(() => {
    if (tourStep == null) return;
    if (tourStep >= TOUR_STEPS.length - 1) endTour(); else setTourStep(tourStep + 1);
  }, [tourStep, endTour]);
  React.useEffect(() => {
    if (!tourRequest || tourTaken === tourRequest.n) return;
    tourTaken = tourRequest.n;
    const id = tourRequest.workspaceId;
    if (id && index.has(id) && id !== topicId) selectTopic(id);
    if (tourRequest.tab) openTab(tourRequest.tab.id, tourRequest.tab.title); else showWs();
    if (!tourSeen()) startTour();
  }, [tourRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    window.__engelbartTour = { start: startTour, stop: () => setTourStep(null), next: nextTour, step: () => tourStep, seen: tourSeen };
    return () => { if (window.__engelbartTour && window.__engelbartTour.start === startTour) delete window.__engelbartTour; };
  }, [startTour, nextTour, tourStep]);
  toggleRailRef.current = toggleRail;
  React.useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key !== '\\') return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleRailRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);
  // While the sidebar shows its own gear, the one in the top-right controls is out of sight (styles.css).
  React.useEffect(() => {
    const root = document.documentElement;
    if (active && railShown) root.dataset.sidebarGear = '1'; else delete root.dataset.sidebarGear;
    return () => { delete root.dataset.sidebarGear; };
  }, [active, railShown]);

  // Where the trash is, for the post-its (main/post-its/views.cjs throws away a card let go over it): the sidebar's foot
  // (2026-10-07; the trash can until then), sent whenever it may have moved, and none while this screen is not showing or
  // the sidebar is folded away.
  const trashEl = React.useRef(null);
  const trashRef = React.useCallback((element) => { trashEl.current = element; }, []);
  React.useEffect(() => {
    const send = () => {
      const r = active && trashEl.current ? trashEl.current.getBoundingClientRect() : null;
      api.postItsTrashRect(r && r.width && r.height ? { x: r.left, y: r.top, width: r.width, height: r.height } : null).catch(() => {});
    };
    send();
    if (!active) return undefined;
    const observer = new ResizeObserver(send);
    if (trashEl.current) observer.observe(trashEl.current);
    window.addEventListener('resize', send);
    return () => { observer.disconnect(); window.removeEventListener('resize', send); };
  }, [active, rail, viewWidth, railShown]);

  // In the document's full screen its tab strip reaches the window's top-right corner, where the controls on every screen
  // sit (ui/WindowControls.jsx): the strip stops short of them, so its full-screen button is not under them.
  const [controlsRoom, setControlsRoom] = React.useState(0);
  React.useLayoutEffect(() => {
    const controls = docFull ? document.querySelector('[data-window-controls]') : null;
    if (!controls) return undefined;
    const measure = () => { const r = controls.getBoundingClientRect(); setControlsRoom(r.width ? Math.max(0, Math.ceil((window.innerWidth || 0) - r.left)) : 0); };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (observer) observer.observe(controls);
    window.addEventListener('resize', measure);
    return () => { if (observer) observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [docFull]);

  // The middle column's panes (MATH-23): with a document beside the one in front, the two share the column side by side,
  // half each, neither covering the other, so the mention marked in the left one stays in sight. A column too narrow for
  // two PANE_MIN panes scrolls sideways instead. With the document alone it fills the column.
  const paneCount = paneDocs.length;
  const paneStyle = (i) => (paneCount > 1 ? { flex: '1 1 0', minWidth: PANE_MIN, borderLeft: i ? '1px solid #eaeaea' : 0 } : { flex: '1 1 0' });

  // A Bart conversation in a window of its own (2026-11-22, model/bart-window.js, workspace/BartWindow.jsx): the icon left
  // of Delete on an answer's foot opens the whole conversation over the app, to be dragged anywhere and sized, and read
  // while the document is written in. Each window names its document and how to find the conversation in it; its lines
  // are read from the document as it is now, so an answer still being written goes on being written there. It closes
  // with its ×, or when its conversation or its document is gone. Where it was put and how large is kept for the next.
  // Kept in the sidebar (2026-11-30): `kept` { at, out } while it is a row of the sidebar's Windows section, not drawn; `out`
  // there is where on the screen it was when it was dragged in from its own window. Every window, kept or open, is
  // remembered per project and opens again at the next start (2026-11-30, Hudson: "ensures windows reopen when i run
  // eng-dev"), each where it was: in the app (brought within reach of the window as it is now), or on the desktop.
  const [bartWindows, setBartWindows] = React.useState(() => {
    const view = { width: window.innerWidth || 1440, height: window.innerHeight || 900 };
    return readWindows(readStored(WINDOWS_KEY), project.id).map((win) => ({ ...win, box: win.kept || win.out ? win.box : placeWindow(win.box, view) }));
  }); // [{ id, docKey, found: { anchor, nth }, at, box, out, kept, title, carry }], the one in front last
  const openBartWindow = (docKey, q) => {
    const text = docsRef.current[docKey];
    if (typeof text !== 'string') return;
    const found = threadAt(text, q);
    if (!found) return;
    setBartWindows((now) => {
      const open = now.find((win) => win.docKey === docKey && win.found.anchor === found.anchor && win.found.nth === found.nth);
      // open already: it comes to the front (out of the app: its own window does); kept in the sidebar: it is back where it was
      if (open && open.kept) return [...now.filter((win) => win !== open), { ...open, kept: null, carry: null, out: open.kept.out || null, box: placeWindow(open.box, { width: window.innerWidth, height: window.innerHeight }) }];
      if (open) return [...now.filter((win) => win !== open), open.out ? { ...open, raise: (open.raise || 0) + 1 } : open];
      const kept = readStored(BART_WINDOW_KEY), view = { width: window.innerWidth, height: window.innerHeight };
      const w = Number.isFinite(kept.w) ? kept.w : 460, h = Number.isFinite(kept.h) ? kept.h : 520, step = 28 * now.length;
      const box = placeWindow({ x: (Number.isFinite(kept.x) ? kept.x : view.width - w - 32) + step, y: (Number.isFinite(kept.y) ? kept.y : 96) + step, w, h }, view);
      return [...now, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, docKey, found: { anchor: found.anchor, nth: found.nth }, at: -1, box }];
    });
  };
  const moveBartWindow = (id, box) => { writeStored(BART_WINDOW_KEY, box); setBartWindows((now) => now.map((win) => (win.id === id ? { ...win, box } : win))); };
  const frontBartWindow = (id) => setBartWindows((now) => (now.length && now[now.length - 1].id === id ? now : [...now.filter((win) => win.id !== id), ...now.filter((win) => win.id === id)]));
  const closeBartWindow = (id) => setBartWindows((now) => now.filter((win) => win.id !== id));
  // Kept in the sidebar: let go over it (`where` is where it was when the drag began: `box` in the app, `out` on the screen),
  // it is a row of the Windows section; pressed, it is back there; dragged off the sidebar, a window under the pointer.
  const sideRef = React.useRef(null);
  const [keepOver, setKeepOver] = React.useState(false); // a window held over the sidebar
  const keepAt = React.useCallback((point) => !!sideRef.current && within(point, sideRef.current.getBoundingClientRect()), []);
  const keepBartWindow = (id, where = {}) => setBartWindows((now) => now.map((win) => (win.id !== id ? win : {
    ...win, box: where.box || win.box, out: null, raise: 0, carry: null, kept: { at: Date.now(), out: where.out || null },
  })));
  const restoreBartWindow = (id) => setBartWindows((now) => {
    const win = now.find((one) => one.id === id);
    if (!win || !win.kept) return now;
    const view = { width: window.innerWidth, height: window.innerHeight };
    return [...now.filter((one) => one !== win), { ...win, kept: null, carry: null, out: win.kept.out || null, box: placeWindow(win.box, view) }];
  });
  const pullBartWindow = (id, point) => setBartWindows((now) => {
    const win = now.find((one) => one.id === id);
    if (!win || !win.kept) return now;
    const view = { width: window.innerWidth, height: window.innerHeight };
    const size = win.kept.out || win.box; // (the size it had where it was, its own window's when it came from the desktop)
    return [...now.filter((one) => one !== win), { ...win, kept: null, out: null, box: pulledBox({ ...win.box, w: size.w, h: size.h }, point, view), carry: { n: ((win.carry && win.carry.n) || 0) + 1, x: point.x, y: point.y } }];
  });
  // where a window of its own went since it went out (moved by its bar, sized from its edges): remembered there
  const placeOutBartWindow = (id, at) => setBartWindows((now) => now.map((win) => (win.id === id && win.out && !win.kept ? { ...win, out: at } : win)));
  // Remembered: every window as it is, a moment after it changes (a drag writes once it rests), and at once when the page
  // goes (a reload, a quit). A window of its own closed by the app going is not closed by the person, so it stays
  // (main tells the page only of the closes that are the person's: BartWindow.jsx).
  const windowsNow = JSON.stringify(bartWindows.map((win) => windowEntryKey(win)));
  const windowsRef = React.useRef(bartWindows);
  windowsRef.current = bartWindows;
  const saveWindows = React.useCallback(() => { writeStored(WINDOWS_KEY, writeWindows(readStored(WINDOWS_KEY), project.id, windowsRef.current)); }, [project.id]);
  React.useEffect(() => { const t = setTimeout(saveWindows, 250); return () => clearTimeout(t); }, [windowsNow, saveWindows]);
  React.useEffect(() => {
    window.addEventListener('beforeunload', saveWindows);
    window.addEventListener('pagehide', saveWindows);
    return () => { window.removeEventListener('beforeunload', saveWindows); window.removeEventListener('pagehide', saveWindows); };
  }, [saveWindows]);
  // A window's document is read when it is not already (at the next start its note may not be open): as a pane's is. One
  // that can no longer be read (its note deleted) goes.
  const windowDocs = JSON.stringify(bartWindows.map((win) => win.docKey));
  React.useEffect(() => {
    for (const win of bartWindows) {
      const key = win.docKey, ref = refOfKey(key);
      if (!ref || docs[key] !== undefined || reading.current.has(key)) continue;
      reading.current.add(key);
      const read = ref.kind === 'archive' ? api.readArchive(project.id, ref.workspaceId, ref.file).then((got) => got.text) : api.readDoc(project.id, ref);
      read.then((text) => {
        if (typeof text !== 'string') throw new Error('no text');
        const moved = ref.kind === 'archive' ? { text, count: 0 } : migrateChatLines(text);
        setDocs((current) => (current[key] === undefined ? { ...current, [key]: moved.text } : current));
        if (moved.count) changeDocRef.current(key, ref, moved.text);
      }).catch(() => { setBartWindows((now) => now.filter((one) => one.docKey !== key)); }).finally(() => { reading.current.delete(key); });
    }
  }, [windowDocs, docs, project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // dragged out of the app's window (2026-11-30): a window of its own on the desktop, `out` where it went; back in only
  // when that window could not be opened
  const outBartWindow = (id, at) => setBartWindows((now) => now.map((win) => (win.id === id ? { ...win, out: at } : win)));
  const inBartWindow = (id) => setBartWindows((now) => now.map((win) => (win.id === id ? { ...win, out: null } : win)));
  // each window's conversation as its document has it now; one whose conversation is gone closes, and one whose first
  // line was rewritten (its title, its question) is found by that line from then on
  // (one whose document is still being read, at a start, waits for it; its name is the one it was remembered with till then)
  const bartShown = bartWindows.map((win) => ({ win, got: typeof docs[win.docKey] === 'string' ? threadLines(docs[win.docKey], win.found, win.at) : null }));
  const waiting = (win) => docs[win.docKey] === undefined;
  React.useEffect(() => {
    if (!bartShown.some(({ win, got }) => (got ? got.anchor !== win.found.anchor || got.at !== win.at || got.title !== win.title : !waiting(win)))) return;
    setBartWindows((now) => now.flatMap((win) => {
      const text = docsRef.current[win.docKey], got = typeof text === 'string' ? threadLines(text, win.found, win.at) : null;
      if (!got) return text === undefined ? [win] : [];
      return got.anchor !== win.found.anchor || got.at !== win.at || got.title !== win.title ? [{ ...win, found: got.anchor !== win.found.anchor ? { anchor: got.anchor, nth: 0 } : win.found, at: got.at, title: got.title }] : [win];
    }));
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const drawnWindows = bartShown.filter(({ win, got }) => got && !win.kept);
  const keptWindows = bartShown.filter(({ win }) => win.kept).sort((a, b) => a.win.kept.at - b.win.kept.at)
    .map(({ win, got }) => ({ id: win.id, title: (got && got.title) || win.title || 'Chat', ready: !!got }));

  // What every pane's editor is given; each pane adds its own document, its @bart and its notes beside.
  const editorProps = {
    mentionable,
    mentionItems,
    onMentionOpen: setMentionOpen,
    onMentionPicked: mentionPicked,
    listFolder,
    fileState: folderFiles.fileState,
    onOpenFile: openFolderFile,
    onOpenZotero: openZotero,
    onDropOnZotero: dropOnZotero,
    zoteroFinding,
    zoteroWaiting,
    workspacePeek,
    onOpenWorkspace: openMentionedWorkspace,
    onNoteVerb: (name) => makeNote(name, false),
    onOpenItem: openItem,
    onOpenLink: openLink,
    images,
    onPasteImage: pasteImage,
    pathForFile: api.pathForFile,
    onDropItems: addDroppedHere,
    asks,
    models: bartModels,
    builds,
    buildProgress,
    buildDiffs,
    onBuildDiffWanted: wantBuildDiff,
    onBuildAction,
    onCopyText: (value) => api.copyText(value),
    onStopAsk: (askId) => api.stopBart(askId).catch((error) => onError(error)),
    // Any open document's text, for a run the editor hands on after it has gone to another (DocEditor linesOf).
    docTextOf: (key) => docsRef.current[key],
    paperState: guidePaperState,
    onSavePaper: saveGuidePaper,
    onUnsavePaper: unsaveGuidePaper,
    madeFiles,
    madeOpen,
    onMadeNeeded: needMade,
    onOpenMade: openMade,
    onSaveMade: saveMade,
    onError,
  };
  // The walkthrough's card, above the document of a workspace that shows steps (model/getting-started.js stepsHere), and
  // "Write your thoughts…" on an empty last line there.
  const [libraryRequest, setLibraryRequest] = React.useState(null); // { n, chip }: the walkthrough's step 1 opens Library on a tab
  const walkSteps = topic && activeTab === 'ws' ? stepsHere(walk, topic.id) : [];
  const writeWalk = () => {
    const editor = editorRefAt(0).current;
    if (editor && editor.focusEnd) editor.focusEnd();
  };
  // Step 2 (2026-10-10): @brainstorm typed at the end of the document and run, so nobody has to learn the @ syntax first.
  // One already running there is not started again.
  const brainstormWalk = () => {
    const editor = editorRefAt(0).current;
    const running = Object.values(asks).some((ask) => ask.agent === 'brainstorm' && ask.docKey === paneDocs[0].key);
    if (!editor || running || !editor.startAgent || !editor.startAgent('brainstorm')) writeWalk();
  };
  // Step 3 (MATH-141): @discover on the brainstorm's result when it has not been asked yet, else @discover from the
  // workspace at the end of the document; one already running there is not started again.
  const discoverWalk = () => {
    const editor = editorRefAt(0).current;
    const running = Object.values(asks).some((ask) => ask.agent === 'discover' && ask.docKey === paneDocs[0].key);
    if (!editor || running || !editor.discoverLastResult) { writeWalk(); return; }
    if (!editor.discoverLastResult() && !editor.startAgent('discover')) writeWalk();
  };
  const walkCard = walkSteps.length ? (
    <GettingStarted
      state={walk}
      steps={walkSteps}
      library={findable}
      papers={paneDocs[0].key ? discoverPapers(docs[paneDocs[0].key]) : []}
      onTick={(n, on) => changeWalk(on ? { tick: [n] } : { untick: [n] })}
      onHide={() => changeWalk({ hidden: true })}
      onOpenLibrary={(chip) => { setLibraryRequest((now) => ({ n: (now ? now.n : 0) + 1, chip })); tickWalk(1); }}
      onWrite={writeWalk}
      onBrainstorm={brainstormWalk}
      onDiscover={discoverWalk}
      onOpenPaper={(paper) => openLink(paper.address)}
    />
  ) : null;

  const footer = (
    // Copy, then (on the Workspace tab: a workspace is one Build) Build and Clear (2026-09-25). Build sits beside
    // Copy until it replaces it.
    // An archived version has Restore alone.
    docArchive ? (
      <button type="button" className="hov-ink" data-restore-doc="1" onClick={() => restoreVersion(docArchive)} title="Make this version the workspace's document again" style={{ ...FOOT_BUTTON, marginLeft: -6 }}>Restore</button>
    ) : (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <button
        type="button"
        className="hov-ink"
        data-copy-doc="1"
        onClick={copyDoc}
        title={docWorkspaceId ? 'Copy current project' : activeTab === PROJECT_TAB ? 'Copy the project page' : 'Copy current note'}
        style={{ ...FOOT_BUTTON, marginLeft: -6, color: copied ? '#171717' : '#8f8f8f' }}
      >
        {copied ? copiedLabel(copied) : 'Copy'}
      </button>
      {docWorkspaceId && !copied && <button type="button" className="hov-ink" data-build-doc="1" onClick={(event) => { const r = event.currentTarget.getBoundingClientRect(); setBuildDialog((now) => (now ? null : { anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width } })); }} aria-expanded={!!buildDialog} title="Hand this project to a coding agent" style={FOOT_BUTTON}>Build</button>}
      {docWorkspaceId && !copied && <button type="button" className="hov-ink" data-clear-doc="1" onClick={clearDoc} title="Archive this document and start it blank" style={FOOT_BUTTON}>Clear</button>}
    </span>
    )
  );
  const noWorkspace = topics.length === 0 ? (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
      <span style={{ font: '13px/1.6 var(--font-sans)', color: '#8f8f8f', textAlign: 'center' }}>Nothing in {project.name} yet. A project holds a document, its sources, and any projects nested inside it.</span>
      <button type="button" className="hov-bd2" onClick={addTopic} style={{ padding: '8px 12px', border: '1px solid #eaeaea', borderRadius: 8, background: '#fff', cursor: 'pointer', font: '500 12.5px/1 var(--font-sans)', color: '#171717' }}>+ Project</button>
    </div>
  ) : null;

  return (
    <div data-screen-label="Workspace" data-workspace-here={topic ? topic.id : undefined} style={style}>
      {/* One line through the window's lights (main's trafficLightPosition puts their middle 27px down), the sidebar's toggle
          and clock, the tab's title, and Stage · Terminal (2026-10-13: "align all the text at the top and reduce some of the
          vertical spacing"); the bar is no taller than a tab under that line. */}
      <header className="title-bar" style={{ display: 'flex', alignItems: 'stretch', height: TITLE_BAR, background: '#fafafa', flex: 'none' }}>
        {/* Over the sidebar: the window's lights, then the sidebar's toggle (Iconography "Toggle sidebar") and the clock at its
            right edge, over Settings and New note (2026-10-16: "move these to the right"); folded, they follow the lights. */}
        <div className="title-lead" data-title-lead="1" style={{ flex: 'none', width: railShown ? rail : 'auto', boxSizing: 'border-box', display: 'flex', alignItems: 'flex-start', justifyContent: railShown ? 'flex-end' : 'flex-start', gap: 2, padding: `${TITLE_LINE - 14}px ${railShown ? 8 : 12}px 0 14px`, minWidth: 0, overflow: 'hidden' }}>
          <button type="button" className="sb-icon" data-sidebar-toggle={railShown ? 'shown' : 'hidden'} aria-label={railShown ? 'Hide the sidebar' : 'Show the sidebar'} title={`${railShown ? 'Hide' : 'Show'} the sidebar (⌘\\)`} onClick={toggleRail}>
            {railShown ? <PanelCloseIcon /> : <PanelOpenIcon />}
          </button>
          <RecentPages visits={visits} tree={treeIndex} notes={notesById} counts={nodeCounts} project={project} onOpen={openRecent} />
        </div>
        <div style={{ flex: 'none', width: 1 }} />
        {/* The document's tabs, drawn as the Stage's (2026-09-25): no rule under them; the tab in front runs into the page. */}
        {/* The first tab starts past the page's rounded corner, so its foot flares onto the page's straight edge (2026-10-13: "Fix
            this little UI glitch"). */}
        <div data-doc-strip="1" style={{ flex: '1 1 0', minWidth: 0, boxSizing: 'border-box', display: full ? 'none' : 'flex', alignItems: 'flex-end', padding: `0 ${docFull ? controlsRoom + 8 : 8}px 0 ${railShown ? 22 : 10}px`, overflow: 'hidden' }}>
          <div style={{ flex: '0 1 auto', minWidth: 0, display: 'flex', alignItems: 'flex-end', height: '100%' }}>
            <DocTabs tabs={tabs.map((tab) => (tab.id === PROJECT_TAB ? { ...tab, title: project.name } : tab))} activeTab={activeTab} onSelect={setActiveTab} onClose={closeTab} onMove={moveTab} wsName={topic ? topic.name : ''} />
          </div>
          {notePlus && topic && (
            <NotePicker
              anchor={notePlus}
              library={library}
              openIds={tabs.map((tab) => tab.id)}
              inRail={inRail}
              onPick={(row) => openTab(row.id, row.name)}
              onNew={(name) => makeNote(name, true)}
              onClose={closeNotePlus}
              onError={onError}
              closed={notePlus.closed ? closedNotes(project.id) : null}
            />
          )}
          {topic && <button ref={notePlusRef} type="button" className="hov-tab-plus" data-note-plus="1" onClick={(event) => { const r = event.currentTarget.getBoundingClientRect(); setNotePlus(notePlus ? null : { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }); }} aria-label="Open or make a note" aria-expanded={!!notePlus} title="Open a note or make one" style={{ flex: 'none', alignSelf: 'flex-end', width: 28, height: 28, margin: '0 0 3px 6px', padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer', font: '18px/1 var(--font-sans)', color: '#4d4d4d', transition: 'background 120ms' }}>+</button>}
          {/* The document's full screen (MATH-23), at the strip's end as the Stage's is at its own. */}
          {topic && <button type="button" className="hov-wash2" onClick={toggleDocFull} aria-label={docFull ? 'Exit full screen' : 'Full screen'} title={docFull ? 'Exit full screen (Esc)' : 'Full screen'} data-doc-full={docFull ? '1' : '0'} style={{ flex: 'none', alignSelf: 'flex-end', width: 28, height: 28, margin: '0 0 3px auto', padding: 0, border: 0, borderRadius: 6, background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 120ms' }}>{docFull ? <Collapse /> : <Expand />}</button>}
        </div>
        <div style={{ flex: 'none', width: 1, display: full || docFull ? 'none' : undefined }} />
        <div style={{ flex: 'none', width: paneWidth, minWidth: 0, boxSizing: 'border-box', display: docFull ? 'none' : 'flex', alignItems: 'flex-start', gap: 16, padding: `${TITLE_LINE - 10.5}px 20px 0`, overflow: 'hidden' }}>
          {RIGHT_MODES.map((mode) => {
            const on = rightMode === mode.id;
            return (
              <button key={mode.id} type="button" className="hov-ink" onClick={() => setRightMode(mode.id)} data-right-mode={mode.id} style={{ flex: 'none', padding: '0 0 2px', border: 0, borderBottom: `2px solid ${on ? '#171717' : 'transparent'}`, background: 'transparent', font: `${on ? 600 : 400} 13px/1.3 var(--font-sans)`, color: on ? '#171717' : '#4d4d4d', cursor: 'pointer', whiteSpace: 'nowrap', transition: 'color 120ms' }}>{mode.label}</button>
            );
          })}
        </div>
      </header>

      {/* Under the header, the sidebar and the header share one ground and the page is a card on it, its corners rounded
          where they meet, so no line is needed between them (the rail's handle and the header's dividers are unseen). */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', background: '#fafafa' }}>
        <Rail
          width={rail}
          hidden={!railShown}
          project={project}
          onOpenProject={(id) => { const last = nav.recent.filter((entry) => entry.projectId === id).sort((x, y) => String(y.at).localeCompare(String(x.at)))[0]; onOpenProject(id, last ? last.workspaceId : null); }}
          onNewProject={onNewProject}
          onAllProjects={onHome}
          onRenameProject={renameProject}
          onOpenProjectPage={openProjectPage}
          projectCounts={projectCounts}
          roots={tree.workspaces}
          hereId={topic ? topic.id : null}
          notes={tree.notes}
          recent={navHere.recent.filter((entry) => entry.projectId === project.id)}
          visits={visits}
          entries={entries}
          onSelectWorkspace={selectTopic}
          onCreateWorkspace={createWorkspace}
          onRenameWorkspace={renameWorkspace}
          onMoveWorkspace={moveWorkspace}
          onDeleteWorkspace={deleteTopic}
          onJournal={typeof api.setJournal === 'function' ? setJournal : null}
          onOpenVersion={(version) => { goToVersion(version.workspaceId, { file: version.file, title: version.title }).catch(onError); }}
          onGoAgent={goAgent}
          onDismissAgent={dismissAgent}
          onNextAgent={() => goNextAgentRef.current()}
          onSeenAll={seenAll}
          onToggleRail={toggleRail}
          railHidden={railHidden}
          rows={railRows}
          activeRowId={activeRowId}
          flashId={flashId}
          library={findable}
          inRail={inRail}
          onOpenRow={onRowClick}
          onRenameRow={renameRow}
          onRemoveRow={trashRow}
          onLinkRow={(row) => linkIds([row.id])}
          onOpenHeld={(projectId, workspaceId) => { if (projectId === project.id && workspaceId && index.has(workspaceId)) selectTopic(workspaceId); }}
          onDropItems={addDroppedHere}
          onAddInput={(input, folderId) => addInputTo(input, folderId)}
          onPickDisk={pickFromDiskTo}
          onOpenRecording={openRecording}
          onNewNote={topic ? newNoteIn : null}
          onPickRepo={pickRepoTo}
          folders={folders}
          onCreateFolder={createFolder}
          onRenameFolder={renameFolder}
          onDeleteFolder={deleteFolder}
          onAddToFolder={addToFolder}
          onRemoveFromFolder={removeFromFolder}
          postItsHidden={postItsHidden}
          onTogglePostIts={active ? () => setPostItsHidden((now) => !now) : null}
          onNewSticky={active ? () => api.postItsCreate(project.id).catch(onError) : null}
          trashFull={postItTrash > 0 || !!(tree.trash && tree.trash.length)}
          workspaceTrash={{ rows: tree.trash || [], restore: restoreTopic }}
          postItTrash={active ? { count: postItTrash, load: () => api.postItsTrashed(project.id), restore: (id) => api.postItsRestore(project.id, id) } : null}
          postItDrag={postItDrag}
          trashRef={trashRef}
          libraryRequest={libraryRequest}
          tourStep={tourStep != null && !tourPaused ? tourStep : null}
          onPanel={(kind) => { if (kind === 'library') tickWalk(1); }}
          windows={keptWindows}
          windowOver={keepOver}
          onWindowOpen={restoreBartWindow}
          onWindowPull={pullBartWindow}
          onWindowClose={closeBartWindow}
          sideRef={sideRef}
        />

        {railShown && <Separator bare onDown={railDown} onMove={railMove} onUp={pointerUp} onReset={() => setRailWidth(300)} />}

        <div data-page-card="1" style={{ flex: '1 1 0', minWidth: 0, minHeight: 0, display: 'flex', overflow: 'hidden', background: '#fff', borderRadius: railShown ? '12px 0 0 12px' : 0, boxShadow: railShown ? '0 0 0 1px rgba(0,0,0,.045)' : 'none' }}>

        {/* Bart conversations opened in windows of their own (2026-11-22): over everything, the one pressed last in front;
            one dragged out of the app's window (2026-11-30) drawn in its own window on the desktop. */}
        {active && drawnWindows.map(({ win, got }, i) => (
          <BartWindow key={win.id} id={win.id} title={got.title} box={win.box} front={i === drawnWindows.length - 1} onBox={(box) => moveBartWindow(win.id, box)} onFront={() => frontBartWindow(win.id)} onClose={() => closeBartWindow(win.id)}
            out={win.out || null} raise={win.raise || 0} onOut={(at) => outBartWindow(win.id, at)} onIn={() => inBartWindow(win.id)}
            keepAt={railShown ? keepAt : null} onKeepHover={setKeepOver} onKeep={(where) => keepBartWindow(win.id, where)} carry={win.carry || null}
            onPlace={(at) => placeOutBartWindow(win.id, at)}>
            {/* (a line of the document's own before and after: the editor draws no document that starts or ends on a card) */}
            <DocEditor {...editorProps} docKey={`bartwin:${win.id}`} text={`\n${got.text}\n`} readOnly onChange={noChange} viewOf={noView} />
          </BartWindow>
        ))}
        {/* The document, and the one opened beside it (MATH-23): side by side, each pane scrolling down on its own. */}
        <main ref={mainRef} data-doc-column="1" style={{ flex: '1 1 0', minWidth: DOC_MIN, minHeight: 0, display: full ? 'none' : 'flex', overflowX: 'auto', overflowY: 'hidden', position: 'relative', isolation: 'isolate' }}>
          {paneDocs.map((doc, i) => {
            const pane = i ? beside[i - 1] : null, next = beside[i] || null;
            const ws = pane && pane.kind === 'workspace' ? index.get(pane.id) : null;
            const title = !pane ? docTitle : ws ? ws.node.name : pane.kind === 'workspace' ? pane.title : ((notesById.get(pane.id) || {}).name || pane.title);
            return (
              <DocPane
                key={i}
                index={i}
                kind={pane ? pane.kind : null}
                editorRef={editorRefAt(i)}
                docKey={doc.key}
                text={doc.key ? docs[doc.key] : undefined}
                readOnly={!!doc.archive}
                title={title}
                onRename={!pane ? renameDoc : pane.kind === 'workspace' ? (name) => renameWorkspaceBeside(pane.id, name) : (name) => renameNoteDoc(pane.id, name)}
                titleFocus={pane ? null : wantTitleFocus}
                conflict={!!(doc.key && conflicts[doc.key])}
                onKeepMine={() => keepMine(doc.key)}
                onTakeTheirs={() => takeTheirs(doc.key)}
                onClose={pane ? () => closeBeside(i) : null}
                find={docFind && docFind.pane === i ? <DocFind editorRef={editorRefAt(i)} text={docFindText} onText={setDocFindText} onClose={closeDocFind} focusKey={docFind.focus} back={docFind.back} stepRef={docFindStep} place={pane ? BESIDE_FIND : null} /> : null}
                empty={pane ? null : noWorkspace}
                style={paneStyle(i)}
                editor={{
                  ...editorProps,
                  spellcheck: spellOn(spellKeyOf(doc.key, project.id)), // (model/spelling.js: per note)
                  onChange: (value) => onDocChange(doc.key, doc.ref, value),
                  // Conversations left open collapse when the document is shown again (DocEditor autoCollapse, 2026-10-13).
                  autoCollapse: true,
                  onAsk: (ask) => askBart(doc.key, doc.ref, ask),
                  onRoute: (input) => routeLine(doc.key, input, doc.ref),
                  onRouteGone: routeGone,
                  onBuild: doc.ref && (doc.ref.kind === 'workspace' || topic) && doc.ref.kind !== 'archive' ? (input) => buildFromEditor(doc.key, doc.ref, input) : undefined,
                  onOpenBeside: openDocBeside,
                  onFloatThread: doc.key ? (q) => openBartWindow(doc.key, q) : undefined, // (an answer's foot: the conversation in a window)
                  besideLink: next && next.kind !== 'workspace' ? next.link : null,
                  besideWorkspace: next && next.kind === 'workspace' ? next.id : null,
                  // Where the document was scrolled to is kept for the document in front; one beside opens at its top.
                  viewScope: pane ? null : (topic ? topic.id : null),
                  viewOf: pane ? noView : viewOf,
                  onView: pane ? null : recordPosition,
                  footer: pane ? null : footer,
                  above: pane ? null : walkCard,
                  emptyHint: !pane && walkCard && !doc.archive ? EMPTY_HINT : null,
                }}
              />
            );
          })}
        </main>

        {!full && !docFull && <Separator onDown={rightDown} onMove={rightMove} onUp={pointerUp} onReset={() => setRightWidth(null)} />}

        <RightPane
          ref={stageRef}
          mode={rightMode}
          onError={onError}
          projectDir={project.directory || null}
          projectId={project.id}
          full={full}
          onFull={toggleStageFull}
          onShowStage={showStage}
          onPage={setOpenPage}
          onFront={setStageFront}
          library={library}
          inRail={inRail}
          onOpenItem={openItem}
          mentionItems={mentionItems}
          onMentionOpen={setMentionOpen}
          listFolder={api.listFolder}
          fileState={folderFiles.fileState}
          onOpenFile={openFolderFile}
          pendingAsks={pendingPaperAsks}
          onAsk={topic ? askHighlight : undefined}
          onStopAsk={(askId) => api.stopBart(askId).catch((error) => onError(error))}
          onDismissAsk={dropPaperAsk}
          onContinueAsk={topic ? continueAsk : undefined}
          continueIn={activeTab === 'ws' || activeTab === PROJECT_TAB || activeTab.startsWith(ARCHIVE_TAB) ? 'project' : 'note'}
          onCopyText={(value) => api.copyText(value).catch((error) => onError(error))}
          onOpenCited={openIfCited}
          onTabs={setStagePlaces}
          keysToDoc={keysToDoc}
          save={madeSave || (topic && pageState ? { state: pageState, onSave: savePage, onLink: () => { toCurius(pageKnown.row.title); return linkIds([pageKnown.row.id]); }, onNote: noteOnPage } : null)}
          style={{ flex: 'none', width: paneWidth, minWidth: 0, minHeight: 0, display: docFull ? 'none' : 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}
        />
        </div>
      </div>

      {buildDialog && (
        <BuildPanel
          projectId={project.id}
          workspaceId={topic ? topic.id : null}
          title={topic ? topic.name : ''}
          anchor={buildDialog.anchor}
          library={library}
          inRail={inRail}
          onClose={closeBuildDialog}
          onStart={startBuild}
        />
      )}
      {postItBuild && (
        <PostItBuild
          key={postItBuild.postItId}
          projectId={project.id}
          quick={postItBuild}
          anchor={postItBuild.anchor}
          library={library}
          inRail={inRail}
          onClose={closePostItBuild}
          onStart={startQuick}
          onLibraryChanged={reload}
        />
      )}
      {quickTask && builds[quickTask.id] && (
        <PostItTask
          key={quickTask.id}
          task={builds[quickTask.id]}
          progress={buildProgress[quickTask.id]}
          anchor={quickTask.anchor}
          workspaces={allWorkspaces}
          hereId={topic ? topic.id : null}
          onAction={(action) => onBuildAction(quickTask.id, action)}
          onPromote={(workspaceId, choice) => promoteQuick(quickTask.id, workspaceId, choice)}
          onGo={goToTask}
          onDelete={() => { if (quickTask.postItId) api.postItsThrowOut(project.id, quickTask.postItId).catch(onError); }}
          onClose={closeQuickTask}
        />
      )}
      {rejecting && <BuildReject title={rejecting.title} onConfirm={() => onBuildAction(rejecting.id, 'discard')} onClose={() => setRejecting(null)} />}
      {review && <BuildReview key={review.id} title={review.title} review={review.review} error={review.error} task={builds[review.id] || null} aside={full || docFull ? 0 : paneWidth + 1} onOpen={(name) => { void onBuildAction(review.id, 'runshow', { name }); }} onClose={() => setReview(null)} />}

      <SidebarTour step={tourStep} paused={tourPaused} onNext={nextTour} onClose={endTour} />

      <ProjectPostIts
        projectId={project.id}
        active={active}
        hidden={postItsHidden}
        onShown={showPostIts}
        onError={onError}
        onDrag={onPostItDrag}
        onTrashCount={setPostItTrash}
        // +Note on a card: a note in no workspace, opened here as a tab once the library knows it.
        onOpenNote={async ({ id, name }) => { await reload(); openTab(id, name); }}
        onOpenLink={openLink}
      />
    </div>
  );
}
