import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS } from './helpers.js';
import { vectorServer, mockImageTiles, GL_ARGS } from './vector-mock.js';

test.use({ launchOptions: { args: GL_ARGS } });
test.beforeEach(() => { test.setTimeout(90_000); }); // software WebGL on a test machine is slow

const map = (page) => page.locator('#city-map');
const sheet = (page) => page.locator('#map-sheet');
const option = (page, key) => sheet(page).locator(`[data-map-base="${key}"]`);
async function openLayers(page, context, { url = '/?view=mapa' } = {}) {
  await mockImageTiles(context);
  const server = await vectorServer(context);
  await page.goto(url);
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
  await page.locator('#map-layers-button').click();
  await expect(sheet(page)).toBeVisible();
  return server;
}

test('«Capas» offers three backgrounds; «Fácil de leer» draws the vector map and the choice is remembered', async ({ page, context }) => {
  const server = await openLayers(page, context);
  await expect(page.locator('#map-sheet-title')).toHaveText('Capas del mapa');
  await expect(sheet(page).locator('[data-map-base]')).toHaveText(['Fácil de leer', 'Clásico', 'Foto aérea']);
  await expect(option(page, 'clasico')).toHaveAttribute('aria-pressed', 'true'); // automated browsers start there
  expect(server.requests).toBe(0);
  await option(page, 'facil').click();
  await expect(map(page)).toHaveAttribute('data-base', 'facil');
  await expect(map(page)).toHaveAttribute('data-drawn', 'true', { timeout: 20_000 });
  await expect(map(page).locator('.leaflet-gl-layer canvas')).toHaveCount(1);
  await expect(map(page).locator('img.leaflet-tile')).toHaveCount(0);
  await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenFreeMap');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length);
  expect(server.urls.some((url) => /\/planet\/build-1\/\d+\/\d+\/\d+\.pbf$/.test(url))).toBe(true);
  await page.reload();
  await expect(map(page)).toHaveAttribute('data-base', 'facil', { timeout: 20_000 });
});

test('the photo is never colour-inverted, relief goes on top of any background and both go away again', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await openLayers(page, context);
  const filter = () => page.evaluate(() => getComputedStyle(document.querySelector('#city-map .leaflet-tile-pane')).filter);
  expect(await filter()).toContain('invert');
  await option(page, 'foto').click();
  await expect(map(page)).toHaveAttribute('data-base', 'foto');
  await expect(map(page).locator('img.leaflet-tile[src*="seamlessphoto"]').first()).toBeAttached();
  expect(await filter()).toBe('none');
  await page.locator('#map-relief').click();
  await expect(page.locator('#map-relief')).toHaveAttribute('aria-pressed', 'true');
  await expect(map(page).locator('.leaflet-relief-pane img[src*="hillshademap"]').first()).toBeAttached();
  await page.locator('#map-relief').click();
  await expect(map(page).locator('.leaflet-relief-pane img')).toHaveCount(0);
  await option(page, 'clasico').click();
  await expect(map(page)).toHaveAttribute('data-base', 'clasico');
});

test('a phone that cannot draw the vector map keeps «Clásico» and says why', async ({ page, context }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) { return /webgl/.test(type) ? null : original.call(this, type, ...rest); };
  });
  await openLayers(page, context);
  await option(page, 'facil').click();
  await expect(page.locator('#map-base-note')).toContainText('no se puede mostrar');
  await expect(map(page)).toHaveAttribute('data-base', 'clasico');
  await expect(map(page).locator('img.leaflet-tile').first()).toBeAttached();
});

test('on a 320 px phone the button column and the sheet fit', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openLayers(page, context);
  for (const key of ['facil', 'clasico', 'foto']) {
    const box = await option(page, key).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
  }
  expect((await page.locator('#map-relief').boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.locator('#map-sheet-close').click();
  const [button, chip] = [await page.locator('#map-layers-button').boundingBox(), await page.locator('#map-city-button').boundingBox()];
  expect(button.width).toBeGreaterThanOrEqual(44);
  expect(button.y).toBeGreaterThan(chip.y + chip.height);
});
