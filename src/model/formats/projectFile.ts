// This app's own files: the project .zip (with project.json), plain .json projects, and codebook
// files. Also recognizes REFI-QDA .qdpx files so callers can hand them to refi.ts.

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { codebookEntries, type CodebookEntry } from '../codebookEntries';
import { codesInTreeOrder } from '../codes';
import { docsInTreeOrder, folderChain } from '../documents';
import { imageExt, putImage } from '../imageStore';
import { parseProject } from '../parse';
import { project } from '../state';
import type { Project } from '../types';
import { codebookCSV } from './csv';
import { isQdpx, parseQdpx } from './refi';
import { isQdc, parseQdc } from './refiCodebook';

const PROJECT_JSON = 'project.json';
const CODEBOOK_FORMAT = 'bct-codebook';

/** File types accepted wherever a project can be imported. */
export const PROJECT_FILE_TYPES = '.zip,.json,.qdpx,application/zip,application/json';
/** Files a codebook can be read from (besides CSV): codebook and project files, and REFI-QDA codebooks. */
export const CODEBOOK_FILE_TYPES = `${PROJECT_FILE_TYPES},.qdc,application/xml,text/xml`;

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

/** File names inside a zip, without unpacking it. */
function zipNames(bytes: Uint8Array): string[] {
  const names: string[] = [];
  try {
    unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
        return false;
      },
    });
  } catch {
    throw new Error('The zip file could not be read.');
  }
  return names;
}

/** Whether the bytes are a REFI-QDA project (a zip containing a .qde file). */
export function isQdpxFile(bytes: Uint8Array): boolean {
  return isZip(bytes) && isQdpx(zipNames(bytes));
}

/** Parses a .json file, or the project.json inside an exported .zip. */
export function readJson(bytes: Uint8Array): unknown {
  let text: string;
  if (isZip(bytes)) {
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes, { filter: (f) => f.name.split('/').pop() === PROJECT_JSON });
    } catch {
      throw new Error('The zip file could not be read.');
    }
    // Prefer the least nested project.json, in case the zip was repacked inside a folder.
    const key = Object.keys(entries).sort((a, b) => a.split('/').length - b.split('/').length)[0];
    if (!key) throw new Error(`The zip file does not contain a ${PROJECT_JSON}.`);
    text = strFromU8(entries[key]);
  } else {
    text = strFromU8(bytes);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
}

/** A file or folder name that is safe on all common file systems. */
function pathSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim() || '_';
}

/**
 * The whole project as a zip: project.json (everything, re-importable), every text file in its
 * folder structure under documents/, and the codebook as CSV.
 */
export function buildProjectZip(images: Map<string, Uint8Array> = new Map(), projectName?: string) {
  const files: Record<string, Uint8Array> = {
    'codebook.csv': strToU8(codebookCSV()),
    'README.txt': strToU8(
      'Exported from Better Coding Tool on ' + new Date().toLocaleString() + '.\n\n' +
        `${PROJECT_JSON}  - the complete project (documents, folders, codebook, coding of all coders).\n` +
        '                Import this zip (or the json) with "Import project" or "Compare > Add a coder to compare".\n' +
        'documents/    - the text files and pictures in their folder structure.\n' +
        'codebook.csv  - the codes with colors and descriptions.\n',
    ),
  };
  const used = new Set<string>();
  // Where each picture is in the zip (project.json records it, to read it back on import).
  const imageFiles: Record<string, string> = {};
  for (const doc of docsInTreeOrder()) {
    const dir = ['documents', ...folderChain(doc.folderId).map(pathSegment)].join('/');
    const name = pathSegment(doc.name);
    const dot = name.lastIndexOf('.');
    const fallbackExt = doc.image ? `.${imageExt(doc.image.mime)}` : '.txt';
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, fallbackExt];
    let path = `${dir}/${base}${ext}`;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `${dir}/${base} (${n})${ext}`;
    used.add(path.toLowerCase());
    if (doc.image) {
      const bytes = images.get(doc.image.id);
      if (bytes) {
        files[path] = bytes;
        imageFiles[doc.image.id] = path;
      }
    } else files[path] = strToU8(doc.content);
  }
  files[PROJECT_JSON] = strToU8(JSON.stringify({ ...project, projectName, imageFiles }, null, 1));
  // Keep empty folders, too.
  for (const f of project.folders) {
    if (!project.docs.some((d) => d.folderId === f.id) && !project.folders.some((c) => c.parentId === f.id)) {
      files[['documents', ...folderChain(f.id).map(pathSegment)].join('/') + '/'] = new Uint8Array(0);
    }
  }
  return zipSync(files, { level: 6 });
}

