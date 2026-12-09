import { beforeEach, describe, expect, it } from 'vitest';
import { codeForPath, codePathParts } from '../src/model/codes';
import { applyCode } from '../src/model/coding';
import {
  acceptIntoConsolidated,
  applyConsolidation,
  clearDecision,
  decisionOf,
  matchingItems,
  outcomeOf,
  progress,
  rejectSegments,
  setActiveConsolidation,
  setDocDone,
  startConsolidation,
  type AcceptItem,
} from '../src/model/consolidation';
import { activeConsolidation, activeLayer } from '../src/model/layers';
import { parseProject } from '../src/model/parse';
import { commit, project, ui, undo } from '../src/model/state';
import { comparedColumns, MINE_KEY, tableColumns } from '../src/model/table';
import type { Doc, ExternalCoding, Segment, TableColumn } from '../src/model/types';
import { freshProject } from './helpers';

let doc: Doc;
let anna: ExternalCoding;

/** A segment with the code at `path` in a codebook (created there if missing). */
function seg(codes: ExternalCoding['codes'], segments: Segment[], path: string, start: number, end: number): Segment {
  const parts = path.split(' > ');
  let parentId: string | null = null;
  let code;
  for (const name of parts) {
    code = codes.find((c) => c.name === name && (c.parentId ?? null) === parentId);
    if (!code) codes.push((code = { id: `c${codes.length}-${name}`, name, color: '#f59e0b', parentId }));
    parentId = code.id;
  }
  const s: Segment = { id: `s-${Math.random()}`, docId: doc.id, codeId: code!.id, start, end, text: doc.content.slice(start, end), createdAt: '' };
  segments.push(s);
  return s;
}

const col = (key: string) => tableColumns().find((c) => c.key === key)!;
const item = (c: TableColumn, s: Segment): AcceptItem => {
  const code = c.codes.find((k) => k.id === s.codeId)!;
  const path = codePathParts(code, c.codes);
  return { seg: s, path, color: code.color, guid: code.guid, source: c.name, from: [{ coderKey: c.key, coderName: c.name, seg: s, path }] };
};

beforeEach(() => {
  [doc] = freshProject('Line one about trust.\nLine two about passwords.\nLine three about reuse.');
  anna = { id: 'x-anna', coderName: 'Anna', codes: [], segments: [], memos: [], importedAt: '' };
  project.externalCodings.push(anna);
  commit();
});

