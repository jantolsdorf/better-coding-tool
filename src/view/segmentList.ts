// The coded segments panel: the passages of the open document in the active coding.

import './segmentList.css';
import { removeSegment } from '../controller/coding';
import { removeMemo } from '../controller/memos';
import { currentDoc } from '../model/documents';
import { activeLayer, layerCodes, layerSegments } from '../model/layers';
import { lineLabel } from '../model/lines';
import { memosOf } from '../model/memos';
import { ui } from '../model/state';
import { cachedImageUrl } from '../model/imageStore';
import type { Doc, Memo, Rect, Segment } from '../model/types';
import { openCodeDialog } from './codeDialog';
import { focusRegion } from './document/imageView';
import { activeSegment, onActiveSegmentChange, pinSegment } from './document/pins';
import { focusSegment, setHoverRange } from './document/textView';
import { h, hexToRgba } from './dom';

export const title = "Labeled segments";

export function initSegmentList(container: HTMLElement) {
  // Clicking a bracket in the text margin highlights the matching card here.
  document.addEventListener('bct:segment-selected', (e) => {
    const card = container.querySelector<HTMLElement>(`[data-id="${(e as CustomEvent<string>).detail}"]`);
    if (!card) return;
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    card.classList.remove('flash');
    void card.offsetWidth;
    card.classList.add('flash');
  });
}

let listEl: HTMLElement | null = null;

// The card of the clicked segment stays highlighted (see pins.ts), and is scrolled into view.
onActiveSegmentChange((id) => {
  listEl?.querySelectorAll<HTMLElement>('.seg-card').forEach((card) => {
    const on = !!id && card.dataset.id === id && !card.classList.contains('memo-card');
    card.classList.toggle('active', on);
    if (on) card.scrollIntoView({ block: 'nearest' });
  });
});

export function renderSegmentList(container: HTMLElement, countEl: HTMLElement, titleEl: HTMLElement) {
  listEl = container;
  titleEl.textContent = activeLayer() === 'consolidated' ? 'Consolidated segments' : title;
  const doc = currentDoc();
  if (!doc) {
    countEl.textContent = '';
    container.replaceChildren(h('p', { class: 'muted pad' }, 'Open a document to see its coded segments.'));
    return;
  }
  const allSegs = layerSegments().filter((s) => s.docId === doc.id);
  const allMemos = memosOf(doc.id);
  // The Codes / Memos switches (View ▾) also apply to this list.
  const segs = (ui.showCodes ? allSegs : []).sort((a, b) => a.start - b.start || a.end - b.end);
  const memos = ui.showMemos ? allMemos : [];
  countEl.textContent = String(segs.length);
  if (!segs.length && !memos.length) {
    const hidden = allSegs.length + allMemos.length > 0;
    container.replaceChildren(
      h('p', { class: 'muted pad' }, hidden
        ? 'Codes and memos are hidden. Turn them on again under View ▾ above the text.'
        : 'Nothing coded yet. Highlight a passage in the text and type a code (or “memo: …”).'),
    );
    return;
  }
  // Segments and memos in text order; memos look like sticky notes.
  const cards = [
    ...segs.map((s) => ({ start: s.start, end: s.end, el: () => segmentCard(doc, s) })),
    ...memos.map((m) => ({ start: m.start, end: m.end, el: () => memoCard(doc, m) })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  container.replaceChildren(...cards.map((c) => c.el()));
}

function memoCard(doc: Doc, m: Memo): HTMLElement {
  return h(
    'div',
    {
      class: 'seg-card memo-card',
      'data-id': m.id,
      onMouseenter: () => setHoverRange(m.start, m.end),
      onMouseleave: () => setHoverRange(null),
      onClick: () => focusSegment(m.start, m.end),
    },
    h(
      'div',
      { class: 'seg-top' },
      h('span', { class: 'memo-label' }, 'Memo'),
      h('span', { class: 'seg-lines' }, lineLabel(doc, m.start, m.end)),
      h(
        'button',
        {
          class: 'icon-btn',
          title: 'Delete memo',
          onClick: (e: MouseEvent) => {
            e.stopPropagation();
            setHoverRange(null);
            removeMemo(m.id);
          },
        },
        h('i', { class: 'fa-solid fa-trash', 'aria-hidden': 'true' }),
      ),
    ),
    h('div', { class: 'memo-note' }, m.note),
    h('div', { class: 'seg-text memo-passage' }, m.text),
  );
}

function segmentCard(doc: Doc, s: Segment): HTMLElement {
  const code = layerCodes().find((c) => c.id === s.codeId);
  const color = code?.color ?? '#9ca3af';
  const card = h(
    'div',
    {
      class: 'seg-card' + (s.id === activeSegment() ? ' active' : ''),
      'data-id': s.id,
      style: { borderLeftColor: color },
      onMouseenter: () => !s.rect && setHoverRange(s.start, s.end, color),
      onMouseleave: () => !s.rect && setHoverRange(null),
      onClick: () => {
        if (s.rect) return focusRegion(s.id);
        focusSegment(s.start, s.end);
        pinSegment(s.id);
      },
    },
    h(
      'div',
      { class: 'seg-top' },
      h(
        'button',
        {
          class: 'seg-code',
          style: { background: hexToRgba(color, 0.22) },
          title: 'Open code details',
          onClick: (e: MouseEvent) => {
            e.stopPropagation();
            if (code) openCodeDialog(code.id);
          },
        },
        code?.name ?? '(unknown code)',
      ),
      h('span', { class: 'seg-lines' }, s.rect ? `${s.rect.w} × ${s.rect.h} px` : lineLabel(doc, s.start, s.end)),
      h(
        'button',
        {
          class: 'icon-btn',
          title: 'Remove this coding',
          onClick: (e: MouseEvent) => {
            e.stopPropagation();
            setHoverRange(null);
            removeSegment(s.id);
          },
        },
        h('i', { class: 'fa-solid fa-trash', 'aria-hidden': 'true' }),
      ),
    ),
    s.rect ? regionThumb(doc, s.rect) : h('div', { class: 'seg-text' }, s.text),
  );
  card.style.setProperty('--code-color', color);
  return card;
}

/** A picture region as a small cut-out of the picture (shown once the picture was loaded). */
function regionThumb(doc: Doc, r: Rect): HTMLElement {
  const url = doc.image && cachedImageUrl(doc.image.id);
  const scale = Math.min(220 / r.w, 120 / r.h, 2);
  const el = h('div', { class: 'seg-thumb', style: { width: `${Math.round(r.w * scale)}px`, height: `${Math.round(r.h * scale)}px` } });
  if (url && doc.image) {
    Object.assign(el.style, {
      backgroundImage: `url("${url}")`,
      backgroundSize: `${doc.image.width * scale}px ${doc.image.height * scale}px`,
      backgroundPosition: `${-r.x * scale}px ${-r.y * scale}px`,
    });
  }
  return el;
}
