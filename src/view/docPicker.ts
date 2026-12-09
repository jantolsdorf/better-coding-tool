// The documents to code, for auto-coding and AI coding: a searchable checklist in folder layout
// (see docChecklist). By default the open document is chosen, or all if none is open.

import { currentDoc, docsInTreeOrder, isImageDoc } from '../model/documents';
import { docChecklist } from './docChecklist';
import { h } from './dom';

export interface DocPicker {
  chosen: Set<string>;
  /** "n of m chosen", for the section's heading. */
  count: HTMLElement;
  list: HTMLElement;
}

export function docPicker(onChange: () => void): DocPicker {
  // Text tools: pictures are not listed.
  const docs = docsInTreeOrder().filter((d) => !isImageDoc(d));
  const open = currentDoc();
  const chosen = new Set(open && !isImageDoc(open) ? [open.id] : docs.map((d) => d.id));
  const count = h('span', { class: 'muted' });
  const showCount = () => {
    count.textContent = `${chosen.size} of ${docs.length} chosen`;
  };
  showCount();
  const list = docChecklist({
    chosen,
    listClass: 'ac-docs',
    include: (d) => !isImageDoc(d),
    onChange: () => {
      showCount();
      onChange();
    },
  });
  return { chosen, count, list };
}