describe('consolidation as a coder', () => {
  it('creates a coder named after the involved coders, with its own codebook, and makes it active', () => {
    const x = startConsolidation([MINE_KEY, anna.id])!;
    expect(x.coderName).toBe('Consolidated Tester, Anna');
    expect(x.codes).toEqual([]);
    expect(activeConsolidation()).toBe(x);
    expect(activeLayer()).toBe('consolidated');
    expect(col(x.id).kind).toBe('consolidated');
    // Only the involved coders are compared.
    expect(comparedColumns().map((c) => c.key).sort()).toEqual([MINE_KEY, anna.id].sort());
    setActiveConsolidation(null);
    expect(activeLayer()).toBe('mine');
  });

  it('stores into a new coder with the chosen name, or into an existing coder', () => {
    const named = startConsolidation([MINE_KEY, anna.id], { kind: 'new', name: 'Final coding' })!;
    expect(named.coderName).toBe('Final coding');
    setActiveConsolidation(null);
    const ben: ExternalCoding = { id: 'x-ben', coderName: 'Ben', codes: [], segments: [], memos: [], importedAt: '' };
    project.externalCodings.push(ben);
    // The target is never one of the consolidated coders.
    const x = startConsolidation([MINE_KEY, ben.id], { kind: 'existing', id: ben.id })!;
    expect(x).toBe(ben);
    expect(ben.consolidation?.coders.map((c) => c.key)).toEqual([MINE_KEY]);
    expect(activeConsolidation()).toBe(ben);
    // Continuing an earlier consolidation adds the new coders to it.
    startConsolidation([anna.id], { kind: 'existing', id: named.id });
    expect(named.consolidation?.coders.map((c) => c.key)).toEqual([MINE_KEY, anna.id]);
  });

  it('codes new passages into the consolidation’s own codebook, not yours', () => {
    codeForPath('Trust');
    commit();
    const x = startConsolidation([anna.id])!;
    applyCode(doc.id, 0, 8, 'Trust');
    expect(x.segments).toHaveLength(1);
    expect(project.segments).toHaveLength(0);
    // Same identity as your code.
    expect(x.codes[0].guid).toBe(project.codes[0].guid);
  });

  it('records accepted and rejected segments; accepting copies the code by path', () => {
    const a1 = seg(anna.codes, anna.segments, 'Rules > Reuse', 49, 72);
    const a2 = seg(anna.codes, anna.segments, 'Trust', 0, 21);
    const x = startConsolidation([anna.id])!;
    acceptIntoConsolidated([item(col(anna.id), a1)]);
    rejectSegments([{ coderKey: anna.id, coderName: 'Anna', seg: a2, path: ['Trust'] }], 'too broad');
    expect(x.codes.map((c) => c.name).sort()).toEqual(['Reuse', 'Rules']);
    expect(x.segments).toHaveLength(1);
    expect(decisionOf(anna.id, a1.id)?.status).toBe('accepted');
    expect(decisionOf(anna.id, a2.id)).toMatchObject({ status: 'rejected', note: 'too broad', by: 'Tester' });
    expect(progress(x, doc.id)).toEqual({ accepted: 1, rejected: 1, pending: 0 });
    // A later decision replaces the earlier one.
    acceptIntoConsolidated([item(col(anna.id), a2)]);
    expect(x.consolidation!.decisions.filter((d) => d.segmentId === a2.id)).toHaveLength(1);
    clearDecision(anna.id, a2.id);
    expect(progress(x, doc.id).pending).toBe(1);
  });

  it('tells how an accepted segment ended up: accepted, changed or removed', () => {
    const a1 = seg(anna.codes, anna.segments, 'Trust', 0, 21);
    const x = startConsolidation([anna.id])!;
    acceptIntoConsolidated([item(col(anna.id), a1)]);
    const d = decisionOf(anna.id, a1.id)!;
    expect(outcomeOf(x, d)).toBe('accepted');
    x.segments[0].end = 48; // now spans two lines
    expect(outcomeOf(x, d)).toBe('changed');
    x.segments.length = 0;
    expect(outcomeOf(x, d)).toBe('removed');
  });

  it('accepts matching passages for every coder involved', () => {
    const mine = seg(project.codes, project.segments, 'Trust', 0, 21);
    const theirs = seg(anna.codes, anna.segments, 'Trust', 5, 20);
    startConsolidation([MINE_KEY, anna.id]);
    const items = matchingItems(doc, comparedColumns());
    expect(items).toHaveLength(1);
    acceptIntoConsolidated(items);
    expect(decisionOf(MINE_KEY, mine.id)?.status).toBe('accepted');
    expect(decisionOf(anna.id, theirs.id)?.status).toBe('accepted');
  });

  it('replaces a coder’s coding of chosen documents and keeps their previous coding', () => {
    seg(anna.codes, anna.segments, 'Old code', 0, 10);
    const a1 = seg(anna.codes, anna.segments, 'Trust', 0, 21);
    const x = startConsolidation([anna.id])!;
    acceptIntoConsolidated([item(col(anna.id), a1)]);
    setDocDone(doc.id, true);
    const res = applyConsolidation(x, [anna.id, MINE_KEY], x.consolidation!.done, 'replace');
    expect(res.map((r) => r.name)).toEqual(['Anna', 'Tester']);
    expect(anna.segments).toHaveLength(1);
    expect(anna.codes.find((c) => c.id === anna.segments[0].codeId)?.name).toBe('Trust');
    const kept = project.externalCodings.find((e) => e.coderName === 'Anna (before consolidation)')!;
    expect(kept.segments).toHaveLength(2);
    // You had no coding there: nothing to keep, the consolidated coding is simply yours now.
    expect(project.segments).toHaveLength(1);
    expect(project.codes.map((c) => c.name)).toEqual(['Trust']);
    expect(x.consolidation!.applied).toHaveLength(2);
    undo();
    expect(project.externalCodings.find((e) => e.id === 'x-anna')!.segments).toHaveLength(2);
  });

  it('adds the consolidated coding to a coder’s coding', () => {
    const a1 = seg(anna.codes, anna.segments, 'Trust', 0, 21);
    seg(project.codes, project.segments, 'Trust', 22, 40);
    const x = startConsolidation([anna.id])!;
    acceptIntoConsolidated([item(col(anna.id), a1)]);
    applyConsolidation(x, [MINE_KEY], [doc.id], 'add');
    expect(project.segments).toHaveLength(2);
    expect(project.codes).toHaveLength(1);
    expect(project.externalCodings.some((e) => e.coderName.includes('before consolidation'))).toBe(false);
  });

  it('turns per-document consolidations of older projects into a consolidation coder', () => {
    const c = codeForPath('Trust');
    commit();
    const data = JSON.parse(JSON.stringify(project));
    data.consolidations = { [doc.id]: [{ id: 's-old', docId: doc.id, codeId: c.id, start: 0, end: 5, text: 'Line ', createdAt: '' }] };
    const p = parseProject(data);
    const x = p.externalCodings.find((e) => e.consolidation)!;
    expect(x.coderName).toBe('Consolidated (earlier)');
    expect(x.segments).toHaveLength(1);
    expect(x.codes.find((k) => k.id === c.id)?.name).toBe('Trust');
    expect(x.consolidation!.coders.map((k) => k.key)).toEqual([MINE_KEY, 'x-anna']);
    expect('consolidations' in p).toBe(false);
    void ui;
  });
});

