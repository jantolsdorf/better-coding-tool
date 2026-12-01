import { beforeEach, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { codeForPath, mergeCode, moveCodes, updateCode } from '../src/model/codes';
import { copyCode } from '../src/model/codebookTable';
import { buildQdc, parseQdc } from '../src/model/formats/refiCodebook';
import { buildQdpx, parseQdpx, qdpxToProject } from '../src/model/formats/refi';
import { parseProject } from '../src/model/parse';
import { commit, project } from '../src/model/state';
import { isGuid } from '../src/model/util';
import { freshProject } from './helpers';

const code = (path: string) => codeForPath(path);

beforeEach(() => {
  freshProject('First interview text.', 'Second interview text.');
  code('Rules > Workarounds');
  code('Trust');
  commit();
});

describe('stable GUIDs', () => {
  it('gives every code and document a GUID once, on commit', () => {
    expect(project.codes.every((c) => isGuid(c.guid))).toBe(true);
    expect(project.docs.every((d) => isGuid(d.guid))).toBe(true);
    const before = project.codes.map((c) => c.guid);
    commit();
    expect(project.codes.map((c) => c.guid)).toEqual(before);
  });

  it('keeps a code’s GUID when it is renamed, moved or merged into', () => {
    const trust = code('Trust');
    const guid = trust.guid;
    updateCode(trust.id, { name: 'Trust in tech' });
    moveCodes([trust.id], code('Rules').id);
    commit();
    expect(trust.guid).toBe(guid);
    mergeCode(code('Rules > Workarounds').id, trust.id);
    commit();
    expect(project.codes.find((c) => c.id === trust.id)?.guid).toBe(guid);
  });

  it('gives a copied code a GUID of its own', () => {
    const trust = code('Trust');
    const copy = copyCode(trust.id, 'Trust copy', null);
    commit();
    expect(copy && isGuid(copy.guid)).toBe(true);
    expect(copy?.guid).not.toBe(trust.guid);
  });

  it('repairs missing and duplicate GUIDs when loading', () => {
    const data = JSON.parse(JSON.stringify(project));
    data.codes[1].guid = data.codes[0].guid;
    delete data.docs[0].guid;
    const p = parseProject(data);
    expect(new Set(p.codes.map((c) => c.guid)).size).toBe(p.codes.length);
    expect(p.codes[0].guid).toBe(data.codes[0].guid);
    expect(isGuid(p.docs[0].guid)).toBe(true);
  });

  it('writes the stored GUIDs to REFI-QDA files and keeps them on import', () => {
    const trust = code('Trust');
    const qde = strFromU8(unzipSync(buildQdpx())['project.qde']);
    expect(qde).toContain(`guid="${trust.guid}" name="Trust"`);
    for (const d of project.docs) expect(qde).toContain(`<TextSource guid="${d.guid}"`);
    // Exporting again writes the same GUIDs.
    expect(strFromU8(unzipSync(buildQdpx())['project.qde'])).toContain(`guid="${trust.guid}" name="Trust"`);

    const p = qdpxToProject(parseQdpx(buildQdpx()), null);
    expect(p.codes.find((c) => c.name === 'Trust')?.guid).toBe(trust.guid);
    expect(p.docs.map((d) => d.guid).sort()).toEqual(project.docs.map((d) => d.guid).sort());

    expect(parseQdc(buildQdc(project.codes)).find((c) => c.name === 'Trust')?.guid).toBe(trust.guid);
  });
});
