const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The runway card on the home screen (Matt, 2026-12-16: "a quick way for me
// to see how long of a runway we have before I need to go shopping").
//
// Seeded after the app has created the hat, like the other schedule specs.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const KEY = 'runwayrunwayrunwayrunwayrunway12';
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

test('the home screen says how many dinners are in the house and when to shop', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.drawn-meals-schedule', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  await put(`${HAT}/grocery-catalog/rw-shells`, { id: 'rw-shells', name: 'Runway Shells' });
  await put(`${HAT}/grocery-catalog/rw-cheddar`, { id: 'rw-cheddar', name: 'Runway Cheddar' });
  await put(`${HAT}/grocery-catalog/rw-ricotta`, { id: 'rw-ricotta', name: 'Runway Ricotta' });
  await put(`${HAT}/meals/rw-a`, { id: 'rw-a', name: 'Runway shells and cheese', minDaysBetween: 7, ingredients: [{ groceryItemId: 'rw-shells', quantity: 1 }, { groceryItemId: 'rw-cheddar', quantity: 1 }] });
  await put(`${HAT}/meals/rw-b`, { id: 'rw-b', name: 'Runway baked shells', minDaysBetween: 7, ingredients: [{ groceryItemId: 'rw-shells', quantity: 1 }, { groceryItemId: 'rw-ricotta', quantity: 1 }] });
  await put(`fridge/${KEY}/templates/rw`, { title: 'Runway Shells', days: 300 });
  await put(`fridge/${KEY}/timers/t1`, { title: 'Runway Shells', expiryDate: inDays(300), quantity: 2 });
  await put(`fridge/${KEY}/timers/t2`, { title: 'Runway Cheddar', expiryDate: inDays(10) });
  await put(`${HAT}/fridgeKey`, JSON.stringify(KEY));

  await page.reload();
  const card = page.getByTestId('runway');
  await expect(card).toBeVisible({ timeout: 15000 });
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});
  await expect(card.locator('.runway__count')).toHaveText('1');
  await expect(card.locator('.runway__headline')).toHaveText('1 dinner in the house, through today.');
  await expect(card.locator('.runway__shop')).toHaveText('Shop by tomorrow.');
  await expect(page.getByTestId('tonight-link')).toBeVisible();

  await card.locator('.runway__head').click();
  await expect(card).toContainText('Runway shells and cheese');
  await expect(card).toContainText('One thing short');
  await expect(card).toContainText('needs runway ricotta');

  // Nothing wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/runway-home.png' });
});
