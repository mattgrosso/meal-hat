#!/usr/bin/env node
//
// Ask for the menu from the live house (the `menu` pantry job;
// src/store/menu.js builds the request exactly as the apps do) and print it.
// One model read. Writes nothing unless --apply, which stores it at
// fridge/<key>/menu the way an app would.
//
//   npx vite-node scripts/menu-try.mjs [--apply] [--json out.json]
import { writeFileSync } from 'node:fs';
import { menuRequest, menuNow, storedMenu } from '../src/store/menu.js';
import { runLambdaJob, dbGet, dbUpdate, HAT } from './lib/lambda-job.mjs';

const apply = process.argv.includes('--apply');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const [catalog, meals, kitchen, recipes, fridgeKey] = await Promise.all([
  dbGet(`/${HAT}/grocery-catalog`), dbGet(`/${HAT}/meals`), dbGet(`/${HAT}/cooking/kitchen`), dbGet(`/${HAT}/cooking/dinners`), dbGet(`/${HAT}/fridgeKey`)
]);
const timers = (await dbGet(`/fridge/${fridgeKey}/timers`)) || {};
const request = menuRequest({ timers, catalog: catalog || {}, meals: meals || {}, recipes: recipes || {}, log: kitchen?.log, tried: kitchen?.tried, passes: kitchen?.passes, missing: kitchen?.missing });
console.log(`${request.pantry.inventory.length} cards, ${request.pantry.meals.length} of their meals, ${request.pantry.recent.length} recent dinners`);

const { result, seconds } = await runLambdaJob({ pantry: request.pantry });
const menu = result.menu;
const now = menuNow(menu, timers);
console.log(`written in ${seconds}s; ${menu.dinners.length} dinners (${result.dropped} dropped by the check); ${now.together} can be made one after another\n`);
console.log(menu.note, '\n');
const title = Object.fromEntries(request.pantry.inventory.map((c) => [c.id, c.title]));
for (const d of menu.dinners) {
  console.log(`${d.name}  [${d.kind}${d.basedOn && d.basedOn !== d.name ? ` of ${d.basedOn}` : ''}, ${d.minutes} min, ${d.steps.length} steps]`);
  console.log(`   ${d.line}`);
  console.log(`   uses: ${d.uses.map((u) => `${title[u.cardId]} ${u.amount} (${u.packages})`).join('; ')}${d.basics.length ? ` + ${d.basics.join(', ')}` : ''}`);
  if (d.forCarrie) console.log(`   Carrie: ${d.forCarrie}`);
}
console.log('\nBUY');
for (const b of menu.buy) console.log(`   ${b.name}, ${b.amount}: ${b.why}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ request: request.pantry, menu }, null, 1));
if (apply) {
  const wanted = Date.now();
  await dbUpdate(`/fridge/${fridgeKey}`, { menu: storedMenu(result, { wanted, now: wanted }), menuWanted: wanted });
  console.log('\nstored as the house menu');
}
