// Dialogs of consolidation: whose codings to consolidate, giving the result to coders, and the
// history of decisions (consolidation.ts).

import './consolidationDialogs.css';
import { coderNameFree, consolidatableCoders, consolidationTargets, defaultConsolidationName, decisionRows, type ConsolidationTarget, involvedName, outcomeOf, progress, setDecisionNote, applyTargets } from '../model/consolidation';
import { getDoc } from '../model/documents';
import { toCSV } from '../model/formats/csv';
import { lineLabel } from '../model/lines';
import { project, ui } from '../model/state';
import { comparedColumns } from '../model/table';
import type { Application, ExternalCoding } from '../model/types';
import { now, safeFileName } from '../model/util';
import { h } from './dom';
import { askText } from './feedback';
import { downloadFile } from './files';
import { currentDocument } from './windows';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A modal with a title, body and Cancel/OK buttons; `ok` returns the result (undefined keeps it open). */
function modal<T>(
  cls: string,
  title: string,
  body: Node[],
  okLabel: string,
  ok: () => T | undefined,
  okBtn = h('button', { class: 'btn primary' }, okLabel),
  cancel = true,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    let result: T | undefined;
    const dlg = h('dialog', { class: `modal ${cls}` });
    const close = () => dlg.close();
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    okBtn.addEventListener('click', () => {
      result = ok();
      if (result !== undefined) close();
    });
    dlg.append(
      h(
        'div',
        { class: 'modal-inner' },
        h('div', { class: 'modal-head' }, h('strong', { class: 'grow' }, title)),
        h('div', { class: 'modal-body' }, ...body),
        h('div', { class: 'modal-foot' }, h('span', { class: 'grow' }), cancel ? h('button', { class: 'btn', onClick: close }, 'Cancel') : null, okBtn),
      ),
    );
    currentDocument().body.append(dlg);
    dlg.showModal();
    okBtn.focus();
  });
}

/**
 * Asks whose codings to consolidate (column keys; the coders shown next to the text are ticked) and
 * where the consolidated codes go: a new coder (named here) or an existing other coder.
 */
export function askConsolidationCoders(): Promise<{ keys: string[]; target: ConsolidationTarget } | undefined> {
  const shown = new Set(comparedColumns().map((c) => c.key));
  const coders = consolidatableCoders();
  const targets = consolidationTargets();
  const boxes = coders.map((c) => h('input', { type: 'checkbox', checked: shown.has(c.key) }));
  const start = h('button', { class: 'btn primary' }, 'Start consolidation');
  const hint = h('p', { class: 'muted cons-name' });

  const asNew = h('input', { type: 'radio', name: 'cons-target', checked: true });
  const asExisting = h('input', { type: 'radio', name: 'cons-target', disabled: !targets.length });
  const nameInput = h('input', { type: 'text', class: 'field', placeholder: 'Name of the new coder', spellcheck: 'false' });
  let nameEdited = false;
  const pick = h(
    'select',
    { class: 'field', disabled: !targets.length },
    ...targets.map((x) => h('option', { value: x.id }, x.consolidation ? `${x.coderName} (consolidation)` : x.coderName)),
  );
  const chosen = () => coders.filter((c, i) => boxes[i].checked && !(asExisting.checked && c.key === pick.value));
  const update = () => {
    // The target coder cannot also be one of the coders being consolidated.
    coders.forEach((c, i) => (boxes[i].disabled = asExisting.checked && c.key === pick.value));
    if (!nameEdited) nameInput.value = defaultConsolidationName(chosen().map((c) => c.name));
    nameInput.disabled = !asNew.checked;
    pick.disabled = !asExisting.checked;
    const name = nameInput.value.trim();
    const target = targets.find((x) => x.id === pick.value);
    let problem = '';
    if (!chosen().length) problem = 'Choose at least one coder to consolidate.';
    else if (asNew.checked && !name) problem = 'Give the new coder a name.';
    else if (asNew.checked && !coderNameFree(name)) problem = `There is already a coder “${name}”: choose another name, or pick that coder as existing coder.`;
    start.disabled = !!problem;
    hint.textContent =
      problem ||
      (asNew.checked
        ? `Creates the coder “${name}” with its own codebook.`
        : target?.consolidation
          ? `Continues “${target.coderName}”: its codes and earlier decisions are kept.`
          : `Consolidated codes go into “${target?.coderName}”; their current codes and segments stay as the starting point.`);
  };
  nameInput.addEventListener('input', () => {
    nameEdited = true;
    update();
  });
  for (const el of [...boxes, asNew, asExisting, pick]) el.addEventListener('change', update);
  update();
  return modal(
    'cons-dialog',
    'Start consolidation',
    [
      h(
        'p',
        { class: 'muted' },
        'Accept or reject each segment of the chosen coders; every decision is recorded. The coders’ own codings are not changed until you apply the result to them.',
      ),
      h('div', { class: 'label' }, h('strong', {}, '1. Whose coding to consolidate')),
      ...coders.map((c, i) =>
        h('label', { class: 'check-row' }, boxes[i], h('span', { class: 'grow' }, c.name, c.key === 'me' ? h('span', { class: 'muted' }, ' (you)') : null), h('span', { class: 'muted' }, plural(c.segments.length, 'segment'))),
      ),
      h('div', { class: 'label' }, h('strong', {}, '2. Store the consolidated codes in')),
      h('label', { class: 'check-row' }, asNew, h('span', {}, 'A new coder'), nameInput),
      h(
        'label',
        { class: 'check-row', title: targets.length ? '' : 'There are no other coders in this project yet' },
        asExisting,
        h('span', {}, 'An existing coder'),
        pick,
      ),
      hint,
    ],
    'Start consolidation',
    () => {
      const keys = chosen().map((c) => c.key);
      if (!keys.length || start.disabled) return undefined;
      const target: ConsolidationTarget = asNew.checked ? { kind: 'new', name: nameInput.value.trim() } : { kind: 'existing', id: pick.value };
      return { keys, target };
    },
    start,
  );
}

