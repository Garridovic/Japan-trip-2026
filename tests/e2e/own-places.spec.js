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
  await sheet(page).locator('#own-link').fill(text);
  await sheet(page).getByRole('button', { name: 'Añadir', exact: true }).click();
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

test('a place of another city opens that city; the same link again is not repeated; own points ignore every filter', async ({ page }) => {
  await mockLink(page);
  await openMap(page, 'kyoto');
  await page.locator('#map-filters-button').click();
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
  await expect(page.locator('[data-map-kind="mios"]')).toBeVisible(); // «Mis puntos» chip, offered because there is one
  await page.locator('#map-sheet #map-day-filters .map-filter:not([data-map-filter="todos"])').first().click(); // one day of the guide: the own place has none and stays
  await page.locator('[data-map-only="pendientes"]').click();
  await page.locator('#map-sheet-apply').click();
  await expect(page.locator('#map-shown-pill')).toContainText(/^\d+ de /);
  await expect(marker(page)).toHaveCount(1); // day and state do not hide it
});

test('says why when the text has no link or there is no connection', async ({ page }) => {
  await page.route('https://japon-mapa.garridovic.workers.dev/**', (route) => route.abort());
  await openMap(page);
  await add(page, 'hola');
  await expect(sheet(page).getByRole('status')).toContainText('no hay un enlace de Google Maps');
  await sheet(page).locator('#own-link').fill(SHORT);
  await sheet(page).getByRole('button', { name: 'Añadir', exact: true }).click();
  await expect(sheet(page).getByRole('status')).toContainText('No se ha podido leer');
  expect(await stored(page)).toHaveLength(0);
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



test('the sheet is two steps, a field and «Añadir»: nothing is read until the tap, no red warning on opening', async ({ page }) => {
  await mockLink(page);
  await openMap(page);
  await page.locator('#map-add-button').click();
  await expect(sheet(page).locator('#own-link')).toBeVisible();
  await expect(sheet(page).getByRole('button')).toHaveText(['', 'Añadir', 'o sube un archivo (KML, CSV…)']);
  await expect(sheet(page).locator('.own-status')).toBeEmpty();
  await expect(sheet(page).getByRole('link', { name: 'Abrir Google Maps ↗' })).toHaveAttribute('href', 'https://maps.google.com/');
  expect(await sheet(page).locator('#own-link').evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
  await sheet(page).locator('#own-link').fill(`Mira esto ${SHORT}`);
  await expect(sheet(page).locator('h2')).toHaveText('Añadir puntos');
  await sheet(page).getByRole('button', { name: 'Añadir', exact: true }).click();
  await expect(sheet(page).locator('#own-name')).toHaveValue('Cafe Matcha Prueba');
});

test('the user\'s place is a Google-style red pin with no text, its tip on the spot; the add button has no text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockLink(page);
  await openMap(page);
  await expect(page.locator('#map-add-button')).toHaveText('');
  await expect(page.locator('#map-add-button svg')).toHaveCSS('fill', 'rgb(234, 67, 53)');
  await add(page);
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(marker(page).locator('.poi-gpin')).toBeVisible();
  await expect(marker(page)).toHaveText('');
  // Both boxes are read in one go, so a moving map cannot separate them. Unscaled, the tip is 43 px down the tap area.
  const tip = await marker(page).evaluate((node) => {
    const pin = node.querySelector('.poi-gpin');
    return { top: pin.offsetTop, height: pin.offsetHeight, anchor: -parseFloat(node.style.marginTop) };
  });
  expect(tip).toEqual({ top: 0, height: 43, anchor: 43 });
  await card(page).locator('.highlight-toggle').click();
  await expect(marker(page).locator('.poi-star')).toBeVisible();
});

test('«Mis puntos» shows only your places, is chosen alone, and your places stay when another type is chosen', async ({ page }) => {
  await mockLink(page);
  await openMap(page);
  await add(page);
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  await page.locator('#map-card-close').click();
  await page.locator('#map-filters-button').click();
  const mine = page.locator('#map-sheet [data-map-kind="mios"]');
  await page.locator('#map-sheet [data-map-kind="restaurantes"]').click();
  await expect(marker(page)).toHaveCount(1); // food chosen: the own place is still there
  await mine.click();
  await expect(page.locator('#map-sheet [data-map-kind="restaurantes"]')).toHaveAttribute('aria-pressed', 'false'); // alone
  await expect(page.locator('#map-sheet-apply')).toHaveText('Ver 1 lugar');
  await page.locator('#map-sheet [data-map-kind="visitas"]').click();
  await expect(mine).toHaveAttribute('aria-pressed', 'false');
});

const kml = (places) => ({ name: 'mapa.kml', mimeType: 'application/vnd.google-earth.kml+xml', buffer: Buffer.from(`<kml><Document>${places.map(([name, lat, lng]) => `<Placemark><name>${name}</name><Point><coordinates>${lng},${lat},0</coordinates></Point></Placemark>`).join('')}</Document></kml>`) });
const upload = async (page, file) => {
  await page.locator('#map-add-button').click();
  await sheet(page).locator('#own-file').setInputFiles(file);
};

for (const size of [{ width: 440, height: 956 }, { width: 320, height: 640 }]) {
  test(`a file with several places: a list to tick, then all saved at once (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize(size);
    await openMap(page);
    await upload(page, kml([['Uno de Osaka', 34.66, 135.49], ['Dos de Osaka', 34.67, 135.51], ['Uno de Tokio', 35.69, 139.7], ['Puerta del Sol', 40.4169, -3.7035]]));
    await expect(sheet(page).locator('h2')).toHaveText('Añadir 4 puntos');
    await expect(sheet(page)).toContainText('Fuera del viaje');
    await expect(sheet(page).getByRole('checkbox', { checked: true })).toHaveCount(3);
    await sheet(page).getByRole('checkbox', { name: /Dos de Osaka/ }).uncheck();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await sheet(page).getByRole('button', { name: 'Guardar 2 puntos' }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(card(page)).toContainText('Uno de Osaka');
    expect((await stored(page)).map((entry) => [entry.name, entry.city])).toEqual([['Uno de Osaka', 'osaka'], ['Uno de Tokio', 'tokyo']]);
  });
}

test('a file with one place goes to the same confirmation as one link', async ({ page }) => {
  await openMap(page);
  await upload(page, kml([['Solo uno', 34.66, 135.49]]));
  await expect(sheet(page).locator('h2')).toHaveText('Añadir a Osaka');
  await expect(sheet(page).locator('#own-name')).toHaveValue('Solo uno');
});

test('several links pasted together become a list; a Takeout CSV without coordinates says why', async ({ page }) => {
  await page.route('https://japon-mapa.garridovic.workers.dev/**', (route) => {
    const second = new URL(route.request().url()).searchParams.get('u').includes('bbbb');
    return route.fulfill({ json: { url: second ? long('Segundo', 34.67, 135.5) : MIZUNO }, headers: { 'access-control-allow-origin': '*' } });
  });
  await openMap(page);
  await add(page, 'https://maps.app.goo.gl/aaaaaaaa\nhttps://maps.app.goo.gl/bbbbbbbb');
  await expect(sheet(page).locator('h2')).toHaveText('Añadir 2 puntos');
  await sheet(page).getByRole('button', { name: 'Guardar 2 puntos' }).click();
  await expect(marker(page)).toHaveCount(2);
  await page.locator('#map-card-close').click();
  await upload(page, { name: 'Japón.csv', mimeType: 'text/csv', buffer: Buffer.from('Title,Note,URL\nMizuno,,https://www.google.com/maps/place/Mizuno/data=!4m2\n') });
  await expect(sheet(page).getByRole('status')).toContainText('sin posición');
});
