import { test, expect } from '@playwright/test';

const CODE = 'ABCDEFGH23';
const CONFIG = "export const AUTH_CONFIG = { enabled: true, domain: 'test.eu.auth0.com', clientId: 'test-client' };";
const FAKE_SDK = `
export class Auth0Client {
  async isAuthenticated() { return Boolean(localStorage.getItem('fake-session')); }
  async getUser() { return JSON.parse(localStorage.getItem('fake-session') || 'null'); }
  async getIdTokenClaims() { return { __raw: 'fake-id-token' }; }
  async getTokenSilently() { return 'fake-token'; }
}`;

/** The Worker, faked: what was sent is kept so the test can look at it. */
async function fakeWorker(page, { list = { name: 'Compras en Akiba', items: ['Matcha', 'Palillos'] }, status = 200 } = {}) {
  const calls = [];
  await page.route('https://japon-listas.garridovic.workers.dev/**', (route) => {
    const request = route.request();
    calls.push({ method: request.method(), url: request.url(), auth: request.headers().authorization, body: request.postData() });
    const json = (body, code = 200) => route.fulfill({ status: code, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (request.method() === 'POST') return json({ code: CODE, expires: Date.now() + 30 * 86400000 }, 201);
    if (request.method() === 'DELETE') return json({ ok: true });
    return status === 200 ? json(list) : json({ error: 'not found' }, status);
  });
  return calls;
}
async function account(page, { signedIn }) {
  await page.route('**/assets/auth-config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: CONFIG }));
  await page.route('**/assets/vendor/auth0-spa-js.production.esm.js', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_SDK }));
  await page.route('https://test.eu.auth0.com/api/v2/**', (route) => route.fulfill({ contentType: 'application/json', body: '{"user_metadata":{}}' }));
  if (signedIn) await page.addInitScript(() => localStorage.setItem('fake-session', JSON.stringify({ sub: 'u|1', name: 'Alex' })));
}
const sheet = (page) => page.locator('#list-sheet');
const openMenu = async (page, id) => {
  await page.locator(`#checklist-groups details[data-group="${id}"]`).evaluate((el) => { el.open = true; });
  await page.locator(`.checklist-block[data-list-id="${id}"] .checklist-more`).click();
};
const shareTap = async (page, id) => {
  await openMenu(page, id);
  await sheet(page).getByRole('button', { name: 'Compartir enlace' }).click();
};
/** A clipboard that keeps what it is given, whichever way (a promised ClipboardItem or writeText), or refuses. */
const fakeClipboard = (page, { works = true } = {}) => page.addInitScript((ok) => {
  const refuse = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  Object.defineProperty(navigator, 'clipboard', { value: {
    write: ok ? async ([item]) => { window.__copied = await (await item.getType('text/plain')).text(); } : refuse,
    writeText: ok ? async (text) => { window.__copied = text; } : refuse
  } });
}, works);
const copied = (page) => page.evaluate(() => window.__copied);
const LINK = new RegExp(`\\?view=viaje&lista=${CODE}$`);
const touchSizes = (page) => sheet(page).evaluate((el) => [...el.querySelectorAll('button, select, textarea, input[type="text"], label.share-check')]
  .filter((node) => node.checkVisibility())
  .map((node) => ({ name: node.textContent.trim() || node.tagName, height: Math.round(node.getBoundingClientRect().height), font: node.matches('select, textarea, input') ? parseFloat(getComputedStyle(node).fontSize) : 16 }))
  .filter((node) => node.height < 48 || node.font < 16));

for (const { width, height, colorScheme } of [{ width: 440, height: 956, colorScheme: 'light' }, { width: 320, height: 640, colorScheme: 'dark' }]) {
  test.describe(`share and paste lists · ${width} px ${colorScheme}`, () => {
    test.use({ viewport: { width, height }, colorScheme, hasTouch: true, isMobile: true });

    test('paste: preview, new list, ticks kept, undo', async ({ page }) => {
      await page.goto('/?view=viaje');
      await page.getByRole('button', { name: 'Pegar lista' }).click();
      await expect(sheet(page).getByRole('textbox', { name: 'Texto o enlace de la lista' })).toBeFocused();
      await sheet(page).getByRole('textbox', { name: 'Texto o enlace de la lista' }).fill('☐ Adaptador\n- [x] Cargador\nAdaptador');
      await expect(sheet(page).getByRole('status')).toHaveText('1 repetida');
      await sheet(page).getByRole('button', { name: 'Añadir 2 cosas' }).click();
      await expect(sheet(page).getByRole('alert')).toHaveText('Ponle un nombre a la lista.');
      await sheet(page).getByRole('textbox', { name: 'Nombre de la lista' }).fill('Mis cosas');
      await expect(sheet(page).locator('.share-mode legend')).toHaveText('Ya tienes «Mis cosas»');
      await sheet(page).getByRole('textbox', { name: 'Nombre de la lista' }).fill('De mamá');
      await expect(sheet(page).locator('.share-mode')).toBeHidden();
      expect(await touchSizes(page)).toEqual([]);
      await sheet(page).getByRole('button', { name: 'Añadir 2 cosas' }).click();
      await expect(sheet(page)).toBeHidden();
      const block = page.locator('.checklist-block', { hasText: 'De mamá' });
      await expect(block.locator('.checklist-item')).toHaveCount(2);
      await expect(block.getByRole('checkbox', { name: 'Cargador' })).toBeChecked();
      await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
      await expect(block).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test('opening a shared link shows a preview and adds only when asked; the address is cleaned', async ({ page }) => {
      const calls = await fakeWorker(page);
      await page.goto(`/?view=viaje&lista=${CODE}`);
      await expect(sheet(page).locator('.share-preview li')).toHaveText(['Matcha', 'Palillos']);
      expect(page.url()).not.toContain('lista=');
      expect(calls[0].auth).toBeUndefined();
      await expect(page.locator('.checklist-block', { hasText: 'Compras en Akiba' })).toHaveCount(0);
      expect(await touchSizes(page)).toEqual([]);
      await sheet(page).getByRole('button', { name: 'Añadir 2 cosas' }).click();
      await expect(page.locator('.checklist-block', { hasText: 'Compras en Akiba' }).locator('.checklist-item')).toHaveCount(2);
    });

    test('same name: add only what is missing keeping ticks, or reset the list; both can be undone', async ({ page }) => {
      await fakeWorker(page, { list: { name: 'mis cosas', items: ['Matcha', 'Gorra'] } });
      await page.goto('/?view=viaje');
      const mine = page.locator('#checklist-groups details[data-group="mis"]');
      await mine.evaluate((el) => { el.open = true; });
      for (const text of ['Gorra', 'Cámara']) {
        await mine.locator('.checklist-form input').fill(text);
        await mine.getByRole('button', { name: 'Añadir' }).click();
      }
      await mine.getByRole('checkbox', { name: 'Gorra' }).check();
      const rows = mine.locator('.checklist-item label span');

      await page.goto(`/?view=viaje&lista=${CODE}`);
      await expect(sheet(page).locator('.share-mode legend')).toHaveText('Ya tienes «Mis cosas»');
      await expect(sheet(page).getByRole('radio', { name: /Añadir solo lo nuevo/ })).toBeChecked();
      expect(await touchSizes(page)).toEqual([]);
      await sheet(page).getByRole('button', { name: 'Añadir 1 cosa' }).click();
      await mine.evaluate((el) => { el.open = true; });
      await expect(rows).toHaveText(['Gorra', 'Cámara', 'Matcha']);
      await expect(mine.getByRole('checkbox', { name: 'Gorra' })).toBeChecked();

      await page.goto(`/?view=viaje&lista=${CODE}`);
      await expect(sheet(page).getByRole('radio', { name: /Restablecer la lista/ })).toHaveAccessibleName(/y se quita 1\./);
      await sheet(page).getByRole('radio', { name: /Restablecer la lista/ }).check();
      await sheet(page).getByRole('button', { name: 'Restablecer la lista' }).click();
      await mine.evaluate((el) => { el.open = true; });
      await expect(rows).toHaveText(['Matcha', 'Gorra']);
      await expect(mine.getByRole('checkbox', { name: 'Gorra' })).not.toBeChecked();
      await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
      await expect(rows).toHaveText(['Gorra', 'Cámara', 'Matcha']);
      await expect(mine.getByRole('checkbox', { name: 'Gorra' })).toBeChecked();
    });

    test('one tap creates the link and copies it; unchanged lists reuse it; it can be withdrawn from the menu', async ({ page }) => {
      await fakeClipboard(page);
      await account(page, { signedIn: true });
      const calls = await fakeWorker(page);
      await page.goto('/?view=viaje');
      await openMenu(page, 'mochila');
      await expect(sheet(page).getByRole('button', { name: 'Dejar de compartir' })).toHaveCount(0);
      expect(await touchSizes(page)).toEqual([]);
      await sheet(page).getByRole('button', { name: 'Compartir enlace' }).click();
      await expect(page.locator('.toast').last()).toContainText('Enlace copiado');
      await expect(sheet(page)).toBeHidden();
      expect(await copied(page)).toMatch(LINK);
      expect(calls[0].auth).toBe('Bearer fake-id-token');
      expect(Object.keys(JSON.parse(calls[0].body))).toEqual(['name', 'items']);

      await page.evaluate(() => { window.__copied = ''; });
      await shareTap(page, 'mochila');
      await expect.poll(() => copied(page)).toMatch(LINK);
      expect(calls).toHaveLength(1); // nothing changed: the same link, nothing uploaded again

      await openMenu(page, 'mochila');
      await sheet(page).getByRole('button', { name: 'Dejar de compartir' }).click();
      await expect(page.locator('.toast').last()).toContainText('Has dejado de compartir');
      expect(calls.at(-1)).toMatchObject({ method: 'DELETE' });
      await openMenu(page, 'mochila');
      await expect(sheet(page).getByRole('button', { name: 'Dejar de compartir' })).toHaveCount(0);
    });

    test('when copying is refused the link is shown to copy or send by hand', async ({ page }) => {
      await fakeClipboard(page, { works: false });
      await account(page, { signedIn: true });
      await fakeWorker(page);
      await page.goto('/?view=viaje');
      await shareTap(page, 'mochila');
      await expect(sheet(page).getByRole('textbox', { name: 'Enlace de la lista' })).toHaveValue(LINK);
      expect(await touchSizes(page)).toEqual([]);
    });

    test('a list that looks like it has a PIN asks before uploading it', async ({ page }) => {
      await fakeClipboard(page);
      await account(page, { signedIn: true });
      const calls = await fakeWorker(page);
      await page.goto('/?view=viaje');
      const mine = page.locator('#checklist-groups details[data-group="mis"]');
      await mine.evaluate((el) => { el.open = true; });
      await mine.locator('.checklist-form input').fill('PIN del hotel 4821');
      await mine.getByRole('button', { name: 'Añadir' }).click();
      await shareTap(page, 'mis');
      await expect(sheet(page)).toContainText('Parece que hay un PIN');
      expect(calls).toHaveLength(0);
      await sheet(page).getByRole('button', { name: 'Compartir de todos modos' }).click();
      await expect(page.locator('.toast').last()).toContainText('Enlace copiado');
      expect(calls).toHaveLength(1);
    });
  });
}

test('without a session the link asks to sign in and nothing is uploaded; a pasted dead link says so', async ({ page }) => {
  await account(page, { signedIn: false });
  const calls = await fakeWorker(page, { status: 404 });
  await page.goto('/?view=viaje');
  await shareTap(page, 'mochila');
  await expect(sheet(page).getByRole('button', { name: 'Entrar con Google' })).toBeVisible();
  expect(calls).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toBeHidden();
  await page.getByRole('button', { name: 'Pegar lista' }).click();
  await sheet(page).getByRole('textbox').first().fill(`Mira https://garridovic.github.io/Japan-trip-2026/?view=viaje&lista=${CODE}`);
  await sheet(page).getByRole('button', { name: 'Ver la lista del enlace' }).click();
  await expect(sheet(page).getByRole('alert')).toContainText('No se encuentra esa lista');
});

// Playwright runs Chromium, which honours the height anyway: `appearance: none` is what makes WebKit honour it too.
test('the list selectors are 48 px tall and not drawn by the system', async ({ page }) => {
  const looks = [];
  const check = async (select) => {
    await expect(select).toHaveCSS('appearance', 'none');
    const look = await select.evaluate((el) => { const s = getComputedStyle(el); return { arrow: s.backgroundImage, position: s.backgroundPosition, padding: s.paddingRight, font: s.fontSize, weight: s.fontWeight, radius: s.borderRadius }; });
    expect(look.arrow).toContain('linear-gradient'); // the arrow is not erased by a later `background` shorthand
    expect(look.font).toBe('16px');
    looks.push(look);
    expect((await select.boundingBox()).height).toBeGreaterThanOrEqual(48);
  };
  await page.goto('/?view=viaje');
  await page.getByRole('button', { name: 'Pegar lista' }).click();
  await sheet(page).getByRole('textbox', { name: 'Texto o enlace de la lista' }).fill('Uno');
  await check(sheet(page).getByRole('combobox'));
  await page.keyboard.press('Escape');
  await page.locator('#checklist-groups details[data-group="documentos"]').evaluate((el) => { el.open = true; });
  const row = page.locator('.checklist-item[data-item-id="pasaporte"]');
  await row.locator('.checklist-action.is-edit').focus();
  await page.keyboard.press('Enter');
  await check(page.locator('.checklist-move select'));
  expect(looks[1]).toEqual(looks[0]);
  expect((await page.locator('.checklist-move > span').boundingBox()).height).toBeLessThan(30); // «Lista» on one line
});