describe('codebook changes in consolidation mode', () => {
  it('renames and merges codes in every coder’s codebook too (one undo step)', async () => {
    const { mergeCode, updateCode } = await import('../src/model/codes');
    const trust = codeForPath('Trust');
    const trustSub = codeForPath('Trust > Doubt');
    const pw = codeForPath('Passwords');
    commit();
    const annaDoubt = seg(anna.codes, anna.segments, 'Trust > Doubt', 0, 4);
    const annaPw = seg(anna.codes, anna.segments, 'Passwords', 22, 30);
    commit();
    // Outside consolidation mode nothing else changes.
    updateCode(trustSub.id, { name: 'Distrust' });
    expect(anna.codes.some((c) => c.name === 'Distrust')).toBe(false);
    updateCode(trustSub.id, { name: 'Doubt' });

    const x = startConsolidation([MINE_KEY, anna.id])!;
    seg(x.codes, x.segments, 'Passwords', 22, 30);
    commit();
    updateCode(trust.id, { name: 'Confidence' });
    const names = (codes: ExternalCoding['codes']) => codes.map((c) => codePathParts(c, codes).join(' > ')).sort();
    expect(names(anna.codes)).toEqual(['Confidence', 'Confidence > Doubt', 'Passwords']);

    mergeCode(pw.id, trustSub.id);
    const annaNow = project.externalCodings.find((c) => c.id === anna.id)!;
    expect(names(annaNow.codes)).toEqual(['Confidence', 'Confidence > Doubt']);
    expect(annaNow.segments.map((s) => s.id).sort()).toEqual([annaDoubt.id, annaPw.id].sort());
    expect(new Set(annaNow.segments.map((s) => s.codeId)).size).toBe(1);
    // The consolidation had no “Confidence > Doubt”: it is created there.
    const cons = project.externalCodings.find((c) => c.id === x.id)!;
    expect(names(cons.codes)).toEqual(['Confidence', 'Confidence > Doubt']);

    undo();
    expect(names(project.externalCodings.find((c) => c.id === anna.id)!.codes)).toEqual(['Confidence', 'Confidence > Doubt', 'Passwords']);
  });
});
