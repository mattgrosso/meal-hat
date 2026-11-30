#!/usr/bin/env node
//
// Read a receipt photo against the live fridge, the way the app now does
// (the reader is sent the cards and the catalog and says which card each
// line tops up), and print what it would do. Reads only; writes nothing.
//
//   npx vite-node scripts/receipt-replay.mjs <photo.jpg>
import { readFileSync } from 'node:fs';
import { planInventory, planCatalog } from '../src/store/fridge/talkPlan.js';
import { runLambdaJob, dbGet, HAT, list } from './lib/lambda-job.mjs';

const file = process.argv[2];
if (!file) { console.error('usage: receipt-replay.mjs <photo.jpg>'); process.exit(1); }
const fridgeKey = await dbGet(`/${HAT}/fridgeKey`);
const timers = (await dbGet(`/fridge/${fridgeKey}/timers`)) || {};
const catalog = list(await dbGet(`/${HAT}/grocery-catalog`));
const cards = Object.entries(timers).map(([id, t]) => ({ ...t, id }));
const { result, seconds } = await runLambdaJob({
  image: readFileSync(file).toString('base64'),
  mediaType: /\.png$/i.test(file) ? 'image/png' : 'image/jpeg',
  knownFoods: [],
  inventory: planInventory(cards, catalog, new Date()),
  catalog: planCatalog(catalog)
});
console.log(`${result.photoKind}, dated ${result.purchaseDate || '?'}, read in ${seconds}s\n`);
result.items.forEach((item) => {
  const card = item.cardId && timers[item.cardId];
  console.log(`  ${item.printedText.padEnd(26)} x${item.quantity}  ${card ? `tops up "${card.title}" (has ${card.quantity || 1})` : `${item.cardId ? '(made-up card id) ' : ''}new card "${item.name}"${item.perishable === false ? ' (pantry)' : ''}`}${item.why ? ` — ${item.why}` : ''}`);
});
console.log('\nskipped:', (result.skipped || []).map((s) => s.what).join(', '));
