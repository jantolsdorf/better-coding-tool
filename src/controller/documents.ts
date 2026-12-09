// User actions on documents and folders.

import {
  addDocs,
  addImageDocs,
  addFolder,
  currentDoc,
  deleteDoc,
  deleteFolder,
  deleteItems,
  docsInFolders,
  folderContents,
  moveDoc,
  moveFolder,
  moveItems,
  renameDoc,
  renameFolder,
} from '../model/documents';
import { imageMime, storeImage } from '../model/imageStore';
import { identicalGroups, mergeCopies } from '../model/mergeDocs';
import { SAMPLE_NAME, SAMPLE_TEXT } from '../model/sample';
import { commitUI, project, ui } from '../model/state';
import type { Doc, Folder } from '../model/types';
import { askText, confirmAction, toast } from '../view/feedback';
import { pickFiles } from '../view/files';
import { askMergeOptions } from '../view/mergeDialog';

const expand = (folderId: string | null) => {
  if (folderId) ui.collapsed = ui.collapsed.filter((id) => id !== folderId);
};

/** Adds documents to a folder, showing it and opening the first document if none is open. */
function addDocuments(files: { name: string; content: string }[], folderId: string | null) {
  expand(folderId);
  const docs = addDocs(files, folderId);
  // Open the first new document if none is open (a saved selection may point to a removed one).
  if (!currentDoc() && docs.length) {
    ui.selectedDocId = docs[0].id;
    commitUI();
  }
  return docs;
}

/** Adds the .txt, .png and .jpg files among `files` (e.g. dropped on the document list) to a folder. */
export async function addTextFiles(files: File[], folderId: string | null) {
  const txt = files.filter((f) => /\.txt$/i.test(f.name) || f.type === 'text/plain');
  const images = files.filter((f) => !txt.includes(f) && imageMime(f.type || f.name));
  const skipped = files.length - txt.length - images.length;
  if (txt.length) {
    const contents = await Promise.all(txt.map(async (f) => ({ name: f.name, content: await f.text() })));
    addDocuments(contents, folderId);
  }
  if (images.length) {
    const stored = await Promise.all(
      images.map(async (f) => {
        try {
          return { name: f.name, image: await storeImage(f, imageMime(f.type || f.name)!) };
        } catch {
          return null;
        }
      }),
    );
    const ok = stored.filter((x): x is NonNullable<typeof x> => !!x && x.image.width > 0);
    if (ok.length) {
      expand(folderId);
      const docs = addImageDocs(ok, folderId);
      if (!currentDoc()) {
        ui.selectedDocId = docs[0].id;
        commitUI();
      }
    }
    if (ok.length < images.length) toast(`${images.length - ok.length} picture${images.length - ok.length === 1 ? '' : 's'} could not be read.`);
  }
  const added = txt.length + images.length;
  if (added) toast(`Added ${added} document${added === 1 ? '' : 's'}.`);
  if (skipped) toast(`Skipped ${skipped} file${skipped === 1 ? '' : 's'} that ${skipped === 1 ? 'is' : 'are'} not .txt, .png or .jpg.`);
}

/** Lets the user choose .txt files or pictures and adds them to the selected folder. */
export async function addFilesFromPicker() {
  const files = await pickFiles('.txt,text/plain,.png,.jpg,.jpeg,image/png,image/jpeg', true);
  if (files.length) await addTextFiles(files, ui.selectedFolderId);
}

export function addSampleDocument() {
  addDocuments([{ name: SAMPLE_NAME, content: SAMPLE_TEXT }], ui.selectedFolderId);
}

export async function createFolder(parentId: string | null = ui.selectedFolderId) {
  const name = await askText({ title: 'New folder', label: 'Name', placeholder: 'e.g. Wave 1', okLabel: 'Create folder' });
  if (!name?.trim()) return;
  expand(parentId);
  addFolder(name, parentId);
}

export async function renameFolderInteractive(f: Folder) {
  const name = await askText({ title: `Rename folder “${f.name}”`, label: 'New name', initial: f.name, okLabel: 'Rename' });
  if (name?.trim()) renameFolder(f.id, name);
}

export async function deleteFolderInteractive(f: Folder) {
  const c = folderContents(f.id);
  const what = c.docs.length || c.folders ? `Its ${c.folders} subfolder(s) and ${c.docs.length} document(s) are deleted too, including their coding. ` : '';
  if (await confirmAction(`${what}You can undo this.`, { title: `Delete folder “${f.name}”?`, confirm: 'Delete folder', danger: true })) deleteFolder(f.id);
}

export async function renameDocInteractive(d: Doc) {
  const name = await askText({ title: `Rename “${d.name}”`, label: 'New name', initial: d.name, okLabel: 'Rename' });
  if (name?.trim()) renameDoc(d.id, name);
}

