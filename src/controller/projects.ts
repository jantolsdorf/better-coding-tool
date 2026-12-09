// Several projects in this browser: opening, creating, importing, renaming, copying, deleting and
// downloading them (the home screen, home.ts, offers these).

import { buildAllProjectsZip, buildProjectZip, PROJECT_FILE_TYPES, readAllProjectsZip } from '../model/formats/projectFile';
import { pruneImages } from '../model/imageStore';
import { emptyProject } from '../model/parse';
import {
  closeProject,
  currentProjectId,
  deleteProject,
  duplicateProject,
  openProject,
  project,
  projectList,
  readStoredProject,
  readOnly,
  renameProject,
  storeNewProject,
  usedImageIds,
  withProject,
} from '../model/state';
import { onProjectReleased, openElsewhere, releaseProject } from '../model/tabLock';
import { safeFileName } from '../model/util';
import { askText, notify, showDialog, toast } from '../view/feedback';
import { downloadFile, pickFiles } from '../view/files';
import { setCoderName } from './preferences';
import { importFailed, pictureBytes, readProjectBytes, today } from './transfer';

/** The coder name new projects start with: the one used most recently. */
const lastCoderName = () => projectList().find((m) => m.coderName)?.coderName ?? '';

/**
 * Opens a project. If another tab is editing it, it opens read-only (changes would overwrite
 * that tab's work) and says so. Asks for a coder name if the project has none.
 */
export async function openProjectInteractive(id: string): Promise<boolean> {
  const elsewhere = await openElsewhere(id);
  releaseProject(currentProjectId());
  if (!(await openProject(id, { readOnly: elsewhere }))) {
    notify('This project could not be read from the browser’s storage.', 'Could not open');
    return false;
  }
  if (elsewhere) {
    notify(
      'This project is open in another tab of this browser. Here it is read-only: changes are not kept, so the two tabs do not overwrite each other. Close it in the other tab to edit it here.',
      'Read-only: open in another tab',
    );
    return true;
  }
  if (!project.coderName) {
    const name = await askText({
      title: 'Who is coding?',
      message: 'Your coder name labels your coding when you export the project and when others compare their coding with yours.',
      label: 'Your coder name',
      initial: lastCoderName(),
      placeholder: 'e.g. Jan or Coder 1',
      okLabel: 'Start coding',
    });
    if (name) setCoderName(name);
  }
  return true;
}

// When the other tab lets go of the project, this tab may edit it.
onProjectReleased(async (id) => {
  if (id !== currentProjectId() || !readOnly) return;
  // Read it again: the other tab may have changed it.
  if (await openProject(id)) {
    toast('The other tab closed this project: you can edit it here now.', 6000);
  }
});
window.addEventListener('pagehide', () => releaseProject(currentProjectId()));

/** Back to the home screen (the project is saved first). */
export async function goHome() {
  releaseProject(currentProjectId());
  await closeProject();
}

export async function newProjectInteractive() {
  const name = await askText({ title: 'New project', label: 'Project name', placeholder: 'e.g. Interview study 2026', okLabel: 'Create project' });
  if (name === undefined) return;
  const id = await storeNewProject(emptyProject(lastCoderName()), name || 'Untitled project');
  await openProjectInteractive(id);
}

/**
 * Adds projects from files as new projects: exported project zips or .json, REFI-QDA .qdpx, or a
 * zip of all projects. Opens the project if a single one was added.
 */
export async function importProjectsInteractive() {
  const files = await pickFiles(PROJECT_FILE_TYPES, true);
  const added: string[] = [];
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const many = readAllProjectsZip(bytes);
      for (const part of many ?? [{ name: '', zip: bytes }]) {
        const { project: p, name } = await readProjectBytes(part.zip, many ? `${part.name}.zip` : file.name);
        if (!p.coderName) p.coderName = lastCoderName();
        added.push(await storeNewProject(p, many ? part.name : name));
      }
    } catch (e) {
      importFailed(file, e);
    }
  }
  if (added.length === 1) await openProjectInteractive(added[0]);
  else if (added.length) toast(`Added ${added.length} projects.`);
}

export async function renameProjectInteractive(id: string) {
  const meta = projectList().find((m) => m.id === id);
  if (!meta) return;
  const name = await askText({ title: 'Rename project', label: 'Project name', initial: meta.name, okLabel: 'Rename' });
  if (name?.trim() && name.trim() !== meta.name) await renameProject(id, name);
}

export async function duplicateProjectInteractive(id: string) {
  const copy = await duplicateProject(id);
  const name = projectList().find((m) => m.id === copy)?.name;
  if (name) toast(`Copied as “${name}” (in the project list).`);
}

/**
 * Deletes a project for good, after a clear warning (it cannot be undone). The suggested way
 * downloads a copy first; deleting without one is behind “More”.
 */
export async function deleteProjectInteractive(id: string) {
  const meta = projectList().find((m) => m.id === id);
  if (!meta) return;
  const choice = await showDialog<'keep' | 'download' | 'delete'>({
    title: `Delete the project “${meta.name}” permanently?`,
    message: `“${meta.name}” and everything in it — ${meta.docs} document${meta.docs === 1 ? '' : 's'}, the codebook, all coding, memos and other coders’ work — are removed from this browser for good. This cannot be undone.`,
    buttons: [
      { label: 'Delete permanently without a copy', value: 'delete', kind: 'danger', more: true },
      { label: 'Keep project', value: 'keep' },
      { label: 'Download a copy and delete permanently', value: 'download', kind: 'danger' },
    ],
    cancel: 'keep',
    focus: 1,
  });
  if (choice === 'keep') return;
  if (choice === 'download' && !(await downloadProject(id))) return notify('The copy could not be made, so the project was not deleted.', 'Not deleted');
  await deleteProject(id);
  void pruneImages(usedImageIds());
  toast(choice === 'download' ? `Downloaded a copy and deleted “${meta.name}”.` : `Deleted “${meta.name}”.`);
}

/** A stored project as a project zip (as “Export project” makes it). */
async function projectZip(id: string): Promise<{ name: string; zip: Uint8Array } | null> {
  const meta = projectList().find((m) => m.id === id);
  const p = await readStoredProject(id);
  if (!meta || !p) return null;
  const images = await pictureBytes(p);
  return { name: meta.name, zip: withProject(p, () => buildProjectZip(images, meta.name)) };
}

/** Downloads a stored project as a zip; whether it could be made. */
export async function downloadProject(id: string): Promise<boolean> {
  const z = await projectZip(id);
  if (z) downloadFile(`coding-${safeFileName(z.name)}-${today()}.zip`, z.zip as BlobPart, 'application/zip');
  return !!z;
}

/** All projects in one zip (each as its own project zip inside). */
export async function exportAllProjects() {
  const zips = (await Promise.all(projectList().map((m) => projectZip(m.id)))).filter((z): z is NonNullable<typeof z> => !!z);
  if (!zips.length) return toast('There are no projects to export.');
  downloadFile(`all-projects-${today()}.zip`, buildAllProjectsZip(zips) as BlobPart, 'application/zip');
}
