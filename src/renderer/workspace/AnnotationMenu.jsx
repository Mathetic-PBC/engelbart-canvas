import React from 'react';
import { FONTS, INKS, HIGHLIGHTS, HIGHLIGHT_STYLES, PRESETS, DEFAULT_STYLE, cleanStyle, presetOf, noteType, highlightPaint, rgba } from '../../shared/annotation-style.cjs';

// How a source's annotations look, and whether its suggested sections show (Hudson, 2026-11-11: "Instead of the toggle
// to show/hide the discover sections, add this [a sliders icon] to the left of the checkmark. When I click this a
// dropdown should appear … I should see the toggle and also be able to change the color AND font of my annotations for
// that paper … highlight color and highlight style. so basically five options there"). The Stage opens it under its
// sliders button in the address field, for a pdf or a page in a native view; every pick is written at once
// (api.setAnnotationStyle / setSectionsHidden) and is the source's style for the marks made from then on, never the
// marks already made. The styles themselves: shared/annotation-style.cjs.
// The owner's standing rules: no horizontal divider lines (groups are set apart by space), no hint text under controls,
// the selected thing outlined black at 1.5px.

const EASE = 'cubic-bezier(.25,.1,.25,1)';
const WIDTH = 288;
const LABEL = { padding: '12px 10px 6px', font: '500 9px/1 var(--font-sans)', letterSpacing: '1.6px', textTransform: 'uppercase', color: '#8f8f8f' };
const SELECTED = { outline: '1.5px solid #171717', outlineOffset: -1 };

// Two switches, one over the other: the upper off (an outline, its knob at the left), the lower on (filled, its knob
// at the right). Hudson's reference (2026-11-11: "switch the tools icon to this"); three slider rails until then.
export const SlidersGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ display: 'block', flex: 'none' }}>
    <rect x="1.15" y="1.4" width="11.7" height="5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="3.9" cy="3.9" r="1.15" fill="currentColor" />
    <rect x="0.5" y="7.6" width="13" height="5.9" rx="2.95" fill="currentColor" />
    <circle cx="10.1" cy="10.55" r="1.55" fill="#fafafa" />
  </svg>
);

/**
 * A note's type for `style` on a light ground, as a React style: noteType's declarations, its size times `scale` (the
 * three fonts share one x-height, so a scaled sample of each reads the same size).
 */
export function typeStyle(style, scale = 1) {
  const out = {};
  for (const declaration of noteType(style, 'light').split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    const name = declaration.slice(0, at).trim(), value = declaration.slice(at + 1).trim();
    if (name === 'font') {
      const m = value.match(/^(\d+)\s+([\d.]+)px\/([\d.]+)\s+(.+)$/);
      if (m) Object.assign(out, { fontWeight: Number(m[1]), fontSize: Math.round(Number(m[2]) * scale * 10) / 10, lineHeight: Number(m[3]), fontFamily: m[4] });
    } else if (name === 'letter-spacing') out.letterSpacing = value;
    else if (name === 'color') out.color = value;
  }
  return out;
}

/** What a highlight in `style` looks like on a light ground, as a React style for an inline-block word (highlightPaint). */
export function paintStyle(style) {
  const paint = highlightPaint(style, 'light');
  if (paint.kind === 'underline') return { display: 'inline-block', padding: '0 1px', boxShadow: `inset 0 -2px 0 ${rgba(paint.rgb, paint.line)}` };
  if (paint.kind === 'flat') return { display: 'inline-block', padding: '0 3px', background: rgba(paint.rgb, paint.fill), borderRadius: 1 };
  // the marker's hand-drawn stroke: a band uneven at its ends, a little off the line
  return { display: 'inline-block', padding: '0 4px', background: rgba(paint.rgb, paint.fill), borderRadius: '3px 9px 4px 8px / 7px 3px 8px 4px', transform: 'rotate(-1.2deg)' };
}

