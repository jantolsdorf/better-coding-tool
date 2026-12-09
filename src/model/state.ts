// The application state: the project (documents, codes, coding) and the view state (UIState),
// their persistence (the project in the browser database, see db.ts; the view state in local
// storage), change notification, and undo/redo.

import { ensureGuids } from './guids';
import { dbDelete, dbGet, dbPut } from './db';
import { emptyProject, parseProject } from './parse';
import type { Project, UIState } from './types';

/** Where the project was saved before the browser database (moved there once, see loadProjectList). */
const LEGACY_PROJECT_KEY = 'bct:project:v1';
/** The single project of versions before multiple projects (moved to a project of its own). */
const LEGACY_DB_KEY = 'current';
/** The list of projects (ProjectMeta[]), in the database's project store. */
const META_KEY = 'meta';
const projectKey = (id: string) => `p:${id}`;
const UI_KEY = 'bct:ui:v1';
/** The view state of one project (see PROJECT_UI_KEYS). */
const projectUiKey = (id: string) => `bct:ui:project:${id}`;
const LAST_PROJECT_KEY = 'bct:last-project';

/** A project in the list (the home screen shows these without loading the projects). */
export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: string;
  openedAt: string;
  updatedAt: string;
  /** Size of the stored project. */
  bytes: number;
  docs: number;
  coderName: string;
  /** The pictures it uses (so unused pictures can be removed without loading every project). */
  imageIds: string[];
}

let metas: ProjectMeta[] = [];
let currentId: string | null = null;
/** All projects, most recently opened first. */
export const projectList = (): ProjectMeta[] => [...metas].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
export const currentProjectId = () => currentId;
export const currentProjectMeta = () => metas.find((m) => m.id === currentId);
export const lastOpenedProjectId = () => localStorage.getItem(LAST_PROJECT_KEY);

const nowIso = () => new Date().toISOString();
const newProjectId = () => `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function metaFor(id: string, name: string, json: string, p: Project, old?: ProjectMeta): ProjectMeta {
  const t = nowIso();
  return {
    id,
    name,
    createdAt: old?.createdAt ?? t,
    openedAt: old?.openedAt ?? t,
    updatedAt: t,
    bytes: json.length * 2,
    docs: p.docs.length,
    coderName: p.coderName,
    imageIds: p.docs.flatMap((d) => (d.image ? [d.image.id] : [])),
  };
}

const writeMetas = () => dbPut('project', META_KEY, metas);

/**
 * Reads the list of projects (call once, before the app is drawn). The single project of older
 * versions (in the database, or still in local storage) becomes the first project; the old copy
 * is removed only once the new one is stored.
 */
export async function loadProjectList() {
  try {
    metas = (await dbGet<ProjectMeta[]>('project', META_KEY)) ?? [];
  } catch (e) {
    console.error('Could not read the list of projects', e);
    metas = [];
  }
  let legacy: string | null | undefined;
  try {
    legacy = await dbGet<string>('project', LEGACY_DB_KEY);
  } catch {
    legacy = undefined;
  }
  const fromLocal = legacy ? null : localStorage.getItem(LEGACY_PROJECT_KEY);
  legacy ||= fromLocal;
  if (!legacy) return;
  try {
    const p = parseProject(JSON.parse(legacy));
    const id = await storeNewProject(p, p.coderName ? `${p.coderName}’s project` : 'My project');
    // The old view state belongs to this project now.
    const oldUi = localStorage.getItem(UI_KEY);
    if (oldUi) localStorage.setItem(projectUiKey(id), oldUi);
    localStorage.setItem(LAST_PROJECT_KEY, id);
    if (fromLocal) localStorage.removeItem(LEGACY_PROJECT_KEY);
    else await dbDelete('project', LEGACY_DB_KEY);
  } catch (e) {
    console.error('Could not move the saved project', e);
  }
}

/** Stores a project as a new one in the list (not opened); returns its id. */
export async function storeNewProject(p: Project, name: string): Promise<string> {
  const id = newProjectId();
  ensureGuids(p);
  const json = JSON.stringify(p);
  await dbPut('project', projectKey(id), json);
  metas.push(metaFor(id, uniqueProjectName(name), json, p));
  await writeMetas();
  emit();
  return id;
}

/** A name no other project has ("Study", "Study (2)", …). */
export function uniqueProjectName(name: string, except?: string): string {
  const base = name.trim() || 'Untitled project';
  const taken = (n: string) => metas.some((m) => m.id !== except && m.name.toLowerCase() === n.toLowerCase());
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base} (${i})`)) return `${base} (${i})`;
}

