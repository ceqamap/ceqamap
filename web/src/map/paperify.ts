import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * Recolor an OpenMapTiles-schema style (OpenFreeMap Positron or Dark) into
 * the site's palette. Matching is by layer id and source-layer, so it keeps
 * working if OpenFreeMap adds or renames a few layers: anything unmatched is
 * left as is.
 */

interface Palette {
  background: string;
  water: string;
  waterway: string;
  green: string;
  landuse: string;
  building: string;
  roadMajor: string;
  roadMinor: string;
  rail: string;
  boundary: string;
  label: string;
  labelStrong: string;
  halo: string;
}

export const PALETTES: Record<'paper' | 'night', Palette> = {
  paper: {
    background: '#f4f2ee',
    water: '#d5dee2',
    waterway: '#c6d3d8',
    green: '#e9e8df',
    landuse: '#efede8',
    building: '#e6e3dc',
    roadMajor: '#ffffff',
    roadMinor: '#faf9f6',
    rail: '#e0ddd6',
    boundary: '#cfcbc3',
    label: '#8d8981',
    labelStrong: '#3b3a38',
    halo: '#f4f2ee',
  },
  // Land stays at the #121212 surface the stage colors were validated on;
  // everything else steps away from it so water, parks, streets and labels
  // read apart (the first version had water and land 3 levels apart).
  night: {
    background: '#121212',
    water: '#0c171d',
    waterway: '#1a2b34',
    green: '#182a1d',
    landuse: '#171716',
    building: '#21201f',
    roadMajor: '#3d3b38',
    roadMinor: '#292826',
    rail: '#33312e',
    boundary: '#55524d',
    label: '#8f8b84',
    labelStrong: '#d6d3cc',
    halo: '#121212',
  },
};

type Role = keyof Palette | null;

/** Which palette role a layer plays, judged by its id and source-layer. */
export function roleFor(layer: Pick<LayerSpecification, 'id' | 'type'> & { 'source-layer'?: string }): Role {
  const id = layer.id.toLowerCase();
  const src = (layer['source-layer'] ?? '').toLowerCase();
  if (layer.type === 'background') return 'background';
  if (layer.type === 'symbol') {
    return /place|country|state|city|capital/.test(id) && !/village|hamlet|suburb|neighbourhood/.test(id)
      ? 'labelStrong'
      : 'label';
  }
  if (src === 'water' || /^water($|_)/.test(id)) return 'water';
  if (src === 'waterway' || id.includes('waterway')) return 'waterway';
  if (src === 'park' || /park|wood|grass|forest|landcover/.test(id)) return 'green';
  if (src === 'landuse' || id.includes('landuse')) return 'landuse';
  if (src === 'building' || id.includes('building')) return 'building';
  if (src === 'boundary' || id.includes('boundary') || id.includes('admin')) return 'boundary';
  if (/rail|transit/.test(id)) return 'rail';
  if (src === 'transportation' || /road|highway|street|bridge|tunnel|motorway|trunk|path/.test(id)) {
    return /motorway|trunk|primary|major/.test(id) ? 'roadMajor' : 'roadMinor';
  }
  return null;
}

/**
 * Set an OpenFreeMap style's labels in Geist: bold stays heavier (SemiBold),
 * everything else, italics included, is Regular. Our glyph folder has only
 * those two, so every label layer must name one of them.
 */
export function geistLabels(style: StyleSpecification): StyleSpecification {
  const layers = style.layers.map((l): LayerSpecification => {
    if (l.type !== 'symbol' || !l.layout?.['text-field']) return l;
    const bold = JSON.stringify(l.layout['text-font'] ?? '').includes('Bold');
    return { ...l, layout: { ...l.layout, 'text-font': [bold ? 'Geist SemiBold' : 'Geist Regular'] } };
  });
  return { ...style, layers };
}

