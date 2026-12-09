// The document area: header, text with highlights, coder columns, and the code box.

import './document.css';
import {
  acceptMatchingSegments,
  applyConsolidationInteractive,
  resumeConsolidation,
  setDocDoneInteractive,
  setTextColored,
  setTextWidth,
  showConsolidationHistory,
  startConsolidationInteractive,
  stopConsolidation,
} from '../../controller/comparison';
import { setChallengeMode } from '../../controller/challenges';
import { compareCodings, decisionOf, isDocDone, isFromConsolidation, matchingItems, progress } from '../../model/consolidation';
import { setTextZoom, TEXT_ZOOM } from '../../controller/preferences';
import { currentDoc, folderPath, isImageDoc } from '../../model/documents';
import { activeConsolidation, activeLayer, consolidations, layerSegments } from '../../model/layers';
import { project, ui } from '../../model/state';
import { comparedColumns, TEXT_KEY } from '../../model/table';
import type { Doc } from '../../model/types';
import { h } from '../dom';
import { closeCodeBox, initCodeBox } from './codeBox';
import { createImageView, hideImageView, renderImageView } from './imageView';
import { closeFind, createFindBar, findOpen, openFind, refreshFind } from './find';
import { hidePins, initPins } from './pins';
import { createMinimap, scheduleMinimap } from './minimap';
import { buildColumns, layoutColumns, makeColumnDraggable, makeResizable, scheduleLayout, setFixedWidth } from './columns';
import {
  applyHighlights,
  clearText,
  createTextArea,
  hlSupported,
  lineCount,
  renderedContent,
  renderedDocId,
  renderText,
  textBody,
  textCol,
  textHeadActions,
} from './textView';

let root: HTMLElement;
let headerEl: HTMLElement;
/** The picture document shown, if one is. */
let imageDocId: string | null = null;
let onPopout: (() => void) | null = null;

/** What the text's ⧉ button does (open the text in a separate window or bring it back). */
export function setViewerPopoutHandler(fn: () => void) {
  onPopout = fn;
}

export function initDocumentView(el: HTMLElement, empty: HTMLElement) {
  root = el;
  headerEl = h('div', { class: 'viewer-header' });
  root.append(headerEl, h('div', { class: 'viewer-body' }, createTextArea(), createMinimap(), createImageView()), empty);
  // The find bar drops down from the text column's header, under its Find button.
  textHeadActions.parentElement!.append(createFindBar());
  makeColumnDraggable(textCol, TEXT_KEY);
  makeResizable(textCol, setTextWidth);
  initCodeBox();
  initPins();
  new ResizeObserver(() => {
    scheduleLayout();
    scheduleMinimap(renderedDocId);
  }).observe(textBody);
}

export function renderDocumentView() {
  const doc = currentDoc();
  root.classList.toggle('is-empty', !doc);
  if (!doc) {
    closeCodeBox();
    hidePins();
    clearText();
    closeFind();
    scheduleMinimap(null);
    return;
  }
  root.classList.toggle('is-image', isImageDoc(doc));
  if (isImageDoc(doc)) {
    // A picture: no text, columns or minimap (see imageView.ts).
    if (doc.id !== imageDocId) closeCodeBox();
    imageDocId = doc.id;
    if (renderedDocId) {
      hidePins();
      clearText();
    }
    closeFind();
    scheduleMinimap(null);
    renderHeader(doc);
    renderImageView(doc);
    return;
  }
  imageDocId = null;
  hideImageView();
  if (doc.id !== renderedDocId || doc.content !== renderedContent) {
    closeCodeBox();
    hidePins();
    renderText(doc);
  }
  renderHeader(doc);
  renderTextHead();
  setFixedWidth(textCol, ui.textWidth);
  buildColumns(doc);
  applyHighlights(doc);
  layoutColumns();
  scheduleMinimap(doc.id);
  refreshFind();
}

