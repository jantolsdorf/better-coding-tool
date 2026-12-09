// User actions in the comparison view: other coders, consolidation, and the column layout.

import { codePathParts } from '../model/codes';
import { removeExternal } from '../model/coders';
import { renameCoderInteractive as renameCoderByName } from './preferences';
import {
  acceptIntoConsolidated,
  applyConsolidation,
  clearDecision,
  decisionOf,
  isFromConsolidation,
  matchingItems,
  progress,
  rejectSegments,
  setActiveConsolidation,
  setDecisionNote,
  setDocDone,
  startConsolidation,
  type AcceptItem,
  type SourceSegment,
} from '../model/consolidation';
import { activeConsolidation } from '../model/layers';
import { commitUI, project, ui } from '../model/state';
import { comparedColumns, reorderedColumns } from '../model/table';
import type { Code, ColumnKey, Doc, ExternalCoding, Segment, TableColumn } from '../model/types';
import { occurrenceCSV } from '../model/formats/csv';
import { now, safeFileName } from '../model/util';
import { askText, confirmAction, toast } from '../view/feedback';
import { askApplyConsolidation, askConsolidationCoders, openConsolidationHistory } from '../view/consolidationDialogs';
import { undoChange } from './history';
import { downloadFile } from '../view/files';

// ---------- other coders ----------

/** Renames another coder (renaming to an existing name merges them, after asking). */
export function renameCoderInteractive(x: ExternalCoding) {
  return renameCoderByName(x.coderName);
}

export async function removeCoderInteractive(x: ExternalCoding) {
  const n = x.segments.length;
  const question = `${n ? `Their ${n} coded segment${n === 1 ? ' is' : 's are'} removed from this project. ` : ''}You can undo this.`;
  if (await confirmAction(question, { title: `Remove the coding of “${x.coderName}”?`, confirm: 'Remove coder', danger: true })) removeExternal(x.id);
}

/** Shows or hides a column next to the text (a coder's codes or memos, or the consolidated coding). */
export function setColumnVisible(key: ColumnKey, visible: boolean) {
  ui.hiddenColumns = ui.hiddenColumns.filter((k) => k !== key);
  if (!visible) ui.hiddenColumns.push(key);
  commitUI();
}

/** Master switch for all codes on screen: highlights, brackets and code cards. */
export function setCodesShown(shown: boolean) {
  ui.showCodes = shown;
  commitUI();
}

/** Whether coded passages are colored in the text, or only highlighted while their code is hovered. */
export function setTextColored(colored: boolean) {
  ui.colorText = colored;
  commitUI();
}

/** Master switch for all memos on screen: sticky notes, underlines and memo cards. */
export function setMemosShown(shown: boolean) {
  ui.showMemos = shown;
  commitUI();
}

// ---------- consolidation ----------

/**
 * Starts consolidation mode: asks whose codings to consolidate and into which coder (a new one,
 * named by the user, or an existing one) and shows it next to the text with the involved coders' columns.
 */
export async function startConsolidationInteractive() {
  const choice = await askConsolidationCoders();
  if (!choice) return;
  const { keys, target } = choice;
  const x = startConsolidation(keys, target);
  if (!x) return;
  ui.hiddenColumns = ui.hiddenColumns.filter((k) => !keys.includes(k) && k !== x.id);
  commitUI();
  toast(`Consolidating into “${x.coderName}”. Accept (＋) or reject (✕) each coder’s segments; new codes go into the consolidation.`, 6000);
}

/** Continues working on a consolidation (its column and the involved coders' columns are shown). */
export function resumeConsolidation(x: ExternalCoding) {
  const keys = x.consolidation?.coders.map((c) => c.key) ?? [];
  ui.hiddenColumns = ui.hiddenColumns.filter((k) => !keys.includes(k) && k !== x.id);
  setActiveConsolidation(x.id);
}

/** Leaves consolidation mode (the consolidation is kept and can be continued). */
export function stopConsolidation() {
  setActiveConsolidation(null);
}

export async function discardConsolidationInteractive(x: ExternalCoding) {
  const n = x.segments.length;
  const d = x.consolidation?.decisions.length ?? 0;
  const ok = await confirmAction(
    `${n ? `Its ${n} consolidated segment${n === 1 ? '' : 's'} and ` : ''}${d ? `the record of ${d} decision${d === 1 ? '' : 's'}` : 'its record'} are removed. The coders’ own codings are not changed. You can undo this.`,
    { title: `Discard “${x.coderName}”?`, confirm: 'Discard consolidation', danger: true },
  );
  if (!ok) return;
  if (ui.consolidationId === x.id) ui.consolidationId = null;
  removeExternal(x.id);
}

/** Marks the open document as done (or not) in the active consolidation. */
export function setDocDoneInteractive(doc: Doc, done: boolean) {
  setDocDone(doc.id, done);
  if (done) {
    const p = activeConsolidation() && progress(activeConsolidation()!, doc.id);
    toast(p?.pending ? `Marked as done, with ${p.pending} segment${p.pending === 1 ? '' : 's'} still undecided.` : 'Marked as done.');
  }
}

/** A segment of a coder's column, with its code identified by path in that coder's codebook. */
function source(col: TableColumn, seg: Segment, code: Code): SourceSegment {
  return { coderKey: col.key, coderName: col.name, seg, path: codePathParts(code, col.codes) };
}

function acceptItem(col: TableColumn, seg: Segment, code: Code): AcceptItem {
  const src = source(col, seg, code);
  return { seg, path: src.path, color: code.color, guid: code.guid, source: col.name, from: [src] };
}

