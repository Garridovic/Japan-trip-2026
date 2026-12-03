import { test, expect } from '@playwright/test';

test.describe('checklist in Viaje', () => {
  test('shows the base list with progress; checking an item persists after reload', async ({ page }) => {
    await page.goto('/?view=viaje');
    await expect(page.locator('#checklist h2')).toHaveText('Checklist del viaje');
    await expect(page.locator('#checklist-count')).toHaveText(/^0 de \d+ listos$/);
    await page.locator('#checklist-groups details[data-group="documentos"]').evaluate((el) => { el.open = true; });
    await page.getByRole('checkbox', { name: 'Pasaporte en vigor' }).check();
    await expect(page.locator('#checklist-count')).toHaveText(/^1 de \d+ listos$/);
    await expect(page.locator('.checklist-item[data-item-id="pasaporte"]')).toHaveClass(/is-done/);
    await page.reload();
    await page.locator('#checklist-groups details[data-group="documentos"]').evaluate((el) => { el.open = true; });
    await expect(page.getByRole('checkbox', { name: 'Pasaporte en vigor' })).toBeChecked();
  });

  test('the user can add their own item, tick it, and remove it', async ({ page }) => {
    await page.goto('/?view=viaje');
    await page.locator('#checklist-input').fill('Cámara de fotos');
    await page.locator('#checklist-form button').click();
    const mine = page.locator('.checklist-item', { hasText: 'Cámara de fotos' });
    await expect(mine).toBeVisible();
    await mine.getByRole('checkbox').check();
    await expect(page.locator('#checklist-count')).toHaveText(/^1 de \d+ listos$/);
    await page.reload();
    await page.locator('#checklist-groups details[data-group="mis"]').evaluate((el) => { el.open = true; });
    await expect(page.locator('.checklist-item', { hasText: 'Cámara de fotos' })).toBeVisible();
    const row = page.locator('.checklist-item', { hasText: 'Cámara de fotos' });
    // After a reload the old scroll position can come back late and leave the row under the fixed header,
    // where the mouse would hit the header: bring it to the middle and swipe again until it opens.
    await expect(async () => {
      await row.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const box = await row.boundingBox();
      await page.mouse.move(box.x + 60, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 220, box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect(row).toHaveClass(/is-open/, { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await row.getByRole('button', { name: /Borrar/ }).click();
    await expect(page.locator('.checklist-item', { hasText: 'Cámara de fotos' })).toHaveCount(0);
  });

  test('it also stores through the single user-data layer and is exposed for a future sync', async ({ page }) => {
    await page.goto('/?view=viaje');
    await page.locator('#checklist-groups details[data-group="documentos"]').evaluate((el) => { el.open = true; });
    await page.getByRole('checkbox', { name: 'Pasaporte en vigor' }).check();
    const snapshot = await page.evaluate(() => window.japanTripUserData.snapshot());
    expect(Object.keys(snapshot.data)).toContain('checklist-v1');
    expect(JSON.parse(snapshot.data['checklist-v1']).checked).toContain('pasaporte');
  });

  test('a connected backend receives changes and can restore data before the app starts', async ({ page }) => {
    await page.addInitScript(() => {
      window.__saved = [];
      const wait = setInterval(() => {
        if (!window.japanTripUserData) return;
        clearInterval(wait);
        window.japanTripUserData.connect({
          load: async () => ({ updatedAt: 1, data: { 'visited-v1': JSON.stringify({ kyoto: ['nishiki'] }), 'checklist-v1': JSON.stringify({ checked: ['cargador'], custom: [], removed: [] }) } }),
          save: async (snapshot) => { window.__saved.push(snapshot); }
        });
      }, 1);
    });
    await page.goto('/?view=viaje');
    await page.locator('#checklist-groups details[data-group="maleta"]').evaluate((el) => { el.open = true; });
    await expect(page.getByRole('checkbox', { name: 'Cargador del móvil' })).toBeChecked();
    await page.getByRole('checkbox', { name: 'Adaptador de enchufe' }).check();
    await expect.poll(() => page.evaluate(() => window.__saved.length)).toBeGreaterThan(0);
  });
});

const addOwn = async (page, ...texts) => {
  await page.goto('/?view=viaje');
  for (const text of texts) {
    await page.locator('#checklist-input').fill(text);
    await page.locator('#checklist-form button').click();
  }
  await page.locator('details[data-group="mis"]').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
};
const ownTexts = (page) => page.locator('#checklist-groups details[data-group="mis"] .checklist-item label span');
const own = (page, text) => page.locator('.checklist-item.is-custom', { hasText: text });

/** A real finger (touch events through the browser), so scrolling and pointer cancelling behave as on a phone. */
async function finger(page, from, to, { holdMs = 0 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  await send('touchStart', from);
  if (holdMs) await page.waitForTimeout(holdMs);
  for (let step = 1; step <= 10; step += 1) await send('touchMove', { x: from.x + ((to.x - from.x) * step) / 10, y: from.y + ((to.y - from.y) * step) / 10 });
  await send('touchEnd');
  await cdp.detach();
}
const middle = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + 80, y: box.y + box.height / 2 }; };
const swipe = async (page, text, dx = 200) => { const at = await middle(own(page, text)); await finger(page, at, { x: at.x + dx, y: at.y }); };

// 440×956 is the iPhone 17 Pro Max; 320×640 is the smallest phone the app supports.
for (const { width, height, colorScheme } of [{ width: 440, height: 956, colorScheme: 'light' }, { width: 320, height: 640, colorScheme: 'dark' }]) {
  test.describe(`own items: swipe and drag · ${width} px ${colorScheme}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme });

    test('a row shows no buttons until swiped right; swiping never ticks it', async ({ page }) => {
      await addOwn(page, 'Cámara', 'Gorra');
      await expect(own(page, 'Cámara').locator('.checklist-actions')).toHaveCSS('opacity', '0');
      expect((await own(page, 'Cámara').boundingBox()).height).toBeLessThanOrEqual(52);
      await swipe(page, 'Cámara');
      await expect(own(page, 'Cámara')).toHaveClass(/is-open/);
      await expect(own(page, 'Cámara').getByRole('checkbox')).not.toBeChecked();
      for (const button of await own(page, 'Cámara').locator('.checklist-action').all()) {
        const box = await button.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      await swipe(page, 'Gorra');
      await expect(own(page, 'Cámara')).not.toHaveClass(/is-open/); // one at a time
      await own(page, 'Gorra').locator('.checklist-front').click({ position: { x: 20, y: 20 } });
      await expect(own(page, 'Gorra')).not.toHaveClass(/is-open/);
      await expect(own(page, 'Gorra').getByRole('checkbox')).not.toBeChecked();
      await own(page, 'Gorra').getByText('Gorra', { exact: true }).tap();
      await expect(own(page, 'Gorra').getByRole('checkbox')).toBeChecked();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });

    test('«Editar» changes the text, with Cancel and errors, and keeps it after reload', async ({ page }) => {
      await addOwn(page, 'Cámara', 'Gorra');
      await swipe(page, 'Cámara');
      await page.getByRole('button', { name: 'Editar «Cámara»' }).click();
      const field = page.getByRole('textbox', { name: 'Nuevo texto para «Cámara»' });
      await expect(field).toBeFocused();
      expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      await field.fill('gorra');
      await field.press('Enter');
      await expect(page.getByRole('alert')).toHaveText('Ya tienes otra cosa con ese texto.');
      await page.getByRole('button', { name: 'Cancelar' }).click();
      await expect(ownTexts(page)).toHaveText(['Cámara', 'Gorra']);
      await swipe(page, 'Cámara');
      await page.getByRole('button', { name: 'Editar «Cámara»' }).click();
      await page.getByRole('textbox', { name: 'Nuevo texto para «Cámara»' }).fill('Cámara y batería');
      await page.getByRole('button', { name: 'Guardar' }).click();
      await page.reload();
      await page.locator('#checklist-groups details[data-group="mis"]').evaluate((el) => { el.open = true; });
      await expect(ownTexts(page)).toHaveText(['Cámara y batería', 'Gorra']);
    });

    test('«Borrar» offers «Deshacer», which brings back the place and the tick', async ({ page }) => {
      await addOwn(page, 'Uno', 'Dos', 'Tres');
      await own(page, 'Dos').getByRole('checkbox').check();
      await swipe(page, 'Dos');
      await page.getByRole('button', { name: 'Borrar «Dos»' }).click();
      await expect(ownTexts(page)).toHaveText(['Uno', 'Tres']);
      await page.locator('.toast', { hasText: 'Borrado «Dos»' }).getByRole('button', { name: 'Deshacer' }).click();
      await expect(ownTexts(page)).toHaveText(['Uno', 'Dos', 'Tres']);
      await expect(own(page, 'Dos').getByRole('checkbox')).toBeChecked();
    });

    test('a quick vertical swipe over a row only scrolls the page', async ({ page }) => {
      await addOwn(page, 'Uno', 'Dos', 'Tres');
      const before = await page.evaluate(() => scrollY);
      const start = await middle(own(page, 'Tres'));
      await finger(page, start, { x: start.x, y: start.y - 150 });
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
      await expect(ownTexts(page)).toHaveText(['Uno', 'Dos', 'Tres']);
    });

    test('press and hold, then drag, reorders without scrolling or ticking', async ({ page }) => {
      await addOwn(page, 'Uno', 'Dos', 'Tres');
      const from = await middle(own(page, 'Tres'));
      const to = await middle(own(page, 'Uno'));
      await finger(page, from, { x: from.x, y: to.y - 10 }, { holdMs: 500 });
      await expect(ownTexts(page)).toHaveText(['Tres', 'Uno', 'Dos']);
      await expect(own(page, 'Tres').getByRole('checkbox')).not.toBeChecked();
      await page.reload();
      await page.locator('#checklist-groups details[data-group="mis"]').evaluate((el) => { el.open = true; });
      await expect(ownTexts(page)).toHaveText(['Tres', 'Uno', 'Dos']);
    });

    test('with a keyboard: Alt and arrows move, and focusing a button shows it', async ({ page }) => {
      await addOwn(page, 'Uno', 'Dos');
      await own(page, 'Uno').getByRole('checkbox').press('Alt+ArrowDown');
      await expect(ownTexts(page)).toHaveText(['Dos', 'Uno']);
      await expect(own(page, 'Uno').getByRole('checkbox')).toBeFocused();
      await page.getByRole('button', { name: 'Editar «Uno»' }).focus();
      await expect(own(page, 'Uno')).toHaveClass(/is-open/);
    });
  });
}