/** The text column's header button that colors all coded text (otherwise only on hover). */
function renderTextHead() {
  const on = ui.colorText && ui.showCodes;
  textCol.style.setProperty('--text-zoom', String(ui.textZoom));
  const zoom = Math.round(ui.textZoom * 100);
  textHeadActions.replaceChildren(
    h('button', { class: 'icon-btn head-btn toggle find-btn' + (findOpen() ? ' on' : ''), title: 'Find in this document (⌘F / Ctrl+F)', onClick: () => (findOpen() ? closeFind() : openFind()) }, '🔍 Find'),
    h(
      'span',
      { class: 'text-zoom', title: 'Text size' },
      h('button', { class: 'icon-btn head-btn', title: 'Smaller text', disabled: ui.textZoom <= TEXT_ZOOM.min, onClick: () => setTextZoom(ui.textZoom - TEXT_ZOOM.step) }, 'A−'),
      h('button', { class: 'icon-btn head-btn text-zoom-value', title: 'Normal size (100 %)', onClick: () => setTextZoom(1) }, `${zoom} %`),
      h('button', { class: 'icon-btn head-btn', title: 'Larger text', disabled: ui.textZoom >= TEXT_ZOOM.max, onClick: () => setTextZoom(ui.textZoom + TEXT_ZOOM.step) }, 'A+'),
    ),
    h(
      'button',
      {
        class: 'icon-btn head-btn toggle' + (on ? ' on' : ''),
        'aria-pressed': String(on),
        disabled: !ui.showCodes,
        title: ui.showCodes
          ? on
            ? 'Coded text is colored · click to show plain text (passages are then highlighted on hover)'
            : 'Color all coded text in its code’s color (otherwise only the passage under the mouse is highlighted)'
          : 'Codes are hidden (View ▾)',
        onClick: () => setTextColored(!ui.colorText),
      },
      'Highlight coded segments',
    ),
  );
}

function renderHeader(doc: Doc) {
  const path = folderPath(doc.folderId);
  const layer = activeLayer();
  const count = layerSegments(layer).filter((s) => s.docId === doc.id).length;
  const into = layer === 'consolidated' ? ' · New codes go into the consolidated coding' : doc.image ? ' · Drag on the picture to code a region' : ' · Select text to code it';
  headerEl.replaceChildren(
    h('div', { class: 'vh-title' }, path ? h('span', { class: 'vh-path' }, `${path} / `) : null, doc.name),
    h(
      'div',
      { class: 'vh-meta' },
      `${doc.image ? `Picture ${doc.image.width} × ${doc.image.height} px` : `${lineCount()} lines`} · ${count} ${layer === 'consolidated' ? 'consolidated' : 'coded'} segment${count === 1 ? '' : 's'}${into}`,
    ),
    h(
      'div',
      { class: 'vh-actions' },
      ...(activeConsolidation() ? [] : consolidationTools(doc)),
      project.externalCodings.length ? challengeToggle(doc) : null,
      h(
        'button',
        { id: 'btn-popout-viewer', class: 'icon-btn popout-btn', title: 'Open in a separate window', onClick: () => onPopout?.() },
        '⧉',
      ),
    ),
  );
  // In consolidation mode, its tools get a row of their own below the title.
  if (activeConsolidation()) headerEl.append(h('div', { class: 'cons-bar' }, ...consolidationTools(doc)));
  if (!hlSupported) {
    headerEl.append(
      h('div', { class: 'vh-warn' }, 'This browser does not support colored text highlights; codes are still shown in the columns.'),
    );
  }
}

/**
 * Consolidation in the header: outside consolidation mode, starting one or continuing an earlier
 * one; in it, the consolidation's name, progress in this document, "done", the agreement tools,
 * the history, applying the result, and leaving the mode.
 */
