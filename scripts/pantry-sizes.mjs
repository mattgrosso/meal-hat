#!/usr/bin/env node
//
// Check every meal food's package size and unit label against how the meals
// use it (the `sizes` pantry job in aws-lambda/pantry.js).
//
//   npx vite-node scripts/pantry-sizes.mjs                  what it thinks
//   npx vite-node scripts/pantry-sizes.mjs --apply          fill in the missing ones
//   npx vite-node scripts/pantry-sizes.mjs --apply --changes [id,id]   also apply its corrections (all, or the ids named)
//
// Dry by default. A size already on file was set by the household, so a
// correction is only ever applied by name. Backs up the catalog first.
import { writeFileSync, mkdirSync } from 'node:fs';
import { runLambdaJob, dbGet, dbUpdate, HAT, list } from './lib/lambda-job.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const CHANGES = args.includes('--changes');
const only = (args[args.indexOf('--changes') + 1] || '').startsWith('--') ? '' : (args[args.indexOf('--changes') + 1] || '');
const onlyIds = new Set(CHANGES && only ? only.split(',') : []);

const catalogRaw = (await dbGet(`/${HAT}/grocery-catalog`)) || {};
const catalog = Object.fromEntries(Object.entries(catalogRaw).filter(([, c]) => c && c.name));
const meals = list(await dbGet(`/${HAT}/meals`));
const uses = new Map();
meals.forEach((meal) => list(meal.ingredients).forEach((ing) => {
  if (!catalog[ing.groceryItemId]) return;
  if (!uses.has(ing.groceryItemId)) uses.set(ing.groceryItemId, []);
  uses.get(ing.groceryItemId).push({ meal: meal.name, quantity: ing.quantity });
}));
// Short ids for the reader; the catalog's own are long uuids.
const ids = [...uses.keys()];
const foods = ids.map((id, i) => ({ id: `f${i}`, name: catalog[id].name, units: catalog[id].defaultUnits || '', packageSize: catalog[id].packageSize || 0, uses: uses.get(id) }));

const { result, seconds } = await runLambdaJob({ pantry: { kind: 'sizes', foods } });
console.log(`${foods.length} meal foods checked in ${seconds}s\n`);
const updates = {};
const by = (v) => result.foods.filter((f) => f.verdict === v);
const real = (f) => ids[Number(String(f.id).slice(1))];
console.log(`fine: ${by('fine').length}`);
// The reader's "fill" for a food that has a size on file is a correction (or,
// when it repeats the number, nothing); only a truly missing size is filled.
const onFile = (f) => Number(catalog[real(f)]?.packageSize) > 0;
const fills = result.foods.filter((f) => real(f) && f.verdict !== 'fine' && !onFile(f));
const changes = result.foods.filter((f) => real(f) && f.verdict !== 'fine' && onFile(f) &&
  (Number(f.packageSize) !== Number(catalog[real(f)].packageSize) || (f.units || '') !== (catalog[real(f)].defaultUnits || '')));
console.log('\nFILLED IN (none on file)');
fills.forEach((f) => {
  const id = real(f);
  console.log(`  ${catalog[id].name}: one package is ${f.packageSize} ${f.units || '(count)'} — ${f.why}`);
  updates[`${id}/packageSize`] = f.packageSize;
  // The label is also what the shopping list prints beside the amount, so it
  // is only set where there was none.
  if (!catalog[id].defaultUnits && f.units) updates[`${id}/defaultUnits`] = f.units;
});
console.log('\nCORRECTIONS IT SUGGESTS (size applied with --changes; labels only with --labels)');
changes.forEach((f) => {
  const id = real(f);
  const c = catalog[id];
  const take = CHANGES && (!onlyIds.size || onlyIds.has(f.id));
  console.log(`  ${take ? '*' : ' '} [${f.id}] ${c.name}: ${c.packageSize} "${c.defaultUnits || ''}" -> ${f.packageSize} "${f.units}" — ${f.why}`);
  if (take) {
    updates[`${id}/packageSize`] = f.packageSize;
    if (args.includes('--labels')) updates[`${id}/defaultUnits`] = f.units;
  }
});
if (!Object.keys(updates).length) { console.log('\nNothing to write.'); process.exit(0); }
if (!APPLY) { console.log('\nDry run. --apply fills in the missing ones; add --changes [ids] for the corrections.'); process.exit(0); }
mkdirSync('backups', { recursive: true });
const backup = `backups/catalog-before-sizes-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(backup, JSON.stringify(catalogRaw, null, 1));
await dbUpdate(`/${HAT}/grocery-catalog`, updates);
console.log(`\nWrote ${Object.keys(updates).length} fields. Backup: ${backup}`);
