// The home screen: the projects in this browser (shown at start and with "Projects" in the top
// bar), to open, create, import, rename, copy, download or delete them.

import './home.css';
import {
  deleteProjectInteractive,
  downloadProject,
  duplicateProjectInteractive,
  exportAllProjects,
  importProjectsInteractive,
  newProjectInteractive,
  openProjectInteractive,
  renameProjectInteractive,
} from '../controller/projects';
import { currentProjectId, lastOpenedProjectId, projectList, type ProjectMeta } from '../model/state';
import { h } from './dom';
import { openFaqDialog } from './faqDialog';
import { openLicensesDialog } from './licensesDialog';

let root: HTMLElement | null = null;

const size = (bytes: number) => {
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.max(1, Math.round(kb))} KB` : `${(kb / 1024).toFixed(1)} MB`;
};

function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days < 1 && new Date().toDateString() === d.toDateString()) return `today, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  if (days < 2) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString();
}

/** Shows the home screen while no project is open (call on every render). */
export function renderHome() {
  const open = currentProjectId() !== null;
  document.body.classList.toggle('home-open', !open);
  if (open) {
    root?.remove();
    root = null;
    return;
  }
  if (!root) {
    root = h('div', { class: 'home' });
    document.body.append(root);
  }
  const scroll = root.querySelector('.home-inner')?.scrollTop ?? 0;
  root.replaceChildren(h('div', { class: 'home-inner' }, ...content()));
  root.querySelector('.home-inner')!.scrollTop = scroll;
}

function content(): HTMLElement[] {
  const projects = projectList();
  const last = lastOpenedProjectId();
  const btn = (label: string, cls: string, onClick: () => void, title = '') => h('button', { type: 'button', class: `btn ${cls}`, title, onClick }, label);
  const importBtn = (label: string, title: string) => btn(label, '', importProjectsInteractive, title);
  const fa = (cls: string) => h('i', { class: cls, 'aria-hidden': 'true' });
  return [
    h(
      'header',
      { class: 'home-head' },
      h('h1', {}, 'Better Coding Tool'),
      h('p', { class: 'muted' }, 'Qualitative coding of interviews and pictures, right in your browser. Everything stays on this computer: no account, no servers.'),
    ),
    h('div', { class: 'home-actions' }, h('span', { class: 'grow' }), btn('FAQ', 'ghost', openFaqDialog), btn('Licenses', 'ghost', openLicensesDialog)),
    h(
      'div',
      { class: 'home-title-row' },
      h('h2', { class: 'home-title' }, projects.length ? `Your projects (${projects.length})` : 'Your projects'),
      h('span', { class: 'grow' }),
      projects.length
        ? h(
            'button',
            { type: 'button', class: 'btn small', title: 'All projects in one zip, to keep as a backup or to move to another computer', onClick: exportAllProjects },
            fa('fa-solid fa-download'),
            ' Download all projects',
          )
        : null,
    ),
    h(
      'div',
      { class: 'home-body' },
      projects.length ? null : h('p', { class: 'home-empty' }, 'No projects yet. Start a new project or import one from a file.'),
      h(
        'div',
        { class: 'home-body-actions' },
        btn('＋ New project', 'primary', newProjectInteractive),
        importBtn('Import a project of this app (.zip, .json)…', 'A project exported from this app, or a zip of all projects'),
        importBtn('Import from MAXQDA, NVivo, ATLAS.ti… (.qdpx)', 'A REFI-QDA project (.qdpx) exported from MAXQDA, NVivo, ATLAS.ti, QualCoder and others'),
      ),
      projects.length ? h('div', { class: 'home-list' }, ...projects.map((m) => projectCard(m, m.id === last))) : null,
    ),
    h('p', { class: 'muted small home-note' }, 'Projects are saved in this browser only. Download them regularly to keep a backup — clearing the browser’s data for this site deletes them.'),
  ];
}

function projectCard(m: ProjectMeta, isLast: boolean): HTMLElement {
  const icon = (cls: string, title: string, onClick: () => void, danger = false) =>
    h(
      'button',
      {
        type: 'button',
        class: 'icon-btn' + (danger ? ' danger' : ''),
        title,
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          onClick();
        },
      },
      h('i', { class: cls, 'aria-hidden': 'true' }),
    );
  return h(
    'div',
    { class: 'home-card' + (isLast ? ' last' : ''), role: 'button', tabindex: '0', title: `Open “${m.name}”`, onClick: () => openProjectInteractive(m.id), onKeydown: (e: KeyboardEvent) => e.key === 'Enter' && openProjectInteractive(m.id) },
    h(
      'div',
      { class: 'home-card-main' },
      h('div', { class: 'home-card-name' }, m.name, isLast ? h('span', { class: 'ai-tag' }, 'last opened') : null),
      h(
        'div',
        { class: 'muted small' },
        [m.coderName ? `Coder ${m.coderName}` : null, `${m.docs} document${m.docs === 1 ? '' : 's'}`, size(m.bytes), `opened ${when(m.openedAt)}`].filter(Boolean).join(' · '),
      ),
    ),
    h(
      'div',
      { class: 'home-card-tools' },
      icon('fa-solid fa-pen', 'Rename', () => renameProjectInteractive(m.id)),
      icon('fa-regular fa-copy', 'Make a copy', () => duplicateProjectInteractive(m.id)),
      icon('fa-solid fa-download', 'Download this project (zip)', () => downloadProject(m.id)),
      icon('fa-solid fa-trash', 'Delete this project permanently…', () => deleteProjectInteractive(m.id), true),
    ),
  );
}
