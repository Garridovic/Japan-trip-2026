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
      await expect(page.locator(BOOKED)).toHaveCount(3); // PokéPark, Okta and Kabukiza are loose even at the overview zoom
      await input(page).fill('pokemon');
      await expect(rows(page).first()).toContainText('PokéPark');
      for (const query of ['teatro', 'kabuki']) {
        await input(page).fill(query);
        await expect(rows(page).first()).toContainText('Kabukiza');
      }
      await rows(page).first().click();
      await expect(page.locator('#map-card-body .popup-booked')).toHaveText('Reserva · Kabuki 14:30 · entradas compradas');
      for (const query of ['okta', 'hikarie']) {
        await input(page).fill(query);
        await expect(rows(page).first()).toContainText('Okta');
      }
      await rows(page).first().click();
      await expect(page.locator('#map-card-body .popup-booked')).toHaveText('Reserva · Okta 17:00 · cita confirmada');
    });

    test('Tokio 18 dic: «Día a día» shows the Okta appointment and the fixed dinner at Yakitori Tsukada', async ({ page }) => {
      await page.goto('/?city=tokyo#dia18');
      const day = page.locator('#dia18');
      await expect.poll(() => day.evaluate((element) => element.open)).toBe(true);
      const notices = day.locator('.stop.is-booked');
      await expect(notices).toHaveCount(2);
      await expect(notices.nth(0).locator('.stop-booked-label')).toHaveText('Cita fija');
      await expect(notices.nth(0).locator('.stop-booked-arrive')).toHaveText('En Hikarie a las 16:45');
      await expect(notices.nth(0).locator('.time')).toHaveText('17:00–17:30');
      await expect(notices.nth(0)).toContainText('Okta');
      await expect(notices.nth(1).locator('.stop-booked-label')).toHaveText('Cena fija');
      await expect(notices.nth(1)).toContainText('Cena en Yakitori Tsukada');
      await expect(notices.nth(1).locator('.stop-booked-arrive')).toHaveText('Mesa y hora por confirmar');
      await expect(day.locator('.stop.is-afternoon')).toHaveCount(0);
      await notices.nth(1).scrollIntoViewIfNeeded();
      const box = await notices.nth(1).boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test('Tokio 21 dic: «Día a día» shows the theatre notice between the morning and the afternoon', async ({ page }) => {
      await page.goto('/?city=tokyo#dia21');
      const day = page.locator('#dia21');
      await expect.poll(() => day.evaluate((element) => element.open)).toBe(true);
      const notice = day.locator('.stop.is-booked');
      await expect(notice).toHaveCount(1);
      await expect(notice.locator('.stop-booked-label')).toHaveText('Cita fija');
      await expect(notice.locator('.stop-booked-arrive')).toHaveText('En la puerta a las 14:00');
      await expect(notice.locator('.time')).toHaveText('14:30');
      await expect(notice).toContainText('Kabuki en el Kabukiza');
      const times = await day.locator('.stop .time').allTextContents();
      expect(times.indexOf('14:30')).toBeGreaterThan(times.indexOf('13:00')); // after lunch and the walk to Ginza
      expect(times.indexOf('14:30')).toBeLessThan(times.length - 1); // the afternoon stops come after it
      await notice.scrollIntoViewIfNeeded();
      const box = await notice.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.locator('#dia9 .stop.is-booked .stop-booked-arrive')).toHaveText('Franja de 12:00 a 13:00');
    });

    test('Kioto 14 dic: the Nintendo Museum stop says when to be at the door', async ({ page }) => {
      await page.goto('/?city=kyoto#dia14');
      const notice = page.locator('#dia14 .stop.is-booked');
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText('Museo Nintendo');
      await expect(notice.locator('.stop-booked-arrive')).toHaveText('En la puerta a las 15:50');
    });
  });
}
