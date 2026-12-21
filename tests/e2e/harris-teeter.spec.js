const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// Both tests write the same emulator hat.
test.describe.configure({ mode: 'serial' });

// The list walks Harris Teeter (src/store/harrisTeeter.js, 2026-12-17): each
// food carries the product it means there, and the list is in the store's
// order with where on the shelf, the price and any sale. A food it hasn't
// looked up is matched when the list opens; the store is stood in for by a
// route on the scan endpoint answering the `store` request the way the live
// one does. Shot at the iPhone Duo's folded page and its open shape.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE = 'e2estorefridgekey0123456789abcdef';
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
const read = async (request, path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
const now = Date.now();

const product = (id, name, size, aisle, price, promo = 0, categories = [], stock = 'HIGH') => ({ id, name, brand: '', size, aisle, price, promo, stock, categories, at: now });

test('the list is in Harris Teeter order, with where, price and sales; a new food is looked up', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  await put(request, `${HAT}/grocery-catalog`, {
    eggs: { id: 'eggs', name: 'Eggs', ht: product('1', 'Harris Teeter Large White Eggs', '12 ct', { number: 63, label: 'Dairy', side: 'R', bay: 1 }, 2.69, 0, ['Dairy']) },
    cm: { id: 'cm', name: 'Coconut milk', ht: product('2', 'HT Traders Coconut Milk', '13.5 fl oz', { number: 1, label: '', side: 'L', bay: 12 }, 2.19, 2, ['International']) },
    ban: { id: 'ban', name: 'Banana', ht: product('3', 'Fresh Bunch of Bananas', '1 lb', null, 0.59, 0, ['Produce']) },
    cheez: { id: 'cheez', name: 'Cheezits', ht: product('4', 'Cheez-It Crackers Original', '12.4 oz', { number: 5, label: '', side: 'R', bay: 1 }, 5.99, 4.38, ['Snacks'], 'TEMPORARILY_OUT_OF_STOCK') },
    goch: { id: 'goch', name: 'Gochujang' }
  });
  await put(request, `${HAT}/shopping-list`, Object.fromEntries(['eggs', 'cm', 'ban', 'cheez', 'goch'].map((g) => [g, { id: g, groceryId: g, quantity: 1, source: 'manual', purchased: false }])));
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));

  const asked = [];
  await page.route('**/scan**', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (!body.store) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'failed', error: 'not in this test' }) });
    asked.push(body.store);
    const result = { store: 'Harris Teeter', at: Date.now() };
    if (body.store.match) result.matched = { Gochujang: { best: product('5', 'bibigo Gochujang Sauce', '12.16 oz', { number: 1, label: '', side: 'L', bay: 3 }, 7.19, 6.49, ['International']), others: [] } };
    if (body.store.search) result.found = [product('6', 'Mother In Law\'s Gochujang', '10 oz', { number: 1, label: '', side: 'L', bay: 4 }, 8.99)];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
  });

  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-item__name', { hasText: 'Eggs' })).toBeVisible({ timeout: 20000 });

  // The new food was looked up, and lands in aisle 1 with the coconut milk.
  // Aisle 1 is walked from its far end back (the snake), so bay 12 comes
  // before bay 3 and the store's left is on his right.
  await expect.poll(async () => (await read(request, `${HAT}/grocery-catalog/goch/ht/name`)), { timeout: 15000 }).toBe('bibigo Gochujang Sauce');
  expect(asked[0].match).toEqual(['Gochujang']);
  await expect(page.locator('.shop-group', { hasText: 'Aisle 1' }).locator('.shop-item__name')).toHaveText(['Coconut milk', 'Gochujang']);

  // The store's walk: produce, aisles, then dairy.
  await expect(page.locator('.shop-group__label')).toHaveText(['Produce', 'Aisle 1', 'Aisle 5', 'Dairy']);
  const coconut = page.locator('.shop-item', { hasText: 'Coconut milk' });
  await expect(coconut.locator('.shop-meta')).toContainText('Right side, bay 12');
  await expect(page.locator('.shop-meta__part--price')).toHaveCount(0);
  await expect(page.locator('.shop-sale')).toHaveCount(0);
  await expect(page.locator('.shop-item', { hasText: 'Cheezits' }).locator('.shop-out')).toHaveText('Out of stock there right now');
  await expect(page.locator('.shop-status')).not.toContainText('$');
  await page.screenshot({ path: 'test-results/ht-1-list.png' });

  // Choosing a different product in the food's sheet.
  await page.locator('.shop-item__main', { hasText: 'Gochujang' }).click();
  await expect(page.locator('.shop-ht')).toContainText('bibigo Gochujang Sauce');
  await page.getByRole('button', { name: 'Choose a different one' }).click();
  await page.locator('.shop-ht__results button', { hasText: 'Mother In Law' }).click();
  await expect.poll(async () => (await read(request, `${HAT}/grocery-catalog/goch/ht`))?.chosen).toBe(true);
  await expect(page.locator('.shop-ht__name').first()).toContainText('Mother In Law');
  await page.screenshot({ path: 'test-results/ht-2-sheet.png' });

  // The open Duo, sideways.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.setViewportSize({ width: 951, height: 669 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/ht-3-open.png' });
});

