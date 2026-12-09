// The top bar (projects, project menu, coder name, undo/redo, view, compare and export menus, theme) and the page-wide buttons,
// menus and keyboard shortcuts.

import './topbar.css';
import {
  deleteCodebookInteractive,
  setCodeFilterOption,
  setCodeSort,
  setCodeView,
  toggleAllCodesCollapsed,
} from '../controller/codes';
import { addFilesFromPicker, addSampleDocument, createFolder, toggleAllFoldersCollapsed } from '../controller/documents';
import { redoChange, undoChange } from '../controller/history';
import { addCoderInteractive, cycleTheme, forgetCoderNow, renameCoderInteractive, switchCoderTo } from '../controller/preferences';
import { projectCoders } from '../model/projectCoders';
import {
  exportCodebook,
  exportProject,
  hasChangesNotDownloaded,
  exportQdpx,
  exportSegmentsCSV,
  exportTableCSV,
  importCodebookCsvInteractive,
  importCodebookInteractive,
  importCoderInteractive,
} from '../controller/transfer';
import { removeCoderInteractive } from '../controller/comparison';
import { canRedo, canUndo, currentProjectId, currentProjectMeta, onSaved, project, readOnly, savedBytes, ui } from '../model/state';
import type { UIState } from '../model/types';
import { clearCodeSelection, copySelectedCodes, deleteSelectedCodes, renderDocScope, setCodebookFilter } from './codebookList';
import { openChallengeReview } from './challengeReview';
import { toast } from './feedback';
import { openOccurrenceView } from './occurrenceView';
import { openAiCodeDialog } from './aiCodeDialog';
import { openCodeCreateDialog } from './codeCreateDialog';
import { codebookTableHasFocus, onCodebookTableToggle, toggleCodebookTable } from './codebookTable';
import { h, iconLabel } from './dom';
import { duplicateProjectInteractive, goHome, renameProjectInteractive } from '../controller/projects';
import { clearDocSelection, deleteSelectedItems, toggleDocSelectMode } from './tree';
import { closeViewMenu, initViewMenu, viewMenu } from './viewMenu';
import { byId, onEveryDocument } from './windows';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const onClick = (id: string, fn: () => void) => $(id).addEventListener('click', fn);
const radios = (name: string) => document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);
const withOpenProject = (fn: (id: string) => unknown) => {
  const id = currentProjectId();
  if (id) void fn(id);
};

const THEME_LABELS: Record<UIState['theme'], string> = { auto: '◐ Auto', light: '☀ Light', dark: '☾ Dark' };

let coderBtn: HTMLButtonElement;
let coderList: HTMLElement;
let projectName: HTMLElement;
let saveStatus: HTMLElement;
let backupStatus: HTMLButtonElement;
let undoBtn: HTMLButtonElement;
let redoBtn: HTMLButtonElement;
let themeBtn: HTMLButtonElement;
let filterSubcodes: HTMLInputElement;
let filterDescriptions: HTMLInputElement;
let filterOptions: HTMLElement;
let viewMenuSlot: HTMLElement;

