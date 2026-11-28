// An answer as the capture bar draws it (2026-11-22), apart from the bar's page so it can be read without a window.
import { answerHtml, esc } from '../../shared/capture-text.cjs';
import { citationOf, citationNumbers, citationHtml, citationSources, citationSourcesHtml, streamingText } from '../model/cite.js';

// An answer's text as the bar draws it. Its citations are Chat's as a document draws them (model/cite.js): a numbered
// circle a passage, and "Sources" under the answer, each by the library's name for it (`names`, from main). While the
// answer is still coming its citations are left out, as they are in a document: main has not checked them yet. Any
// other link is a link. All of them are opened by Engelbart (the click below), never by this page.
export function answerBody(text, done, names) {
  const shown = done ? text : streamingText(text);
  const opts = { cites: citationNumbers(shown), citeSource: (address) => (names && names[address]) || null };
  const link = (label, href) => {
    const cited = citationOf(`[${label}](${href})`);
    if (cited) return citationHtml(cited, opts);
    return /^https?:\/\//i.test(href) || href.startsWith('/') ? `<a class="alink" href="${esc(href)}">${esc(label)}</a>` : null;
  };
  const sources = done ? citationSources(shown, opts) : [];
  return answerHtml(shown, { link }) + (sources.length ? `<div class="ans-src">${citationSourcesHtml(sources)}</div>` : '');
}
