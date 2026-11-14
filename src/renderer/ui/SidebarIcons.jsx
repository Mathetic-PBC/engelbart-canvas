// The workspace sidebar's icons (2026-10-07), drawn from Hudson's Iconography note: Agents (a pointer), Projects (layers),
// Connectors (blocks), Stickies (a note with its corner turned, solid while shown and dotted while hidden), Toggle sidebar,
// Workspace ("B · small on bottom"), Add, Inbox (empty, or with a dot when something is new), Search, the chevrons, a link
// for websites, Note, Folder, Star, Code and the gear. Most are Lucide's (ISC), pasted in; the workspace, the sticky and
// the gear are drawn to match the pictures. Each is a 24-unit square stroked in the text's colour, 18px unless told
// (2026-10-08: a little bigger than the 16px it was).

import React from 'react';

function Svg({ size = 18, stroke = 2, style, children, ...rest }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', display: 'block', ...style }} {...rest}>
      {children}
    </svg>
  );
}

// The inbox's tray; with `dot`, a dot on its corner says something is new (the picture's "New"), the tray cut away round it.
const TRAY = (
  <>
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </>
);
export function InboxIcon({ dot = false, ...rest }) {
  if (!dot) return <Svg {...rest}>{TRAY}</Svg>;
  return (
    <Svg {...rest}>
      <mask id="sb-inbox-dot" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect x="0" y="0" width="24" height="24" fill="#fff" stroke="none" />
        <circle cx="20" cy="4" r="5.2" fill="#000" stroke="none" />
      </mask>
      <g mask="url(#sb-inbox-dot)">{TRAY}</g>
      <circle cx="20" cy="4" r="3.2" fill="currentColor" stroke="none" data-inbox-dot="1" />
    </Svg>
  );
}

// Its drawing is the editor's too, as a string: a collapsed agent conversation's row (DocEditor, 2026-10-12).
export const AGENTS_PATH = 'M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.13 1.58a2 2 0 0 0-1.43 1.44l-1.58 6.12a.5.5 0 0 1-.95.07z';
export const AgentsIcon = (props) => <Svg {...props}><path d={AGENTS_PATH} /></Svg>;
export const ConnectionsIcon = (props) => <Svg {...props}><rect width="7" height="7" x="14" y="3" rx="1" /><path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3" /></Svg>;
// Three books, one fewer than Lucide's four, and drawn thicker (2026-10-08); the first two stand straight and as tall as
// each other (2026-10-13: "the first two should be perfectly vertical"). 2026-10-14: "the middle book should be slightly
// shorter than the left one. the corners should be slightly sharper": each book is a filled bar (2.8 wide, as the stroke
// was) with a 0.7 corner instead of the stroke's round cap (1.4); the middle one starts 2 units lower, the bottoms level.
export const LibraryIcon = (props) => (
  <Svg stroke={0} {...props}>
    <g fill="currentColor" stroke="none" data-library-books="1">
      <rect x="3.6" y="2.6" width="2.8" height="18.8" rx="0.7" />
      <rect x="9.6" y="4.6" width="2.8" height="16.8" rx="0.7" />
      <rect x="16.35" y="3.4" width="2.8" height="18.2" rx="0.7" transform="rotate(-13.13 17.75 12.5)" />
    </g>
  </Svg>
);
export const AddIcon = (props) => <Svg {...props}><circle cx="12" cy="12" r="10" /><path d="M8 12h8" /><path d="M12 8v8" /></Svg>;
export const ProjectIcon = (props) => <Svg {...props}><path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" /><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" /><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" /></Svg>;
// "B · small on bottom": a tall pane on the left, a square over a short one on the right.
export const WorkspaceIcon = (props) => <Svg {...props}><rect x="3.5" y="3" width="6.5" height="18" rx="2.5" /><rect x="14" y="3" width="6.5" height="10.5" rx="2.5" /><rect x="14" y="16.5" width="6.5" height="4.5" rx="2.25" /></Svg>;
export const SearchIcon = (props) => <Svg {...props}><circle cx="11" cy="11" r="7.5" /><path d="m21 21-4.5-4.5" /></Svg>;
export const ChevronDown = (props) => <Svg {...props}><path d="m6 9 6 6 6-6" /></Svg>;
export const ChevronRight = (props) => <Svg {...props}><path d="m9 18 6-6-6-6" /></Svg>;
export const LinkIcon = (props) => <Svg {...props}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></Svg>;
export const NoteIcon = (props) => <Svg {...props}><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M9 13.5h6" /><path d="M9 17.5h6" /></Svg>;
// A markdown file that is not a note: the note's page with its corner turned, without the two lines.
export const FileIcon = (props) => <Svg {...props}><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></Svg>;
export const FolderIcon = (props) => <Svg {...props}><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" /></Svg>;
const STAR_PATH = 'M11.53 2.3a.53.53 0 0 1 .94 0l2.31 4.68a2.12 2.12 0 0 0 1.6 1.16l5.17.76a.53.53 0 0 1 .29.9l-3.74 3.64a2.12 2.12 0 0 0-.61 1.88l.88 5.14a.53.53 0 0 1-.77.56l-4.62-2.43a2.12 2.12 0 0 0-1.97 0L6.4 21.01a.53.53 0 0 1-.77-.56l.88-5.14a2.12 2.12 0 0 0-.61-1.88L2.16 9.8a.53.53 0 0 1 .29-.91l5.17-.75a2.12 2.12 0 0 0 1.6-1.16z';
export const StarIcon = ({ filled = false, ...props }) => <Svg {...props}><path d={STAR_PATH} fill={filled ? 'currentColor' : 'none'} /></Svg>;
export const CodeIcon = (props) => <Svg {...props}><path d="m18 16 4-4-4-4" /><path d="m6 8-4 4 4 4" /><path d="m14.5 4-5 16" /></Svg>;
// Eight square teeth round a ring, a hole in the middle (the picture's gear).
const GEAR_PATH = 'M10.25 4.5V1.95h3.5V4.5A7.7 7.7 0 0 1 16.06 5.46l1.81-1.8 2.47 2.47-1.8 1.81A7.7 7.7 0 0 1 19.5 10.25h2.55v3.5H19.5a7.7 7.7 0 0 1-.96 2.31l1.8 1.81-2.47 2.47-1.81-1.8a7.7 7.7 0 0 1-2.31.96v2.55h-3.5V19.5a7.7 7.7 0 0 1-2.31-.96l-1.81 1.8-2.47-2.47 1.8-1.81a7.7 7.7 0 0 1-.96-2.31H1.95v-3.5H4.5a7.7 7.7 0 0 1 .96-2.31l-1.8-1.81 2.47-2.47 1.81 1.8a7.7 7.7 0 0 1 2.31-.96z';
export const GearIcon = (props) => <Svg {...props}><path d={GEAR_PATH} /><circle cx="12" cy="12" r="3" /></Svg>;
export const PanelCloseIcon = (props) => <Svg {...props}><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M9 3v18" /><path d="m16 15-3-3 3-3" /></Svg>;
export const PanelOpenIcon = (props) => <Svg {...props}><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M9 3v18" /><path d="m14 9 3 3-3 3" /></Svg>;
export const PlusIcon = (props) => <Svg {...props}><path d="M5 12h14" /><path d="M12 5v14" /></Svg>;
// The add picker's "Upload or add files" (the sidebar mockup, 2026-10-15).
export const PaperclipIcon = (props) => <Svg {...props}><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></Svg>;
export const CheckIcon = (props) => <Svg {...props}><path d="M20 6 9 17l-5-5" /></Svg>;
export const CloseIcon = (props) => <Svg {...props}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Svg>;
export const MinusCircleIcon = (props) => <Svg {...props}><circle cx="12" cy="12" r="9.5" /><path d="M8 12h8" /></Svg>;
export const TrashIcon = (props) => <Svg {...props}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M10 11v6" /><path d="M14 11v6" /></Svg>;
export const ArchiveIcon = (props) => <Svg {...props}><rect width="20" height="5" x="2" y="3" rx="1" /><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></Svg>;
export const ChatIcon = (props) => <Svg {...props}><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z" /></Svg>;
// A daily journal (2026-11-13): Lucide's calendar.
export const CalendarIcon = (props) => <Svg {...props}><path d="M8 2v4" /><path d="M16 2v4" /><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M3 10h18" /></Svg>;
export const PencilIcon = (props) => <Svg {...props}><path d="M21.17 6.81a1 1 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z" /><path d="m15 5 4 4" /></Svg>;
export const ExternalIcon = (props) => <Svg {...props}><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></Svg>;

