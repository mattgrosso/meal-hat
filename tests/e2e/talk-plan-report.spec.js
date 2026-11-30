const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The whole-pantry read-through's report (2026-11-30). The reader now gives a
// verdict and a reason for every card (store/fridge/talkPlan.js), so the
// report says how it read the walk, why each card came off, and which cards
// it left alone because nothing said settled them - each with a "Gone"
// button, where the old rule simply removed everything unmentioned.
//
// The reader itself is called for real, so this opens a kept run, as
// talk-run-review.spec.js does.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const FRIDGE_KEY = 'talkplanreporttestfridgekey0000001';

test('a plan report gives reasons, and a card it left alone can be taken off', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.drawn-meals-schedule', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const get = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const soon = new Date(Date.now() + 9 * 24 * 60 * 60 * 1000).toISOString();

  await put(`fridge/${FRIDGE_KEY}/timers/milk-card`, { title: 'Milk', expiryDate: soon, quantity: 0.75 });
  await put(`fridge/${FRIDGE_KEY}/timers/chips-card`, { title: 'Tortilla Chips', expiryDate: soon, shelfStable: true });
  await put(`${HAT}/talk-runs/-run0001`, {
    at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    transcript: 'Quarter gallon of whole milk and a half gallon of whole milk.',
    reader: { kind: 'plan', understanding: 'You went through the fridge and did not reach the snack shelf.', cards: [] },
    report: {
      understanding: 'You went through the fridge and did not reach the snack shelf.',
      confirmed: [{ id: 'milk-card', title: 'Milk', heard: 'Quarter gallon of whole milk ... a half gallon of whole milk', why: 'A quarter gallon and a half gallon make 0.75.', expiryDate: soon, quantity: 0.75 }],
      removed: [{ id: 'sushi-card', title: 'Sushi', why: 'The sushi is two weeks past its date and you did not mention it.', record: { title: 'Sushi', expiryDate: soon } }],
      untouched: [{ id: 'chips-card', title: 'Tortilla Chips', why: 'You did not seem to go through the snack shelf.' }],
      spoken: ['milk']
    },
    applied: { added: 0, removed: 1, failed: 0 }
  });
  await put(`${HAT}/fridgeKey`, JSON.stringify(FRIDGE_KEY));

  await navigateDirectly(page, '/fridge');
  await page.getByRole('button', { name: 'Look over the last read-through' }).click();

  const sheet = page.locator('.talk-content');
  await expect(sheet.locator('.understanding')).toHaveText('You went through the fridge and did not reach the snack shelf.');
  await expect(sheet).toContainText('A quarter gallon and a half gallon make 0.75.');
  await expect(sheet).toContainText('now 0.75');
  await expect(sheet).toContainText('The sushi is two weeks past its date');
  await expect(sheet).toContainText('Left alone (1)');

  const chips = sheet.locator('.seen-row', { hasText: 'Tortilla Chips' });
  await expect(chips).toContainText('You did not seem to go through the snack shelf.');

  const fits = await sheet.evaluate((el) => ({
    sheet: el.scrollWidth <= Math.round(el.getBoundingClientRect().width) + 1,
    page: document.documentElement.scrollWidth <= document.documentElement.clientWidth
  }));
  expect(fits, 'the sheet fits a 402px phone').toEqual({ sheet: true, page: true });
  await page.screenshot({ path: 'test-results/talk-plan-report.png', fullPage: true });

  await chips.getByRole('button', { name: 'Gone' }).click();
  await expect(chips).toContainText('removed');
  await expect.poll(async () => await get(`fridge/${FRIDGE_KEY}/timers/chips-card`)).toBeNull();
  await expect.poll(async () => (await get(`${HAT}/talk-runs/-run0001/gone`))?.['chips-card']).toBe(true);
  expect((await get(`fridge/${FRIDGE_KEY}/timers/milk-card`)).title).toBe('Milk');
});
