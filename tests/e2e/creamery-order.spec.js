const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The real creamery order on the shopping list (2026-12-21). The server reads
// the creamery's own page and keeps it at fridge/<key>/creameryOrder; the box
// shows the real cutoff and what is in the order, says where each row stands,
// and one tap adds what's missing (Matt: "click one button to add all of the
// items to our cart in the correct quantities"). The server's route is stood
// in for here: it changes the order the way the live one reports it.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE = 'e2ecreameryfridgekey0123456789abcd';
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
const read = async (request, path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();

const iso = (offset) => { const d = new Date(Date.now() + offset * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const order = (items) => ({
  readAt: Date.now() - 20 * 60000,
  error: null,
  deliveries: [
    { date: iso(1), label: 'Tomorrow', note: 'Arriving tomorrow', closes: null, open: false, total: 85.5, items: [{ id: '6644', name: 'Butter - Unsalted - 1 lbs - 4 sticks', size: '1 lb', qty: 2, price: 17.98 }] },
    { date: iso(9), label: 'Next week', note: 'Add groceries thru …', closes: iso(5), open: true, total: 50.06, items }
  ]
});
const START = [{ id: '6715', name: 'Beef - Hamburger Patties', size: '1.5 lb', qty: 1, price: 9.96 }, { id: '6753', name: 'Chicken - Breasts', size: '1 lb', qty: 1, price: 10.76 }];
const SIZES = { 6753: ['Chicken - Breasts', '1 lb'], 6715: ['Beef - Hamburger Patties', '1.5 lb'], 6800: ['Pork - Bacon', '1 lb'] };

test('the creamery box shows the real order, adds what is missing on one tap, and takes an item back out', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 760 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, {
    cb: { id: 'cb', name: 'Chicken breasts' }, pat: { id: 'pat', name: 'Burger patties' }, bac: { id: 'bac', name: 'Bacon' }
  });
  await put(request, `${HAT}/shopping-list`, {
    cb: { id: 'cb', groceryId: 'cb', quantity: 1, source: 'manual', purchased: false, fromMenu: '2 lb: for the stir fry', shop: 'creamery', creameryId: '6753' },
    pat: { id: 'pat', groceryId: 'pat', quantity: 1, source: 'manual', purchased: false, shop: 'creamery', creameryId: '6715' },
    bac: { id: 'bac', groceryId: 'bac', quantity: 1, source: 'manual', purchased: false, shop: 'creamery', creameryId: '6800' }
  });
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await put(request, `fridge/${FRIDGE}/creameryOrder`, order(START));

  await page.route('**algolia.net/**', (route) => {
    const id = ((route.request().postData() || '').match(/objectID:(\d+)/) || [])[1];
    const hit = SIZES[id];
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ hits: hit ? [{ Name: hit[0], Measurement: hit[1], Price: 9.99, ImgPaths: [] }] : [] }) });
  });
  const changes = [];
  await page.route('**/scan**', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (!body.creamery) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) });
    const now = await read(request, `fridge/${FRIDGE}/creameryOrder`);
    const items = now.deliveries[1].items || [];
    const results = [];
    const change = body.creamery.change;
    if (change) {
      changes.push(change);
      for (const [mode, list] of [['remove', change.remove || []], ['add', change.add || []]]) {
        for (const row of list) {
          let item = items.find((i) => i.id === row.id);
          // Bacon isn't offered for this delivery: the creamery says no.
          if (mode === 'add' && row.id === '6800') { results.push({ id: row.id, mode, asked: row.qty, done: 0, qty: 0, why: 'it isn’t offered for this delivery' }); continue; }
          if (!item) { item = { id: row.id, name: SIZES[row.id][0], size: SIZES[row.id][1], qty: 0, price: 9.99 }; items.push(item); }
          item.qty += mode === 'add' ? row.qty : -row.qty;
          results.push({ id: row.id, mode, asked: row.qty, done: row.qty, qty: item.qty });
        }
      }
    }
    const next = { ...now, readAt: Date.now(), deliveries: [now.deliveries[0], { ...now.deliveries[1], items: items.filter((i) => i.qty > 0) }] };
    await put(request, `fridge/${FRIDGE}/creameryOrder`, next);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ linked: true, order: next, results }) });
  });

  await navigateDirectly(page, '/shopping-list');
  const box = page.getByTestId('creamery-box');
  await expect(box).toContainText('Chicken breasts', { timeout: 20000 });
  // The real cutoff, not the Monday guess; what's in it; what's on its way.
  const day = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  await expect(box.locator('.shop-creamery__title')).toHaveText(`Order by ${day(5)}`);
  await expect(box).toContainText(`Arrives ${day(9)}.`);
  await expect(page.getByTestId('creamery-now')).toContainText('In the order now ($50.06): Beef - Hamburger Patties, Chicken - Breasts');
  await expect(box).toContainText(`Arriving ${day(1)}: 2 Butter - Unsalted - 1 lbs - 4 sticks`);
  await expect(box).toContainText('Read from the creamery 20 minutes ago.');
  // Each row against the order: 2 lb of chicken is two 1 lb packs and one is in; patties are in; bacon isn't.
  await expect(page.getByTestId('creamery-state-cb')).toHaveText('Will add 1 more (1 lb each)');
  await expect(page.getByTestId('creamery-state-pat')).toHaveText('In the order');
  await expect(page.getByTestId('creamery-state-bac')).toHaveText('Will add 1 (1 lb each)');
  await expect(page.getByTestId('creamery-add')).toHaveText('Add these 2 to our order');
  await page.screenshot({ path: 'test-results/creamery-order-1.png', fullPage: true });
  // Nothing spills at a phone's width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // One tap. Only what's missing is asked for, for that delivery.
  await page.getByTestId('creamery-add').click();
  await expect(page.getByTestId('creamery-note')).toHaveText('Added to the order: Chicken breasts. Couldn’t add Bacon: it isn’t offered for this delivery.', { timeout: 15000 });
  expect(changes).toEqual([{ date: iso(9), add: [{ id: '6800', qty: 1 }, { id: '6753', qty: 1 }] }]);
  await expect(page.getByTestId('creamery-state-cb')).toHaveText('2 in the order');
  await expect(page.getByTestId('creamery-add')).toHaveText('Add Bacon to our order');
  await expect(page.getByTestId('creamery-now')).toContainText('2 Chicken - Breasts');
  // Kept in the change log, with what was tapped.
  await expect.poll(async () => Object.values((await read(request, `${HAT}/changes`)) || {}).filter((e) => e.area === 'creamery').map((e) => `${e.what}: ${e.food}`)).toEqual(['added to the order: Chicken breasts']);
  await page.screenshot({ path: 'test-results/creamery-order-2.png', fullPage: true });

  // Taking the patties back out.
  await box.locator('.shop-item', { hasText: 'Burger patties' }).getByRole('button', { name: 'Take it out of the order' }).click();
  await expect(page.getByTestId('creamery-note')).toHaveText('Taken out: Burger patties.', { timeout: 15000 });
  expect(changes[1]).toEqual({ date: iso(9), remove: [{ id: '6715', qty: 1 }] });
  await expect(page.getByTestId('creamery-state-pat')).toHaveText('Will add 1 (1.5 lb each)');
});

