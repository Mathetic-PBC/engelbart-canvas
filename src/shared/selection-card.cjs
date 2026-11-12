'use strict';
// A selection has no card any more (2026-11-11): on a pdf and on a web page a note opens where it lives, beside its
// passage. What is left here is the room a popup's shadow needs.

// A web page's selection card (2026-10-18) is gone (2026-11-11: its notes are drawn in the page). Its room for a card's
// shadow stays, for the popup a note's answer opens (main/browser/views.cjs, renderer/box-card/BoxCard.jsx ThreadCard): the
// view has CARD_SHADE about the card for the shadow to fade out in.
const CARD_SHADE = Object.freeze({ top: 18, side: 24, bottom: 30 }); // 0 6px 24px: its blur out from the card, less its drop

module.exports = { CARD_SHADE };
