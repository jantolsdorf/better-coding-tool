// REFI-QDA Project exchange (.qdpx), the open standard used by MAXQDA, NVivo, ATLAS.ti,
// QualCoder and others: a zip with one "project.qde" XML file and a flat "sources" folder.
// Text selections count Unicode code points from 0, with an exclusive end position.

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { codePathParts, codesInTreeOrder } from '../codes';
import { docsInTreeOrder, folderChain, normalizeText } from '../documents';
import { emptyProject } from '../parse';
import { project } from '../state';
import { regionText } from '../coding';
import { headerSize, imageExt, imageMime } from '../imageStore';
import type { Code, Doc, ExternalCoding, Folder, Project, Rect, Segment } from '../types';
import { isGuid, uid } from '../util';
import { attr, byLocal, children, codeXml, exportGuid, parseCodes, uuid, type ExportCode } from './refiCodebook';

const NS = 'urn:QDA-XML:project:1.0';

/** Code point index for every UTF-16 index of `text` (length + 1 entries). */
function codePointIndex(text: string): Uint32Array {
  const map = new Uint32Array(text.length + 1);
  let cp = 0;
  for (let i = 0; i < text.length; i++, cp++) {
    map[i] = cp;
    const c = text.charCodeAt(i);
    const next = text.charCodeAt(i + 1);
    // A surrogate pair (e.g. an emoji) is two UTF-16 units but one code point.
    if (c >= 0xd800 && c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) map[++i] = cp;
  }
  map[text.length] = cp;
  return map;
}

// ---------- export ----------

/**
 * The project as a .qdpx file. Your coding and the coding of every other coder become the
 * codings of separate users; their codes are merged into one codebook by path.
 */
