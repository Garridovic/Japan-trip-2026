import { test, expect } from '@playwright/test';
import { kyoto, SVG_MARKERS, version } from './helpers.js';

// Real browser, real service worker: version N is installed, then "the next deployment" appears (a cookie makes the test
// server answer with a new version.json, a new worker stamp and slow photos) and the page has to end up on the new version.
test.use({ serviceWorkers: 'allow' });
test.describe.configure({ mode: 'serial' });

const NEW_VERSION = 'V99.0.0';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** The small photos are saved by the worker right after installing, in their own cache. */
const smallPhotosSaved = (page, timeout) => expect.poll(() => page.evaluate(async () => (await (await caches.open('japan-photos-v1')).keys()).length), { timeout }).toBeGreaterThanOrEqual(121);

async function installed(page, context) {
  await context.route('**/tile.openstreetmap.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.goto('/');
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => { const n = (await caches.keys()).find((k) => k.startsWith('japan-guide-')); return n ? (await (await caches.open(n)).keys()).length : 0; }), { timeout: 30_000 }).toBeGreaterThan(150);
  await smallPhotosSaved(page, 30_000); // a worker still downloading takes longer to hand over
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect(page.locator('#update-version')).toHaveText(version.version);
}

const deploy = (context, delay = 1500, flag = '') => context.addCookies([{ name: 'fake-deploy', value: `${NEW_VERSION}~${delay}${flag ? `~${flag}` : ''}`, url: `http://127.0.0.1:${process.env.E2E_PORT ?? 4173}` }]);
const checkNow = (page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

/** Counts the page loads from here on: the whole point is that nothing reloads unless the person asks. */
function countLoads(page) {
  const counter = { loads: 0 };
  page.on('load', () => { counter.loads += 1; });
  return counter;
}
const hasWaitingWorker = (page) => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));
const guideCaches = (page) => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('japan-guide-')).length);
const waitingReady = (page) => expect.poll(() => hasWaitingWorker(page), { timeout: 30_000 }).toBe(true);

test('a new version only shows the banner; "Actualizar" reloads exactly once, even with slow photos', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  const counter = countLoads(page);
  await deploy(context);
  await checkNow(page);
  await expect(page.locator('#update-banner')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#update-banner-text')).toContainText(NEW_VERSION);
  // Photos take 1.5 s each: the app alone has to be enough for the new worker to be ready.
  await waitingReady(page);
  await page.waitForTimeout(3000);
  expect(counter.loads).toBe(0); // nothing touched, and still no reload
  await expect(page.locator('#update-version')).toHaveText(version.version);
  expect(await guideCaches(page)).toBe(2); // the page in use keeps its own files
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
  await page.waitForTimeout(3000);
  expect(counter.loads).toBe(1);
  await expect(page.locator('#update-banner')).toBeHidden();
  await expect.poll(() => guideCaches(page)).toBe(1);
  await expect(page.locator(SVG_MARKERS)).toHaveCount(kyoto.places.length, { timeout: 20_000 });
});

test('a refresh before the new version is downloaded shows the banner: nothing reloads by itself', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  await deploy(context, 0);
  const counter = countLoads(page);
  await page.reload();
  await expect(page.locator('#update-banner')).toBeVisible({ timeout: 20_000 });
  await waitingReady(page);
  await page.waitForTimeout(4000);
  expect(counter.loads).toBe(1); // the person's own reload
});

/** Records every version label each document of this page ever shows. */
const recordLabels = async (page) => {
  const seen = [];
  await page.exposeFunction('seenVersion', (text) => seen.push(text));
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    const label = document.getElementById('update-version');
    if (!label) return;
    new MutationObserver(() => window.seenVersion(label.textContent)).observe(label, { childList: true, characterData: true, subtree: true });
  }));
  return seen;
};

test('once the new version is downloaded, a refresh shows it directly: the old one is never painted again', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  await deploy(context, 0);
  await checkNow(page);
  await waitingReady(page);
  const seen = await recordLabels(page);
  await page.reload();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
  await page.waitForTimeout(4000);
  expect([...new Set(seen)]).toEqual([NEW_VERSION]);
  await expect(page.locator('#update-banner')).toBeHidden();
  await expect.poll(() => guideCaches(page)).toBe(1);
  expect(await hasWaitingWorker(page)).toBe(false);
});

