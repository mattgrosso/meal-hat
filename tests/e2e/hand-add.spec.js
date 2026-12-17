const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// "Add by hand" on the fridge: the food and how many, no duration to pick,
// and a food that already has a card is topped up instead of given a second
// one (store/fridge/handAdd.js). Seeded after the app has created the hat,
// for the reason in schedule-row-fits.spec.js.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE_KEY = 'handaddtestfridgekey0000000000001';

test('adding by hand tops up a card and never asks how long', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const get = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const soon = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();

  await put(`fridge/${FRIDGE_KEY}`, null);
  await put(`fridge/${FRIDGE_KEY}/timers/milk-card`, { title: 'Whole Milk', expiryDate: soon, createdAt: '2026-12-01T00:00:00Z' });
  await put(`fridge/${FRIDGE_KEY}/templates/Whole Milk`, { title: 'Whole Milk', days: 10, mean: 10, count: 2, anchor: 10 });
  await put(`${HAT}/fridgeKey`, JSON.stringify(FRIDGE_KEY));

  await navigateDirectly(page, '/fridge');
  await page.getByRole('button', { name: 'Add something' }).click();

  const sheet = page.locator('.modal-content');
  await expect(sheet.locator('h2')).toHaveText('Add something');
  await expect(sheet).not.toContainText('Expires in');

  // A suggestion from the card, then a count: it says it will top up.
  await sheet.getByLabel('What is it').fill('whole');
  await sheet.getByRole('button', { name: 'Whole Milk' }).click();
  await sheet.getByLabel(/How many/).fill('2');
  await expect(sheet.locator('.hand-plan')).toHaveText('Adds 2 to Whole Milk (now 3).');

  const fits = await sheet.evaluate((el) => ({
    sheet: el.scrollWidth <= Math.round(el.getBoundingClientRect().width) + 1,
    page: document.documentElement.scrollWidth <= document.documentElement.clientWidth
  }));
  expect(fits, 'the sheet fits a 402px phone').toEqual({ sheet: true, page: true });
  await page.screenshot({ path: 'test-results/hand-add.png' });

  await sheet.getByRole('button', { name: 'Put it in the house' }).click();
  await expect.poll(async () => (await get(`fridge/${FRIDGE_KEY}/timers/milk-card`))?.quantity).toBe(3);
  expect(Object.keys(await get(`fridge/${FRIDGE_KEY}/timers`))).toEqual(['milk-card']);
  // A guess teaches nothing: the learned shelf life is as it was.
  expect(await get(`fridge/${FRIDGE_KEY}/templates/Whole Milk`)).toMatchObject({ days: 10, count: 2 });

  // A food nobody knows: a new card, guessed at a week, said so.
  await page.getByRole('button', { name: 'Add something' }).click();
  await sheet.getByLabel('What is it').fill('Dragonfruit');
  await expect(sheet.locator('.hand-plan')).toHaveText('New: Dragonfruit, good for about 1 week (best guess).');
  await page.screenshot({ path: 'test-results/hand-add-new.png' });
  await sheet.getByRole('button', { name: 'Put it in the house' }).click();
  await expect.poll(async () => Object.values(await get(`fridge/${FRIDGE_KEY}/timers`) || {}).map((t) => t.title).sort())
    .toEqual(['Dragonfruit', 'Whole Milk']);
});
