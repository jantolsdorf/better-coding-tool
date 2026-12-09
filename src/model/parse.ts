// Creating and validating projects (e.g. from files or the browser’s storage).

import { ensureCodeOrder } from './codeOrder';
import { ensureGuids } from './guids';
import { now, uid } from './util';
import type { Application, Challenge, Code, CodeSet, ConsolidationInfo, Decision, Doc, ExternalCoding, Folder, Memo, Project, Segment } from './types';

const arr = <T>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);

export function emptyProject(coderName = ''): Project {
  return {
    format: 'bct-project',
    version: 1,
    coderName,
    folders: [],
    docs: [],
    codes: [],
    segments: [],
    memos: [],
    externalCodings: [],
    challenges: [],
  };
}

/** Validates a parsed JSON value and returns it as a Project. Throws on invalid input. */
export function parseProject(data: unknown): Project {
  if (!data || typeof data !== 'object') throw new Error('The file does not contain a project.');
  const d = data as Record<string, unknown>;
  if (d.format !== 'bct-project') throw new Error('This file is not a Better Coding Tool export.');
  // A passage of a document: [start, end) with start < end.
  const validRange = (r: { docId: unknown; start: unknown; end: unknown } | null) =>
    !!r && typeof r.docId === 'string' && Number.isInteger(r.start) && Number.isInteger(r.end) && (r.start as number) >= 0 && (r.end as number) > (r.start as number);
  const validRect = (r: Segment['rect']) =>
    !!r && [r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n)) && r.w > 0 && r.h > 0;
  const validSegment = (s: Segment) => (s?.rect ? typeof s.docId === 'string' && validRect(s.rect) : validRange(s));
  const validMemo = (m: Memo) => validRange(m) && typeof m.note === 'string';
  const externalCodings = arr<ExternalCoding>(d.externalCodings).map((x) => ({
    ...x,
    codes: arr<Code>(x.codes),
    segments: arr<Segment>(x.segments).filter(validSegment),
    memos: arr<Memo>(x.memos).filter(validMemo),
    consolidation: parseConsolidationInfo(x.consolidation),
  }));
  const codes = arr<Code>(d.codes);
  // Projects from before custom ordering get positions (alphabetical per level).
  ensureCodeOrder(codes);
  for (const x of externalCodings) ensureCodeOrder(x.codes);
  const result: Project = {
    format: 'bct-project',
    version: 1,
    coderName: typeof d.coderName === 'string' ? d.coderName : '',
    folders: arr<Folder>(d.folders),
    docs: arr<Doc>(d.docs).filter((doc) => typeof doc?.content === 'string' && (doc.kind !== 'image' || typeof doc.image?.id === 'string')),
    codes,
    segments: arr<Segment>(d.segments).filter(validSegment),
    memos: arr<Memo>(d.memos).filter(validMemo),
    externalCodings,
    myColumnId: typeof d.myColumnId === 'string' ? d.myColumnId : undefined,
    challenges: arr<Challenge>(d.challenges).filter(
      (c) => validRange(c) && typeof c.coderName === 'string' && typeof c.comment === 'string' && Array.isArray(c.codePath),
    ),
    // Code sets, with only codes the project has.
    codeSets: arr<CodeSet>(d.codeSets)
      .filter((s) => typeof s?.id === 'string' && typeof s.name === 'string')
      .map((s) => ({ id: s.id, name: s.name, codeIds: [...new Set(arr<string>(s.codeIds))].filter((id) => codes.some((c) => c.id === id)) })),
  };
  splitByAuthor(result);
  migrateConsolidations(result, parseConsolidations(d, validSegment));
  ensureGuids(result);
  return result;
}

/**
 * Every coder has their own coding. Older projects could hold the work of several coders in
 * one (told apart by author); everything not by the current coder becomes that coder's coding.
 */
function splitByAuthor(p: Project) {
  const me = p.coderName;
  if (!me) return;
  const byAuthor = new Map<string, { segments: Segment[]; memos: Memo[] }>();
  const of = (name: string) => {
    if (!byAuthor.has(name)) byAuthor.set(name, { segments: [], memos: [] });
    return byAuthor.get(name)!;
  };
  p.segments = p.segments.filter((s) => (s.author && s.author !== me ? (of(s.author).segments.push(s), false) : true));
  p.memos = p.memos.filter((m) => (m.author && m.author !== me ? (of(m.author).memos.push(m), false) : true));
  for (const [name, work] of byAuthor) {
    let x = p.externalCodings.find((c) => c.coderName === name);
    if (!x) {
      x = { id: uid('x'), coderName: name, codes: [], segments: [], memos: [], importedAt: now() };
      p.externalCodings.push(x);
    }
    // Their segments use codes of the shared codebook; copy the ones their codebook lacks.
    const known = new Set(x.codes.map((c) => c.id));
    x.codes.push(...p.codes.filter((c) => !known.has(c.id)).map((c) => ({ ...c })));
    x.segments.push(...work.segments);
    x.memos.push(...work.memos);
  }
}

/** Per-document consolidations of older versions (see migrateConsolidations); even older files had one project-wide list. */
/** A consolidation's record, with every list present (undefined if `v` is none). */
function parseConsolidationInfo(v: unknown): ConsolidationInfo | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const c = v as Partial<ConsolidationInfo>;
  return {
    coders: arr<{ key: string; name: string }>(c.coders).filter((x) => typeof x?.key === 'string'),
    done: arr<string>(c.done).filter((x) => typeof x === 'string'),
    decisions: arr<Decision>(c.decisions).filter((x) => typeof x?.segmentId === 'string' && typeof x.coderKey === 'string'),
    applied: arr<Application>(c.applied),
    createdAt: typeof c.createdAt === 'string' ? c.createdAt : now(),
  };
}

/**
 * Older versions consolidated each document on its own, in your codebook. Those consolidated
 * codings become one consolidation coder of you and all other coders, with a copy of your codebook.
 */
function migrateConsolidations(p: Project, old: Record<string, Segment[]>) {
  const docIds = Object.keys(old).filter((id) => p.docs.some((doc) => doc.id === id));
  if (!docIds.length) return;
  const used = new Set([p.coderName, ...p.externalCodings.map((x) => x.coderName)]);
  let name = 'Consolidated (earlier)';
  for (let n = 2; used.has(name); n++) name = `Consolidated (earlier, ${n})`;
  p.externalCodings.push({
    id: uid('x'),
    coderName: name,
    codes: p.codes.map((c) => ({ ...c })),
    segments: docIds.flatMap((id) => old[id]),
    memos: [],
    importedAt: now(),
    consolidation: {
      coders: [{ key: 'me', name: p.coderName || 'You' }, ...p.externalCodings.filter((x) => !x.consolidation).map((x) => ({ key: x.id, name: x.coderName }))],
      done: [],
      decisions: [],
      applied: [],
      createdAt: now(),
    },
  });
}

function parseConsolidations(d: Record<string, unknown>, valid: (s: Segment) => boolean): Record<string, Segment[]> {
  const out: Record<string, Segment[]> = {};
  if (d.consolidations && typeof d.consolidations === 'object' && !Array.isArray(d.consolidations)) {
    for (const [docId, list] of Object.entries(d.consolidations as Record<string, unknown>)) {
      if (Array.isArray(list)) out[docId] = (list as Segment[]).filter(valid);
    }
  } else if (Array.isArray(d.consolidated)) {
    for (const s of (d.consolidated as Segment[]).filter(valid)) (out[s.docId] ??= []).push(s);
  }
  return out;
}
