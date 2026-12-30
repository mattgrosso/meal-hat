const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly, emulatorSignIn } = require('./test-utils.js');

// Matt, 2026-12-30: a red dot on the app, and once it was open "there's
// nowhere in here that indicates what it was notifying me of". The
// notifications Lambda keeps each notice at <hat>/push/<uid>/inbox and every
// screen's header shows the newest (components/NoticeStrip.vue).
test.describe.configure({ mode: 'serial' });

const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
const read = async (request, path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();

async function seed (page, request) {
  await page.setViewportSize({ width: 382, height: 590 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  const uid = (await emulatorSignIn()).localId;
  const now = Date.now();
  await put(request, `${HAT}/push/${uid}/inbox`, {
    check: { what: 'check', title: 'Read out the kitchen', body: 'It has been 8 days. The menu is working from old news.', path: '/fridge', at: now - 60000, until: now + 86400000 },
    shop: { what: 'shop', title: 'Time to shop', body: '2 dinners left in the house. Time to plan the shop.', path: '/shopping-list', at: now, until: now + 86400000 },
    gone: { what: 'shop', title: 'Old news', path: '/', at: now - 5 * 86400000, until: now - 1000 }
  });
  return uid;
}

test('the newest notice shows under the header, goes where it led, then the next', async ({ page, request }) => {
  const uid = await seed(page, request);
  const strip = page.getByTestId('notice-strip');
  await expect(strip).toContainText('Time to shop');
  await expect(strip).toContainText('1 more after this');
  await expect(strip).not.toContainText('Old news');
  // It fits a phone.
  const fits = await strip.evaluate((el) => el.scrollWidth <= el.getBoundingClientRect().width + 1);
  expect(fits).toBe(true);

  await page.getByTestId('notice-go').click();
  await expect(page).toHaveURL(/#\/shopping-list/);
  await expect(strip).toContainText('Read out the kitchen');
  expect(Object.keys(await read(request, `${HAT}/push/${uid}/inbox`) || {}).sort()).toEqual(['check', 'gone']);

  await page.getByTestId('notice-done').click();
  await expect(strip).toHaveCount(0);
  expect(Object.keys(await read(request, `${HAT}/push/${uid}/inbox`) || {})).toEqual(['gone']);
});

test('opening the app from the notification clears that one', async ({ page, request }) => {
  const uid = await seed(page, request);
  // Straight there (navigateDirectly also clicks any "Done" button, for the old tours).
  await page.goto('/#/shopping-list?n=check');
  await expect(page.getByTestId('notice-strip')).toContainText('Time to shop');
  await expect.poll(async () => Object.keys(await read(request, `${HAT}/push/${uid}/inbox`) || {}).sort()).toEqual(['gone', 'shop']);
  await put(request, `${HAT}/push/${uid}`, null);
});