export interface ApplyChoice {
  targets: string[];
  mode: Application['mode'];
  docIds: string[];
}

/** Asks to whom the consolidated coding goes, how (replace or add), and for which documents. */
export function askApplyConsolidation(x: ExternalCoding): Promise<ApplyChoice | undefined> {
  const info = x.consolidation!;
  const involved = new Set(info.coders.map((c) => c.key));
  const targets = applyTargets();
  const boxes = targets.map((t) => h('input', { type: 'checkbox', checked: involved.has(t.key) }));
  const withCoding = [...new Set(x.segments.map((s) => s.docId))].filter((id) => getDoc(id));
  const done = info.done.filter((id) => getDoc(id));
  const open = ui.selectedDocId && getDoc(ui.selectedDocId) ? ui.selectedDocId : null;
  const docChoices: [string, string, string[]][] = [
    ['done', `Documents marked done (${done.length})`, done],
    ['all', `All documents with consolidated coding (${withCoding.length})`, withCoding],
    ...(open ? ([['open', `Only the open document (${getDoc(open)!.name})`, [open]]] as [string, string, string[]][]) : []),
  ];
  const docSelect = h('select', { class: 'field' }, ...docChoices.map(([v, label]) => h('option', { value: v }, label)));
  docSelect.value = done.length ? 'done' : 'all';
  const modeReplace = h('input', { type: 'radio', name: 'cons-mode', checked: true });
  const modeAdd = h('input', { type: 'radio', name: 'cons-mode' });
  const summary = h('p', { class: 'muted' });
  const ok = h('button', { class: 'btn primary' }, 'Apply');
  const docIds = () => docChoices.find(([v]) => v === docSelect.value)?.[2] ?? [];
  const update = () => {
    const chosen = targets.filter((_, i) => boxes[i].checked);
    const ids = docIds();
    ok.disabled = !chosen.length || !ids.length;
    summary.textContent = !chosen.length
      ? 'Choose at least one coder.'
      : !ids.length
        ? 'No documents to apply.'
        : modeReplace.checked
          ? `The coding of ${chosen.map((c) => c.name).join(', ')} in ${plural(ids.length, 'document')} is replaced by the consolidated coding. Their previous coding is kept as “NAME (before consolidation)”.`
          : `The consolidated coding of ${plural(ids.length, 'document')} is added to the coding of ${chosen.map((c) => c.name).join(', ')} (overlapping segments of the same code are joined).`;
  };
  [...boxes, modeReplace, modeAdd, docSelect].forEach((el) => el.addEventListener('change', update));
  update();
  return modal(
    'cons-dialog',
    `Apply “${x.coderName}”`,
    [
      h('div', { class: 'label' }, 'To'),
      ...targets.map((t, i) => h('label', { class: 'check-row' }, boxes[i], h('span', { class: 'grow' }, t.name, t.key === 'me' ? h('span', { class: 'muted' }, ' (you)') : null))),
      h('div', { class: 'label' }, 'How'),
      h('label', { class: 'check-row' }, modeReplace, h('span', {}, 'Replace their coding of these documents (previous coding is kept)')),
      h('label', { class: 'check-row' }, modeAdd, h('span', {}, 'Add to their coding')),
      h('div', { class: 'label' }, 'Documents'),
      docSelect,
      summary,
    ],
    'Apply',
    () => {
      const chosen = targets.filter((_, i) => boxes[i].checked).map((t) => t.key);
      const ids = docIds();
      return chosen.length && ids.length ? { targets: chosen, mode: modeReplace.checked ? 'replace' : 'add', docIds: ids } : undefined;
    },
    ok,
  );
}

