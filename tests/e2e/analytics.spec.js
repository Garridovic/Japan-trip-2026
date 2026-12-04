import { test, expect } from '@playwright/test';

// Usage statistics: the test turns them on for 127.0.0.1 with a fictional key. PostHog is never reached: its script is
// replaced by a small stand-in that writes down what the app asks of it.
const SDK = 'https://eu-assets.i.posthog.com/static/array.js';
const STAND_IN = `(() => {
  const [[key, options]] = window.posthog._i;
  const log = window.__ph = { key, apiHost: options.api_host, events: [], identified: null };
  const client = {
    capture: (name, props) => log.events.push({ name, props: props || {} }),
    identify: (id) => { log.identified = id; },
    get_property: () => undefined, reset() {}, opt_out_capturing() {}
  };
  window.posthog = client;
  options.loaded(client);
})();`;

async function enable(page, { fail = false } = {}) {
  const outside = [];
  page.on('request', (request) => { if (request.url().includes('posthog')) outside.push(request.url()); });
  await page.route('**/assets/analytics-config.js', (route) => route.fulfill({
    contentType: 'text/javascript', body: "export const ANALYTICS_CONFIG = { key: 'phc_test', hosts: ['127.0.0.1'] };"
  }));
  await page.route('https://*.posthog.com/**', (route) => {
    if (fail || route.request().url() !== SDK) return route.abort('failed');
    return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: STAND_IN });
  });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  return outside;
}
const ready = async (page, url = '/') => {
  await page.goto(url);
  await expect(page.locator('#hero-title')).not.toHaveText('…');
};
const names = (page) => page.evaluate(() => window.__ph?.events.map((event) => event.name) ?? []);

test('asks first and downloads nothing until accepted; then counts features without anything typed', async ({ page }) => {
  const outside = await enable(page);
  await ready(page, '/?city=kyoto');
  const banner = page.locator('#consent-banner');
  await expect(banner).toBeVisible();
  await page.locator('[data-view-target="frases"]').click();
  await page.waitForTimeout(2000); // longer than the delayed download
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('analytics-queue'))).toBeNull();
  await page.locator('#consent-yes').click();
  await expect(banner).toBeHidden();
  await expect.poll(() => names(page)).toContain('vista/frases');
  await page.locator('#phrases-search').fill('secreto');
  await page.locator('#phrases-search').fill('');
  await page.locator('.phrase-card .phrase-btn.is-primary').first().click();
  await page.locator('#phrase-show-close').click();
  await page.locator('[data-view-target="guia"]').click();
  await page.locator('#city-view nav a[href="#detalle"]').click();
  await page.locator('#currency-button').click();
  await page.locator('#currency-input').fill('123456');
  for (const name of ['$pageview', 'app/abrir', 'frases/buscar', 'frases/mostrar', 'vista/guia', 'pestana/detalle', 'conversor/abrir', 'conversor/usar']) await expect.poll(() => names(page)).toContain(name);
  const log = await page.evaluate(() => window.__ph);
  expect(log.apiHost).toBe('https://eu.i.posthog.com');
  expect(log.identified).toBeNull();
  expect(JSON.stringify(log.events)).not.toMatch(/secreto|123456/);
});

test('"No, gracias" is remembered and nothing is ever downloaded; the account screen can turn it on and off', async ({ page }) => {
  const outside = await enable(page);
  await ready(page);
  await page.locator('#consent-no').click();
  await ready(page);
  await page.waitForTimeout(2000);
  await expect(page.locator('#consent-banner')).toHaveCount(0);
  expect(outside).toEqual([]);
  await page.locator('#account-button').click();
  const toggle = page.locator('.analytics-toggle');
  await expect(toggle).toHaveText('Activar estadísticas');
  await toggle.click();
  await expect(toggle).toHaveText('Desactivar estadísticas');
  await expect.poll(() => names(page)).toContain('app/abrir');
  await toggle.click(); // reloads without PostHog
  await expect.poll(() => page.evaluate(() => [localStorage.getItem('analytics-consent'), Boolean(window.__ph)])).toEqual(['no', false]);
});

test('PostHog unreachable: the guide works the same and the events wait on the device', async ({ page }) => {
  await enable(page, { fail: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await ready(page);
  await page.locator('#consent-yes').click();
  await page.locator('[data-view-target="platos"]').click();
  await expect(page.locator('.dish-card').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('analytics-queue') ?? '')).toContain('vista/platos');
  expect(errors).toEqual([]);
});

for (const [width, height] of [[390, 844], [320, 640]]) {
  test(`the question fits at ${width}×${height}, leaves the bottom bar free and has 44 px buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await enable(page);
    await ready(page);
    const box = await page.locator('#consent-banner').boundingBox();
    const bar = await page.locator('#app-bar').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    for (const id of ['#consent-no', '#consent-yes']) expect((await page.locator(id).boundingBox()).height).toBeGreaterThanOrEqual(44);
  });
}

test('with the real configuration there is no question and nothing leaves a test or local copy', async ({ page }) => {
  const outside = [];
  page.on('request', (request) => { if (request.url().includes('posthog')) outside.push(request.url()); });
  await ready(page);
  await page.locator('[data-view-target="frases"]').click();
  await expect(page.locator('.phrase-card').first()).toBeVisible();
  await expect(page.locator('#consent-banner')).toHaveCount(0);
  expect(outside).toEqual([]);
});
