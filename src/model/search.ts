// Plain-text search in documents (case-insensitive, the query taken literally).

/** Where the query occurs in the text, as [start, end) offsets, in order. */
export function findMatches(text: string, query: string, limit = 5000): [number, number][] {
  const q = query.trim();
  if (!q) return [];
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi');
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) {
    out.push([m.index!, m.index! + m[0].length]);
    if (out.length >= limit) break;
  }
  return out;
}
