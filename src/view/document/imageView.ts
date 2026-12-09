// A picture document: the image with its coded regions (rectangles, REFI-QDA PictureSelection).
// Drag on the picture to draw a region and code it with the code box; click a region of your
// coding to select it, then drag it or its corners, or press Delete.

import './imageView.css';
import { removeSegment, resizeRegionTo } from '../../controller/coding';
import { codePath } from '../../model/codes';
import { imageUrl } from '../../model/imageStore';
import { activeLayer, layerCodes, layerSegments } from '../../model/layers';
import { commitUI, project, ui } from '../../model/state';
import type { Code, Doc, Rect, Segment } from '../../model/types';
import { h, hexToRgba } from '../dom';
import { closeCodeBox, openRegionCodeBox, setRegionBoxClosed } from './codeBox';

let root: HTMLElement;
let canvas: HTMLElement;
let stage: HTMLElement;
let img: HTMLImageElement;
let overlay: HTMLElement;
let zoomLabel: HTMLElement;
let shownImageId: string | null = null;
let doc: Doc | null = null;
/** 'fit' = as wide as the view; otherwise a factor of the natural size. */
let zoom: 'fit' | number = 'fit';
let selectedId: string | null = null;
let draft: HTMLElement | null = null;
let flashId: string | null = null;

export function createImageView(): HTMLElement {
  img = h('img', { class: 'image-img', draggable: false, alt: '' }) as HTMLImageElement;
  overlay = h('div', { class: 'image-regions' });
  stage = h('div', { class: 'image-stage' }, img, overlay);
  canvas = h('div', { class: 'image-canvas' }, stage);
  zoomLabel = h('button', { class: 'icon-btn head-btn', title: 'Fit to the view / actual size', onClick: () => setZoom(zoom === 'fit' ? 1 : 'fit') });
  const bar = h(
    'div',
    { class: 'image-toolbar' },
    h('span', { class: 'muted grow' }, 'Drag on the picture to mark a region and code it'),
    h('button', { class: 'icon-btn head-btn', title: 'Smaller', onClick: () => setZoom(Math.max(0.1, currentScale() / 1.25)) }, '−'),
    zoomLabel,
    h('button', { class: 'icon-btn head-btn', title: 'Larger', onClick: () => setZoom(Math.min(8, currentScale() * 1.25)) }, '+'),
  );
  root = h('div', { class: 'image-view', hidden: true }, bar, canvas);
  stage.addEventListener('mousedown', startDraw);
  setRegionBoxClosed(() => {
    draft?.remove();
    draft = null;
  });
  document.addEventListener('keydown', (e) => {
    if (root.hidden || !selectedId || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
    const id = selectedId;
    selectedId = null;
    removeSegment(id);
  });
  new ResizeObserver(() => !root.hidden && applyZoom()).observe(canvas);
  return root;
}

export function hideImageView() {
  if (!root || root.hidden) return;
  root.hidden = true;
  doc = null;
  selectedId = null;
}

/** Draws the picture and its regions (after every change). */
export function renderImageView(d: Doc) {
  root.hidden = false;
  if (doc?.id !== d.id) {
    selectedId = null;
    zoom = 'fit';
    canvas.scrollTo(0, 0);
  }
  doc = d;
  const id = d.image!.id;
  if (shownImageId !== id) {
    shownImageId = id;
    img.removeAttribute('src');
    void imageUrl(id).then((url) => {
      if (shownImageId !== id) return;
      if (url) {
        img.src = url;
        // The segment list's thumbnails need the loaded picture.
        if (layerSegments().some((s) => s.docId === d.id && s.rect)) commitUI();
      }
      else overlay.replaceChildren(h('p', { class: 'image-missing' }, 'The picture’s data is missing in this browser. Import the project again to restore it.'));
    });
  }
  applyZoom();
  drawRegions();
}

const currentScale = () => (stage.clientWidth && doc?.image ? stage.clientWidth / doc.image.width : 1);

function setZoom(z: 'fit' | number) {
  zoom = z;
  applyZoom();
}

function applyZoom() {
  if (!doc?.image) return;
  const { width, height } = doc.image;
  const avail = Math.max(50, canvas.clientWidth - 32);
  const scale = zoom === 'fit' ? Math.min(1, avail / width) : zoom;
  stage.style.width = `${Math.round(width * scale)}px`;
  stage.style.height = `${Math.round(height * scale)}px`;
  zoomLabel.textContent = zoom === 'fit' ? `Fit (${Math.round(scale * 100)} %)` : `${Math.round(scale * 100)} %`;
}

/** Position in % of the picture, so regions follow any zoom without redrawing. */
function placeRect(el: HTMLElement, r: Rect) {
  const { width, height } = doc!.image!;
  Object.assign(el.style, {
    left: `${(r.x / width) * 100}%`,
    top: `${(r.y / height) * 100}%`,
    width: `${(r.w / width) * 100}%`,
    height: `${(r.h / height) * 100}%`,
  });
}

function drawRegions() {
  if (!doc) return;
  const els: HTMLElement[] = [];
  if (ui.showCodes) {
    // Other coders' regions (columns shown), dashed and not clickable.
    for (const x of project.externalCodings) {
      if (ui.hiddenColumns.includes(x.id) || (activeLayer() === 'consolidated' && x.consolidation)) continue;
      for (const s of x.segments) {
        if (s.docId !== doc.id || !s.rect) continue;
        const code = x.codes.find((c) => c.id === s.codeId);
        const el = h('div', { class: 'image-region other', title: `${x.coderName}: ${code ? codePath(code, x.codes) : '?'}` });
        el.style.setProperty('--region-color', code?.color ?? '#9ca3af');
        placeRect(el, s.rect);
        els.push(el);
      }
    }
    const codes = layerCodes();
    for (const s of layerSegments()) {
      if (s.docId !== doc.id || !s.rect) continue;
      els.push(regionEl(s, codes.find((c) => c.id === s.codeId), codes));
    }
  }
  if (draft) els.push(draft);
  overlay.replaceChildren(...els);
}

function regionEl(s: Segment, code: Code | undefined, codes: Code[]): HTMLElement {
  const color = code?.color ?? '#9ca3af';
  const label = code ? codePath(code, codes) : 'Unknown code';
  const el = h(
    'div',
    { class: 'image-region mine' + (s.id === selectedId ? ' selected' : '') + (s.id === flashId ? ' flash' : ''), title: label, 'data-id': s.id },
    h('span', { class: 'image-region-label' }, label),
  );
  el.style.setProperty('--region-color', color);
  el.style.setProperty('--region-fill', hexToRgba(color, 0.18));
  placeRect(el, s.rect!);
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    closeCodeBox();
    if (selectedId !== s.id) {
      selectedId = s.id;
      drawRegions();
      return;
    }
    const handle = (e.target as HTMLElement).dataset.handle;
    dragRegion(e, s, handle ?? 'move');
  });
  if (s.id === selectedId) {
    for (const hnd of ['nw', 'ne', 'sw', 'se']) el.append(h('span', { class: `image-handle ${hnd}`, 'data-handle': hnd }));
    el.append(
      h(
        'button',
        {
          class: 'image-region-del',
          title: 'Remove this coded region (Delete)',
          onMousedown: (e: MouseEvent) => e.stopPropagation(),
          onClick: () => {
            selectedId = null;
            removeSegment(s.id);
          },
        },
        '✕',
      ),
    );
  }
  return el;
}

