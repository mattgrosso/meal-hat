const { test, expect } = require('@playwright/test');

// One at a time: every test here writes the same household in the emulator,
// so two running together read each other's fixtures.
test.describe.configure({ mode: 'serial' });
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The revamp's home screen (Matt, 2026-12-16: "As soon as I do a fridge
// check, the app should figure out what meals we can make ... and tell me
// what to buy when I go shopping").
//
// The menu is written by Claude; here one is seeded, already current, so
// nothing asks. Seeded after the app has created the hat, like the other
// specs that give the tester a fridge.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const KEY = 'tonighttonighttonighttonight1234';
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

test('home is tonight: what can be cooked, by how long there is, with the shopping following the menu', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const step = { title: 'Boil the water', text: 'Big pot, salted.' };
  const at = Date.now();
  await put(`${HAT}/grocery-catalog/tn-garlic`, { id: 'tn-garlic', name: 'Garlic', defaultAisle: 4 });
  await put(`${HAT}/meals/tn-meal`, { id: 'tn-meal', name: 'TN Pesto Pasta', minDaysBetween: 7, ingredients: [{ groceryItemId: 'tn-garlic', quantity: 1 }] });
  await put(`fridge/${KEY}`, {
    templates: { tn: { title: 'TN Pasta', days: 300 } },
    timers: { pasta: { title: 'TN Pasta', expiryDate: inDays(300) }, pesto: { title: 'TN Pesto', expiryDate: inDays(20) }, flour: { title: 'TN Flour', expiryDate: inDays(200) } },
    menuWanted: at,
    menu: {
      madeAt: at,
      madeFor: at,
      note: 'Plenty of pasta, short on fresh food.',
      dinners: [
        { id: 'd1', name: 'TN Pesto Pasta', kind: 'standby', minutes: 20, line: 'Any shape.', forCarrie: '', basics: ['salt'], uses: [{ cardId: 'pasta', amount: '1 box', packages: 1 }, { cardId: 'pesto', amount: 'the jar', packages: 1 }], steps: [step, { title: 'Drop the pasta', text: 'Stir once.', timer: { label: 'Pasta', minutes: 9 } }], finish: 'Bowls.' },
        { id: 'd2', name: 'TN Pizza', kind: 'new', minutes: 70, line: 'From the flour.', forCarrie: 'Her half has no pepperoni.', basics: [], uses: [{ cardId: 'flour', amount: '4 cups', packages: 0.25 }], steps: [step, step], finish: 'Slices.' },
        { id: 'd3', name: 'TN Lasagna', kind: 'standby', minutes: 75, line: 'Needs ricotta.', forCarrie: '', basics: [], uses: [{ cardId: 'gone', title: 'TN Ricotta', amount: '15 oz', packages: 1 }], steps: [step, step], finish: '' }
      ],
      buy: [{ name: 'Garlic', amount: '1 head', why: 'brings back aglio e olio' }, { name: 'TN Gnocchi', amount: '1 package', why: 'a new one to try' }]
    }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(KEY));
  // "Plan the shop" was asked for before this menu was made (store/menu.js
  // shopPlanDue): without it a new menu leaves the list alone.
  await put(`${HAT}/shopPlan`, { wanted: at - 1 });

  await page.reload();
  const summary = page.getByTestId('tonight-summary');
  await expect(summary.locator('.rv-summary__headline')).toHaveText('2 dinners in the house', { timeout: 15000 });
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});
  const names = () => page.getByTestId('tonight-dinners').locator('.rv-dinner__name').allTextContents();
  expect(await names()).toEqual(['TN Pesto Pasta', 'TN Pizza']);
  await expect(page.locator('.rv-more summary')).toHaveText("1 more once you've shopped");
  // A used-up card is gone from the house; the menu kept its name.
  await expect(page.locator('.rv-more li')).toContainText('needs tn ricotta');

  // How long is there?
  await page.getByRole('button', { name: '30 min' }).click();
  expect(await names()).toEqual(['TN Pesto Pasta']);
  await page.getByRole('button', { name: '45+' }).click();
  expect(await names(), 'a long night leads with the long dinner').toEqual(['TN Pizza', 'TN Pesto Pasta']);
  await page.screenshot({ path: 'test-results/tonight.png' });

  // The planned shop's buying goes on the list, and the plan is closed.
  await expect.poll(async () => Object.values(await read(`${HAT}/shopping-list`) || {}).filter((row) => row.menuStamp === at).length, { timeout: 8000 }).toBe(2);
  const catalog = Object.values(await read(`${HAT}/grocery-catalog`));
  expect(catalog.find((food) => food.name === 'TN Gnocchi'), 'a new food joins the catalog').toBeTruthy();

  // A dinner's own page, and the way to cook it.
  await page.locator('.rv-dinner', { hasText: 'TN Pizza' }).click();
  await expect(page.locator('.rv-carrie')).toContainText('Her half has no pepperoni.');
  await expect(page.locator('.rv-steps li')).toHaveCount(2);
  await expect(page.getByTestId('dinner-cook')).toHaveAttribute('href', `#/kitchen?cook=menu-${at}-d2`);
  await page.screenshot({ path: 'test-results/dinner.png' });
  await page.goBack();
  await expect(page.getByTestId('tonight-summary')).toBeVisible();

  // A dinner the house is short for says what it lacks, and puts just that on the list when asked.
  await navigateDirectly(page, '/dinner/d3');
  await expect(page.getByTestId('dinner-short')).toContainText('TN Ricotta');
  await expect(page.getByTestId('dinner-cook')).toHaveCount(0);
  await page.getByTestId('dinner-missing').click();
  await expect(page.getByTestId('dinner-missing-said')).toContainText('On the list: TN Ricotta.');
  await page.screenshot({ path: 'test-results/dinner-missing.png' });
  const ricotta = Object.values(await read(`${HAT}/grocery-catalog`)).find((food) => food.name === 'TN Ricotta');
  const rows = Object.values(await read(`${HAT}/shopping-list`) || {}).filter((row) => row.groceryId === ricotta?.id);
  expect(rows.map((row) => row.fromMenu)).toEqual(['15 oz: for TN Lasagna']);
  expect(rows[0].menuStamp, 'a hand row: Plan the shop leaves it alone').toBeUndefined();
  const logged = Object.values(await read(`${HAT}/changes`) || {}).filter((entry) => entry.food === 'TN Ricotta');
  expect(logged.map((entry) => entry.what)).toEqual(['added']);
  await navigateDirectly(page, '/');
  await expect(page.getByTestId('tonight-summary')).toBeVisible();

  // The four places.
  await page.getByTestId('tab-likes').click();
  await expect(page.getByTestId('likes-list')).toContainText('TN Pesto Pasta');
  await page.getByTestId('tab-shopping').click();
  await expect(page).toHaveURL(/#\/shopping-list/);
  await page.getByTestId('tab-tonight').click();
  await expect(page.getByTestId('tonight-summary')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${KEY}`, 'null');
});

// On Matt's iPhone Duo, inside the iOS shell, the phone's side column is the
// navigation: the same four places as bands, and no tab bar. The shell is
// stood in for the way ~/code/tools/ios-shell/look.mjs does it (its mark in
// the user agent, the column forced on, since a browser has no such inset).
test('on the Duo the side column carries the four places and the tab bar goes', async ({ browser, request }) => {
  const context = await browser.newContext({
    viewport: { width: 466, height: 678 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 HouseShell/1'
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__shellStatus = { bottom: 60, regions: [] };
    const force = () => {
      const root = document.documentElement;
      root.classList.add('shell-column');
      root.style.setProperty('--shell-column', '84px');
      root.style.setProperty('--shell-status', '60px');
    };
    addEventListener('DOMContentLoaded', () => { force(); setInterval(force, 200); });
  });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const step = { title: 'Boil the water', text: 'Big pot, salted.' };
  const at = Date.now();
  const key = 'duoduoduoduoduoduoduoduoduoduo12';
  await put(`fridge/${key}`, {
    templates: { tn: { title: 'DU Pasta', days: 300 } },
    timers: { pasta: { title: 'DU Pasta', expiryDate: inDays(300) }, dogs: { title: 'DU Hot Dogs', expiryDate: inDays(9) } },
    menuWanted: at,
    menu: {
      madeAt: at,
      madeFor: at,
      note: 'A note from the kitchen.',
      buy: [],
      dinners: [
        { id: 'd1', name: 'DU Pesto Pasta with Asparagus and Zucchini', kind: 'twist', minutes: 20, line: 'Cavatappi for rotini, with the asparagus cooked in the pasta water.', forCarrie: '', basics: [], uses: [{ cardId: 'pasta', amount: '1 box', packages: 1 }], steps: [step, step], finish: '' },
        { id: 'd2', name: 'DU Hot Dogs', kind: 'standby', minutes: 15, line: 'Theirs.', forCarrie: 'Veggie dogs in their own skillet.', basics: [], uses: [{ cardId: 'dogs', amount: '3', packages: 0.4 }], steps: [step, step], finish: '' }
      ]
    }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(key));
  await page.reload();
  await expect(page.getByTestId('tonight-summary').locator('.rv-summary__headline')).toHaveText('2 dinners in the house', { timeout: 15000 });
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});

  expect(await page.locator('.shell-band').allTextContents().then((all) => all.map((t) => t.trim()))).toEqual(['Tonight', 'Shopping', 'The house', 'Our dinners', 'Settings', 'Back']);
  await expect(page.locator('.shell-band.is-on')).toHaveText('Tonight');
  await expect(page.locator('.tabbar')).toBeHidden();
  // The page keeps clear of the column, and nothing runs under it or off the side.
  const fits = await page.evaluate(() => {
    const column = document.querySelector('nav.shell-column').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.rv-dinner, .rv-summary, .rv-chips')].map((el) => el.getBoundingClientRect());
    return { clear: cards.every((r) => r.right <= column.left + 1), wide: document.documentElement.scrollWidth > window.innerWidth };
  });
  expect(fits).toEqual({ clear: true, wide: false });
  await page.screenshot({ path: 'test-results/duo-tonight.png' });

  await page.locator('.shell-band', { hasText: 'Our dinners' }).click();
  await expect(page.locator('.likes-screen')).toBeVisible();
  await expect(page.locator('.shell-band.is-on')).toHaveText('Our dinners');

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${key}`, 'null');
  await context.close();
});

