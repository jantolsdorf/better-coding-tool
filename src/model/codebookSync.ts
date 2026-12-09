// In consolidation mode, renaming or merging one of your codes does the same in every other
// coder's codebook (their codes are matched to yours by path), so all codings keep comparable
// code names. Runs as part of the same commit, so one Undo reverts all of it.

import { codeInCodebook, findChildCode } from './codes';
import { activeConsolidation } from './layers';
import { onBeforeCommit, project } from './state';
import type { Code } from './types';
import { now } from './util';

/** Merges of your codes since the last commit (from → into), noted by mergeCode. */
const merges: [string, string][] = [];

export function noteMerge(fromId: string, intoId: string) {
  merges.push([fromId, intoId]);
}

function pathOf(id: string, codes: Code[]): string[] {
  const parts: string[] = [];
  for (let c = codes.find((x) => x.id === id), d = 0; c && d < 100; d++) {
    parts.unshift(c.name);
    c = c.parentId ? codes.find((x) => x.id === c!.parentId) : undefined;
  }
  return parts;
}

function codeAt(path: string[], codes: Code[]): Code | undefined {
  let code: Code | undefined;
  for (const name of path) {
    code = findChildCode(code?.id ?? null, name, codes);
    if (!code) return undefined;
  }
  return code;
}

/** Merges `from` into `into` within one coder's codebook (segments keep their ids, so consolidation decisions stay valid). */
function mergeWithin(x: { codes: Code[]; segments: { codeId: string }[] }, from: Code, into: Code) {
  if (from === into) return;
  for (const s of x.segments) if (s.codeId === from.id) s.codeId = into.id;
  for (const c of x.codes) if (c.parentId === from.id) c.parentId = c.id === into.id ? (from.parentId ?? null) : into.id;
  x.codes = x.codes.filter((c) => c !== from);
  into.updatedAt = now();
}

onBeforeCommit((previous) => {
  const merged = merges.splice(0);
  if (!activeConsolidation() || !project.externalCodings.length) return;
  const prevCodes = previous().codes;
  const prevIds = new Set(prevCodes.map((c) => c.id));
  // Your codes whose own name changed (not new codes), parents first.
  const renames = project.codes
    .filter((c) => prevIds.has(c.id) && prevCodes.find((p) => p.id === c.id)!.name !== c.name)
    .map((c) => ({ oldPath: pathOf(c.id, prevCodes), name: c.name }))
    .sort((a, b) => a.oldPath.length - b.oldPath.length);
  const mergePaths = merged
    .filter(([from]) => prevIds.has(from))
    .map(([from, into]) => ({ from: pathOf(from, prevCodes), into: prevIds.has(into) ? pathOf(into, prevCodes) : pathOf(into, project.codes) }));
  if (!renames.length && !mergePaths.length) return;
  for (const x of project.externalCodings) {
    // Find the codes first: renaming a parent changes the paths of its subcodes.
    const toRename = renames.map((r) => ({ code: codeAt(r.oldPath, x.codes), name: r.name }));
    const toMerge = mergePaths.map((m) => ({ from: codeAt(m.from, x.codes), into: m.into }));
    for (const { code, name } of toRename) {
      if (!code || !x.codes.includes(code)) continue;
      const sibling = findChildCode(code.parentId ?? null, name, x.codes);
      if (sibling && sibling !== code) mergeWithin(x, code, sibling);
      else {
        code.name = name;
        code.updatedAt = now();
      }
    }
    for (const { from, into } of toMerge) {
      if (!from || !x.codes.includes(from)) continue;
      // Their codebook may lack the code merged into: it is created (with the merged code's color).
      const target = codeAt(into, x.codes) ?? codeInCodebook(x.codes, into, from.color);
      mergeWithin(x, from, target);
    }
  }
});