/** A stored project, read from the database (the open one as it is now). */
export async function readStoredProject(id: string): Promise<Project | null> {
  if (id === currentId) return JSON.parse(JSON.stringify(project)) as Project;
  const raw = await dbGet<string>('project', projectKey(id));
  return raw ? parseProject(JSON.parse(raw)) : null;
}

/** Opens a stored project: the current one is saved first; undo starts afresh. */
export async function openProject(id: string, { readOnly: ro = false } = {}): Promise<boolean> {
  await flushSave();
  const raw = await dbGet<string>('project', projectKey(id));
  if (!raw) return false;
  project = parseProject(JSON.parse(raw));
  currentId = id;
  readOnly = ro;
  lastJson = JSON.stringify(project);
  savedBytes = lastJson.length * 2;
  undoStack.length = 0;
  redoStack.length = 0;
  restores++;
  applyProjectUi(id);
  localStorage.setItem(LAST_PROJECT_KEY, id);
  const meta = metas.find((m) => m.id === id);
  if (meta) {
    meta.openedAt = nowIso();
    void writeMetas();
  }
  emit();
  return true;
}

/** Runs `fn` with another project as the current one (synchronously, e.g. to export it). */
export function withProject<T>(p: Project, fn: () => T): T {
  const saved = project;
  project = p;
  try {
    return fn();
  } finally {
    project = saved;
  }
}

/** Leaves the open project (for the home screen); its changes are saved first. */
export async function closeProject() {
  await flushSave();
  currentId = null;
  readOnly = false;
  project = emptyProject();
  lastJson = JSON.stringify(project);
  undoStack.length = 0;
  redoStack.length = 0;
  emit();
}

export async function renameProject(id: string, name: string) {
  const meta = metas.find((m) => m.id === id);
  if (!meta) return;
  meta.name = uniqueProjectName(name, id);
  await writeMetas();
  emit();
}

/** A copy of a project (pictures are shared, not copied); returns the new id. */
export async function duplicateProject(id: string): Promise<string | null> {
  await flushSave();
  const p = await readStoredProject(id);
  const meta = metas.find((m) => m.id === id);
  if (!p || !meta) return null;
  const copy = await storeNewProject(p, `${meta.name} (copy)`);
  const ui = localStorage.getItem(projectUiKey(id));
  if (ui) localStorage.setItem(projectUiKey(copy), ui);
  emit();
  return copy;
}

/** Deletes a stored project for good (not the open one). */
export async function deleteProject(id: string) {
  if (id === currentId) return;
  await dbDelete('project', projectKey(id));
  localStorage.removeItem(projectUiKey(id));
  metas = metas.filter((m) => m.id !== id);
  await writeMetas();
  emit();
}

/** The pictures any stored project uses. */
export const usedImageIds = () => new Set(metas.flatMap((m) => m.imageIds));

/**
 * While the project is open in another tab: changes here are not kept (they would overwrite
 * that tab's work). Set when the project is opened (see tabLock.ts).
 */
export let readOnly = false;
let readOnlyHandler: (() => void) | null = null;
/** Called when a change is refused because the project is read-only. */
export function onReadOnlyChange(fn: () => void) {
  readOnlyHandler = fn;
}
export function setReadOnly(on: boolean) {
  readOnly = on;
  emit();
}

// ---------- view state ----------

/** View state that belongs to one project (ids of its documents, codes, columns …); the rest is the same for all. */
const PROJECT_UI_KEYS = [
  'selectedDocId',
  'selectedFolderId',
  'collapsed',
  'hiddenColumns',
  'columnOrder',
  'columnWidths',
  'collapsedCodes',
  'codeDocScope',
  'codeDocIds',
  'codeTarget',
  'consolidationId',
  'backedUp',
  'tableMinimized',
  'tableWidths',
  'tableHeights',
  'tableWrap',
] as const satisfies readonly (keyof UIState)[];

