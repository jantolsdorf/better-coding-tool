// The codebook: codes, their hierarchy, and lookup by path.
//
// Code names are unique among siblings only: "Trust > Coping" and a top-level "Coping" are
// different codes. Codes are therefore looked up by their path from the top level.

import { byOrder } from './codeOrder';
import { getDoc } from './documents';
import { activeLayer, layerCodes, layerSegments } from './layers';
import { noteMerge } from './codebookSync';
import { addOrMerge } from './segmentOps';
import { commit, project, ui } from './state';
import type { Code, Segment } from './types';
import { now, PALETTE, uid } from './util';

export { uid } from './util';

export const codeById = (id: string) => project.codes.find((c) => c.id === id);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The subcode of `parentId` (null = top level) with this name. */
export function findChildCode(parentId: string | null, name: string, codes: Code[] = project.codes): Code | undefined {
  return codes.find((c) => (c.parentId ?? null) === parentId && sameName(c.name, name));
}

/** The code at a path like ["Trust", "Distrust"], or undefined if any level is missing. */
export function findCodeByPath(parts: string[], codes: Code[] = project.codes): Code | undefined {
  let code: Code | undefined;
  for (const name of parts) {
    code = findChildCode(code?.id ?? null, name, codes);
    if (!code) return undefined;
  }
  return code;
}

/** Codes from the top level down to `code`, looked up in `codes` (e.g. another coder's codebook). */
export function codeChain(code: Code, codes: Code[] = project.codes): Code[] {
  const chain = [code];
  for (let c = code, d = 0; c.parentId && d < 100; d++) {
    const parent = codes.find((x) => x.id === c.parentId);
    if (!parent) break;
    chain.unshift(parent);
    c = parent;
  }
  return chain;
}

export const codePathParts = (code: Code, codes: Code[] = project.codes) => codeChain(code, codes).map((c) => c.name);

/** "Parent > Child" path of a code, in the same form as it is typed. */
export function codePath(code: Code, codes: Code[] = project.codes): string {
  return codePathParts(code, codes).join(' > ');
}

/** Splits "Level 1 > Level 2 > …" into its code names (› works too). */
export function splitCodePath(input: string): string[] {
  return input.split(/[>›]/).map((s) => s.trim()).filter(Boolean);
}

/**
 * Whether a code matches a search like "dist" or "trust > dist": the last part must occur in
 * the code's name and the earlier parts, in order, in the names of its parent codes. A trailing
 * ">" ("trust >") matches all subcodes of matching parents.
 */
export function matchesCodeQuery(code: Code, query: string): boolean {
  const parts = query.toLowerCase().split(/[>›]/).map((s) => s.trim());
  if (parts.length > 1 && parts[0] === '') parts.shift();
  const chain = codeChain(code).map((c) => c.name.toLowerCase());
  const last = parts.pop() ?? '';
  if (!chain[chain.length - 1].includes(last)) return false;
  let j = 0;
  for (const part of parts) {
    while (j < chain.length - 1 && !chain[j].includes(part)) j++;
    if (j >= chain.length - 1) return false;
    j++;
  }
  return true;
}

/** Which names of a path do not exist yet at their position (and would be created). */
export function missingInPath(parts: string[]): string[] {
  let code: Code | undefined;
  for (const [i, name] of parts.entries()) {
    code = findChildCode(code?.id ?? null, name);
    // Once a level is missing, everything below it is new as well.
    if (!code) return parts.slice(i);
  }
  return [];
}

export const childCodes = (parentId: string | null, codes: Code[] = project.codes) =>
  codes.filter((c) => (c.parentId ?? null) === parentId && c.id !== parentId);


/** Codes depth-first in the custom order (the order exports use). */
export function codesInTreeOrder(parentId: string | null = null, depth = 0, codes: Code[] = project.codes): Code[] {
  if (depth > 100) return [];
  return childCodes(parentId, codes)
    .sort(byOrder)
    .flatMap((c) => [c, ...codesInTreeOrder(c.id, depth + 1, codes)]);
}

/** The position after the last subcode of `parentId` (null = top level). */
export function nextOrder(parentId: string | null, codes: Code[] = project.codes): number {
  return Math.max(-1, ...childCodes(parentId, codes).map((c) => c.order ?? -1)) + 1;
}



/** Whether code `id` is `rootId` itself or one of its (nested) subcodes (in `codes`, e.g. another coder's codebook). */
export function isCodeInSubtree(id: string, rootId: string, codes: Code[] = project.codes): boolean {
  const byId = (x: string | null | undefined) => (x ? codes.find((c) => c.id === x) : undefined);
  for (let c = byId(id), depth = 0; c && depth < 100; c = byId(c.parentId), depth++) {
    if (c.id === rootId) return true;
  }
  return false;
}

export function nextColor(): string {
  const used = new Set(project.codes.map((c) => c.color.toLowerCase()));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[project.codes.length % PALETTE.length];
}

/**
 * The documents the codebook's counts cover (see UIState.codeDocScope): null for all. The open
 * document without one open, and chosen documents that no longer exist, count as none.
 */