export async function deleteDocInteractive(d: Doc, codedSegments: number) {
  const question = `${codedSegments ? `Its ${codedSegments} coded segment(s) are deleted too. ` : ''}You can undo this.`;
  if (await confirmAction(question, { title: `Delete “${d.name}”?`, confirm: 'Delete document', danger: true })) deleteDoc(d.id);
}

/** Moves a dragged document or folder into a folder (null = top level). */
export function moveItem(item: { type: 'doc' | 'folder'; id: string }, folderId: string | null) {
  if (item.type === 'doc') moveDoc(item.id, folderId);
  else if (item.id !== folderId && !moveFolder(item.id, folderId)) toast('A folder cannot be moved into itself.');
}

export function openDocument(d: Doc) {
  ui.selectedDocId = d.id;
  ui.selectedFolderId = d.folderId;
  commitUI();
}

/** Selects the folder new files and folders go into (null = top level), and expands it. */
export function selectFolder(folderId: string | null) {
  ui.selectedFolderId = folderId;
  expand(folderId);
  commitUI();
}

/** Folders that contain anything, i.e. that can be opened and closed. */
const nonEmptyFolderIds = () =>
  project.folders.filter((f) => project.folders.some((x) => x.parentId === f.id) || project.docs.some((d) => d.folderId === f.id)).map((f) => f.id);

/** Whether any folder with contents is open (so "close all" applies). */
export const anyFolderExpanded = () => nonEmptyFolderIds().some((id) => !ui.collapsed.includes(id));

/** Closes all folders if any is open, otherwise opens them all. */
export function toggleAllFoldersCollapsed() {
  ui.collapsed = anyFolderExpanded() ? project.folders.map((f) => f.id) : [];
  commitUI();
}

export function setFolderCollapsed(folderId: string, collapsed: boolean) {
  ui.collapsed = ui.collapsed.filter((x) => x !== folderId);
  if (collapsed) ui.collapsed.push(folderId);
  commitUI();
}

export type TreeItem = { type: 'doc' | 'folder'; id: string };

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : word.replace(/y$/, 'ie') + 's'}`;

/** Moves several documents and folders into a folder (null = top level). */
export function moveItemsTo(items: TreeItem[], folderId: string | null) {
  expand(folderId);
  const refused = moveItems(items, folderId);
  if (refused) toast(`${plural(refused, 'folder')} could not be moved into ${refused === 1 ? 'itself' : 'themselves'}.`);
}

/** Deletes several documents and folders after confirmation; returns whether they were deleted. */
export async function deleteItemsInteractive(items: TreeItem[]): Promise<boolean> {
  const docIds = items.filter((i) => i.type === 'doc').map((i) => i.id);
  const folderIds = items.filter((i) => i.type === 'folder').map((i) => i.id);
  const inside = docsInFolders(folderIds).filter((d) => !docIds.includes(d.id));
  const all = new Set([...docIds, ...inside.map((d) => d.id)]);
  const segments = project.segments.filter((s) => all.has(s.docId)).length;
  const what = [docIds.length ? plural(docIds.length, 'document') : '', folderIds.length ? plural(folderIds.length, 'folder') : '']
    .filter(Boolean)
    .join(' and ');
  const extra = inside.length ? ` with ${plural(inside.length, 'more document')} inside` : '';
  const coding = segments ? `This also removes ${plural(segments, 'coded segment')} and all memos and other coders’ coding of these documents.\n` : '';
  if (!(await confirmAction(`${coding}You can undo this (⌘Z / Ctrl+Z).`, { title: `Delete ${what}${extra}?`, confirm: 'Delete', danger: true }))) return false;
  deleteItems(docIds, folderIds);
  return true;
}

/**
 * Merges the copies with identical text among the selected documents (and those in selected
 * folders) into new documents holding everyone's coding; returns whether anything was merged.
 */
export async function mergeCopiesInteractive(items: TreeItem[]): Promise<boolean> {
  const docIds = new Set([
    ...items.filter((i) => i.type === 'doc').map((i) => i.id),
    ...docsInFolders(items.filter((i) => i.type === 'folder').map((i) => i.id)).map((d) => d.id),
  ]);
  const groups = identicalGroups(project.docs.filter((d) => docIds.has(d.id)));
  if (!groups.length) {
    toast('None of the selected documents have exactly the same text. Select the copies (or the folders holding them) to merge.', 6000);
    return false;
  }
  const opts = await askMergeOptions(groups);
  if (!opts) return false;
  const created = mergeCopies(groups, opts);
  if (created.length) openDocument(created[0]);
  toast(`Merged ${plural(groups.reduce((n, g) => n + g.copies.length, 0), 'copy')} into ${plural(created.length, 'new document')}.`, 5000);
  return true;
}