/**
 * Stores the pictures of an imported project zip (see buildProjectZip's imageFiles) in
 * IndexedDB, under the ids the project's documents use. Missing ones stay missing.
 */
export async function restoreZipImages(p: Project, bytes: Uint8Array, data: unknown) {
  const imageFiles = (data as { imageFiles?: Record<string, string> })?.imageFiles;
  if (!isZip(bytes) || !imageFiles) return;
  const wanted = new Set(p.docs.flatMap((d) => (d.image && imageFiles[d.image.id] ? [imageFiles[d.image.id]] : [])));
  if (!wanted.size) return;
  // The zip may have been repacked inside a folder: match by the end of the path.
  const entries = unzipSync(bytes, { filter: (f) => [...wanted].some((w) => f.name === w || f.name.endsWith(`/${w}`)) });
  for (const d of p.docs) {
    const path = d.image && imageFiles[d.image.id];
    const key = path && Object.keys(entries).find((n) => n === path || n.endsWith(`/${path}`));
    if (d.image && key) await putImage(new Blob([entries[key] as BlobPart], { type: d.image.mime }), d.image.id);
  }
}

/** The project name an exported project.json records (see buildProjectZip), if any. */
export const exportedProjectName = (data: unknown): string | undefined => {
  const n = (data as { projectName?: unknown })?.projectName;
  return typeof n === 'string' && n.trim() ? n.trim() : undefined;
};

const ALL_PROJECTS_MANIFEST = 'bct-projects.json';

/** All projects in one zip: each project's own zip (as buildProjectZip makes it), and a list of them. */
export function buildAllProjectsZip(projects: { name: string; zip: Uint8Array }[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  const list: { name: string; file: string }[] = [];
  for (const p of projects) {
    const base = pathSegment(p.name);
    let file = `${base}.zip`;
    for (let n = 2; used.has(file.toLowerCase()); n++) file = `${base} (${n}).zip`;
    used.add(file.toLowerCase());
    files[file] = p.zip;
    list.push({ name: p.name, file });
  }
  files[ALL_PROJECTS_MANIFEST] = strToU8(JSON.stringify({ format: 'bct-projects', version: 1, projects: list }, null, 1));
  files['README.txt'] = strToU8(
    'All projects exported from Better Coding Tool on ' + new Date().toLocaleString() + '.\n\n' +
      'Each .zip is one complete project. Import this file on the home screen ("Import projects") to add all of them,\n' +
      'or import a single project zip.\n',
  );
  return zipSync(files, { level: 0 });
}

/** The projects in a zip made by buildAllProjectsZip, or null if it is not one. */
export function readAllProjectsZip(bytes: Uint8Array): { name: string; zip: Uint8Array }[] | null {
  if (!isZip(bytes) || !zipNames(bytes).some((n) => n.split('/').pop() === ALL_PROJECTS_MANIFEST)) return null;
  const entries = unzipSync(bytes);
  const key = Object.keys(entries).find((n) => n.split('/').pop() === ALL_PROJECTS_MANIFEST)!;
  const dir = key.slice(0, key.length - ALL_PROJECTS_MANIFEST.length);
  const manifest = JSON.parse(strFromU8(entries[key])) as { projects?: { name: string; file: string }[] };
  return (manifest.projects ?? []).filter((p) => entries[dir + p.file]).map((p) => ({ name: p.name, zip: entries[dir + p.file] }));
}

/** Just the code system (names, colors, descriptions, hierarchy) as JSON. */
export function buildCodebookJson(): string {
  const data = { format: CODEBOOK_FORMAT, version: 1, exportedAt: new Date().toISOString(), codes: codebookEntries(codesInTreeOrder()) };
  return JSON.stringify(data, null, 1);
}

/** The codebook in a codebook file, an exported project (.zip/.json), or a REFI-QDA project or codebook (.qdc). */
export function readCodebookFile(bytes: Uint8Array): CodebookEntry[] {
  // Only the codebook of a REFI-QDA project is needed, so no coder has to be chosen.
  if (isQdpxFile(bytes)) return codebookEntries(parseQdpx(bytes).codes);
  const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
  if (isQdc(text)) return codebookEntries(parseQdc(text));
  const data = readJson(bytes);
  const d = data as { format?: string; codes?: unknown };
  return d?.format === CODEBOOK_FORMAT && Array.isArray(d.codes)
    ? (d.codes as CodebookEntry[])
    : codebookEntries(parseProject(data).codes);
}