import { test, expect } from '@playwright/test';

// iOS Safari zooms the page in when a field with text under 16 px is touched (Victor saw it on the AI text in V14.22.0).
// Every text field of the app must compute 16 px or more; the fix never turns off the user's own zoom.
const FIELDS = 'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]):not([type=file]), textarea, select';
const small = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)]
  .map((field) => ({ field: `${field.tagName.toLowerCase()}#${field.id}`, size: parseFloat(getComputedStyle(field).fontSize) }))
  .filter(({ size }) => size < 16), FIELDS);

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('no text field of the app is under 16 px, so iOS does not zoom when it is touched', async ({ page }) => {
  for (const url of ['/', '/?view=viaje', '/?view=frases', '/?view=platos', '/?view=mapa', '/?city=tokyo']) {
    await page.goto(url);
    await expect(page.locator('#hero-title')).not.toHaveText('…');
    expect(await small(page), url).toEqual([]);
  }
  const viewport = await page.evaluate(() => document.querySelector('meta[name="viewport"]').content);
  expect(viewport).not.toMatch(/maximum-scale|user-scalable\s*=\s*no/); // the user can still zoom
});

test('«Pedir ideas a una IA»: «Mi idea» and the text to paste are 16 px', async ({ page }) => {
  await page.goto('/?city=tokyo#dia21');
  const button = page.locator('#dia21 .ai-button');
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(page.locator('#ai-sheet')).toBeVisible();
  for (const id of ['#ai-idea', '#ai-prompt']) expect(parseFloat(await page.locator(id).evaluate((field) => getComputedStyle(field).fontSize)), id).toBeGreaterThanOrEqual(16);
});
