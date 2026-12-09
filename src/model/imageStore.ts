// The bytes of picture documents, in the browser database (db.ts), keyed by Doc.image.id.
// Pictures no document uses any more are removed when the app starts (not on delete, so undo
// can bring a picture back).

import type { ImageInfo } from './types';
import { dbDelete, dbGet, dbKeys, dbPut } from './db';
import { uid } from './util';

/** Pictures already read (or just stored), so they are not read from the database again. */
const memory = new Map<string, Blob>();

export async function putImage(blob: Blob, id = uid('img')): Promise<string> {
  memory.set(id, blob);
  try {
    await dbPut('images', id, blob);
  } catch (e) {
    console.error('Could not store the picture', e);
  }
  return id;
}

export async function getImage(id: string): Promise<Blob | undefined> {
  if (memory.has(id)) return memory.get(id);
  try {
    const blob = await dbGet<Blob>('images', id);
    if (blob) memory.set(id, blob);
    return blob;
  } catch {
    return undefined;
  }
}

/** Removes the pictures whose ids are not in `keep`. */
export async function pruneImages(keep: Set<string>) {
  for (const id of [...memory.keys()]) if (!keep.has(id)) memory.delete(id);
  try {
    for (const id of await dbKeys('images')) if (!keep.has(id)) await dbDelete('images', id);
  } catch {
    /* nothing stored */
  }
  for (const [id, url] of urls) {
    if (keep.has(id)) continue;
    URL.revokeObjectURL(url);
    urls.delete(id);
  }
}

const urls = new Map<string, string>();

/** A URL to show a picture (cached), or null if its bytes are missing. */
export async function imageUrl(id: string): Promise<string | null> {
  const cached = urls.get(id);
  if (cached) return cached;
  const blob = await getImage(id);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urls.set(id, url);
  return url;
}

/** The cached URL, if the picture was shown before (for synchronous drawing, e.g. thumbnails). */
export const cachedImageUrl = (id: string) => urls.get(id) ?? null;

export const IMAGE_TYPES: Record<string, ImageInfo['mime']> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/** The picture type of a file name or MIME type, or null if it is not PNG/JPEG. */
export function imageMime(nameOrType: string): ImageInfo['mime'] | null {
  if (nameOrType === 'image/png' || nameOrType === 'image/jpeg') return nameOrType;
  const ext = /\.([a-z]+)$/i.exec(nameOrType)?.[1]?.toLowerCase();
  return (ext && IMAGE_TYPES[ext]) || null;
}

export const imageExt = (mime: ImageInfo['mime']) => (mime === 'image/png' ? 'png' : 'jpg');

/** Stores picture bytes and reads their size. */
export async function storeImage(bytes: Blob | Uint8Array, mime: ImageInfo['mime'], id?: string): Promise<ImageInfo> {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: mime });
  const { width, height } = await imageSize(blob);
  return { id: await putImage(blob, id), mime, width, height };
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      const size = { width: bmp.width, height: bmp.height };
      bmp.close();
      return size;
    } catch {
      /* fall through */
    }
  }
  return headerSize(new Uint8Array(await blob.arrayBuffer()));
}

/** Reads width and height from PNG or JPEG headers (when the browser cannot decode, e.g. in tests). */
export function headerSize(b: Uint8Array): { width: number; height: number } {
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b[0] === 0x89 && b[1] === 0x50) return { width: u32(16), height: u32(20) };
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    }
    i += 2 + len;
  }
  return { width: 0, height: 0 };
}

/** The bytes of the given pictures that are stored (for exports). */
export async function imageBytes(ids: string[]): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const id of ids) {
    const blob = await getImage(id);
    if (blob) out.set(id, new Uint8Array(await blob.arrayBuffer()));
  }
  return out;
}

/** Stores pictures read from a file (by Doc.image.id). */
export async function storeImageBytes(images: Map<string, Uint8Array>, mimeOf: (id: string) => ImageInfo['mime'] | undefined) {
  for (const [id, bytes] of images) await putImage(new Blob([bytes as BlobPart], { type: mimeOf(id) ?? 'image/png' }), id);
}
