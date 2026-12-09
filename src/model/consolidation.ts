// Consolidation: an agreed coding built from the codings of chosen coders (you and/or other
// coders). It is a coder of its own ("Consolidated Anna, Ben") with its own codebook; segments of
// the involved coders are accepted into it or rejected, and every decision is recorded. When done,
// the consolidated coding can be given to coders: replacing their coding of some documents (their
// previous coding is kept as another coder) or added to it.

import { codeInCodebook, codePathParts, findCodeByPath } from './codes';
import { getDoc } from './documents';
import { lineLabel, lineSpan } from './lines';
import { activeConsolidation, consolidations } from './layers';
import { addOrMerge } from './segmentOps';
import { commit, project, ui } from './state';
import { MINE_KEY } from './table';
import type { Application, Code, ConsolidationInfo, Decision, Doc, ExternalCoding, Segment, TableColumn } from './types';
import { now, uid } from './util';

/** A coder's coding that can be consolidated or receive a consolidation: you or another (non-consolidation) coder. */
export interface CoderCoding {
  key: string;
  name: string;
  codes: Code[];
  segments: Segment[];
}

/** You and the other coders (not consolidations), whose codings can be consolidated. */
export function consolidatableCoders(): CoderCoding[] {
  return [
    { key: MINE_KEY, name: project.coderName || 'You', codes: project.codes, segments: project.segments },
    ...project.externalCodings
      .filter((x) => !x.consolidation)
      .map((x) => ({ key: x.id, name: x.coderName, codes: x.codes, segments: x.segments })),
  ];
}

/** A coder by column key (their current name), if they still exist. */
export const coderByKey = (key: string): CoderCoding | undefined => consolidatableCoders().find((c) => c.key === key);

/** The current name of an involved coder (the name at the start if they were removed). */
export const involvedName = (c: { key: string; name: string }) => coderByKey(c.key)?.name ?? c.name;

/** A name not used by any coder yet, e.g. "Consolidated Anna, Ben (2)". */
function freeCoderName(base: string): string {
  const used = new Set([project.coderName, ...project.externalCodings.map((x) => x.coderName)]);
  let name = base;
  for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
  return name;
}

/** Where consolidated codes go: a new coder with this name, or an existing other coder (by id). */
export type ConsolidationTarget = { kind: 'new'; name: string } | { kind: 'existing'; id: string };

/** The default name of a new consolidation coder, e.g. “Consolidated Anna, Ben”. */
export const defaultConsolidationName = (names: string[]) => freeCoderName(`Consolidated ${names.join(', ')}`);

/** Whether a new coder may get this name (no coder has it yet). */
export const coderNameFree = (name: string) => freeCoderName(name.trim()) === name.trim();

/** The coders consolidated codes can go into: other coders and earlier consolidations (not you). */
export const consolidationTargets = () => project.externalCodings;

/**
 * Starts consolidating the codings of the coders with these column keys into the target: a new
 * coder (empty, with its own codebook), or an existing coder, whose codes and segments stay as the
 * starting point (an earlier consolidation also keeps its decisions). Makes it the active one.
 */
export function startConsolidation(coderKeys: string[], target: ConsolidationTarget = { kind: 'new', name: '' }): ExternalCoding | undefined {
  const coders = coderKeys.map(coderByKey).filter((c): c is CoderCoding => !!c && !(target.kind === 'existing' && c.key === target.id));
  if (!coders.length) return undefined;
  const involved = coders.map((c) => ({ key: c.key, name: c.name }));
  let x: ExternalCoding | undefined;
  if (target.kind === 'existing') {
    x = project.externalCodings.find((e) => e.id === target.id);
    if (!x) return undefined;
    if (x.consolidation) {
      const known = new Set(x.consolidation.coders.map((c) => c.key));
      x.consolidation.coders.push(...involved.filter((c) => !known.has(c.key)));
    } else x.consolidation = { coders: involved, done: [], decisions: [], applied: [], createdAt: now() };
  } else {
    x = {
      id: uid('x'),
      coderName: freeCoderName(target.name.trim() || `Consolidated ${coders.map((c) => c.name).join(', ')}`),
      codes: [],
      segments: [],
      memos: [],
      importedAt: now(),
      consolidation: { coders: involved, done: [], decisions: [], applied: [], createdAt: now() },
    };
    project.externalCodings.push(x);
  }
  ui.consolidationId = x.id;
  ui.codeTarget = 'consolidated';
  commit();
  return x;
}