function Swatch({ selected, label, background, onClick, data }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={selected} data-annotation-swatch={data} onClick={onClick}
      style={{ flex: 'none', width: 26, height: 26, padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', ...(selected ? { outline: '1.5px solid #171717', outlineOffset: 0 } : {}) }}>
      <span style={{ width: 18, height: 18, boxSizing: 'border-box', borderRadius: '50%', border: '1px solid rgba(0,0,0,.08)', background }} />
    </button>
  );
}

function Switch({ on, onChange, label, data = 'sections' }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} {...{ [`data-annotation-${data}`]: on ? 'on' : 'off' }} onClick={() => onChange(!on)}
      style={{ flex: 'none', position: 'relative', width: 28, height: 16, padding: 0, border: 0, borderRadius: 8, background: on ? '#171717' : '#d6d6d6', cursor: 'pointer', transition: 'background 120ms' }}>
      <span style={{ position: 'absolute', top: 2, left: on ? 14 : 2, width: 12, height: 12, borderRadius: '50%', background: '#fff', transition: `left 120ms ${EASE}` }} />
    </button>
  );
}

/**
 * The menu. `at` { x, y }: the right and bottom of the button it hangs from (window px). `settings` the source's
 * ({ style, own, sectionsHidden }; null while it is read: the default shows). `sections` how many suggested sections the
 * source has (0: no switch). `onStyle(style)` a whole style picked; `onSections(shown)`; `onClose()` (Escape, a press
 * outside it and `anchor`). `curius`: whether this page's highlights go to Curius (null: no switch — Curius is not
 * connected, or the source is a pdf); `onCurius(on)`. `curiusOptions` ({ write, read }; null while Curius is not
 * connected): Curius's two switches for every page (2026-11-22), as Settings has them, and (`siteable`, `site`) the
 * website's (2026-12-11); `onCuriusOption(key, on)`.
 * `adblock`: whether the Stage blocks ads (2026-11-30; null: no switch — a pdf, or not known yet), the switch Settings ›
 * Stage has too; `onAdblock(on)`.
 */
