import { describe, expect, it } from 'vitest';
import { dbGet } from '../src/model/db';
import { emptyProject } from '../src/model/parse';
import {
  closeProject,
  commit,
  currentProjectId,
  deleteProject,
  duplicateProject,
  flushSave,
  hasUnsavedChanges,
  loadProjectList,
  openProject,
  project,
  projectList,
  readOnly,
  renameProject,
  savedBytes,
  storeNewProject,
  ui,
} from '../src/model/state';

describe('projects in the browser database', () => {
  it('moves the single project of older versions out of local storage into a project of its own', async () => {
    const old = { ...emptyProject('Old coder'), docs: [{ id: 'd1', name: 'a.txt', folderId: null, content: 'Hello', addedAt: '2026-01-01' }] };
    localStorage.setItem('bct:project:v1', JSON.stringify(old));
    await loadProjectList();
    expect(localStorage.getItem('bct:project:v1')).toBeNull();
    const [meta] = projectList();
    expect(meta).toMatchObject({ name: 'Old coder’s project', docs: 1, coderName: 'Old coder' });
    expect(await openProject(meta.id)).toBe(true);
    expect(project.docs[0].content).toBe('Hello');
  });

  it('stores changes of the open project after a short while, or at once when flushed', async () => {
    project.coderName = 'Changed';
    commit();
    expect(hasUnsavedChanges()).toBe(true);
    await flushSave();
    expect(hasUnsavedChanges()).toBe(false);
    expect(savedBytes).toBeGreaterThan(0);
    expect(await dbGet<string>('project', `p:${currentProjectId()}`)).toContain('Changed');
    expect(projectList().find((m) => m.id === currentProjectId())?.coderName).toBe('Changed');
  });

  it('keeps projects and their view state apart, and copies, renames and deletes them', async () => {
    const first = currentProjectId()!;
    ui.selectedDocId = 'd1';
    commit();
    const second = await storeNewProject(emptyProject('B'), 'Second');
    await openProject(second);
    expect(project.coderName).toBe('B');
    expect(ui.selectedDocId).toBeNull();
    await openProject(first);
    expect(ui.selectedDocId).toBe('d1');

    const copy = (await duplicateProject(second))!;
    expect(projectList().find((m) => m.id === copy)?.name).toBe('Second (copy)');
    await renameProject(copy, 'Second');
    expect(projectList().find((m) => m.id === copy)?.name).toBe('Second (2)');
    await deleteProject(copy);
    expect(projectList().some((m) => m.id === copy)).toBe(false);
    expect(await dbGet('project', `p:${copy}`)).toBeUndefined();
  });

  it('does not keep changes while read-only (open in another tab)', async () => {
    const id = currentProjectId()!;
    await closeProject();
    await openProject(id, { readOnly: true });
    expect(readOnly).toBe(true);
    const before = project.coderName;
    project.coderName = 'Not kept';
    commit();
    expect(project.coderName).toBe(before);
  });
});

describe('all projects in one zip', () => {
  it('holds each project zip, and reads them back with their names', async () => {
    const { buildAllProjectsZip, buildProjectZip, readAllProjectsZip, readJson, exportedProjectName } = await import('../src/model/formats/projectFile');
    const a = buildProjectZip(new Map(), 'Study A');
    const all = buildAllProjectsZip([
      { name: 'Study A', zip: a },
      { name: 'Study A', zip: a },
    ]);
    const back = readAllProjectsZip(all)!;
    expect(back.map((p) => p.name)).toEqual(['Study A', 'Study A']);
    expect(exportedProjectName(readJson(back[1].zip))).toBe('Study A');
    expect(readAllProjectsZip(a)).toBeNull();
  });
});
