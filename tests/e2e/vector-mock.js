// Stand-ins for the map providers, so no test ever asks the real servers. The vector style is the smallest one MapLibre
// accepts; its tiles and letters are empty.
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const CORS = { 'access-control-allow-origin': '*' };
const STYLE = {
  version: 8,
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f4f1ea' } }]
};
const TILEJSON = { tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/planet/build-1/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 };
export const GL_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

/** OpenFreeMap stand-in: refuses everything until `state.up`, can fail some files, and can be slow. */
export async function vectorServer(context, { up = true, delay = 0, failing = () => false } = {}) {
  const state = { up, delay, failing, requests: 0, urls: [] };
  await context.route('**/tiles.openfreemap.org/**', async (route) => {
    const url = route.request().url();
    state.requests += 1;
    state.urls.push(url);
    if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
    if (!state.up || state.failing(url)) return route.fulfill({ status: 503, body: 'down', headers: CORS });
    if (url.includes('/styles/')) return route.fulfill({ status: 200, json: STYLE, headers: CORS });
    if (url.endsWith('/planet')) return route.fulfill({ status: 200, json: TILEJSON, headers: CORS });
    if (url.endsWith('.json')) return route.fulfill({ status: 200, json: {}, headers: CORS });
    if (url.endsWith('.png')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: CORS });
    return route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: Buffer.alloc(0), headers: CORS });
  });
  return state;
}

export const mockImageTiles = async (context) => {
  for (const host of ['**/tile.openstreetmap.org/**', '**/cyberjapandata.gsi.go.jp/**']) {
    await context.route(host, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: CORS }));
  }
};
