// A searchable checklist of documents, laid out like the document folders. "All" and "None" act on
// the documents the search shows. Used by AI coding, auto-coding and the codebook's "Coded in" filter.

import './docChecklist.css';
import { folderPath } from '../model/documents';
import { project } from '../model/state';
import type { Doc } from '../model/types';
import { byName } from '../model/util';
import { h } from './dom';

export interface DocChecklistOptions {
  chosen: Set<string>;
  /** Called after the user ticks documents; `chosen` is already updated. */
  onChange: () => void;
  /** Keeps the search text across re-renders by the caller. */
  search?: { query: string };
  listClass?: string;
  /** Only these documents are listed (e.g. no pictures for text tools). */
  include?: (d: Doc) => boolean;
}

type Row = { folder: { id: string; name: string }; depth: number } | { doc: Doc; depth: number };

/** The folders and documents to show, in tree order, for a search. */
function rows(query: string, include: (d: Doc) => boolean = () => true): Row[] {
  const q = query.trim().toLowerCase();
  const matches = (d: Doc) => !q || `${folderPath(d.folderId)} / ${d.name}`.toLowerCase().includes(q);
  const walk = (parentId: string | null, depth: number): Row[] => {
    const out: Row[] = [];
    for (const f of project.folders.filter((x) => x.parentId === parentId).sort(byName)) {
      const inner = walk(f.id, depth + 1);
      if (inner.length) out.push({ folder: f, depth }, ...inner);
    }
    for (const d of project.docs.filter((x) => x.folderId === parentId && include(x) && matches(x)).sort(byName)) out.push({ doc: d, depth });
    return out;
  };
  return walk(null, 0);
}

export function docChecklist(opts: DocChecklistOptions): HTMLElement {
  const { chosen, onChange } = opts;
  const search = opts.search ?? { query: '' };
  const input = h('input', { type: 'search', class: 'field', placeholder: 'Filter documents', value: search.query });
  const list = h('div', { class: `doc-checklist-list ${opts.listClass ?? ''}` });
  let visible: Doc[] = [];
  const changed = () => {
    render();
    onChange();
  };
  const render = () => {
    const shown = rows(search.query, opts.include);
    visible = shown.flatMap((r) => ('doc' in r ? [r.doc] : []));
    const pad = (depth: number) => `${depth * 16 + 4}px`;
    list.replaceChildren(
      ...shown.map((r) => {
        if ('folder' in r) {
          return h('div', { class: 'doc-checklist-folder', style: { paddingLeft: pad(r.depth) } }, h('span', { class: 'tree-icon' }, '📂'), h('span', { class: 'doc-checklist-name' }, r.folder.name));
        }
        const d = r.doc;
        const box = h('input', { type: 'checkbox', checked: chosen.has(d.id) });
        box.addEventListener('change', () => {
          if (box.checked) chosen.add(d.id);
          else chosen.delete(d.id);
          changed();
        });
        const path = folderPath(d.folderId);
        return h('label', { class: 'doc-checklist-doc', style: { paddingLeft: pad(r.depth) }, title: path ? `${path} / ${d.name}` : d.name }, box, h('span', { class: 'doc-checklist-name' }, d.name));
      }),
    );
    if (!shown.length) list.append(h('div', { class: 'muted doc-checklist-empty' }, project.docs.length ? 'No documents match.' : 'No documents yet.'));
  };
  input.addEventListener('input', () => {
    search.query = input.value;
    render();
  });
  const setVisible = (on: boolean) => {
    for (const d of visible) on ? chosen.add(d.id) : chosen.delete(d.id);
    changed();
  };
  render();
  return h(
    'div',
    { class: 'doc-checklist' },
    h(
      'div',
      { class: 'row doc-checklist-tools' },
      input,
      h('button', { type: 'button', class: 'btn small', title: 'Choose all documents shown', onClick: () => setVisible(true) }, 'All'),
      h('button', { type: 'button', class: 'btn small', title: 'Unchoose all documents shown', onClick: () => setVisible(false) }, 'None'),
    ),
    list,
  );
}
