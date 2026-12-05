import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS } from './helpers.js';

const day12 = kyoto.itinerary.days.find((day) => day.key === '12').mapOrder;
const stopsOfTrip = kyoto.itinerary.days.flatMap((day) => (day.mapOrder ?? []).flat());

const open = async (page) => {
  await page.goto('/?view=mapa');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
};
const filterDay = async (page, day) => {
  await page.locator('#map-filters-button').click();
  await page.locator(`.map-filter[data-map-filter="${day}"]`).click();
  await page.locator('#map-sheet-apply').click();
};

for (const width of [390, 320]) {
  test.describe(`visit order at ${width} px`, () => {
    test.use({ viewport: { width, height: width === 320 ? 640 : 844 } });

    test('without a day filter every fixed stop has its number and day, and there is no line', async ({ page }) => {
      await open(page);
      await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(stopsOfTrip.length);
      await expect(page.locator('.poi-marker.is-numbered .poi-day-tag')).toHaveCount(stopsOfTrip.length);
      await expect(page.locator('path.route-line')).toHaveCount(0);
    });

    test('one day: numbers in order, a line per run, options without number', async ({ page }) => {
      await open(page);
      await filterDay(page, '12');
      await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(day12.flat().length);
      await expect(page.getByTitle('Fushimi Inari Taisha, día 12, parada 1')).toHaveCount(1);
      await expect(page.getByTitle('Kōdai-ji, día 12, parada 4')).toHaveCount(1);
      await expect(page.getByTitle('Tōfuku-ji', { exact: true })).not.toHaveClass(/is-numbered|is-off-plan/);
      await expect(page.locator('path.route-line')).toHaveCount(day12.filter((run) => run.length > 1).length);
      await expect(page.locator('.poi-day-tag')).toHaveCount(0);
    });
  });
}

test('the switch hides numbers and line, and the choice is remembered', async ({ page }) => {
  await open(page);
  await filterDay(page, '12');
  await page.locator('#map-filters-button').click();
  const toggle = page.getByRole('switch', { name: /Orden de visita/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(0);
  await expect(page.locator('path.route-line')).toHaveCount(0);
  await open(page);
  await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(0);
});

test('numbers that would cover each other join in one marker that splits on tap', async ({ page }) => {
  await open(page);
  await filterDay(page, '13');
  const group = page.locator('.order-group').first();
  await expect(group).toBeVisible();
  await expect(group).toHaveAttribute('title', /del día 13\. Toca para acercar/);
  const hidden = await page.locator('.poi-marker.is-merged').count();
  expect(hidden).toBeGreaterThan(1);
  await group.click();
  await expect.poll(() => page.locator('.poi-marker.is-merged').count()).toBeLessThan(hidden);
});

test('with groups on, numbered stops stay out of them and no two numbers cover each other', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('map-cluster-enabled', '1'));
  await page.goto('/?view=mapa');
  await expect(page.locator('#city-map .poi-cluster').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.poi-marker.is-numbered')).toHaveCount(stopsOfTrip.length);
  const boxes = await page.locator('.poi-marker.is-numbered:not(.is-merged), .order-group').evaluateAll((elements) => elements
    .filter((element) => !element.classList.contains('is-booked'))
    .map((element) => element.getBoundingClientRect()).map((box) => ({ x: box.x, y: box.y })));
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
    expect(Math.hypot(boxes[i].x - boxes[j].x, boxes[i].y - boxes[j].y)).toBeGreaterThanOrEqual(29);
  }
});

test('a highlighted stop keeps its number and gets the star', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('highlights-v1', JSON.stringify({ kyoto: ['fushimi'] })));
  await open(page);
  await filterDay(page, '12');
  await expect(page.locator('.poi-marker.is-highlighted.is-numbered .poi-number')).toHaveText('1');
  await expect(page.locator('.poi-marker.is-highlighted.is-numbered .poi-star')).toBeVisible();
});
