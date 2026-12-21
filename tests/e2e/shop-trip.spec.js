const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// Both tests write the same emulator hat.
test.describe.configure({ mode: 'serial' });

// "Did you get a receipt?" (store/shopTrip.js, 2026-12-21). Ticking builds
// the trip; three quiet hours later with no receipt, Shopping asks, and
// "Add them to the house" tops up a food's card or starts one. Matt: "if I
// forget the receipt or lose it, then I can say, yeah, go ahead and add
// those things or not, but if I scan the receipt, then it doesn't bother."
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE = 'e2etripfridgekey0123456789abcdefg';
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
const read = async (request, path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
const later = new Date(Date.now() + 30 * 86400000).toISOString();

async function seed (page, request, { purchased = false, trip = null } = {}) {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, { milk: { id: 'milk', name: 'Milk' }, eggs: { id: 'eggs', name: 'Eggs' }, steak: { id: 'steak', name: 'Strip steak' } });
  const today = new Date().toLocaleDateString('en-CA');
  await put(request, `${HAT}/shopping-list`, {
    milk: { id: 'milk', groceryId: 'milk', quantity: 1, source: 'manual', purchased, ...(purchased ? { purchasedOn: today } : {}) },
    eggs: { id: 'eggs', groceryId: 'eggs', quantity: 2, source: 'manual', purchased, ...(purchased ? { purchasedOn: today } : {}) },
    steak: { id: 'steak', groceryId: 'steak', quantity: 1, source: 'manual', purchased: false, shop: 'creamery' }
  });
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await put(request, `fridge/${FRIDGE}`, { timers: { m1: { title: 'Milk', expiryDate: later } } });
  await put(request, `${HAT}/shopTrip`, trip);
}

test('ticking builds the trip, leaving the creamery out', async ({ page, request }) => {
  await seed(page, request);
  await navigateDirectly(page, '/shopping-list');
  await page.getByRole('button', { name: 'Got Milk' }).click();
  await page.getByRole('button', { name: 'Got Eggs' }).click();
  await page.getByRole('button', { name: 'Strip steak is in the creamery order' }).click();
  await expect.poll(async () => Object.keys((await read(request, `${HAT}/shopTrip/items`)) || {}).sort(), { timeout: 10000 }).toEqual(['eggs', 'milk']);
  const trip = await read(request, `${HAT}/shopTrip`);
  expect(trip.items.eggs).toEqual({ groceryId: 'eggs', name: 'Eggs', count: 2 });
  // Just ticked: nothing is asked yet.
  await expect(page.getByTestId('shop-trip')).toHaveCount(0);
});

test('three quiet hours later it asks, and the shop goes into the house', async ({ page, request }) => {
  const ago = Date.now() - 4 * 3600000;
  await seed(page, request, {
    purchased: true,
    trip: { firstTickAt: ago - 600000, lastTickAt: ago, items: { milk: { groceryId: 'milk', name: 'Milk', count: 1 }, eggs: { groceryId: 'eggs', name: 'Eggs', count: 2 } } }
  });
  await navigateDirectly(page, '/shopping-list?trip=1');
  const box = page.getByTestId('shop-trip');
  await expect(box).toBeVisible({ timeout: 15000 });
  await expect(box).toContainText('You ticked 2 things today');
  await expect(box).toContainText(/Eggs, Milk|Milk, Eggs/);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits).toBe(true);
  await page.screenshot({ path: 'test-results/shop-trip-ask.png' });

  await page.getByTestId('shop-trip-add').click();
  await expect(page.locator('.shop-trip__done')).toContainText('2 things added to the house', { timeout: 15000 });
  await expect(box).toHaveCount(0);
  const timers = await read(request, `fridge/${FRIDGE}/timers`);
  expect(timers.m1.quantity).toBe(2); // the milk card topped up
  const eggs = Object.values(timers).find((t) => t.title === 'Eggs');
  expect(eggs.quantity).toBe(2); // a new card for the eggs
  expect(Object.keys(timers)).toHaveLength(2);
  expect((await read(request, `${HAT}/shopTrip`)).done).toBe('added');
  expect(await read(request, `fridge/${FRIDGE}/menuWanted`)).toBeGreaterThan(ago);
  await page.screenshot({ path: 'test-results/shop-trip-done.png' });
});

test('a receipt read since the shop means it never asks', async ({ page, request }) => {
  const ago = Date.now() - 4 * 3600000;
  await seed(page, request, {
    purchased: true,
    trip: { firstTickAt: ago - 600000, lastTickAt: ago, receiptAt: ago + 60000, items: { milk: { groceryId: 'milk', name: 'Milk', count: 1 } } }
  });
  await navigateDirectly(page, '/shopping-list?trip=1');
  await expect(page.locator('.shop-item__name', { hasText: 'Strip steak' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('shop-trip')).toHaveCount(0);
});