// South Mountain Creamery (src/store/creamery.js): what the menu sends there
// sits in its own box under the order's deadline, out of the Harris Teeter
// walk; a tick records on the food that it came from the creamery, which is
// how the menu knows the meat is Carrie's too.
test('the creamery order is its own box, and a tick says where the food came from', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, {
    th: { id: 'th', name: 'Chicken - Thighs - Boneless', ht: product('9', 'HT Boneless Chicken Thighs', '1 lb', null, 4.99, 0, ['Meat & Seafood']) },
    soy: { id: 'soy', name: 'Soy sauce', ht: product('8', 'Kikkoman Soy Sauce', '15 fl oz', { number: 1, label: '', side: 'L', bay: 12 }, 5.79) }
  });
  await put(request, `${HAT}/shopping-list`, {
    th: { id: 'th', groceryId: 'th', quantity: 1, source: 'manual', purchased: false, menuStamp: 7, fromMenu: '2 lb: for the stir fry', shop: 'creamery', creameryId: '11' },
    soy: { id: 'soy', groceryId: 'soy', quantity: 1, source: 'manual', purchased: false }
  });
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));

  await navigateDirectly(page, '/shopping-list');
  const box = page.locator('.shop-creamery');
  await expect(box).toContainText('Chicken - Thighs - Boneless', { timeout: 20000 });
  await expect(box.locator('.shop-creamery__title')).toContainText(/Order by Monday, /);
  await expect(page.locator('.shop-group .shop-item__name', { hasText: 'Chicken' })).toHaveCount(0);
  await expect(page.locator('.shop-group .shop-item__name', { hasText: 'Soy sauce' })).toHaveCount(1);
  await page.screenshot({ path: 'test-results/creamery-1-list.png' });
  // "link ... directly into each of those items": the row opens its own page
  // at the creamery, and still fits a phone's width.
  await expect(box.locator('.shop-item__creamery-link').first()).toHaveAttribute('href', 'https://store.southmountaincreamery.com/p/shop/item/11/chicken-thighs-boneless');
  expect(await box.evaluate((el) => el.scrollWidth <= Math.ceil(el.getBoundingClientRect().width))).toBe(true);

  // "compose a message to Carrie": the order goes to the share sheet as one text.
  await page.evaluate(() => { navigator.share = async (data) => { window.__shared = data; }; });
  await box.getByRole('button', { name: 'Send the order to Carrie' }).click();
  const shared = await page.evaluate(() => window.__shared?.text || '');
  expect(shared).toMatch(/^Creamery order, closes Monday, /);
  expect(shared).toContain('- Chicken - Thighs - Boneless (2 lb)');
  expect(shared).toContain('https://store.southmountaincreamery.com/p/shop/item/11/chicken-thighs-boneless');

  await box.getByRole('button', { name: /is in the creamery order/ }).click();
  await expect.poll(async () => (await read(request, `${HAT}/grocery-catalog/th/boughtAt`))?.shop).toBe('creamery');

  // Moving soy sauce to the creamery by hand, in its sheet.
  await page.locator('.shop-item__main', { hasText: 'Soy sauce' }).click();
  await page.getByRole('button', { name: 'The creamery' }).click();
  await expect.poll(async () => (await read(request, `${HAT}/shopping-list/soy/shop`))).toBe('creamery');
  await page.screenshot({ path: 'test-results/creamery-2-sheet.png' });
  // With no creamery item behind it, the sheet's link opens the store.
  await expect(page.locator('section[aria-label="At the creamery"] a')).toHaveAttribute('href', /southmountaincreamery\.com\/p\/shop\/addons/);
});