export function initTopbar() {
  coderBtn = $<HTMLButtonElement>('btn-coder');
  coderList = $('coder-list');
  projectName = $('project-name');
  onSaved(showSaveStatus);
  saveStatus = $('save-status');
  backupStatus = $<HTMLButtonElement>('backup-status');
  backupStatus.addEventListener('click', exportProject);
  undoBtn = $<HTMLButtonElement>('btn-undo');
  redoBtn = $<HTMLButtonElement>('btn-redo');
  themeBtn = $<HTMLButtonElement>('btn-theme');
  viewMenuSlot = $('view-menu-slot');
  initViewMenu();

  // Documents, codebook, other coders
  onClick('btn-add-files', addFilesFromPicker);
  onClick('btn-add-folder', () => createFolder());
  onClick('btn-empty-add', addFilesFromPicker);
  onClick('btn-sample', addSampleDocument);
  onClick('btn-add-code', () => openCodeCreateDialog('code'));
  onClick('btn-auto-code', () => openCodeCreateDialog('auto'));
  onClick('btn-ai-code', () => void openAiCodeDialog());
  onClick('btn-codebook-table', toggleCodebookTable);
  onCodebookTableToggle((open) => {
    const btn = byId('btn-codebook-table');
    btn?.classList.toggle('on', open);
    btn?.replaceChildren(...iconLabel(open ? 'fa-solid fa-xmark' : 'fa-solid fa-table', open ? 'Close table' : 'Table'));
    if (btn) btn.title = open ? 'Back to the document text' : 'Edit the codebook as a spreadsheet, in place of the text';
  });
  byId('btn-codebook-table')?.replaceChildren(...iconLabel('fa-solid fa-table', 'Table'));
  byId('btn-codebook-table')!.title = 'Edit the codebook as a spreadsheet, in place of the text';
  onClick('btn-select-docs', toggleDocSelectMode);
  onClick('btn-toggle-codes', toggleAllCodesCollapsed);
  onClick('btn-docs-collapse', toggleAllFoldersCollapsed);

  // Esc ends selecting; Delete/Backspace deletes the selection of the panel used last; ⌘C / Ctrl+C
  // copies the selected codes' names (unless text is selected).
  let lastPanel: 'docs' | 'codes' = 'docs';
  // On the panels' contents, which go along when a panel moves to a separate window.
  for (const [sel, name] of [['.panel.docs', 'docs'], ['.panel.codes', 'codes']] as const) {
    for (const child of document.querySelector(sel)?.children ?? []) child.addEventListener('pointerdown', () => (lastPanel = name));
  }
  onEveryDocument((doc) => doc.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable]') || doc.querySelector('dialog[open]')) return;
    // The codebook table uses these keys itself (e.g. Delete clears cells).
    if (codebookTableHasFocus()) return;
    if (e.key === 'Escape') {
      clearDocSelection();
      clearCodeSelection();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      const done = lastPanel === 'codes' ? deleteSelectedCodes() : deleteSelectedItems();
      if (done) e.preventDefault();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && lastPanel === 'codes' && doc.getSelection()?.isCollapsed !== false) {
      if (copySelectedCodes()) e.preventDefault();
    }
  }));

  // Import and export
  onClick('btn-compare-coder', importCoderInteractive);
  onClick('btn-review-challenge', () =>
    project.externalCodings.length ? openChallengeReview() : toast('Add another coder first (Compare ▾ → Add a coder to compare).', 4500),
  );
  onClick('btn-code-occurrence', () =>
    project.externalCodings.length ? openOccurrenceView() : toast('Add another coder first (Compare ▾ → Add a coder to compare).', 4500),
  );
  onClick('btn-import-codebook', importCodebookInteractive);
  onClick('btn-import-codebook-csv', importCodebookCsvInteractive);
  onClick('btn-delete-codebook', deleteCodebookInteractive);
  onClick('btn-export-project', exportProject);
  onClick('btn-export-qdpx', exportQdpx);
  onClick('btn-export-table-current', () => exportTableCSV('current'));
  onClick('btn-export-table-all', () => exportTableCSV('all'));
  onClick('btn-export-segments', exportSegmentsCSV);
  onClick('btn-export-codebook', () => exportCodebook('json'));
  onClick('btn-export-codebook-csv', () => exportCodebook('csv'));
  onClick('btn-export-codebook-qdc', () => exportCodebook('qdc'));
  onClick('btn-new-project', goHome);
  onClick('btn-close-project', goHome);
  onClick('btn-rename-project', () => withOpenProject(renameProjectInteractive));
  onClick('btn-copy-project', () => withOpenProject(duplicateProjectInteractive));
  onClick('btn-download-project', exportProject);

  // Codebook filter, sort and display
  const codeSearch = $<HTMLInputElement>('code-search');
  codeSearch.addEventListener('input', () => setCodebookFilter(codeSearch.value));
  codeSearch.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    codeSearch.value = '';
    setCodebookFilter('');
  });
  for (const r of radios('code-sort')) r.addEventListener('change', () => setCodeSort(r.value as UIState['codeSort']));
  for (const r of radios('code-view')) r.addEventListener('change', () => setCodeView(r.value as UIState['codeView']));
  filterSubcodes = $<HTMLInputElement>('filter-subcodes');
  filterDescriptions = $<HTMLInputElement>('filter-descriptions');
  filterOptions = $('btn-filter-options');
  filterSubcodes.addEventListener('change', () => setCodeFilterOption('codeFilterSubcodes', filterSubcodes.checked));
  filterDescriptions.addEventListener('change', () => setCodeFilterOption('codeFilterDescriptions', filterDescriptions.checked));
  // Ticking options keeps these menus open.
  for (const m of document.querySelectorAll('.keep-open')) m.addEventListener('click', (e) => e.stopPropagation());

  themeBtn.addEventListener('click', cycleTheme);
  undoBtn.addEventListener('click', undoChange);
  redoBtn.addEventListener('click', redoChange);
  onEveryDocument((doc) => doc.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    // Leave text fields their own undo, and don't change the project under an open dialog.
    const t = e.target as HTMLElement;
    if (t.closest?.('input, textarea, select, [contenteditable]') || doc.querySelector('dialog[open]')) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoChange();
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault();
      redoChange();
    }
  }));

  // Dropdown menus: a .menu-toggle button opens the .menu-list next to it; any click closes them.
  const menuLists = [...document.querySelectorAll<HTMLElement>('.menu-list')];
  for (const toggle of document.querySelectorAll<HTMLElement>('.menu-toggle')) {
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const list = toggle.nextElementSibling as HTMLElement;
      const open = list.hidden;
      menuLists.forEach((m) => (m.hidden = true));
      closeViewMenu();
      list.hidden = !open;
    });
  }
  onEveryDocument((doc) => doc.addEventListener('click', () => menuLists.forEach((m) => (m.hidden = true))));
}

