// The minimap at the right of the text: the whole document in miniature (like VS Code's), with the
// coded passages in their codes' colors and the visible part as a slider. Clicking jumps there;
// dragging scrolls.

import { layerCodes, layerSegments } from '../../model/layers';
import { ui } from '../../model/state';
import { h, hexToRgba } from '../dom';
import { rangeFor, scrollEl, textBody } from './textView';

/** The map is never larger than this fraction of the real text (short documents stay small). */
const MAX_SCALE = 0.2;
/** Space left and right of the drawn text. */
const PAD = 6;

let mapEl: HTMLElement;
let canvas: HTMLCanvasElement;
let slider: HTMLElement;
let scroller: HTMLElement;
let body: HTMLElement;
let docId: string | null = null;
let scale = MAX_SCALE;
let frame = 0;

/** Creates the minimap for the text area (create that first). */
export function createMinimap(): HTMLElement {
  scroller = scrollEl;
  body = textBody;
  canvas = h('canvas', { class: 'minimap-canvas' });
  slider = h('div', { class: 'minimap-slider' });
  mapEl = h('div', { class: 'minimap', title: 'Overview of the document · click to jump there, drag to scroll' }, canvas, slider);
  scroller.addEventListener('scroll', placeSlider, { passive: true });
  new ResizeObserver(() => scheduleMinimap(docId)).observe(mapEl);
  mapEl.addEventListener('pointerdown', onPointerDown);
  mapEl.addEventListener('wheel', (e) => scroller.scrollBy({ top: e.deltaY }), { passive: true });
  return mapEl;
}

/** Redraws the minimap for the open document (null: none) on the next frame. */
export function scheduleMinimap(id: string | null) {
  docId = id;
  if (!mapEl) return;
  const win = mapEl.ownerDocument.defaultView ?? window;
  win.cancelAnimationFrame(frame);
  frame = win.requestAnimationFrame(draw);
}

function draw() {
  const win = mapEl.ownerDocument.defaultView ?? window;
  const w = mapEl.clientWidth;
  const hgt = mapEl.clientHeight;
  const dpr = win.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${hgt}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx || !docId || !w || !hgt) return placeSlider();
  ctx.scale(dpr, dpr);
  scale = Math.min(MAX_SCALE, hgt / Math.max(1, scroller.scrollHeight));
  // Text positions in scroll-content coordinates.
  const origin = scroller.getBoundingClientRect();
  const top0 = origin.top - scroller.scrollTop;
  const bodyRect = body.getBoundingClientRect();
  const lines = body.querySelectorAll<HTMLElement>('.lt');
  // The left edge of the text (after the line numbers) and its width map to the minimap's width.
  const left0 = lines[0]?.getBoundingClientRect().left ?? bodyRect.left;
  const xScale = (w - 2 * PAD) / Math.max(1, bodyRect.right - left0);
  const x = (px: number) => PAD + (px - left0) * xScale;
  const y = (px: number) => (px - top0) * scale;
  // A row's bar is at least a pixel high, with a small gap between rows when there is room.
  const bar = (r: DOMRect) => Math.max(1, r.height * scale * 0.7);

  const styles = getComputedStyle(mapEl);
  ctx.fillStyle = styles.getPropertyValue('--minimap-text').trim() || 'rgba(128,128,128,0.45)';
  for (const lt of lines) {
    for (const r of lt.getClientRects()) {
      if (r.width < 1) continue;
      ctx.fillRect(x(r.left), y(r.top), Math.max(1, r.width * xScale), bar(r));
    }
  }

  if (ui.showCodes) {
    for (const s of layerSegments().filter((seg) => seg.docId === docId)) {
      const code = layerCodes().find((c) => c.id === s.codeId);
      if (!code) continue;
      const range = rangeFor(s.start, s.end);
      ctx.fillStyle = hexToRgba(code.color, 0.55);
      for (const r of range.getClientRects()) {
        if (r.width < 1) continue;
        // Full row height, so passages stand out from the text around them.
        ctx.fillRect(x(r.left), y(r.top), Math.max(2, r.width * xScale), Math.max(2, r.height * scale));
      }
      // And a mark at the right edge, so short passages are found at a glance.
      ctx.fillStyle = code.color;
      const rects = range.getClientRects();
      if (rects.length) {
        const a = y(rects[0].top);
        const b = y(rects[rects.length - 1].bottom);
        ctx.fillRect(w - 3, a, 3, Math.max(2, b - a));
      }
    }
  }
  placeSlider();
}

function placeSlider() {
  if (!docId) {
    slider.style.display = 'none';
    return;
  }
  slider.style.display = '';
  slider.style.top = `${scroller.scrollTop * scale}px`;
  slider.style.height = `${Math.max(8, scroller.clientHeight * scale)}px`;
}

/** Scrolls so the given point of the minimap is in the middle of the view. */
function scrollToMapY(mapY: number) {
  scroller.scrollTop = mapY / scale - scroller.clientHeight / 2;
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0 || !docId) return;
  e.preventDefault();
  const rect = mapEl.getBoundingClientRect();
  const sliderTop = scroller.scrollTop * scale;
  const onSlider = e.clientY - rect.top >= sliderTop && e.clientY - rect.top <= sliderTop + scroller.clientHeight * scale;
  // Dragging the slider keeps the point grabbed under the pointer; elsewhere the view jumps there first.
  const grab = onSlider ? e.clientY - rect.top - sliderTop : (scroller.clientHeight * scale) / 2;
  if (!onSlider) scrollToMapY(e.clientY - rect.top);
  mapEl.setPointerCapture(e.pointerId);
  mapEl.classList.add('dragging');
  const move = (ev: PointerEvent) => {
    scroller.scrollTop = (ev.clientY - rect.top - grab) / scale;
  };
  const up = () => {
    mapEl.classList.remove('dragging');
    mapEl.removeEventListener('pointermove', move);
    mapEl.removeEventListener('pointerup', up);
    mapEl.removeEventListener('pointercancel', up);
  };
  mapEl.addEventListener('pointermove', move);
  mapEl.addEventListener('pointerup', up);
  mapEl.addEventListener('pointercancel', up);
}
