const { test, expect } = require('@playwright/test');

// One at a time: every test here writes the same household in the emulator,
// so two running together read each other's fixtures.
test.describe.configure({ mode: 'serial' });
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// Talking about the shopping list (src/store/listTalk.js, 2026-12-17). Matt:
// "the app added eggs to the list, but we get our eggs from a delivery
// service, so I don't need them to be on there ... it should be able to learn
// from that." The reader is stood in for by a route on the scan endpoint that
// answers the `talk` job the way the live one did when asked this on the real
// list: take the eggs row off, and remember eggs as "never".
//
// The tick circles are on the right now (he shops right-handed); the list is
// shot at the iPhone Duo's folded page and its open shape.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE = 'e2etalkfridgekey0123456789abcdef';
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
const read = async (request, path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();

test('telling it "we get eggs delivered" takes them off and teaches the list', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  await put(request, `${HAT}/grocery-catalog`, {
    eggs: { id: 'eggs', name: 'Eggs', defaultAisle: 3, staple: true },
    ketchup: { id: 'ketchup', name: 'Ketchup', defaultUnits: 'Bottle', defaultAisle: 4 }
  });
  await put(request, `${HAT}/shopping-list`, {
    'stock-eggs': { id: 'stock-eggs', groceryId: 'eggs', quantity: 1, aisle: 3, source: 'stock', runningLow: '2026-12-19', purchased: false },
    mine: { id: 'mine', groceryId: 'ketchup', quantity: 1, units: 'Bottle', aisle: 4, source: 'manual', purchased: false }
  });
  await put(request, `${HAT}/list-lessons`, null);
  // No shop plan waiting from another test: landing one would clear the app's own rows.
  await put(request, `${HAT}/shopPlan`, null);
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));

  const asked = [];
  await page.route('**/scan**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData());
      // The list's Harris Teeter check (store/harrisTeeter.js): nothing to look up here.
      if (body.store) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) });
      asked.push(body);
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000002', status: 'pending' }) });
    }
    const last = asked[asked.length - 1].pantry;
    if (last.kind !== 'talk') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'failed', error: 'not in this test' }) });
    const eggs = last.rows.find((row) => row.name === 'Eggs');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'done',
        kind: 'talk',
        reply: "Got it, I've taken eggs off this list. I'll remember that your eggs come from a delivery service.",
        changes: eggs ? [{ op: 'remove', row: eggs.id, food: '', quantity: 0 }] : [],
        lessons: [{ text: 'Eggs come from a delivery service; never put them on the list.', effect: 'never', foods: ['Eggs'] }],
        forget: []
      })
    });
  });

  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-item__name', { hasText: 'Eggs' })).toBeVisible({ timeout: 20000 });

  // The tick is the last thing on the row, at its right-hand end.
  const row = page.locator('.shop-item', { hasText: 'Ketchup' });
  const rowBox = await row.boundingBox();
  const tickBox = await row.locator('.shop-item__tick').boundingBox();
  expect(tickBox.x + tickBox.width).toBeGreaterThan(rowBox.x + rowBox.width - 8);
  await page.screenshot({ path: 'test-results/list-talk-1-list.png' });

  await page.getByRole('button', { name: /Talk about the list/ }).click();
  await page.getByLabel('Say something about the list').fill('The app added eggs, but we get our eggs from a delivery service, so I don\'t need them on there.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.talk__bubble', { hasText: 'delivery service' }).last()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.talk__done')).toContainText('Took Eggs off');
  await expect(page.locator('.talk__done')).toContainText('Will remember');
  // On a phone the list's rows ride at the top of the conversation and follow the change.
  await expect(page.getByTestId('talk-list')).toContainText('On the list (1)');
  await expect(page.getByTestId('talk-list')).toContainText('Ketchup');
  await expect(page.getByTestId('talk-list')).not.toContainText('Eggs');
  await page.screenshot({ path: 'test-results/list-talk-2-sheet.png' });
  // The change log has it, with his words as the reason (store/changeLog.js).
  await expect.poll(async () => Object.values((await read(request, `${HAT}/changes`)) || {}).filter((c) => c.food === 'Eggs' && c.what === 'removed' && c.by === 'talk' && /delivery service/.test(c.why)).length).toBeGreaterThan(0);

  // What it sent: the list with why each row is there, and his words.
  expect(asked[0].pantry.kind).toBe('talk');
  expect(asked[0].pantry.rows.find((r) => r.name === 'Eggs').source).toBe('stock');
  expect(asked[0].pantry.message).toContain('delivery service');

  // What it did: the row is gone, the food is "never", the lesson is kept.
  await expect.poll(async () => (await read(request, `${HAT}/shopping-list/stock-eggs`))).toBeNull();
  expect(await read(request, `${HAT}/grocery-catalog/eggs/notShopped`)).toBe(true);
  const lessons = Object.values(await read(request, `${HAT}/list-lessons`) || {});
  expect(lessons).toHaveLength(1);
  expect(lessons[0]).toMatchObject({ effect: 'never', foods: ['eggs'] });

  // What it has learned is there to see, and can be taken back.
  await page.locator('.talk__learned summary').click();
  await expect(page.locator('.talk__learned')).toContainText('delivery service');

  // The open Duo, sideways.
  await page.setViewportSize({ width: 951, height: 669 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/list-talk-3-open.png' });

  await page.getByRole('button', { name: /^Forget:/ }).click();
  await expect.poll(async () => (await read(request, `${HAT}/list-lessons`))).toBeNull();
  expect(await read(request, `${HAT}/grocery-catalog/eggs/notShopped`)).toBeNull();
});