/** `images`: the bytes of the pictures (by Doc.image.id), read from IndexedDB by the caller. */
export function buildQdpx(images: Map<string, Uint8Array> = new Map()) {
  const now = new Date().toISOString();
  const users = [{ guid: uuid(), name: project.coderName || 'Coder', codes: project.codes, segments: project.segments }];
  for (const x of project.externalCodings) users.push({ guid: uuid(), name: x.coderName, codes: x.codes, segments: x.segments });

  // GUIDs written for codes and documents: their stored, stable ones (unique within the file).
  const used = new Set<string>();
  // One codebook for everyone, keyed by lower-cased path. A code takes the GUID of the first
  // codebook that has it (yours first).
  const roots: ExportCode[] = [];
  const byPath = new Map<string, ExportCode>();
  const nodeFor = (path: string[], source?: Code): ExportCode => {
    let siblings = roots;
    let node: ExportCode | undefined;
    for (let i = 0; i < path.length; i++) {
      const key = path.slice(0, i + 1).join('\u0000').toLowerCase();
      node = byPath.get(key);
      if (!node) {
        node = { guid: exportGuid(i === path.length - 1 ? source?.guid : undefined, used), name: path[i], color: source?.color ?? '#9ca3af', children: [] };
        byPath.set(key, node);
        siblings.push(node);
      }
      siblings = node.children;
    }
    if (source && !node!.description && source.description) node!.description = source.description;
    return node!;
  };
  const codeGuid = new Map<Code, string>();
  // In the custom order, so other programs show the codes in the same order.
  for (const u of users) for (const c of codesInTreeOrder(null, 0, u.codes)) codeGuid.set(c, nodeFor(codePathParts(c, u.codes), c).guid);


  const files: Record<string, Uint8Array> = {};
  const docGuid = new Map<string, string>();
  const sources = docsInTreeOrder().map((doc) => {
    const guid = exportGuid(doc.guid, used);
    docGuid.set(doc.id, guid);
    if (doc.image) return pictureSourceXml(doc, guid);
    files[`sources/${guid}.txt`] = strToU8(doc.content);
    const cp = codePointIndex(doc.content);
    const selections = users.flatMap((u) => {
      const codes = new Map(u.codes.map((c) => [c.id, c]));
      return u.segments
        .filter((s) => s.docId === doc.id && !s.rect && s.end <= doc.content.length && codes.has(s.codeId))
        .sort((a, b) => a.start - b.start)
        .map((s) => {
          const when = attr('creationDateTime', s.createdAt);
          const excerpt = s.text.replace(/\s+/g, ' ').trim().slice(0, 100);
          return (
            `      <PlainTextSelection${attr('guid', uuid())}${attr('name', excerpt)}` +
            `${attr('startPosition', cp[s.start])}${attr('endPosition', cp[s.end])}${attr('creatingUser', u.guid)}${when}>\n` +
            `        <Coding${attr('guid', uuid())}${attr('creatingUser', u.guid)}${when}>` +
            `<CodeRef${attr('targetGUID', codeGuid.get(codes.get(s.codeId)!))}/></Coding>\n` +
            `      </PlainTextSelection>\n`
          );
        });
    });
    return (
      `    <TextSource${attr('guid', guid)}${attr('name', doc.name)}${attr('plainTextPath', `internal://${guid}.txt`)}` +
      `${attr('creatingUser', users[0].guid)}${attr('creationDateTime', doc.addedAt)}` +
      (selections.length ? `>\n${selections.join('')}    </TextSource>\n` : '/>\n')
    );
  });

  /** A picture with its coded rectangles (PictureSelection: firstX/Y top left, secondX/Y bottom right, in pixels). */
  function pictureSourceXml(doc: Doc, guid: string): string {
    const img = doc.image!;
    const file = `${guid}.${imageExt(img.mime)}`;
    const bytes = images.get(img.id);
    if (bytes) files[`sources/${file}`] = bytes;
    const selections = users.flatMap((u) => {
      const codes = new Map(u.codes.map((c) => [c.id, c]));
      return u.segments
        .filter((s) => s.docId === doc.id && s.rect && codes.has(s.codeId))
        .map((s) => {
          const r = s.rect!;
          const when = attr('creationDateTime', s.createdAt);
          return (
            `      <PictureSelection${attr('guid', uuid())}${attr('name', `${r.w} × ${r.h} px`)}` +
            `${attr('firstX', r.x)}${attr('firstY', r.y)}${attr('secondX', r.x + r.w)}${attr('secondY', r.y + r.h)}${attr('creatingUser', u.guid)}${when}>\n` +
            `        <Coding${attr('guid', uuid())}${attr('creatingUser', u.guid)}${when}>` +
            `<CodeRef${attr('targetGUID', codeGuid.get(codes.get(s.codeId)!))}/></Coding>\n` +
            `      </PictureSelection>\n`
          );
        });
    });
    return (
      `    <PictureSource${attr('guid', guid)}${attr('name', doc.name)}${attr('path', `internal://${file}`)}` +
      `${attr('creatingUser', users[0].guid)}${attr('creationDateTime', doc.addedAt)}` +
      (selections.length ? `>\n${selections.join('')}    </PictureSource>\n` : '/>\n')
    );
  }

  // Folders become sets (named by their path), since REFI-QDA has no folders.
  const sets = project.folders
    .map((f) => ({ f, docs: project.docs.filter((d) => d.folderId === f.id) }))
    .filter((x) => x.docs.length)
    .map(
      ({ f, docs }) =>
        `    <Set${attr('guid', uuid())}${attr('name', folderChain(f.id).join(' / '))}>\n` +
        docs.map((d) => `      <MemberSource${attr('targetGUID', docGuid.get(d.id))}/>\n`).join('') +
        `    </Set>\n`,
    );

  const qde =
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<Project xmlns="${NS}"${attr('name', project.coderName ? `${project.coderName}'s project` : 'Project')}` +
    ` origin="Better Coding Tool"${attr('creatingUserGUID', users[0].guid)}${attr('creationDateTime', now)}` +
    `${attr('modifyingUserGUID', users[0].guid)}${attr('modifiedDateTime', now)}>\n` +
    `  <Users>\n${users.map((u) => `    <User${attr('guid', u.guid)}${attr('name', u.name)}/>\n`).join('')}  </Users>\n` +
    (roots.length ? `  <CodeBook>\n    <Codes>\n${roots.map((c) => codeXml(c, '      ')).join('')}    </Codes>\n  </CodeBook>\n` : '') +
    (sources.length ? `  <Sources>\n${sources.join('')}  </Sources>\n` : '') +
    (sets.length ? `  <Sets>\n${sets.join('')}  </Sets>\n` : '') +
    `</Project>\n`;
  files['project.qde'] = strToU8(qde);
  return zipSync(files, { level: 6 });
}

// ---------- import ----------

export interface QdpxUser {
  guid: string;
  name: string;
  codings: number;
}

/** A parsed .qdpx file, before deciding whose coding is "yours". */
export interface ParsedQdpx {
  /** Everyone who coded something, in file order. */
  users: QdpxUser[];
  skipped: { sources: number; selections: number };
  folders: Folder[];
  docs: Doc[];
  codes: Code[];
  segmentsByUser: Map<string, Segment[]>;
  /** The bytes of the pictures, by Doc.image.id (to store with `storeImage` before use). */
  images: Map<string, Uint8Array>;
}

/** Whether a zip is a REFI-QDA project (contains a .qde file). */
export function isQdpx(entries: string[]): boolean {
  return entries.some((n) => /\.qde$/i.test(n));
}

/**
 * Reads a .qdpx file. Call `qdpxToProject` afterwards to decide whose coding becomes "yours";
 * `users` tells you whether there is a choice to make.
 */
export function parseQdpx(bytes: Uint8Array): ParsedQdpx {
  const entries = unzipSync(bytes);
  const names = Object.keys(entries);
  const qdeName = names.filter((n) => /\.qde$/i.test(n)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (!qdeName) throw new Error('The file does not contain a project.qde.');
  const doc = new DOMParser().parseFromString(strFromU8(entries[qdeName]), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('project.qde is not valid XML.');
  const root = doc.documentElement;
  if (root.localName !== 'Project') throw new Error('project.qde has no Project element.');

  // Source files by lower-cased file name, wherever they sit in the zip.
  const fileByName = new Map(names.map((n) => [n.split('/').pop()!.toLowerCase(), n]));
  const sourceFile = (path: string | null): { name: string; bytes: Uint8Array } | null => {
    if (!path) return null;
    const file = decodeURIComponent(path.replace(/^internal:\/\//i, '').replace(/\\/g, '/').split('/').pop() ?? '');
    const entry = fileByName.get(file.toLowerCase());
    return entry ? { name: file, bytes: entries[entry] } : null;
  };
  const readSourceText = (path: string | null): string | null => {
    const f = sourceFile(path);
    return f ? strFromU8(f.bytes) : null;
  };
  const images = new Map<string, Uint8Array>();

  const userNames = new Map(byLocal(root, 'User').map((u) => [u.getAttribute('guid') ?? '', u.getAttribute('name') || 'Unnamed coder']));

  // Codebook: nested Code elements (see refiCodebook.ts).
  const codebook = byLocal(root, 'CodeBook')[0];
  const codesEl = codebook && children(codebook, 'Codes')[0];
  const { codes, byGuid: codeByGuid } = codesEl ? parseCodes(codesEl) : { codes: [] as Code[], byGuid: new Map<string, Code>() };

  // Text sources and their coded selections, collected per user.
  const docs: Doc[] = [];
  const docByGuid = new Map<string, Doc>();
  const segmentsByUser = new Map<string, Segment[]>();
  const skipped = { sources: 0, selections: 0 };
  const sourcesEl = byLocal(root, 'Sources')[0];
  const sourceEls = sourcesEl ? [...sourcesEl.children] : [];
  for (const src of sourceEls) {
    if (src.localName === 'PictureSource') {
      readPicture(src);
      continue;
    }
    if (src.localName !== 'TextSource') {
      skipped.sources++;
      continue;
    }
    const raw =
      children(src, 'PlainTextContent')[0]?.textContent ??
      readSourceText(src.getAttribute('plainTextPath'));
    if (raw === null || raw === undefined) {
      skipped.sources++;
      continue;
    }
    const content = normalizeText(raw);
    const toOffset = offsetMapper(raw.replace(/^﻿/, ''));
    const name = src.getAttribute('name') || 'Untitled';
    const d: Doc = { id: uid('d'), name: /\.\w+$/.test(name) ? name : `${name}.txt`, folderId: null, content, addedAt: src.getAttribute('creationDateTime') || new Date().toISOString() };
    // The file's GUID stays the document's identity.
    const srcGuid = src.getAttribute('guid');
    if (isGuid(srcGuid) && !docs.some((x) => x.guid === srcGuid)) d.guid = srcGuid;
    docs.push(d);
    docByGuid.set(src.getAttribute('guid') ?? '', d);

    const addCoding = (coding: Element, start: number, end: number, fallbackUser: string, fallbackDate: string) => {
      const code = codeByGuid.get(children(coding, 'CodeRef')[0]?.getAttribute('targetGUID') ?? '');
      if (!code || end <= start) return void skipped.selections++;
      const user = coding.getAttribute('creatingUser') || fallbackUser;
      const list = segmentsByUser.get(user) ?? [];
      segmentsByUser.set(user, list);
      // Same code on the same passage by the same person only once.
      if (list.some((s) => s.docId === d.id && s.codeId === code.id && s.start === start && s.end === end)) return;
      list.push({ id: uid('s'), docId: d.id, codeId: code.id, start, end, text: content.slice(start, end), createdAt: coding.getAttribute('creationDateTime') || fallbackDate });
    };
    const srcUser = src.getAttribute('creatingUser') ?? '';
    for (const sel of children(src, 'PlainTextSelection')) {
      const start = toOffset(Number(sel.getAttribute('startPosition')));
      const end = toOffset(Number(sel.getAttribute('endPosition')));
      const selUser = sel.getAttribute('creatingUser') || srcUser;
      for (const coding of children(sel, 'Coding')) addCoding(coding, start, end, selUser, sel.getAttribute('creationDateTime') ?? '');
    }
    // Codings of a whole source cover the whole text.
    for (const coding of children(src, 'Coding')) addCoding(coding, 0, content.length, srcUser, '');
  }
  /** A PNG/JPEG picture and its coded rectangles; other picture types are skipped. */
  function readPicture(src: Element) {
    const file = sourceFile(src.getAttribute('path'));
    const mime = file && imageMime(file.name);
    const size = file && mime ? headerSize(file.bytes) : null;
    if (!file || !mime || !size?.width || !size.height) return void skipped.sources++;
    const image = { id: uid('img'), mime, width: size.width, height: size.height };
    images.set(image.id, file.bytes);
    const d: Doc = { id: uid('d'), name: src.getAttribute('name') || file.name, folderId: null, content: '', addedAt: src.getAttribute('creationDateTime') || new Date().toISOString(), kind: 'image', image };
    const srcGuid = src.getAttribute('guid');
    if (isGuid(srcGuid) && !docs.some((x) => x.guid === srcGuid)) d.guid = srcGuid;
    docs.push(d);
    docByGuid.set(srcGuid ?? '', d);
    const addCoding = (coding: Element, rect: Rect, fallbackUser: string, fallbackDate: string) => {
      const code = codeByGuid.get(children(coding, 'CodeRef')[0]?.getAttribute('targetGUID') ?? '');
      if (!code || rect.w <= 0 || rect.h <= 0) return void skipped.selections++;
      const user = coding.getAttribute('creatingUser') || fallbackUser;
      const list = segmentsByUser.get(user) ?? [];
      segmentsByUser.set(user, list);
      if (list.some((s) => s.docId === d.id && s.codeId === code.id && s.rect && s.rect.x === rect.x && s.rect.y === rect.y && s.rect.w === rect.w && s.rect.h === rect.h)) return;
      list.push({ id: uid('s'), docId: d.id, codeId: code.id, start: 0, end: 0, text: regionText(rect), rect, createdAt: coding.getAttribute('creationDateTime') || fallbackDate });
    };
    const srcUser = src.getAttribute('creatingUser') ?? '';
    for (const sel of children(src, 'PictureSelection')) {
      const [x1, y1, x2, y2] = ['firstX', 'firstY', 'secondX', 'secondY'].map((a) => Math.round(Number(sel.getAttribute(a))));
      if (![x1, y1, x2, y2].every(Number.isFinite)) {
        skipped.selections++;
        continue;
      }
      const x = Math.max(0, Math.min(x1, x2));
      const y = Math.max(0, Math.min(y1, y2));
      const rect = { x, y, w: Math.min(image.width, Math.max(x1, x2)) - x, h: Math.min(image.height, Math.max(y1, y2)) - y };
      const selUser = sel.getAttribute('creatingUser') || srcUser;
      for (const coding of children(sel, 'Coding')) addCoding(coding, rect, selUser, sel.getAttribute('creationDateTime') ?? '');
    }
    // Codings of a whole picture cover all of it.
    for (const coding of children(src, 'Coding')) addCoding(coding, { x: 0, y: 0, w: image.width, h: image.height }, srcUser, '');
  }

  if (!docs.length && sourceEls.length) throw new Error('The project contains no text documents or pictures that could be read.');

  // Sets become folders ("A / B" names become nested folders); a document goes into its first set.
  const folders: Folder[] = [];
  const folderFor = (path: string[]): string | null => {
    let parentId: string | null = null;
    for (const part of path) {
      let f = folders.find((x) => x.parentId === parentId && x.name === part);
      if (!f) folders.push((f = { id: uid('f'), name: part, parentId }));
      parentId = f.id;
    }
    return parentId;
  };
  for (const set of byLocal(root, 'Set')) {
    const members = children(set, 'MemberSource').map((m) => docByGuid.get(m.getAttribute('targetGUID') ?? '')).filter((d): d is Doc => !!d && !d.folderId);
    if (!members.length) continue;
    const folderId = folderFor((set.getAttribute('name') || 'Set').split(' / ').map((s) => s.trim()).filter(Boolean));
    for (const m of members) m.folderId = folderId;
  }

  // Decide whose coding is "yours".
  const users: QdpxUser[] = [...segmentsByUser].map(([guid, list]) => ({ guid, name: userNames.get(guid) || 'Unknown coder', codings: list.length }));
  return { users, skipped, folders, docs, codes, segmentsByUser, images };
}

/**
 * The coder whose coding is "yours" when no choice is needed: the only coder, or nobody.
 * `undefined` means several people coded the file and the user has to choose.
 */
export function defaultQdpxCoder(parsed: ParsedQdpx): string | null | undefined {
  if (parsed.users.length > 1) return undefined;
  return parsed.users[0]?.guid ?? null;
}

/** Builds the project, with `mine` as "your" coding and everyone else as other coders. */
export function qdpxToProject(parsed: ParsedQdpx, mine: string | null): Project {
  const { users, folders, docs, codes, segmentsByUser } = parsed;
  const p = emptyProject(mine ? (users.find((u) => u.guid === mine)?.name ?? '') : '');
  p.folders = folders;
  p.docs = docs;
  p.codes = codes;
  p.segments = mine ? (segmentsByUser.get(mine) ?? []) : [];
  p.externalCodings = users
    .filter((u) => u.guid !== mine)
    .map((u): ExternalCoding => ({ id: uid('x'), coderName: u.name, codes: codes.map((c) => ({ ...c })), segments: segmentsByUser.get(u.guid)!, memos: [], importedAt: new Date().toISOString() }));
  return p;
}

/**
 * Maps a code point position in the original text to the UTF-16 position in the normalized
 * text (where \r\n and \r became \n).
 */
function offsetMapper(raw: string): (cp: number) => number {
  const map: number[] = [];
  let out = 0;
  let i = 0;
  while (i < raw.length) {
    map.push(out);
    const c = raw.codePointAt(i)!;
    const width = c > 0xffff ? 2 : 1;
    // "\r\n" becomes one "\n": the "\r" takes no room of its own.
    out += c === 0x0d && raw.charCodeAt(i + 1) === 0x0a ? 0 : width;
    i += width;
  }
  map.push(out);
  return (cp: number) => (Number.isFinite(cp) ? map[Math.max(0, Math.min(map.length - 1, Math.trunc(cp)))] : 0);
}