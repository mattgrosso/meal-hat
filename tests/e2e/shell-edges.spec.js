const { test, expect } = require('@playwright/test');
const { setupAuthAndDisableTutorial, navigateDirectly } = require('./test-utils.js');

// The house's phone-edge rules (~/code/tools/ios-shell/EDGE-RULES.md) in
// Suppergood's iOS shell on the folded Duo: the page covers the whole 466
// point screen and the phone's column (clock, camera) is the right 84. Matt,
// 2026-12-17: "When I opened an ingredient, I think there is an X in the top
// right corner but it's hidden behind the camera." The shell is stood in for
// by its classes and the column width the shell would measure.
const DB = 'http://localhost:9000';
const NS = '?ns=meal-hat-default-rtdb';
const OWNER = { Authorization: 'Bearer owner' };
const HAT = 'test-example-com';
const COLUMN = 84;
const put = (request, path, data) => request.put(`${DB}/${path}.json${NS}`, { headers: OWNER, data });

test('sheets, dimmers and their buttons keep clear of the column', async ({ page, request }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await setupAuthAndDisableTutorial(page);
  await navigateDirectly(page, '/');
  await page.waitForSelector('.tonight-screen', { timeout: 15000 });
  await put(request, `${HAT}/grocery-catalog`, { milk: { id: 'milk', name: 'Milk' } });
  await put(request, `${HAT}/shopping-list`, { milk: { id: 'milk', groceryId: 'milk', quantity: 1, source: 'manual', purchased: false } });
  await page.route('**/scan**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ store: 'Harris Teeter', at: Date.now() }) }));
  await navigateDirectly(page, '/shopping-list');
  // What the shell sets: its classes and the column it measured.
  await page.evaluate((column) => {
    document.documentElement.classList.add('native-shell', 'shell-column');
    document.documentElement.style.setProperty('--shell-column', `${column}px`);
    document.documentElement.style.setProperty('--shell-status', '120px');
  }, COLUMN);
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingRight)).toBe(`${COLUMN}px`);
  await page.locator('.shop-item__main', { hasText: 'Milk' }).click();
  const close = page.locator('#meal-hat-modal .btn-close');
  await expect(close).toBeVisible();
  const box = await close.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(466 - COLUMN);
  await page.screenshot({ path: 'test-results/shell-sheet.png' });
  await close.click();

  await page.getByRole('button', { name: /Talk about the list/ }).click();
  const talkClose = page.locator('.talk__close');
  const t = await talkClose.boundingBox();
  expect(t.x + t.width).toBeLessThanOrEqual(466 - COLUMN);
  await page.screenshot({ path: 'test-results/shell-talk.png' });
});