// Planning the shop is asked for (store/menu.js shopPlanDue): "Plan the shop"
// asks for a fresh menu, and its buy list goes on the list when it lands,
// Harris Teeter food in the aisles and creamery food in its box.
test('"Plan the shop" puts the new menu\'s buying on the list', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, {
    milk: { id: 'milk', name: 'Milk', ht: product('1', 'HT 2% Milk', '1 gal', { number: 61, label: 'Dairy', side: 'L', bay: 1 }, 4.39, 0, ['Dairy']) }
  });
  await put(request, `${HAT}/shopping-list`, null);
  await put(request, `${HAT}/shopPlan`, null);
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  await put(request, `fridge/${FRIDGE}/timers`, Object.fromEntries(['Pasta', 'Rice', 'Beans', 'Cheese', 'Bread'].map((title, i) => [`t${i}`, { title, quantity: 1, expiryDate: '2027-06-01T00:00:00.000Z' }])));
  await put(request, `fridge/${FRIDGE}/menu`, null);
  await put(request, `fridge/${FRIDGE}/menuJob`, null);

  let asked = 0;
  await page.route('**/scan**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      if (body.store) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) });
      asked += 1;
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000009', status: 'pending' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'done',
        kind: 'menu',
        menu: {
          note: 'Low on milk.',
          dinners: [],
          buy: [{ name: 'Milk', amount: '1 gal', why: 'out of it', shop: 'store' }, { name: 'Chicken - Thighs - Boneless', amount: '2 lb', why: 'stir fry all three eat', shop: 'creamery', creameryId: '11' }],
          tryNext: [],
          creamery: { orderBy: '2099-12-21', arrives: '2099-12-24' }
        }
      })
    });
  });

  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-plan__go')).toHaveText(/Plan the shop/, { timeout: 20000 });
  await expect(page.locator('.shop-item')).toHaveCount(0);
  await page.getByRole('button', { name: /Plan the shop/ }).click();
  await expect(page.locator('.shop-plan__note')).toContainText('Planned: 2 to buy, 1 of them from the creamery', { timeout: 30000 });
  expect(asked).toBe(1);
  await expect(page.locator('.shop-group', { hasText: 'Dairy' })).toContainText('Milk');
  await expect(page.locator('.shop-creamery')).toContainText('Chicken - Thighs - Boneless');
  const plan = await read(request, `${HAT}/shopPlan`);
  expect(plan.wanted).toBeUndefined();
  expect(plan.appliedAt).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/plan-shop.png' });
});

