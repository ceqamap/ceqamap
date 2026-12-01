import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { BLANK_TILE_MAX_BYTES, isMostlyWhite, keyOutEdgeWhite, TRANSPARENT_PNG } from './usgsTiles.ts';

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

  /** A width x height RGBA image: `fill(x, y)` returns [r, g, b] for each pixel. */
  const image = (width: number, height: number, fill: (x: number, y: number) => [number, number, number]) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        data.set([...fill(x, y), 255], o);
      }
    }
    return data;
  };
  const scenery: [number, number, number] = [90, 100, 70];
  const white: [number, number, number] = [255, 255, 255];
  const alphaAt = (data: Uint8Array, width: number, x: number, y: number) => data[(y * width + x) * 4 + 3];

  it('cuts a thin white strip along a tile edge and leaves the imagery', () => {
    const W = 40;
    const data = image(W, W, (_x, y) => (y < 2 ? white : scenery)); // 5% strip along the top
    assert.equal(keyOutEdgeWhite(data, W, W), true);
    assert.equal(alphaAt(data, W, 10, 0), 0);
    assert.equal(alphaAt(data, W, 10, 1), 0);
    assert.equal(alphaAt(data, W, 10, 2), 255);
    assert.deepEqual([...data.subarray((5 * W + 5) * 4, (5 * W + 5) * 4 + 3)], scenery);
  });

  it('cuts the white side of a curved footprint edge', () => {
    const W = 40;
    const data = image(W, W, (x, y) => (x + y > 50 ? white : scenery)); // white lower-right corner
    assert.equal(keyOutEdgeWhite(data, W, W), true);
    assert.equal(alphaAt(data, W, 39, 39), 0);
    assert.equal(alphaAt(data, W, 2, 2), 255);
  });

  it('leaves white that does not touch the tile edge, like a roof or a patch of snow', () => {
    const W = 40;
    const data = image(W, W, (x, y) => (x >= 15 && x < 25 && y >= 15 && y < 25 ? white : scenery));
    assert.equal(keyOutEdgeWhite(data, W, W), false);
    assert.equal(alphaAt(data, W, 20, 20), 255);
  });

  it('leaves a tile with no white at all, and one with only a few edge pixels', () => {
    const W = 40;
    assert.equal(
      keyOutEdgeWhite(
        image(W, W, () => scenery),
        W,
        W,
      ),
      false,
    );
    const speck = image(W, W, (x, y) => (x === 0 && y === 0 ? white : scenery)); // 1 of 1600 pixels
    assert.equal(keyOutEdgeWhite(speck, W, W), false);
    assert.equal(alphaAt(speck, W, 0, 0), 255);
  });

  it('fades near-white pixels beside the cut instead of leaving a fringe', () => {
    const W = 40;
    // rows 0-1 white, row 2 near white (min 244, halfway through the fade), the rest scenery
    const data = image(W, W, (_x, y) => (y < 2 ? white : y === 2 ? [244, 244, 244] : scenery));
    assert.equal(keyOutEdgeWhite(data, W, W), true);
    const fringe = alphaAt(data, W, 10, 2);
    assert.ok(fringe > 100 && fringe < 155, `fringe alpha ${fringe}`);
    assert.equal(alphaAt(data, W, 10, 3), 255);
  });
});
