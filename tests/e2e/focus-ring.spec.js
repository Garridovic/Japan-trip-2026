import { test, expect } from '@playwright/test';
import { mockWeather } from './helpers.js';

// The focus ring replaces the blue one of Safari/WebKit, and the bottom bar steps aside while typing.
// Chromium paints and has no on-screen keyboard: how iOS draws both can only be checked on the phone.
const openList = async (page, id) => {
  await page.goto('/?view=viaje');
  await expect(page.locator('#hero-title')).not.toHaveText('…');
  await page.locator(`#checklist-groups details[data-group="${id}"]`).evaluate((el) => { el.open = true; });
  return page.locator(`#checklist-groups details[data-group="${id}"] .checklist-form input`);
};

const ring = (locator) => locator.evaluate((el) => {
  const style = getComputedStyle(el);
  const probe = Object.assign(el.ownerDocument.body.appendChild(el.ownerDocument.createElement('i')), { style: 'color: var(--accent)' });
  const accent = getComputedStyle(probe).color;
  probe.remove();
  return { style: style.outlineStyle, accent: style.outlineColor === accent, width: style.outlineWidth, offset: style.outlineOffset, size: parseFloat(style.fontSize), height: el.getBoundingClientRect().height };
});

/** Controls of the screen whose ring is the browser's, or is cut by a box with overflow. */
const badRings = (page) => page.evaluate(() => {
  const bad = [];
  for (const el of document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')) {
    if (!el.checkVisibility({ visibilityProperty: true }) || el.disabled || el.matches('.map-search-field input, #currency-input')) continue;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    el.focus({ focusVisible: true });
    if (document.activeElement !== el) continue;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const name = `${el.tagName.toLowerCase()}#${el.id}.${el.className}`;
    if (style.outlineStyle !== 'solid') { bad.push(`${style.outlineStyle}: ${name}`); continue; }
    if (box.width < 2) continue;
    const grow = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const frame = getComputedStyle(parent);
      if (frame.overflowX === 'visible' && frame.overflowY === 'visible') continue;
      const edge = parent.getBoundingClientRect();
      if (Math.max(edge.left - box.left, edge.top - box.top, box.right - edge.right, box.bottom - edge.bottom) + grow > 0.8) bad.push(`cut: ${name}`);
      if (frame.position === 'fixed') break;
    }
  }
  return [...new Set(bad)];
});

for (const colorScheme of ['light', 'dark']) {
  test.describe(`focus ring and keyboard, ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme });

    test.beforeEach(async ({ page }) => { await mockWeather(page); });

    test('«Añadir algo…» and the rename field take an inner red ring that keeps their size', async ({ page }) => {
      const input = await openList(page, 'mis');
      await input.tap();
      expect(await ring(input)).toMatchObject({ style: 'solid', accent: true, width: '2px', offset: '-2px' });
      expect((await ring(input)).size).toBeGreaterThanOrEqual(16);
      expect((await ring(input)).height).toBeGreaterThanOrEqual(48);
    });

    test('search fields, the stamp form and the AI idea take the same ring; map search and converter ring their box', async ({ page }) => {
      for (const [url, id] of [['/?view=frases', '#phrases-search'], ['/?view=platos', '#dishes-search']]) {
        await page.goto(url);
        await expect(page.locator('#hero-title')).not.toHaveText('…');
        await page.locator(id).tap();
        expect(await ring(page.locator(id)), id).toMatchObject({ style: 'solid', accent: true, offset: '-2px' });
      }
      await page.goto('/?city=tokyo#dia21');
      await page.locator('#dia21 .ai-button').click();
      await page.locator('#ai-idea').tap();
      expect(await ring(page.locator('#ai-idea'))).toMatchObject({ style: 'solid', accent: true, offset: '-2px' });
      await page.goto('/?view=mapa');
      await page.locator('#map-search-input').tap();
      await expect(page.locator('.map-search-field')).not.toHaveCSS('box-shadow', 'none');
      await expect(page.locator('#map-search-input')).toHaveCSS('outline-style', 'none');
    });

    test('no control shows the browser ring or has it cut off', async ({ page }) => {
      for (const url of ['/?view=viaje', '/?view=frases', '/?view=platos', '/?view=mapa', '/?city=tokyo']) {
        await page.goto(url);
        await expect(page.locator('#hero-title')).not.toHaveText('…');
        await page.evaluate(() => document.querySelectorAll('details:not(.collapsible-filters)').forEach((d) => { d.open = true; }));
        await page.waitForTimeout(300);
        await page.keyboard.press('Shift'); // focus() then counts as keyboard focus
        expect(await badRings(page), url).toEqual([]);
      }
    });

    test('the rings of the weather strip and its sheet, which scroll sideways, are whole', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-12-09T10:00:00+09:00'));
      await page.goto('/?city=kyoto');
      await expect(page.locator('button.wd').first()).toBeVisible();
      await page.keyboard.press('Shift');
      expect(await badRings(page)).toEqual([]);
      await page.locator('button.wd').first().click();
      await expect(page.locator('.wchip').first()).toBeVisible();
      await page.keyboard.press('Shift');
      for (const chip of await page.locator('.wchip').all()) {
        await chip.focus();
        await expect(chip).toHaveCSS('outline-offset', '-3px');
      }
    });

    test('the bottom bar hides while typing and comes back, without moving the page', async ({ page }) => {
      const input = await openList(page, 'mis');
      const bar = page.locator('.app-bar');
      await input.tap();
      await expect(bar).toBeHidden();
      const where = () => page.evaluate(() => [Math.round(window.scrollY), document.body.scrollHeight]);
      const typing = await where();
      await input.fill('Linterna frontal');
      await input.press('Enter'); // the form gives the focus back to the field
      await expect(page.locator('.checklist-item', { hasText: 'Linterna frontal' })).toBeVisible();
      await expect(bar).toBeHidden();
      const before = await where();
      await page.evaluate(() => document.activeElement.blur());
      await expect(bar).toBeVisible();
      expect(await where()).toEqual(before);
      expect(typing[1]).toBeLessThanOrEqual(before[1]);
      await page.locator('#checklist-groups details[data-group="mis"] input[type="checkbox"]').first().tap();
      await expect(bar).toBeVisible();
    });
  });
}

test('with a mouse and a real keyboard the bar stays', async ({ page }) => {
  const input = await openList(page, 'mis');
  await input.click();
  await expect(input).toBeFocused();
  await expect(page.locator('.app-bar')).toBeVisible();
});