// A photo of what to look for (2026-12-18): a Harris Teeter food's sheet shows
// the store's picture of its product, a creamery row the creamery's picture
// (looked up by its item id). Both photos are served by the stores; the
// creamery lookup goes to its public catalog search, stood in for here.
test('a food’s sheet shows a photo of it', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 678 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, {
    fen: { id: 'fen', name: 'Fennel', ht: product('0000000004515', 'Fresh Fennel', '1 lb', null, 0, 0, ['Produce']) },
    th: { id: 'th', name: 'Chicken thighs', ht: product('9', 'HT Boneless Chicken Thighs', '1 lb', null, 4.99, 0, ['Meat & Seafood']) }
  });
  await put(request, `${HAT}/shopping-list`, {
    fen: { id: 'fen', groceryId: 'fen', quantity: 1, source: 'manual', purchased: false },
    th: { id: 'th', groceryId: 'th', quantity: 1, source: 'manual', purchased: false, shop: 'creamery', creameryId: '6749' }
  });
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));
  let asked = '';
  await page.route('**algolia.net/**', (route) => {
    asked = route.request().postData() || '';
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ hits: [{ ImgPaths: ['/Home/Images/Items/_formatted/chickenthigh_Desktop_20240807120805.jpg'] }] }) });
  });
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  await page.route('**/product/images/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
  await page.route('**cdn.southmountaincreamery.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: pixel }));

  await navigateDirectly(page, '/shopping-list');
  // On the list itself, every row carries its photo (2026-12-20), and the
  // ticks still sit on the right edge with nothing spilling.
  await expect(page.locator('.shop-item', { hasText: 'Fennel' }).locator('.shop-item__photo img')).toHaveAttribute('src', 'https://www.kroger.com/product/images/medium/front/0000000004515', { timeout: 10000 });
  await expect(page.locator('.shop-creamery .shop-item__photo img')).toHaveAttribute('src', /chickenthigh_Desktop/, { timeout: 10000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), 'the page must not scroll sideways').toBe(false);
  await page.screenshot({ path: 'test-results/ht-row-photos.png' });
  await page.locator('.shop-item__main', { hasText: 'Fennel' }).click();
  await expect(page.locator('.shop-ht__photo')).toHaveAttribute('src', 'https://www.kroger.com/product/images/large/front/0000000004515', { timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.locator('.modal .btn-close, .modal [aria-label="Close"]').first().click().catch(() => {});
  await expect(page.locator('.modal.show')).toHaveCount(0, { timeout: 5000 });

  await page.locator('.shop-creamery .shop-item__main, .shop-creamery .shop-item__name', { hasText: 'Chicken thighs' }).first().click();
  await expect(page.locator('section[aria-label="At the creamery"] .shop-ht__photo'))
    .toHaveAttribute('src', 'https://cdn.southmountaincreamery.com/Home/Images/Items/_formatted/chickenthigh_Desktop_20240807120805.jpg', { timeout: 10000 });
  expect(asked).toContain('objectID:6749');
  await expect(page.locator('section[aria-label="At the creamery"] a')).toHaveAttribute('href', /\/p\/shop\/item\/6749\//);
  // Scrolling in the sheet must not scroll the list behind it (Matt,
  // 2026-12-20): the page is pinned while it is open and put back after.
  await expect(page.locator('body')).toHaveCSS('position', 'fixed');
  const before = await page.evaluate(() => document.body.style.top);
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 600);
  expect(await page.evaluate(() => document.body.style.top)).toBe(before);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed');
});

// A map of the store (src/store/storeMap.js, StoreMap.vue; Matt, 2026-12-20:
// "I don't know where cooler 51 is, so it'd be great if there was a map ... I
// can touch on the map where they are, and then you'll know how to map our
// trajectory through the store"). The list's rows are numbered dots in the
// list's order; what he says about a place both moves it on the list and draws
// it on the map; a food the store can't place can be marked with a tap.
test('saying where a place is moves it on the list and draws it on the map; a tapped spot and moving by hand work too', async ({ page, request }) => {
  await page.setViewportSize({ width: 382, height: 760 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/storeMap`, null);
  await put(request, `${HAT}/shopPlan`, null);
  await put(request, `${HAT}/grocery-catalog`, {
    eggs: { id: 'eggs', name: 'Eggs', ht: product('1', 'Large Eggs', '12 ct', { number: 63, label: 'Dairy', side: 'B', bay: 1 }, 2.69, 0, ['Dairy']) },
    cm: { id: 'cm', name: 'Coconut milk', ht: product('2', 'Coconut Milk', '13.5 fl oz', { number: 1, label: '', side: 'L', bay: 12 }, 2.19, 0, ['International']) },
    pasta: { id: 'pasta', name: 'Pasta', ht: product('7', 'Rotini', '1 lb', { number: 2, label: '', side: 'R', bay: 3 }, 1.5, 0, ['Pasta']) },
    ban: { id: 'ban', name: 'Banana', ht: product('3', 'Bananas', '1 lb', null, 0.59, 0, ['Produce']) },
    peas: { id: 'peas', name: 'Frozen peas', ht: product('8', 'Peas', '12 oz', { number: 51, label: 'Frozen', side: 'R', bay: 9 }, 2, 0, ['Frozen']) },
    shoots: { id: 'shoots', name: 'Pea shoots', ht: { missing: true, at: now } }
  });
  await put(request, `${HAT}/shopping-list`, Object.fromEntries(['eggs', 'cm', 'pasta', 'ban', 'peas', 'shoots'].map((g) => [g, { id: g, groceryId: g, quantity: 1, source: 'manual', purchased: false }])));
  await put(request, `${HAT}/fridgeKey`, JSON.stringify(FRIDGE));
  let placeAsked = null;
  await page.route('**/scan**', (route) => {
    const req = route.request();
    const body = req.method() === 'POST' ? JSON.parse(req.postData() || '{}') : null;
    if (body?.pantry?.kind === 'place') { placeAsked = body.pantry; return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000011', status: 'pending' }) }); }
    if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'done', kind: 'place', understood: true, name: 'End of aisle 2, freezer case', after: 'aisle-2', spot: { kind: 'aisle-end', aisle: 2, end: 'back' }, reply: 'Put it after aisle 2.' }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) });
  });

  await put(request, `${HAT}/storePlaces`, null);
  await navigateDirectly(page, '/shopping-list');
  await expect(page.locator('.shop-item__name', { hasText: 'Eggs' })).toBeVisible({ timeout: 20000 });

  // "I want to explain in my own words ... where it is ... if I say it's in
  // the case at the end of aisle 7 ... it needs to come in at the appropriate
  // spot": he says it in the food's sheet, the reader (stood in for) names the
  // place and says what it follows, and the list moves it there.
  const peasRow = page.locator('.shop-item', { hasText: 'Frozen peas' });
  await expect(peasRow.locator('.shop-meta')).toContainText('Case 51, right side, bay 9');
  expect(await page.locator('.shop-group__label').allTextContents()).toEqual(['Not at Harris Teeter', 'Produce', 'Aisle 1', 'Aisle 2', 'Dairy', 'Frozen']);
  await peasRow.locator('.shop-item__main').click();
  await page.getByLabel('Where is Case 51? Tell me').fill("it's in the freezer case at the end of aisle two");
  await page.locator('.shop-place').getByRole('button', { name: 'Work it out' }).click();
  await expect(page.locator('.shop-place__note--done')).toContainText('Got it: “End of aisle 2, freezer case”, after Aisle 2 on your walk.', { timeout: 15000 });
  expect(placeAsked).toMatchObject({ kind: 'place', about: 'place', what: 'Case 51', foods: ['Frozen peas'] });
  expect(placeAsked.walk.map((p) => p.key)).toContain('aisle-2');
  expect(placeAsked.walk.map((p) => p.key)).not.toContain('case-51');
  await expect.poll(async () => read(request, `${HAT}/storePlaces/case-51`), { timeout: 8000 }).toMatchObject({ name: 'End of aisle 2, freezer case', after: 'aisle-2' });
  await page.screenshot({ path: 'test-results/place-said-sheet.png' });
  await page.getByRole('button', { name: 'Cancel' }).click();
  // Under his heading the row says only the rest.
  await expect(peasRow.locator('.shop-meta')).toHaveText('Right side, bay 9');
  // The frozen peas now come straight after aisle 2, under his words.
  expect(await page.locator('.shop-group__label').allTextContents()).toEqual(['Not at Harris Teeter', 'Produce', 'Aisle 1', 'Aisle 2', 'End of aisle 2, freezer case', 'Dairy']);
  // And the walk he is building says so.
  await page.locator('.shop-walk summary').click();
  await expect(page.locator('.shop-walk__yours')).toHaveText(['End of aisle 2, freezer case (Frozen, Case 51)']);
  await page.screenshot({ path: 'test-results/place-walk.png', fullPage: true });
  await page.getByRole('button', { name: 'Map of the store' }).click();
  const map = page.locator('.smap');
  // Five of the six are placed by the store's own data; pea shoots are not.
  await expect(map.locator('.smap__dot')).toHaveCount(5);
  await expect(map.locator('.smap__unplaced li')).toHaveCount(1);
  await expect(map.locator('[data-block="case-51"]')).toHaveCount(1);
  await expect(map.locator('[data-block="aisle-9"]')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/map-1-guess.png', fullPage: true });

  // A tap on a dot says what it is.
  await map.locator('[data-dot="cm"]').click({ force: true });
  await expect(map.locator('.smap__card')).toContainText('Coconut milk');
  await expect(map.locator('.smap__card')).toContainText('Aisle 1');

  // He found the pea shoots: mark them on the map.
  await map.getByRole('button', { name: 'Show where Pea shoots is' }).click();
  await expect(map).toContainText('Tap the map where Pea shoots is');
  const box = await map.locator('.smap__svg').boundingBox();
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.75);
  await expect.poll(async () => (await read(request, `${HAT}/grocery-catalog/shoots/spot`)) || null, { timeout: 8000 }).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
  await expect(map.locator('.smap__dot')).toHaveCount(6);
  await expect(map.locator('.smap__unplaced')).toHaveCount(0);

  // What he said drew the place: the freezer case sits at the back end of
  // aisle 2 (even aisles finish at the back), and is no longer a guess.
  const caseBox = await map.locator('[data-block="case-51"] rect').boundingBox();
  const aisleTwo = await map.locator('[data-block="aisle-2"] rect').boundingBox();
  expect(caseBox.y + caseBox.height).toBeLessThanOrEqual(aisleTwo.y + 1);
  expect(Math.abs((caseBox.x + caseBox.width / 2) - (aisleTwo.x + aisleTwo.width / 2))).toBeLessThan(12);
  await expect(map.locator('[data-block="case-51"] rect')).not.toHaveClass(/smap__block--guess/);
  await expect(map.locator('[data-block="produce"] rect')).toHaveClass(/smap__block--guess/);
  await expect(map).toContainText("1 place is where you've said");
  // The dots are numbered in the list's own order.
  const listOrder = await page.locator('.shop-group .shop-item__name').allTextContents();
  await map.locator('.smap__dot').nth(0).click({ force: true });
  await expect(map.locator('.smap__card-name')).toContainText(listOrder[0].trim());
  await page.screenshot({ path: 'test-results/map-2-said.png', fullPage: true });

  // Moving things by hand still works, and never reorders the list.
  await map.getByRole('button', { name: 'Or move things by hand' }).click();
  await expect(map.locator('.smap__dot')).toHaveCount(0);
  const lane = await map.locator('[data-block="aisle-5"] rect').boundingBox();
  await page.mouse.click(lane.x + lane.width / 2, lane.y + lane.height / 2);
  await map.getByRole('button', { name: 'Bay 1 at the other end' }).click();
  await map.getByRole('button', { name: 'Keep it like this' }).click();
  await expect.poll(async () => (await read(request, `${HAT}/storeMap`))?.aisles?.bayOneNear, { timeout: 8000 }).toBe(true);
  await expect(map.locator('.smap__dot')).toHaveCount(6);
  expect(await page.locator('.shop-group .shop-item__name').allTextContents()).toEqual(listOrder);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), 'the page must not scroll sideways').toBe(false);
  await put(request, `${HAT}/storeMap`, null);
  await put(request, `${HAT}/storePlaces`, null);
});
