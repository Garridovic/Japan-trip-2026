import { test, expect, webkit } from '@playwright/test';
import { existsSync } from 'node:fs';
import { version } from './helpers.js';

// Safari's engine keeps scripts in memory and reused them on a reload without asking the service worker: the new version's
// number was on screen while the old code ran. Chromium does not do this, so this runs on WebKit, where it is installed
// (the Mac); CI only has Chromium and skips it.
test.skip(!existsSync(webkit.executablePath()), 'WebKit is not installed here');

const url = `http://127.0.0.1:${process.env.E2E_PORT ?? 4173}`;
const NEW_VERSION = 'V99.0.0';
const running = (page) => page.evaluate(() => window.__running);

for (const way of ['press «Actualizar»', 'refresh']) {
  test(`WebKit, ${way}: the code that runs is the one of the version on screen`, async () => {
    test.setTimeout(90_000);
    const browser = await webkit.launch();
    try {
      const context = await browser.newContext({ baseURL: url, serviceWorkers: 'allow' });
      await context.route(/tile\.openstreetmap\.org|tiles\.openfreemap\.org/, (route) => route.abort());
      await context.addCookies([{ name: 'fake-pages', value: '1', url }]);
      const page = await context.newPage();
      await page.goto('/');
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
      await expect(page.locator('#update-version')).toHaveText(version.version);
      await expect.poll(() => running(page)).toBe('first');
      await context.addCookies([{ name: 'fake-deploy', value: `${NEW_VERSION}~0`, url }]);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)), { timeout: 30_000 }).toBe(true);
      if (way === 'refresh') await page.reload();
      else await page.locator('#update-reload').click();
      await expect(page.locator('#update-version')).toHaveText(NEW_VERSION, { timeout: 20_000 });
      await expect.poll(() => running(page)).toBe(NEW_VERSION);
    } finally {
      await browser.close();
    }
  });
}