// Cooking, inside Meal Hat (the screens moved over from the cooking course on
// 2026-12-16): "Cook it" opens the dinner, it walks through, and "Finished"
// takes the food out of the house and comes back to Tonight.
test('cooking a dinner from Tonight uses its food up and logs it', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const at = Date.now();
  const key = 'cookcookcookcookcookcookcookcook';
  await put(`fridge/${key}`, {
    templates: { ck: { title: 'CK Pasta', days: 300 } },
    timers: { pasta: { title: 'CK Pasta', expiryDate: inDays(300) }, pesto: { title: 'CK Pesto', expiryDate: inDays(20), quantity: 2 } },
    menuWanted: at,
    menu: {
      madeAt: at,
      madeFor: at,
      note: '',
      buy: [],
      dinners: [
        {
          id: 'd1',
          name: 'CK Pesto Pasta',
          kind: 'standby',
          minutes: 20,
          line: 'Any shape.',
          forCarrie: '',
          basics: ['salt'],
          finish: 'Bowls.',
          uses: [{ cardId: 'pasta', amount: '1 box', packages: 1 }, { cardId: 'pesto', amount: 'half the jars', packages: 1 }],
          steps: [{ title: 'Boil the water', text: 'Big pot, salted.' }, { title: 'Drop the pasta', text: 'Stir once.', timer: { label: 'Pasta', minutes: 9 } }, { title: 'Toss with pesto', text: 'Drain and toss.' }]
        }
      ]
    }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(key));
  await page.reload();
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});
  await page.locator('.rv-dinner', { hasText: 'CK Pesto Pasta' }).click({ timeout: 15000 });
  await page.getByTestId('dinner-cook').click();

  await expect(page.locator('.gather')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.gather')).toContainText('CK Pasta');
  await expect(page.locator('.tabbar')).toBeHidden();
  await page.getByRole('button', { name: /Got it all/ }).click();
  await expect(page.locator('.cook__step-title')).toHaveText('Boil the water');
  // Where the cook has got to is kept for the household (store/cookingNow.js).
  await expect.poll(async () => (await read(`${HAT}/cooking/kitchen/now`)) || {}, { timeout: 8000 }).toMatchObject({ name: 'CK Pesto Pasta', phase: 'steps', step: 0, steps: 3 });
  await page.getByRole('button', { name: /^Done\. Next/ }).click();
  await page.getByRole('button', { name: /Start 9 min timer/ }).click();
  await expect(page.locator('.ktimer__label')).toHaveText('Pasta');
  await page.getByRole('button', { name: /Done\. Dinner is ready/ }).click();
  // Matt, 2026-12-22: say whether you liked it, and leave a note.
  await page.getByTestId('cook-comment').fill('More basil next time');
  await page.getByRole('button', { name: 'Finished' }).click();

  await expect(page.getByTestId('tonight-summary')).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => (await read(`fridge/${key}/timers`)) || {}, { timeout: 8000 }).toEqual({ pesto: { title: 'CK Pesto', expiryDate: expect.any(String), quantity: 1 } });
  const logged = Object.entries(await read(`${HAT}/cooking/kitchen/log`) || {}).find(([, entry]) => entry.name === 'CK Pesto Pasta');
  expect(logged[1]).toMatchObject({ menu: true, saidMinutes: 20 });
  expect(Object.values(logged[1].reviews)).toEqual([{ comment: 'More basil next time', at: expect.any(Number) }]);
  expect(await read(`${HAT}/cooking/kitchen/now`)).toBeNull();
  await expect(page.getByTestId('ate-review'), 'the one who said it is not asked again').toBeHidden();

  // Everyone else is asked "How was it?" on Tonight (the notice opens it).
  await put(`${HAT}/cooking/kitchen/log/${logged[0]}/reviews`, 'null');
  await page.goto('/#/?ate=1');
  const review = page.getByTestId('ate-review');
  await expect(review).toContainText('CK Pesto Pasta', { timeout: 15000 });
  await page.screenshot({ path: 'test-results/ate-review.png' });
  await page.getByTestId('ate-review-yes').click();
  await page.getByTestId('ate-review-comment').fill('Loved it');
  await page.getByTestId('ate-review-save').click();
  await expect(review).toBeHidden({ timeout: 8000 });
  expect(Object.values(await read(`${HAT}/cooking/kitchen/log/${logged[0]}/reviews`))).toEqual([{ liked: 'yes', comment: 'Loved it', at: expect.any(Number) }]);

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${key}`, 'null');
});

// Matt, 2026-12-22: his daughter cooked grilled cheese and soup and nobody
// tapped Finished. Tonight (opened from the "How was ...?" notice) offers
// "We ate it", which does what Finished does.
test('a dinner left without Finished can be said eaten from Tonight', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const at = Date.now();
  const key = 'ateateateateateateateateateateat';
  await put(`fridge/${key}`, {
    timers: { bread: { title: 'AT Bread', expiryDate: inDays(9) }, soup: { title: 'AT Soup', expiryDate: inDays(300), quantity: 3 } },
    menuWanted: at,
    // The menu it came from (no uses, so Tonight doesn't offer it): where a "Yes, again" finds its steps.
    menu: { madeAt: at, madeFor: at, note: '', buy: [], dinners: [{ id: 'd7', name: 'AT Grilled Cheese and Soup', kind: 'new', minutes: 20, line: '', forCarrie: '', basics: [], uses: [{ cardId: 'gone', amount: '1', packages: 1 }], steps: [{ title: 'Butter', text: 'Butter the bread.' }, { title: 'Grill', text: 'Grill it golden.' }], finish: 'Dunk it.' }] }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(key));
  await put(`${HAT}/grocery-catalog/at-bread`, { id: 'at-bread', name: 'AT Bread' });
  await put(`${HAT}/cooking/kitchen/log`, 'null');
  await put(`${HAT}/cooking/kitchen/now`, {
    mealId: `menu-${at}-d7`,
    name: 'AT Grilled Cheese and Soup',
    minutes: 20,
    kind: 'new',
    basedOn: null,
    uses: [{ cardId: 'bread', amount: '4 slices', packages: 1 }, { cardId: 'soup', amount: '1 can', packages: 1 }],
    steps: 4,
    step: 3,
    phase: 'steps',
    startedAt: at - 2 * 3600000,
    at: at - 90 * 60000,
    timeChoice: null
  });
  await navigateDirectly(page, '/?ate=1');

  const box = page.getByTestId('ate-waiting');
  await expect(box).toContainText('Cooked earlier', { timeout: 15000 });
  await expect(box).toContainText('AT Grilled Cheese and Soup');
  await expect(box).toContainText('went through every step');
  await page.screenshot({ path: 'test-results/ate-1-box.png' });
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.getBoundingClientRect().width]);
  expect(width[0]).toBeLessThanOrEqual(Math.ceil(width[1]));
  await box.getByRole('button', { name: 'Yes, again' }).click();
  await box.getByRole('button', { name: 'About right' }).click();
  await expect(page.getByTestId('ate-yes')).toBeEnabled({ timeout: 15000 });
  await page.getByTestId('ate-yes').click();

  await expect(box).toBeHidden({ timeout: 8000 });
  await expect.poll(async () => (await read(`fridge/${key}/timers`)) || {}, { timeout: 8000 }).toEqual({ soup: { title: 'AT Soup', expiryDate: expect.any(String), quantity: 2 } });
  const log = Object.values(await read(`${HAT}/cooking/kitchen/log`) || {});
  expect(log.find((entry) => entry.name === 'AT Grilled Cheese and Soup')).toMatchObject({ menu: true, verdict: 'again', amount: 'right', saidLater: expect.any(Number) });
  expect(await read(`${HAT}/cooking/kitchen/now`)).toBeNull();
  await expect(page.getByTestId('ate-else-open')).toBeVisible();

  // "Yes, again" made it one of Our dinners, its steps as how it's made.
  const meals = Object.entries(await read(`${HAT}/meals`) || {}).filter(([, meal]) => meal.name === 'AT Grilled Cheese and Soup');
  expect(meals).toHaveLength(1);
  expect(meals[0][1]).toMatchObject({ how: 'Butter the bread. Grill it golden. Dunk it.', ingredients: [{ groceryItemId: 'at-bread', quantity: 1 }], fromMenu: `menu-${at}-d7` });
  await page.getByTestId('tab-likes').click();
  await expect(page.getByTestId('likes-list')).toContainText('AT Grilled Cheese and Soup');
  await expect(page.getByTestId('likes-list')).toContainText('AT Bread');

  await put(`${HAT}/meals/${meals[0][0]}`, 'null');
  await put(`${HAT}/grocery-catalog/at-bread`, 'null');
  await put(`${HAT}/cooking/kitchen/log`, 'null');
  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${key}`, 'null');
});

