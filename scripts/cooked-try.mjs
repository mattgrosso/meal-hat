#!/usr/bin/env node
//
// "We made something else tonight", asked of the live house (the `cooked`
// pantry job, aws-lambda/pantry.js readCooked) and printed. One model read
// per sentence. Writes nothing.
//
//   npx vite-node scripts/cooked-try.mjs "we made homemade pizza" ["leftovers"] ...
import { menuRequest } from '../src/store/menu.js';
import { runLambdaJob, dbGet, HAT } from './lib/lambda-job.mjs';

const sentences = process.argv.slice(2);
if (!sentences.length) { console.error('usage: cooked-try.mjs "what was said" ...'); process.exit(1); }
const [catalog, fridgeKey] = await Promise.all([dbGet(`/${HAT}/grocery-catalog`), dbGet(`/${HAT}/fridgeKey`)]);
const timers = (await dbGet(`/fridge/${fridgeKey}/timers`)) || {};
const inventory = menuRequest({ timers, catalog: catalog || {} }).pantry.inventory;
const card = Object.fromEntries(inventory.map((c) => [c.id, c]));
console.log(`${inventory.length} cards in the house\n`);
for (const said of sentences) {
  const { result, seconds } = await runLambdaJob({ pantry: { kind: 'cooked', inventory, said } });
  console.log(`"${said}"  (${seconds}s)`);
  console.log(`   ${result.understood ? result.name : 'NOT UNDERSTOOD'}: ${result.reply}`);
  for (const u of result.uses || []) console.log(`   - ${card[u.cardId]?.title}: ${u.amount} (${u.packages} of ${card[u.cardId]?.quantity})`);
  console.log('');
}
