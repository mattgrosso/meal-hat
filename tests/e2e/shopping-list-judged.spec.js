const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The shopping list, checked against the fridge by the reader
// (src/store/listJudgement.js, 2026-11-30).
//
// By rule, a full bag of buns covers the burgers and ketchup with no card is
// simply "need". Here the reader (stood in for by a route on the scan
// endpoint, which answers by FOOD NAME from the request it is sent) says the
// buns go off before the meal, and that the "Heinz Tomato Ketchup" card is
// the ketchup. The list has to show the reader's verdicts and sentences, say
// who checked it, keep the judgement in the hat, and not ask again when a row
// is ticked off.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE = 'e2ejudgedfridgekey0123456789abcd';

const isoIn = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const at = (days) => new Date(Date.now() + days * 864e5).toISOString();
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });

const ANSWERS = {
  'Hamburger Buns': { verdict: 'short', buy: 1, buyUnit: 'bag', why: 'Hamburgers need 8 buns; your bag goes off before then.' },
  'Beef patties': { verdict: 'need', buy: 1, buyUnit: 'package', why: '' },
  Ketchup: { verdict: 'have', buy: 0, buyUnit: '', why: 'The Heinz in the fridge is your ketchup.' }
};

// The specs share the tester's hat, and a judgement only holds while the
// list and the fridge it was made from stand still. Beside another spec that
// is writing to either, this one can lose that race, so it gets two more
// goes; alone (`--workers=1`, or by name) it passes first time.
test.describe.configure({ retries: 2 });

test('the reader\'s verdicts decide the list, once', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  // Only this spec lets the list ask the reader (see refreshListJudgement).
  await page.evaluate(() => localStorage.setItem('e2e.listJudgement', '1'));

  await put(request, `${HAT}/grocery-catalog`, {
    buns: { id: 'buns', name: 'Hamburger Buns', defaultUnits: 'buns', defaultAisle: 3, packageSize: 8 },
    beef: { id: 'beef', name: 'Beef patties', defaultUnits: 'patties', defaultAisle: 7, packageSize: 4 },
    ketchup: { id: 'ketchup', name: 'Ketchup', defaultUnits: 'Bottle', defaultAisle: 4 }
  });
  await put(request, `${HAT}/meals/burgers`, { id: 'burgers', name: 'Hamburgers', minDaysBetween: 14, ingredients: [{ groceryItemId: 'buns', quantity: 8 }, { groceryItemId: 'beef', quantity: 4 }] });
  await put(request, `${HAT}/drawnMeals`, { soon: { id: 'soon', mealId: 'burgers', assignedDate: isoIn(6) } });
  await put(request, `${HAT}/shopping-list`, { mine: { id: 'mine', groceryId: 'ketchup', quantity: 1, units: 'Bottle', aisle: 4, source: 'manual', purchased: false } });
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await put(request, `fridge/${FRIDGE}/timers`, {
    t1: { title: 'Hamburger Buns', quantity: 1, expiryDate: at(2), createdAt: at(-1) },
    t2: { title: 'Heinz Tomato Ketchup', quantity: 1, expiryDate: at(90), createdAt: at(-1) }
  });

  const asked = [];
  await page.route('**/scan**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData());
      // The list's Harris Teeter check: nothing to look up in this test.
      if (body.store) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) });
      asked.push(body);
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000001', status: 'pending' }) });
    }
    const last = asked[asked.length - 1].pantry;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'done', kind: 'list', rows: last.rows.map((row) => ({ id: row.id, cardIds: [], ...ANSWERS[row.name] })) })
    });
  });

  await navigateDirectly(page, '/shopping-list');
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});
  await expect(page.locator('.shop-status')).toContainText('checked against the house', { timeout: 30000 });

  // What it was asked: the rows, the meal, and both cards.
  expect(asked).toHaveLength(1);
  expect(asked[0].pantry.kind).toBe('list');
  expect(asked[0].pantry.rows.map((row) => row.name).sort()).toEqual(['Beef patties', 'Hamburger Buns', 'Ketchup']);
  expect(asked[0].pantry.meals[0]).toMatchObject({ name: 'Hamburgers' });
  expect(asked[0].pantry.inventory.map((card) => card.title).sort()).toEqual(['Hamburger Buns', 'Heinz Tomato Ketchup']);

  // The buns are back on the list with the reader's sum; the ketchup is off it.
  const buns = page.locator('.shop-item').filter({ hasText: 'Hamburger Buns' });
  await expect(buns).toContainText('Hamburgers need 8 buns; your bag goes off before then.');
  await expect(buns).toContainText('1 more bag');
  await expect(page.locator('.shop-item').filter({ hasText: 'Ketchup' })).toHaveCount(0);
  await page.locator('summary', { hasText: 'Already in the house' }).click();
  await expect(page.locator('.shop-more li').filter({ hasText: 'Ketchup' })).toContainText('The Heinz in the fridge is your ketchup.');

  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(fits, 'the list fits a 402px phone').toBe(true);
  await page.screenshot({ path: 'test-results/shopping-list-judged.png', fullPage: true });

  // Kept in the hat, for the next phone that opens the same list.
  const stored = await (await request.get(`${DB}/${HAT}/list-judgement.json${NS}`, { headers: OWNER })).json();
  expect(stored.rows['meal-buns']).toMatchObject({ verdict: 'short', buy: 1, buyUnit: 'bag' });
  expect(stored.rows.mine.verdict).toBe('have');

  // Ticking a row off is not a reason to ask again.
  const beef = page.locator('.shop-item').filter({ hasText: 'Beef patties' });
  await beef.locator('.shop-item__tick').click();
  await page.waitForTimeout(6000);
  expect(asked).toHaveLength(1);
  await expect(page.locator('.shop-status')).toContainText('checked against the house');
});
