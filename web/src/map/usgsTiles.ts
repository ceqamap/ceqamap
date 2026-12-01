/**
 * USGS aerial tiles with the "no imagery here" tiles removed.
 *
 * Outside the United States the USGSImageryOnly service has low-resolution
 * imagery up to z8, and from z9 up it answers 200 with a blank white JPEG
 * (a few KB at most, in a few variants) instead of 404, so Mexico and Canada drew as white
 * rectangles with stair-step edges along the border. MapLibre can't tell that
 * from imagery, so the style loads these tiles through the `usgs://` protocol,
 * which swaps blank ones for a transparent pixel and lets what's underneath
 * (a z8-capped copy of the same service, then the background) show through.
 *
 * Tile URL: usgs://<service>/MapServer/tile/{z}/{y}/{x}
 */

export const USGS_TILE_HOST = 'https://basemap.nationalmap.gov/arcgis/rest/services/';

/** Real imagery tiles are well above this; the blank tile is about 2.4 KB. */
export const BLANK_TILE_MAX_BYTES = 4096;

/** A 1x1 fully transparent PNG (checked by the test). */
export const TRANSPARENT_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

/**
 * True when (nearly) the whole image is white. The blank tiles come in a few
 * variants (plain white, or white with a stray line or text), so a tile counts
 * when at least `fraction` of its pixels are light; real imagery, even pale salt
 * flats or snow, stays well below that.
 */
export function isMostlyWhite(rgba: ArrayLike<number>, fraction = 0.99, threshold = 235): boolean {
  const total = rgba.length / 4;
  if (total === 0) return false;
  let light = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] >= threshold && rgba[i + 1] >= threshold && rgba[i + 2] >= threshold) light++;
  }
  return light / total >= fraction;
}

/** Whether a small tile response is the blank placeholder. An undecodable one counts as blank too. */
async function isBlankTile(bytes: ArrayBuffer): Promise<boolean> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const size = 64;
    const canvas =
      typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(size, size);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return false;
    ctx.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    return isMostlyWhite(ctx.getImageData(0, 0, size, size).data);
  } catch {
    return true;
  }
}

/** MapLibre protocol handler for `usgs://` tile URLs (see addProtocol). */
export async function usgsTile(
  params: { url: string },
  abortController: AbortController,
): Promise<{ data: ArrayBuffer }> {
  const res = await fetch(params.url.replace(/^usgs:\/\//, USGS_TILE_HOST), { signal: abortController.signal });
  if (res.status === 404) return { data: TRANSPARENT_PNG.slice().buffer };
  if (!res.ok) throw Object.assign(new Error(`USGS tile ${res.status}`), { status: res.status });
  const bytes = await res.arrayBuffer();
  const blank = bytes.byteLength < BLANK_TILE_MAX_BYTES && (await isBlankTile(bytes));
  return { data: blank ? TRANSPARENT_PNG.slice().buffer : bytes };
}
