import { test, expect } from '@playwright/test';

// The «+» of the full-screen map: a Google Maps share link becomes a place of the user's own.
const SHORT = 'https://maps.app.goo.gl/ohmM1sY272qXbuhj7';
const long = (name, lat, lng) => `https://www.google.com/maps/place/${name}/@${lat},${lng},17z/data=!3m1!4b1!8m2!3d${lat}!4d${lng}!16s`;
const MIZUNO = long('Cafe+Matcha+Prueba', 34.6601, 135.4903);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('own-places-v1') ?? '{"entries":[]}').entries);
const card = (page) => page.locator('#map-card-body');
const sheet = (page) => page.locator('#own-sheet');
const marker = (page) => page.locator('.poi-marker.own-marker');
const mockLink = (page, url = MIZUNO) => page.route('https://japon-mapa.garridovic.workers.dev/**', (route) => route.fulfill({ json: { url }, headers: { 'access-control-allow-origin': '*' } }));
const openMap = async (page, city = 'osaka') => {
  await page.goto(`/?view=mapa&city=${city}`);
  await expect(page.locator('.poi-marker, .poi-cluster').first()).toBeVisible({ timeout: 20_000 });
};
const add = async (page, text = SHORT) => {
  await page.locator('#map-add-button').click();
  await sheet(page).getByRole('button', { name: 'Pegarlo a mano' }).click();
  await sheet(page).locator('#own-link').fill(text);
  await sheet(page).locator('#own-link').press('Enter');
};

