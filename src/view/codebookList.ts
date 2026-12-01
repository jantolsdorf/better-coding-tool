// The codebook panel: codes as an indented tree or as "Parent > Child" paths, with filtering,
// sorting, dragging a code onto another to nest or merge it, and multiple selection to move,
// merge, recolor or delete several codes at once.

import './codebookList.css';
import {
  addSubcodeInteractive,
  anyCodeExpanded,
  deleteCodeNow,
  deleteCodesInteractive,
  mergeCodesInteractive,
  mergeDroppedCode,
  moveCode,
  moveCodesTo,
  placeCodesAt,
  recolorCode,
  recolorCodesTo,
  setCodeCollapsed,
  setCodeDocScope,
} from '../controller/codes';
import { byOrder } from '../model/codeOrder';
import {
  childCodes,
  codeById,
  codeChain,
  codePath,
  codePathParts,
  codeScopeDocIds,
  codesInTreeOrder,
  isCodeInSubtree,
  lastEditedByCode,
  matchesCodeQuery,
  segmentCounts,
  subtreeOf,
} from '../model/codes';
import { docsInTreeOrder, folderPath } from '../model/documents';
import { commitUI, project, ui } from '../model/state';
import type { Code } from '../model/types';
import { byName } from '../model/util';
import { openCodeDialog } from './codeDialog';
import { h } from './dom';
import { askText, toast } from './feedback';
import { copyTable, copyText } from './files';
import { byId } from './windows';
import { addCodesToSet, codeSets, createCodeSet, deleteCodeSet, freeSetName, removeCodeFromSet, renameCodeSet } from '../model/codeSets';
import { undoChange } from '../controller/history';
import { actionSelect, Selection, TOP_LEVEL } from './multiSelect';
import '@fortawesome/fontawesome-free/css/all.min.css';

// The dragged codes' ids (several when dragging a selection); dataTransfer contents cannot be
// read during dragover.
let draggedCodeIds: string[] = [];

// The filter is a transient view setting (not saved).
let filterText = '';
let lastContainer: HTMLElement | null = null;

const selection = new Selection(() => lastContainer && renderCodebook(lastContainer));
// A parent code's checkbox also selects its subcodes on the second click.
selection.childrenOf = (id) => subtreeOf(id).filter((c) => c.id !== id).map((c) => c.id);
const selectedCodes = () => [...selection.keys];

/** Deletes the selected codes (Delete key); returns false if nothing is selected. */
export function deleteSelectedCodes(): boolean {
  if (!selection.size) return false;
  void deleteCodesInteractive(selectedCodes()).then((deleted) => deleted && selection.clear());
  return true;
}

export const clearCodeSelection = () => selection.clear();

const selectedInOrder = () => selection.order.filter((id) => selection.has(id)).flatMap((id) => codeById(id) ?? []);

const copied = (ok: boolean, n: number, how: string) =>
  toast(ok ? `Copied ${n === 1 ? 'the code name' : `${n} code names`} ${how}.` : 'Could not copy to the clipboard.');

/** Copies the selected codes' names, one per line in the order shown (⌘C / Ctrl+C); returns false if nothing is selected. */
export function copySelectedCodes(): boolean {
  if (!selection.size) return false;
  const names = selectedInOrder().map((c) => c.name);
  void copyText(names.join('\n')).then((ok) => copied(ok, names.length, 'as text'));
  return true;
}

/**
 * Copies the selected codes' names as a table: one column per top-level code, holding the
 * selected codes of its branch in the order shown (e.g. to paste into Miro as sticky notes).
 */
function copySelectedCodesAsTable() {
  const columns = new Map<string, string[]>();
  for (const c of selectedInOrder()) {
    const top = codeChain(c)[0].id;
    if (!columns.has(top)) columns.set(top, []);
    columns.get(top)!.push(c.name);
  }
  const cols = [...columns.values()];
  const height = Math.max(...cols.map((col) => col.length));
  const rows = Array.from({ length: height }, (_, i) => cols.map((col) => col[i] ?? ''));
  void copyTable(rows).then((ok) => copied(ok, selection.size, 'as a table'));
}