// "We made something else tonight" (Matt, 2026-12-20: "tap and just tell the
// app on the tablet on the wall in the kitchen, hey, we made homemade pizza
// tonight ... so that you can subtract those things from the household").
// The reader's answer is stood in for; the screen confirms, takes the food out
// and logs the dinner.
test('telling the kitchen we made something else takes its food out', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const at = Date.now();
  const key = 'elseelseelseelseelseelseelseelse';
  await put(`fridge/${key}`, {
    timers: { flour: { title: 'ME Flour', expiryDate: inDays(-30), quantity: 2 }, mozz: { title: 'ME Mozzarella', expiryDate: inDays(5) }, eggs: { title: 'ME Eggs', expiryDate: inDays(5) } },
    menuWanted: at,
    menu: { madeAt: at, madeFor: at, note: '', buy: [], dinners: [{ id: 'd1', name: 'ME Omelette', kind: 'standby', minutes: 10, line: '', forCarrie: '', basics: [], finish: '', uses: [{ cardId: 'eggs', amount: '6 eggs', packages: 0.5 }], steps: [{ title: 'Cook', text: 'Cook it.' }] }] }
  });
  await put(`${HAT}/cooking/kitchen/log`, 'null');
  await put(`${HAT}/fridgeKey`, JSON.stringify(key));

  let asked = null;
  await page.route('**/scan**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      if (body.pantry?.kind !== 'cooked') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'failed', error: 'not in this test' }) });
      asked = body.pantry;
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000009', status: 'pending' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'done', kind: 'cooked', understood: true, name: 'Homemade Pizza', reply: 'Homemade pizza.', uses: [{ cardId: 'flour', amount: '4 cups', packages: 0.25 }, { cardId: 'mozz', amount: 'the whole bag', packages: 1 }, { cardId: 'eggs', amount: '1 egg', packages: 0.1 }] })
    });
  });

  await navigateDirectly(page, '/kitchen');
  await page.getByRole('button', { name: 'We made something else' }).click({ timeout: 15000 });
  const panel = page.getByTestId('made-else');
  await panel.getByTestId('made-tonight').click();
  await panel.getByLabel('What you made').fill('we made homemade pizza tonight');
  await panel.getByRole('button', { name: "That's it" }).click();

  await expect(panel.locator('.tonight__name')).toHaveText('Homemade Pizza', { timeout: 15000 });
  expect(asked.said).toBe('we made homemade pizza tonight');
  // A card past its guessed date is still in the house and still sent.
  expect(asked.inventory.map((c) => c.id).sort()).toEqual(['eggs', 'flour', 'mozz']);
  await expect(panel.locator('.made__uses li')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/made-else-confirm.png' });
  // Nothing has left the house yet; and the egg was a wrong guess.
  expect(Object.keys(await read(`fridge/${key}/timers`))).toHaveLength(3);
  await panel.getByRole('button', { name: 'Leave ME Eggs alone' }).click();
  await panel.getByRole('button', { name: "That's right" }).click();

  await expect.poll(async () => (await read(`fridge/${key}/timers`)) || {}, { timeout: 8000 }).toEqual({
    flour: { title: 'ME Flour', expiryDate: expect.any(String), quantity: 1.75 },
    eggs: { title: 'ME Eggs', expiryDate: expect.any(String) }
  });
  await expect.poll(async () => Object.values(await read(`${HAT}/cooking/kitchen/log`) || {}).find((entry) => entry.name === 'Homemade Pizza') || null, { timeout: 8000 })
    .toMatchObject({ offMenu: true, said: 'we made homemade pizza tonight' });
  // Tonight now shows it as dinner, done.
  await expect(page.getByTestId('made-else')).toHaveCount(0);
  await expect(page.locator('.tonight__block')).toContainText('What it used is out of the house', { timeout: 15000 });
  await page.screenshot({ path: 'test-results/made-else-done.png' });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow, 'the page must not scroll sideways').toBe(false);

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${key}`, 'null');
  await put(`${HAT}/cooking/kitchen/log`, 'null');
});

// Carrie, 2026-12-29, on the tablet: the menu's grilled cheese and soup was
// started, nobody tapped Finished, and what they made was different ("Swiss
// cheese ... Matt had it with ham ... We didn't do the soup part"). "We made
// it differently" tells the reader the dinner they started and her words; only
// what it answers comes out, dated the night it was cooked, and the cook closes.
test('a dinner made differently takes out only what was really used', async ({ page, request }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const at = Date.now();
  const lastStep = at - 20 * 3600000;
  const key = 'diffdiffdiffdiffdiffdiffdiffdiff';
  await put(`fridge/${key}`, {
    timers: { bread: { title: 'MD Sourdough', expiryDate: inDays(5) }, soup: { title: 'MD Tomato Soup', expiryDate: inDays(300), quantity: 2 }, swiss: { title: 'MD Swiss', expiryDate: inDays(20) }, ham: { title: 'MD Ham', expiryDate: inDays(4) } },
    menuWanted: at,
    menu: { madeAt: at, madeFor: at, note: '', buy: [], dinners: [] }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(key));
  await put(`${HAT}/cooking/kitchen/log`, 'null');
  await put(`${HAT}/cooking/kitchen/now`, {
    mealId: `menu-${at}-d9`,
    name: 'MD Grilled Cheese and Soup',
    minutes: 20,
    kind: 'standby',
    basedOn: null,
    uses: [{ cardId: 'bread', amount: '4 slices', packages: 0.5 }, { cardId: 'soup', amount: '1 can', packages: 1 }],
    steps: 4,
    step: 3,
    phase: 'steps',
    startedAt: lastStep - 30 * 60000,
    at: lastStep,
    timeChoice: null
  });

  let asked = null;
  await page.route('**/scan**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      if (body.pantry?.kind !== 'cooked') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'failed', error: 'not in this test' }) });
      asked = body.pantry;
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000010', status: 'pending' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'done', kind: 'cooked', understood: true, name: 'Grilled Cheese with Swiss and Ham', reply: '', uses: [{ cardId: 'bread', amount: '4 slices', packages: 0.5 }, { cardId: 'swiss', amount: '4 slices', packages: 0.3 }, { cardId: 'ham', amount: '2 slices', packages: 0.25 }] })
    });
  });

  await navigateDirectly(page, '/kitchen');
  await page.getByTestId('wall-differently').click({ timeout: 15000 });
  const panel = page.getByTestId('made-else');
  await expect(panel).toContainText('Instead of MD Grilled Cheese and Soup');
  await expect(panel.getByTestId('made-last-night')).toHaveCount(0);
  await panel.getByLabel('What you made').fill('grilled cheese with Swiss, Matt had ham in his, no soup');
  await panel.getByRole('button', { name: "That's it" }).click();
  await expect(panel.locator('.tonight__name')).toHaveText('Grilled Cheese with Swiss and Ham', { timeout: 15000 });
  expect(asked.said).toContain('"MD Grilled Cheese and Soup"');
  expect(asked.said).toContain('MD Tomato Soup (1 can)');
  expect(asked.said.endsWith('grilled cheese with Swiss, Matt had ham in his, no soup')).toBe(true);
  await page.screenshot({ path: 'test-results/made-differently.png' });
  await panel.getByRole('button', { name: "That's right" }).click();

  await expect.poll(async () => (await read(`fridge/${key}/timers`)) || {}, { timeout: 8000 }).toMatchObject({
    bread: { title: 'MD Sourdough', quantity: 0.5 },
    soup: { title: 'MD Tomato Soup', quantity: 2 }
  });
  const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  await expect.poll(async () => Object.values(await read(`${HAT}/cooking/kitchen/log`) || {}).find((entry) => entry.offMenu) || null, { timeout: 8000 })
    .toMatchObject({ name: 'Grilled Cheese with Swiss and Ham', date: day(lastStep), finishedAt: lastStep, instead: { name: 'MD Grilled Cheese and Soup' } });
  expect(await read(`${HAT}/cooking/kitchen/now`)).toBeNull();
  await expect(page.getByTestId('wall-differently')).toHaveCount(0);

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${key}`, 'null');
  await put(`${HAT}/cooking/kitchen/log`, 'null');
});

