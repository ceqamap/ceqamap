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
 * other (sometimes only a thin strip), so those get the white that touches their
 * edge faded to transparent too.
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
 * A tile is cut when pure white that touches its edge makes up at least this
 * share of it. Checked on about 1,000 real tiles: none inside the US had any,
 * including 17 cities from z11 to z16 and 11 tiles over 100 KB; the only ones that
 * did lie on the Mexican border or the coast, and their strips are 1,000 pixels
 * or more. Isolated white (roofs, snow) is at most a few pixels and never reaches
 * a tile edge.
 */
export const EDGE_WHITE_MIN_SHARE = 0.001;
/** Skip the analysis above this size; real tiles are well under it. */
export const ANALYSIS_MAX_BYTES = 1_000_000;

const minChannel = (rgba: ArrayLike<number>, i: number) => Math.min(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);

/** Pixel indices reached from `seeds` through 4-connected pixels at least `floor` bright. */
function floodLight(rgba: ArrayLike<number>, width: number, height: number, seeds: Iterable<number>, floor: number) {
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const out: number[] = [];
  const visit = (i: number) => {
    if (seen[i] || minChannel(rgba, i) < floor) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (const i of seeds) visit(i);
  while (stack.length) {
    const i = stack.pop()!;
    out.push(i);
    const x = i % width;
    const y = (i - x) / width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (y > 0) visit(i - width);
    if (y < height - 1) visit(i + width);
  }
  return out;
}

/**
 * Some tiles straddle the edge of the imagery footprint: imagery on one side of
 * an edge, white on the other, sometimes just a thin strip of it. Fades the white
 * that touches the tile's edge to transparent in place, with a soft edge so no
 * white fringe is left. Returns false, changing nothing, when the tile has none
 * (white elsewhere in the tile, like a roof or snow, is scenery and stays).
 */
export function keyOutEdgeWhite(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): boolean {
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);
  const white = floodLight(rgba, width, height, edge, WHITE_FLOOR);
  if (white.length / (width * height) < EDGE_WHITE_MIN_SHARE) return false;
  for (const i of floodLight(rgba, width, height, white, WHITE_FADE_FROM + 1)) {
    const m = minChannel(rgba, i);
    const alpha = m >= WHITE_FLOOR ? 0 : Math.round((255 * (WHITE_FLOOR - m)) / (WHITE_FLOOR - WHITE_FADE_FROM));
    rgba[i * 4 + 3] = Math.min(rgba[i * 4 + 3], alpha);
  }
  return true;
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
    const { width, height } = bitmap;
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2D | null;
    if (!ctx) {
      bitmap.close();
      return bytes;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = ctx.getImageData(0, 0, width, height);
    if (bytes.byteLength < BLANK_TILE_MAX_BYTES && isMostlyWhite(image.data)) return TRANSPARENT_PNG.slice().buffer;
    if (!keyOutEdgeWhite(image.data, width, height)) return bytes;
    ctx.putImageData(image, 0, 0);
    return await canvasToPng(canvas);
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
