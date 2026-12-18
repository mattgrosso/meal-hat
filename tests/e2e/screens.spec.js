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

test('the shopping list: add, aisles, tick, and the details sheet', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/shopping-list');
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  await put(`${HAT}/grocery-catalog/sl-garlic`, { id: 'sl-garlic', name: 'SL Garlic', defaultAisle: 4, defaultUnits: 'head' });
  await expect(page.locator('.shop-status')).toContainText('to buy', { timeout: 15000 });

  // A food the household buys: from the suggestions, into its aisle.
  await page.locator('.shop-add__input').fill('sl gar');
  await page.locator('.shop-suggest button', { hasText: 'SL Garlic' }).click();
  await expect(page.locator('.shop-group', { hasText: 'Aisle 4' }).locator('.shop-item__name')).toHaveText(['SL Garlic']);

  // A brand-new food goes straight on, no questions.
  await page.locator('.shop-add__input').fill('SL Gnocchi');
  await page.locator('.shop-add__go').click();
  await expect(page.locator('.shop-group', { hasText: 'Anywhere in the store' }).locator('.shop-item__name')).toContainText(['SL Gnocchi']);
  await expect(page.locator('.shop-add__input')).toHaveValue('');
  await page.screenshot({ path: 'test-results/shopping.png' });

  // The details: one more, and a new aisle moves the row.
  await page.locator('.shop-item__main', { hasText: 'SL Gnocchi' }).click();
  await page.getByRole('button', { name: 'One more' }).click();
  await expect(page.locator('.shop-edit__stepper strong')).toHaveText('2');
  await page.locator('.shop-edit__field', { hasText: 'Aisle' }).locator('input').fill('7');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.shop-group', { hasText: 'Aisle 7' }).locator('.shop-item__name')).toHaveText(['SL Gnocchi']);
  await expect(page.locator('.shop-group', { hasText: 'Aisle 7' }).locator('.shop-meta__part--qty')).toHaveText('2');

  // Tick: into the cart, and recorded as bought.
  await page.locator('.shop-item', { hasText: 'SL Garlic' }).locator('.shop-item__tick').click();
  await expect(page.locator('summary', { hasText: 'In the cart' })).toContainText('In the cart (1)');
  const rows = Object.values(await read(`${HAT}/shopping-list`) || {});
  expect(rows.find((row) => row.groceryId === 'sl-garlic').purchased).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a dinner you like: add it with how you make it, change it, take it off', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/add-meal');
  const meals = async () => Object.entries(await (await request.get(`${DB}/${HAT}/meals.json${NS}`, { headers: OWNER })).json() || {});
  const name = `SL Pesto ${Date.now()}`;
  await page.locator('#recipe-title').fill(name);
  await page.locator('#ingredient-0-name').fill('SL Pasta');
  await page.locator('#ingredient-0-quantity').fill('1');
  await page.locator('#ingredient-0-units').fill('box');
  await page.getByRole('textbox', { name: /How you make it/ }).fill('Toss with pesto and pasta water.');
  await page.screenshot({ path: 'test-results/add-meal.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Add it' }).click();
  await expect(page).toHaveURL(/#\/likes/);
  await expect(page.getByTestId('likes-list')).toContainText(name);

  let [id, meal] = (await meals()).find(([, m]) => m.name === name);
  expect(meal.how).toBe('Toss with pesto and pasta water.');
  expect(meal.minDaysBetween).toBeUndefined();

  await page.getByTestId('likes-list').getByText(name).click();
  await expect(page.locator('#recipe-title')).toHaveValue(name);
  await expect(page.locator('#ingredient-0-name')).toHaveValue('SL Pasta');
  await page.getByRole('textbox', { name: /How you make it/ }).fill('Lots of parmesan.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/#\/likes/);
  [id, meal] = (await meals()).find(([key]) => key === id);
  expect(meal.how).toBe('Lots of parmesan.');

  await page.getByTestId('likes-list').getByText(name).click();
  await page.getByRole('button', { name: "We don't make this any more" }).click();
  await page.getByRole('button', { name: 'Yes, take it off' }).click();
  await expect(page).toHaveURL(/#\/likes/);
  expect((await meals()).find(([key]) => key === id)).toBeUndefined();
});
