import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BLANK_TILE_MAX_BYTES, isAllWhite } from './usgsTiles.ts';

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
});