export function paperify(style: StyleSpecification, palette: 'paper' | 'night'): StyleSpecification {
  const p = PALETTES[palette];
  const layers = style.layers.map((layer): LayerSpecification => {
    const role = roleFor(layer as Parameters<typeof roleFor>[0]);
    if (!role) return layer;
    const color = p[role];
    const paint = { ...(layer.paint ?? {}) } as Record<string, unknown>;
    switch (layer.type) {
      case 'background':
        paint['background-color'] = color;
        break;
      case 'fill':
        paint['fill-color'] = color;
        delete paint['fill-pattern'];
        delete paint['fill-outline-color'];
        // OpenFreeMap Dark draws woods and residential areas at 40% opacity,
        // which on a near-black map leaves parks indistinguishable. Night
        // uses its own solid colors instead.
        if (palette === 'night' && (role === 'green' || role === 'landuse')) paint['fill-opacity'] = 1;
        break;
      case 'line':
        paint['line-color'] = color;
        break;
      case 'symbol':
        paint['text-color'] = color;
        paint['text-halo-color'] = p.halo;
        paint['text-halo-width'] = 1.2;
        delete paint['icon-color'];
        break;
      case 'fill-extrusion':
        paint['fill-extrusion-color'] = p.building;
        break;
      default:
        return layer;
    }
    return { ...layer, paint } as LayerSpecification;
  });
  // OpenFreeMap Dark has no layer for the `park` source layer (the Presidio,
  // state and national parks), which Positron draws, nor for grass, where
  // OpenMapTiles puts city parks. Add both for Night, above the land-use layers.
  if (palette === 'night' && !layers.some((l) => (l as { 'source-layer'?: string })['source-layer'] === 'park')) {
    const source = Object.keys(style.sources).find((k) => k === 'openmaptiles');
    const after = layers.findIndex((l) => l.id === 'landuse_park');
    if (source && after >= 0) {
      const polygons = ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false];
      layers.splice(
        after + 1,
        0,
        {
          id: 'park',
          type: 'fill',
          source,
          'source-layer': 'park',
          filter: polygons,
          paint: { 'fill-color': p.green },
        } as unknown as LayerSpecification,
        // City parks (leisure=park, e.g. Golden Gate Park) are landcover "grass".
        {
          id: 'landcover_grass',
          type: 'fill',
          source,
          'source-layer': 'landcover',
          filter: ['all', polygons, ['==', ['get', 'class'], 'grass']],
          paint: { 'fill-color': p.green },
        } as unknown as LayerSpecification,
      );
    }
  }
  // Points of interest compete with our data; hide their icons and labels.
  const quiet = layers.map((l) =>
    /poi|aerodrome|airport_label|housenumber/.test(l.id)
      ? ({ ...l, layout: { ...(l.layout ?? {}), visibility: 'none' } } as LayerSpecification)
      : l,
  );
  return { ...style, layers: quiet };
}

/**
 * Ocean tone for the aerial basemaps. USGS imagery has no tiles over open
 * water and its coastal tiles carry stretched edge pixels, so the aerial styles
 * paint this over the ocean and use it as the background where tiles are missing.
 */
export const AERIAL_OCEAN = '#223c49';

/**
 * Solid ocean fill from OpenMapTiles water polygons (class "ocean"), drawn over
 * the imagery to hide missing tiles, tile-shaped gaps and edge streaks along the
 * coast. It fades out between z13 and z15, where the imagery is detailed and
 * the OpenStreetMap shoreline would start to cut into piers and harbors.
 */
export function oceanMask(source: string): LayerSpecification {
  return {
    id: 'ocean-mask',
    type: 'fill',
    source,
    'source-layer': 'water',
    filter: ['==', ['get', 'class'], 'ocean'],
    paint: { 'fill-color': AERIAL_OCEAN, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 1, 15, 0] },
  } as LayerSpecification;
}

/** Tints for the shaded relief basemap, whose USGS tiles are plain gray. */
export const RELIEF = {
  land: '#8fb070',
  landOpacity: 0.2,
  water: '#bcd7e6',
  /**
   * Deeper shading, to make up for the wash. Contrast alone bleaches the gentle
   * slopes to white; lowering the brightness ceiling with it keeps them.
   */
  raster: { 'raster-contrast': 0.3, 'raster-brightness-max': 0.86 },
  highway: '#ffffff',
  boundary: '#77736a',
  label: '#3b3a38',
  halo: 'rgba(244, 244, 238, 0.9)',
};

