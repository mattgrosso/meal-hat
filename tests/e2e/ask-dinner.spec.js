const { test, expect } = require('@playwright/test');

test.describe.configure({ mode: 'serial' });
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// "Ask for a dinner" (Matt, 2026-12-23, for Natalie: "say, I want to make
// chili at some point ... You should find a recipe and then suggest one and
// we'll sort of put it into the system").
//
// The search itself is Claude's (aws-lambda/wish.js), and the server writes
// its answer onto the wish's record. Here the search request is caught and
// the test plays the server: it writes the found recipe the same way.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const KEY = 'askdinneraskdinneraskdinner12345';

const recipe = {
  name: 'AD Three-Bean Chili',
  line: 'A mild one-pot chili everyone can eat.',
  minutes: 45,
  handsOn: 15,
  source: { title: 'Weeknight Chili', site: 'A Test Kitchen', url: 'https://example.com/chili' },
  ingredients: [{ name: 'kidney beans', amount: '2 cans' }, { name: 'onion', amount: '1', cardId: 'onion', have: 'AD Onions' }, { name: 'chili powder', amount: '2 tsp', basic: true }],
  buy: [{ name: 'kidney beans', amount: '2 cans', shop: 'store' }],
  how: '1. Soften the onion. 2. Add the rest and simmer 25 minutes.',
  forCarrie: ''
};

for (const [shape, width, height] of [['a phone', 382, 678], ['the Duo open', 951, 669]]) {
  test(`ask for chili, get a recipe suggested, say yes (${shape})`, async ({ page, request }) => {
    await page.setViewportSize({ width, height });
    await setupAuthAndDisableTutorial(page);
    await navigateDirectly(page, '/');
    await page.waitForSelector('.tonight-screen', { timeout: 15000 });

    const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
    const patch = (path, data) => request.patch(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
    const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
    const at = Date.now();
    await put(`fridge/${KEY}`, { timers: { onion: { title: 'AD Onions', quantity: 2 } }, menuWanted: at, menu: { madeAt: at, madeFor: at, note: '', dinners: [], buy: [] } });
    await put(`${HAT}/fridgeKey`, JSON.stringify(KEY));

    // The recipe search: accepted, and nothing more (the test writes the answer below).
    let asked = null;
    await page.route('**/scan', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'pending' }) });
      const body = route.request().postDataJSON();
      if (body?.pantry?.kind === 'wish') asked = body.pantry;
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000000', status: 'pending' }) });
    });

    await page.reload();
    const box = page.getByTestId('ask-dinner');
    await expect(box).toBeVisible({ timeout: 15000 });
    await page.locator('.shepherd-cancel-icon').click({ timeout: 1500 }).catch(() => {});
    await page.getByTestId('ask-input').fill('chili');
    await page.getByTestId('ask-go').click();
    await expect(box.locator('.ask__item')).toContainText('Looking for a recipe', { timeout: 10000 });
    await expect.poll(() => asked?.said, { timeout: 10000 }).toBe('chili');
    expect(asked.inventory.map((c) => c.title), 'the search is told what is in the house').toContain('AD Onions');
    const wishId = asked.store.wishId;
    expect((await read(`fridge/${KEY}/wishes/${wishId}`)).status).toBe('looking');

    // The server's answer lands on the record; the screen picks it up by itself.
    await patch(`fridge/${KEY}/wishes/${wishId}`, { status: 'found', recipe, foundAt: Date.now() });
    await expect(box.locator('.ask__name')).toContainText('AD Three-Bean Chili', { timeout: 20000 });
    await expect(box).toContainText('To buy: kidney beans (2 cans)');
    await expect(box).toContainText('Already in the house: AD Onions');
    await expect(box.locator('.ask__muted a')).toHaveAttribute('href', 'https://example.com/chili');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(wide, 'nothing pushes the page sideways').toBe(false);
    await page.screenshot({ path: `test-results/ask-dinner-${width}.png`, fullPage: true });

    // "Yes, put it in": it is wanted, and the menu is asked to take it in.
    await page.getByTestId('ask-yes').click();
    await expect(page.getByTestId('ask-in')).toBeVisible({ timeout: 10000 });
    const kept = await read(`fridge/${KEY}/wishes/${wishId}`);
    expect(kept.status).toBe('wanted');
    expect(Number(await read(`fridge/${KEY}/menuWanted`)), 'the menu is flagged to be worked out again').toBeGreaterThan(at);

    // "Take it back out" leaves nothing showing.
    await box.getByRole('button', { name: 'Take it back out' }).click();
    await expect(box.locator('.ask__item')).toHaveCount(0, { timeout: 10000 });
    expect((await read(`fridge/${KEY}/wishes/${wishId}`)).status).toBe('passed');
  });
}
