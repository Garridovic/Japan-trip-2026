import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS } from './helpers.js';

const DIM = '#city-map .is-search-dim';
const input = (page) => page.locator('#map-search-input');
const rows = (page) => page.locator('#map-search-drop .map-search-row-item');
const openMap = async (page) => {
  await page.goto('/?view=mapa');
  await expect(page.locator('#view-mapa')).toBeVisible();
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
};
const total = () => kyoto.places.length + kyoto.restaurants.length; // every point of the map without filters
const pill = (page) => page.locator('#map-search-count');
const restaurantsOnly = async (page) => {
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  await page.locator('#map-sheet [data-map-kind="restaurantes"]').click();
  await page.locator('#map-sheet-close').click();
};

test.describe('map search', () => {
  test('typing a category lists the best matches, highlights them on the map and fades the rest', async ({ page }) => {
    await openMap(page);
    await input(page).fill('templo');
    await expect(page.locator('#map-search-drop')).toBeVisible();
    expect(await rows(page).count()).toBeLessThanOrEqual(4);
    await expect(page.locator('#map-search-drop .map-search-foot')).toContainText('en el mapa');
    await expect(pill(page)).toHaveText(/^\d+ resultados · Ver lista$/);
    await expect(page.locator(DIM).first()).toBeAttached();
    const hits = Number((await pill(page).innerText()).match(/\d+/)[0]);
    await expect(page.locator(DIM)).toHaveCount(total() - hits); // every shown point that does not match is faded, none is removed
    await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length);
  });

  test('a misspelled Japanese name still finds the place and Enter opens its card', async ({ page }) => {
    await openMap(page);
    await input(page).fill('ryouanji');
    await expect(rows(page).first()).toContainText('Ryoan-ji');
    await input(page).press('Enter');
    await expect(page.locator('#map-card')).toBeVisible();
    await expect(page.locator('#map-card-body')).toContainText('Ryoan-ji');
    await expect(page.locator('#map-search-drop')).toBeHidden();
    await expect(pill(page)).toHaveText('1 resultado · Ver lista');
  });

  test('a row opens its place, the pill reopens the list and only the ✕ (or Escape twice) clears', async ({ page }) => {
    await openMap(page);
    await input(page).fill('kinkakugi');
    await rows(page).first().click();
    await expect(page.locator('#map-card-body')).toContainText('Kinkaku-ji');
    await pill(page).click();
    await expect(rows(page).first()).toContainText('Kinkaku-ji');
    await expect(input(page)).toHaveValue('kinkakugi');
    await page.locator('#map-search-clear').click();
    await expect(pill(page)).toBeHidden();
    await expect(input(page)).toHaveValue('');
    await expect(input(page)).toBeFocused();
    await expect(page.locator(DIM)).toHaveCount(0);
    await input(page).fill('templo');
    await input(page).press('Escape'); // first closes the list…
    await expect(page.locator('#map-search-drop')).toBeHidden();
    await expect(input(page)).toHaveValue('templo');
    await input(page).press('Escape'); // …then clears
    await expect(input(page)).toHaveValue('');
    await expect(page.locator(DIM)).toHaveCount(0);
  });

  test('no results anywhere: says so, offers searches that work and never a button to undo the search', async ({ page }) => {
    await openMap(page);
    await input(page).fill('xqzjkwv');
    const drop = page.locator('#map-search-drop');
    await expect(drop).toContainText('Sin resultados para «xqzjkwv» en Kioto');
    await expect(drop.getByRole('button', { name: /Quitar|Incluir/ })).toHaveCount(0);
    await expect(page.locator(DIM)).toHaveCount(0);
    await input(page).press('Enter'); // «Buscar» on the phone keyboard: the state stays visible
    await expect(drop).toBeHidden();
    await expect(pill(page)).toHaveText('Sin resultados');
    await pill(page).click();
    await drop.getByRole('button', { name: 'templo', exact: true }).click();
    await expect(input(page)).toHaveValue('templo');
    await expect(rows(page).first()).toBeVisible();
  });

  test('matches the filters hide are listed with the reason and shown without touching the filters', async ({ page }) => {
    await openMap(page);
    await restaurantsOnly(page);
    const count = await page.locator('#map-shown-pill').innerText();
    await input(page).fill('kinkakuji');
    const drop = page.locator('#map-search-drop');
    await expect(drop).toContainText('Nada para «kinkakuji» con tus filtros.');
    await expect(drop).toContainText('Fuera de tus filtros');
    await expect(rows(page).first()).toContainText('Kinkaku-ji');
    await expect(rows(page).first()).toContainText('No es comida');
    await input(page).press('Enter');
    await expect(pill(page)).toHaveText('1 fuera de tus filtros');
    await pill(page).click();
    await rows(page).first().click();
    await expect(page.locator('#map-card-body .map-card-outside')).toContainText('Fuera de tus filtros (No es comida)');
    await expect(page.locator('#city-map .is-search-hit')).toHaveCount(1);
    await expect(page.locator('#map-shown-pill')).toHaveText(count); // filters and their counter stay as they were
    await expect(pill(page)).toHaveText('1 resultado · Ver lista');
    await page.locator('#map-search-clear').click();
    await expect(page.locator('#city-map .is-search-hit')).toHaveCount(0);
    await expect(page.locator(SVG_MARKERS)).toHaveCount(0); // the exception leaves with the search
    await expect(page.locator('.map-card-outside')).toHaveCount(0);
  });

  test('at 320×640 a place brought back by the search is not left under the pills or the card', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openMap(page);
    await restaurantsOnly(page);
    await input(page).fill('kinkakuji');
    await rows(page).first().click();
    await expect(page.locator('.map-card-outside')).toBeVisible();
    const hit = page.locator('#city-map .is-search-hit');
    await expect.poll(async () => {
      const [pin, card] = await Promise.all([hit.boundingBox(), page.locator('#map-card').boundingBox()]);
      const pills = await Promise.all(['#map-search-count', '#map-shown-pill'].map((id) => page.locator(id).boundingBox()));
      const centre = pin.y + pin.height / 2;
      return centre > Math.max(...pills.map((box) => box.y + box.height)) && centre < card.y;
    }).toBe(true);
  });

  test('with results inside the filters, the hidden ones stay folded until asked', async ({ page }) => {
    await openMap(page);
    await page.getByRole('button', { name: 'Filtros', exact: true }).click();
    await page.locator('#map-day-filters [data-map-filter="12"]').click();
    await page.locator('#map-sheet-close').click();
    await input(page).fill('templo');
    const outside = page.locator('#map-search-drop .map-search-row-item.is-outside');
    await expect(outside).toHaveCount(0);
    await page.getByRole('button', { name: /más fuera de tus filtros/ }).click();
    await expect(outside.first()).toContainText('No es del 12 dic');
    await page.getByRole('button', { name: /^Ver también/ }).click();
    await expect(page.locator('#map-search-drop')).toBeHidden();
    const hits = Number((await pill(page).innerText()).match(/\d+/)[0]);
    await expect(page.locator('#city-map .is-search-hit')).toHaveCount(hits);
  });

  test('changing the filters works the search out again', async ({ page }) => {
    await openMap(page);
    await restaurantsOnly(page);
    await input(page).fill('kinkakuji');
    await expect(pill(page)).toHaveText('1 fuera de tus filtros');
    await page.getByRole('button', { name: /^Filtros/ }).click();
    await page.locator('#map-sheet [data-map-kind="todos"]').click();
    await page.locator('#map-sheet-close').click();
    await expect(pill(page)).toHaveText('1 resultado · Ver lista');
    await expect(page.locator('#city-map .is-search-hit')).toHaveCount(1);
    await expect(page.locator(DIM).first()).toBeAttached();
  });

  test('leaving the map clears the search so the guide map is never left faded', async ({ page }) => {
    await openMap(page);
    await input(page).fill('templo');
    await expect(page.locator(DIM).first()).toBeAttached();
    await page.locator('[data-view-target="frases"]').click();
    await page.locator('[data-view-target="mapa"]').click();
    await expect(input(page)).toHaveValue('');
    await expect(page.locator(DIM)).toHaveCount(0);
  });

  test('touch targets and margins hold at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openMap(page);
    await input(page).fill('templo');
    await expect(pill(page)).toBeVisible();
    for (const selector of ['#map-search-field', '#map-filters-button', '#map-search-clear', '#map-search-drop .map-search-row-item', '#map-search-drop .map-search-foot']) {
      const box = await page.locator(selector).first().boundingBox();
      expect(box.height, selector).toBeGreaterThanOrEqual(43.5);
    }
    await input(page).press('Enter');
    expect((await pill(page).boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    const field = await page.locator('#map-search-field').boundingBox();
    expect(field.x).toBeGreaterThanOrEqual(9.5);
    expect(field.width).toBeGreaterThan(180);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await input(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  });
});

