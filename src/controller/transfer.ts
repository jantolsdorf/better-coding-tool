// Importing and exporting: projects, REFI-QDA projects, other people's coding, codebooks, CSV.

import { countExistingEntries, importCodebook, type CodebookEntry } from '../model/codebookEntries';
import { importCodings, matchDocs, type CodingData } from '../model/coders';
import { currentDoc, docsInTreeOrder } from '../model/documents';
import { codebookCSV, segmentsCSV, tableCSV } from '../model/formats/csv';
import { csvCodebookEntries, parseCSV } from '../model/formats/csvCodebook';
import {
  CODEBOOK_FILE_TYPES,
  PROJECT_FILE_TYPES,
  buildCodebookJson,
  buildProjectZip,
  restoreZipImages,
  isQdpxFile,
  readCodebookFile,
  readJson,
} from '../model/formats/projectFile';
import { buildQdpx } from '../model/formats/refi';
import { buildQdc } from '../model/formats/refiCodebook';
import { emptyProject, parseProject } from '../model/parse';
import { imageBytes } from '../model/imageStore';
import { commitUI, project, projectFingerprint, replaceProject, ui } from '../model/state';
import { memoColumns, tableColumns } from '../model/table';
import type { Doc, Project } from '../model/types';
import { now, safeFileName } from '../model/util';
import { choose, notify, toast } from '../view/feedback';
import { askCsvCodebookMapping } from '../view/csvCodebookDialog';
import { downloadFile, pickFiles } from '../view/files';
import { askCoderImport } from '../view/importCodersDialog';
import { ImportController } from './importController';
import { ImportView, type QdpxPurpose } from '../view/importView';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const importView = new ImportView();
const importController = new ImportController(importView);

const exportName = () => safeFileName(project.coderName || 'project');

/** Thrown when the user cancels a question during import; not reported as an error. */
class ImportCancelled extends Error {}

const importFailed = (file: File, e: unknown) => {
  if (!(e instanceof ImportCancelled)) notify(`Could not import “${file.name}”: ${(e as Error).message}`, 'Import failed');
};

/** Reads a project: an exported .zip (via its project.json), a plain .json, or a REFI-QDA .qdpx. */
async function readProjectFile(file: File, purpose: QdpxPurpose = 'open'): Promise<Project> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isQdpxFile(bytes)) {
    const p = await importController.importQdpx(bytes, file.name, purpose);
    if (!p) throw new ImportCancelled();
    return p;
  }
  const data = readJson(bytes);
  const p = parseProject(data);
  await restoreZipImages(p, bytes, data);
  return p;
}

/** The stored bytes of the project's pictures, for exports. */
const pictureBytes = () => imageBytes(project.docs.flatMap((d) => (d.image ? [d.image.id] : [])));

// ---------- backups ----------

/** Remembers that the project as it is now exists as a file (downloaded or opened from one). */
function markBackedUp() {
  ui.backedUp = { fingerprint: projectFingerprint(), at: now() };
  commitUI();
}

/** Whether the project has changes that are only in this browser, not in a downloaded copy. */
export function hasChangesNotDownloaded(): boolean {
  const empty = !project.docs.length && !project.codes.length && !project.memos.length;
  return !empty && ui.backedUp?.fingerprint !== projectFingerprint();
}

// ---------- projects ----------

/**
 * Replaces the current project with an exported project or a REFI-QDA project. Asks before
 * replacing a non-empty project unless the caller already made that clear (`confirmReplace`).
 * Returns whether a project was opened.
 */
export async function importProjectInteractive({ confirmReplace = true } = {}): Promise<boolean> {
  const [file] = await pickFiles(PROJECT_FILE_TYPES, false);
  if (!file) return false;
  try {
    const p = await readProjectFile(file);

    if (confirmReplace && (project.docs.length || project.codes.length)) {
      const answer = await importView.confirmReplace(file.name, project.docs.length, project.segments.length);
      if (!answer) return false;
      if (answer === 'export') await exportProject();
    }

    const me = project.coderName;
    if (!p.coderName) p.coderName = me;
    else if (me && p.coderName !== me) {
      const coder = await importView.askContinuingCoder(me, p.coderName);
      if (coder === undefined) return false;
      p.coderName = coder;
    }

    replaceProject(p);
    markBackedUp();
    toast(`Loaded ${p.docs.length} document(s), ${p.codes.length} code(s), ${p.segments.length} segment(s).`);
    return true;
  } catch (e) {
    importFailed(file, e);
    return false;
  }
}

/** Replaces the current project with an empty one (the start dialog explains what is replaced). */
export function startNewProject() {
  replaceProject(emptyProject(project.coderName));
}

/** Downloads the whole project as a zip (a complete copy that can be opened again). */
export async function exportProject() {
  downloadFile(`coding-${exportName()}-${today()}.zip`, buildProjectZip(await pictureBytes()), 'application/zip');
  markBackedUp();
}

/** The project in the REFI-QDA exchange format, for MAXQDA, NVivo, ATLAS.ti and others. */
export async function exportQdpx() {
  downloadFile(`coding-${exportName()}-${today()}.qdpx`, buildQdpx(await pictureBytes()), 'application/zip');
}

// ---------- other coders ----------

