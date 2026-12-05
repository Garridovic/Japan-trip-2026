import { test, expect } from '@playwright/test';
import { SVG_MARKERS } from './helpers.js';

test('Tokio, 8 dic (arrival only): the map filter leaves just the hotel; the Asakusa visits belong to the 18th', async ({ page }) => {
  await page.goto('/?city=tokyo&view=mapa&analitica=no');
  await expect(page.locator(SVG_MARKERS).first()).toBeVisible({ timeout: 20_000 });
  const filterBy = async (day) => {
    await page.locator('#map-filters-button').click();
    await page.locator(`#map-sheet [data-map-filter="${day}"]`).click();
    await page.locator('#map-sheet-apply').click();
    await expect(page.locator('#map-sheet')).toBeHidden();
  };
  await filterBy('8');
  await expect(page.locator('#map-filter-status')).toContainText('Mostrando 1 de');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(1);
  await expect(page.locator('.poi-marker.is-hotel')).toHaveCount(1);
  await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(0);
  await filterBy('8'); // off again
  await filterBy('18');
  await expect(page.locator('#map-filter-status')).toContainText('18 dic');
  await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(3);
});
