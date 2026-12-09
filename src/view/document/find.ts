// Find in the open document: a bar above the text (Cmd/Ctrl+F) that highlights every match and
// steps through them.

import { currentDoc, isImageDoc } from '../../model/documents';
import { findMatches } from '../../model/search';
import { h } from '../dom';
import { rangeFor, renderedDocId, scrollToPassage, setNamedHighlights } from './textView';

let bar: HTMLElement;
let input: HTMLInputElement;
let countEl: HTMLElement;
let matches: [number, number][] = [];
let current = -1;
let shownFor = { docId: null as string | null, content: '', query: '' };

export function createFindBar(): HTMLElement {
  input = h('input', { type: 'search', class: 'field', placeholder: 'Find in this document', autocomplete: 'off', spellcheck: false });
  countEl = h('span', { class: 'muted find-count' });
  input.addEventListener('input', () => {
    // Stay at (or after) the current match while typing.
    const from = matches[current]?.[0] ?? 0;
    search();
    current = matches.length ? Math.max(0, matches.findIndex(([s]) => s >= from)) : -1;
    show(true);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeFind();
    }
  });
  bar = h(
    'div',
    { class: 'find-bar', hidden: true, draggable: false, title: '' },
    h('span', { class: 'find-field' }, input, countEl),
    h('button', { type: 'button', class: 'icon-btn', title: 'Previous match (Shift+Enter)', onClick: () => step(-1) }, '▲'),
    h('button', { type: 'button', class: 'icon-btn', title: 'Next match (Enter)', onClick: () => step(1) }, '▼'),
    h('button', { type: 'button', class: 'icon-btn', title: 'Close (Esc)', onClick: closeFind }, '✕'),
  );
  // The header it sits in can be dragged; typing and clicking here must not start that.
  bar.addEventListener('dragstart', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  bar.addEventListener('mousedown', (e) => e.stopPropagation());
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f' && currentDoc() && !isImageDoc(currentDoc())) {
      e.preventDefault();
      const picked = window.getSelection()?.toString().trim();
      openFind(picked && !picked.includes('\n') ? picked : undefined);
    }
  });
  return bar;
}

/** Opens the bar, optionally with a query, and goes to the match at (or after) an offset. */
export function openFind(query?: string, at?: number) {
  bar.hidden = false;
  place();
  if (query != null) input.value = query;
  search();
  current = matches.length ? Math.max(0, matches.findIndex(([s]) => s >= (at ?? 0))) : -1;
  show(true);
  input.focus();
  input.select();
}

/** Right under the Find button, kept inside the header's width. */
function place() {
  const head = bar.parentElement!;
  const btn = head.querySelector<HTMLElement>('.find-btn');
  btn?.classList.add('on');
  const left = btn ? btn.offsetLeft : head.clientWidth - bar.offsetWidth - 8;
  bar.style.left = `${Math.max(4, Math.min(left, head.clientWidth - bar.offsetWidth - 4))}px`;
}

export function closeFind() {
  bar.hidden = true;
  bar.parentElement?.querySelector('.find-btn')?.classList.remove('on');
  matches = [];
  current = -1;
  shownFor = { docId: null, content: '', query: '' };
  setNamedHighlights('qc-find', [], 0);
  setNamedHighlights('qc-find-current', [], 0);
}

/** After the document view is drawn again: search a changed or other document again. */
export const findOpen = () => !!bar && !bar.hidden;

export function refreshFind() {
  if (!bar || bar.hidden) return;
  place();
  const doc = currentDoc();
  if (!doc) return closeFind();
  const changed = doc.id !== shownFor.docId || doc.content !== shownFor.content;
  if (changed) {
    const otherDoc = doc.id !== shownFor.docId;
    search();
    if (otherDoc) current = matches.length ? 0 : -1;
    else current = Math.min(current, matches.length - 1);
  }
  show(false);
}

function search() {
  const doc = currentDoc();
  matches = doc ? findMatches(doc.content, input.value) : [];
  shownFor = { docId: doc?.id ?? null, content: doc?.content ?? '', query: input.value };
}

function step(by: number) {
  if (!matches.length) return;
  current = (current + by + matches.length) % matches.length;
  show(true);
}

function show(scroll: boolean) {
  const q = input.value.trim();
  countEl.textContent = !q ? '' : matches.length ? `${current + 1} of ${matches.length}` : 'No matches';
  bar.classList.toggle('no-match', !!q && !matches.length);
  if (!renderedDocId) return;
  setNamedHighlights('qc-find', matches.map(([s, e]) => rangeFor(s, e)), 15);
  const cur = matches[current];
  setNamedHighlights('qc-find-current', cur ? [rangeFor(cur[0], cur[1])] : [], 26);
  if (cur && scroll) scrollToPassage(cur[0], cur[1]);
}
