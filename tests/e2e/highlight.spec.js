import { test, expect } from '@playwright/test';

// «Destacar»: a red pin with its name, never inside a group, kept after a reload, with its own filter.
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('highlights-v1') ?? '{}'));
const card = (page) => page.locator('#map-card-body');
const pins = (page) => page.locator('.poi-marker.is-highlighted');
const openPlace = async (page, query, name) => {
  await page.locator('#map-search-input').fill(query);
  await page.locator('#map-search-input').press('Enter');
  await expect(card(page)).toContainText(name);
};
const openMap = async (page) => {
  await page.goto('/?view=mapa');
  await expect(page.locator('.poi-marker, .poi-cluster').first()).toBeVisible({ timeout: 20_000 });
};
const openFilters = (page) => page.getByRole('button', { name: /^Filtros/ }).click();

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`a place highlighted from its card gets a pin that survives a reload and zooming out, at ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => localStorage.setItem('map-cluster-enabled', '1'));
    await openMap(page);
    await openFilters(page);
    await expect(page.locator('#map-sheet [data-map-only="destacados"]')).toBeHidden(); // nothing highlighted yet
    await page.keyboard.press('Escape');
    await openPlace(page, 'ryouanji', 'Ryoan-ji');
    const toggle = card(page).locator('.highlight-toggle');
    await expect(toggle).toHaveAccessibleName('Destacar en el mapa');
    const box = await toggle.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    const close = await page.locator('#map-card-close').boundingBox();
    const apart = box.x + box.width <= close.x + 1 || box.y >= close.y + close.height; // beside the ✕, or below it on narrow phones
    expect(apart).toBe(true);
    for (const action of await card(page).locator('.map-card-action').all()) { // and never on top of an action
      const other = await action.boundingBox();
      expect(other.x + other.width <= box.x || box.x + box.width <= other.x || other.y + other.height <= box.y || box.y + box.height <= other.y).toBe(true);
      expect(await action.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(pins(page)).toHaveCount(1);
    await expect(pins(page)).toHaveAttribute('title', /Ryoan-ji.*, destacado/);
    await expect(pins(page).locator('.poi-pin-name')).toBeVisible(); // street zoom: the name shows
    expect((await stored(page)).kyoto).toHaveLength(1);

    await page.reload();
    await expect(pins(page)).toHaveCount(1, { timeout: 20_000 }); // city zoom: loose, not inside a group
    await openFilters(page);
    await page.locator('#map-sheet [data-map-only="destacados"]').click();
    await page.locator('#map-sheet-apply').click();
    await expect(page.locator('.poi-marker')).toHaveCount(1);
    await expect(page.locator('.poi-cluster')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test('names are hidden at city zoom, and removing the highlight removes the pin and the filter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  await openPlace(page, 'ryouanji', 'Ryoan-ji');
  await card(page).locator('.highlight-toggle').click();
  await page.locator('#map-card-close').click();
  await expect(async () => { // each click zooms one step, once the previous animation ends
    await page.locator('.map-view .leaflet-control-zoom-out').click();
    await expect(pins(page).locator('.poi-pin-name')).toBeHidden({ timeout: 500 });
  }).toPass({ timeout: 20_000 });
  await openPlace(page, 'ryouanji', 'Ryoan-ji');
  await card(page).locator('.highlight-toggle').click();
  await expect(pins(page)).toHaveCount(0);
  await openFilters(page);
  await expect(page.locator('#map-sheet [data-map-only="destacados"]')).toBeHidden();
});

test('the place sheet has the same pin button and both stay in step', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  await openPlace(page, 'ryouanji', 'Ryoan-ji');
  await card(page).locator('.popup-detail-button').click();
  const button = page.locator('#poi-highlight');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(pins(page)).toHaveCount(1);
  await page.locator('.poi-back').click();
  await expect(card(page).locator('.highlight-toggle')).toHaveAttribute('aria-pressed', 'true');
});

for (const width of [390, 320]) {
  test(`a hotel can be highlighted too and keeps its taxi action, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
    await page.addInitScript(() => localStorage.setItem('map-cluster-enabled', '1'));
    await openMap(page);
    await openPlace(page, 'agora kyoto', 'Agora Kyoto');
    await expect(card(page).locator('.taxi-button')).toBeVisible();
    await card(page).locator('.highlight-toggle').click();
    await expect(pins(page)).toHaveCount(1);
    await expect(pins(page)).toHaveClass(/is-hotel/);
    await page.reload();
    await expect(pins(page)).toHaveCount(1, { timeout: 20_000 }); // loose at city zoom
  });
}
