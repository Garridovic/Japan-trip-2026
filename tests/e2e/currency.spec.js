import { test, expect } from '@playwright/test';
import { FALLBACK_RATE } from '../../js/modules/currency-fallback.js';
import { formatAmount, formatRate, fullDate } from '../../js/modules/currency.js';

// Yen <-> euro converter: header button, bottom sheet, saved rate offline, manual rate.
const RATE = '**/api.frankfurter.dev/**';
const mockRate = (page, rate = 175, date = '2026-12-02') => page.route(RATE, (route) => route.fulfill({ json: { date, base: 'EUR', quote: 'JPY', rate } }));
const noRate = (page) => page.route(RATE, (route) => route.abort('failed'));
const open = async (page) => {
  await page.goto('/');
  await expect(page.locator('#hero-title')).not.toHaveText('…');
  await page.locator('#currency-button').click();
  await expect(page.locator('#currency-sheet')).toBeVisible();
};
const result = (page) => page.locator('#currency-result');
const reserveLine = `1 € = ¥${formatRate(FALLBACK_RATE.rate)} · tasa aproximada de reserva (${fullDate(FALLBACK_RATE.date)}), sin actualizar`;

for (const [width, height] of [[390, 844], [320, 640]]) {
  for (const colorScheme of ['light', 'dark']) {
    test.describe(`converter at ${width}×${height}, ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test('converts both ways, fits the screen and has big targets and 16 px fields', async ({ page }) => {
        await mockRate(page);
        await open(page);
        await expect(page.locator('#currency-rate-line')).toHaveText('1 € = ¥175 · tasa de 02/12');
        await page.locator('#currency-input').fill('1750');
        await expect(result(page)).toHaveText('10,00 €');
        await page.locator('#currency-swap').click();
        await expect(page.locator('#currency-from')).toHaveText('Euros (€)');
        await expect(page.locator('#currency-input')).toHaveAttribute('inputmode', 'decimal');
        await page.locator('#currency-input').fill('12,5');
        await expect(result(page)).toHaveText('¥2.188');
        await page.locator('#currency-quick button[data-amount="20"]').click();
        await expect(result(page)).toHaveText('¥3.500');
        await expect(page.locator('#currency-quick button[data-amount="20"]')).toHaveAttribute('aria-pressed', 'true');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        const small = await page.locator('#currency-sheet').evaluate((sheet) => [...sheet.querySelectorAll('button, input')]
          .filter((el) => el.checkVisibility())
          .map((el) => ({ id: el.id || el.textContent, height: el.getBoundingClientRect().height, size: el.tagName === 'INPUT' ? parseFloat(getComputedStyle(el).fontSize) : 16 }))
          .filter((el) => el.height < 43.5 || el.size < 16));
        expect(small).toEqual([]);
        // the field, the swap button and the result are visible without scrolling the sheet
        const bottom = await result(page).evaluate((el) => el.getBoundingClientRect().bottom);
        expect(bottom).toBeLessThanOrEqual(height);
      });
    });
  }
}

test('the direction is remembered and Escape, Back and the scrim close the sheet', async ({ page }) => {
  await mockRate(page);
  await open(page);
  await page.locator('#currency-swap').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#currency-sheet')).toBeHidden();
  await expect(page.locator('#currency-button')).toBeFocused();
  await page.locator('#currency-button').click();
  await expect(page.locator('#currency-from')).toHaveText('Euros (€)');
  await page.goBack();
  await expect(page.locator('#currency-sheet')).toBeHidden();
  await page.locator('#currency-button').click();
  await page.locator('#currency-scrim').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#currency-sheet')).toBeHidden();
});

test('the saved rate keeps working without a connection', async ({ page, context }) => {
  await mockRate(page, 160, '2026-12-01');
  await open(page);
  await expect(page.locator('#currency-rate-line')).toContainText('tasa de 01/12');
  await page.locator('#currency-close').click();
  await context.setOffline(true);
  await page.locator('#currency-button').click();
  await expect(page.locator('#currency-rate-line')).toHaveText('1 € = ¥160 · tasa de 01/12');
  await page.locator('#currency-input').fill('1600');
  await expect(result(page)).toHaveText('10,00 €');
  await page.locator('#currency-refresh').click();
  await expect(page.locator('#currency-status')).toHaveText('Sin conexión: se usa la tasa guardada.');
});

test('a rate typed by hand wins over the reserve one, and it stays until the downloaded one is chosen', async ({ page }) => {
  await noRate(page);
  await open(page);
  await expect(page.locator('#currency-rate-line')).toHaveText(reserveLine);
  await expect(page.locator('#currency-manual')).toBeHidden();
  await page.locator('#currency-input').fill('2000');
  await page.locator('#currency-manual-toggle').click();
  await page.locator('#currency-manual-rate').fill('1,7');
  await page.locator('#currency-manual button').click();
  await expect(page.locator('#currency-status')).toContainText('cuántos yenes es 1 euro');
  await page.locator('#currency-manual-rate').fill('160');
  await page.locator('#currency-manual button').click();
  await expect(page.locator('#currency-rate-line')).toContainText('1 € = ¥160 · tasa a mano del');
  await expect(result(page)).toHaveText('12,50 €');

  await page.unroute(RATE);
  await mockRate(page, 175);
  await page.locator('#currency-refresh').click();
  await expect(page.locator('#currency-status')).toHaveText('Tasa descargada. Sigue en uso la tuya.');
  await expect(page.locator('#currency-rate-line')).toContainText('tasa a mano');
  await page.locator('#currency-use-auto').click();
  await expect(page.locator('#currency-rate-line')).toHaveText('1 € = ¥175 · tasa de 02/12');
  await expect(page.locator('#currency-use-auto')).toBeHidden();
});

for (const [width, height] of [[320, 640], [440, 956]]) {
  for (const colorScheme of ['light', 'dark']) {
    test.describe(`reserve rate at ${width}×${height}, ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test('a failed download with nothing saved converts with the labelled reserve rate and offers to retry', async ({ page }) => {
        await noRate(page);
        await open(page);
        const line = page.locator('#currency-rate-line');
        await expect(line).toHaveText(reserveLine);
        await expect(line).toHaveClass(/is-fallback/);
        await expect(page.locator('#currency-status')).toHaveText('No se ha podido descargar la tasa: se usa la tasa aproximada de reserva.');
        await expect(page.locator('#currency-refresh')).toHaveText('Reintentar');
        await page.locator('#currency-input').fill('10000');
        await expect(result(page)).toHaveText(formatAmount(10000 / FALLBACK_RATE.rate, 'EUR'));
        // nothing is saved: the reserve rate never passes for a downloaded one
        expect(await page.evaluate(() => localStorage.getItem('currency-rate-v1'))).toBeNull();
        // label and retry are on screen without scrolling the sheet
        for (const id of ['#currency-rate-line', '#currency-refresh']) {
          expect(await page.locator(id).evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(height);
        }
        await page.locator('#currency-manual-toggle').click();
        const small = await page.locator('#currency-sheet').evaluate((sheet) => [...sheet.querySelectorAll('button, input')]
          .filter((el) => el.checkVisibility())
          .map((el) => ({ id: el.id || el.textContent, height: el.getBoundingClientRect().height, size: el.tagName === 'INPUT' ? parseFloat(getComputedStyle(el).fontSize) : 16 }))
          .filter((el) => el.height < 47.5 || el.size < 16));
        expect(small).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

        await page.unroute(RATE);
        await mockRate(page, 175);
        await page.locator('#currency-refresh').click();
        await expect(line).toHaveText('1 € = ¥175 · tasa de 02/12');
        await expect(line).not.toHaveClass(/is-fallback/);
        await expect(page.locator('#currency-refresh')).toHaveText('Actualizar tasa');
      });
    });
  }
}

test('without a connection and nothing saved the reserve rate is used', async ({ page, context }) => {
  await noRate(page);
  await page.goto('/');
  await expect(page.locator('#hero-title')).not.toHaveText('…');
  await context.setOffline(true);
  await page.locator('#currency-button').click();
  await expect(page.locator('#currency-rate-line')).toHaveText(reserveLine);
  await expect(page.locator('#currency-status')).toHaveText('Sin conexión: se usa la tasa aproximada de reserva. Reintenta con internet.');
  await expect(page.locator('#currency-refresh')).toHaveText('Reintentar');
});