let uiDefaults: UIState;

/** Sets the open project's view state (its saved one, or the defaults). */
function applyProjectUi(id: string) {
  let saved: Partial<UIState> = {};
  try {
    saved = JSON.parse(localStorage.getItem(projectUiKey(id)) ?? '{}');
  } catch {
    /* defaults */
  }
  const target = ui as unknown as Record<string, unknown>;
  for (const key of PROJECT_UI_KEYS) target[key] = structuredClone(saved[key] ?? uiDefaults[key]);
}

function loadUI(): UIState {
  const defaults: UIState = (uiDefaults = {
    selectedDocId: null,
    selectedFolderId: null,
    collapsed: [],
    hiddenColumns: [],
    showCodes: true,
    showMemos: true,
    colorText: false,
    segmentsHidden: false,
    columnOrder: [],
    columnWidths: {},
    textWidth: null,
    collapsedCodes: [],
    codeSort: 'name',
    codeView: 'tree',
    codeFilterSubcodes: true,
    codeFilterDescriptions: true,
    codeDocScope: 'all',
    codeDocIds: [],
    codeOnlyCoded: false,
    theme: 'auto',
    panelFlex: null,
    mainOrder: ['sidebar', 'viewer', 'segments'],
    sidebarWidth: null,
    segmentsWidth: null,
    codeTarget: 'mine',
    consolidationId: null,
    codeBoxHelp: false,
    textZoom: 1,
    codeBoxSubcodes: false,
    challengeMode: false,
    backedUp: null,
    tableMinimized: [],
    tableWidths: {},
    tableMerged: true,
    tableHeights: {},
    tableWrap: { cols: {}, cells: {} },
  });
  try {
    const saved = JSON.parse(localStorage.getItem(UI_KEY) ?? '{}');
    // Older versions only stored hidden coders.
    if (Array.isArray(saved.hiddenExternal)) {
      saved.hiddenColumns = [...(saved.hiddenColumns ?? []), ...saved.hiddenExternal];
      delete saved.hiddenExternal;
    }
    // Project view state is kept per project (applyProjectUi), so it starts from the defaults.
    for (const key of PROJECT_UI_KEYS) delete saved[key];
    return { ...structuredClone(defaults), ...saved };
  } catch {
    return structuredClone(defaults);
  }
}

export let project: Project = emptyProject();
export const ui: UIState = loadUI();
/** Size of the project as last stored (0 until then). */
export let savedBytes = 0;

const listeners: (() => void)[] = [];
/** Calls `fn` after every change; returns a function that stops it. */
export function subscribe(fn: () => void): () => void {
  listeners.push(fn);
  return () => listeners.splice(listeners.indexOf(fn) >>> 0, 1);
}
const emit = () => listeners.forEach((fn) => fn());

// Undo/redo keeps serialized snapshots of the project, taken whenever a change is committed.
const UNDO_LIMIT = 50;
let lastJson = JSON.stringify(project);
const undoStack: string[] = [];
const redoStack: string[] = [];
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
let restores = 0;
/** The project as last committed (or restored), serialized: identifies that state of it. */
export const projectState = () => lastJson;
/** How many times undo or redo restored the project (so views can tell a restore from an edit). */
export const historyRestores = () => restores;

function restore(json: string) {
  project = JSON.parse(json) as Project;
  lastJson = json;
  restores++;
  saveProject(json);
  saveUI();
  emit();
}

export function undo(): boolean {
  if (readOnly) return false;
  const prev = undoStack.pop();
  if (prev === undefined) return false;
  redoStack.push(lastJson);
  restore(prev);
  return true;
}

export function redo(): boolean {
  if (readOnly) return false;
  const next = redoStack.pop();
  if (next === undefined) return false;
  undoStack.push(lastJson);
  restore(next);
  return true;
}

let saveErrorHandler: (() => void) | null = null;