/** Continues working on a consolidation (or stops consolidation mode with null). */
export function setActiveConsolidation(id: string | null) {
  ui.consolidationId = id;
  ui.codeTarget = id ? 'consolidated' : 'mine';
  commit();
}

/** Whether the active consolidation has this document marked as done. */
export const isDocDone = (docId: string, x = activeConsolidation()) => !!x?.consolidation?.done.includes(docId);

export function setDocDone(docId: string, done: boolean, x = activeConsolidation()) {
  const info = x?.consolidation;
  if (!info) return;
  info.done = info.done.filter((id) => id !== docId);
  if (done) info.done.push(docId);
  commit();
}

/** Whether the active consolidation already covers this passage with the code at this path. */
export function isConsolidated(seg: Segment, path: string[], x = activeConsolidation()): boolean {
  const code = x && findCodeByPath(path, x.codes);
  return !!code && x!.segments.some((s) => s.docId === seg.docId && s.codeId === code.id && s.start <= seg.start && s.end >= seg.end);
}

// ---------- decisions ----------

/** One coded segment of an involved coder, with its code identified by path in their codebook. */
export interface SourceSegment {
  coderKey: string;
  coderName: string;
  seg: Segment;
  path: string[];
}

/** Whether a coder's segment came from this consolidation (it was applied to them): nothing to decide. */
export const isFromConsolidation = (seg: Segment, x = activeConsolidation()) => !!x && seg.source === x.coderName;

/** The latest decision on a coder's segment in the active consolidation, if any. */
export function decisionOf(coderKey: string, segId: string, x = activeConsolidation()): Decision | undefined {
  return x?.consolidation?.decisions.find((d) => d.coderKey === coderKey && d.segmentId === segId);
}

/** Records a decision (replacing an earlier one on the same segment). Does not commit. */
function record(info: ConsolidationInfo, src: SourceSegment, status: Decision['status'], note?: string) {
  info.decisions = info.decisions.filter((d) => !(d.coderKey === src.coderKey && d.segmentId === src.seg.id));
  info.decisions.push({
    id: uid('dc'),
    coderKey: src.coderKey,
    coderName: src.coderName,
    segmentId: src.seg.id,
    docId: src.seg.docId,
    start: src.seg.start,
    end: src.seg.end,
    codePath: src.path,
    status,
    note: note?.trim() || undefined,
    by: project.coderName || 'You',
    at: now(),
  });
}

export interface AcceptItem {
  /** The passage to add to the consolidated coding. */
  seg: Segment;
  /** The code's path in the coder's own codebook, matched against the consolidation's codebook. */
  path: string[];
  color: string;
  /** The code's GUID, so the consolidation's code keeps the same identity. */
  guid?: string;
  source: string;
  /** The coders' segments this accepts (each gets an "accepted" decision). */
  from: SourceSegment[];
}

/** Copies segments into the active consolidation, matching codes by path, and records them as accepted. Returns how many changed it. */
export function acceptIntoConsolidated(items: AcceptItem[]) {
  const x = activeConsolidation();
  if (!x?.consolidation) return 0;
  let changed = 0;
  for (const { seg, path, color, guid, source, from } of items) {
    const doc = getDoc(seg.docId);
    if (!doc) continue;
    const code = consolidationCode(x, path, color, guid);
    if (addOrMerge(x.segments, doc, seg.start, seg.end, code.id, source, project.coderName || undefined) !== 'contained') changed++;
    for (const src of from) record(x.consolidation, src, 'accepted');
  }
  commit();
  return changed;
}