test('Something new shows a dinner to try with what it needs, and "Not this one" takes it back', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, {
    cm: { id: 'cm', name: 'Coconut milk', defaultAisle: 6 },
    cp: { id: 'cp', name: 'Chickpeas', defaultAisle: 6 },
    ketchup: { id: 'ketchup', name: 'Ketchup', defaultAisle: 4 }
  });
  const line = 'Chickpeas and spinach in a mild coconut sauce over rice.';
  await put(request, `${HAT}/shopping-list`, {
    a: { id: 'a', groceryId: 'cm', quantity: 1, aisle: 6, source: 'manual', purchased: false, menuStamp: 7, tryFor: 'Coconut Chickpea Curry', tryLine: line, fromMenu: '1 can: for Coconut Chickpea Curry' },
    b: { id: 'b', groceryId: 'cp', quantity: 1, aisle: 6, source: 'manual', purchased: false, menuStamp: 7, tryFor: 'Coconut Chickpea Curry', tryLine: line, fromMenu: '2 cans: for Coconut Chickpea Curry' },
    mine: { id: 'mine', groceryId: 'ketchup', quantity: 1, aisle: 4, source: 'manual', purchased: false }
  });
  await put(request, `${HAT}/cooking/kitchen/turnedDown`, null);

  await navigateDirectly(page, '/shopping-list');
  const dish = page.locator('.shop-new');
  await expect(dish).toContainText('Coconut Chickpea Curry', { timeout: 20000 });
  await expect(dish).toContainText(line);
  await expect(dish.locator('.shop-item')).toHaveCount(2);
  // Its food is under the dinner, not also in the aisles.
  await expect(page.locator('.shop-group .shop-item__name', { hasText: 'Chickpeas' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/something-new.png' });

  await dish.getByRole('button', { name: 'Not this one' }).click();
  await expect(page.locator('.shop-new')).toHaveCount(0);
  await expect.poll(async () => (await read(request, `${HAT}/shopping-list/a`))).toBeNull();
  const turned = Object.values(await read(request, `${HAT}/cooking/kitchen/turnedDown`) || {});
  expect(turned.map((t) => t.name)).toEqual(['Coconut Chickpea Curry']);
});

test('"We\'ll try it" moves a new dinner\'s food into the aisles', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, {
    cm: { id: 'cm', name: 'Coconut milk', ht: { id: '2', name: 'HT Traders Coconut Milk', size: '13.5 fl oz', aisle: { number: 1, label: '', side: 'L', bay: 12 }, price: 2.19, promo: 0, stock: 'HIGH', categories: [], at: Date.now() } },
    ketchup: { id: 'ketchup', name: 'Ketchup', ht: { id: '7', name: 'Heinz Ketchup', size: '32 oz', aisle: { number: 1, label: '', side: 'R', bay: 9 }, price: 6.99, promo: 0, stock: 'HIGH', categories: [], at: Date.now() } }
  });
  await put(request, `${HAT}/shopping-list`, {
    a: { id: 'a', groceryId: 'cm', quantity: 1, source: 'manual', purchased: false, menuStamp: 7, tryFor: 'Coconut Chickpea Curry', tryLine: 'x', fromMenu: '1 can: for Coconut Chickpea Curry' },
    mine: { id: 'mine', groceryId: 'ketchup', quantity: 1, source: 'manual', purchased: false }
  });
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));

  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-new')).toContainText('Coconut Chickpea Curry', { timeout: 20000 });
  await page.screenshot({ path: 'test-results/try-it-1.png' });
  await page.getByRole('button', { name: 'We\'ll try it' }).click();
  await expect(page.locator('.shop-new')).toHaveCount(0);
  const aisle = page.locator('.shop-group', { hasText: 'Aisle 1' });
  await expect(aisle.locator('.shop-item__name')).toHaveText(['Coconut milk', 'Ketchup']);
  await expect(aisle.locator('.shop-item', { hasText: 'Coconut milk' })).toContainText('for Coconut Chickpea Curry');
  await expect.poll(async () => (await read(request, `${HAT}/shopping-list/a/tryConfirmed`))).toBe(true);
  await page.screenshot({ path: 'test-results/try-it-2.png' });
});

