import { test, expect } from '@playwright/test';

// Bottom sheets with text fields and the on-screen keyboard. Chromium has no such keyboard, so `visualViewport` is replaced
// by a fake one the test shrinks, as iOS Safari does. What iOS paints and where it scrolls can only be checked on a phone.
const fakeViewport = () => {
  const fake = new EventTarget();
  let height = null;
  let offsetTop = 0;
  Object.defineProperties(fake, { height: { get: () => height ?? window.innerHeight }, offsetTop: { get: () => offsetTop }, scale: { get: () => 1 } });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: fake });
  window.setKeyboard = (keyboard, top = 0) => {
    height = keyboard ? window.innerHeight - keyboard - top : null;
    offsetTop = top;
    fake.dispatchEvent(new Event('resize'));
  };
};

/** The sheet owns every point from its handle to the bottom of the screen: nothing behind shows through. */
const holes = (page, id) => page.evaluate((sheetId) => {
  const sheet = document.getElementById(sheetId);
  const from = Math.ceil(sheet.getBoundingClientRect().top) + 24;
  const found = [];
  for (let y = from; y < window.innerHeight; y += 4) if (!sheet.contains(document.elementFromPoint(window.innerWidth / 2, y))) found.push(y);
  return found;
}, id);

/** Visible = inside the sheet, above the keyboard and not covered. */
const aboveKeyboard = (locator, keyboard) => locator.evaluate((el, kb) => {
  const box = el.getBoundingClientRect();
  const sheet = el.closest('[role="dialog"]').getBoundingClientRect();
  return box.top >= Math.max(0, sheet.top) && box.bottom <= window.innerHeight - kb && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
}, keyboard);

for (const [width, height, keyboard] of [[390, 844, 336], [320, 640, 290]]) {
  for (const colorScheme of ['light', 'dark']) {
    test.describe(`keyboard at ${width}×${height}, ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, isMobile: true, hasTouch: true, colorScheme });
      test.beforeEach(async ({ page }) => {
        await page.addInitScript(fakeViewport);
        await page.route('**/api.frankfurter.dev/**', (route) => route.fulfill({ json: { date: '2026-12-02', base: 'EUR', quote: 'JPY', rate: 175 } }));
      });

      test('the converter reaches the keyboard without a hole, scrolls and keeps the active field in sight', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('#hero-title')).not.toHaveText('…');
        await page.locator('#currency-button').click();
        const sheet = page.locator('#currency-sheet');
        await expect(page.locator('#currency-rate-line')).toContainText('¥175');
        await page.locator('#currency-input').focus();
        await page.evaluate((kb) => window.setKeyboard(kb), keyboard);
        await expect(sheet).toHaveClass(/is-keyboard/);
        expect(await holes(page, 'currency-sheet')).toEqual([]);
        expect(await aboveKeyboard(page.locator('#currency-input'), keyboard)).toBe(true);

        // the buttons at the end can be scrolled above the keyboard
        await sheet.evaluate((el) => { el.scrollTop = el.scrollHeight; });
        for (const id of ['currency-refresh', 'currency-manual-toggle']) expect(await aboveKeyboard(page.locator(`#${id}`), keyboard), id).toBe(true);

        // the manual rate: field and «Guardar» come into sight on their own
        await page.locator('#currency-manual-toggle').click();
        await expect(page.locator('#currency-manual-rate')).toBeFocused();
        await expect.poll(() => aboveKeyboard(page.locator('#currency-manual-rate'), keyboard)).toBe(true);
        expect(await aboveKeyboard(page.locator('#currency-manual button'), keyboard)).toBe(true);

        // Safari may also have scrolled the page to reach the field
        await page.evaluate((kb) => window.setKeyboard(kb - 120, 120), keyboard);
        expect(await holes(page, 'currency-sheet')).toEqual([]);
        expect((await sheet.boundingBox()).y).toBeGreaterThanOrEqual(120);

        await page.evaluate(() => window.setKeyboard(0));
        await expect(sheet).not.toHaveClass(/is-keyboard/);
        expect(await sheet.evaluate((el) => el.style.maxHeight)).toBe('');
        const box = await sheet.boundingBox();
        expect(Math.round(box.y + box.height)).toBe(height);
      });

      test('«Pedir ideas a una IA» works the same way', async ({ page }) => {
        await page.goto('/?city=tokyo#dia21');
        await page.locator('#dia21 .stop.is-afternoon .ai-button').click();
        const sheet = page.locator('#ai-sheet');
        await expect(sheet).toBeVisible();
        await page.locator('#ai-idea').focus();
        await page.evaluate((kb) => window.setKeyboard(kb), keyboard);
        await expect(sheet).toHaveClass(/is-keyboard/);
        expect(await holes(page, 'ai-sheet')).toEqual([]);
        await expect.poll(() => aboveKeyboard(page.locator('#ai-idea'), keyboard)).toBe(true);
        expect(await aboveKeyboard(page.locator('#ai-copy'), keyboard)).toBe(true);
        await page.locator('#ai-close').click();
        await expect(sheet).toBeHidden();
        await expect(sheet).not.toHaveClass(/is-keyboard/);
      });
    });
  }
}

test('inverting converts the amount, and inverting again gives back what was typed', async ({ page }) => {
  await page.route('**/api.frankfurter.dev/**', (route) => route.fulfill({ json: { date: '2026-12-02', base: 'EUR', quote: 'JPY', rate: 175 } }));
  await page.goto('/');
  await expect(page.locator('#hero-title')).not.toHaveText('…');
  await page.locator('#currency-button').click();
  await expect(page.locator('#currency-rate-line')).toContainText('¥175');
  await page.locator('#currency-input').fill('1000');
  const swap = page.getByRole('button', { name: 'Invertir: € → ¥' });
  const size = await swap.boundingBox();
  expect([size.width, size.height]).toEqual([48, 48]);
  // the whole square answers to a finger, corners included
  expect(await swap.evaluate((el) => { const b = el.getBoundingClientRect(); return [[b.left + 2, b.top + 2], [b.right - 2, b.top + 2], [b.left + 2, b.bottom - 2], [b.right - 2, b.bottom - 2]].every(([x, y]) => el.contains(document.elementFromPoint(x, y))); })).toBe(true);
  await swap.click();
  await expect(page.getByRole('button', { name: 'Invertir: ¥ → €' })).toBeVisible();
  await expect(page.locator('#currency-input')).toHaveValue('5,71');
  await expect(page.locator('#currency-result')).toHaveText('¥999');
  await page.locator('#currency-swap').click();
  await expect(page.locator('#currency-input')).toHaveValue('1000');
  await expect(page.locator('#currency-result')).toHaveText('5,71 €');
});