/** The consolidation's code at a path, created if missing (taking the GUID of the code it comes from, if free). */
function consolidationCode(x: ExternalCoding, path: string[], color: string, guid?: string): Code {
  const existed = findCodeByPath(path, x.codes);
  const code = existed ?? codeInCodebook(x.codes, path, color);
  if (!existed && guid && !x.codes.some((c) => c.guid === guid)) code.guid = guid;
  return code;
}

/** Records segments as rejected (they are not added to the consolidated coding). */
export function rejectSegments(srcs: SourceSegment[], note?: string) {
  const info = activeConsolidation()?.consolidation;
  if (!info) return;
  for (const src of srcs) record(info, src, 'rejected', note);
  commit();
}

/** Takes back the decision on a segment (it is pending again; an accepted passage stays in the consolidated coding). */
export function clearDecision(coderKey: string, segId: string) {
  const info = activeConsolidation()?.consolidation;
  if (!info) return;
  info.decisions = info.decisions.filter((d) => !(d.coderKey === coderKey && d.segmentId === segId));
  commit();
}

export function setDecisionNote(x: ExternalCoding, decisionId: string, note: string) {
  const d = x.consolidation?.decisions.find((e) => e.id === decisionId);
  if (!d) return;
  d.note = note.trim() || undefined;
  commit();
}

/**
 * How an accepted segment ended up in the consolidated coding: as accepted (same code on the
 * same lines), changed (the code on other, overlapping lines), or removed again.
 */
export function outcomeOf(x: ExternalCoding, d: Decision): 'accepted' | 'changed' | 'removed' | 'rejected' {
  if (d.status === 'rejected') return 'rejected';
  const doc = getDoc(d.docId);
  const code = findCodeByPath(d.codePath, x.codes);
  if (!doc || !code) return 'removed';
  const overlapping = x.segments.filter((s) => s.docId === d.docId && s.codeId === code.id && s.start < d.end && d.start < s.end);
  if (!overlapping.length) return 'removed';
  const [a, b] = lineSpan(doc, d.start, d.end);
  return overlapping.some((s) => {
    const [c, e] = lineSpan(doc, s.start, s.end);
    return a === c && b === e;
  })
    ? 'accepted'
    : 'changed';
}

/**
 * Decisions in a document (or all documents): how many segments were accepted and rejected (also
 * if the coder's coding was replaced since), and how many of the involved coders' current
 * segments are still undecided.
 */
export function progress(x: ExternalCoding, docId?: string): { accepted: number; rejected: number; pending: number } {
  const info = x.consolidation!;
  const decisions = info.decisions.filter((d) => !docId || d.docId === docId);
  const out = {
    accepted: decisions.filter((d) => d.status === 'accepted').length,
    rejected: decisions.filter((d) => d.status === 'rejected').length,
    pending: 0,
  };
  for (const c of info.coders) {
    const coder = coderByKey(c.key);
    if (!coder) continue;
    const codes = new Set(coder.codes.map((k) => k.id));
    for (const s of coder.segments) {
      if ((docId && s.docId !== docId) || !codes.has(s.codeId) || isFromConsolidation(s, x)) continue;
      if (!info.decisions.some((e) => e.coderKey === c.key && e.segmentId === s.id)) out.pending++;
    }
  }
  return out;
}

// ---------- giving the consolidated coding to coders ----------

/** The codings that can receive a consolidation: you and other coders, not consolidations. */
export const applyTargets = consolidatableCoders;

/**
 * Gives the consolidated coding of `docIds` to the coders with these keys: 'replace' replaces
 * their coding of those documents (their previous coding is kept as "NAME (before
 * consolidation)"), 'add' adds it to theirs. Codes are matched by GUID, then by path (missing
 * ones are created). Returns, per coder, the name their previous coding is kept under.
 */
