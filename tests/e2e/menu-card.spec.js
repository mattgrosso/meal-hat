const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The menu card on the home screen (Matt, 2026-12-16: "As soon as I do a
// fridge check, the app should figure out what meals we can make ... and tell
// me what to buy when I go shopping").
//
// The menu itself is written by Claude; here one is seeded, already current,
// so nothing asks. Seeded after the app has created the hat, like the other
// specs that give the tester a fridge.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const KEY = 'menucardmenucardmenucardmenucard';
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

test('home says how many dinners the house holds, lists them, and puts the buy list on the shopping list', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.drawn-meals-schedule', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const step = { title: 'Boil the water', text: 'Big pot, salted.' };
  const at = Date.now();
  await put(`${HAT}/grocery-catalog/mc-garlic`, { id: 'mc-garlic', name: 'Garlic', defaultAisle: 4 });
  await put(`fridge/${KEY}`, {
    templates: { mc: { title: 'MC Pasta', days: 300 } },
    timers: {
      pasta: { title: 'MC Pasta', expiryDate: inDays(300) },
      pesto: { title: 'MC Pesto', expiryDate: inDays(20) }
    },
    menuWanted: at,
    menu: {
      madeAt: at, madeFor: at, note: 'Plenty of pasta, short on fresh food.',
      dinners: [
        { id: 'd1', name: 'MC Pesto Pasta', kind: 'standby', minutes: 20, line: 'Any shape.', uses: [{ cardId: 'pasta', amount: '1 box', packages: 1 }, { cardId: 'pesto', amount: 'the jar', packages: 1 }], steps: [step, step] },
        { id: 'd2', name: 'MC Buttered Noodles', kind: 'new', minutes: 15, line: 'The same box.', uses: [{ cardId: 'pasta', amount: '1 box', packages: 1 }], steps: [step, step] },
        { id: 'd3', name: 'MC Lasagna', kind: 'standby', minutes: 75, line: 'Needs ricotta.', uses: [{ cardId: 'gone', amount: '15 oz', packages: 1 }], steps: [step, step] }
      ],
      buy: [{ name: 'Garlic', amount: '1 head', why: 'brings back aglio e olio' }, { name: 'MC Gnocchi', amount: '1 package', why: 'a new one to try' }]
    }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(KEY));

  await page.reload();
  const card = page.getByTestId('menu-card');
  await expect(card).toBeVisible({ timeout: 15000 });
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});
  // Two can be made tonight, but they share the one box of pasta: one dinner in the house.
  await expect(card.locator('.menu__count')).toHaveText('1');
  await expect(card.locator('.menu__headline')).toHaveText('1 dinner in the house');
  await expect(card.locator('.menu__sub')).toHaveText('2 to choose from tonight. 2 things to buy.');

  await card.locator('.menu__head').click();
  await expect(card).toContainText('MC Pesto Pasta');
  await expect(card).toContainText('MC Buttered Noodles');
  await expect(card).not.toContainText('MC Lasagna');
  await expect(card).toContainText('brings back aglio e olio');

  await page.getByTestId('menu-add-buy').click();
  await expect(page.getByTestId('menu-add-buy')).toHaveText('Added 2 to the shopping list', { timeout: 8000 });
  const rows = Object.values(await read(`${HAT}/shopping-list`) || {});
  const catalog = Object.values(await read(`${HAT}/grocery-catalog`) || {});
  expect(rows.filter((row) => row.groceryId === 'mc-garlic' && row.source === 'manual' && !row.purchased), 'a known food joins the list under its own entry').toHaveLength(1);
  const gnocchi = catalog.find((food) => food.name === 'MC Gnocchi');
  expect(gnocchi, 'a new food is added to the catalog').toBeTruthy();
  expect(rows.some((row) => row.groceryId === gnocchi.id)).toBe(true);

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/menu-card.png' });

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${KEY}`, 'null');
});
