import { test, expect } from '@playwright/test';

// V14.22: fixed mornings and «Tarde a elegir» (theme chips, the places of the chosen theme) with «Pedir ideas a una IA».
const phone = (width, colorScheme) => ({ viewport: { width, height: width === 320 ? 640 : 844 }, isMobile: true, hasTouch: true, colorScheme });

for (const width of [390, 320]) {
  for (const colorScheme of ['light', 'dark']) {
    test.describe(`afternoon themes at ${width} px, ${colorScheme}`, () => {
      test.use(phone(width, colorScheme));

      test('Tokio 19 dic: the recommended theme is chosen, another one can be picked, nothing overflows', async ({ page }) => {
        await page.goto('/?city=tokyo#dia19');
        const day = page.locator('#dia19');
        await expect.poll(() => day.evaluate((element) => element.open)).toBe(true);
        const afternoon = day.locator('.stop.is-afternoon');
        await expect(afternoon).toHaveCount(1);
        await expect(afternoon.locator('strong').first()).toHaveText('Tarde a elegir');
        const chips = afternoon.locator('.afternoon-chip');
        await expect(chips).toHaveCount(6);
        await expect(chips.first()).toHaveAttribute('aria-pressed', 'true');
        await expect(chips.first()).toContainText('Jardín y ritual del fuego');
        await expect(afternoon.locator('.afternoon-rec')).toHaveText('Recomendada para hoy');
        await expect(afternoon.locator('.afternoon-options')).toContainText('Kiyosumi');
        const military = chips.filter({ hasText: 'Museos militares' });
        await military.scrollIntoViewIfNeeded();
        await military.click();
        await expect(military).toHaveAttribute('aria-pressed', 'true');
        await expect(chips.first()).toHaveAttribute('aria-pressed', 'false');
        await expect(afternoon.locator('.afternoon-rec')).toHaveCount(0);
        await expect(afternoon.locator('.afternoon-warning')).toContainText('Yasukuni');
        await expect(afternoon.locator('.afternoon-options')).toContainText('Yūshūkan');
        for (const box of [await chips.first().boundingBox(), await afternoon.locator('.ai-button').boundingBox()]) expect(box.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        // The fixed morning ends with lunch before the afternoon.
        const times = await day.locator('.stop .time').allTextContents();
        expect(times[times.indexOf('13:00–17:30') - 1]).toBe('12:15–13:00');
      });

      test('«Pedir ideas a una IA» opens an editable text for the chosen theme, «Mi idea» replaces it, and it is copied', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.goto('/?city=tokyo#dia21');
        const afternoon = page.locator('#dia21 .stop.is-afternoon');
        await expect(afternoon).toHaveCount(1);
        const button = afternoon.locator('.ai-button');
        await button.scrollIntoViewIfNeeded();
        await button.click();
        const sheet = page.locator('#ai-sheet');
        await expect(sheet).toBeVisible();
        await expect(page.locator('#ai-sheet-sub')).toHaveText('Lun · 21 dic · Ginza de tiendas');
        const text = page.locator('#ai-prompt');
        await expect(text).toHaveValue(/Hoy es lunes 21 de diciembre de 2026\./);
        await expect(text).toHaveValue(/Cita fija que no podemos mover: Kabuki en el Kabukiza a las 14:30/);
        await expect(text).toHaveValue(/Esta tarde queremos: ginza de tiendas/);
        await page.locator('#ai-idea').fill('una tienda de cuchillos');
        await expect(text).toHaveValue(/Esta tarde queremos: una tienda de cuchillos\./);
        await page.locator('#ai-copy').click();
        await expect(page.locator('#ai-hint')).toHaveText('Copiado. Ahora pégalo en Gemini o ChatGPT.');
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('una tienda de cuchillos');
        for (const id of ['#ai-copy', '#ai-close', '#ai-idea']) expect((await page.locator(id).boundingBox()).height).toBeGreaterThanOrEqual(44);
        const box = await sheet.boundingBox();
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
        await expect(button).toBeFocused();
        await button.click();
        await expect(sheet).toBeVisible();
        await page.goBack(); // Back closes the sheet, it does not leave the guide
        await expect(sheet).toBeHidden();
        await expect(page.locator('#dia21')).toBeVisible();
      });
    });
  }
}

