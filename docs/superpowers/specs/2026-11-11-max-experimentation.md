# max-experimentation (2026-11-11)

Branch `max-experimentation`, from `fix/bart-shift-enter` at 21104c4: the commit the Mac beta feed serves as 0.1.26
(checked against `engelbart/beta/latest-mac.yml` on the day). `origin/testing` is 22 commits ahead of that base and
reworks the Stage's web highlights (d8a6e3e and after); merging the two will conflict in `src/main/browser/`.

Hudson's request had four parts: the Stage never gets past Cloudflare's check; search reads names, not contents; the
"Annotations" note (PDFs); and its "Websites" and "UI" sections. This records what each became and what is not verified.

## Annotations on PDFs

| Hudson's item | What it is now | Where |
|---|---|---|
| "the white box overlapping text telling me to write a note or ask bart is annoying … select text, hit enter … or start typing and … see where it actually starts typing" | No card opens on a selection. Enter keeps it as a highlight; the first character typed keeps it with that character as its note, and the note opens in the margin beside its highlight with the keyboard in it. Escape or a click elsewhere drops it. David's empty card (2026-10-18) and its placement code are removed. | `PaperView.jsx` `pdfMouseUp`, `pendingSelKey` |
| "There should be no spinner, it should be a gradient for bart" | What Bart is doing is said as the app's moving grey wave (`.eb-wave`), on the card's folded line and in the popup. No spinner is drawn anywhere in the viewer. | `threadLine`, `fillThreadLine`, `renderThread` |
| "when i hover over a note I should be able to see a container, and this icon is way too small/without a container" | Pointing at a card shows a faint container, and two 22 px handles, each in a container of its own: move at the lower left, resize at the lower right. They keep their size at every zoom. | `LAYER_CSS` (`[data-box]::before`, `[data-handle]`), `cardBox` |
| "expand the note by basically how i would resize an image … right corner for [resizing] … lower left for actually dragging" | Dragging the lower-right handle sets the card's width (80 note px up to the pane's width); the words wrap to it and the height follows. The width is kept on the mark (`w`, `wide`), and the card keeps the place it had (`pos`). Only the width is the person's: a note's height is its text's. | `startSize`, `sizeTo`, `endSize`, `arrangePages` |
| "i hate that @bart and bart response is in a standard font" | `@bart` is in the note's own type, blue. An answer is in the note's type too (`answerType`). | `model/doc.js agentPlainHtml`, `noteSection`, `renderThread` |
| "these things (except the sources) shouldn't show unless i hover" | Continue in project, Copy and Delete show only while the pointer is on their answer; Sources always show. Collapse is gone: see the next row. | `renderThread`, `LAYER_CSS [data-thread-acts]` |
| "similar to how bart chats fold up in main canvas … clicking should open a popup modal thing instead of showing inline with the pdf" | Bart's exchange on a mark is one folded line under the note: the collapsed conversation's pointer and the last answer's first words, in blue, two lines at most. A click opens the whole exchange in a popup over the pane, with a field to ask again. Escape, × or a press outside closes it. No answer is drawn inline. | `threadLine`, `openThread`, `renderThread`, `threadClick`, `askMore` |
| Colour, font, highlight colour and highlight style a paper; "should not retroactively change" | A mark made now takes the paper's style (`annotationStyle` prop) and keeps it as `mark.style`. A mark without one is drawn as before (Caveat over a blue zigzag). Highlights are drawn a style at a time: marker (rough.js zigzag), flat band, or underline. | `shared/annotation-style.cjs`, `addMark`, `renderMarks`, `drawBand` |
| "detect the background color, which the pdf should do as well" | Each page's ground is read from its drawing the first time it is drawn (its outermost pixels, the middle one by brightness). On a dark page notes use their ink's light colour, highlights lighten instead of multiply, and the pane takes the page's colour. | `groundColor`, `readGround`, `groundOn` |
| Show or hide Discover's suggested sections | `sections` prop: every passage is tinted at once (`pdf-guide`), lighter than the section a link asked for. Found from each page's text as read, so a section on a page not yet drawn is tinted when that page gets its text layer. | `guideSpans`, `paintGuide` |

Found by the probe and fixed: on a page with too little text to measure a column (a title page, a slide), a highlight's
note was hidden as soon as it lost the keyboard, because its margin counted as out of view (`arrangePages`, `known`).

### How it was checked

`npx electron scripts/probe-paper-notes.cjs <pdf> <out-dir>` drives PaperView alone, offscreen, with real input events,
and saves a screenshot a step: a selection (no card), a note typed (lands in the margin, keyboard in it), hover
(container, both handles at 22 px), a resize, an @bart ask (wave, 0 spinners), the folded line, the popup (actions at
opacity 0, then 1 under the pointer), a mark in each preset beside the first (which keeps its style), two sections
tinted then cleared, and a generated dark page (ground `dark`, ink `rgb(242,242,242)`). Run on the CHI '92 scan.

Tests: `test/annotation-style.test.cjs` (new), `test/paper-canvas-zoom.test.cjs`, `test/paper-note-ask.test.cjs`,
`test/paper-blank-arrows.test.cjs`, `test/paper-remove-mark.test.cjs` (updated to the folded thread).