export function codeScopeDocIds(): Set<string> | null {
  if (ui.codeDocScope === 'open') return new Set(getDoc(ui.selectedDocId) ? [ui.selectedDocId!] : []);
  if (ui.codeDocScope === 'chosen') return new Set(ui.codeDocIds.filter((id) => getDoc(id)));
  return null;
}

/**
 * Segments per code (by your code ids) in the active coding: yours, or the consolidation while
 * consolidating into it (its codes are matched to yours by path). Only in `docIds`, if given.
 */
export function segmentCounts(docIds: Set<string> | null = null): Map<string, number> {
  const m = new Map<string, number>();
  const toMine = new Map<string, string | undefined>();
  if (activeLayer() === 'consolidated') {
    const codes = layerCodes();
    for (const c of codes) toMine.set(c.id, findCodeByPath(codePathParts(c, codes))?.id);
  }
  for (const s of layerSegments()) {
    if (docIds && !docIds.has(s.docId)) continue;
    const id = toMine.size ? toMine.get(s.codeId) : s.codeId;
    if (id) m.set(id, (m.get(id) ?? 0) + 1);
  }
  return m;
}

/** When each code was last edited or applied (ISO dates; older projects fall back to their newest segment). */
export function lastEditedByCode(): Map<string, string> {
  const m = new Map(project.codes.map((c) => [c.id, c.updatedAt ?? '']));
  for (const s of project.segments) if (s.createdAt > (m.get(s.codeId) ?? '￿')) m.set(s.codeId, s.createdAt);
  return m;
}

/**
 * The code at a typed name or path like "Trust > Distrust", creating missing codes along the
 * way (a single name means a top-level code). New subcodes take the color of the level 1 code.
 * Does not commit; callers commit once their whole change is done.
 */
export function codeForPath(input: string | string[], colorForNew?: string): Code {
  const parts = typeof input === 'string' ? splitCodePath(input) : input;
  let parentId: string | null = null;
  let rootColor = colorForNew ?? nextColor();
  let code: Code | undefined;
  for (const [i, name] of parts.entries()) {
    code = findChildCode(parentId, name);
    if (!code) {
      code = { id: uid('c'), name: name.trim(), color: rootColor, parentId, order: nextOrder(parentId) };
      project.codes.push(code);
    }
    if (i === 0) rootColor = code.color;
    code.updatedAt = now();
    parentId = code.id;
  }
  return code!;
}

/**
 * The code at a path in any codebook (e.g. another coder's), created if missing (with a position
 * and the given color). Does not commit.
 */
export function codeInCodebook(codes: Code[], path: string[], color: string): Code {
  let parentId: string | null = null;
  let code: Code | undefined;
  for (const name of path) {
    code = findChildCode(parentId, name, codes);
    if (!code) {
      code = { id: uid('c'), name: name.trim(), color, parentId, order: nextOrder(parentId, codes), updatedAt: now() };
      codes.push(code);
    }
    parentId = code.id;
  }
  return code!;
}

/** Creates a code; "Parent > Child" creates it as a subcode (see codeForPath). */
export function createCode(name: string, color = nextColor(), description?: string): Code {
  const code = codeForPath(name, color);
  if (description) code.description = description;
  commit();
  return code;
}

export function updateCode(id: string, patch: Partial<Omit<Code, 'id'>>) {
  const c = codeById(id);
  if (!c) return;
  Object.assign(c, patch, { updatedAt: now() });
  commit();
}

/** Deletes a code and its segments; its subcodes move up to the deleted code's parent. */
export function deleteCode(id: string) {
  removeCode(id);
  commit();
}

/** Deletes several codes in one step (subcodes that are not deleted move up, as with one code). */
export function deleteCodes(ids: string[]) {
  ids.forEach(removeCode);
  commit();
}

/** Deletes a code and its segments, without committing (subcodes move up to its parent). */
export function removeCode(id: string) {
  const code = codeById(id);
  for (const c of project.codes) if (c.parentId === id) c.parentId = code?.parentId ?? null;
  project.codes = project.codes.filter((c) => c.id !== id);
  project.segments = project.segments.filter((s) => s.codeId !== id);
  for (const set of project.codeSets ?? []) set.codeIds = set.codeIds.filter((x) => x !== id);
}

/** Deletes every code, and with them your coded segments. Memos, other coders' coding and consolidations (own codebooks) stay. */
export function deleteAllCodes() {
  project.codes = [];
  project.segments = [];
  commit();
}

function mergeIn(list: Segment[], fromId: string, intoId: string) {
  for (const s of list.filter((x) => x.codeId === fromId)) {
    if (s.rect) {
      s.codeId = intoId;
      continue;
    }
    list.splice(list.indexOf(s), 1);
    const doc = getDoc(s.docId);
    if (doc) addOrMerge(list, doc, s.start, s.end, intoId, s.source);
  }
}

/** Reassigns all segments and subcodes of `fromId` to `intoId` and removes `fromId`. */
export function mergeCode(fromId: string, intoId: string) {
  mergeOne(fromId, intoId);
  commit();
}

/** Merges several codes into one in one step. */
export function mergeCodes(fromIds: string[], intoId: string) {
  for (const id of fromIds) mergeOne(id, intoId);
  commit();
}

