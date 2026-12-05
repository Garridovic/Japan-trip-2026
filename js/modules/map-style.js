// The look of «Fácil de leer»: starts from OpenFreeMap's «bright» style and makes it readable for a visitor.
// Latin (Spanish when OpenStreetMap has it) names with the Japanese under them, stations and temples that stand out,
// ropeway and boat lines, and dark colours of its own. Pure functions (no DOM, no MapLibre), unit-tested.

const latin = ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name']];

/** Label with the readable name first and the Japanese one (the one on the street signs) after it. */
export const bilingualName = (separator = '\n') => ['case',
  ['all', ['has', 'name:nonlatin'], ['has', 'name:latin']],
  ['format', latin, {}, separator, {}, ['get', 'name:nonlatin'], { 'font-scale': 0.85 }],
  latin];

const DARK = {
  background: '#18262c', water: '#0f3347', building: '#26383f', buildingLine: '#33474f', green: '#1d3530',
  roadMajor: '#7d939c', road: '#4b626b', roadCasing: '#101b20', rail: '#5d6f77', text: '#dfe8ea', halo: '#101b20'
};

function darken(layer) {
  const source = layer['source-layer'];
  const paint = { ...layer.paint };
  delete paint['fill-pattern'];
  if (layer.type === 'background') paint['background-color'] = DARK.background;
  else if (layer.type === 'fill') {
    if (source === 'water') paint['fill-color'] = DARK.water;
    else if (source === 'building') Object.assign(paint, { 'fill-color': DARK.building, 'fill-outline-color': DARK.buildingLine });
    else if (source === 'park' || source === 'landcover') Object.assign(paint, { 'fill-color': DARK.green, 'fill-opacity': 0.8 });
    else Object.assign(paint, { 'fill-color': DARK.building, 'fill-opacity': 0.5 });
  } else if (layer.type === 'fill-extrusion') paint['fill-extrusion-color'] = DARK.building;
  else if (layer.type === 'line') {
    if (source === 'transportation') {
      paint['line-color'] = /casing/.test(layer.id) ? DARK.roadCasing
        : /rail/.test(layer.id) ? DARK.rail
          : /motorway|trunk|primary|secondary/.test(layer.id) ? DARK.roadMajor : DARK.road;
    } else if (source === 'water' || source === 'waterway') paint['line-color'] = DARK.water;
    else paint['line-color'] = DARK.road;
  } else if (layer.type === 'symbol') Object.assign(paint, { 'text-color': DARK.text, 'text-halo-color': DARK.halo, 'text-halo-width': 1.4 });
  return { ...layer, paint };
}

/** Layers added on top of the base style. */
function extraLayers(source, dark) {
  const halo = dark ? DARK.halo : '#ffffff';
  const line = (id, filter, color, width, extra = {}) => ({
    id, type: 'line', source, 'source-layer': 'transportation', filter,
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': 0.8, ...extra }
  });
  const label = (id, filter, color, size, minzoom, padding) => ({
    id, type: 'symbol', source, 'source-layer': 'poi', minzoom, filter,
    layout: { 'text-field': bilingualName(), 'text-font': ['Noto Sans Bold'], 'text-size': size, 'text-max-width': 8, 'text-padding': padding },
    paint: { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1.8 }
  });
  return {
    lines: [
      line('guide-rail', ['==', ['get', 'class'], 'rail'], dark ? '#5fae84' : '#3d8a61', 2),
      line('guide-transit', ['==', ['get', 'class'], 'transit'], dark ? '#a98bd0' : '#8a5bb0', 1.8),
      line('guide-aerialway', ['==', ['get', 'class'], 'aerialway'], dark ? '#f2c46d' : '#8a5a00', 2.5, { 'line-dasharray': [2, 1] }),
      line('guide-ferry', ['==', ['get', 'class'], 'ferry'], dark ? '#7fc0ee' : '#1d62a8', 2, { 'line-dasharray': [3, 2] })
    ],
    labels: [
      // MapLibre counts zoom one below Leaflet: 14.5 here is the app's zoom 15.5. The generous padding keeps one name
      // where several operators share a station.
      label('guide-worship', ['==', ['get', 'class'], 'place_of_worship'], dark ? '#f2a596' : '#9b3222', 12, 14.5, 6),
      label('guide-station', ['all', ['==', ['get', 'class'], 'railway'], ['in', ['get', 'subclass'], ['literal', ['station', 'halt']]]],
        dark ? '#8fe0b4' : '#14603a', 13.5, 11, 24)
    ]
  };
}

const namesSomething = (field) => field !== undefined && JSON.stringify(field).includes('name');

/** The «Fácil de leer» style built from OpenFreeMap's «bright» style. Does not change the input. */
export function buildGuideStyle(base, { dark = false } = {}) {
  const vectorSource = Object.keys(base.sources).find((key) => base.sources[key].type === 'vector');
  // The shaded-relief raster only shows when zoomed far out of Japan: leaving it out keeps the saved map to one source.
  const sources = { [vectorSource]: base.sources[vectorSource] };
  let layers = base.layers
    .filter((layer) => !layer.source || layer.source === vectorSource)
    .map((layer) => {
      const field = layer.layout?.['text-field'];
      if (!namesSomething(field)) return layer;
      return { ...layer, layout: { ...layer.layout, 'text-field': bilingualName(layer.layout['symbol-placement'] === 'line' ? '  ' : '\n') } };
    });
  if (dark) layers = layers.map(darken);
  const extra = extraLayers(vectorSource, dark);
  const firstLabel = layers.findIndex((layer) => layer.type === 'symbol');
  const at = firstLabel < 0 ? layers.length : firstLabel;
  layers = [...layers.slice(0, at), ...extra.lines, ...layers.slice(at), ...extra.labels];
  return { ...base, sources, layers };
}
