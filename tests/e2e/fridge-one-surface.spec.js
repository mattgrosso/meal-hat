const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The fridge is one screen now. Until 2026-11-30 anything 900px or wider got
// the kitchen wall display: a black page of countdown cards, built for a
// tablet nobody uses any more. A laptop has to get the same meal-hat page a
// phone does.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE_KEY = 'onesurfacetestfridgekey0000000001';

for (const [name, width, height] of [['phone', 402, 850], ['laptop', 1280, 800]]) {
  test(`the fridge is the same page on a ${name}`, async ({ page, request }) => {
    await page.setViewportSize({ width, height });
    await setupAuthAndDisableTutorial(page);
    await navigateDirectly(page, '/');
    await page.waitForSelector('.drawn-meals-schedule', { timeout: 15000 });
    const soon = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    await request.put(`${DB}/fridge/${FRIDGE_KEY}/timers/milk.json${NS}`, { headers: OWNER, data: { title: 'Milk', expiryDate: soon, quantity: 0.75 } });
    await request.put(`${DB}/${HAT}/fridgeKey.json${NS}`, { headers: OWNER, data: JSON.stringify(FRIDGE_KEY) });

    await navigateDirectly(page, '/fridge');
    await expect(page.getByRole('button', { name: 'Scan a receipt' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Add by hand' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Pair a wall display/ })).toHaveCount(0);
    await expect(page.locator('.timers-grid, .timer-card, .wall-stamp')).toHaveCount(0);
    // A white meal-hat page, not the wall's black one.
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.fridge-app')).backgroundColor)).toBe('rgb(255, 255, 255)');
    expect(await page.evaluate(() => document.body.classList.contains('fridge-active'))).toBe(false);
    await page.screenshot({ path: `test-results/fridge-${name}.png`, fullPage: true });

    // A sheet still opens and is readable.
    await page.getByRole('button', { name: 'Add by hand' }).click();
    await expect(page.locator('.modal-content')).toBeVisible();
    await page.screenshot({ path: `test-results/fridge-${name}-add.png` });
  });
}