function mergeOne(fromId: string, intoId: string) {
  const from = codeById(fromId);
  if (!from || fromId === intoId || !codeById(intoId)) return;
  noteMerge(fromId, intoId);
  mergeIn(project.segments, fromId, intoId);
  for (const c of project.codes) {
    // If a code is merged into its own subcode, that subcode takes the merged code's place.
    if (c.parentId === fromId) c.parentId = c.id === intoId ? (from.parentId ?? null) : intoId;
  }
  project.codes = project.codes.filter((c) => c.id !== fromId);
  // In the sets the merged code was in, the code it was merged into takes its place.
  for (const set of project.codeSets ?? []) {
    if (!set.codeIds.includes(fromId)) continue;
    set.codeIds = set.codeIds.includes(intoId) ? set.codeIds.filter((x) => x !== fromId) : set.codeIds.map((x) => (x === fromId ? intoId : x));
  }
  const into = codeById(intoId);
  if (into) into.updatedAt = now();
}

/** A code and all its (nested) subcodes. */
export const subtreeOf = (id: string) => project.codes.filter((c) => isCodeInSubtree(c.id, id));

/**
 * Makes `id` a subcode of `parentId` (null = top level). Refuses to create cycles, and to
 * create two codes with the same name under one parent (those should be merged instead).
 * With `adoptParentColor`, the code and its subcodes take the new parent's color.
 */
export function setCodeParent(id: string, parentId: string | null, { adoptParentColor = false } = {}): 'ok' | 'cycle' | 'duplicate' {
  const res = reparent(id, parentId, adoptParentColor);
  if (res === 'ok') commit();
  return res;
}

/**
 * Moves several codes under `parentId` (null = top level) in one step, like dragging each of them.
 * Selected subcodes of other selected codes stay where they are, inside their moved parent.
 */
export function moveCodes(ids: string[], parentId: string | null): { moved: number; cycle: number; duplicate: number } {
  const counts = { moved: 0, cycle: 0, duplicate: 0 };
  for (const id of topmostCodes(ids)) {
    const res = reparent(id, parentId, true);
    counts[res === 'ok' ? 'moved' : res]++;
  }
  commit();
  return counts;
}

/** Gives several codes one color. */
export function recolorCodes(ids: string[], color: string) {
  for (const id of ids) {
    const c = codeById(id);
    if (!c) continue;
    c.color = color;
    c.updatedAt = now();
  }
  commit();
}

/** The codes among `ids` that are not inside another of them. */
export function topmostCodes(ids: string[]): string[] {
  return ids.filter((id) => !ids.some((other) => other !== id && isCodeInSubtree(id, other)));
}

/**
 * Makes `id` a subcode of `parentId` without committing (see setCodeParent). With
 * `allowDuplicate`, the new parent may already have a subcode of the same name (codes are told
 * apart by their ids; the codebook table allows this).
 */
export function reparent(id: string, parentId: string | null, adoptParentColor: boolean, allowDuplicate = false): 'ok' | 'cycle' | 'duplicate' {
  const code = codeById(id);
  if (!code || (parentId && isCodeInSubtree(parentId, id))) return 'cycle';
  const clash = findChildCode(parentId, code.name);
  if (clash && clash.id !== id && !allowDuplicate) return 'duplicate';
  // A code moved to another parent goes after its new siblings.
  if ((code.parentId ?? null) !== parentId) code.order = nextOrder(parentId);
  code.parentId = parentId;
  code.updatedAt = now();
  const parent = parentId ? codeById(parentId) : undefined;
  if (adoptParentColor && parent) for (const c of subtreeOf(id)) c.color = parent.color;
  return 'ok';
}

/**
 * Places codes directly before or after `targetId`, among the target's siblings (moving them to
 * the target's parent if needed, like dragging onto it as a subcode of that parent). Selected
 * subcodes of other selected codes move along with their parent. Keeps the codes' current order.
 */
export function placeCodes(ids: string[], targetId: string, after: boolean): { moved: number; cycle: number; duplicate: number } {
  const counts = { moved: 0, cycle: 0, duplicate: 0 };
  const target = codeById(targetId);
  if (!target) return counts;
  const parentId = target.parentId ?? null;
  const tree = codesInTreeOrder();
  const moving = topmostCodes(ids)
    .filter((id) => id !== targetId)
    .sort((a, b) => tree.findIndex((c) => c.id === a) - tree.findIndex((c) => c.id === b));
  const placed: Code[] = [];
  for (const id of moving) {
    const code = codeById(id);
    if (!code) continue;
    const res = (code.parentId ?? null) === parentId ? 'ok' : reparent(id, parentId, true);
    if (res !== 'ok') {
      counts[res]++;
      continue;
    }
    placed.push(code);
    counts.moved++;
  }
  const siblings = childCodes(parentId).filter((c) => !placed.includes(c)).sort(byOrder);
  siblings.splice(siblings.indexOf(target) + (after ? 1 : 0), 0, ...placed);
  siblings.forEach((c, i) => (c.order = i));
  commit();
  return counts;
}
