const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// Long names on the folded Duo (Matt, 2026-12-17: "On the closed Duo, the
// list items don't quite fit cleanly when they are too long. Let's make
// those all fit consistently."). Every row, however long its name, amount
// and store line, must keep its tick on the row's right edge, never push
// past the page, and keep its text inside its own column.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
const now = Date.now();
const ht = (name, number, side, bay, price, promo = 0, categories = []) => ({ id: name.slice(0, 6), name, brand: '', size: '', aisle: number ? { number, label: '', side, bay } : null, price, promo, stock: 'HIGH', categories, at: now });

const FOODS = [
  ['Peaches, cherries, or berries (whatever looks/smells good)', null, 'Produce', 7.49, 0, '2 pints'],
  ['Meatless Mandarin Orange Chicken Morsels', 51, 'L', 6.99, 5.49, '2 bags (10.5 oz)'],
  ['Italian sausage and veggie sausage', null, 'Meat & Seafood', 4.99, 0, '1 lb'],
  ['Sun-Dried Tomatoes in Olive Oil', 2, 'R', 8.79, 7.79, '1 jar (6.7 oz)'],
  ['Eggs', 63, 'R', 3.59, 0, ''],
  ['Annie’s shells and cheese', 1, 'L', 2.99, 0, '3 boxes']
];

test('long rows fit the folded Duo', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  const catalog = {};
  const list = {};
  FOODS.forEach(([name, aisle, sideOrCat, price, promo, amount], i) => {
    const id = `f${i}`;
    const numbered = typeof aisle === 'number';
    catalog[id] = { id, name, ht: ht(name, numbered ? aisle : 0, numbered ? sideOrCat : '', numbered ? 12 : 0, price, promo, numbered ? [] : [sideOrCat]) };
    list[id] = { id, groceryId: id, quantity: 1, source: 'manual', purchased: false, ...(amount ? { menuStamp: 7, fromMenu: `${amount}: brings back the dinners they make most weeks` } : {}) };
  });
  await put(request, `${HAT}/grocery-catalog`, catalog);
  await put(request, `${HAT}/shopping-list`, list);
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));

  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-item')).toHaveCount(FOODS.length, { timeout: 20000 });
  await page.screenshot({ path: 'test-results/fit-1.png', fullPage: true });

  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(382);
  for (const row of await page.locator('.shop-item').all()) {
    const box = await row.boundingBox();
    const tick = await row.locator('.shop-item__tick').boundingBox();
    // The tick sits at the row's right edge, at the same place on every row.
    expect(Math.round(tick.x + tick.width)).toBeGreaterThanOrEqual(Math.round(box.x + box.width) - 8);
    expect(tick.width).toBeGreaterThanOrEqual(44);
    // Nothing in the row spills out of it.
    const spill = await row.evaluate((el) => [...el.querySelectorAll('*')].some((child) => child.scrollWidth > child.clientWidth + 1 && getComputedStyle(child).overflow !== 'visible'));
    expect(spill).toBe(false);
    const right = await row.evaluate((el) => Math.max(...[...el.querySelectorAll('span')].map((s) => s.getBoundingClientRect().right)));
    expect(right).toBeLessThanOrEqual(box.x + box.width + 1);
  }
});