export function applyConsolidation(x: ExternalCoding, targetKeys: string[], docIds: string[], mode: Application['mode']) {
  const info = x.consolidation;
  if (!info) return [];
  const docs = new Set(docIds);
  const segs = x.segments.filter((s) => docs.has(s.docId));
  const results: { name: string; keptAs?: string; created?: boolean }[] = [];
  for (const key of targetKeys) {
    const target = coderByKey(key);
    if (!target) continue;
    let kept: { name: string; created: boolean } | undefined;
    if (mode === 'replace') {
      kept = keepPrevious(target, docs);
      const keep = target.segments.filter((s) => !docs.has(s.docId));
      setSegments(key, keep);
      target.segments = keep;
    }
    for (const s of segs) {
      const code = x.codes.find((c) => c.id === s.codeId);
      const doc = getDoc(s.docId);
      if (!code || !doc) continue;
      const mapped = codeFor(target.codes, code, x.codes);
      addOrMerge(target.segments, doc, s.start, s.end, mapped.id, x.coderName, s.author);
    }
    info.applied.push({ to: target.name, mode, docIds: [...docs], keptAs: kept?.name, by: project.coderName || 'You', at: now() });
    results.push({ name: target.name, keptAs: kept?.name, created: kept?.created });
  }
  commit();
  return results;
}

/** Replaces a coder's segment list (yours or another coder's). */
function setSegments(key: string, segments: Segment[]) {
  if (key === MINE_KEY) project.segments = segments;
  else {
    const x = project.externalCodings.find((c) => c.id === key);
    if (x) x.segments = segments;
  }
}

/** The code in `codes` for a code of another codebook: same GUID, else same path (created if missing). */
function codeFor(codes: Code[], code: Code, from: Code[]): Code {
  const byGuid = code.guid ? codes.find((c) => c.guid === code.guid) : undefined;
  if (byGuid) return byGuid;
  const path = codePathParts(code, from);
  const existed = findCodeByPath(path, codes);
  const created = existed ?? codeInCodebook(codes, path, code.color);
  if (!existed && code.guid && !codes.some((c) => c.guid === code.guid)) created.guid = code.guid;
  return created;
}

/** Keeps a coder's coding of `docs` as "NAME (before consolidation)" (one such coder collects all documents). */
function keepPrevious(target: CoderCoding, docs: Set<string>): { name: string; created: boolean } | undefined {
  const old = target.segments.filter((s) => docs.has(s.docId));
  if (!old.length) return undefined;
  const name = `${target.name} (before consolidation)`;
  let before = project.externalCodings.find((x) => x.coderName === name && !x.consolidation);
  const created = !before;
  if (!before) {
    before = { id: uid('x'), coderName: name, codes: [], segments: [], memos: [], importedAt: now() };
    project.externalCodings.push(before);
  }
  // Every code the kept segments may refer to, including ones created since last time.
  const known = new Set(before.codes.map((c) => c.id));
  before.codes.push(...target.codes.filter((c) => !known.has(c.id)).map((c) => ({ ...c })));
  before.segments = [...before.segments.filter((s) => !docs.has(s.docId)), ...old];
  before.importedAt = now();
  return { name, created };
}

/** The consolidations a document is part of (has consolidated coding or is marked done). */
export const consolidationsOfDoc = (docId: string) =>
  consolidations().filter((x) => x.consolidation!.done.includes(docId) || x.segments.some((s) => s.docId === docId));

/** The decision history as CSV rows (one per decision), for the record. */
export function decisionRows(x: ExternalCoding): (string | number)[][] {
  const rows: (string | number)[][] = [['document', 'lines', 'coder', 'code', 'decision', 'outcome', 'note', 'decided_by', 'decided_at', 'text']];
  for (const d of [...(x.consolidation?.decisions ?? [])].sort((a, b) => a.at.localeCompare(b.at))) {
    const doc = getDoc(d.docId);
    rows.push([
      doc?.name ?? '(removed document)',
      doc ? lineLabel(doc, d.start, d.end) : '',
      d.coderName,
      d.codePath.join(' > '),
      d.status,
      outcomeOf(x, d),
      d.note ?? '',
      d.by,
      d.at,
      doc ? doc.content.slice(d.start, d.end) : '',
    ]);
  }
  return rows;
}

// ---------- agreement between coders ----------

