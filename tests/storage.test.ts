import { describe, expect, it } from 'vitest';
import { dbGet } from '../src/model/db';
import { emptyProject } from '../src/model/parse';
import { commit, flushSave, hasUnsavedChanges, loadSavedProject, project, savedBytes } from '../src/model/state';

describe('saving in the browser database', () => {
  it('moves a project saved by older versions out of local storage', async () => {
    const old = { ...emptyProject('Old coder'), docs: [{ id: 'd1', name: 'a.txt', folderId: null, content: 'Hello', addedAt: '2026-01-01' }] };
    localStorage.setItem('bct:project:v1', JSON.stringify(old));
    await loadSavedProject();
    expect(project.coderName).toBe('Old coder');
    expect(localStorage.getItem('bct:project:v1')).toBeNull();
    expect(await dbGet<string>('project', 'current')).toContain('Old coder');
  });

  it('stores changes after a short while, or at once when flushed', async () => {
    project.coderName = 'Changed';
    commit();
    expect(hasUnsavedChanges()).toBe(true);
    await flushSave();
    expect(hasUnsavedChanges()).toBe(false);
    expect(savedBytes).toBeGreaterThan(0);
    expect(await dbGet<string>('project', 'current')).toContain('Changed');
  });
});
