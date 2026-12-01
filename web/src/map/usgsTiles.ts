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
 * Tiles on the edge of the footprint hold imagery on one side and white on the
 * other, so those get their white part faded to transparent too.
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

/** Pixels at least this bright in every channel are "no imagery" white, not scenery. */
export const WHITE_FLOOR = 252;
/** Below this brightness a pixel is left fully opaque; between the two it fades out. */
export const WHITE_FADE_FROM = 235;
/**
 * A tile is cut only when at least this share of it is pure white. Imagery tiles
 * measure exactly 0 (253 sampled across the western US), and a one-row strip of
 * white at the edge of the footprint is about 1.6% of the 64x64 sample.
 */
export const PARTIAL_MIN_SHARE = 0.005;
/** Tiles bigger than this are scenery all over; skip the analysis. */
export const ANALYSIS_MAX_BYTES = 40_000;

/** Share of pixels at least `floor` in every channel. */
export function whiteShare(rgba: ArrayLike<number>, floor = WHITE_FLOOR): number {
  const total = rgba.length / 4;
  if (total === 0) return 0;
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] >= floor && rgba[i + 1] >= floor && rgba[i + 2] >= floor) n++;
  }
  return n / total;
}

/**
 * Some tiles straddle the edge of the imagery footprint: imagery on one side of
 * a curved edge, white on the other. Fades the white to transparent in place,
 * so the soft edge blends instead of leaving a white fringe.
 */
export function keyOutWhite(rgba: Uint8ClampedArray | Uint8Array): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const m = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (m >= WHITE_FLOOR) rgba[i + 3] = 0;
    else if (m > WHITE_FADE_FROM) {
      rgba[i + 3] = Math.min(rgba[i + 3], Math.round((255 * (WHITE_FLOOR - m)) / (WHITE_FLOOR - WHITE_FADE_FROM)));
    }
  }
}

type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function canvasToPng(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<ArrayBuffer> {
  const blob =
    'convertToBlob' in canvas
      ? await canvas.convertToBlob({ type: 'image/png' })
      : await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
        );
  return blob.arrayBuffer();
}

/**
 * Decides what to hand MapLibre for one tile response: the bytes as they are,
 * a transparent pixel for a blank tile, or a re-encoded PNG with the white part
 * of a footprint-edge tile made transparent. An undecodable response is blank.
 */
async function cleanTile(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  if (bytes.byteLength >= ANALYSIS_MAX_BYTES) return bytes;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const probeSize = 64;
    const probe = makeCanvas(probeSize, probeSize);
    const probeCtx = probe.getContext('2d') as Canvas2D | null;
    if (!probeCtx) return bytes;
    probeCtx.drawImage(bitmap, 0, 0, probeSize, probeSize);
    const sample = probeCtx.getImageData(0, 0, probeSize, probeSize).data;
    if (bytes.byteLength < BLANK_TILE_MAX_BYTES && isMostlyWhite(sample)) {
      bitmap.close();
      return TRANSPARENT_PNG.slice().buffer;
    }
    if (whiteShare(sample) < PARTIAL_MIN_SHARE) {
      bitmap.close();
      return bytes;
    }
    const { width, height } = bitmap;
    const full = makeCanvas(width, height);
    const ctx = full.getContext('2d') as Canvas2D | null;
    if (!ctx) return bytes;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = ctx.getImageData(0, 0, width, height);
    keyOutWhite(image.data);
    ctx.putImageData(image, 0, 0);
    return await canvasToPng(full);
  } catch {
    return TRANSPARENT_PNG.slice().buffer;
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
  return { data: await cleanTile(await res.arrayBuffer()) };
}