### Validity threats

- The probe is offscreen on one scan with a narrow margin (91 px): a folded line holds two or three words there. Not
  seen on Hudson's display or on a born-digital paper with wide margins.
- The dark page is a generated one-page pdf, not a real dark-themed paper. A paper with a dark cover and white pages
  takes the cover's colour for the pane when the cover is drawn first.
- A popup's answer in Caveat was read at one length (two paragraphs). A long answer in handwriting was not judged.

## Styles

`src/shared/annotation-style.cjs`: a style is `{ font, ink, highlight, highlightStyle }`. Presets: Paper (Caveat, ink,
blue marker: today's look), Academic (Times New Roman, ink, flat yellow), Light (grey sans, yellow underline).
`src/main/store/annotation-settings.cjs` keeps `<data root>/annotations/settings.json`: a source's own style and
whether its sections are hidden, by library row, else by address as ink is filed; the style picked last is the default
for a source with none. IPC: `annotation-settings`, `set-annotation-style`, `set-sections-hidden`, and
`engelbart:annotation-settings` to every window.

## Annotations on web pages

"Just make them like PDFs." A page's notes are now drawn in the page, beside their passages, all at once
(`src/main/browser/page-preload.cjs`). This ends the rule that the page's DOM is never changed, for one inert element:
`<engelbart-ink>` under `<html>`, with a closed shadow root. A separate native view over the page could not scroll with
it and showed one card at a time.

- A selection opens no card. Enter keeps it; a printable key keeps it and starts its note in place; Escape drops it.
  Keys are taken only with a selection outside any field, with no ⌘/⌃/⌥, on a page whose ink is kept.
- A note sits in the right margin of its text column, else the left, else under the passage's last line. Notes never
  overlap. Hover shows the container, a move handle (lower left) and a resize handle (lower right); both save on the
  mark (`pos`, `w`).
- The ground is read behind the passage (background colours out to `html`), again when the page's colour scheme or the
  classes on `html`/`body` change: light ink on a dark page.
- Bart: Enter on an `@bart` note asks; the wave says what he is doing; an answer folds to one blue line; a click opens
  the exchange in a popup (the card view's `thread` mode, `box-card/BoxCard.jsx ThreadCard`), actions on hover only.
- A mark keeps `style`; one without is drawn as before (yellow band, yellow line under). A `marker` highlight is a
  flat band on the web: CSS Custom Highlights cannot draw the zigzag.
- Caveat is given to the page as bytes (`FontFace` + `document.fonts.add`), which a strict `font-src` does not block.
- `api.browserSections(tabId, [{ label, find, to }])` tints every suggested section.

Checked with `scripts/probe-web-notes.cjs` (offscreen views, local fixtures: a light article, a dark page, a strict-CSP
page, a page with no margins; 21 screenshots) and `test/web-notes.test.cjs` (28 tests). Not verified: pages that scroll
an inner element (notes are in document coordinates), IME composition, Trusted Types pages, page zoom other than 100%,
a sidebar inside the free margin (a note can sit over one), a first character typed with Shift.

## The Stage's menu and the suggested sections

- A sliders button in the address field, left of Save / ✓, on a pdf or a page: Suggested sections (a switch, with
  their count), three presets, annotation color, annotation font, highlight color, highlight style
  (`workspace/AnnotationMenu.jsx`). A pick is written at once and is the default from then on.
- A source's sections are every passage link to it in any @discover reply on disk, not only the guide whose link was
  clicked (`src/main/store/guide-sections.cjs`, IPC `guide-sections`): the current project first, then the others;
  workspaces, notes and cleared workspaces' archives. A source is matched by one key however it is spelled
  (`arxiv:<id>` for abs, pdf and html addresses with or without a version; `doi:`; `path:`; else the address as ink is
  filed), and through the library row that holds it, so a guide about `arxiv.org/abs/…` lights up the saved pdf.
- Shown: a pdf tints them all and keeps the Sections menu for jumping; its × now hides them
  (`setSectionsHidden`). Hidden: no tint, no menu; the switch brings them back.

Open: a Discover answer written in the same window does not refresh a paper already open there until its tab comes
forward again (`doc:changed` is not sent to the window that saved). `gather` stats every document under the data root
on each call; not timed on a large root.

## Search

Root cause of Hudson's example, from a copy of his library: arXiv 2603.19504 was a pdf row whose text had been read
(94,989 characters, "Irene Hou" at character 107) but whose name was "2603.19504v1". Three things failed together:
text was loaded only for rows the open project holds; matching was one exact substring ("hau" ≠ "hou"); and the @ menu
closes at the first space unless a name holds the words. Highlights, notes and answers were searched nowhere, and 251
pages known by address had no text.

- `src/main/store/search.cjs`: one search in the main process over a Postgres full-text document a row (PGlite,
  `library_search`, added by the schema's `create table if not exists`): name, what is known about it (and the first
  600 characters of its text, where titles and authors are), the person's ink, its text. Every word must match as the
  start of a word, or as a typo of a word the library holds (1 edit for 3–5 letters, 2 for 6 or more). Ranked: words
  adjacent as typed, adjacent with a typo, anywhere, anywhere with a typo; within each, name > about > notes > text.
- `src/main/context/page-texts.cjs`: pages known by address are read once in the background through the Stage's
  session (2 at a time, 20 s, 4 MB); a page loaded on the Stage also gives its text as drawn (`views.cjs readSoon`).
- A web-saved pdf still named by its address takes its metadata Title (`library.cjs namedByAddress`): 6 rows on the
  copy, among them "2603.19504v1" → "Beyond the Desk: …". `TITLE_RULES` is not bumped: that would rename about 140
  imported notes to their first heading.
- The @ menu stays open past a space while the search finds the words in a thing's name, what is known about it, or
  its notes (`rail.js contentHolds`), never for running text alone, never after an agent's name, and only when the @
  stands free.

On the copy: "irene hau" → #1, "beyond the desk" → #1 by name, "voice notes" (a note) → #1. First index build about
5.5 s for 1,775 rows; queries 4–130 ms. Not verified in the running app on real data: the background page reads and
the indexer's timing. docx, xlsx and images are found by name and metadata only.

## Cloudflare's check

Not fixed, and its cause is not known. Two attempts to test the Stage against the check were refused by the session's
safety classifier (the first clicked the checkbox by script, the second compared user-agent variants), so no variant
was compared. Cloudflare lists "custom or heavily modified browser engines and embedded browsers" under limited
support. What is in: when a site answers with `cf-mitigated: challenge`, the tab's state says so and the address row
offers "Open in browser". Nothing about how the Stage identifies itself was changed.

The untested hypotheses, in the order a person can test them by hand: the app's token in the user agent
("Engelbart/0.1.26"); the unreduced Chrome version ("Chrome/152.0.7977.78", where Chrome sends "152.0.0.0"); Electron
itself. The first two conflict with Google's sign-in, which refuses a user agent shaped exactly like Chrome's
(`views.cjs cleanUserAgent`), so a fix there would have to be a host at a time.

## The whole of it

`npm test`: 2,380 pass, 1 fails (`run-step.test.cjs`, a Build's served page; it fails the same way on the base commit).
`scripts/smoke-annotations.cjs` (new) runs the real app hidden on disposable data: a guide written first gives a page
its sections; the sliders menu; Academic kept and made the default; a passage typed on becomes a note in that style;
the page found by its text, by the note, and with a typo. `smoke-keys`, `smoke-page-sections`, `smoke-sidebar-add` and
`smoke-quote-mention` pass; `smoke-sidebar` times out, as it does on the base commit.

Nothing here was seen on Hudson's display or run on his data root.

## Later the same day

- **Dev runs.** `npm run dev` (watch build), `npm run dev:real` (this checkout on the real `~/.engelbart` in place of the installed app; run from a terminal outside Engelbart), `npm run dev:copy` (beside the installed app, on a copy under `~/.engelbart/test/max-experimentation`, deleted on quit).
- **Web note placement.** The text's column ends where empty room begins (`columnIndex(chain, page, free)`, `COLUMN_SLACK` 48): a note sits beside the words, not at the far side of an empty wrapper; a sidebar in that room still pushes it past.
- **Continue.** Goes on in the document in front (a note's tab, the project page, else the workspace's); the button says "Continue in note" or "Continue in project" (`continueIn`). A web note's popup has an Ask Bart field (`canAsk`, `cardAsk` for a quote mark).
- **Curius** (`src/main/curius/curius.cjs`, Settings → Connections). A web page's highlights and the notes on them go to the person's Curius; never a pdf's, a box, an `@bart` note or Bart's answers. The calls are the ones Curius's own extension (0.2.8.45) makes, read from its source; no response shape was checked against a live account. Sign-in is the Stage session's `jwt` cookie on curius.app, read each time, never written. On connecting, a popup asks once: Skip (only what is made from then on) or Connect retrospectively (every saved page's highlights now, any other page's when it is next opened). Per page: the sliders menu's Curius switch (`curiusOff`). State: `<data root>/annotations/curius.json`.
- **Notes.** Marks written in a note are drawn while it is not typed in (`mdTokens` on web, `noteMdHtml` on a pdf). The move and resize handles are in the foot of the note's container. On a web page a note that asks Bart is typed over its own words drawn again, `@bart` blue as it is typed.
- **Zoom.** A web or html page zooms: ⌘+ ⌘− ⌘0 while the page has the keyboard, a pinch or Ctrl + the wheel (`page-preload.cjs` → `PAGE.CHANNELS.zoom`), and the Stage menu's Zoom in / Zoom out / Actual size (`command(id, 'zoom-in' | 'zoom-out' | 'zoom-reset')`, `nextZoom`). Layout zoom, kept per site by Chromium.
- **No overlap.** The left margin is measured from the whole column; a note narrows to `NOTE_THIN` (72px) to stay in a margin before it goes under its passage; while a selection is dragged the notes let the pointer through.
- **Bart on an annotation.** One folded line for the whole exchange, and a question to Bart is not drawn above its line; a click on a note's empty part opens the popup; the popup's field is drawn as the document's reply field; questions start on Sonnet high (Sol high on Codex) whatever was picked last in a document (`forAnnotation`); the popup's view takes the card's size on every state (it was cut to a strip when opened again).
- **Windows.** A window that was full screen comes back full screen (`fullScreen` in `state.json` windows); `npm run dev:real` brings every window back full screen (`ENGELBART_FULLSCREEN_WINDOWS=1`).
- **Checkboxes.** `- [ ]`, `- []`, `[]` (x inside: done) at a line's start is a checkbox in a note, drawn as a document's; a click ticks or clears it in the note's own text (`toggleCheck`, `toggleNoteCheck`).
- **Mentions.** `@` in a web note and in both popups' fields opens the library's rows for what follows (web: main's `mention` option of the browser views — names first, then the search; a pdf's popup: the workspace's `mentionItems`). Enter or Tab picks and never asks. A mention is `@[Name](lib:id)` in the note, drawn as `@Name`; clicked in a web note it opens its row (`browser:open-item`). Not checked: what Bart is given for a mention written in a note.
- **Notes with no passage on a web page.** A plain click on an empty place (no words, picture or control there) shows a caret; typing starts a note there (`spot` { x, y, vw, room } on the mark, no `quote`). It is as wide as the empty room beside it until moved or sized by hand; emptied, it goes. It asks Bart nothing (no passage). Its place is the document's pixels: a page that reflows moves the words, not the note.
- **Curius sign-in.** Chromium's FedCM is off for the whole app (`disable-features=FedCm`): Curius's "Continue with Google" then opens Google's pop-up instead of crashing its page to a blank window (`scripts/probe-curius-signin.cjs`). Seen as far as Google's sign-in page; the rest needs an account.
- **Terminals come back** (`src/main/terminal/restore.cjs`, `restore-plan.cjs`, `agent-probe.cjs`; record `<data root>/terminals.json`). Each terminal reopens as a shell in its folder, in the window showing its project, and a Claude Code or Codex that ran in it is resumed by its conversation's id (Claude: `~/.claude/sessions/<pid>.json`), the command typed into the shell. `npm run dev:real` reads the terminals of the app it quits from outside (`scripts/snapshot-terminals.cjs`) and hands them to the new window; it now also quits a running dev window of this checkout. Permission and model flags a conversation was started with are carried over. `ENGELBART_TERMINAL_RESTORE=off`: none. Smoke: `scripts/smoke-terminal-restore.cjs`.

## 2026-11-12

Hudson: "Some of my annotations aren't getting in, is there a character limit? if so get rid of it", "the retrospective
isn't working. like it should add from like all the articles ive annotated in the past", "@bart and @create dont work
with the type anywhere annotations". What his data showed (read only: lengths and counts): the page he was on had 30
marks; all 28 with a passage were on Curius, the longest a 309-character passage with a 274-character note, so no length
had been hit there. The two that had not gone were notes with no passage, one of them 1,151 characters. Every
annotation from before was on a pdf (79 highlights with words on 12 pdfs), which the sync left out by design. And
Bart's `<stage>` held 11 of that page's 30 marks: a 6,000-character budget.

- **Curius takes pdfs** that have an address on the web (`row.url`, never `origin_url`: that is a private Drive or Overleaf address). The link is the pdf's address, each highlight's text (one line) a highlight on it, its note the comment. `curius.paper(url, ink, title)` on each save of a pdf's ink (`write-annotations`, `write-page-annotations`; saves within 4 s go once), and the retrospective's `past` lists them (`whole: true`: a highlight Curius was sent and that is gone from the ink is removed there; only marks recorded `paper: true`, never a web page's at the same address). A pdf from the disk has no address and stays here. The Stage's sliders menu has the Curius switch on such a pdf too. Each sweep logs counts (web pages, pdfs with an address, marks, sent before).
- **Notes with no passage go to Curius** as the link's own comment (`PUT /api/links/:id/comment`, the extension's `upsertLinkComment`): a page's notes joined by a blank line, under whatever comment was on the link before Engelbart wrote one (`pages[url]` in `curius.json`: `notes`, `sent`, `kept`). One link has one comment, so they cannot each be their own.
- **Nothing is cut on the way to Curius** (a highlight and a note were cut at 8,000 characters).
- **Type-anywhere notes ask.** A web note with no passage and a pdf's free note offer `@bart` and `@create` and ask on Enter: no quote goes, the note and the page's text nearest it do (`pageTextAt` on web; a pdf's `shareDown`). Bart is shown `<highlight … passage="none">` with no `<quote>`, and told the question is about the page.
- **Bart's budgets.** `<stage>` and the mentioned papers' highlights: 80,000 characters each (6,000 and 14,000); a passage and a note whole up to 20,000 (600 and 1,500); an answer of Bart's own still cut at 1,500.
- **Bounds on what a page may send**: a passage 100,000 characters (5,000: a longer selection was silently not highlighted), a note 200,000 (20,000: a longer one was dropped without a word). A question to an agent is still at most 8,000 characters, as from a document.

Not known: how many of the 12 annotated pdfs have an address (the library was not opened; six have a copy under `assets/pdfs`). Not run against Curius itself: the link comment call and its answer's shape (`link.comment` is read loosely), and how Curius shows a pdf link's highlights. A highlight removed on Curius itself is not noticed here.

## 2026-11-13

Hudson: "Fix the … Command+J … it's not saving the last 3 … it should be save the ones I've used in the last hour or the
last 3 that I've used, whichever has more. Right now Command+J like isn't even rotating between them." What his
`state.json` showed (read only: counts, ages): `recent` held three workspaces, one of them the project's in front (the
one he was in, 2 minutes old), the other two another project's, 14 hours old. ⌘J goes round one project's workspaces
(2026-10-01), so it had nowhere to go.

- **The last three are each project's own** (`cleanRecent`, `src/main/store/projects.cjs`). They were counted over all projects and then filtered to the window's project, which could leave one.
- **Used, not written in.** Going to a workspace counts (`recordUse`, IPC `record-use`, told by the workspace screen as its workspace changes); until now only typing in its document or a note did, so a workspace read, annotated or worked in from a terminal was never among them. `wrote` on an entry keeps when it was last typed in or made (null for one only gone to; an entry without the key is from before and was written in): the sidebar's "worked in last" and a mention's peek ("edited … ago") read that, not `at`.
- **An hour** (`RECENT_WINDOW`; it was thirty minutes).
- **A turn of ⌘J keeps the order** (`recordUse` `turn`): the time is the new one, the place in the row is not. Moved to the front, as any other visit is, two presses would only go there and back. Kept by when each was used, not by its place in the row, since a turn leaves the row out of time order.
- Not changed: an agent that needs you still comes before any of them; ⌘J stays within the window's project.

Checked: `test/projects.test.cjs`, `test/nav-model.test.cjs`; `scripts/smoke-next-workspace.cjs` (the real app, hidden, disposable data: five used in the hour go round with nothing typed; a clicked one is then the front; the state above still turns through the project's three). Not seen in his own window. Until a second workspace of a project has been gone to after the restart, that project has the one entry it had.

Hudson, the same day: "Add a 'Create daily journal' button when i click on a project … where it basically creates a
subproject titled mm-dd-yyyy everyday, just like obsidian does."

- **A daily journal** is a project whose `meta.json` has `journal: true` (`setJournal`, `journalToday`, `ensureJournals` in `src/main/store/projects.cjs`; IPC `set-journal`). Its menu in the sidebar (a right click on its row) has **Create daily journal** after "Create project within …": the project is marked, today's project is made in it and gone to. Marked, the row reads **Stop daily journal**, which only unmarks it: the days made stay.
- **Each day's is made** when the app starts, five seconds past each midnight while it runs, and when the computer wakes (`src/main/journal-clock.cjs`, started in `index.cjs`); the project's windows read their tree again. Only today's: a day the app never ran has none, as in Obsidian. The day is the computer's own time zone.
- **The name is `mm-dd-yyyy`** (his words). A project already there named with two digits of the year (`11-13-26`, as his two were) is that day's, and no second one is put beside it; the next ones made have four.
- Refused where nothing can be made under the project (four levels deep); the menu's row is disabled there.
- Not done: opening today's when the app starts; a template for a day's page; days made for a journal on a second machine at once (each machine makes its own when its day turns, and the same name is found, not made twice).

Checked: `test/projects.test.cjs`, `test/journal-clock.test.cjs`, `scripts/smoke-daily-journal.cjs` (the real app, hidden, disposable data: the menu, today's made and gone to, Stop, Create again the same day makes no second). Not seen in his own window; the midnight run only with a stand-in clock.

## 2026-11-14

Hudson: "fix the cmd + click action when clicking on a hyperlink. it should open it in a new tab. also add support for
the newset fable model"

- **⌘-click on a link in a page on the Stage opened nothing.** Chromium asks the page's `setWindowOpenHandler` for a `background-tab`; the handler answered `allow` with `createWindow: adopt`, and `adopt` builds the tab around the contents Chromium made. It makes contents only for a window a page opens (`window.open`, `target=_blank`); a ⌘-click on a plain link is a navigation sent to another tab, so `options.webContents` is undefined, the view was made around nothing and the address never loaded. The same on `origin/testing`: never worked. The right-click menu's **Open Link in New Tab** had the same fault from the other side (`browser:open-tab` with no `id`, which the Stage took for a view already made).
- **Now** (`src/main/browser/views.cjs` `windowOpenHandler`, `src/renderer/workspace/Stage.jsx`): with no contents, main sends `browser:open-tab { url, from, background }` and the Stage opens the address as it opens any link (`openInput`, `newTab`), so a library row, a pdf and a GitHub sign-in go where they always go. `background` is Chromium's own disposition: ⌘-click (and a middle click) opens **behind** the page being read, as in every browser; ⌘⇧-click and `target=_blank` come to the front. `claim` keeps the front tab for a background open; `navigate` no longer writes a background tab's address into the address field. Open Link in New Tab opens behind too.
- At fifteen tabs the tab in front is replaced, as every open does there: a ⌘-click then leaves the page it was clicked in.
- A link in the document, a terminal link and a link in a pdf's note were not broken: they already open in a tab of their own, in front (they are opened from outside the Stage, so the Stage comes forward).
- **Fable: nothing to add.** The lists (`src/main/bart/models.cjs`) name Fable by the alias `fable`, and Claude Code resolves the alias. Asked on this Mac (Claude Code 2.1.325): `--model fable` answers as `claude-fable-5-2`, with @bart's own flags at `xhigh` and at `max`. It is in @bart's list and ladder, Build's list, a sticky's quick task, Settings, and `--fable` on a line. Not pinned to `claude-fable-5-2` (as Sonnet and Haiku are pinned): a pin would hold on a Claude Code too old to know 5.2 by its alias, and would stop following the next Fable; the alias was the choice of 2026-09-29 and stands.

Checked: `test/browser.test.cjs`; `scripts/smoke-link-new-tab.cjs` (the real app, hidden, disposable data: ⌘-click and ⌘⇧-click in a page on disk, a link the page routes itself, ⌘-click on the document's link twice, a `target=_blank` link from a server on this machine). A hidden window's page from a server takes no synthetic input, so the in-page clicks are on pages on disk; the handler is the same one. Not seen in his own window.

## 2026-11-15

Hudson: "It only lets me @bart in an annotation at the top, not in line. fix." (a note with his own words, a blank
line, then `@bart are there any essays…`), and "looks like responding to bart in annotation doesnt get past message
history for that document, please fix."

### A note asks from anywhere in it

- Cause: six parsers each anchored `@bart` / `@create` to the note's first word (pdf: `canvas.js` noteQuestion and
  noteAgent, `doc.js` NOTE_AGENT_RE; web: `page-preload.cjs` noteParts, noteQuestion and its Enter test; main:
  `views.cjs` bartQuestion and agentOfNote; `curius.cjs` commentOf; the box card's ThreadNote). Tests said so in words
  ("only at its start"): it was a decision of 2026-10-06, not an accident.
- Now one rule, `src/shared/note-ask.cjs` noteAsk: the first `@bart` or `@create` that stands at the note's start or
  after a space or line break and ends at one. Before it: the person's own note. After it: the question, lines and
  flags and all. Not inside a word (`me@bart.com`), not inside a library mention's name. The page's own script cannot
  load shared files and keeps a copy (askOf); `test/note-ask.test.cjs` holds the two to the same answers.
- Decisions of mine, not his words:
  - Mid-line counts too ("see @bart why"), not only a line's start. He said "in line".
  - The first name asks; a later one is words of the question.
  - Enter asks only with the caret at or after the name. Above it Enter is a new line, so his own words can still be
    written in lines. A note that starts with the name asks from anywhere, as before.
  - Once asked, the card keeps his own words and folds only the question into the exchange's line (before, a note
    that asked was not drawn at all above its exchange).
  - Curius gets the words before the name as the comment (before: nothing of a note that asked).
  - The @ menu offers Bart and Create after a space or line break anywhere, unless the note already asks.

### A follow-up from a note names its passage

- His hypothesis (the follow-up is not given the history) is false, checked on his own run: the app's run log and
  Claude Code's transcript for that exchange show one session with four user turns (124k characters, then three of
  about 3k), each follow-up resumed in it.
- What the follow-up lacked: any word of which passage its exchange is on. A resumed turn is sent `<stage>` (every
  highlight on the page, five there), `<highlights>`, `<level>`, `<question>`. One of the other four highlights was the
  passage Bart took "this" for. The instructions also say to trust the latest `<stage>` over earlier messages.
- Now `context.cjs` puts the `<highlight>` block again at the end of `now` for a question asked from a mark (quote and
  note, no `<page_text>`: the session has it), and Bart's instructions say a follow-up carries it and that "this", "it"
  and "the passage" mean it, ahead of the Stage's other highlights.
- Not shown: that Bart now answers "what is a counterexample?" as he meant it. That is a model's reading, tested by
  no run here; the change removes one measured ambiguity, not all of them. Annotation questions run on Sonnet at high
  (forAnnotation), which is a second candidate cause left alone.

Checked: `npm test` 2,431 tests, 2,430 pass, 0 fail, 1 old skip. New hidden smoke `scripts/smoke-inline-ask.cjs` (the
web page's note typed, drawn, asked, and the follow-up's message read from the run log); `smoke-annotations` and
`smoke-link-new-tab` still pass. A hidden page's picture cannot be taken ("Current display surface not available"):
the note as drawn is read through the debugger's pierced DOM instead. The pdf side is tested in the view's unit
harness, not in the app.

### The Stage's note button, Import sign-ins in Settings, ⌘W, ⌘⇧T, long mentions (same day, later)

Hudson: "move import sign ins to settings. then get rid of this drop down and replace it with an icon … create a new
note for the current resource. title it the name of what im reading and then the first body text should automatically
be @source and if i make a note for that resource it should be auto-added to library"; "hitting cmd w on a tab that was
opened as a hyperlink should not close the tab it was oopened from too in the stage"; "cmd + shift + t should bring back
a closed tab"; "shorten if too long" (a web page's mention running off the document's column).

- "This drop down" was read as the Stage's ⋮ menu, where Import sign-ins was. It is gone. With it went, with no other
  way to them: the device widths (iPhone SE … iPad mini, custom width), Developer tools, and Open in default browser
  (the Cloudflare notice still has its own). Zoom keeps ⌘+ ⌘− ⌘0.
- Import sign-ins is a page of Settings (a Mac's), an action as Import context is: the window closes and the picker
  opens. "Sign in again" opens the site on the Stage of the workspace behind (window event `engelbart:open-on-stage`,
  which the workspace takes); with no workspace behind there is no such button.
- The note button (the sidebar's New note icon) shows where the Save button does. Pressed: a page the library does not
  hold is saved as Save with "also here" does; one it holds comes into the workspace; a note named after the item is
  made in this workspace, its text the item's mention and a line break, and it opens in front with the caret under the
  mention. Mine, not his words: a note of this workspace whose first line already mentions the item is opened, not
  made again; a Stage that had the whole window gives the document its side back. The note and the page have the same
  name in the sidebar.
- ⌘W. Cause: a link that opens a tab in front leaves the keyboard in the page it was clicked in, now hidden, and ⌘W
  closed the tab whose page sent the key (`closeTab(from || tab.id)`). Reproduced hidden (key sent to the opener while
  the new tab is in front: the opener closed). Now ⌘W closes the tab in front, and in main the keyboard goes with the
  page shown when the page hidden for it had it (`show`). His word "too" (both closing on one press) was not
  reproduced: one press closed one tab, the wrong one. Electron's source for what it does with the contents
  `createWindow` returns could not be read from the binary; that part of last round's change is unexamined.
- ⌘⇧T: the Stage keeps the tabs closed by hand (25, while the workspace is open, as what a kept tab is: a library row
  or an address) and brings the last back in front. From a page main sends it (`reopen-tab`); in the app's window it is
  the Stage's while the Stage shows and has ⌘T. Not kept across a relaunch; scroll place and history do not come back.
- A library mention longer than 40 characters is cut with an ellipsis where it is drawn (22em, never wider than its
  line); the text is whole underneath and the pointer resting on it says the name. In documents and in notes.

Checked: `npm test` 2,433 tests, 2,432 pass, 0 fail, 1 old skip. Hidden smokes: new `scripts/smoke-stage-note.cjs`;
`smoke-link-new-tab` extended (⌘W from the opener's page, ⌘⇧T); `smoke-inline-ask`, `smoke-annotations` pass. The
keyboard following the shown page is tested with stand-in views only: a hidden window has no keyboard focus to move.
The sign-ins picker was not opened from Settings in a run (it reads this Mac's browsers).


## 2026-11-16

**Copying an @bart exchange from a document** (Hudson: "fix copying of @bart messages they dont work"). What was
found, in a hidden run: the answer's Copy button, ⌘C over a selection, the web popup's Copy and a selection in it all
worked. What did not: a drag begun inside the exchange never left the line it began on, so a drag down an answer
selected one paragraph and ⌘C copied that. Cause: a question once asked and each line of its answer are
`contenteditable="false"` islands in the editor, and Chromium keeps a mouse selection begun in one inside it. A selection
set by script is not kept in: it is painted across the lines and `editorCopy` reads it. So `DocEditor.lockedDrag` does
the drag for a press in such a line (caret at the press, the editor focused, the selection taken to the text under the
pointer, the pane scrolled at its top and bottom edge). Left to the browser: a double or triple press, a press on what
is already selected, a line that cannot be selected, and a drag begun in a line of the person's own (which still takes
each of the exchange's lines whole or not at all). My reading of "messages" as the exchange in a document rests on his
last runs being document asks; the request named no place. `scripts/smoke-answer-select.cjs`. `smoke-edit-question.cjs`
fails on this branch before and after (it expects an Edit button no answer's foot draws).

## 2026-11-17

**Dark mode** (Hudson: "add dark mode to engelbart and allow me to toggle it in the settings").

- The switch: Settings › Appearance › Dark mode. Kept in `<data root>/appearance.json` (`src/main/store/appearance.cjs`), read before the first window is made, so a window opens dark from its first paint.
- How the colours turn. The renderer writes its colours where they are used: about 2,000 literals of 160 colours, in style objects, in html built as strings (the editor), in css kept in js, in the css files. None is rewritten in the source. The build (`scripts/theme-colors.cjs`, a plugin in `scripts/build.mjs`) pairs every colour literal under `src/renderer` with a dark twin as it bundles: `#171717` leaves as `light-dark(#171717,#ededed)`. `<html data-theme="dark">` sets `color-scheme: dark` (styles.css) and every pair reads its second colour; nothing is drawn again. A colour written tomorrow is paired too, and nothing in the source conflicts with a merge.
- The twin of a colour: a grey goes down the scale the design system's dark tokens name (white → #0a0a0a, #fafafa → #1a1a1a, #eaeaea → #2e2e2e, #8f8f8f stays, #171717 → #ededed); a colour with a hue keeps hue and chroma and takes the lightness a grey as light would (OKLCH). Black behind a blurred shadow and a dialog's veil stay dark; a faint black ring turns white.
- Main pins the app's theme (`nativeTheme.themeSource`, light or dark, never the system's) to the setting. The preload marks `<html data-theme>` from the page's preferred colour scheme, only in a window main made with `--engelbart-appearance`. The Stage's web pages follow where a site has a dark look; menus and scroll bars are the system's dark ones.
- Left as they are, by decision: a pdf's pane and pages (`color-scheme: light` on `[data-pdf]`: paper stays paper, and its notes' inks are chosen against the paper); post-its and the card beside a box on a web page (their pages never say dark); the Agent Viewer.
- By hand: the terminal's palette (xterm takes colours as numbers: `DARK_THEME` in `terminal/sessions.js`, swapped on every open terminal when the mark changes); black-only app marks (Apple, OpenAI, Codex, Grok, Cursor, GitHub) are inverted in a dark window; a mark forced white on an ink button is black on that button's light twin.
- A behaviour change with the switch off: the theme is pinned light, so on a Mac in dark appearance the Stage's pages and the menus are now light too (they followed the system before).
- Not done: a dark reading mode for pdfs; what Chrome writes to the clipboard for a selection outside the editor carries the dark colours; a program in the terminal that drew for a white ground relies on xterm's minimum contrast.
- Checks: `test/theme-colors.test.cjs` (the pairing, what is left alone, the store); `scripts/smoke-dark-mode.cjs` (hidden app: the switch, every element in sight read for a surface still light or words still dark across the document, Settings, the terminal, the projects screen; the switch back colour for colour; a second launch opens dark). `smoke-sidebar.cjs` and `smoke-post-its.cjs` fail before and after: they wait for `data-sb-workspace` and `data-sb-fixed-row=add`, which the sidebar no longer draws. `smoke-settings.cjs` lists the pages by old names.

**The newest on top** (Hudson, with a picture of a daily journal listing 11-12, 11-13, 11-14, 11-15 and its later days behind More: "change journaling mode and do this retroactively too so they are reverse ordered … the newest should be on top. in fact u should probably do this for everything").

- The project tree the app lists (`store/projects.cjs` `workspaceTree`, what `loadProject` gives) is the newest first at every level; it was the oldest first. A group of siblings shows its first four and More, so the newest are the ones in sight.
- Nothing is kept about the order: it is read from each project's `created`, so every project made before reads the same way with no file changed.
- In a daily journal a project named for a day (mm-dd-yyyy, or mm-dd-yy as his first were) stands at that day, whenever it was made; anything else in it at when it was made.
- Where a project opens when nothing says where is unchanged: the project made first (`model/sidebar.js` `firstMade`), no longer the tree's first row.
- Follows the tree, so changed with it: the three projects the section shows read newest first, and Ctrl+1–9 count from the newest (a new top-level project shifts the others by one).
- Not changed: what the store itself walks (`workspaceRecords`, the oldest first); the Sources section (already by last opened); folders (the order made).
- Checks: `test/projects.test.cjs` (the order, a journal's days, ties), `scripts/smoke-daily-journal.cjs` (eight days in a journal: the tree and the sidebar list them from the latest back, the oldest behind More).

**A terminal that lost its letters** (Hudson, with a picture of a terminal where "allow rule" read " ll w   l ": "fix").

- What it was. The app had been started at 10:30; its GPU process had been started at 15:37, the minute of the picture: Chromium had restarted it. xterm's GPU renderer draws each letter once onto canvases the terminals share (its texture atlas), keeps where it put it, and copies it from there after. A restarted GPU process hands those canvases back empty, and xterm still holds every letter's place, so a letter drawn before is drawn as nothing. Only what was never drawn appears: a colour not used yet, and `~`, the one character xterm does not draw ahead of time (it warms up 33 to 125). xterm starts a new atlas for a terminal only when no other terminal shares the old one; here one always does.
- The fix (`terminal/sessions.js`, `watchAtlasCanvas`): each atlas canvas is listened to for `contextrestored`, the moment it comes back empty. Then every open terminal empties its atlas and draws its screen again (`clearTextureAtlas`), all in one turn, since emptying an atlas blanks each terminal that shares it until that one draws again too.
- Not changed: xterm's own three-second wait for a lost WebGL context, after which the terminal falls back to its DOM renderer.
- Not done: a canvas Chromium never gives back is not noticed (none was seen; it restores them half a second after the loss).
- A terminal already blank in a window open now comes back with ⌘R.
- Found on the way: a watch build started before the dark mode commit (`npm run dev`, `dev:real`) still bundles without the colour pairs, so a save under it leaves `dist/` light only until `npm run build` or a restart of it.
- Checks: `scripts/smoke-terminal-gpu-loss.cjs` (hidden app, two terminals, a line in each; the GPU process is killed and Chromium starts another; pictures of the pane are read for ink: what was drawn is still drawn and the same line printed again is drawn, in the terminal in front and in the one behind). Without the fix it reads 0 pixels of ink where there were 10,421.

**One press saves** (Hudson: "make the save button auto save to project i shouldnt have to like press something twice ont eh plus in the stage"). A press on the Stage's + Save, for a page the library does not hold, opened a card (the name, Library only, Workspace) and the save was a second press. Now the press adds the page to the library under its title and to the project at once (`Stage.jsx` `onSaveClick`; the button reads Saving… meanwhile, a failure goes where the Stage's errors go). The card stays for what it alone does, a name of one's own or the library without the project: ⌥ and a press opens it. Nothing draws that; it is in no menu. `scripts/smoke-stage-save.cjs`.