test('Kioto 14 dic keeps the booked museum after a short afternoon in Uji', async ({ page }) => {
  await page.goto('/?city=kyoto#dia14');
  const day = page.locator('#dia14');
  await expect.poll(() => day.evaluate((element) => element.open)).toBe(true);
  const titles = await day.locator('.stop > div > strong').allTextContents();
  expect(titles.indexOf('Tarde a elegir')).toBeLessThan(titles.indexOf('Museo Nintendo'));
  await expect(day.locator('.stop.is-afternoon .afternoon-chip').first()).toContainText('Byōdō-in');
  await expect(day.locator('.stop.is-booked')).toContainText('En la puerta a las 15:50');
});

test('travel days have no afternoon to choose', async ({ page }) => {
  await page.goto('/?city=tokyo#dia18');
  await expect(page.locator('#dia18 .stop')).not.toHaveCount(0);
  await expect(page.locator('#dia18 .stop.is-afternoon')).toHaveCount(0);
  await expect(page.locator('#dia8 .stop.is-afternoon, #dia10 .stop.is-afternoon')).toHaveCount(0);
});

for (const [width, height] of [[320, 640], [320, 568], [390, 844]]) {
  test(`at ${width}×${height} «Copiar texto» is inside the screen and can be pressed without scrolling`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/?city=tokyo#dia21');
    const button = page.locator('#dia21 .ai-button');
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect(page.locator('#ai-sheet')).toBeVisible();
    await expect(page.locator('#ai-steps')).toBeVisible(); // the tallest state: the 1·2·3 steps are still shown
    const copy = page.locator('#ai-copy');
    const box = await copy.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const onTop = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('#ai-copy') !== null, [box.x + box.width / 2, box.y + box.height / 2]);
    expect(onTop).toBe(true); // nothing covers it
    expect((await page.locator('#ai-prompt').boundingBox()).height).toBeGreaterThanOrEqual(90); // the text is still readable
    await copy.click();
    await expect(page.locator('#ai-hint')).toHaveText('Copiado. Ahora pégalo en Gemini o ChatGPT.');
  });
}

test.describe('the «Copiar» button next to the text', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  const open = async (page) => {
    await page.goto('/?city=tokyo#dia21');
    const button = page.locator('#dia21 .ai-button');
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect(page.locator('#ai-sheet')).toBeVisible();
  };
  const FAILED = 'No se ha podido copiar';

  test('is on screen right above the text and copies it in one tap, saying «Copiado»', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page);
    const top = page.locator('#ai-copy-top');
    const box = await top.boundingBox();
    const text = await page.locator('#ai-prompt').boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(text.y + 1); // just above the text
    expect(box.height).toBeGreaterThanOrEqual(44);
    await top.click();
    await expect(top).toHaveText('Copiado ✓');
    await expect(page.locator('#ai-copy')).toHaveText('Copiado ✓');
    await expect(page.locator('#ai-hint')).toHaveText('Copiado. Ahora pégalo en Gemini o ChatGPT.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('#ai-prompt').inputValue());
    await expect(top).toHaveText('Copiar', { timeout: 5_000 });
  });

  test('when the Clipboard API is refused (as iOS sometimes does) it copies the selected text and never says it failed', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('NotAllowedError')) }, configurable: true });
      const original = document.execCommand.bind(document);
      document.execCommand = (command, ...rest) => { if (command === 'copy') { window.__copied = document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd); return true; } return original(command, ...rest); };
    });
    await open(page);
    await page.locator('#ai-copy-top').click();
    await expect(page.locator('#ai-hint')).toHaveText('Copiado. Ahora pégalo en Gemini o ChatGPT.');
    await expect(page.locator('#ai-hint')).not.toContainText(FAILED);
    expect(await page.evaluate(() => window.__copied)).toBe(await page.locator('#ai-prompt').inputValue()); // the whole text, not a part
    expect(await page.locator('#ai-prompt').evaluate((field) => field.readOnly)).toBe(false); // still editable afterwards
  });

  test('only when every way fails it says so, with the text left selected', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      document.execCommand = () => false;
    });
    await open(page);
    await page.locator('#ai-copy').click();
    await expect(page.locator('#ai-hint')).toContainText(FAILED);
    await expect(page.locator('#ai-copy-top')).toHaveText('Copiar');
  });
});