/** Imports the coding of other people (their exported project files) for comparison. */
export async function importCoderInteractive() {
  const files = await pickFiles(PROJECT_FILE_TYPES, true);
  for (const file of files) {
    let src: Project;
    try {
      src = await readProjectFile(file, 'compare');
    } catch (e) {
      importFailed(file, e);
      continue;
    }
    // Everyone who coded in that project: its own coder, and the coders it contains.
    const codings: CodingData[] = [
      { coderName: src.coderName || file.name.replace(/\.(json|zip|qdpx)$/i, ''), codes: src.codes, segments: src.segments, memos: src.memos },
      ...src.externalCodings,
    ].filter((c, i) => i === 0 || c.segments.length || c.memos.length);
    const choice = await askCoderImport(file.name, codings, matchDocs(src.docs).missing);
    if (!choice) continue;
    const results = importCodings(src.docs, choice.items, choice.addMissing ? `From ${file.name.replace(/\.[^.]+$/, '')}` : null);
    const what = results.map((r) => `${r.name}: ${r.segments} segment(s) ${r.action === 'add' ? 'added' : r.action === 'merge' ? 'merged' : 'replaced'}${r.skipped ? `, ${r.skipped} skipped` : ''}`);
    if (what.length) toast(`Imported from “${file.name}” — ${what.join('; ')}.`, 6000);
  }
}

// ---------- codebook ----------

/** Just the code system (names, colors, descriptions, hierarchy), without documents or coding. */
export function exportCodebook(kind: 'json' | 'csv' | 'qdc') {
  if (kind === 'csv') return downloadFile(`codebook-${exportName()}-${today()}.csv`, codebookCSV(), 'text/csv');
  // The open REFI-QDA codebook format, for MAXQDA, NVivo, ATLAS.ti and others.
  if (kind === 'qdc') return downloadFile(`codebook-${exportName()}-${today()}.qdc`, buildQdc(project.codes), 'application/xml');
  downloadFile(`codebook-${exportName()}-${today()}.json`, buildCodebookJson(), 'application/json');
}

const CSV_TYPES = '.csv,.tsv,text/csv,text/tab-separated-values';
const isCsv = (file: File) => /\.(csv|tsv)$/i.test(file.name) || /csv|tab-separated/.test(file.type);

/**
 * Adds codes from an exported codebook, the codebook of an exported project, a REFI-QDA codebook
 * (.qdc) or project, or a spreadsheet (CSV, whose columns are chosen in a dialog).
 */
export async function importCodebookInteractive() {
  const [file] = await pickFiles(`${CODEBOOK_FILE_TYPES},${CSV_TYPES}`, false);
  if (!file) return;
  if (isCsv(file)) return importCodebookCsv(file);
  let entries: CodebookEntry[];
  try {
    entries = readCodebookFile(new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    return importFailed(file, e);
  }
  addCodebookEntries(file, entries);
}

/** Adds codes from a CSV file after the user chose which columns hold codes, description and color. */
export async function importCodebookCsvInteractive() {
  const [file] = await pickFiles(CSV_TYPES, false);
  if (file) await importCodebookCsv(file);
}

async function importCodebookCsv(file: File) {
  const rows = parseCSV(await file.text());
  if (!rows.length) return toast(`“${file.name}” is empty.`);
  const mapping = await askCsvCodebookMapping(file.name, rows);
  if (mapping) addCodebookEntries(file, csvCodebookEntries(rows, mapping));
}

async function addCodebookEntries(file: File, entries: CodebookEntry[]) {
  if (!entries.length) return toast('The codebook is empty.');
  const existing = countExistingEntries(entries);
  const fresh = entries.length - existing;
  let update = false;
  if (existing) {
    // Two ways to import (or none): a choice with both spelled out, not OK/Cancel.
    const choice = await choose({
      title: `Import the codebook “${file.name}”?`,
      message: `It has ${entries.length} code(s): ${fresh} new, ${existing} already in your codebook (same name at the same place).`,
      choices: [
        { label: 'Add new codes and update existing ones', detail: 'existing codes take the imported color and description', value: 'update' as const, primary: true },
        { label: 'Only add the new codes', detail: 'existing codes stay as they are', value: 'add' as const },
      ],
      cancelLabel: 'Cancel import',
    });
    if (!choice) return;
    update = choice === 'update';
  }
  const res = importCodebook(entries, update);
  toast(`Added ${res.added} code(s)${res.updated ? `, updated ${res.updated}` : ''}.`);
}

// ---------- CSV ----------

/**
 * One row per line of text, with one column per coder as currently shown in the comparison
 * view (same order). Each cell lists the codes on that line, separated by semicolons.
 */
export function exportTableCSV(scope: 'current' | 'all') {
  const docs = scope === 'current' ? [currentDoc()].filter((d): d is Doc => !!d) : docsInTreeOrder();
  if (!docs.length) return toast(scope === 'current' ? 'Open a document first.' : 'There are no documents.');
  const ids = docs.map((d) => d.id);
  const csv = tableCSV(docs, tableColumns(), memoColumns(ids));
  const what = scope === 'current' ? safeFileName(docs[0].name.replace(/\.txt$/i, '')) : 'all-documents';
  downloadFile(`table-${what}-${today()}.csv`, csv, 'text/csv');
}

/** One row per coded segment, for all coders, for analysis in a spreadsheet. */
export function exportSegmentsCSV() {
  downloadFile(`segments-${exportName()}-${today()}.csv`, segmentsCSV(), 'text/csv');
}