test('a screen left with old code says so on «Buscar actualización», even though the number matches', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('#update-version')).toHaveText(version.version);
  await deploy(context, 0);
  await page.bringToFront();
  await checkNow(page);
  await waitingReady(page);
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
  // The updated page asks for every file by the new version's address.
  expect(await page.evaluate(() => document.querySelector('script[type="module"]').getAttribute('src'))).toBe(`js/main.js?v=deploy-${NEW_VERSION}`);
  // The other one still runs the old code over the new files.
  await other.bringToFront();
  // What the «Buscar actualización» button of «Cuenta y ajustes» sends.
  await other.evaluate(() => document.dispatchEvent(new CustomEvent('updates:request', { detail: { action: 'check' } })));
  await expect(other.locator('#update-status')).toContainText('archivos de otra versión', { timeout: 15_000 });
  await expect(other.locator('#update-banner-text')).toHaveText('La pantalla no está al día');
  await other.locator('#update-reload').click();
  await expect(other.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
});

test('a refresh with two tabs open keeps the version in use and offers the new one', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('#update-version')).toHaveText(version.version);
  await deploy(context, 0);
  await page.bringToFront();
  await checkNow(page);
  await waitingReady(page);
  await page.reload();
  await expect(page.locator('#update-banner')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#update-version')).toHaveText(version.version);
  expect(await hasWaitingWorker(page)).toBe(true);
});

test('what is being typed stays until "Actualizar" is pressed', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  await page.locator('[data-view-target="frases"]').click({ noWaitAfter: true });
  await page.locator('#phrases-search').fill('gra');
  const counter = countLoads(page);
  await deploy(context);
  await checkNow(page);
  await expect(page.locator('#update-banner')).toBeVisible({ timeout: 15_000 });
  await waitingReady(page);
  await expect(page.locator('#phrases-search')).toHaveValue('gra');
  expect(counter.loads).toBe(0);
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
});

test('closing the app and opening it again shows the new version without any reload', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  await deploy(context, 0);
  await checkNow(page);
  await waitingReady(page);
  await page.close();
  const reopened = await context.newPage();
  const counter = countLoads(reopened);
  await reopened.goto('/');
  await expect(reopened.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
  await reopened.waitForTimeout(4000);
  expect(counter.loads).toBe(1);
  await expect(reopened.locator('#update-banner')).toBeHidden();
});

test('updating in one tab does not reload the other one, which offers it instead', async ({ page, context }) => {
  test.setTimeout(90_000);
  await installed(page, context);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('#update-version')).toHaveText(version.version);
  await other.locator('[data-view-target="frases"]').click({ noWaitAfter: true });
  await other.locator('#phrases-search').fill('gra');
  const counter = countLoads(other);
  await deploy(context, 0);
  await page.bringToFront();
  await checkNow(page);
  await waitingReady(page);
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
  await expect(other.locator('#update-banner')).toBeVisible({ timeout: 15_000 });
  await expect(other.locator('#phrases-search')).toHaveValue('gra');
  expect(counter.loads).toBe(0);
  await other.locator('#update-reload').click();
  await expect(other.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
});

test('the small photos are all there after the switch', async ({ page, context }) => {
  test.setTimeout(120_000);
  await installed(page, context);
  await deploy(context, 0);
  await checkNow(page);
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
  await smallPhotosSaved(page, 60_000);
});

test('even when the new worker can never install, "Actualizar" ends on the new version (start-over route)', async ({ page, context }) => {
  test.setTimeout(120_000);
  await installed(page, context);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await deploy(context, 0, 'broken');
  await checkNow(page);
  await expect(page.locator('#update-banner')).toBeVisible({ timeout: 15_000 });
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 60_000 });
  expect(page.url()).not.toContain('_u='); // the cache-busting parameter is taken off the address again
  await expect(page.locator('#update-banner')).toBeHidden();
});

test('after a start-over the check still runs: a newer version published later shows the banner again', async ({ page, context }) => {
  test.setTimeout(120_000);
  await installed(page, context);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await deploy(context, 0, 'broken');
  await checkNow(page);
  await page.locator('#update-reload').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 60_000 });
  await context.addCookies([{ name: 'fake-deploy', value: 'V99.1.0~0~broken', url: `http://127.0.0.1:${process.env.E2E_PORT ?? 4173}` }]);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await checkNow(page);
  await expect(page.locator('#update-banner-text')).toContainText('V99.1.0', { timeout: 20_000 });
});

test('the settings block shows installed and published versions and can force the update', async ({ page, context }) => {
  test.setTimeout(120_000);
  await installed(page, context);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.locator('#account-button').click(); // the block lives in the «Cuenta y ajustes» screen
  await expect(page.locator('#settings-version-installed')).toHaveText(version.version);
  await page.locator('#settings-update-check').click();
  await expect(page.locator('#settings-version-message')).toHaveText('Tienes la última versión.');
  await deploy(context, 0, 'broken');
  await page.locator('#settings-update-check').click();
  await expect(page.locator('#settings-version-published')).toHaveText(NEW_VERSION);
  await page.locator('#settings-update-force').click();
  await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 60_000 });
});
