// Entry point. The app follows model–view–controller:
//   model/       data, rules, persistence and file formats (no DOM, no dialogs)
//   view/        rendering and DOM events; reads the model, sends user actions to controllers
//   controller/  handles user actions: asks and confirms, updates the model, gives feedback
// Every committed change to the model notifies subscribers, which re-render the whole view.

// Global styles first, so the styles of the views (imported by their modules) come after them.
import './view/global.css';
import { commit, flushSave, loadSavedProject, onSaveError, project, subscribe } from './model/state';
import { pruneImages } from './model/imageStore';
import { initApp, renderApp } from './view/app';
import { notify } from './view/feedback';
import { openStartDialog } from './view/startDialog';

onSaveError(() =>
  notify('Saving in the browser failed (its storage is probably full). Export your project now so you do not lose work.', 'Could not save'),
);
// Store the latest changes when the page is hidden or closed (saving is otherwise bundled).
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flushSave());
window.addEventListener('pagehide', () => void flushSave());

async function start() {
  await loadSavedProject();
  initApp();
  subscribe(renderApp);
  commit();
  // Pictures no document uses any more (deleted last session, or of a replaced project).
  void pruneImages(new Set(project.docs.flatMap((d) => (d.image ? [d.image.id] : []))));
  // First use: ask for the coder's name, and whether to start a new project or open one.
  if (!project.coderName) openStartDialog({ firstUse: true });
}
void start();
