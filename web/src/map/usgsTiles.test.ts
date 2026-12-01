import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import {
  BLANK_TILE_MAX_BYTES,
  isMostlyWhite,
  keyOutWhite,
  PARTIAL_MIN_SHARE,
  TRANSPARENT_PNG,
  whiteShare,
} from './usgsTiles.ts';

describe('usgsTiles', () => {
  const pixels = (n: number, rgb: [number, number, number], base: number[] = []) => {
    const out = [...base];
    for (let i = 0; i < n; i++) out.push(rgb[0], rgb[1], rgb[2], 255);
    return new Uint8Array(out);
  };

  it('recognizes an all-white tile and ignores alpha', () => {
    assert.equal(isMostlyWhite(new Uint8Array([255, 255, 255, 255, 254, 253, 252, 0])), true);
  });

  it('allows a stray line or text on a blank tile', () => {
    const tile = pixels(99, [255, 255, 255], [20, 20, 20, 255]); // 1 dark pixel in 100
    assert.equal(isMostlyWhite(tile), true);
  });

  it('keeps tiles with real content, however pale', () => {
    assert.equal(isMostlyWhite(pixels(100, [20, 90, 60])), false); // dark ocean or forest
    assert.equal(isMostlyWhite(pixels(5, [20, 90, 60], [...pixels(95, [255, 255, 255])])), false); // 5% content
    assert.equal(isMostlyWhite(pixels(100, [225, 220, 210])), false); // salt flat
    assert.equal(isMostlyWhite(new Uint8Array([])), false);
  });

  it('only inspects small responses', () => {
    assert.ok(BLANK_TILE_MAX_BYTES > 2419 && BLANK_TILE_MAX_BYTES < 5000);
  });

  it('uses a 1x1 PNG whose only pixel is fully transparent', () => {
    const buf = Buffer.from(TRANSPARENT_PNG);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    let offset = 8;
    let header: Buffer | null = null;
    const data: Buffer[] = [];
    while (offset < buf.length) {
      const length = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString('latin1');
      const body = buf.subarray(offset + 8, offset + 8 + length);
      if (type === 'IHDR') header = body;
      if (type === 'IDAT') data.push(body);
      offset += 12 + length;
    }
    assert.ok(header);
    assert.equal(header.readUInt32BE(0), 1); // width
    assert.equal(header.readUInt32BE(4), 1); // height
    assert.equal(header[8], 8); // bit depth
    assert.equal(header[9], 6); // RGBA
    const pixels = inflateSync(Buffer.concat(data));
    assert.deepEqual([...pixels], [0, 0, 0, 0, 0]); // filter byte, then r, g, b, a
  });

  it('measures the share of pure-white pixels', () => {
    const px = new Uint8Array([255, 255, 255, 255, 253, 254, 255, 255, 240, 240, 240, 255, 10, 10, 10, 255]);
    assert.equal(whiteShare(px), 0.5);
    assert.equal(whiteShare(new Uint8Array([])), 0);
    assert.ok(PARTIAL_MIN_SHARE > 0 && PARTIAL_MIN_SHARE < 0.2);
  });

  it('fades white to transparent and leaves imagery alone', () => {
    // white, near-white (halfway through the fade), pale scenery, dark scenery
    const px = new Uint8Array([255, 255, 255, 255, 244, 244, 244, 255, 230, 225, 215, 255, 20, 90, 60, 255]);
    keyOutWhite(px);
    assert.equal(px[3], 0);
    assert.ok(px[7] > 100 && px[7] < 155, `fade alpha ${px[7]}`);
    assert.equal(px[11], 255);
    assert.equal(px[15], 255);
    assert.deepEqual([...px.subarray(12, 15)], [20, 90, 60]);
  });
});
