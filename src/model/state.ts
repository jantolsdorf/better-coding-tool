// The application state: the project (documents, codes, coding) and the view state (UIState),
// their persistence (the project in the browser database, see db.ts; the view state in local
// storage), change notification, and undo/redo.

import { ensureGuids } from './guids';
import { dbGet, dbPut } from './db';
import { emptyProject, parseProject } from './parse';
import type { Project, UIState } from './types';

/** Where projects were saved before the browser database (moved there once, see loadSavedProject). */
const LEGACY_PROJECT_KEY = 'bct:project:v1';
const PROJECT_DB_KEY = 'current';
const UI_KEY = 'bct:ui:v1';

/**
 * Reads the saved project (call once, before the app is drawn). A project still in local storage
 * from older versions is moved to the database; it is removed there only once it is stored.
 */
export async function loadSavedProject() {
  let raw: string | undefined;
  try {
    raw = await dbGet<string>('project', PROJECT_DB_KEY);
  } catch (e) {
    console.error('Could not read the saved project', e);
  }
  const legacy = raw ? null : localStorage.getItem(LEGACY_PROJECT_KEY);
  if (legacy) raw = legacy;
  if (!raw) return;
  try {
    project = parseProject(JSON.parse(raw));
  } catch (e) {
    console.error('Could not load saved project', e);
    return;
  }
  lastJson = JSON.stringify(project);
  savedBytes = lastJson.length * 2;
  if (legacy) {
    try {
      await dbPut('project', PROJECT_DB_KEY, lastJson);
      localStorage.removeItem(LEGACY_PROJECT_KEY);
    } catch (e) {
      console.error('Could not move the project to the browser database', e);
    }
  }
}

function loadUI(): UIState {
  const defaults: UIState = {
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
  };
  try {
    const saved = JSON.parse(localStorage.getItem(UI_KEY) ?? '{}');
    // Older versions only stored hidden coders.
    if (Array.isArray(saved.hiddenExternal)) {
      saved.hiddenColumns = [...(saved.hiddenColumns ?? []), ...saved.hiddenExternal];
      delete saved.hiddenExternal;
    }
    return { ...defaults, ...saved };
  } catch {
    return defaults;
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
  const prev = undoStack.pop();
  if (prev === undefined) return false;
  redoStack.push(lastJson);
  restore(prev);
  return true;
}

export function redo(): boolean {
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
let saveTimer = 0;
let writing: Promise<void> | null = null;
const savedListeners: (() => void)[] = [];
/** Calls `fn` whenever the project has been stored (e.g. to show its size). */
export function onSaved(fn: () => void) {
  savedListeners.push(fn);
}

function saveProject(json: string) {
  pendingJson = json;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSave(), SAVE_DELAY) as unknown as number;
}

/** Stores the latest project now (also when the page is hidden or closed). */
export async function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  if (writing) await writing;
  const json = pendingJson;
  if (json === null) return;
  pendingJson = null;
  writing = dbPut('project', PROJECT_DB_KEY, json)
    .then(() => {
      savedBytes = json.length * 2;
      quotaWarned = false;
      savedListeners.forEach((fn) => fn());
    })
    .catch((e) => {
      console.error(e);
      // Try again with the next change.
      pendingJson ??= json;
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
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {
    /* UI state is not important enough to warn about */
  }
}

/** Persist the project (recording an undo step if it changed) and re-render. */
export function commit() {
  // New codes and documents get their GUID here, once (they keep it from then on).
  ensureGuids(project);
  const json = JSON.stringify(project);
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
