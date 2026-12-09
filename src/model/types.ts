export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
}

export interface Doc {
  id: string;
  name: string;
  folderId: string | null;
  /** Normalized text (\n line endings). Segment offsets index into this string. */
  content: string;
  addedAt: string;
  /**
   * Stable REFI-QDA identifier: kept from an imported file, otherwise created once (see guids.ts),
   * and written as the element's GUID on every export, so other programs can recognise it again.
   */
  guid?: string;
  /** Set for picture documents (PNG/JPEG); their `content` is empty. */
  kind?: 'image';
  /** The picture: its bytes are in IndexedDB under `id` (see imageStore.ts); size in pixels. */
  image?: ImageInfo;
}

export interface ImageInfo {
  id: string;
  mime: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
}

/** A rectangle of a picture, in its pixels (REFI-QDA PictureSelection). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Code {
  id: string;
  name: string;
  color: string;
  description?: string;
  /** Parent code in the code hierarchy (null/undefined = top level). */
  parentId?: string | null;
  /** When the code was last created, changed or applied (ISO date). */
  updatedAt?: string;
  /** Position among its sibling codes for the custom order (0 = first). */
  order?: number;
  /**
   * Stable REFI-QDA identifier: kept from an imported file, otherwise created once (see guids.ts),
   * and written as the element's GUID on every export, so other programs can recognise it again.
   */
  guid?: string;
}

export interface Segment {
  id: string;
  docId: string;
  codeId: string;
  /** Character offsets into Doc.content, end exclusive (0 and 0 for a region of a picture). */
  start: number;
  end: number;
  text: string;
  /** For pictures: the coded region (then start = end = 0 and text is empty). */
  rect?: Rect;
  createdAt: string;
  /** For consolidated segments: whose coding it was accepted from. */
  source?: string;
  /**
   * Who coded it (the coder name when it was coded). Kept when documents are merged or the
   * project is continued by someone else. Missing in older projects: then it is the project's coder.
   */
  author?: string;
}

/** A note attached to a passage of text, shown as a sticky note. */
export interface Memo {
  id: string;
  docId: string;
  /** Character offsets into Doc.content, end exclusive. */
  start: number;
  end: number;
  /** The passage the memo is attached to. */
  text: string;
  /** The memo itself. */
  note: string;
  createdAt: string;
  updatedAt?: string;
  /** Who wrote it (see Segment.author). */
  author?: string;
}

/** The coding of another person, imported for side-by-side comparison. */
export interface ExternalCoding {
  id: string;
  coderName: string;
  codes: Code[];
  segments: Segment[];
  /** Their memos (read-only here). */
  memos: Memo[];
  importedAt: string;
  /**
   * Set when this coder is a consolidation: the agreed coding built from the involved coders'
   * codings (in its own codebook), with the record of what was accepted and rejected.
   */
  consolidation?: ConsolidationInfo;
}

/** What a consolidated coding is built from, and its history. */
export interface ConsolidationInfo {
  /** The coders whose codings are consolidated: their column key ('me' or an ExternalCoding id) and name at the start. */
  coders: { key: string; name: string }[];
  /** Documents marked as done. */
  done: string[];
  /** The decisions on the involved coders' segments (one per coder and segment, the latest). */
  decisions: Decision[];
  /** When the consolidated coding was given to coders. */
  applied: Application[];
  createdAt: string;
}

/** Accepting or rejecting one coded segment of an involved coder while consolidating. */
export interface Decision {
  id: string;
  /** The coder's column key and name (at the time). */
  coderKey: string;
  coderName: string;
  segmentId: string;
  /** The segment and its code as they were when decided. */
  docId: string;
  start: number;
  end: number;
  codePath: string[];
  status: 'accepted' | 'rejected';
  note?: string;
  /** Who decided, and when (ISO date). */
  by: string;
  at: string;
}

/** The consolidated coding given to a coder: replacing their coding of some documents, or added to it. */
export interface Application {
  to: string;
  mode: 'replace' | 'add';
  docIds: string[];
  /** For 'replace': the coder that keeps their previous coding. */
  keptAs?: string;
  by: string;
  at: string;
}

/**
 * Your objection to one coded segment of another coder ("challenge mode"). It identifies the
 * segment by coder name, passage and code path, so it still applies after re-importing that coder.
 */
export interface Challenge {
  id: string;
  coderName: string;
  docId: string;
  start: number;
  end: number;
  /** The challenged code as named in that coder's codebook, top level first. */
  codePath: string[];
  /** Why you do not agree. */
  comment: string;
  createdAt: string;
}

