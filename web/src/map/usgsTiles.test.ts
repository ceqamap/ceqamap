import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { BLANK_TILE_MAX_BYTES, isAllWhite, TRANSPARENT_PNG } from './usgsTiles.ts';

describe('usgsTiles', () => {
  it('recognizes an all-white tile and ignores alpha', () => {
    assert.equal(isAllWhite(new Uint8Array([255, 255, 255, 255, 254, 253, 252, 0])), true);
  });

  it('keeps tiles with any non-white pixel', () => {
    assert.equal(isAllWhite(new Uint8Array([255, 255, 255, 255, 255, 255, 40, 255])), false);
    assert.equal(isAllWhite(new Uint8Array([255, 255, 255, 255, 20, 90, 60, 255])), false);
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
});
