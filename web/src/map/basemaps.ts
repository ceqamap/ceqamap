import type { RasterSourceSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * Basemaps. All are free to use without an API key:
 *
 *   OpenFreeMap  vector tiles from OpenStreetMap data (ODbL; attribution required)
 *                https://openfreemap.org
 *   USGS TNM     The National Map tile caches; U.S. public domain
 *                https://basemap.nationalmap.gov
 *                (USGSImageryTopo was retired by 2026-11; "Aerial + labels" is now
 *                composed from USGSImageryOnly plus OpenFreeMap labels.)
 *
 * "Paper" and "Night" are OpenFreeMap styles recolored at load time to match
 * the site's palette (see paperify.ts), so we get a custom cartographic look
 * without hosting our own tiles.
 */

export type BasemapId = 'paper' | 'night' | 'streets' | 'topo' | 'imagery' | 'hybrid' | 'relief';

export interface Basemap {
  id: BasemapId;
  label: string;
  /** Which status palette and point halo to use on top of this basemap. */
  mode: 'light' | 'dark';
  /**
   * Shown instead when this basemap's tile host is down (see basemapWatch.ts):
   * the OpenFreeMap styles fall back to USGS, which is hosted separately.
   */
  fallback?: BasemapId;
  /** Swatch for the picker. */
  swatch: string;
  style: () => Promise<StyleSpecification | string>;
}

/** Map label glyphs (Geist), served with the site from web/public/fonts. */
export const GLYPHS = `${globalThis.location?.origin ?? ''}/fonts/{fontstack}/{range}.pbf`;
/** Font for our own labels (cluster counts). */
export const LABEL_FONT = ['Geist SemiBold'];

const OPENFREEMAP_PLANET = 'https://tiles.openfreemap.org/planet';
const OSM_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const USGS_ATTRIBUTION =
  '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USGS The National Map</a>';

function usgs(service: string, maxzoom: number): () => Promise<StyleSpecification> {
  return async () => ({
    version: 8,
    glyphs: GLYPHS,
    sources: {
      basemap: {
        type: 'raster',
        tiles: [`https://basemap.nationalmap.gov/arcgis/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`],
        tileSize: 256,
        maxzoom,
        attribution: USGS_ATTRIBUTION,
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#e9e7e2' } },
      { id: 'basemap', type: 'raster', source: 'basemap' },
    ],
  });
}

/**
 * USGS aerial imagery, with the ocean painted over (see oceanMask) and its blank
 * out-of-coverage tiles made transparent (see usgsTiles.ts). `vector` is
 * an OpenFreeMap style that is already being loaded; its source supplies the
 * water polygons, otherwise the planet tileset is added just for the mask.
 * If those tiles fail the mask simply doesn't draw and the background shows.
 */
async function aerial(vector?: StyleSpecification): Promise<StyleSpecification> {
  const [imagery, { AERIAL_OCEAN, oceanMask }] = await Promise.all([
    usgs('USGSImageryOnly', 16)(),
    import('./paperify.ts'),
  ]);
  const waterLayer = vector?.layers.find((l) => 'source-layer' in l && l['source-layer'] === 'water');
  const waterSource = waterLayer && 'source' in waterLayer ? waterLayer.source : undefined;
  // The service's tiles minus its blank "no imagery" ones (see usgsTiles.ts).
  const usgsRaster: RasterSourceSpecification = {
    type: 'raster',
    tiles: ['usgs://USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'],
    tileSize: 256,
  };
  const sources: StyleSpecification['sources'] = {
    // Soft imagery for what the full-resolution layer leaves transparent (Mexico, Canada).
    'basemap-low': { ...usgsRaster, maxzoom: 8, attribution: USGS_ATTRIBUTION },
    basemap: { ...usgsRaster, maxzoom: 16 },
  };
  if (!waterSource) {
    sources.ocean = { type: 'vector', url: OPENFREEMAP_PLANET, attribution: OSM_ATTRIBUTION };
  }
  return {
    ...imagery,
    sources,
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': AERIAL_OCEAN } },
      {
        id: 'basemap-low',
        type: 'raster',
        source: 'basemap-low',
        // The service's z8 imagery differs from its US photos at both borders: 2 to 5
        // times as saturated (0.44 to 0.61 against 0.13 to 0.32) and 16 to 18 points
        // darker in luminance. Lift and desaturate it so the border reads as a change
        // of detail, not of tone. No contrast boost: it darkens the dark Canadian side.
        paint: { 'raster-saturation': -0.6, 'raster-brightness-min': 0.1 },
      },
      { id: 'basemap', type: 'raster', source: 'basemap' },
      oceanMask(waterSource ?? 'ocean'),
    ],
  };
}

/** USGS shaded relief with green land, blue water, highways and place names (see reliefTint). */
async function shadedRelief(): Promise<StyleSpecification> {
  const [relief, { RELIEF, reliefTint }] = await Promise.all([
    usgs('USGSShadedReliefOnly', 13)(),
    import('./paperify.ts'),
  ]);
  return {
    ...relief,
    sources: {
      ...relief.sources,
      openmaptiles: { type: 'vector', url: OPENFREEMAP_PLANET, attribution: OSM_ATTRIBUTION },
    },
    layers: [
      ...relief.layers.map((l) => (l.type === 'raster' ? { ...l, paint: RELIEF.raster } : l)),
      ...reliefTint('openmaptiles'),
    ],
  };
}

/** USGS aerial imagery with OpenStreetMap labels drawn on top. */
async function imageryWithLabels(): Promise<StyleSpecification> {
  const vector = await openFreeMap('positron');
  const imagery = await aerial(vector);
  const { labelOverlay } = await import('./paperify.ts');
  return {
    ...imagery,
    glyphs: GLYPHS,
    sprite: vector.sprite,
    sources: { ...imagery.sources, ...vector.sources },
    layers: [...imagery.layers, ...labelOverlay(vector)],
  };
}

async function openFreeMap(name: string, recolor?: 'paper' | 'night'): Promise<StyleSpecification> {
  const res = await fetch(`https://tiles.openfreemap.org/styles/${name}`).catch(() => null);
  if (!res?.ok) throw new Error('This base map couldn’t load. Try another under Layers.');
  const style = (await res.json()) as StyleSpecification;
  for (const src of Object.values(style.sources)) {
    if ('attribution' in src || src.type === 'vector') (src as { attribution?: string }).attribution = OSM_ATTRIBUTION;
  }
  const { geistLabels, paperify } = await import('./paperify.ts');
  const labelled = { ...geistLabels(style), glyphs: GLYPHS };
  return recolor ? paperify(labelled, recolor) : labelled;
}

export const BASEMAPS: readonly Basemap[] = [
  {
    id: 'paper',
    label: 'Paper',
    mode: 'light',
    swatch: '#f4f2ee',
    fallback: 'topo',
    style: () => openFreeMap('positron', 'paper'),
  },
  {
    id: 'night',
    label: 'Night',
    mode: 'dark',
    swatch: '#121212',
    fallback: 'imagery',
    style: () => openFreeMap('dark', 'night'),
  },
  {
    id: 'streets',
    label: 'Streets',
    mode: 'light',
    swatch: '#f2efe9',
    fallback: 'topo',
    style: () => openFreeMap('liberty'),
  },
  { id: 'topo', label: 'USGS Topo', mode: 'light', swatch: '#d9e4c8', style: usgs('USGSTopo', 16) },
  { id: 'imagery', label: 'Aerial', mode: 'dark', swatch: '#4a5a3c', style: () => aerial() },
  {
    id: 'hybrid',
    label: 'Aerial + labels',
    mode: 'dark',
    swatch: '#5d6b4c',
    fallback: 'imagery',
    style: imageryWithLabels,
  },
  { id: 'relief', label: 'Shaded relief', mode: 'light', swatch: '#ccd6c0', style: shadedRelief },
];

export const DEFAULT_BASEMAP: BasemapId = 'paper';

export function basemapById(id: string | null | undefined): Basemap {
  return BASEMAPS.find((b) => b.id === id) ?? BASEMAPS.find((b) => b.id === DEFAULT_BASEMAP)!;
}