export interface Project {
  format: 'bct-project';
  version: 1;
  coderName: string;
  folders: Folder[];
  docs: Doc[];
  codes: Code[];
  segments: Segment[];
  /** Your memos (notes on passages). */
  memos: Memo[];
  /** Other coders' codings, and consolidations (see ExternalCoding.consolidation). */
  externalCodings: ExternalCoding[];
  /** Your challenges of other coders' codes (see Challenge). */
  challenges: Challenge[];
  /** The column id your coding had as one of the other coders, so its column keeps its place when you switch back. */
  myColumnId?: string;
  /** Named groups of codes across the code hierarchy (a code can be in several). */
  codeSets?: CodeSet[];
}

/** A named group of codes (like code sets in MAXQDA or code groups in ATLAS.ti). */
export interface CodeSet {
  id: string;
  name: string;
  /** Its codes, in the order they were added. */
  codeIds: string[];
}

/** 'me', 'consolidated', or the id of an ExternalCoding. */
export type ColumnKey = string;

/** A column of sticky notes: your memos or another coder's (read-only). */
export interface MemoColumn {
  key: ColumnKey;
  name: string;
  mine: boolean;
  memos: Memo[];
}

export interface TableColumn {
  key: ColumnKey;
  kind: 'mine' | 'consolidated' | 'external';
  name: string;
  codes: Code[];
  segments: Segment[];
}

export type MainArea = 'sidebar' | 'viewer' | 'segments';

export interface UIState {
  selectedDocId: string | null;
  /** Target folder for new files and folders (null = top level). */
  selectedFolderId: string | null;
  collapsed: string[];
  /** Columns hidden in the comparison view (coder columns, memo columns, Consolidated). */
  hiddenColumns: ColumnKey[];
  /** Master switches: show codes (highlights, brackets, list) and memos (notes, underlines, list). */
  showCodes: boolean;
  showMemos: boolean;
  /** Color the coded passages in the text (off: they are highlighted only while hovering a code). */
  colorText: boolean;
  segmentsHidden: boolean;
  /** Order of the coder columns in the comparison view. */
  columnOrder: ColumnKey[];
  columnWidths: Record<ColumnKey, number>;
  /** Width of the text column in px (null = automatic). */
  textWidth: number | null;
  collapsedCodes: string[];
  /** Codebook order: by name, by last edit, or the custom order set by dragging. */
  codeSort: 'name' | 'recent' | 'custom';
  /** Codebook as an indented tree, or as a flat list of "Parent > Child" paths. */
  codeView: 'tree' | 'path';
  /** Codebook filter: also show all subcodes of matching codes. */
  codeFilterSubcodes: boolean;
  /** Codebook filter: also match code descriptions (not only names). */
  codeFilterDescriptions: boolean;
  /** Which documents the codebook's counts (and "only coded codes") cover: all, the open one, or chosen ones. */
  codeDocScope: 'all' | 'open' | 'chosen';
  /** The chosen documents for codeDocScope 'chosen'. */
  codeDocIds: string[];
  /** Codebook: show only codes with coded segments in those documents (and their parents). */
  codeOnlyCoded: boolean;
  theme: 'auto' | 'light' | 'dark';
  /** Relative heights of the sidebar panels (documents, codebook, other coders); null = default. */
  panelFlex: number[] | null;
  /** Left-to-right order of the main areas, and the widths of the side areas (null = default). */
  mainOrder: MainArea[];
  sidebarWidth: number | null;
  segmentsWidth: number | null;
  /** Which coding new codes go into while a consolidation is in progress. */
  codeTarget: 'mine' | 'consolidated';
  /** The consolidation being worked on (consolidation mode), if any: an ExternalCoding id. */
  consolidationId: string | null;
  /** Whether the help section of the code box is open. */
  codeBoxHelp: boolean;
  /** Size of the document text, relative to the normal size (1 = 100 %). */
  textZoom: number;
  /** Whether code box suggestions also list all subcodes of matching codes. */
  codeBoxSubcodes: boolean;
  /** Challenge mode: other coders' codes in the document columns can be challenged (⚑). */
  challengeMode: boolean;
  /** Fingerprint and time of the project when a copy was last downloaded (or opened from a file). */
  backedUp: { fingerprint: string; at: string } | null;
  /** Codebook table: minimized columns ("name-0", "desc-1"…). */
  tableMinimized: string[];
  /** Codebook table: column widths set by hand or fitted, by column ("name-0", "desc-1"…). */
  tableWidths: Record<string, number>;
  /** Codebook table: a parent's cells over several rows look like one merged cell. */
  tableMerged: boolean;
  /**
   * Codebook table: row heights set by hand or made the same, by row (its code's id; "*" for all
   * rows without their own); other rows fit their content.
   */
  tableHeights: Record<string, number>;
  /**
   * Codebook table: line wrapping, by column, and by cell ("rowId|name-0") where it differs from
   * its column. Without a setting, description columns wrap and name columns do not.
   */
  tableWrap: { cols: Record<string, boolean>; cells: Record<string, boolean> };
}
