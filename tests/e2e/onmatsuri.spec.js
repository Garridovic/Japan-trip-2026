import { test, expect } from '@playwright/test';
import { mockWeather } from './helpers.js';

// Nara 17 dic (Kasuga Wakamiya On-matsuri): the day card on a small phone and the sheet of a festival point.
test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

test('at 320×640 the 17 dic card fits above the bottom bar, marking the festival visits', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-27T10:00:00+09:00'));
  await mockWeather(page);
  await page.goto('/?city=nara');
  await expect(page.locator('.progress-card .progress-sub')).toContainText('Faltan'); // header and diary are in place
  await page.waitForLoadState('networkidle');
  const card = page.locator('#quick-grid .quick-card').first();
  await expect(card).toContainText('Festival: desfile');
  await expect(card).toContainText('Festival: hogueras');
  await expect.poll(async () => {
    const box = await card.boundingBox();
    return box.y + box.height + 8 - (await page.locator('.app-bar').boundingBox()).y; // 8 px of room: fonts differ between systems
  }).toBeLessThanOrEqual(0);
});

test('a festival point links the official programme once, with 48 px targets', async ({ page }) => {
  await page.goto('/?city=nara&view=mapa');
  await page.locator('#map-search-input').fill('salida del desfile');
  await page.locator('#map-search-drop .map-search-row-item').first().click({ timeout: 20_000 });
  await page.locator('#map-card-body').getByRole('button', { name: /ficha|detalle|más/i }).first().click();
  const sheet = page.locator('#poi-title').locator('xpath=ancestor::*[contains(@class,"poi-detail")][1]');
  await expect(sheet.getByRole('link', { name: /Programa oficial/ })).toHaveCount(1);
  for (const name of [/Programa oficial/, /Ver recorrido/]) {
    expect((await sheet.getByRole('link', { name }).boundingBox()).height).toBeGreaterThanOrEqual(48);
  }
});
