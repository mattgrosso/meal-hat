const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The refresh (2026-12-16): The house and Household, at phone size.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const KEY = 'screensscreensscreensscreens1234';
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

test('the house is what is here, and the household is who is in it', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  await put(`fridge/${KEY}`, {
    templates: { sc: { title: 'SC Milk', days: 7 } },
    timers: { a: { title: 'SC Milk', expiryDate: inDays(5), quantity: 2 }, b: { title: 'SC Rice', expiryDate: inDays(400), shelfStable: true }, c: { title: 'SC Apples', expiryDate: inDays(9) } }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(KEY));

  await page.getByTestId('tab-house').click();
  const list = page.getByTestId('house-list');
  await expect(list.locator('.house-item__name')).toHaveText(['SC Apples', 'SC Milk', 'SC Rice'], { timeout: 15000 });
  await expect(page.getByTestId('house-check')).toContainText('Read out the kitchen');
  await expect(page.locator('text=Pair a wall display')).toHaveCount(0);
  await expect(page.locator('text=idea')).toHaveCount(0);
  await page.locator('.house-search').fill('mil');
  await expect(list.locator('.house-item__name')).toHaveText(['SC Milk']);
  await page.locator('.house-search').fill('');
  await page.screenshot({ path: 'test-results/house.png' });

  // "It's gone" takes the card off and flags the menu for rewriting.
  await list.locator('.house-item', { hasText: 'SC Apples' }).locator('.house-item__drop').click();
  await list.getByRole('button', { name: "It's gone" }).click();
  await expect(list.locator('.house-item__name')).toHaveText(['SC Milk', 'SC Rice']);
  await expect.poll(async () => Boolean(await read(`fridge/${KEY}/menuWanted`)), { timeout: 5000 }).toBe(true);

  await page.locator('.header__household').click();
  await expect(page.getByTestId('household-people')).toContainText('test@example.com');
  await expect(page.getByTestId('household-people')).toContainText('(you)');
  await expect(page.locator('.household-account')).toContainText('test@example.com');
  await page.screenshot({ path: 'test-results/household.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${KEY}`, 'null');
});
