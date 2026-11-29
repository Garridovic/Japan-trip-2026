import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS } from './helpers.js';

// The three appointments already booked (PokéPark 9 dic, Museo Nintendo 14 dic, Kabukiza 21 dic) stand out on the map,
// never hide inside a group, say their time and are found by the words people use for them.
const BOOKED = '#city-map .poi-marker.is-booked';
const GROUPS = '#city-map .poi-cluster';
const input = (page) => page.locator('#map-search-input');
const rows = (page) => page.locator('#map-search-drop .map-search-row-item');
const phone = (width) => ({ viewport: { width, height: width === 320 ? 640 : 844 }, isMobile: true, hasTouch: true });

for (const width of [390, 320]) {
  test.describe(`booked appointments at ${width} px`, () => {
    test.use(phone(width));

    test('Kioto: «museo» finds the Nintendo Museum first and its card says «Reserva · 16:00»', async ({ page }) => {
      await page.goto('/?view=mapa');
      await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
      await expect(page.locator(BOOKED)).toHaveCount(1);
      const shape = await page.locator(`${BOOKED} span`).boundingBox();
      const plain = await page.locator('#city-map .poi-marker.is-visit:not(.is-booked) span').first().boundingBox();
      expect(shape.width).toBeGreaterThan(plain.width); // bigger than an ordinary visit
      for (const query of ['museo', 'nintendo']) {
        await input(page).fill(query);
        await expect(rows(page).first()).toContainText('Museo Nintendo');
      }
      await rows(page).first().click();
      await expect(page.locator('#map-card-body')).toContainText('Museo Nintendo · Uji');
      await expect(page.locator('#map-card-body .popup-booked')).toHaveText('Reserva · 16:00 · Entradas compradas');
    });

    test('Tokio: «pokemon», «teatro» and «kabuki» find the booked places, which stay out of the groups', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('map-cluster-enabled', '1'));
      await page.goto('/?city=tokyo&view=mapa');
      await expect(page.locator('#city-map')).toHaveAttribute('data-clustered', 'true', { timeout: 20_000 });
      await expect(page.locator(GROUPS).first()).toBeVisible({ timeout: 20_000 });
      await expect(page.locator(BOOKED)).toHaveCount(2); // PokéPark and Kabukiza are loose even at the overview zoom
      await input(page).fill('pokemon');
      await expect(rows(page).first()).toContainText('PokéPark');
      for (const query of ['teatro', 'kabuki']) {
        await input(page).fill(query);
        await expect(rows(page).first()).toContainText('Kabukiza');
      }
      await rows(page).first().click();
      await expect(page.locator('#map-card-body .popup-booked')).toHaveText('Reserva · Kabuki 14:30 · entradas compradas');
    });
  });
}
