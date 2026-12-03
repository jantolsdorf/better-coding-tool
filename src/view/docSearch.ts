// Searching the text of all documents from the Documents panel. While the search box has text,
// the panel lists the matching documents with their matching passages in place of the folders.

import './docSearch.css';
import { openDocument } from '../controller/documents';
import { docsInTreeOrder, folderPath } from '../model/documents';
import { lineOf, lineStartsOf } from '../model/lines';
import { findMatches } from '../model/search';
import type { Doc } from '../model/types';
import { openFind } from './document/find';
import { h } from './dom';

/** Passages listed per document before "more". */
const SHOWN = 3;
let query = '';
const expanded = new Set<string>();

export const docSearchActive = () => query.trim().length >= 2;

export function initDocSearch(rerender: () => void) {
  const input = document.getElementById('doc-search') as HTMLInputElement | null;
  if (!input) return;
  let timer = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      query = input.value;
      expanded.clear();
      rerender();
    }, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    input.value = query = '';
    rerender();
  });
}

/** Opens a document at a match, with the match found in the document's find bar. */
function openAt(doc: Doc, at: number) {
  openDocument(doc);
  // After the document is drawn.
  setTimeout(() => openFind(query.trim(), at), 0);
}

function snippet(doc: Doc, starts: number[], start: number, end: number): HTMLElement {
  const line = lineOf(starts, start);
  const lineEnd = line + 1 < starts.length ? starts[line + 1] - 1 : doc.content.length;
  const from = Math.max(starts[line], start - 40);
  const to = Math.min(lineEnd, end + 80);
  return h(
    'div',
    { class: 'search-hit', title: 'Open the document at this passage', onClick: () => openAt(doc, start) },
    h('span', { class: 'search-ln' }, String(line + 1)),
    h(
      'span',
      { class: 'search-text' },
      from > starts[line] ? '…' : '',
      doc.content.slice(from, start),
      h('mark', {}, doc.content.slice(start, end)),
      doc.content.slice(end, to),
      to < lineEnd ? '…' : '',
    ),
  );
}

export function docSearchResults(): HTMLElement[] {
  const rows: HTMLElement[] = [];
  let total = 0;
  let docCount = 0;
  for (const doc of docsInTreeOrder()) {
    const nameHit = doc.name.toLowerCase().includes(query.trim().toLowerCase());
    const hits = findMatches(doc.content, query);
    if (!hits.length && !nameHit) continue;
    docCount++;
    total += hits.length;
    const path = folderPath(doc.folderId);
    rows.push(
      h(
        'div',
        { class: 'tree-row doc search-doc', title: 'Open the document', onClick: () => (hits.length ? openAt(doc, hits[0][0]) : openDocument(doc)) },
        h('span', { class: 'tree-icon' }, '📄'),
        h('span', { class: 'tree-name' }, path ? h('span', { class: 'muted' }, `${path} / `) : null, doc.name),
        h('span', { class: 'badge', title: 'Matches in the text' }, String(hits.length)),
      ),
    );
    const starts = lineStartsOf(doc);
    const shown = expanded.has(doc.id) ? hits : hits.slice(0, SHOWN);
    for (const [s, e] of shown) rows.push(snippet(doc, starts, s, e));
    if (hits.length > shown.length) {
      rows.push(
        h(
          'button',
          {
            type: 'button',
            class: 'btn small search-more',
            onClick: (e: MouseEvent) => {
              expanded.add(doc.id);
              const panel = (e.currentTarget as HTMLElement).parentElement!;
              panel.replaceChildren(...docSearchResults());
            },
          },
          `Show ${hits.length - shown.length} more`,
        ),
      );
    }
  }
  const summary = docCount
    ? `${total} match${total === 1 ? '' : 'es'} in ${docCount} document${docCount === 1 ? '' : 's'}`
    : 'No document contains this text.';
  return [h('p', { class: 'muted pad search-summary' }, summary), ...rows];
}