export default function AnnotationMenu({ at, settings, sections = 0, onStyle, onSections, curius = null, onCurius, curiusOptions = null, onCuriusOption, adblock = null, onAdblock, onClose, anchor }) {
  const boxRef = React.useRef(null);
  const style = (settings && cleanStyle(settings.style)) || { ...DEFAULT_STYLE };
  const shown = !(settings && settings.sectionsHidden);
  const preset = presetOf(style);
  React.useEffect(() => {
    const away = (event) => {
      if (boxRef.current && boxRef.current.contains(event.target)) return;
      if (anchor && anchor.current && anchor.current.contains(event.target)) return; // its button toggles it
      onClose();
    };
    const key = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', away, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', away, true); document.removeEventListener('keydown', key, true); };
  }, [onClose, anchor]);
  const pick = (part) => onStyle({ ...style, ...part });
  const innerWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
  const width = Math.min(WIDTH, innerWidth - 16);
  const left = Math.max(8, Math.min(at.x - width, innerWidth - width - 8));
  const option = (selected) => ({ flex: 1, minWidth: 0, height: 32, boxSizing: 'border-box', padding: '0 4px', border: '1px solid #eaeaea', borderRadius: 6, background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', ...(selected ? SELECTED : {}) });
  return (
    <div ref={boxRef} data-overlay="1" data-annotation-menu="1" role="dialog" aria-label="Annotations"
      style={{ position: 'fixed', left, top: at.y + 6, zIndex: 60, width, maxHeight: 'calc(100vh - 80px)', overflowY: 'auto', boxSizing: 'border-box', padding: '4px 4px 10px', background: '#fff', border: '1px solid #eaeaea', borderRadius: 8, textAlign: 'left', animation: `rise 160ms ${EASE}` }}>
      <div style={{ padding: '8px 10px 2px', font: '600 12.5px/1.4 var(--font-sans)', color: '#171717' }}>Annotations</div>
      {sections > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px 2px' }}>
          <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717' }}>Suggested sections <span style={{ color: '#8f8f8f' }}>{sections}</span></span>
          <Switch on={shown} onChange={onSections} label="Show suggested sections" />
        </div>
      )}
      {curius !== null && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px 2px' }}>
          <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717' }}>Curius on this page</span>
          <Switch on={curius} onChange={onCurius} label="Curius on this page" data="curius" />
        </div>
      )}
      {curiusOptions && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px 2px' }}>
            <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717' }}>Write to Curius</span>
            <Switch on={curiusOptions.write !== false} onChange={(on) => onCuriusOption('write', on)} label="Write to Curius" data="curius-write" />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px 2px' }}>
            <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717' }}>Read from Curius</span>
            <Switch on={curiusOptions.read !== false} onChange={(on) => onCuriusOption('read', on)} label="Read from Curius" data="curius-read" />
          </div>
          {/* What Engelbart saves to Curius from now on, listed on the person's own website too (2026-12-11, Hudson:
              "This should be default off, but basically I should be able to toggle it on in the stage toggle"); the
              first time on asks for the website's folder (main/curius/website.cjs). */}
          {curiusOptions.siteable && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px 2px' }}>
              <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717' }}>Save to my website</span>
              <Switch on={curiusOptions.site === true} onChange={(on) => onCuriusOption('site', on)} label="Save to my website" data="curius-site" />
            </div>
          )}
        </>
      )}
      {adblock !== null && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px 2px' }}>
          <span style={{ flex: 1, minWidth: 0, font: '13px/1.4 var(--font-sans)', color: '#171717' }}>Block ads</span>
          <Switch on={adblock} onChange={onAdblock} label="Block ads" data="adblock" />
        </div>
      )}

      <div style={LABEL}>Style</div>
      <div style={{ display: 'flex', gap: 6, padding: '0 10px' }}>
        {PRESETS.map((p) => (
          <button key={p.id} type="button" aria-pressed={preset === p.id} data-annotation-preset={p.id} onClick={() => onStyle({ ...p.style })}
            style={{ flex: 1, minWidth: 0, height: 62, boxSizing: 'border-box', padding: '8px 4px 6px', border: '1px solid #eaeaea', borderRadius: 8, background: '#fff', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', overflow: 'hidden', ...(preset === p.id ? SELECTED : {}) }}>
            <span style={{ ...typeStyle(p.style, 0.75), whiteSpace: 'nowrap' }}><span style={paintStyle(p.style)}>a note</span></span>
            <span style={{ font: '500 11px/1 var(--font-sans)', color: '#4d4d4d' }}>{p.name}</span>
          </button>
        ))}
      </div>

      <div style={LABEL}>Annotation color</div>
      <div style={{ display: 'flex', gap: 6, padding: '0 8px' }}>
        {INKS.map((ink) => (
          <Swatch key={ink.id} data={`ink:${ink.id}`} selected={style.ink === ink.id} label={ink.id === 'auto' ? 'Ink (black on a light page, white on a dark one)' : ink.name}
            background={ink.id === 'auto' ? `linear-gradient(135deg, ${ink.light} 50%, ${ink.dark} 50%)` : ink.light} onClick={() => pick({ ink: ink.id })} />
        ))}
      </div>

      <div style={LABEL}>Annotation font</div>
      <div style={{ display: 'flex', gap: 6, padding: '0 10px' }}>
        {FONTS.map((font) => (
          <button key={font.id} type="button" aria-pressed={style.font === font.id} aria-label={font.name} data-annotation-font={font.id} onClick={() => pick({ font: font.id })} style={option(style.font === font.id)}>
            <span style={{ ...typeStyle({ ...style, font: font.id, ink: 'auto' }, 0.72), color: '#171717', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', padding: '0 4px' /* a slanted hand's last letter leans past its box: "Hand" read "Hana" */ }}>{font.name}</span>
          </button>
        ))}
      </div>

      <div style={LABEL}>Highlight color</div>
      <div style={{ display: 'flex', gap: 6, padding: '0 8px' }}>
        {HIGHLIGHTS.map((h) => (
          <Swatch key={h.id} data={`highlight:${h.id}`} selected={style.highlight === h.id} label={h.name} background={rgba(h.rgb, 0.6)} onClick={() => pick({ highlight: h.id })} />
        ))}
      </div>

      <div style={LABEL}>Highlight style</div>
      <div style={{ display: 'flex', gap: 6, padding: '0 10px' }}>
        {HIGHLIGHT_STYLES.map((h) => (
          <button key={h.id} type="button" aria-pressed={style.highlightStyle === h.id} aria-label={h.name} title={h.name} data-annotation-highlight-style={h.id} onClick={() => pick({ highlightStyle: h.id })} style={option(style.highlightStyle === h.id)}>
            <span style={{ font: '400 12px/1.2 var(--font-sans)', color: '#4d4d4d', whiteSpace: 'nowrap' }}><span style={paintStyle({ ...style, highlightStyle: h.id })}>text</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}