/**
 * How a segment relates to another coder column: 'match' when that column has the same code on
 * the same lines (on overlapping text), 'boundary' when it has the code on an overlapping passage
 * but on other lines, 'missing' when it does not have the code there at all.
 */
export type Agreement = 'match' | 'boundary' | 'missing';

export interface SegmentAgreement {
  /** The worst relation to any other column: a segment only matches if every column agrees. */
  status: Agreement;
  others: { name: string; status: Agreement; lines?: string; seg?: Segment }[];
}

/** Identifies a segment within a column (coders who imported the same project share segment ids). */
export const segmentKey = (col: TableColumn, s: Segment) => `${col.key}:${s.id}`;

interface Entry {
  seg: Segment;
  code: Code;
  path: string;
  lines: [number, number];
}

/** A column's segments in a document with their code path (case-insensitive) and lines. */
function entriesOf(doc: Doc, col: TableColumn): Entry[] {
  const codes = new Map(col.codes.map((c) => [c.id, c]));
  return col.segments.flatMap((seg) => {
    const code = seg.docId === doc.id ? codes.get(seg.codeId) : undefined;
    // Picture regions are not compared yet.
    if (!code || seg.rect) return [];
    const path = codePathParts(code, col.codes).map((p) => p.trim().toLowerCase()).join('>');
    return [{ seg, code, path, lines: lineSpan(doc, seg.start, seg.end) }];
  });
}

/**
 * Compares the coder columns (at least two) of a document: for every segment, whether all other
 * columns have the same code on the same lines. Keys are `segmentKey`s.
 */
export function compareCodings(doc: Doc, cols: TableColumn[]): Map<string, SegmentAgreement> {
  const out = new Map<string, SegmentAgreement>();
  if (cols.length < 2) return out;
  const entries = cols.map((c) => entriesOf(doc, c));
  cols.forEach((col, i) => {
    for (const e of entries[i]) {
      const others = cols.flatMap((other, j): SegmentAgreement['others'] => {
        if (j === i) return [];
        const same = entries[j].filter((o) => o.path === e.path && o.seg.start < e.seg.end && e.seg.start < o.seg.end);
        const exact = same.find((o) => o.lines[0] === e.lines[0] && o.lines[1] === e.lines[1]);
        if (exact) return [{ name: other.name, status: 'match', seg: exact.seg }];
        if (same.length) return [{ name: other.name, status: 'boundary', lines: lineLabel(doc, same[0].seg.start, same[0].seg.end) }];
        return [{ name: other.name, status: 'missing' }];
      });
      const worst = (a: Agreement) => others.some((o) => o.status === a);
      const status = worst('missing') ? 'missing' : worst('boundary') ? 'boundary' : 'match';
      out.set(segmentKey(col, e.seg), { status, others });
    }
  });
  return out;
}

/**
 * The passages all columns agree on, ready to accept: one item per match, covering the union of
 * the coders' segments.
 */
export function matchingItems(doc: Doc, cols: TableColumn[]): AcceptItem[] {
  const agreement = compareCodings(doc, cols);
  if (!agreement.size) return [];
  const source = cols.map((c) => c.name).join(' + ');
  return entriesOf(doc, cols[0]).flatMap((e) => {
    const a = agreement.get(segmentKey(cols[0], e.seg));
    if (a?.status !== 'match') return [];
    const segs = [e.seg, ...a.others.map((o) => o.seg!)];
    const start = Math.min(...segs.map((s) => s.start));
    const end = Math.max(...segs.map((s) => s.end));
    const path = codePathParts(e.code, cols[0].codes);
    // Every coder's own segment is accepted (each with its code path in their codebook).
    const from: SourceSegment[] = cols.map((col, i) => {
      const seg = i === 0 ? e.seg : a.others.find((o) => o.name === col.name)!.seg!;
      const code = col.codes.find((c) => c.id === seg.codeId);
      return { coderKey: col.key, coderName: col.name, seg, path: code ? codePathParts(code, col.codes) : path };
    });
    return [{ seg: { ...e.seg, start, end }, path, color: e.code.color, guid: e.code.guid, source, from }];
  });
}
