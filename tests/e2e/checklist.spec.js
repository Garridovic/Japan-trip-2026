import { test, expect } from '@playwright/test';

const openList = (page, id) => page.locator(`#checklist-groups details[data-group="${id}"]`).evaluate((el) => { el.open = true; });
const addTo = async (page, id, text) => {
  await openList(page, id);
  const form = page.locator(`#checklist-groups details[data-group="${id}"] .checklist-form`);
  await form.getByRole('textbox').fill(text);
  await form.getByRole('button', { name: 'Añadir' }).click();
};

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
    await addTo(page, 'mis', 'Cámara de fotos');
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
    expect(Object.keys(snapshot.data)).toContain('checklists-v2');
    expect(JSON.parse(snapshot.data['checklists-v2']).done).toContain('pasaporte');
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
    await page.locator('#checklist-groups details[data-group="mochila"]').evaluate((el) => { el.open = true; });
    await expect(page.getByRole('checkbox', { name: 'Cargador del móvil' })).toBeChecked();
    await page.getByRole('checkbox', { name: 'Auriculares' }).check();
    await expect.poll(() => page.evaluate(() => window.__saved.length)).toBeGreaterThan(0);
  });
});

const addOwn = async (page, ...texts) => {
  await page.goto('/?view=viaje');
  for (const text of texts) await addTo(page, 'mis', text);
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
      await expect(page.getByRole('alert')).toHaveText('Esa lista ya tiene una cosa con ese texto.');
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

const OLD = JSON.stringify({ checked: ['pasaporte'], custom: [{ id: 'c1', text: 'Mi cosa de antes', group: 'mis' }], removed: ['seguro'] });
const block = (page, id) => page.locator(`.checklist-block[data-list-id="${id}"]`);
const summary = (page, id) => block(page, id).locator('summary');
const listNames = (page) => page.locator('#checklist-groups summary > span:first-child');
const items = (page, id) => block(page, id).locator('.checklist-item label span');
/** Centres it and waits for the page to stop moving (data above the checklist can still be arriving after a reload). */
const settle = async (locator) => {
  let last = '';
  await expect.poll(async () => {
    const now = await locator.evaluate((el) => { el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return `${Math.round(r.top)}/${Math.round(scrollY)}/${el.getAnimations({ subtree: true }).length}`; });
    const still = now === last;
    last = now;
    return still;
  }, { intervals: [250] }).toBe(true);
};
const swipeOn = async (page, locator) => { await settle(locator); const at = await middle(locator); await finger(page, at, { x: at.x + 200, y: at.y }); };
const FACTORY = ['Documentos y dinero', 'Mochila personal', 'Maleta de cabina', 'Maleta facturada', 'Antes de salir', 'Durante el viaje', 'Mis cosas'];

for (const { width, height, colorScheme } of [{ width: 440, height: 956, colorScheme: 'light' }, { width: 320, height: 640, colorScheme: 'dark' }]) {
  test.describe(`editable lists · ${width} px ${colorScheme}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme });

    test('what was saved before the change is still there', async ({ page }) => {
      await page.addInitScript((old) => { if (!localStorage.getItem('checklists-v2')) localStorage.setItem('checklist-v1', old); }, OLD);
      await page.goto('/?view=viaje');
      await expect(listNames(page)).toHaveText(FACTORY);
      await expect(page.locator('#checklist-count')).toHaveText(/^1 de \d+ listos$/);
      await expect(page.getByRole('checkbox', { name: 'Pasaporte en vigor' })).toBeChecked();
      await expect(items(page, 'documentos')).not.toContainText(['Seguro de viaje y teléfono de asistencia']);
      await openList(page, 'mis');
      await expect(items(page, 'mis')).toHaveText(['Mi cosa de antes']);
      await page.getByRole('button', { name: 'Opciones · 1 eliminado' }).click();
      await page.getByRole('button', { name: 'Recuperar «Seguro de viaje y teléfono de asistencia»' }).click();
      await expect(items(page, 'documentos')).toContainText(['Seguro de viaje y teléfono de asistencia']);
    });

    test('an app item: edit, move to another list, go back to the original', async ({ page }) => {
      await page.goto('/?view=viaje');
      await openList(page, 'antes');
      const row = block(page, 'antes').locator('[data-item-id="sim"]');
      await swipeOn(page, row);
      await row.getByRole('button', { name: /Editar/ }).click();
      const field = page.getByRole('textbox', { name: /Nuevo texto/ });
      await expect(field).toBeFocused();
      expect((await field.boundingBox()).width).toBeGreaterThan((await block(page, 'antes').boundingBox()).width - 40);
      await field.fill('eSIM activada');
      const select = page.getByRole('combobox', { name: 'Lista' });
      expect(await select.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      await select.selectOption('mochila');
      await page.getByRole('button', { name: 'Guardar' }).click();
      await page.reload();
      await openList(page, 'mochila');
      await expect(items(page, 'mochila').last()).toHaveText('eSIM activada');
      const moved = block(page, 'mochila').locator('[data-item-id="sim"]');
      await swipeOn(page, moved);
      await moved.getByRole('button', { name: /Editar/ }).click();
      await page.getByRole('button', { name: 'Volver al original' }).click();
      await openList(page, 'antes');
      await expect(items(page, 'antes').first()).toHaveText('SIM o eSIM contratada');
    });

    test('a list: «⋯» only while open; rename, delete with confirmation, undo, recover and restore', async ({ page }) => {
      await page.goto('/?view=viaje');
      const more = block(page, 'antes').locator('.checklist-more');
      const sheet = page.locator('#list-sheet');
      await expect(more).toBeHidden();
      // A header no longer swipes: sliding it neither shows buttons nor opens the list.
      await swipeOn(page, summary(page, 'antes'));
      await expect(block(page, 'antes').locator('.checklist-actions').first()).toHaveCSS('opacity', '0');
      await expect(block(page, 'antes').locator(':scope > .checklist-actions')).toHaveCount(0);
      await expect(block(page, 'antes').locator('details')).not.toHaveAttribute('open', '');
      await openList(page, 'antes');
      const button = await more.boundingBox();
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(48);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

      await more.click();
      await expect(sheet.getByRole('heading')).toHaveText('Antes de salir');
      for (const option of await sheet.getByRole('button').all()) expect((await option.boundingBox()).height).toBeGreaterThanOrEqual(48);
      await sheet.getByRole('button', { name: 'Renombrar' }).click();
      await expect(sheet).toBeHidden();
      const field = page.getByRole('textbox', { name: 'Nuevo nombre para «Antes de salir»' });
      await expect(field).toBeFocused();
      await field.fill('Pendientes');
      await page.getByRole('button', { name: 'Guardar' }).click();
      await expect(summary(page, 'antes')).toContainText('Pendientes');

      // Cancel, Escape and Back leave the list as it was.
      await more.click();
      await sheet.getByRole('button', { name: 'Borrar lista…' }).click();
      await expect(sheet).toContainText('Se borra la lista con sus 4 cosas.');
      await sheet.getByRole('button', { name: 'Cancelar' }).click();
      await expect(sheet).toBeHidden();
      await expect(more).toBeFocused();
      await more.click();
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await more.click();
      await page.goBack();
      await expect(sheet).toBeHidden();
      await expect(block(page, 'antes')).toHaveCount(1);

      const remove = async () => {
        await more.click();
        await sheet.getByRole('button', { name: 'Borrar lista…' }).click();
        await sheet.getByRole('button', { name: 'Borrar lista y 4 cosas' }).click();
        await expect(block(page, 'antes')).toHaveCount(0);
      };
      await remove();
      await page.locator('.toast', { hasText: 'Borrada la lista' }).getByRole('button', { name: 'Deshacer' }).click();
      await expect(block(page, 'antes')).toHaveCount(1);
      await openList(page, 'antes');
      await remove();
      await page.reload();
      await expect(block(page, 'antes')).toHaveCount(0);
      await page.getByRole('button', { name: /^Opciones/ }).click();
      await page.getByRole('button', { name: 'Recuperar la lista «Pendientes»' }).click();
      page.on('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Restaurar las listas originales' }).click();
      await expect(listNames(page)).toHaveText(FACTORY);
    });

    test('create a list, add to it and keep it after reload', async ({ page }) => {
      await page.goto('/?view=viaje');
      await page.getByRole('button', { name: '+ Nueva lista' }).click();
      const name = page.getByRole('textbox', { name: 'Nombre de la lista nueva' });
      await expect(name).toBeFocused();
      await name.fill('Regalos');
      await name.press('Enter');
      await expect(listNames(page)).toHaveText([...FACTORY, 'Regalos']);
      const added = page.getByRole('textbox', { name: 'Añadir a «Regalos»' });
      await added.fill('Té para casa');
      await added.press('Enter');
      await expect(added).toBeFocused();
      expect(await added.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      await page.reload();
      await expect(listNames(page)).toHaveText([...FACTORY, 'Regalos']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });

    test('press and hold a list header to move it; Alt and arrows do the same', async ({ page }) => {
      await page.goto('/?view=viaje');
      await settle(summary(page, 'cabina'));
      const from = await middle(summary(page, 'cabina'));
      await finger(page, from, { x: from.x, y: from.y - 130 }, { holdMs: 500 });
      const order = await listNames(page).allTextContents();
      expect(order.indexOf('Maleta de cabina')).toBeLessThan(2);
      await expect(block(page, 'cabina').locator('details')).not.toHaveAttribute('open', '');
      await page.reload();
      await expect(listNames(page)).toHaveText(order);
      await summary(page, 'mis').press('Alt+ArrowUp');
      await expect(listNames(page).nth(5)).toHaveText('Mis cosas');
      await expect(summary(page, 'mis')).toBeFocused();
    });
  });
}
