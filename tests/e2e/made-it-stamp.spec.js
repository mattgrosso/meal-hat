const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// "Made it" stamps the schedule row, and dates it by the row's own night.
//
// The row used to look the same after a tick as before, so nothing showed
// which nights were cooked and a second tick took the meal's food out of the
// fridge again. And the meal's lastCooked was always TODAY, so ticking
// Thursday's dinner off on Saturday made it look two days more recent.
//
// Seeded after the app has created the hat, for the reason in
// schedule-row-fits.spec.js.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';

const isoIn = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

test('ticking off an earlier night stamps that row with that night', async ({ page, request }) => {
  await page.setViewportSize({ width: 402, height: 850 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.drawn-meals-schedule', { timeout: 15000 });

  const put = (path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });
  const read = async (path) => (await request.get(`${DB}/${path}.json${NS}`, { headers: OWNER })).json();
  const night = isoIn(-2);
  await put(`${HAT}/meals/stamp-meal`, {
    id: 'stamp-meal', name: 'Stamped chili', minDaysBetween: 14, ingredients: []
  });
  await put(`${HAT}/drawnMeals/stamp-drawn`, { id: 'stamp-drawn', mealId: 'stamp-meal', assignedDate: night });
  await put(`${HAT}/drawnMeals/stamp-oneoff`, { id: 'stamp-oneoff', name: 'Stamped takeout', manual: true, assignedDate: isoIn(-1) });

  await page.reload();
  await page.waitForSelector('.schedule-meal', { timeout: 15000 });
  await page.locator('.shepherd-cancel-icon').click({ timeout: 2000 }).catch(() => {});

  const row = page.locator('.schedule-meal', { hasText: 'Stamped chili' });
  await expect(row.locator('.cooked-mark')).toHaveCount(0);
  await row.click();
  await row.locator('.made-button').click();
  await page.locator('.modal .btn-primary', { hasText: 'Yes, made it' }).click();

  await expect.poll(() => read(`${HAT}/drawnMeals/stamp-drawn/cookedOn`), { timeout: 5000 }).toBe(night);
  expect(await read(`${HAT}/meals/stamp-meal/lastCooked`), 'the night it was cooked, not today').toBe(night);

  // On screen: a check, and "Made it <day>" where the button was.
  // The row stays open after the sheet closes, so the label is already up.
  await expect(row.locator('.cooked-mark')).toHaveCount(1);
  await expect(row.locator('.made-label')).toContainText('Made it');
  await expect(row.locator('.made-button')).toHaveCount(0);
  await page.waitForTimeout(400); // Delete slides over to make room

  const measured = await row.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const inside = (b) => {
      const r = b.getBoundingClientRect();
      return r.right <= box.right + 1 && r.left >= box.left - 1;
    };
    const label = el.querySelector('.made-label');
    const del = el.querySelector('.delete-button');
    return {
      overflows: el.scrollWidth > Math.round(box.width) + 1,
      labelInside: inside(label),
      labelClipped: label.scrollWidth > label.clientWidth + 1,
      deleteClear: del.getBoundingClientRect().right <= label.getBoundingClientRect().left + 1
    };
  });
  expect(measured).toEqual({ overflows: false, labelInside: true, labelClipped: false, deleteClear: true });
  await page.screenshot({ path: 'test-results/made-it-stamp.png' });

  // A one-off is stamped too, without planting a phantom meal in the hat.
  const oneOff = page.locator('.schedule-meal', { hasText: 'Stamped takeout' });
  await oneOff.click();
  await oneOff.locator('.made-button').click();
  await page.locator('.modal .btn-primary', { hasText: 'Yes, made it' }).click();
  await expect.poll(() => read(`${HAT}/drawnMeals/stamp-oneoff/cookedOn`), { timeout: 5000 }).toBe(isoIn(-1));
  expect(await read(`${HAT}/meals/stamp-oneoff`)).toBeNull();
});
