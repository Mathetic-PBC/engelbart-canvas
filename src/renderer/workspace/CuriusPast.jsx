import React from 'react';
import { IMPORT_CSS } from '../import/import-css.js';
import { ROUND3_CSS } from '../import/round3-css.js';
import { ROUND4_CSS } from '../import/round4-css.js';

// Asked once, right after Curius is connected (Hudson, 2026-11-11: "a popup to either connect retrospectively on the
// right or to skip on the left. there should be no continue, clicking the button should be the continue button, just
// like how it works in onboarding"): what becomes of the highlights made before. Drawn as onboarding's step popups are
// (../import/NeedPopup.jsx): the quiet answer on the left, the button on the right, and either one is the answer.
// Nothing goes to Curius until one is pressed, and it stays up until one is.
export default function CuriusPast({ busy, onChoose }) {
  return (
    <div className="ix ix-overlay" data-cover="1" data-curius-past="1">
      <style>{IMPORT_CSS}{'.ix.ix-overlay{min-height:0;background:transparent}.ix.ix-overlay .scrim{z-index:160}'}{ROUND3_CSS}{ROUND4_CSS}</style>
      <div className="scrim" data-overlay="1" data-cover="1">
        <section className="modal need-modal" role="dialog" aria-modal="true" aria-label="Send your earlier highlights to Curius?">
          <h3>Send your earlier highlights to Curius?</h3>
          <div className="mf">
            <button type="button" className="link" data-curius-past-choice="none" disabled={!!busy} onClick={() => onChoose('none')}>Skip</button>
            <button type="button" className="btn small" data-curius-past-choice="all" disabled={!!busy} onClick={() => onChoose('all')}>Connect retrospectively</button>
          </div>
        </section>
      </div>
    </div>
  );
}