// The sticky (Iconography "Stickies"): a square with its lower right corner turned up. Shown, it is drawn whole; hidden,
// dotted (Iconography "Show/hide stickies").
export function StickyIcon({ hidden = false, ...props }) {
  const dash = hidden ? { strokeDasharray: '2.6 2.4' } : {};
  return <Svg {...props}><path d="M13 20.5 20.5 13" {...dash} /><path d="M13 20.5V14a1 1 0 0 1 1-1h6.5V5.5a2 2 0 0 0-2-2h-13a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" {...dash} /></Svg>;
}

/** The "More" mark (Linear's "··· More"): three dots, filled. */
export const DotsIcon = ({ size = 16, style }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ flex: 'none', display: 'block', ...style }}><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
);

// The redone sidebar's (2026-10-13, design/sidebar-mockup/Sidebar.html): a new note (a square with a pen over its corner,
// the pen raised and with no stroke sticking out of it), the clock (Recent pages), and the kinds a source can be: a
// picture, a web page, a paper, a repository (Lucide's image, globe, book-open and git-branch); the arrow out of a box
// (Project page), and a folder with a plus (Create new).
export const ComposeIcon = (props) => <Svg {...props}><path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7" /><path transform="translate(0 -2)" d="M10 14l-1 4 4-1 9-9a2.12 2.12 0 0 0-3-3z" /></Svg>;
export const ClockIcon = (props) => <Svg {...props}><circle cx="12" cy="12" r="9.5" /><path d="M12 7v5l3 2" /></Svg>;
export const ImageIcon = (props) => <Svg {...props}><rect width="18" height="18" x="3" y="3" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" /></Svg>;
export const GlobeIcon = (props) => <Svg {...props}><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" /></Svg>;
export const PaperIcon = (props) => <Svg {...props}><path d="M12 7v14" /><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" /></Svg>;
export const GitIcon = (props) => <Svg {...props}><line x1="6" x2="6" y1="3" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></Svg>;
export const ArrowOutIcon = (props) => <Svg {...props}><path d="M7 7h10v10" /><path d="M7 17 17 7" /></Svg>;
export function FolderPlusIcon(props) {
  return (
    <span style={{ position: 'relative', display: 'flex' }}>
      <FolderIcon {...props} />
      <span aria-hidden="true" style={{ position: 'absolute', right: -3, bottom: -2, background: '#fafafa', font: '16px/12px var(--font-sans)' }}>+</span>
    </span>
  );
}

/** A source's icon by its kind (model/sidebar.js sourceIcon). */
export function SourceIcon({ kind, ...props }) {
  const Icon = { note: NoteIcon, file: FileIcon, image: ImageIcon, html: CodeIcon, website: GlobeIcon, folder: FolderIcon, pdf: PaperIcon, git: GitIcon }[kind] || FileIcon;
  return <Icon {...props} />;
}
