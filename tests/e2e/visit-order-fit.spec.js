import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// QA of V14.42.0: filtering one day must leave every numbered stop clear of the buttons that float over the map.
const read = (city, file) => JSON.parse(readFileSync(new URL(`../../data/cities/${city}/${file}.json`, import.meta.url), 'utf8'));
const DAYS = ['tokyo', 'hakone', 'kyoto', 'osaka', 'nara'].flatMap((city) => read(city, 'itinerary').days.filter((day) => day.mapOrder).map((day) => ({ city, day: day.key })));

/** Numbers whose centre is under something that is not a map marker. */
const covered = (page) => page.evaluate(() => [...document.querySelectorAll('#city-map .poi-marker.is-numbered:not(.is-merged), #city-map .order-group')]
  .map((element) => {
    const box = (element.querySelector('.poi-number, .poi-pin-number, b') ?? element).getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return top?.closest('.leaflet-marker-icon') ? null : `${element.title} bajo ${top?.closest('button, [id]')?.id || top?.tagName}`;
  })
  .filter(Boolean));

for (const width of [390, 320]) {
  test.describe(`visit order framing at ${width} px`, () => {
    test.use({ viewport: { width, height: width === 320 ? 640 : 844 }, reducedMotion: 'reduce' });
    for (const { city, day } of DAYS) {
      test(`${city} ${day}: no stop under a button`, async ({ page }) => {
        await page.goto(`/?city=${city}&view=mapa`);
        await expect(page.locator('#city-map .poi-marker.is-numbered').first()).toBeAttached({ timeout: 20_000 });
        await page.locator('#map-filters-button').click();
        await page.locator(`.map-filter[data-map-filter="${day}"]`).click();
        await page.locator('#map-sheet-apply').click();
        await expect.poll(() => covered(page)).toEqual([]);
      });
    }
  });
}

// Without a day filter every «día N» label must be readable (QA of V14.42.0: groups covered some in Tokio).
const hiddenTags = (page) => page.evaluate(() => [...document.querySelectorAll('#city-map .poi-marker.is-numbered:not(.is-merged) .poi-day-tag, #city-map .order-group em')]
  .filter((tag) => {
    const own = tag.closest('.leaflet-marker-icon');
    const box = tag.getBoundingClientRect();
    tag.style.pointerEvents = 'auto'; // labels ignore the pointer, so hit testing needs it for a moment
    // The middle and both ends of the label.
    const covered = [0.15, 0.5, 0.85].some((at) => {
      const top = document.elementFromPoint(box.x + box.width * at, box.y + box.height / 2);
      return top?.closest('.leaflet-marker-icon') && top.closest('.leaflet-marker-icon') !== own;
    });
    tag.style.pointerEvents = '';
    return covered;
  })
  .map((tag) => `${tag.textContent} de ${tag.closest('.leaflet-marker-icon').title}`));

for (const width of [390, 320]) {
  test.describe(`visit order labels at ${width} px`, () => {
    test.use({ viewport: { width, height: width === 320 ? 640 : 844 }, reducedMotion: 'reduce' });
    for (const city of ['tokyo', 'hakone', 'kyoto', 'osaka', 'nara']) {
      test(`${city}: no «día» label is covered`, async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('map-cluster-enabled', '1')); // as people see it, with place groups
        await page.goto(`/?city=${city}&view=mapa`);
        await expect(page.locator('#city-map .poi-marker.is-numbered').first()).toBeAttached({ timeout: 20_000 });
        await expect.poll(() => hiddenTags(page)).toEqual([]);
      });
    }
  });
}
