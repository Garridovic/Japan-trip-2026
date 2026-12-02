import { test, expect } from '@playwright/test';

// Food recommended by friends (not in the plan) is told apart from the planned food, in the list and on the map.
for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`recommended food is marked in the Osaka list and filterable at ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/?city=osaka&tab=comer');
    const recommended = page.locator('.food-card[data-recommended="true"]');
    await expect(recommended).toHaveCount(4);
    await expect(recommended.first().locator('.food-recommended')).toContainText('Recomendado');
    await expect(page.locator('.food-card:not([data-recommended])')).toHaveCount(11);
    await page.locator('.food-day-filter[data-food-day="extra"]').click();
    await expect(page.locator('.food-card:visible')).toHaveCount(4);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('on the map, recommended food in Kyoto has its own marker and a «Solo recomendados» filter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?view=mapa');
  await expect(page.locator('.poi-marker.is-recommended')).toHaveCount(6, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  await page.locator('#map-sheet [data-map-only="recomendados"]').click();
  await page.locator('#map-sheet-apply').click();
  await expect(page.locator('.poi-marker.is-recommended')).toHaveCount(6);
  await expect(page.locator('.poi-marker:not(.is-recommended)')).toHaveCount(0);
});

test('the three maiko shows of Kyoto are starred points; the sheet of Gion Corner says what is not confirmed and links to its page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?view=mapa');
  await expect(page.locator('.poi-marker.is-recommended')).toHaveCount(6, { timeout: 20_000 });
  const search = page.locator('#map-search-input');
  await search.fill('gion corner');
  await search.press('Enter');
  await expect(page.locator('#map-card-body')).toContainText('Gion Corner');
  await expect(page.locator('#map-card-body')).toContainText('★');
  await page.locator('#map-card-body .popup-detail-button').click();
  await expect(page.locator('#poi-title')).toContainText('Gion Corner');
  await expect(page.locator('#poi-verification')).toContainText('Confirmar antes de ir');
  await expect(page.locator('#poi-info-links a')).toHaveCount(2);
  await expect(page.locator('#poi-info-links a').first()).toHaveAttribute('href', /^https:\/\//);
});