// Matt, 2026-12-21: "It would be really nice if I could see the list and this
// chat at the same time ... On a large screen it should go side by side."
test('on a wide screen the conversation sits beside the list, which still works', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, { ketchup: { id: 'ketchup', name: 'Ketchup', defaultAisle: 4 }, rice: { id: 'rice', name: 'Rice', defaultAisle: 5 } });
  await put(request, `${HAT}/shopping-list`, {
    a: { id: 'a', groceryId: 'ketchup', quantity: 1, aisle: 4, source: 'manual', purchased: false },
    b: { id: 'b', groceryId: 'rice', quantity: 1, aisle: 5, source: 'manual', purchased: false }
  });
  await put(request, `${HAT}/shopPlan`, null);
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));
  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-item__name', { hasText: 'Rice' })).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: /Talk about the list/ }).click();
  await expect(page.locator('.talk')).toBeVisible();
  const panel = await page.locator('.talk').boundingBox();
  const row = await page.locator('.shop-item', { hasText: 'Rice' }).boundingBox();
  // Beside, not over: the row ends before the panel starts.
  expect(row.x + row.width).toBeLessThanOrEqual(panel.x + 1);
  expect(panel.x + panel.width).toBeGreaterThan(1270);
  await expect(page.getByTestId('talk-list')).toHaveCount(0);
  // The list still takes a tap with the conversation open.
  await page.locator('.shop-item', { hasText: 'Rice' }).locator('.shop-item__tick').click();
  await expect.poll(async () => (await read(request, `${HAT}/shopping-list/b`))?.purchased).toBe(true);
  await expect.poll(async () => Object.values((await read(request, `${HAT}/changes`)) || {}).filter((c) => c.food === 'Rice' && c.what === 'ticked' && c.by === 'app').length).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/list-talk-3-beside.png' });
});
