import { beforeEach, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { applyCodeToRegion, resizeRegion } from '../src/model/coding';
import { addImageDocs } from '../src/model/documents';
import { buildProjectZip, readJson, restoreZipImages } from '../src/model/formats/projectFile';
import { buildQdpx, parseQdpx, qdpxToProject } from '../src/model/formats/refi';
import { getImage, headerSize, putImage } from '../src/model/imageStore';
import { parseProject } from '../src/model/parse';
import { project } from '../src/model/state';
import type { Doc } from '../src/model/types';
import { freshProject } from './helpers';

/** The start of a PNG: enough for its size to be read. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

let pic: Doc;
const bytes = png(400, 300);

beforeEach(async () => {
  freshProject('Some text.');
  const id = await putImage(new Blob([bytes as BlobPart], { type: 'image/png' }));
  [pic] = addImageDocs([{ name: 'photo.png', image: { id, mime: 'image/png', width: 400, height: 300 } }], null);
});

describe('picture documents', () => {
  it('reads PNG sizes from the header', () => {
    expect(headerSize(bytes)).toEqual({ width: 400, height: 300 });
  });

  it('codes rectangles, and keeps them when the project is saved and opened again', () => {
    applyCodeToRegion(pic.id, { x: 10.4, y: 20, w: 100, h: 50 }, 'Face');
    expect(applyCodeToRegion(pic.id, { x: 10, y: 20, w: 100, h: 50 }, 'Face')?.result).toBe('contained');
    const seg = project.segments.find((s) => s.rect)!;
    expect(seg.rect).toEqual({ x: 10, y: 20, w: 100, h: 50 });
    resizeRegion(seg.id, { x: 0, y: 0, w: 30, h: 40 });
    const again = parseProject(JSON.parse(JSON.stringify(project)));
    expect(again.segments.find((s) => s.rect)?.rect).toEqual({ x: 0, y: 0, w: 30, h: 40 });
    expect(again.docs.find((d) => d.id === pic.id)?.image?.width).toBe(400);
  });

  it('round-trips through REFI-QDA as PictureSource with PictureSelection', () => {
    applyCodeToRegion(pic.id, { x: 10, y: 20, w: 100, h: 50 }, 'Face');
    const zip = buildQdpx(new Map([[pic.image!.id, bytes]]));
    const files = unzipSync(zip);
    const qde = strFromU8(files['project.qde']);
    expect(qde).toMatch(/<PictureSource [^>]*path="internal:\/\/[^"]+\.png"/);
    expect(qde).toContain('firstX="10" firstY="20" secondX="110" secondY="70"');
    expect(Object.keys(files).some((n) => /^sources\/.+\.png$/.test(n))).toBe(true);
    const parsed = parseQdpx(zip);
    const p = qdpxToProject(parsed, parsed.users[0].guid);
    const img = p.docs.find((d) => d.kind === 'image')!;
    expect(img.image).toMatchObject({ mime: 'image/png', width: 400, height: 300 });
    expect(parsed.images.get(img.image!.id)).toEqual(bytes);
    expect(p.segments.find((s) => s.docId === img.id)?.rect).toEqual({ x: 10, y: 20, w: 100, h: 50 });
  });

  it('includes the pictures in the project zip and restores them on import', async () => {
    const zip = buildProjectZip(new Map([[pic.image!.id, bytes]]));
    expect(Object.keys(unzipSync(zip))).toContain('documents/photo.png');
    const data = readJson(zip);
    const p = parseProject(data);
    const id = p.docs.find((d) => d.image)!.image!.id;
    await restoreZipImages(p, zip, data);
    const blob = await getImage(id);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(bytes);
  });
});