// Carrie, 2026-12-29: "anytime we make something you should ask if and how we
// modify the recipe". Finished asks "Did you make it as written?"; "We changed
// it" goes to the same reader as "We made it differently", and after "That's
// right" only what it answers comes out of the house. The log keeps her words.
test('Finished asks whether it was made as written, and a change takes out only what was used', async ({ page, request }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const at = Date.now();
  const key = 'chgdchgdchgdchgdchgdchgdchgdchgd';
  await put(`fridge/${key}`, {
    timers: { bread: { title: 'CW Sourdough', expiryDate: inDays(5) }, cheddar: { title: 'CW Cheddar', expiryDate: inDays(20) }, swiss: { title: 'CW Swiss', expiryDate: inDays(20) }, soup: { title: 'CW Tomato Soup', expiryDate: inDays(300), quantity: 2 } },
    menuWanted: at,
    menu: {
      madeAt: at,
      madeFor: at,
      note: '',
      buy: [],
      dinners: [{
        id: 'd1',
        name: 'CW Grilled Cheese and Soup',
        kind: 'standby',
        minutes: 20,
        line: '',
        forCarrie: '',
        basics: [],
        finish: 'Plates.',
        uses: [{ cardId: 'bread', amount: '4 slices', packages: 0.5 }, { cardId: 'cheddar', amount: '4 slices', packages: 0.5 }, { cardId: 'soup', amount: '1 can', packages: 1 }],
        steps: [{ title: 'Butter the bread', text: 'Both sides.' }]
      }]
    }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(key));
  await put(`${HAT}/cooking/kitchen/log`, 'null');

  await page.reload();
  await page.locator('.rv-dinner', { hasText: 'CW Grilled Cheese and Soup' }).click({ timeout: 15000 });
  // The reader's stand-in goes in once the app has loaded: '**/scan**' also matches app modules.
  let asked = null;
  await page.route('**/scan**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      if (body.pantry?.kind !== 'cooked') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'failed', error: 'not in this test' }) });
      asked = body.pantry;
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000011', status: 'pending' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'done', kind: 'cooked', understood: true, name: 'Grilled Cheese with Swiss', reply: '', uses: [{ cardId: 'bread', amount: '4 slices', packages: 0.5 }, { cardId: 'swiss', amount: '4 slices', packages: 1 }] })
    });
  });

  await page.getByTestId('dinner-cook').click();
  await page.getByRole('button', { name: /Got it all/ }).click();
  await page.getByRole('button', { name: /Done\. Dinner is ready/ }).click();

  await expect(page.getByTestId('cook-as-written')).toContainText('Did you make it as written?');
  await page.getByTestId('cook-changed').click();
  await expect(page.getByTestId('cook-finished'), 'Finished waits for the change to be said').toBeDisabled();
  await page.getByTestId('cook-change-text').fill('Swiss instead of cheddar, no soup');
  await page.getByTestId('cook-change-send').click();
  await expect(page.getByTestId('cook-change-uses')).toContainText('CW Swiss', { timeout: 15000 });
  expect(asked.said).toContain('"CW Grilled Cheese and Soup"');
  expect(asked.said.endsWith('Swiss instead of cheddar, no soup')).toBe(true);
  await page.getByTestId('cook-change-yes').click();
  await expect(page.getByTestId('cook-as-written')).toContainText('Finished takes out CW Sourdough and CW Swiss.');
  await page.screenshot({ path: 'test-results/cook-changed.png' });
  await page.getByTestId('cook-finished').click();

  await expect(page.getByTestId('tonight-summary')).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => (await read(`fridge/${key}/timers`)) || {}, { timeout: 8000 }).toEqual({
    bread: { title: 'CW Sourdough', expiryDate: expect.any(String), quantity: 0.5 },
    cheddar: { title: 'CW Cheddar', expiryDate: expect.any(String) },
    soup: { title: 'CW Tomato Soup', expiryDate: expect.any(String), quantity: 2 }
  });
  const logged = Object.values(await read(`${HAT}/cooking/kitchen/log`) || {}).find((entry) => entry.name === 'CW Grilled Cheese and Soup');
  expect(logged).toMatchObject({ menu: true, changed: { said: 'Swiss instead of cheddar, no soup', name: 'Grilled Cheese with Swiss' } });

  await put(`${HAT}/fridgeKey`, 'null');
  await put(`fridge/${key}`, 'null');
  await put(`${HAT}/cooking/kitchen/log`, 'null');
});