/** Mouse position in picture pixels, clamped to the picture. */
function toImage(e: MouseEvent): { x: number; y: number } {
  const r = stage.getBoundingClientRect();
  const { width, height } = doc!.image!;
  return {
    x: Math.min(width, Math.max(0, ((e.clientX - r.left) / r.width) * width)),
    y: Math.min(height, Math.max(0, ((e.clientY - r.top) / r.height) * height)),
  };
}

function startDraw(e: MouseEvent) {
  if (e.button !== 0 || !doc?.image) return;
  e.preventDefault();
  closeCodeBox();
  if (selectedId) {
    selectedId = null;
    drawRegions();
  }
  const from = toImage(e);
  const el = h('div', { class: 'image-region draft' });
  draft = el;
  overlay.append(el);
  let rect: Rect = { x: from.x, y: from.y, w: 0, h: 0 };
  const move = (ev: MouseEvent) => {
    const p = toImage(ev);
    rect = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
    placeRect(el, rect);
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    // Too small to be meant (a click): nothing.
    const scale = currentScale();
    if (rect.w * scale < 6 || rect.h * scale < 6) {
      el.remove();
      draft = null;
      return;
    }
    const host = canvas;
    const hr = host.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const anchor = { left: er.left - hr.left + host.scrollLeft, top: er.top - hr.top + host.scrollTop, bottom: er.bottom - hr.top + host.scrollTop };
    openRegionCodeBox(doc!, { rect, host, anchor });
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

/** Moves a selected region, or resizes it by a corner; saved on release. */
function dragRegion(e: MouseEvent, s: Segment, how: string) {
  const start = toImage(e);
  const orig = { ...s.rect! };
  const { width, height } = doc!.image!;
  const el = overlay.querySelector<HTMLElement>(`[data-id="${s.id}"]`)!;
  let rect = orig;
  const move = (ev: MouseEvent) => {
    const p = toImage(ev);
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    if (how === 'move') {
      rect = { ...orig, x: Math.min(width - orig.w, Math.max(0, orig.x + dx)), y: Math.min(height - orig.h, Math.max(0, orig.y + dy)) };
    } else {
      let x1 = orig.x;
      let y1 = orig.y;
      let x2 = orig.x + orig.w;
      let y2 = orig.y + orig.h;
      if (how.includes('w')) x1 = Math.min(x2 - 2, orig.x + dx);
      if (how.includes('e')) x2 = Math.max(x1 + 2, orig.x + orig.w + dx);
      if (how.includes('n')) y1 = Math.min(y2 - 2, orig.y + dy);
      if (how.includes('s')) y2 = Math.max(y1 + 2, orig.y + orig.h + dy);
      rect = { x: Math.max(0, x1), y: Math.max(0, y1), w: Math.min(width, x2) - Math.max(0, x1), h: Math.min(height, y2) - Math.max(0, y1) };
    }
    placeRect(el, rect);
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    if (rect !== orig) resizeRegionTo(s.id, rect);
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

/** Scrolls a coded region into view, selects it and flashes it (e.g. from the segment list). */
export function focusRegion(segmentId: string) {
  const seg = layerSegments().find((s) => s.id === segmentId) ?? project.externalCodings.flatMap((x) => x.segments).find((s) => s.id === segmentId);
  if (!seg?.rect || !doc) return;
  if (layerSegments().includes(seg)) selectedId = seg.id;
  flashId = seg.id;
  drawRegions();
  const el = overlay.querySelector<HTMLElement>(`[data-id="${seg.id}"]`);
  el?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  setTimeout(() => {
    if (flashId !== seg.id) return;
    flashId = null;
    drawRegions();
  }, 1400);
}
