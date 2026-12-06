import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS } from './helpers.js';
import { mockImageTiles } from './vector-mock.js';

const credits = (page) => page.locator('#city-map .leaflet-control-attribution');
const button = (page) => page.getByRole('button', { name: 'Créditos del mapa' });

async function openMap(page, context) {
  await mockImageTiles(context);
  await page.goto('/?view=mapa');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
}
/** A place on the map with nothing on top of it. */
const touchMap = (page) => page.locator('#city-map').dispatchEvent('pointerdown');

for (const [width, height] of [[390, 844], [320, 640]]) {
  test.describe(`map credits at ${width} px`, () => {
    test.use({ viewport: { width, height } });

    test('show when the map opens, fold into «i» after a while and come back with it', async ({ page, context }) => {
      await openMap(page, context);
      await expect(credits(page)).toBeVisible();
      await expect(credits(page)).toContainText('OpenStreetMap');
      await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
      const [pill, zoom] = [await credits(page).boundingBox(), await page.locator('#city-map .leaflet-control-zoom').boundingBox()];
      expect(pill.x + pill.width).toBeLessThanOrEqual(zoom.x);
      await expect(credits(page)).toBeHidden({ timeout: 10_000 });
      await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
      const box = await button(page).boundingBox();
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      await button(page).click();
      await expect(credits(page)).toBeVisible();
      await button(page).click();
      await expect(credits(page)).toBeHidden();
    });

    test('touching the map folds them at once', async ({ page, context }) => {
      await openMap(page, context);
      await button(page).click(); // closed
      await button(page).click(); // opened by hand: no timer
      await expect(credits(page)).toBeVisible();
      await touchMap(page);
      await expect(credits(page)).toBeHidden({ timeout: 1_000 });
    });

    test('the offline banner covers neither the «i» button nor the zoom', async ({ page, context }) => {
      await openMap(page, context);
      await context.setOffline(true);
      const banner = page.locator('#offline-banner');
      await expect(banner).toBeVisible();
      const top = (await banner.boundingBox()).y;
      for (const control of [button(page), page.locator('#city-map .leaflet-control-zoom')]) {
        await expect.poll(async () => { const box = await control.boundingBox(); return box.y + box.height; }).toBeLessThanOrEqual(top + 0.5);
      }
      await context.setOffline(false);
      await expect(banner).toBeHidden();
    });
  });
}

test('a new background shows its credits once the «Capas» sheet is closed', async ({ page, context }) => {
  await openMap(page, context);
  await expect(credits(page)).toBeHidden({ timeout: 10_000 });
  await page.locator('#map-layers-button').click();
  await page.locator('[data-map-base="foto"]').click();
  await expect(page.locator('#city-map')).toHaveAttribute('data-base', 'foto');
  await page.locator('#map-sheet-close').click();
  await expect(credits(page)).toBeVisible();
  await expect(credits(page)).toContainText('地理院タイル');
});

test('the small map of the guide keeps the credits in view and has no «i» button', async ({ page, context }) => {
  await mockImageTiles(context);
  await page.goto('/?tab=mapa');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
  await expect(credits(page)).toBeVisible();
  await expect(button(page)).toHaveCount(0);
  // After a round trip through the full-screen map they are still there.
  await page.locator('[data-view-target="mapa"]').click();
  await expect(button(page)).toHaveCount(1);
  await page.goBack();
  await expect(button(page)).toHaveCount(0);
  await expect(credits(page)).toBeVisible();
});
