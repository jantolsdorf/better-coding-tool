// Stable REFI-QDA identifiers (GUIDs) of codes and documents. A GUID is kept from an imported
// file or created once, and stays with the code or document through renames, moves and merges,
// so exports of the same project identify the same things in the same way.

import type { Code, Doc, Project } from './types';
import { isGuid, uuid } from './util';

/**
 * Gives every item of `items` without a valid GUID, or with one an earlier item already has
 * (e.g. a copied code), a new one. Returns whether anything changed.
 */
function ensureIn(items: (Code | Doc)[]): boolean {
  const seen = new Set<string>();
  let changed = false;
  for (const item of items) {
    if (!isGuid(item.guid) || seen.has(item.guid.toLowerCase())) {
      item.guid = uuid();
      changed = true;
    }
    seen.add(item.guid.toLowerCase());
  }
  return changed;
}

/**
 * Makes sure every code and document of the project has its own GUID: your codes, the
 * documents, and each other coder's codes (unique within each codebook; another coder's code may
 * share the GUID of yours, which then means the same code).
 */
export function ensureGuids(p: Project): boolean {
  let changed = ensureIn(p.codes);
  changed = ensureIn(p.docs) || changed;
  for (const x of p.externalCodings) changed = ensureIn(x.codes) || changed;
  return changed;
}
