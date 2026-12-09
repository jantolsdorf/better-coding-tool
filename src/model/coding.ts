// Applying codes to passages of text, and removing coded segments.

import { codeChain, codeForPath, codeInCodebook, findCodeByPath, nextColor, nextOrder, splitCodePath } from './codes';
import { getDoc } from './documents';
import { activeConsolidation, activeLayer, editableSegmentLists, layerSegments } from './layers';
import { addOrMerge } from './segmentOps';
import { commit, project } from './state';
import type { Code, Rect } from './types';
import { now, uid } from './util';

/** Codes the passage [start, end) of a document with the given code name or path, creating the code if needed. */
export function applyCode(docId: string, start: number, end: number, codeName: string, colorForNew?: string, { another = false } = {}) {
  const doc = getDoc(docId);
  const name = codeName.trim();
  if (!doc || !name) return null;
  const cons = activeLayer() === 'consolidated' ? activeConsolidation() : undefined;
  const code = cons ? consolidationCodeFor(cons.codes, name, colorForNew) : another ? anotherCode(name, colorForNew) : codeForPath(name, colorForNew);
  const result = addOrMerge(layerSegments(), doc, start, end, code.id, undefined, project.coderName || undefined);
  commit();
  return { code, result };
}

/** Codes a rectangle of a picture (a new segment; regions are not merged). */
export function applyCodeToRegion(docId: string, rect: Rect, codeName: string, colorForNew?: string, { another = false } = {}) {
  const doc = getDoc(docId);
  const name = codeName.trim();
  if (!doc || !name || doc.kind !== 'image') return null;
  const cons = activeLayer() === 'consolidated' ? activeConsolidation() : undefined;
  const code = cons ? consolidationCodeFor(cons.codes, name, colorForNew) : another ? anotherCode(name, colorForNew) : codeForPath(name, colorForNew);
  const list = layerSegments();
  const r = roundRect(rect);
  if (list.some((s) => s.docId === docId && s.codeId === code.id && s.rect && sameRect(s.rect, r))) return { code, result: 'contained' as const };
  list.push({ id: uid('s'), docId, codeId: code.id, start: 0, end: 0, text: regionText(r), rect: r, createdAt: now(), author: project.coderName || undefined });
  commit();
  return { code, result: 'added' as const };
}

/** Moves or resizes a coded picture region. */
export function resizeRegion(id: string, rect: Rect) {
  const seg = editableSegmentLists().flat().find((s) => s.id === id);
  if (!seg?.rect || rect.w < 1 || rect.h < 1) return;
  seg.rect = roundRect(rect);
  seg.text = regionText(seg.rect);
  commit();
}

/** How a picture region reads where segments are listed as text (exports, code details). */
export const regionText = (r: Rect) => `[Picture region ${r.w} × ${r.h} px at ${r.x}, ${r.y}]`;

const roundRect = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * While coding into a consolidation: its code at the typed path (it has its own codebook),
 * created if missing, with the color and GUID of your code at that path if you have one.
 */
function consolidationCodeFor(codes: Code[], path: string, colorForNew?: string): Code {
  const parts = splitCodePath(path);
  const existing = findCodeByPath(parts, codes);
  if (existing) return existing;
  const mine = findCodeByPath(parts);
  const code = codeInCodebook(codes, parts, mine?.color ?? colorForNew ?? nextColor());
  if (mine?.guid && !codes.some((c) => c.guid === mine.guid)) code.guid = mine.guid;
  return code;
}

/**
 * A new code at a path even if a code is already there (codes are told apart by their ids): its
 * parents are found or created as usual; a subcode takes its top code's color.
 */
function anotherCode(path: string, colorForNew?: string): Code {
  const parts = splitCodePath(path);
  const parent = parts.length > 1 ? codeForPath(parts.slice(0, -1), colorForNew) : undefined;
  const parentId = parent?.id ?? null;
  const color = parent ? codeChain(parent)[0].color : (colorForNew ?? nextColor());
  const code: Code = { id: uid('c'), name: parts.at(-1)!.trim(), color, parentId, order: nextOrder(parentId), updatedAt: now() };
  project.codes.push(code);
  return code;
}

/** Removes a segment from your coding or a consolidation (ids are unique across them). */
export function deleteSegment(id: string) {
  dropSegments([id]);
  commit();
}

/** Removes segments from your coding and the consolidations, without recording an undo step (callers commit). */
export function dropSegments(ids: string[]) {
  const gone = new Set(ids);
  project.segments = project.segments.filter((s) => !gone.has(s.id));
  for (const x of project.externalCodings) if (x.consolidation) x.segments = x.segments.filter((s) => !gone.has(s.id));
}

/**
 * Moves the boundaries of a segment of your coding or a consolidated coding. If it then
 * overlaps another segment with the same code, the two become one (as when coding).
 */
export function resizeSegment(id: string, start: number, end: number) {
  const list = editableSegmentLists().find((l) => l.some((s) => s.id === id));
  const seg = list?.find((s) => s.id === id);
  const doc = seg && getDoc(seg.docId);
  if (!list || !seg || !doc || end <= start || start < 0 || end > doc.content.length) return;
  seg.start = start;
  seg.end = end;
  for (const other of list.filter((o) => o !== seg && o.docId === seg.docId && o.codeId === seg.codeId && o.start < seg.end && o.end > seg.start)) {
    seg.start = Math.min(seg.start, other.start);
    seg.end = Math.max(seg.end, other.end);
    list.splice(list.indexOf(other), 1);
  }
  seg.text = doc.content.slice(seg.start, seg.end);
  commit();
}