test.describe('map search with a notice banner', () => {
  const withNotice = async (page, width) => {
    await page.setViewportSize({ width, height: 700 });
    await page.addInitScript(() => { localStorage.setItem('notices-enabled', '1'); localStorage.setItem('notices-cache', JSON.stringify([{ id: 'n1', tipo: 'aviso', titulo: 'Aviso de prueba', texto: 'Texto del aviso para comprobar que no tapa el buscador.', caduca: 0 }])); });
    await page.route('https://japon-avisos.garridovic.workers.dev/avisos', (route) => route.abort());
    await openMap(page);
    await expect(page.locator('#app-notice')).toBeVisible();
  };
  for (const width of [390, 320]) {
    test(`the banner and the search field never overlap at ${width} px, and the map moves back when the notice is closed`, async ({ page }) => {
      await withNotice(page, width);
      const notice = await page.locator('#app-notice').boundingBox();
      await expect.poll(async () => (await page.locator('#view-mapa').boundingBox()).y).toBeGreaterThanOrEqual(notice.y + notice.height - 1);
      const field = await page.locator('#map-search-field').boundingBox();
      expect(field.y).toBeGreaterThanOrEqual(notice.y + notice.height);
      // Nothing of the banner is under the field at the field's centre.
      const onTop = await page.locator('#map-search-input').evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
      expect(onTop).toBe(true);
      await input(page).fill('kinkakuji');
      await expect(page.locator('#map-search-drop .map-search-foot')).toHaveText('Ver en el mapa'); // singular
      await page.locator('#app-notice').getByRole('button', { name: 'Entendido' }).click();
      await expect(page.locator('#app-notice')).toBeHidden();
      await expect.poll(async () => (await page.locator('#view-mapa').boundingBox()).y).toBeLessThan(notice.y + 2);
    });
  }
});