/** Moves or merges the dragged codes onto a code (null = top level). */
function dropDragged(targetId: string | null, merge: boolean) {
  const ids = draggedCodeIds;
  if (!ids.length) return;
  if (merge && targetId) {
    if (ids.length === 1) mergeDroppedCode(ids[0], targetId);
    else void mergeCodesInteractive(ids, targetId).then((merged) => merged && selection.clear());
  } else if (ids.length === 1) moveCode(ids[0], targetId);
  else moveCodesTo(ids, targetId);
}

/**
 * Shows only codes matching `text`: by name (or description, if that rule is on), or by path
 * ("trust > dist"), optionally with all their subcodes. Their parent codes stay visible for context.
 */
export function setCodebookFilter(text: string) {
  filterText = text.trim().toLowerCase();
  if (lastContainer) renderCodebook(lastContainer);
}

/**
 * Scrolls the codebook to a code and briefly highlights it (opening its parents if they are
 * closed). Does nothing while a filter hides it.
 */
export function revealCode(id: string) {
  if (!lastContainer || !codeById(id)) return;
  const closed = codeChain(codeById(id)!)
    .slice(0, -1)
    .filter((c) => ui.collapsedCodes.includes(c.id));
  if (closed.length) {
    ui.collapsedCodes = ui.collapsedCodes.filter((x) => !closed.some((c) => c.id === x));
    commitUI();
  }
  // After the list is shown again (opening parents re-renders it).
  requestAnimationFrame(() => {
    const row = lastContainer?.querySelector<HTMLElement>(`.code-row[data-id="${CSS.escape(id)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    row.classList.remove('revealed');
    void row.offsetWidth;
    row.classList.add('revealed');
  });
}

interface ListState {
  counts: Map<string, number>;
  /** Latest edit within each code's subtree, so a parent with recently used subcodes sorts up too. */
  recent: Map<string, string>;
  /** When filtering: codes to show, and which of them actually match. */
  visible: Set<string> | null;
  matches: Set<string>;
}

export function renderCodebook(container: HTMLElement) {
  lastContainer = container;
  if (!draggedCodeIds.length) container.classList.remove('dragging-code');
  selection.prune(new Set(project.codes.map((c) => c.id)));
  // Opening and closing subcodes only applies to the indented view.
  const toggleBtn = byId('btn-toggle-codes');
  if (toggleBtn) {
    const close = anyCodeExpanded();
    toggleBtn.hidden = ui.codeView === 'path' || !project.codes.some((c) => c.parentId);
    toggleBtn.textContent = close ? '⊟' : '⊞';
    toggleBtn.title = close ? 'Close all subcodes' : 'Open all subcodes';
  }
  if (!project.codes.length) {
    container.replaceChildren(h('p', { class: 'muted pad' }, 'No codes yet. Highlight text in a document to create one.'));
    return;
  }
  const edited = lastEditedByCode();
  const recent = new Map<string, string>();
  const subtreeRecent = (id: string, depth = 0): string => {
    if (recent.has(id)) return recent.get(id)!;
    let latest = edited.get(id) ?? '';
    if (depth < 50) for (const c of childCodes(id)) latest = [latest, subtreeRecent(c.id, depth + 1)].sort().pop()!;
    recent.set(id, latest);
    return latest;
  };
  project.codes.forEach((c) => subtreeRecent(c.id));

  const scope = codeScopeDocIds();
  const counts = segmentCounts(scope);
  const notice = scopeNotice(scope);
  const matches = new Set<string>();
  let visible: Set<string> | null = null;
  if (filterText || ui.codeOnlyCoded) {
    visible = new Set();
    const isPath = /[>›]/.test(filterText);
    for (const c of project.codes) {
      const inDescription = ui.codeFilterDescriptions && !isPath && (c.description ?? '').toLowerCase().includes(filterText);
      if (!filterText || matchesCodeQuery(c, filterText) || inDescription) matches.add(c.id);
    }
    // Optionally, every subcode of a matching code counts as a match too.
    if (filterText && ui.codeFilterSubcodes) {
      const direct = [...matches];
      for (const c of project.codes) if (direct.some((id) => isCodeInSubtree(c.id, id))) matches.add(c.id);
    }
    // Only coded codes: those with segments in the chosen documents.
    if (ui.codeOnlyCoded) for (const id of [...matches]) if (!counts.get(id)) matches.delete(id);
    // Parents of matches stay visible for context.
    for (const id of matches) {
      for (let p = codeById(id), d = 0; p && d < 100; p = p.parentId ? codeById(p.parentId) : undefined, d++) visible.add(p.id);
    }
    if (!matches.size) {
      const why = filterText
        ? `No ${ui.codeOnlyCoded ? 'coded ' : ''}codes match “${filterText}”.`
        : `No codes are coded in ${scopeLabel(scope)}.`;
      container.replaceChildren(...(notice ? [notice] : []), h('p', { class: 'muted pad' }, why));
      return;
    }
  }

  const state: ListState = { counts, recent, visible, matches };
  const rows = ui.codeView === 'path' ? pathRows(state, edited) : codeRows(null, 0, state);
  selection.order = rows.map((r) => r.dataset.id!);
  container.replaceChildren(...(notice ? [notice] : []), ...(selection.active ? [selectionBar()] : []), ...rows, setsSection());
}

/** "the open document", "3 documents", …: the documents the counts cover. */
function scopeLabel(scope: Set<string> | null): string {
  if (!scope) return 'any document';
  if (ui.codeDocScope === 'open') return scope.size ? 'the open document' : 'the open document (none is open)';
  if (scope.size === 1) return `“${project.docs.find((d) => scope.has(d.id))?.name}”`;
  return `${scope.size} chosen documents`;
}

/** A line above the codes while the counts cover only some documents, with a way back to all. */
function scopeNotice(scope: Set<string> | null): HTMLElement | null {
  if (!scope && !ui.codeOnlyCoded) return null;
  const what = ui.codeOnlyCoded ? 'Only codes coded in' : 'Counting segments in';
  return h(
    'div',
    { class: 'code-scope-notice', title: 'Change this in the filter options (⋯)' },
    h('i', { class: 'fa-solid fa-filter', 'aria-hidden': 'true' }),
    h('span', { class: 'grow' }, `${what} ${scopeLabel(scope)}`),
    h('button', { type: 'button', class: 'link-btn', onClick: () => setCodeDocScope({ codeDocScope: 'all', codeOnlyCoded: false }) }, 'Show all'),
  );
}

// ---------- code sets (at the end of the codebook) ----------

/** Sets whose codes are shown (a view setting of this session). */
const openSets = new Set<string>();

/** Asks for a set's name; creates the set with the dragged codes (if any). */
async function newSet(codeIds: string[] = []) {
  const name = await askText({ title: 'New code set', label: 'Name', initial: freeSetName(), okLabel: 'Create' });
  if (!name?.trim()) return;
  const set = createCodeSet(name, codeIds);
  openSets.add(set.id);
  if (lastContainer) renderCodebook(lastContainer);
}

/**
 * "Sets" at the end of the codebook: the code sets, each a drop target for codes (dragged from
 * the codebook), opening to list its codes. A code stays where it is in the codebook.
 */
function setsSection(): HTMLElement {
  const sets = [...codeSets()].sort(byName);
  const head = h(
    'div',
    { class: 'code-sets-head' },
    h('span', { class: 'code-sets-title' }, 'Sets'),
    h('span', { class: 'muted code-sets-hint' }, sets.length ? 'drag codes onto a set' : ''),
    h('button', { type: 'button', class: 'icon-btn', title: 'New code set', onClick: () => void newSet() }, h('i', { class: 'fa-solid fa-plus', 'aria-hidden': 'true' })),
  );
  // While codes are dragged: dropping them here makes a new set of them.
  const newDrop = h('div', { class: 'code-set-new-drop' }, h('i', { class: 'fa-solid fa-plus', 'aria-hidden': 'true' }), ' Drop here for a new set');
  onDrop(newDrop, () => void newSet(draggedCodeIds));
  const empty = sets.length ? null : h('p', { class: 'muted code-sets-empty' }, 'No sets yet. Drag codes here to group them, e.g. by research question.');
  return h('section', { class: 'code-sets' }, head, ...sets.map(setRow), newDrop, empty);
}

function setRow(set: { id: string; name: string; codeIds: string[] }): HTMLElement {
  const open = openSets.has(set.id);
  const toggle = () => {
    if (open) openSets.delete(set.id);
    else openSets.add(set.id);
    if (lastContainer) renderCodebook(lastContainer);
  };
  const rename = async () => {
    const name = await askText({ title: 'Rename code set', label: 'Name', initial: set.name, okLabel: 'Rename' });
    if (name) renameCodeSet(set.id, name);
  };
  const remove = () => {
    deleteCodeSet(set.id);
    toast(`Deleted the set “${set.name}” (its codes stay in the codebook).`, 8000, { label: 'Undo', run: () => undoChange() });
  };
  const n = set.codeIds.length;
  const row = h(
    'div',
    { class: 'code-set-row', title: 'Drop codes here to add them to this set' },
    h('button', { type: 'button', class: 'code-set-toggle', 'aria-expanded': String(open), title: open ? 'Hide its codes' : 'Show its codes', onClick: toggle },
      h('i', { class: `fa-solid ${open ? 'fa-caret-down' : 'fa-caret-right'}`, 'aria-hidden': 'true' }),
      h('i', { class: 'fa-solid fa-layer-group code-set-icon', 'aria-hidden': 'true' }),
      h('span', { class: 'code-set-name' }, set.name),
    ),
    h('span', { class: 'count', title: `${n} code${n === 1 ? '' : 's'}` }, String(n)),
    rowButton('✎', 'Rename this set', () => void rename()),
    rowButton('🗑', 'Delete this set (its codes stay in the codebook)', remove),
  );
  row.addEventListener('dblclick', () => void rename());
  onDrop(row, () => {
    const ids = draggedCodeIds;
    const added = addCodesToSet(set.id, ids);
    const what = ids.length === 1 ? `“${codeById(ids[0])?.name}”` : `${ids.length} codes`;
    toast(added ? `Added ${added === ids.length ? what : `${added} of ${ids.length} codes`} to “${set.name}”.` : `${what} ${ids.length === 1 ? 'is' : 'are'} already in “${set.name}”.`);
    openSets.add(set.id);
  });
  const members = open
    ? set.codeIds.flatMap((id) => {
        const c = codeById(id);
        if (!c) return [];
        return [
          h(
            'div',
            { class: 'code-set-member' },
            h('span', { class: 'swatch', style: { background: c.color } }),
            h('button', { type: 'button', class: 'code-set-member-name', title: `${codePath(c)}\nClick for details`, onClick: () => openCodeDialog(c.id) }, c.name),
            c.parentId ? h('span', { class: 'muted code-set-member-path' }, codeChain(c).slice(0, -1).map((p) => p.name).join(' › ')) : null,
            rowButton('×', `Remove “${c.name}” from this set (it stays in the codebook)`, () => removeCodeFromSet(set.id, c.id)),
          ),
        ];
      })
    : [];
  if (open && !members.length) members.push(h('p', { class: 'muted code-set-member empty' }, 'Drag codes here.'));
  return h('div', { class: 'code-set' + (open ? ' open' : '') }, row, ...members);
}

function selectionBar(): HTMLElement {
  const ids = selectedCodes();
  // Codes can be moved under any code outside the selected subtrees.
  const targets = project.codes
    .filter((c) => !ids.some((id) => isCodeInSubtree(c.id, id)))
    .map((c): [string, string] => [c.id, codePath(c)])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const mergeTargets = project.codes
    .filter((c) => !ids.includes(c.id))
    .map((c): [string, string] => [c.id, codePath(c)])
    .sort((a, b) => a[1].localeCompare(b[1]));
  const color = h('input', {
    type: 'color',
    class: 'swatch-input',
    title: 'Give the selected codes one color',
    value: codeById(ids[0])?.color ?? '#888888',
    onChange: (e: Event) => recolorCodesTo(selectedCodes(), (e.target as HTMLInputElement).value),
  });
  return selection.bar(
    [
      color,
      actionSelect('Move…', 'Make the selected codes subcodes of another code', [[TOP_LEVEL, '(top level)'], ...targets], (v) =>
        moveCodesTo(selectedCodes(), v === TOP_LEVEL ? null : v),
      ),
      actionSelect('Merge…', 'Merge the selected codes into another code', mergeTargets, async (v) => {
        if (await mergeCodesInteractive(selectedCodes(), v)) selection.clear();
      }),
      h('button', { class: 'btn small', title: 'Copy the selected codes’ names, one per line (⌘C / Ctrl+C)', onClick: copySelectedCodes }, 'Copy as text'),
      h(
        'button',
        { class: 'btn small', title: 'Copy the selected codes’ names as a table: one column per top-level code (pastes into Miro as a table or sticky notes)', onClick: copySelectedCodesAsTable },
        'Copy as table',
      ),
      h('button', { class: 'icon-btn danger', title: 'Delete the selected codes (Delete)', onClick: deleteSelectedCodes }, '🗑'),
    ],
    ['code', 'codes'],
  );
}

function codeRows(parentId: string | null, depth: number, state: ListState): HTMLElement[] {
  if (depth > 50) return [];
  const byRecent = (a: Code, b: Code) =>
    (state.recent.get(b.id) ?? '').localeCompare(state.recent.get(a.id) ?? '') || byName(a, b);
  return childCodes(parentId)
    .filter((c) => !state.visible || state.visible.has(c.id))
    .sort(ui.codeSort === 'recent' ? byRecent : ui.codeSort === 'custom' ? byOrder : byName)
    .flatMap((c) => {
      const children = childCodes(c.id);
      // While filtering, everything that matches is shown, even inside collapsed codes.
      const collapsed = !state.visible && ui.collapsedCodes.includes(c.id);
      const rows: HTMLElement[] = [codeRow(c, depth, children.length > 0, collapsed, state, false)];
      if (!collapsed) rows.push(...codeRows(c.id, depth + 1, state));
      return rows;
    });
}

/** Flat list with each code written as its path, e.g. "Trust > Distrust". */
function pathRows(state: ListState, edited: Map<string, string>): HTMLElement[] {
  const byPath = (a: Code, b: Code) =>
    codePath(a).localeCompare(codePath(b), undefined, { numeric: true, sensitivity: 'base' });
  // In this view each code sorts by its own last edit, since parents are not grouped.
  const byRecent = (a: Code, b: Code) => (edited.get(b.id) ?? '').localeCompare(edited.get(a.id) ?? '') || byPath(a, b);
  // The custom order lists each code right after its parent, as in the indented view.
  const tree = ui.codeSort === 'custom' ? codesInTreeOrder() : project.codes;
  return tree
    .filter((c) => !state.visible || state.matches.has(c.id))
    .sort(ui.codeSort === 'recent' ? byRecent : ui.codeSort === 'custom' ? () => 0 : byPath)
    .map((c) => codeRow(c, 0, false, false, state, true));
}

/** The code name with the filter text (or the last part of a path filter) marked. */
function nameWithMatch(name: string): (string | HTMLElement)[] {
  const q = filterText.split(/[>›]/).pop()!.trim();
  const i = q ? name.toLowerCase().indexOf(q) : -1;
  if (i === -1) return [name];
  return [name.slice(0, i), h('mark', {}, name.slice(i, i + q.length)), name.slice(i + q.length)];
}

function formatDate(iso: string): string {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown';
}

function subtreeCount(id: string, counts: Map<string, number>, depth = 0): number {
  if (depth > 50) return 0;
  return (counts.get(id) ?? 0) + childCodes(id).reduce((n, c) => n + subtreeCount(c.id, counts, depth + 1), 0);
}

/** A button shown on the code's line while hovering it. */
function rowButton(label: string, title: string, fn: () => void): HTMLElement {
  return h(
    'button',
    {
      class: 'icon-btn code-action',
      title,
      draggable: false,
      onClick: (e: MouseEvent) => {
        e.stopPropagation();
        fn();
      },
    },
    label,
  );
}

/** A small pill (color and name, or "3 codes") follows the cursor instead of the whole wide row. */
function setCompactDragImage(e: DragEvent, c: Code, count: number) {
  if (!e.dataTransfer) return;
  const ghost = h(
    'div',
    { class: 'code-drag-ghost' },
    h('span', { class: 'swatch', style: { background: c.color } }),
    h('span', { class: 'code-drag-name' }, count > 1 ? `${count} codes` : c.name),
  );
  // In the codebook's own window (it can be in a separate one).
  (e.target as Element).ownerDocument.body.append(ghost);
  e.dataTransfer.setDragImage(ghost, 12, ghost.offsetHeight / 2);
  // The browser takes its picture right away; the element is no longer needed after that.
  setTimeout(() => ghost.remove(), 0);
}

/** Calls `fn` when a dragged code is dropped on `el`. */
function onDrop(el: HTMLElement, fn: () => void) {
  el.addEventListener('dragover', (e) => {
    if (!draggedCodeIds.length || el.classList.contains('disabled')) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.add('over');
  });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('over');
    fn();
  });
}

function codeRow(c: Code, depth: number, hasChildren: boolean, collapsed: boolean, state: ListState, showPath: boolean) {
  const own = state.counts.get(c.id) ?? 0;
  const total = hasChildren ? subtreeCount(c.id, state.counts) : own;
  const parents = showPath ? codePathParts(c).slice(0, -1) : [];

  // Shown below this row while another code is dragged over it.
  const asSub = h('div', { class: 'drop-opt', title: `Make it a subcode of “${c.name}”` }, '⤷ Subcode');
  const asMerge = h('div', { class: 'drop-opt merge', title: `Merge it into “${c.name}”` }, '⇢ Merge into');
  onDrop(asSub, () => dropDragged(c.id, false));
  onDrop(asMerge, () => dropDragged(c.id, true));

  const isContext = !!state.visible && !state.matches.has(c.id);

  const colorInput = h('input', {
    type: 'color',
    class: 'swatch-input',
    value: c.color,
    title: 'Change color',
    tabIndex: -1,
    onChange: (e: Event) => {
      const color = (e.target as HTMLInputElement).value;
      swatchSlot.style.setProperty('--code-color', color);
      recolorCode(c.id, color);
    },
  }) as HTMLInputElement;

  const swatchSlot = h(
    'span',
    {
      class: 'swatch-slot',
      title: 'Click to select · right-click to change color',
      onContextmenu: (e: MouseEvent) => {
        e.preventDefault();
        colorInput.showPicker();
      },
    },
    colorInput,
  ) as HTMLElement;
  swatchSlot.style.setProperty('--code-color', c.color);

  const row = h(
    'div',
    { class: 'code-row' + (isContext ? ' context' : ''), 'data-id': c.id, draggable: true, style: { paddingLeft: `${6 + depth * 16}px` } },
    h(
      'div',
      { class: 'code-main' },
      h(
        'span',
        {
          class: 'caret',
          onClick: () => {
            if (hasChildren) setCodeCollapsed(c.id, !collapsed);
          },
        },
        hasChildren
          ? h('i', { class: `fa-solid ${collapsed ? 'fa-chevron-right' : 'fa-chevron-down'}`, 'aria-hidden': 'true' })
          : null,
      ),
      swatchSlot,
      h(
        'button',
        {
          class: 'code-name',
          title:
            (c.description ? c.description + '\n\n' : '') +
            `Last edited: ${formatDate(state.recent.get(c.id) ?? '')}\nClick for details · drag onto another code to nest or merge` +
            (ui.codeSort === 'custom' ? ' · drop on the upper or lower half of a code to place it above or below' : ''),
          onClick: () => openCodeDialog(c.id),
        },
        parents.length ? h('span', { class: 'code-parent' }, `${parents.join(' > ')} > `) : null,
        ...nameWithMatch(c.name),
      ),
      h(
        'span',
        { class: 'code-actions' },
        rowButton('＋', `New subcode`, () => addSubcodeInteractive(c.id)),
        rowButton('🗑', `Delete code (Undo brings it back)`, () => deleteCodeNow(c)),
      ),
      h('span', { class: 'badge', title: hasChildren ? `${own} with this code, ${total} including subcodes` : 'Coded segments' }, hasChildren && total !== own ? `${own} · ${total}` : String(own)),
    ),
    h('div', { class: 'drop-opts' }, asSub, asMerge),
  );

  selection.bindRow(row, c.id, swatchSlot, { hoverCheckbox: true });

  // Font Awesome checkmark layered over the colored checkbox; shown via CSS when checked.
  swatchSlot
    .querySelector('.row-check')
    ?.after(h('i', { class: 'fa-solid fa-check row-check-mark', 'aria-hidden': 'true' }));

  row.addEventListener('dragstart', (e) => {
    e.stopPropagation();
    draggedCodeIds = selection.has(c.id) ? selectedCodes() : [c.id];
    e.dataTransfer?.setData('text/plain', draggedCodeIds.length > 1 ? `${draggedCodeIds.length} codes` : c.name);
    setCompactDragImage(e, c, draggedCodeIds.length);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    // Shows the drop places only there while dragging (after the drag has started: changing the
    // layout while it starts would cancel it).
    const list = row.closest('.panel-body');
    setTimeout(() => draggedCodeIds.length && list?.classList.add('dragging-code'));
  });
  row.addEventListener('dragend', () => {
    draggedCodeIds = [];
    row.classList.remove('dragging');
    const list = row.closest('.panel-body');
    list?.classList.remove('dragging-code');
    list?.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
  });
  row.addEventListener('dragenter', () => {
    const ids = draggedCodeIds;
    if (!ids.length || ids.includes(c.id)) return;
    row.classList.add('drag-over');
    // A code cannot be nested inside its own subtree (merging is still possible).
    asSub.classList.toggle('disabled', ids.some((id) => isCodeInSubtree(c.id, id)));
  });
  row.addEventListener('dragover', (e) => {
    if (draggedCodeIds.length && !draggedCodeIds.includes(c.id)) e.preventDefault();
  });
  row.addEventListener('dragleave', (e) => {
    if (!row.contains(e.relatedTarget as Node)) row.classList.remove('drag-over');
  });
  row.addEventListener('drop', (e) => e.preventDefault());
  if (ui.codeSort === 'custom') makeReorderTarget(row, c);
  return row;
}

/**
 * In the custom order, dropping a code on the upper or lower half of another code's line puts it
 * directly above or below that code (as its sibling).
 */
function makeReorderTarget(row: HTMLElement, c: Code) {
  const main = row.querySelector<HTMLElement>('.code-main')!;
  const clear = () => row.classList.remove('insert-before', 'insert-after');
  main.addEventListener('dragover', (e) => {
    const ids = draggedCodeIds;
    if (!ids.length || ids.includes(c.id)) return;
    e.preventDefault();
    const r = main.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    row.classList.toggle('insert-after', after);
    row.classList.toggle('insert-before', !after);
  });
  main.addEventListener('dragleave', (e) => {
    if (!main.contains(e.relatedTarget as Node)) clear();
  });
  main.addEventListener('drop', (e) => {
    const ids = draggedCodeIds;
    if (!ids.length || ids.includes(c.id)) return;
    e.preventDefault();
    e.stopPropagation();
    const after = row.classList.contains('insert-after');
    clear();
    placeCodesAt(ids, c.id, after);
  });
}
// ---------- documents filter (in the filter options menu) ----------

/**
 * The documents part of the filter options: whether the counts cover all documents, the open
 * one or chosen ones, and whether only codes coded there are shown.
 */
export function renderDocScope(el: HTMLElement) {
  const docs = docsInTreeOrder();
  const chosen = new Set(ui.codeDocIds.filter((id) => docs.some((d) => d.id === id)));
  const radio = (value: typeof ui.codeDocScope, label: string, title: string) =>
    h(
      'label',
      { class: 'view-item', title },
      h('input', {
        type: 'radio',
        name: 'code-doc-scope',
        checked: ui.codeDocScope === value,
        onChange: () =>
          setCodeDocScope({
            codeDocScope: value,
            // Choosing documents starts with the open one.
            ...(value === 'chosen' && !chosen.size && ui.selectedDocId ? { codeDocIds: [ui.selectedDocId] } : {}),
          }),
      }),
      h('span', { class: 'grow' }, label),
    );
  const list =
    ui.codeDocScope === 'chosen'
      ? h(
          'div',
          { class: 'filter-docs' },
          ...docs.map((d) => {
            const path = folderPath(d.folderId);
            return h(
              'label',
              { class: 'view-item', title: path ? `${path} / ${d.name}` : d.name },
              h('input', {
                type: 'checkbox',
                checked: chosen.has(d.id),
                onChange: (e: Event) => {
                  if ((e.target as HTMLInputElement).checked) chosen.add(d.id);
                  else chosen.delete(d.id);
                  setCodeDocScope({ codeDocIds: docs.filter((x) => chosen.has(x.id)).map((x) => x.id) });
                },
              }),
              h('span', { class: 'grow filter-doc-name' }, d.name),
            );
          }),
        )
      : null;
  const all =
    ui.codeDocScope === 'chosen' && docs.length > 1
      ? h(
          'div',
          { class: 'filter-docs-quick' },
          h('button', { type: 'button', class: 'btn small', onClick: () => setCodeDocScope({ codeDocIds: docs.map((d) => d.id) }) }, 'All'),
          h('button', { type: 'button', class: 'btn small', onClick: () => setCodeDocScope({ codeDocIds: [] }) }, 'None'),
        )
      : null;
  // Keep the list's scroll position when it is drawn again after ticking a document.
  const scrollTop = el.querySelector('.filter-docs')?.scrollTop ?? 0;
  const parts: (HTMLElement | null)[] = [
    h('div', { class: 'view-title' }, 'Coded in'),
    radio('all', 'All documents', 'Count coded segments in all documents'),
    radio('open', 'Open document', 'Count coded segments in the open document only (follows the document you open)'),
    radio('chosen', 'Chosen documents…', 'Count coded segments in the documents ticked below'),
    all,
    list,
    h(
      'label',
      { class: 'view-item', title: 'Hide codes without coded segments in these documents (their parent codes stay for context)' },
      h('input', { type: 'checkbox', checked: ui.codeOnlyCoded, onChange: (e: Event) => setCodeDocScope({ codeOnlyCoded: (e.target as HTMLInputElement).checked }) }),
      h('span', { class: 'grow' }, 'Only show coded codes'),
    ),
  ];
  el.replaceChildren(...parts.filter((x): x is HTMLElement => !!x));
  const listEl = el.querySelector('.filter-docs');
  if (listEl) listEl.scrollTop = scrollTop;
}
