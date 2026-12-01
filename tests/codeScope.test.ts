import { beforeEach, describe, expect, it } from 'vitest';
import { codeForPath, codeScopeDocIds, segmentCounts } from '../src/model/codes';
import { applyCode } from '../src/model/coding';
import { ui } from '../src/model/state';
import type { Doc } from '../src/model/types';
import { freshProject } from './helpers';

let docs: Doc[];

beforeEach(() => {
  docs = freshProject('First interview text.', 'Second interview text.', 'Third one.');
  ui.codeDocScope = 'all';
  ui.codeDocIds = [];
  ui.selectedDocId = null;
  applyCode(docs[0].id, 0, 5, 'Trust');
  applyCode(docs[1].id, 0, 6, 'Trust');
  applyCode(docs[1].id, 7, 16, 'Rules');
});

describe('codebook counts by document', () => {
  it('counts all documents by default', () => {
    expect(codeScopeDocIds()).toBeNull();
    expect(segmentCounts(codeScopeDocIds()).get(codeForPath('Trust').id)).toBe(2);
  });

  it('counts only the open document', () => {
    ui.codeDocScope = 'open';
    expect(codeScopeDocIds()?.size).toBe(0);
    ui.selectedDocId = docs[0].id;
    const counts = segmentCounts(codeScopeDocIds());
    expect(counts.get(codeForPath('Trust').id)).toBe(1);
    expect(counts.has(codeForPath('Rules').id)).toBe(false);
  });

  it('counts only chosen documents, ignoring removed ones', () => {
    ui.codeDocScope = 'chosen';
    ui.codeDocIds = [docs[1].id, docs[2].id, 'gone'];
    expect([...codeScopeDocIds()!]).toEqual([docs[1].id, docs[2].id]);
    const counts = segmentCounts(codeScopeDocIds());
    expect(counts.get(codeForPath('Trust').id)).toBe(1);
    expect(counts.get(codeForPath('Rules').id)).toBe(1);
  });
});
