import { test, expect } from '@playwright/test';

// Entrance fees (places.json `admission`): the map card shows the price in one line and the place sheet adds the note and the check date.
const phone = (width) => ({ viewport: { width, height: width === 320 ? 640 : 844 }, isMobile: true, hasTouch: true });

for (const width of [390, 320]) {
  test.describe(`entrance fees at ${width} px`, () => {
    test.use(phone(width));

    test('the map card says the price and the sheet says when it was checked', async ({ page }) => {
      await page.goto('/?view=mapa');
      await page.locator('#map-search-input').fill('Kinkaku');
      await page.locator('#map-search-drop .map-search-row-item').first().click({ timeout: 20_000 });
      const line = page.locator('#map-card-body .popup-admission');
      await expect(line).toHaveText('Entrada: 500 ¥');
      expect(await line.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
      await page.locator('#map-card-body button.popup-title').click();
      const box = page.locator('#poi-admission');
      await expect(box).toContainText('Entrada: 500 ¥');
      await expect(box).toContainText('Comprobado el 3 dic 2026 en guías, no en la web oficial');
      expect(await box.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    });

    test('with the price line, the nearby places still fit whole inside the map card', async ({ page }) => {
      for (const [city, query] of [['kyoto', 'Kinkaku'], ['osaka', 'Kaiyukan'], ['osaka', 'Sumiyoshi']]) {
        await page.goto(`/?city=${city}&view=mapa`);
        await page.locator('#map-search-input').fill(query);
        await page.locator('#map-search-drop .map-search-row-item').first().click({ timeout: 20_000 });
        await expect(page.locator('#map-card-nearby > *').first()).toBeVisible();
        await expect.poll(() => page.evaluate(() => {
          const card = document.getElementById('map-card').getBoundingClientRect();
          return [...document.querySelectorAll('#map-card-nearby > *')].every((chip) => chip.getBoundingClientRect().bottom <= card.bottom);
        }), { message: `${query}: nearby places cut` }).toBe(true);
      }
    });

    test('long titles never run under the close button of the map card', async ({ page }) => {
      for (const [city, query] of [['osaka', 'Kaiyukan'], ['nara', 'salida del desfile'], ['kyoto', 'Kinkaku']]) {
        await page.goto(`/?city=${city}&view=mapa`);
        await page.locator('#map-search-input').fill(query);
        await page.locator('#map-search-drop .map-search-row-item').first().click({ timeout: 20_000 });
        const title = await page.locator('#map-card-body .popup-title').boundingBox();
        const close = await page.locator('#map-card-close').boundingBox();
        expect(close.width, `${query}: close target`).toBeGreaterThanOrEqual(48);
        expect(close.height, `${query}: close target`).toBeGreaterThanOrEqual(48);
        expect(title.x + title.width, `${query}: title under the close button`).toBeLessThanOrEqual(close.x);
      }
    });

    test('a booked place keeps its reservation line without a second price line', async ({ page }) => {
      await page.goto('/?view=mapa');
      await page.locator('#map-search-input').fill('nintendo');
      await page.locator('#map-search-drop .map-search-row-item').first().click({ timeout: 20_000 });
      await expect(page.locator('#map-card-body .popup-booked')).toHaveText('Reserva · 16:00 · Entradas compradas');
      await expect(page.locator('#map-card-body .popup-admission')).toHaveCount(0);
      await page.locator('#map-card-body button.popup-title').click();
      await expect(page.locator('#poi-admission')).toContainText('De pago: entradas compradas');
    });
  });
}
