// Which coding is "active": yours, or the consolidation being worked on (consolidation mode).

import { project, ui } from './state';
import type { Code, ExternalCoding, Segment } from './types';

/** All consolidations (coders built by consolidating other coders' codings). */
export const consolidations = (): ExternalCoding[] => project.externalCodings.filter((x) => x.consolidation);

/** The consolidation being worked on, if consolidation mode is on. */
export function activeConsolidation(): ExternalCoding | undefined {
  const id = ui.consolidationId;
  return id ? project.externalCodings.find((x) => x.id === id && x.consolidation) : undefined;
}

/**
 * The coding that new codes go into and that is highlighted in the text: yours, or the active
 * consolidation while consolidating into it.
 */
export function activeLayer(): 'mine' | 'consolidated' {
  return activeConsolidation() && ui.codeTarget === 'consolidated' ? 'consolidated' : 'mine';
}

export function layerSegments(layer = activeLayer()): Segment[] {
  return layer === 'consolidated' ? (activeConsolidation()?.segments ?? []) : project.segments;
}

/** The codebook of the active coding (a consolidation has its own). */
export function layerCodes(layer = activeLayer()): Code[] {
  return layer === 'consolidated' ? (activeConsolidation()?.codes ?? []) : project.codes;
}

/** The segment lists you can edit: yours and every consolidation's (segment ids are unique across them). */
export const editableSegmentLists = (): Segment[][] => [project.segments, ...consolidations().map((x) => x.segments)];
