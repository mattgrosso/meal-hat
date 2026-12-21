#!/usr/bin/env node
//
// "Tell me where it is", asked against the live house's walk and printed (the
// `place` pantry job). One model read per sentence. Writes nothing.
//
//   npx vite-node scripts/place-try.mjs "Case 51" "it's the freezer case at the end of aisle 7"
//   npx vite-node scripts/place-try.mjs --food "Pea Shoots" "with the herbs in produce"
// The first argument names a place the store numbers (or, with --food, a food).
import { walkPlaces, placeKey, placeStoreName } from '../src/store/harrisTeeter.js';
import { runLambdaJob, dbGet, HAT } from './lib/lambda-job.mjs';

const args = process.argv.slice(2);
const isFood = args[0] === '--food';
if (isFood) args.shift();
const [what, ...sentences] = args;
if (!what || !sentences.length) { console.error('usage: place-try.mjs [--food] "<place or food>" "what he says" ...'); process.exit(1); }
const [catalog, places] = await Promise.all([dbGet(`/${HAT}/grocery-catalog`), dbGet(`/${HAT}/storePlaces`)]);
const foodsThere = Object.values(catalog || {}).filter((f) => f?.name && placeStoreName(placeKey(f.ht)) === what).map((f) => f.name).slice(0, 12);
const key = Object.values(catalog || {}).map((f) => placeKey(f.ht)).find((k) => placeStoreName(k) === what);
const walk = walkPlaces(catalog || {}, places || {}).filter((p) => p.key !== key).map((p) => ({ key: p.key, label: p.label, ...(p.yours ? { yours: p.yours } : {}) }));
console.log(`walk: ${walk.map((p) => p.key).join(' > ')}\n${isFood ? 'food' : 'place'}: ${what}${foodsThere.length ? ` (${foodsThere.join(', ')})` : ''}\n`);
for (const said of sentences) {
  const { result, seconds } = await runLambdaJob({ pantry: { kind: 'place', said, what, about: isFood ? 'food' : 'place', foods: isFood ? [what] : foodsThere, walk } });
  console.log(`"${said}"  (${seconds}s)\n   ${result.understood ? `name: ${result.name}  ·  after: ${result.after || "(could not place)"}  ·  spot: ${JSON.stringify(result.spot)}` : 'NOT UNDERSTOOD'}\n   says: ${result.reply}\n`);
}