/**
 * Layers drawn over the gray relief: a light green wash, then water from
 * OpenMapTiles on top, so lakes, bays and the ocean are flat blue. Dry lakes and
 * seasonal streams (`intermittent`), common in California's deserts, stay land.
 * Faint highways, state and national lines, and city and town names go over
 * that, for orientation. If the vector tiles fail, the relief and wash still draw.
 */
export function reliefTint(source: string): LayerSpecification[] {
  const lasting = ['!=', ['get', 'intermittent'], 1];
  return [
    {
      id: 'relief-land',
      type: 'background',
      paint: { 'background-color': RELIEF.land, 'background-opacity': RELIEF.landOpacity },
    },
    {
      id: 'relief-water',
      type: 'fill',
      source,
      'source-layer': 'water',
      filter: lasting,
      paint: { 'fill-color': RELIEF.water },
    },
    {
      id: 'relief-rivers',
      type: 'line',
      source,
      'source-layer': 'waterway',
      filter: ['all', ['==', ['get', 'class'], 'river'], lasting],
      paint: { 'line-color': RELIEF.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 13, 2.5] },
    },
    {
      id: 'relief-highways',
      type: 'line',
      source,
      'source-layer': 'transportation',
      minzoom: 6,
      filter: ['match', ['get', 'class'], ['motorway', 'trunk'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': RELIEF.highway,
        'line-opacity': 0.85,
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 10, 1.6, 14, 4],
      },
    },
    {
      id: 'relief-boundaries',
      type: 'line',
      source,
      'source-layer': 'boundary',
      // National (2) and state (4) lines on land only.
      filter: ['all', ['match', ['get', 'admin_level'], [2, 4], true, false], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': RELIEF.boundary, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 12, 2] },
    },
    reliefPlaces(source, 'town', 9, 11.5),
    reliefPlaces(source, 'city', 0, 13),
  ] as LayerSpecification[];
}

/** Names for one OpenMapTiles place class; the more important (lower rank) win collisions. */
function reliefPlaces(source: string, kind: 'city' | 'town', minzoom: number, size: number) {
  return {
    id: `relief-${kind}`,
    type: 'symbol',
    source,
    'source-layer': 'place',
    minzoom,
    filter: ['==', ['get', 'class'], kind],
    layout: {
      'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
      'text-font': ['Geist Regular'],
      'text-size': size,
      // Project counts claim their space first; try each side of the city for room.
      'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'],
      'text-radial-offset': 1.2,
      'text-justify': 'auto',
      'text-padding': 1,
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: { 'text-color': RELIEF.label, 'text-halo-color': RELIEF.halo, 'text-halo-width': 1.4 },
  };
}

/**
 * Turn an OpenMapTiles style into a transparent overlay for aerial imagery:
 * place names, major roads, and boundaries only, in white with a dark halo.
 * Used for "Aerial + labels" after USGS retired its USGSImageryTopo service.
 */
export function labelOverlay(style: StyleSpecification): LayerSpecification[] {
  const keep = (l: LayerSpecification) => {
    const id = l.id.toLowerCase();
    if (/poi|housenumber|aerodrome|airport|mountain_peak|water_name|waterway/.test(id)) return false;
    if (l.type === 'symbol') return Boolean((l.layout as Record<string, unknown> | undefined)?.['text-field']);
    if (l.type === 'line') return /boundary|admin|motorway|trunk|primary/.test(id) && !/casing|tunnel/.test(id);
    return false;
  };
  return style.layers.filter(keep).map((l): LayerSpecification => {
    if (l.type === 'symbol') {
      const layout = { ...(l.layout ?? {}) } as Record<string, unknown>;
      delete layout['icon-image'];
      return {
        ...l,
        id: `labels-${l.id}`,
        layout,
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0, 0, 0, 0.75)', 'text-halo-width': 1.4 },
      } as LayerSpecification;
    }
    const isBoundary = /boundary|admin/.test(l.id.toLowerCase());
    const paint = { ...(l.paint ?? {}) } as Record<string, unknown>;
    paint['line-color'] = isBoundary ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.35)';
    delete paint['line-opacity'];
    return { ...l, id: `labels-${l.id}`, paint } as LayerSpecification;
  });
}
