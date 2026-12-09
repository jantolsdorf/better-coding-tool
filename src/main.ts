// Entry point. The app follows model–view–controller:
//   model/       data, rules, persistence and file formats (no DOM, no dialogs)
//   view/        rendering and DOM events; reads the model, sends user actions to controllers
//   controller/  handles user actions: asks and confirms, updates the model, gives feedback
// Every committed change to the model notifies subscribers, which re-render the whole view.

// Global styles first, so the styles of the views (imported by their modules) come after them.
import './view/global.css';
import { flushSave, loadProjectList, onReadOnlyChange, onSaveError, subscribe, usedImageIds } from './model/state';
import { pruneImages } from './model/imageStore';
import { initApp, renderApp } from './view/app';
import { notify, toast } from './view/feedback';

onSaveError(() =>
  notify('Saving in the browser failed (its storage is probably full). Export your project now so you do not lose work.', 'Could not save'),
);
// Store the latest changes when the page is hidden or closed (saving is otherwise bundled).
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flushSave());
window.addEventListener('pagehide', () => void flushSave());

onReadOnlyChange(() => toast('This project is open in another tab, so it is read-only here: the change was not kept.', 5000));

async function start() {
  await loadProjectList();
  initApp();
  subscribe(renderApp);
  // No project is open yet: the home screen lists them (the last one opened is marked).
  renderApp();
  // Pictures no project uses any more (of deleted projects or documents).
  void pruneImages(usedImageIds());
}
void start();