export function renderTopbar() {
  if (ui.theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = ui.theme;
  themeBtn.textContent = THEME_LABELS[ui.theme] ?? THEME_LABELS.auto;
  themeBtn.title = 'Color theme (click to switch between automatic, light and dark)';
  for (const r of radios('code-sort')) r.checked = r.value === ui.codeSort;
  for (const r of radios('code-view')) r.checked = r.value === ui.codeView;
  filterSubcodes.checked = ui.codeFilterSubcodes;
  filterDescriptions.checked = ui.codeFilterDescriptions;
  // Highlighted while the filter works differently from the default.
  filterOptions.classList.toggle('on', !ui.codeFilterSubcodes || !ui.codeFilterDescriptions || ui.codeDocScope !== 'all' || ui.codeOnlyCoded);
  const docScope = document.getElementById('filter-doc-scope');
  if (docScope) renderDocScope(docScope);
  viewMenuSlot.replaceChildren(viewMenu());
  renderCoderMenu();
  undoBtn.disabled = !canUndo();
  redoBtn.disabled = !canRedo();
  showSaveStatus();
  // The open project's name (and whether it is read-only here, see tabLock.ts).
  const name = currentProjectMeta()?.name ?? '';
  document.title = name ? `${name} · Better Coding Tool` : 'Better Coding Tool';
  projectName.replaceChildren(name, ...(readOnly ? [' ', h('span', { class: 'readonly-badge', title: 'This project is open in another tab of this browser; changes here are not kept.' }, 'Read-only')] : []));
  // Whether the latest changes are also in a downloaded copy; clicking downloads one.
  const pending = hasChangesNotDownloaded();
  backupStatus.hidden = !pending && !ui.backedUp;
  backupStatus.classList.toggle('pending', pending);
  backupStatus.disabled = !pending;
  backupStatus.textContent = pending
    ? '● Not downloaded'
    : `✓ Downloaded ${ui.backedUp ? new Date(ui.backedUp.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`;
  backupStatus.title = pending
    ? 'Your latest changes are only saved in this browser. Click to download a copy of the project (.zip).'
    : 'A downloaded copy contains all your changes.';
}

/** Removes another coder: with their coding (after asking), or only from the list if they have none. */
function removeCoder(name: string) {
  const x = project.externalCodings.find((e) => e.coderName === name);
  if (x && (x.segments.length || x.memos.length)) removeCoderInteractive(x);
  else forgetCoderNow(name);
}

/** How much the browser stores for the project (updated after every save). */
function showSaveStatus() {
  const kb = savedBytes / 1024;
  saveStatus.textContent = savedBytes ? `Saved in browser · ${kb < 1024 ? `${kb.toFixed(0)} KB` : `${(kb / 1024).toFixed(1)} MB`}` : '';
}

/** The coder menu: everyone coding in this project (switch with a click), a new coder, renaming. */
function renderCoderMenu() {
  coderBtn.replaceChildren(h('span', { class: 'muted' }, 'Coder '), h('strong', {}, project.coderName || 'Your name'), ' ▾');
  const item = (label: Node | string, title: string, fn: () => void, extra = '') =>
    h('button', { class: `coder-item${extra}`, title, onClick: fn }, label);
  const coders = projectCoders();
  coderList.replaceChildren(
    h('div', { class: 'view-title' }, 'Coding as'),
    ...coders.map((c) => {
      const current = c.name === project.coderName;
      const work = `${c.segments} code${c.segments === 1 ? '' : 's'}${c.memos ? ` · ${c.memos} memo${c.memos === 1 ? '' : 's'}` : ''}`;
      return h(
        'div',
        { class: 'coder-row' + (current ? ' current' : '') },
        item(
          h('span', { class: 'coder-item-label' }, h('span', { class: 'coder-check' }, current ? '✓' : ''), h('span', { class: 'grow' }, c.name), h('span', { class: 'muted' }, work)),
          current ? 'You are coding as this coder' : `Code as “${c.name}” from now on (earlier codes keep their author)`,
          () => switchCoderTo(c.name),
        ),
        current ? null : h('button', { class: 'icon-btn', title: `Rename “${c.name}” (an existing name merges the two)`, onClick: (e: MouseEvent) => (e.stopPropagation(), renameCoderInteractive(c.name)) }, '✎'),
        current ? null : h('button', { class: 'icon-btn', title: c.segments || c.memos ? `Remove “${c.name}” and their coding` : `Remove “${c.name}” from the list`, onClick: (e: MouseEvent) => (e.stopPropagation(), removeCoder(c.name)) }, h('i', { class: 'fa-solid fa-trash', 'aria-hidden': 'true' })),
      );
    }),
    h('div', { class: 'menu-sep' }),
    item('＋ New coder…', 'Add a coder and code as them from now on', addCoderInteractive),
    item(`✎ Rename “${project.coderName || 'Your name'}”…`, 'Rename the current coder, also as author of their codes and memos', () => renameCoderInteractive()),
  );
}
