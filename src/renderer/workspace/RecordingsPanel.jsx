// Recordings (2026-12-11, the board's "omi" card): the voice recordings Engelbart Recorder (Hudson's Omi importer) keeps in
// a folder of the library, beside the sidebar as Library is. Days, newest first, the latest with transcripts open; in a
// day its sessions (conversations less than ten minutes apart, main/omi/recordings.cjs), and under a session of several
// its conversations. A session or a conversation opens on the Stage as a readable page (the speaker's lines joined into
// turns, its note linked). Its foot opens Engelbart Recorder, which stays the importer.

import React from 'react';
import { api, errorMessage } from '../api.js';
import { Floating, PanelHead, PanelRow, Empty, PanelFoot, FootButton, text } from './SidebarPanels.jsx';
import { dayLabel, dayMeta, sessionRow, conversationTitle, lengthLabel, speakersLabel } from '../model/recordings.js';
import * as I from '../ui/SidebarIcons.jsx';

/** A microphone (Lucide's "mic", ISC), as the sidebar's icons are drawn. */
export function MicIcon({ size = 18, style }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', display: 'block', ...style }}>
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  );
}

/** Whether the library holds a recordings folder: the sidebar's Recordings row shows only then. Asked again as the library changes. */
export function useHasRecordings(library) {
  const [has, setHas] = React.useState(false);
  const folders = React.useMemo(() => (library || []).filter((row) => row && row.type === 'folder').map((row) => row.id).join(' '), [library]);
  React.useEffect(() => {
    let live = true;
    if (!folders || typeof api.recordings !== 'function') { setHas(false); return undefined; }
    api.recordings().then((list) => { if (live) setHas(Array.isArray(list) && list.length > 0); }).catch(() => { if (live) setHas(false); });
    return () => { live = false; };
  }, [folders]);
  return has;
}

const Chevron = ({ open }) => <span style={{ display: 'flex', color: '#9b9b9b', transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform 120ms' }}><I.ChevronDown size={13} stroke={2.4} /></span>;

export default function RecordingsPanel({ anchor, onOpen, onClose, ignore }) {
  const [folders, setFolders] = React.useState(null); // null while read
  const [open, setOpen] = React.useState({}); // `${folderId} ${day}` → open
  const [days, setDays] = React.useState({}); // `${folderId} ${day}` → { sessions, … } | { error } | 'loading'
  const [problem, setProblem] = React.useState('');

  const loadDay = React.useCallback((folderId, day) => {
    const key = `${folderId} ${day}`;
    setDays((now) => ({ ...now, [key]: 'loading' }));
    api.recordingsDay(folderId, day)
      .then((read) => setDays((now) => ({ ...now, [key]: read })))
      .catch((error) => setDays((now) => ({ ...now, [key]: { error: errorMessage(error) } })));
  }, []);

  React.useEffect(() => {
    let live = true;
    api.recordings().then((list) => {
      if (!live) return;
      setFolders(list);
      // The newest day that has a conversation is open.
      for (const folder of list) {
        const first = folder.days.find((d) => d.conversations > 0);
        if (first) { setOpen((now) => ({ ...now, [`${folder.id} ${first.day}`]: true })); loadDay(folder.id, first.day); }
      }
    }).catch((error) => { if (live) { setFolders([]); setProblem(errorMessage(error)); } });
    return () => { live = false; };
  }, [loadDay]);

  const toggleDay = (folderId, entry) => {
    const key = `${folderId} ${entry.day}`;
    const next = !open[key];
    setOpen((now) => ({ ...now, [key]: next }));
    if (next && entry.conversations > 0 && (!days[key] || days[key].error)) loadDay(folderId, entry.day);
  };

  const openPage = async (folderId, day, names) => {
    setProblem('');
    try {
      const file = await api.recordingsPage(folderId, day, names);
      onClose();
      onOpen(file);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };

  const openRecorder = async () => {
    setProblem('');
    try { await api.openRecorder(); onClose(); } catch (error) { setProblem(errorMessage(error)); }
  };

  const total = folders ? folders.reduce((n, f) => n + f.days.reduce((m, d) => m + d.conversations, 0), 0) : 0;
  return (
    <Floating anchor={anchor} width={380} cap={640} label="Recordings" onClose={onClose} ignore={ignore} data-sb-panel="recordings">
      <PanelHead title="Recordings" count={total} />
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '2px 4px 6px', display: 'flex', flexDirection: 'column', gap: 1 }}>
        {folders === null && <Empty>Reading the recordings…</Empty>}
        {folders && !folders.length && !problem && <Empty>No recordings folder in the library. Engelbart Recorder adds its folder when it is set up.</Empty>}
        {(folders || []).map((folder) => (
          <React.Fragment key={folder.id}>
            {folders.length > 1 && <div style={{ padding: '10px 10px 4px', ...text(12, '#8f8f8f', 500) }}>{folder.name}</div>}
            {folder.days.map((entry) => {
              const key = `${folder.id} ${entry.day}`, read = days[key], isOpen = !!open[key];
              return (
                <div key={key} data-recordings-day={entry.day} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <PanelRow
                    icon={<Chevron open={isOpen} />}
                    title={dayLabel(entry.day)}
                    meta={dayMeta(entry)}
                    faint={!entry.conversations}
                    aria-expanded={isOpen}
                    data-recordings-day-row={entry.day}
                    onClick={() => toggleDay(folder.id, entry)}
                  />
                  {isOpen && entry.conversations > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, paddingLeft: 18 }}>
                      {read === 'loading' && <Empty>Reading…</Empty>}
                      {read && read.error && <Empty>{read.error}</Empty>}
                      {read && read.sessions && read.sessions.map((session) => {
                        const row = sessionRow(session);
                        return (
                          <React.Fragment key={session.id}>
                            <PanelRow
                              title={row.title}
                              meta={row.meta}
                              data-recordings-session={session.id}
                              onClick={() => openPage(folder.id, entry.day, session.conversations.map((c) => c.file))}
                            />
                            {session.conversations.length > 1 && <div style={{ display: 'flex', flexDirection: 'column', gap: 1, paddingLeft: 14 }}>{session.conversations.map((c) => (
                              <PanelRow
                                key={c.file}
                                title={`${c.clock}  ${conversationTitle(c)}`}
                                meta={[lengthLabel(c.seconds), speakersLabel(c.speakers), c.source === 'cloud' ? 'Omi\'s cloud' : ''].filter(Boolean).join(' · ')}
                                data-recordings-conversation={c.file}
                                onClick={() => openPage(folder.id, entry.day, [c.file])}
                              />
                            ))}</div>}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </React.Fragment>
        ))}
        {problem && <Empty>{problem}</Empty>}
      </div>
      <PanelFoot>
        <FootButton data-recordings-recorder="1" onClick={openRecorder}><MicIcon size={14} />Open Engelbart Recorder</FootButton>
      </PanelFoot>
    </Floating>
  );
}