for (const size of [{ width: 440, height: 956 }, { width: 320, height: 640 }]) {
  test(`add from a link, find it by name, rename, delete and undo (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize(size);
    await mockLink(page);
    await openMap(page);
    await add(page, `Mira\n${SHORT}`);
    await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
    expect(await sheet(page).locator('#own-name').evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
    await sheet(page).getByRole('button', { name: 'Guardar' }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(card(page)).toContainText('Cafe Matcha Prueba');
    await expect(marker(page)).toHaveCount(1);
    await expect(card(page).getByRole('link', { name: 'Ver en Google Maps' })).toHaveAttribute('href', SHORT);
    await expect(card(page).getByRole('link', { name: 'Cómo llegar con Google Maps' })).toHaveAttribute('href', /destination=34\.6601,135\.4903/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await page.locator('#map-card-close').click();

    await page.reload();
    await expect(page.locator('.poi-marker, .poi-cluster').first()).toBeVisible({ timeout: 20_000 });
    await page.locator('#map-search-input').fill('matcha prueba');
    await page.locator('#map-search-input').press('Enter');
    await expect(card(page)).toContainText('Cafe Matcha Prueba');

    await card(page).getByRole('button', { name: 'Cambiar nombre' }).click();
    await sheet(page).locator('#own-name').fill('Cena del grupo');
    await sheet(page).getByRole('button', { name: 'Guardar' }).click();
    await expect(card(page)).toContainText('Cena del grupo');

    await card(page).getByRole('button', { name: 'Borrar punto' }).click();
    await expect(page.locator('#map-card')).toBeHidden();
    expect(await stored(page)).toHaveLength(0);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    expect((await stored(page)).map((entry) => entry.name)).toEqual(['Cena del grupo']);
  });
}

test('a place of another city opens that city; the same link again is not repeated; «Solo mis puntos»', async ({ page }) => {
  await mockLink(page);
  await openMap(page, 'kyoto');
  await page.locator('#map-filters-button').click();
  await expect(page.locator('[data-map-only="mios"]')).toBeHidden();
  await page.locator('#map-sheet-close').click();
  await add(page);
  await expect(sheet(page).locator('h2')).toHaveText('Añadir a Osaka');
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('#map-city-name')).toHaveText('Osaka');
  await expect(card(page)).toContainText('Cafe Matcha Prueba');
  await page.locator('#map-card-close').click();
  await add(page);
  await expect(sheet(page)).toContainText('Ya lo tienes');
  await sheet(page).getByRole('button', { name: 'Cerrar' }).click();
  await expect(sheet(page)).toBeHidden();
  await page.locator('#map-filters-button').click();
  await page.locator('[data-map-only="mios"]').click();
  await expect(page.locator('#map-shown-pill')).toContainText(/^1 de /);
});

test('says why when the text has no link or there is no connection', async ({ page }) => {
  await page.route('https://japon-mapa.garridovic.workers.dev/**', (route) => route.abort());
  await openMap(page);
  await add(page, 'hola');
  await expect(sheet(page).getByRole('status')).toContainText('no hay un enlace de Google Maps');
  await sheet(page).locator('#own-link').fill(SHORT);
  await sheet(page).locator('#own-link').press('Enter');
  await expect(sheet(page).getByRole('status')).toContainText('No se ha podido leer');
  expect(await stored(page)).toHaveLength(0);
});

test('one sheet, one button: «Pegar y añadir» reads the clipboard in one tap', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockLink(page);
  await openMap(page);
  await page.evaluate((text) => navigator.clipboard.writeText(text), SHORT);
  await page.locator('#map-add-button').click();
  await expect(sheet(page).getByRole('button')).toHaveText(['Cerrar', 'Pegar y añadir', 'Pegarlo a mano'].map((t) => t === 'Cerrar' ? '' : t));
  await expect(sheet(page).locator('#own-link')).toBeHidden();
  await expect(sheet(page).getByRole('link', { name: 'Abrir Google Maps ↗' })).toHaveAttribute('href', 'https://maps.google.com/');
  await sheet(page).getByRole('button', { name: 'Pegar y añadir' }).click();
  await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
  await expect(sheet(page).getByRole('button', { name: /Cancelar|Leer enlace/ })).toHaveCount(0);
});

test('when the clipboard cannot be read, the text field opens with a hint', async ({ page }) => {
  await mockLink(page);
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { read: () => Promise.reject(new Error('denied')), readText: () => Promise.reject(new Error('denied')) } }); });
  await openMap(page);
  await page.locator('#map-add-button').click();
  await sheet(page).getByRole('button', { name: 'Pegar y añadir' }).click();
  await expect(sheet(page).getByRole('status')).toContainText('No se ha podido leer lo copiado');
  await expect(sheet(page).locator('#own-link')).toBeFocused();
  await sheet(page).locator('#own-link').fill(SHORT);
  await sheet(page).locator('#own-link').press('Enter');
  await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
});

test('without an exact position the pin is approximate, says so and gives directions by address', async ({ page }) => {
  const iphone = 'https://maps.google.com?q=Cafe+Matcha+Prueba,+1-2-3+Namba,+Osaka+542-0076,+Japan&ftid=0x1:0x2';
  await mockLink(page, iphone);
  await page.route('https://nominatim.openstreetmap.org/**', (route) => route.fulfill({ json: [{ lat: '34.6601', lon: '135.4903' }], headers: { 'access-control-allow-origin': '*' } }));
  await openMap(page);
  await add(page);
  await expect(sheet(page)).toContainText('El pin será aproximado');
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(card(page)).toContainText('posición aproximada');
  await expect(card(page).getByRole('link', { name: 'Cómo llegar con Google Maps' })).toHaveAttribute('href', /destination=Cafe%20Matcha%20Prueba%2C%201-2-3%20Namba/);
  await expect(card(page).getByRole('link', { name: 'Ver en Google Maps' })).toHaveAttribute('href', SHORT);
});

test('an iPhone link without coordinates lands on its building from the address, with no warning', async ({ page }) => {
  await mockLink(page, 'https://maps.google.com?q=Cafe+Matcha+Prueba,+1+Chome-4-15+Dotonbori,+Chuo+Ward,+Osaka,+542-0071,+Japan&ftid=0x1:0x2&g_st=ic');
  const cors = { 'access-control-allow-origin': '*' };
  await page.route('https://zipcloud.ibsnet.co.jp/**', (route) => route.fulfill({ json: { results: [{ address1: '大阪府', address2: '大阪市中央区', address3: '道頓堀' }] }, headers: cors }));
  await page.route('https://msearch.gsi.go.jp/**', (route) => route.fulfill({ json: [{ geometry: { coordinates: [135.50307, 34.66845] }, properties: { title: '大阪府大阪市中央区道頓堀一丁目４番１５号' } }], headers: cors }));
  await page.route('https://nominatim.openstreetmap.org/**', (route) => route.abort());
  await openMap(page);
  await add(page);
  await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
  await expect(sheet(page)).not.toContainText('aproximado');
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(card(page)).not.toContainText('aproximada');
  await expect(card(page).getByRole('link', { name: 'Cómo llegar con Google Maps' })).toHaveAttribute('href', /destination=34\.66845,135\.50307/);
});

for (const [label, pick] of [['a day', '.map-filter[data-map-filter="16"]'], ['food only', '.map-kind-filter[data-map-kind="restaurantes"]'], ['only pending', '.map-only-filter[data-map-only="pendientes"]']]) test(`a new place shows up even when the map is filtered (${label})`, async ({ page }) => {
  await mockLink(page);
  await openMap(page);
  await page.locator('#map-filters-button').click();
  await page.locator(pick).click();
  await page.locator('#map-sheet-close').click();
  await add(page);
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(card(page)).toContainText('Cafe Matcha Prueba');
  await expect(marker(page)).toBeVisible();
});

test('a link pasted into the field without a text clipboard event (iOS URL paste) is read by itself', async ({ page }) => {
  await mockLink(page);
  await openMap(page);
  await page.locator('#map-add-button').click();
  await sheet(page).getByRole('button', { name: 'Pegarlo a mano' }).click();
  await sheet(page).locator('#own-link').evaluate((field, url) => { field.value = url; field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })); }, SHORT);
  await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
});

test('«Pegar y añadir» reads a place Google Maps copied as a URL only (no plain text)', async ({ page }) => {
  await mockLink(page);
  await page.addInitScript((url) => {
    const item = { types: ['text/uri-list'], getType: async () => new Blob([url], { type: 'text/uri-list' }) };
    Object.defineProperty(navigator, 'clipboard', { value: { read: async () => [item], readText: () => Promise.reject(new Error('no text')) } });
  }, SHORT);
  await openMap(page);
  await page.locator('#map-add-button').click();
  await sheet(page).getByRole('button', { name: 'Pegar y añadir' }).click();
  await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
});