function consolidationTools(doc: Doc): HTMLElement[] {
  const x = activeConsolidation();
  if (!x) {
    const existing = consolidations();
    const others = project.externalCodings.some((e) => !e.consolidation);
    const out: HTMLElement[] = [];
    if (others) {
      out.push(
        h(
          'button',
          {
            class: 'btn small',
            title: 'Build an agreed coding from chosen coders’ codings: accept or reject each of their segments; every decision is recorded',
            onClick: () => startConsolidationInteractive(),
          },
          'Start consolidation',
        ),
      );
    }
    if (existing.length === 1) {
      out.push(h('button', { class: 'btn small', title: `Continue consolidating into “${existing[0].coderName}”`, onClick: () => resumeConsolidation(existing[0]) }, 'Continue consolidation'));
    } else if (existing.length > 1) {
      const select = h(
        'select',
        { class: 'field small', title: 'Continue an earlier consolidation' },
        h('option', { value: '' }, 'Continue consolidation…'),
        ...existing.map((e) => h('option', { value: e.id }, e.coderName)),
      );
      select.addEventListener('change', () => {
        const chosen = existing.find((e) => e.id === select.value);
        if (chosen) resumeConsolidation(chosen);
      });
      out.push(select);
    }
    return out;
  }
  const p = progress(x, doc.id);
  const done = isDocDone(doc.id);
  const doneBox = h('input', { type: 'checkbox', checked: done });
  doneBox.addEventListener('change', () => setDocDoneInteractive(doc, doneBox.checked));
  return [
    h(
      'span',
      { class: 'cons-mode', title: `Consolidating the codings of ${x.consolidation!.coders.map((c) => c.name).join(', ')}` },
      h('strong', {}, x.coderName),
      h('span', { class: 'muted' }, ` · ${p.accepted} accepted · ${p.rejected} rejected · ${p.pending} open`),
    ),
    h('label', { class: 'cons-done', title: 'Mark this document as consolidated (applying can be limited to documents marked done)' }, doneBox, ' Done'),
    ...(ui.showCodes ? agreementTools(doc) : []),
    h('button', { class: 'btn small', title: 'Every accept and reject, with notes', onClick: () => showConsolidationHistory(x) }, 'History'),
    h('button', { class: 'btn small', title: 'Give the consolidated coding to coders: replace their coding or add to it', onClick: () => applyConsolidationInteractive(x) }, 'Apply…'),
    h('button', { class: 'btn small', title: 'Leave consolidation mode (you can continue later)', onClick: () => stopConsolidation() }, 'Stop'),
  ];
}

/**
 * While consolidating: how many passages the shown involved coders agree and differ on, and a
 * button that accepts all agreed passages into the consolidated coding.
 */
function agreementTools(doc: Doc): HTMLElement[] {
  const cols = comparedColumns();
  if (cols.length < 2) {
    return [h('span', { class: 'agree-summary muted', title: 'Matches are found between the involved coders’ columns that are shown' }, 'Show two or more involved coders to compare')];
  }
  const agreement = [...compareCodings(doc, cols).values()];
  const items = matchingItems(doc, cols);
  const pending = items.filter((i) => i.from.some((f) => !isFromConsolidation(f.seg) && decisionOf(f.coderKey, f.seg.id)?.status !== 'accepted')).length;
  const differ = agreement.filter((a) => a.status !== 'match').length;
  const names = cols.map((c) => c.name).join(', ');
  return [
    h(
      'span',
      {
        class: 'agree-summary',
        title: `Compared: ${names} (hide a column in View ▾ to leave it out).\n= all have the same code on the same lines\n≈ others have the code on overlapping but different lines\n≠ not coded like this by everyone`,
      },
      h('span', { class: 'agree-mark match' }, '='),
      ` ${items.length} agree `,
      h('span', { class: 'agree-mark missing' }, '≠'),
      ` ${differ} differ`,
    ),
    h(
      'button',
      {
        class: 'btn small',
        disabled: !pending,
        title: pending
          ? `Add the ${pending} passage${pending === 1 ? '' : 's'} on which ${names} agree to the consolidated coding`
          : items.length
            ? 'All passages the coders agree on are already accepted'
            : 'The coders do not have the same code on the same lines anywhere in this document',
        onClick: () => acceptMatchingSegments(doc),
      },
      pending ? `⇉ Accept ${pending} matching` : '⇉ Accept matching',
    ),
  ];
}

/** Switches challenge mode, showing how many codes of this document you challenged. */
function challengeToggle(doc: Doc): HTMLElement {
  const n = project.challenges.filter((c) => c.docId === doc.id).length;
  return h(
    'button',
    {
      class: 'btn small toggle-challenge' + (ui.challengeMode ? ' on' : ''),
      'aria-pressed': String(ui.challengeMode),
      title: ui.challengeMode
        ? 'Challenge mode is on: hover a code in another coder’s column and click ⚑ to challenge it with a comment'
        : 'Challenge mode: review other coders’ codes and challenge the ones you do not agree with',
      onClick: () => setChallengeMode(!ui.challengeMode),
    },
    `⚑ Challenge${n ? ` · ${n}` : ''}`,
  );
}
