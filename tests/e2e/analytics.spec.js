import { test, expect } from '@playwright/test';

// Usage counts: the test turns them on for 127.0.0.1 with a fictional site code and catches every request.
const COUNT = 'https://prueba.goatcounter.com/**';

async function enable(page, { fail = false } = {}) {
  const names = [];
  const requests = [];
  await page.route('**/assets/analytics-config.js', (route) => route.fulfill({
    contentType: 'text/javascript', body: "export const ANALYTICS_CONFIG = { code: 'prueba', hosts: ['127.0.0.1'] };"
  }));
  await page.route(COUNT, (route) => {
    if (fail) return route.abort('failed');
    const url = new URL(route.request().url());
    requests.push(route.request());
    names.push(url.searchParams.get('p'));
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  return { names, requests };
}
const ready = async (page, url = '/') => {
  await page.goto(url);
  await expect(page.locator('#hero-title')).not.toHaveText('…');
};

test('counts views, tabs and features by name, without anything typed or personal', async ({ page }) => {
  const { names, requests } = await enable(page);
  await ready(page, '/?city=kyoto');
  await expect.poll(() => names).toContain('app/abrir');
  await expect.poll(() => names).toContain('vista/guia');
  await page.locator('#city-view nav a[href="#detalle"]').click();
  await expect.poll(() => names).toContain('pestana/detalle');
  await page.locator('#currency-button').click();
  await page.locator('#currency-input').fill('123456');
  await page.locator('#currency-close').click();
  await page.locator('[data-view-target="frases"]').click();
  await page.locator('#phrases-search').fill('secreto');
  await page.locator('#phrases-search').fill('');
  await page.locator('.phrase-card .phrase-btn.is-primary').first().click();
  for (const name of ['conversor/abrir', 'conversor/usar', 'vista/frases', 'frases/buscar', 'frases/mostrar']) await expect.poll(() => names).toContain(name);
  for (const request of requests) {
    const url = new URL(request.url());
    expect([...url.searchParams.keys()].sort()).toEqual(['e', 'ns', 'p', 'rnd']);
    expect(request.url()).not.toMatch(/secreto|123456/);
    expect(request.headers().referer).toBeUndefined();
  }
});

test('blocked or without a connection the guide works the same and the counts wait on the device', async ({ page }) => {
  await enable(page, { fail: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await ready(page);
  await page.locator('[data-view-target="platos"]').click();
  await expect(page.locator('.dish-card').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('analytics-queue') ?? '[]'))).toContain('vista/platos');
  expect(errors).toEqual([]);
});

test('with the real configuration nothing is sent from a test or local copy', async ({ page }) => {
  const outside = [];
  page.on('request', (request) => { if (request.url().includes('goatcounter')) outside.push(request.url()); });
  await ready(page);
  await page.locator('[data-view-target="frases"]').click();
  await expect(page.locator('.phrase-card').first()).toBeVisible();
  expect(outside).toEqual([]);
});