test('a household with no creamery sign-in keeps the old box: Monday, ticks, and no order button', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 700 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, { cb: { id: 'cb', name: 'Chicken breasts' } });
  await put(request, `${HAT}/shopping-list`, { cb: { id: 'cb', groceryId: 'cb', quantity: 1, source: 'manual', purchased: false, shop: 'creamery', creameryId: '6753' } });
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await put(request, `fridge/${FRIDGE}/creameryOrder`, null);
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));
  await page.route('**algolia.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ hits: [] }) }));
  await navigateDirectly(page, '/shopping-list');
  const box = page.getByTestId('creamery-box');
  await expect(box).toContainText('Chicken breasts', { timeout: 20000 });
  await expect(box.locator('.shop-creamery__title')).toContainText(/Order by Monday, /);
  await expect(box).toContainText('Tick each one once it\'s in the order.');
  await expect(page.getByTestId('creamery-add')).toHaveCount(0);
  await expect(box.getByRole('button', { name: /is in the creamery order/ })).toHaveCount(1);
});

test('a delivery that has come is offered for the house, with names that can be put right and are remembered', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 760 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, { cb: { id: 'cb', name: 'Chicken breasts' } });
  await put(request, `${HAT}/shopping-list`, { cb: { id: 'cb', groceryId: 'cb', quantity: 1, source: 'manual', purchased: false, shop: 'creamery', creameryId: '6753' } });
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await put(request, `${HAT}/creameryNames`, { 6644: 'Butter' });
  await put(request, `fridge/${FRIDGE}/timers`, null);
  await put(request, `fridge/${FRIDGE}/creameryOrder`, order(START));
  await put(request, `fridge/${FRIDGE}/creameryDelivered`, {
    [iso(0)]: {
      date: iso(0),
      label: 'Today',
      total: 40,
      items: [
        { id: '6644', name: 'Butter - Unsalted - 1 lbs - 4 sticks', size: '1 lb', qty: 2, price: 17.98 },
        { id: '6591', name: 'Whole Homogenized - HG', size: '.5 gallon', qty: 2, price: 10.42 },
        { id: '6753', name: 'Chicken - Breasts', size: '1 lb', qty: 1, price: 10.76 },
        { id: '6606', name: 'Eggnog (Seasonal) - HG', size: '', qty: 1, price: 13.49 }
      ]
    }
  });
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));
  await page.route('**algolia.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ hits: [] }) }));

  await navigateDirectly(page, '/shopping-list');
  const card = page.getByTestId('creamery-delivery');
  await expect(card).toContainText('Today\'s creamery delivery', { timeout: 20000 });
  const names = card.locator('.shop-delivery__name');
  // Remembered, a plain guess, the list row that asked for it, a plain guess.
  await expect(names).toHaveCount(4);
  await expect.poll(async () => names.evaluateAll((inputs) => inputs.map((i) => i.value))).toEqual(['Butter', 'Whole milk', 'Chicken breasts', 'Eggnog']);
  await page.screenshot({ path: 'test-results/creamery-delivery-1.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // He calls it Milk, and the eggnog didn't come.
  await names.nth(1).fill('Milk');
  await card.getByRole('button', { name: 'Leave out Eggnog (Seasonal) - HG' }).click();
  await expect(page.getByTestId('creamery-delivery-add')).toHaveText('Add 3 things to the house');
  await page.getByTestId('creamery-delivery-add').click();
  await expect(page.getByTestId('creamery-delivery-done')).toContainText('3 things from the creamery added to the house', { timeout: 20000 });
  await expect(card).toHaveCount(0);
  // In the house, in the right numbers; the name is kept; the list row is ticked as the creamery's.
  await expect.poll(async () => Object.values((await read(request, `fridge/${FRIDGE}/timers`)) || {}).map((t) => `${t.quantity || 1} ${t.title}`).sort()).toEqual(['1 Chicken breasts', '2 Butter', '2 Milk']);
  expect((await read(request, `${HAT}/creameryNames`))['6591']).toBe('Milk');
  await expect.poll(async () => (await read(request, `${HAT}/grocery-catalog/cb/boughtAt`))?.shop).toBe('creamery');
  expect(typeof (await read(request, `fridge/${FRIDGE}/creameryDelivered/${iso(0)}/takenAt`))).toBe('number');
});
