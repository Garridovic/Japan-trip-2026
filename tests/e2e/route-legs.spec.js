import { test, expect } from '@playwright/test';

// «Abrir recorrido»: Google Maps cannot route public transport through intermediate stops, so the day unfolds leg by leg.
for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`day 12 in Kyoto unfolds seven legs, each a 48 px link with its mode, at ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/?city=kyoto&tab=itinerario#dia12');
    const day = page.locator('#dia12');
    await expect(day).toBeVisible();
    if ((await day.getAttribute('open')) === null) await day.locator(':scope > summary').click();
    const toggle = day.getByRole('button', { name: 'Abrir recorrido · 7 tramos' });
    const legs = day.locator('.route-leg');
    await expect(legs.first()).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(legs).toHaveCount(7);
    await expect(legs.first()).toContainText('Hotel → Fushimi Inari');
    await expect(legs.first()).toContainText('Transporte público');
    await expect(legs.last()).toContainText('Santuario Yasaka → Kōdai-ji');
    await expect(legs.last()).toContainText('A pie');
    await expect(legs.last()).toHaveAttribute('href', /travelmode=walking$/);
    for (const box of await legs.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(48);
    expect((await toggle.boundingBox()).height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await toggle.click();
    await expect(legs.first()).toBeHidden();
  });
}

test('«Solo recomendados» is not offered in Hakone, which has nothing recommended, and is back in Kyoto', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?city=hakone&view=mapa');
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  await expect(page.locator('#map-sheet [data-map-only="pendientes"]')).toBeVisible();
  await expect(page.locator('#map-sheet [data-map-kind="recomendados"]')).toBeHidden();
  await page.goto('/?city=kyoto&view=mapa');
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  await expect(page.locator('#map-sheet [data-map-kind="recomendados"]')).toBeVisible();
});

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`day 11 in Hakone says the lake cruise is optional and that its link shows the bus, at ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/?city=hakone&tab=itinerario#dia11');
    const day = page.locator('#dia11');
    await expect(day).toBeVisible();
    if ((await day.getAttribute('open')) === null) await day.locator(':scope > summary').click();
    await day.getByRole('button', { name: 'Abrir recorrido · 4 tramos' }).click();
    const leg = day.locator('.route-leg').nth(1);
    await expect(leg).toContainText('Crucero opcional (o autobús)');
    await expect(leg).toContainText('El enlace muestra el autobús.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
