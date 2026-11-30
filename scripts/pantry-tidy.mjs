#!/usr/bin/env node
//
// Tidy the fridge's cards with the reader's judgement (the `tidy` pantry job
// in aws-lambda/pantry.js): two cards for one food are folded onto one, and a
// card whose food is in the catalog under another name takes the catalog's
// name, which is what the meals and the shopping list know it by.
//
//   npx vite-node scripts/pantry-tidy.mjs            what it would do
//   npx vite-node scripts/pantry-tidy.mjs --apply    do it (backup first)
//
// Dry by default. --apply writes backups/timers-before-tidy-<time>.json and
// prints the line that puts it back. The read-through does the same folding
// as it goes (the plan's `duplicate` verdict); this is for a fridge that has
// already drifted.
import { writeFileSync, mkdirSync } from 'node:fs';
import { planInventory } from '../src/store/fridge/talkPlan.js';
import { runLambdaJob, dbGet, dbUpdate, HAT, list } from './lib/lambda-job.mjs';

const APPLY = process.argv.includes('--apply');
const fridgeKey = await dbGet(`/${HAT}/fridgeKey`);
const timers = (await dbGet(`/fridge/${fridgeKey}/timers`)) || {};
const catalog = list(await dbGet(`/${HAT}/grocery-catalog`));
const cards = Object.entries(timers).map(([id, t]) => ({ ...t, id }));
const names = new Set(catalog.map((c) => c.name));
const lower = (s) => String(s || '').trim().toLowerCase();

const { result, seconds } = await runLambdaJob({
  pantry: { kind: 'tidy', inventory: planInventory(cards, catalog, new Date()), catalog: catalog.map((c) => ({ name: c.name })).filter((c) => c.name) }
});
console.log(`${cards.length} cards read in ${seconds}s\n`);

const updates = {};
const gone = new Set();
console.log('SAME FOOD ON TWO CARDS');
for (const m of result.merges) {
  const keep = timers[m.keep];
  const fold = (m.fold || []).filter((id) => timers[id] && id !== m.keep && !gone.has(id));
  if (!keep || gone.has(m.keep) || !fold.length) { console.log(`  skipped (cards not found): ${JSON.stringify(m)}`); continue; }
  const quantity = Number(m.quantity) > 0 ? Math.round(m.quantity * 100) / 100 : (Number(keep.quantity) || 1);
  console.log(`  ${fold.map((id) => `"${timers[id].title}" (${timers[id].quantity || 1})`).join(' + ')} -> "${keep.title}" (${keep.quantity || 1}${quantity !== (Number(keep.quantity) || 1) ? ` -> ${quantity}` : ''}) — ${m.why}`);
  fold.forEach((id) => { updates[id] = null; gone.add(id); });
  if (quantity !== (Number(keep.quantity) || 1)) updates[`${m.keep}/quantity`] = quantity === 1 ? null : quantity;
}
if (!result.merges.length) console.log('  none');

console.log('\nRENAMED TO THE CATALOG\'S NAME');
const taken = new Set(cards.filter((c) => !gone.has(c.id)).map((c) => lower(c.title)));
for (const r of result.renames) {
  const card = timers[r.id];
  if (!card || gone.has(r.id)) { console.log(`  skipped (no such card): ${JSON.stringify(r)}`); continue; }
  if (!names.has(r.to)) { console.log(`  skipped "${card.title}" -> "${r.to}": not a catalog name`); continue; }
  if (lower(card.title) === lower(r.to)) continue;
  if (taken.has(lower(r.to))) { console.log(`  skipped "${card.title}" -> "${r.to}": another card already has that name`); continue; }
  console.log(`  "${card.title}" -> "${r.to}" — ${r.why}`);
  updates[`${r.id}/title`] = r.to;
  taken.add(lower(r.to));
}
if (!result.renames.length) console.log('  none');

if (!Object.keys(updates).length) { console.log('\nNothing to change.'); process.exit(0); }
if (!APPLY) { console.log('\nDry run. --apply to do it.'); process.exit(0); }
mkdirSync('backups', { recursive: true });
const backup = `backups/timers-before-tidy-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(backup, JSON.stringify(timers, null, 1));
await dbUpdate(`/fridge/${fridgeKey}/timers`, updates);
console.log(`\nApplied ${Object.keys(updates).length} changes. To undo: firebase database:set /fridge/<key>/timers ${backup} --project meal-hat`);
