import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS } from './helpers.js';
import { vectorServer, mockImageTiles, GL_ARGS } from './vector-mock.js';

// Apart from offline.spec.js: drawing the vector map needs software WebGL, which slows every other page of a browser.
test.use({ serviceWorkers: 'allow', launchOptions: { args: GL_ARGS } });

test('the saved map shows offline with «Fácil de leer», even if you were looking at another one', async ({ page, context }) => {
  test.setTimeout(150_000);
  const save = page.locator('#save-offline-map');
  const status = page.locator('#save-offline-status');
  const cacheSize = (name) => page.evaluate(async (prefix) => {
    const key = (await caches.keys()).find((cache) => cache.startsWith(prefix));
    return key ? (await (await caches.open(key)).keys()).length : 0;
  }, name);
  await mockImageTiles(context);
  const server = await vectorServer(context);
  await page.addInitScript(() => { window.__tilePauseScale = 0; });
  await page.goto('/?city=kyoto&tab=mapa');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => cacheSize('japan-guide-'), { timeout: 30_000 }).toBeGreaterThan(100);
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  expect(server.requests).toBe(0); // «Clásico» is on screen: nothing of the vector map has been seen

  await save.click(); // opens «Todo guardado», where the one download button is
  await page.locator('#offline-maps-download').click();
  await expect(status).toContainText(/^✓ Mapas de todas las ciudades guardados/, { timeout: 90_000 });
  expect(await cacheSize('japan-map-saved')).toBeGreaterThan(200);
  await page.keyboard.press('Escape');
  server.up = false;
  await context.setOffline(true);
  await page.goto('/?city=kyoto&tab=mapa');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
  await page.locator('#city-map').scrollIntoViewIfNeeded();
  await expect(page.locator('#city-map')).toHaveAttribute('data-base', 'facil', { timeout: 20_000 });
  await expect(page.locator('#city-map')).toHaveAttribute('data-drawn', 'true', { timeout: 20_000 });
  // The saved state is remembered after a reload and shown again.
  await expect(status).toContainText(/^✓ Mapas de todas las ciudades guardados/);
});
