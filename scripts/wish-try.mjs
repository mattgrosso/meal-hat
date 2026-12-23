#!/usr/bin/env node
//
// "I'd like to make chili sometime", asked of the live house (the `wish`
// pantry job, aws-lambda/wish.js) and printed. A web search and two model
// reads per ask. Writes nothing.
//
//   npx vite-node scripts/wish-try.mjs "chili" ["a lentil soup"] ...
import { menuRequest } from '../src/store/menu.js';
import { newWish, wishRequest, wishLines, recipeStanding } from '../src/store/wishes.js';
import { runLambdaJob, dbGet, HAT } from './lib/lambda-job.mjs';

const asks = process.argv.slice(2);
if (!asks.length) { console.error('usage: wish-try.mjs "what you would like to make" ...'); process.exit(1); }
const [catalog, fridgeKey, meals, lessons, kitchen] = await Promise.all([dbGet(`/${HAT}/grocery-catalog`), dbGet(`/${HAT}/fridgeKey`), dbGet(`/${HAT}/meals`), dbGet(`/${HAT}/list-lessons`), dbGet(`/${HAT}/cooking/kitchen`)]);
const timers = (await dbGet(`/fridge/${fridgeKey}/timers`)) || {};
const pantry = menuRequest({ timers, catalog: catalog || {}, meals: meals || {}, lessons: lessons || {}, tried: kitchen?.tried, passes: kitchen?.passes, turnedDown: kitchen?.turnedDown }).pantry;
console.log(`${pantry.inventory.length} cards in the house, ${pantry.meals.length} dinners of theirs\n`);
for (const said of asks) {
  const wish = newWish({ said, who: 'Natalie' });
  const { result, seconds } = await runLambdaJob({ pantry: wishRequest(wish, pantry) });
  console.log(`"${said}"  (${seconds}s)`);
  if (!result.understood) { console.log(`   NOT FOUND: ${result.reply}\n`); continue; }
  const r = result.recipe;
  const { have, buy } = recipeStanding(r);
  console.log(`   ${r.name} · ${r.minutes} min (${r.handsOn} hands-on)\n   ${r.line}\n   from: ${r.source.title} · ${r.source.site} · ${r.source.url || 'NO LINK KEPT'}`);
  console.log(`   takes: ${r.ingredients.map((i) => `${i.amount} ${i.name}${i.cardId ? ' ✓' : i.basic ? ' (basic)' : ''}`).join('; ')}`);
  console.log(`   have: ${have.join(', ') || 'nothing'}\n   buy: ${buy.join(', ') || 'nothing'}`);
  console.log(`   how: ${r.how}${r.forCarrie ? `\n   for Carrie: ${r.forCarrie}` : ''}`);
  console.log(`   menu line: ${wishLines([{ ...wish, status: 'wanted', wantedAt: Date.now(), recipe: r }])[0].length} characters\n`);
}