export function acceptSegment(col: TableColumn, seg: Segment, code: Code) {
  acceptIntoConsolidated([acceptItem(col, seg, code)]);
}

/** Rejects a coder's segment (it is not added); the toast offers to add a note why. */
export function rejectSegment(col: TableColumn, seg: Segment, code: Code) {
  rejectSegments([source(col, seg, code)]);
  toast(`Rejected “${code.name}” of ${col.name}.`, 5000, {
    label: 'Add note',
    run: async () => {
      const x = activeConsolidation();
      const d = decisionOf(col.key, seg.id);
      if (!x || !d) return;
      const note = await askText({ title: 'Why was it rejected?', label: 'Note (kept in the consolidation history)', initial: d.note ?? '', okLabel: 'Save note' });
      if (note !== undefined) setDecisionNote(x, d.id, note);
    },
  });
}

/** Makes a segment undecided again. */
export function undoDecision(col: TableColumn, seg: Segment) {
  clearDecision(col.key, seg.id);
}

/** Accepts all of a coder's undecided segments in a document into the consolidation. */
export function acceptAllSegments(col: TableColumn, segs: Segment[], codes: Map<string, Code>) {
  const items = segs.flatMap((seg) => {
    const code = codes.get(seg.codeId);
    return code && !decisionOf(col.key, seg.id) && !isFromConsolidation(seg) ? [acceptItem(col, seg, code)] : [];
  });
  const n = items.length ? acceptIntoConsolidated(items) : 0;
  toast(items.length ? `Accepted ${items.length} segment${items.length === 1 ? '' : 's'} from ${col.name}${n < items.length ? ` (${items.length - n} already covered)` : ''}.` : `All of ${col.name}’s segments here are decided.`);
}

/**
 * Accepts every passage on which all shown involved coders agree (same code on the same lines)
 * into the consolidation. Hiding a column leaves that coder out of the comparison.
 */
export function acceptMatchingSegments(doc: Doc) {
  const cols = comparedColumns();
  if (cols.length < 2) {
    toast('Show at least two of the involved coders’ columns (View ▾) to find the codes they agree on.', 4500);
    return;
  }
  const items = matchingItems(doc, cols).filter((i) => i.from.some((f) => !isFromConsolidation(f.seg) && decisionOf(f.coderKey, f.seg.id)?.status !== 'accepted'));
  const n = items.length ? acceptIntoConsolidated(items) : 0;
  const names = cols.map((c) => c.name).join(', ');
  if (items.length) toast(`Accepted ${items.length} passage${items.length === 1 ? '' : 's'} on which ${names} agree${n < items.length ? ` (${items.length - n} already covered)` : ''}.`, 4500);
  else if (matchingItems(doc, cols).length) toast('All matching passages are already accepted.');
  else toast(`${names} do not have the same code on the same lines anywhere in this document.`, 4500);
}

/** Gives the consolidated coding to coders (asks to whom, how, and for which documents). */
export async function applyConsolidationInteractive(x: ExternalCoding) {
  const choice = await askApplyConsolidation(x);
  if (!choice) return;
  const res = applyConsolidation(x, choice.targets, choice.docIds, choice.mode);
  // Kept previous codings are for reference; new ones start hidden so they do not crowd the table.
  for (const r of res) {
    const kept = r.created && project.externalCodings.find((e) => e.coderName === r.keptAs);
    if (kept) ui.hiddenColumns.push(kept.id);
  }
  commitUI();
  const docs = `${choice.docIds.length} document${choice.docIds.length === 1 ? '' : 's'}`;
  const kept = res.filter((r) => r.keptAs).map((r) => `“${r.keptAs}”`);
  toast(
    `${choice.mode === 'replace' ? 'Replaced' : 'Added to'} the coding of ${res.map((r) => r.name).join(', ')} in ${docs}.` +
      (kept.length ? ` Previous coding kept as ${kept.join(', ')}.` : ''),
    6000,
    { label: 'Undo', run: () => undoChange() },
  );
}

export function showConsolidationHistory(x: ExternalCoding) {
  openConsolidationHistory(x);
}

// ---------- column layout ----------

/** Moves a column (a coder column or the text column) directly before or after another. */
export function moveColumn(key: ColumnKey, target: ColumnKey, after: boolean) {
  const order = reorderedColumns(key, target, after);
  if (!order) return;
  ui.columnOrder = order;
  commitUI();
}

/** Sets a coder column's width in px (null = default width). */
export function setColumnWidth(key: ColumnKey, width: number | null) {
  if (width) ui.columnWidths[key] = Math.round(width);
  else delete ui.columnWidths[key];
  commitUI();
}

/** Sets the text column's width in px (null = automatic). */
export function setTextWidth(width: number | null) {
  ui.textWidth = width && Math.round(width);
  commitUI();
}

/** Shows or hides the list of coded segments next to the document. */
export function setSegmentListShown(shown: boolean) {
  ui.segmentsHidden = !shown;
  commitUI();
}

/** Code occurrence per document and coder (see the code occurrence dialog) as CSV. */
export function exportOccurrenceCSV(docs: Doc[], cols: TableColumn[]) {
  if (!docs.length || cols.length < 2) return toast('Choose at least two coders and a document.');
  const what = docs.length === 1 ? safeFileName(docs[0].name.replace(/\.txt$/i, '')) : 'all-documents';
  downloadFile(`code-occurrence-${what}-${now().slice(0, 10)}.csv`, occurrenceCSV(docs, cols), 'text/csv');
}