const OUTCOME_LABEL = {
  accepted: '✓ accepted',
  changed: '✓ accepted, changed',
  removed: '✓ accepted, later removed',
  rejected: '✕ rejected',
} as const;

/** The decisions of a consolidation, filterable, with notes that can be edited, and CSV export. */
export function openConsolidationHistory(x: ExternalCoding) {
  const info = x.consolidation!;
  const docFilter = h('select', { class: 'field' }, h('option', { value: '' }, 'All documents'), ...project.docs.filter((d) => info.decisions.some((e) => e.docId === d.id)).map((d) => h('option', { value: d.id }, d.name)));
  if (ui.selectedDocId && info.decisions.some((e) => e.docId === ui.selectedDocId)) docFilter.value = ui.selectedDocId;
  const statusFilter = h(
    'select',
    { class: 'field' },
    h('option', { value: '' }, 'All decisions'),
    ...Object.entries(OUTCOME_LABEL).map(([v, label]) => h('option', { value: v }, label)),
  );
  const table = h('div', { class: 'cons-history' });
  const stats = h('p', { class: 'muted' });
  const render = () => {
    const p = progress(x, docFilter.value || undefined);
    stats.textContent = `Involved: ${info.coders.map(involvedName).join(', ')} · ${p.accepted} accepted · ${p.rejected} rejected · ${p.pending} undecided${docFilter.value ? '' : ` · ${plural(info.done.length, 'document')} marked done`}`;
    const rows = [...info.decisions]
      .filter((d) => !docFilter.value || d.docId === docFilter.value)
      .map((d) => ({ d, outcome: outcomeOf(x, d) }))
      .filter((r) => !statusFilter.value || r.outcome === statusFilter.value)
      .sort((a, b) => b.d.at.localeCompare(a.d.at));
    const parts: (Node | null)[] = [
      h('div', { class: 'cons-row head' }, ...['Document', 'Lines', 'Coder', 'Code', 'Decision', 'Note', 'When'].map((t) => h('span', {}, t))),
      ...rows.map(({ d, outcome }) => {
        const doc = getDoc(d.docId);
        const note = h('button', { class: 'cons-note', title: 'Edit the note' }, d.note || '＋ note');
        note.addEventListener('click', async () => {
          const text = await askText({ title: 'Note on this decision', label: `${d.codePath.join(' > ')} · ${d.coderName}`, initial: d.note ?? '', okLabel: 'Save note' });
          if (text === undefined) return;
          setDecisionNote(x, d.id, text);
          render();
        });
        return h(
          'div',
          { class: `cons-row ${outcome}`, title: doc ? doc.content.slice(d.start, d.end).slice(0, 300) : '' },
          h('span', {}, doc?.name ?? '(removed)'),
          h('span', {}, doc ? lineLabel(doc, d.start, d.end) : ''),
          h('span', {}, d.coderName),
          h('span', {}, d.codePath.join(' > ')),
          h('span', { class: 'cons-outcome' }, OUTCOME_LABEL[outcome]),
          note,
          h('span', { class: 'muted', title: `by ${d.by}` }, new Date(d.at).toLocaleString()),
        );
      }),
      rows.length ? null : h('p', { class: 'muted' }, 'No decisions yet.'),
      info.applied.length ? h('div', { class: 'label' }, 'Applied') : null,
      ...info.applied.map((a) =>
        h(
          'p',
          { class: 'muted' },
          `${new Date(a.at).toLocaleString()}: ${a.mode === 'replace' ? 'replaced the coding of' : 'added to the coding of'} ${a.to} in ${plural(a.docIds.length, 'document')}${a.keptAs ? ` (previous coding kept as “${a.keptAs}”)` : ''} · by ${a.by}`,
        ),
      ),
    ];
    table.replaceChildren(...parts.filter((x): x is Node => !!x));
  };
  docFilter.addEventListener('change', render);
  statusFilter.addEventListener('change', render);
  render();
  const exportBtn = h('button', { class: 'btn' }, 'Export CSV');
  exportBtn.addEventListener('click', () => downloadFile(`${safeFileName(x.coderName)}-decisions-${now().slice(0, 10)}.csv`, toCSV(decisionRows(x)), 'text/csv'));
  void modal('cons-dialog wide', `History of “${x.coderName}”`, [h('div', { class: 'cons-filters' }, docFilter, statusFilter, exportBtn), stats, table], 'Close', () => true, undefined, false);
}