/** Called (once until saving works again) when the project cannot be saved, e.g. storage is full. */
export function onSaveError(fn: () => void) {
  saveErrorHandler = fn;
}

let quotaWarned = false;
/** Writes are bundled: at most one at a time, and always of the latest project. */
const SAVE_DELAY = 250;
let pendingJson: string | null = null;
let pendingId: string | null = null;
let saveTimer = 0;
let writing: Promise<void> | null = null;
const savedListeners: (() => void)[] = [];
/** Calls `fn` whenever the project has been stored (e.g. to show its size). */
export function onSaved(fn: () => void) {
  savedListeners.push(fn);
}

function saveProject(json: string) {
  if (!currentId) return;
  pendingJson = json;
  pendingId = currentId;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSave(), SAVE_DELAY) as unknown as number;
}

/** Stores the latest project now (also when the page is hidden or closed). */
export async function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  if (writing) await writing;
  const json = pendingJson;
  const id = pendingId;
  if (json === null || !id) return;
  pendingJson = null;
  writing = dbPut('project', projectKey(id), json)
    .then(async () => {
      if (id === currentId) savedBytes = json.length * 2;
      const i = metas.findIndex((m) => m.id === id);
      if (i >= 0) {
        metas[i] = metaFor(id, metas[i].name, json, JSON.parse(json) as Project, metas[i]);
        await writeMetas();
      }
      quotaWarned = false;
      savedListeners.forEach((fn) => fn());
    })
    .catch((e) => {
      console.error(e);
      // Try again with the next change.
      if (pendingJson === null) {
        pendingJson = json;
        pendingId = id;
      }
      if (!quotaWarned) {
        quotaWarned = true;
        saveErrorHandler?.();
      }
    })
    .finally(() => {
      writing = null;
    });
  await writing;
}

/** Whether changes are not stored yet (e.g. to warn before the page is closed). */
export const hasUnsavedChanges = () => pendingJson !== null || writing !== null;

/** Persist the UI state without re-rendering (for settings only one view uses, which updates itself). */
export function saveUI() {
  try {
    const all = { ...ui } as Record<string, unknown>;
    const mine: Record<string, unknown> = {};
    for (const key of PROJECT_UI_KEYS) {
      mine[key] = all[key];
      delete all[key];
    }
    localStorage.setItem(UI_KEY, JSON.stringify(all));
    if (currentId) localStorage.setItem(projectUiKey(currentId), JSON.stringify(mine));
  } catch {
    /* UI state is not important enough to warn about */
  }
}

/** Persist the project (recording an undo step if it changed) and re-render. */
let beforeCommit: ((previous: () => Project) => void) | null = null;

/** Runs `fn` at each commit before the change is stored (same undo step); `previous` reads the last committed project. */
export function onBeforeCommit(fn: (previous: () => Project) => void) {
  beforeCommit = fn;
}

export function commit() {
  if (!readOnly && beforeCommit) {
    let prev: Project | undefined;
    beforeCommit(() => (prev ??= JSON.parse(lastJson) as Project));
  }
  // New codes and documents get their GUID here, once (they keep it from then on).
  ensureGuids(project);
  const json = JSON.stringify(project);
  if (readOnly && json !== lastJson) {
    // Open in another tab: the change is undone (see tabLock.ts).
    project = JSON.parse(lastJson) as Project;
    emit();
    readOnlyHandler?.();
    return;
  }
  if (json !== lastJson) {
    undoStack.push(lastJson);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    redoStack.length = 0;
    lastJson = json;
  }
  saveProject(json);
  saveUI();
  emit();
}

/** A short fingerprint of the project as last committed (FNV-1a hash of its JSON). */
export function projectFingerprint(): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < lastJson.length; i++) {
    hash ^= lastJson.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}-${lastJson.length}`;
}

/** Persist UI state only and re-render. */
export function commitUI() {
  saveUI();
  emit();
}

export function replaceProject(p: Project) {
  project = p;
  // The old ids are gone, so selections and per-item view state no longer apply.
  ui.selectedDocId = null;
  ui.selectedFolderId = null;
  ui.collapsed = [];
  ui.hiddenColumns = [];
  commit();
}
