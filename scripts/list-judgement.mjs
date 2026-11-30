#!/usr/bin/env node
//
// Ask the reader to judge the live shopping list against the live fridge
// (the `list` pantry job; store/listJudgement.js builds the request exactly
// as the app does) and print what it says beside what the rules say. Reads
// only; writes nothing. For checking a change to the prompt.
//
//   npx vite-node scripts/list-judgement.mjs
import { judgementRequest, readJudgement, buyText } from '../src/store/listJudgement.js';
import { partitionStaples } from '../src/store/staples.js';
import { runLambdaJob, dbGet, HAT, list } from './lib/lambda-job.mjs';

const catalog = (await dbGet(`/${HAT}/grocery-catalog`)) || {};
const rows = (await dbGet(`/${HAT}/shopping-list`)) || {};
const meals = (await dbGet(`/${HAT}/meals`)) || {};
const drawnMeals = list(await dbGet(`/${HAT}/drawnMeals`, ['--order-by', 'assignedDate', '--start-at', new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)]));
const fridgeKey = await dbGet(`/${HAT}/fridgeKey`);
const timers = (await dbGet(`/fridge/${fridgeKey}/timers`)) || {};
const mealById = new Map(list(meals).map((m) => [m.id, m]));
Object.entries(meals).forEach(([key, m]) => { if (m && !mealById.has(key)) mealById.set(key, m); });

const now = new Date();
const request = judgementRequest({ rows, catalog, drawnMeals, getMeal: (id) => mealById.get(id) || null, timers, now });
console.log(`${request.pantry.rows.length} rows, ${request.pantry.meals.length} meals, ${request.pantry.inventory.length} cards`);
const { result, seconds } = await runLambdaJob({ pantry: request.pantry });
const judged = readJudgement(result, request);
console.log(`asked ${request.pantry.rows.length}, answered ${result.rows.length}, usable ${Object.keys(judged).length}`);
console.log(`judged in ${seconds}s\n`);

const all = Object.entries(rows).map(([id, row]) => ({ ...row, id: row.id || id })).filter((row) => !row.purchased);
const byRule = partitionStaples(all, catalog, now, {}, timers);
const ruleSays = new Map([...byRule.list.map((r) => [r.id, r.partlyOnHand ? 'short' : 'need']), ...byRule.cupboard.map((r) => [r.id, 'have'])]);
for (const verdict of ['have', 'short', 'need']) {
  console.log(verdict.toUpperCase());
  all.filter((row) => judged[row.id]?.verdict === verdict).forEach((row) => {
    const j = judged[row.id];
    const rule = ruleSays.get(row.id);
    console.log(`  ${rule !== verdict ? `(rules: ${rule}) ` : ''}${catalog[row.groceryId]?.name} [${row.source}, asks ${row.quantity ?? ''} ${row.units || ''}]${buyText(j) ? ` -> ${buyText(j)}` : ''}${j.why ? ` — ${j.why}` : ''}`);
  });
}
const unjudged = all.filter((row) => !judged[row.id]);
if (unjudged.length) console.log(`\nNOT JUDGED (left to the rules): ${unjudged.map((r) => catalog[r.groceryId]?.name || r.id).join(', ')}`);
