#!/usr/bin/env node
//
// Replay a kept talk-through through the whole-pantry reader (readPlan in
// aws-lambda/perishable-vision.js) and compare its answer with what really
// happened: the cards the old reading removed that Matt put back by hand are
// the ones it most needs to leave alone.
//
//   node scripts/talk-replay.mjs [--run <id>] [--out file.json]
//
// The fridge as it stood before that run is rebuilt from the run's report:
// the cards it confirmed (details from the live fridge, which still holds
// them) and the records of the ones it removed. Run on the LIVE Lambda's
// worker path: the input is put in the jobs bucket and the function invoked
// with the job id, exactly as the API does. One Opus read per replay.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { planInventory, planCatalog, skipsFromRuns } from '../src/store/fridge/talkPlan.js';
import { lessonsForReader } from '../src/store/fridge/talkRuns.js';

const run = promisify(execFile);
const PROJECT = 'meal-hat';
const HAT = 'mattgrosso-gmail-com';
const AWS = `${homedir()}/aws-cli/aws`;
const BUCKET = 'perishable-scan-jobs-298682183644';
const args = process.argv.slice(2);
const option = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const list = (value) => Array.isArray(value) ? value.filter(Boolean) : Object.values(value || {});

async function read (path, extra = []) {
  const { stdout } = await run('firebase', ['database:get', path, '--project', PROJECT, ...extra], { maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout || 'null');
}
const aws = (...a) => run(AWS, [...a, '--profile', 'personal', '--region', 'us-east-1'], { maxBuffer: 64 * 1024 * 1024 });

const runs = await read(`/${HAT}/talk-runs`, ['--order-by-key', '--limit-to-last', '12']);
const ids = Object.keys(runs || {});
const id = option('--run') || ids[ids.length - 1];
const stored = runs[id];
if (!stored) { console.error(`No run ${id}`); process.exit(1); }
const earlier = ids.filter((k) => k < id).map((k) => runs[k]);

const fridgeKey = await read(`/${HAT}/fridgeKey`);
const live = (await read(`/fridge/${fridgeKey}/timers`)) || {};
const catalog = list(await read(`/${HAT}/grocery-catalog`));
const lessons = list(await read(`/${HAT}/talk-lessons`)).filter((l) => !l.runId || l.runId < id);

const at = new Date(stored.at);
const before = [
  ...list(stored.report?.confirmed).map((row) => ({ ...(live[row.id] || {}), id: row.id, title: row.title, expiryDate: row.expiryDate || live[row.id]?.expiryDate })),
  ...list(stored.report?.removed).map((row) => ({ ...(row.record || {}), id: row.id, title: row.title }))
];
const input = {
  transcript: stored.transcript,
  inventory: planInventory(before, catalog, at),
  catalog: planCatalog(catalog),
  lessons: lessonsForReader(lessons),
  skips: skipsFromRuns(earlier),
  today: at.toISOString().slice(0, 10)
};

const jobId = randomUUID();
const dir = mkdtempSync(`${tmpdir()}/talk-replay-`);
writeFileSync(`${dir}/input.json`, JSON.stringify(input));
writeFileSync(`${dir}/job.json`, JSON.stringify({ status: 'pending', household: 'replay', startedAt: Date.now() }));
await aws('s3', 'cp', `${dir}/input.json`, `s3://${BUCKET}/jobs/${jobId}-input.json`, '--only-show-errors');
await aws('s3', 'cp', `${dir}/job.json`, `s3://${BUCKET}/jobs/${jobId}.json`, '--only-show-errors');
console.log(`replaying ${id}: ${input.inventory.length} cards, ${input.catalog.length} catalog foods, ${input.lessons.length} lessons, ${input.skips.length} skips`);
const started = Date.now();
await aws('lambda', 'invoke', '--function-name', 'perishable-vision', '--cli-binary-format', 'raw-in-base64-out', '--cli-read-timeout', '0', '--payload', JSON.stringify({ jobId }), `${dir}/out.json`);
await aws('s3', 'cp', `s3://${BUCKET}/jobs/${jobId}.json`, `${dir}/result.json`, '--only-show-errors');
const job = JSON.parse(readFileSync(`${dir}/result.json`, 'utf8'));
console.log(`${job.status} in ${Math.round((Date.now() - started) / 1000)}s`);
if (job.status !== 'done') { console.log(job.error); process.exit(1); }
const plan = job.result;
if (option('--out')) writeFileSync(option('--out'), JSON.stringify({ input, plan }, null, 1));

const title = new Map(before.map((c) => [c.id, c.title]));
const kept = new Set(Object.keys(stored.kept || {}));
const removedThen = new Set(list(stored.report?.removed).map((r) => r.id));
const by = (v) => plan.cards.filter((c) => c.verdict === v);
console.log(`\nUNDERSTANDING\n  ${plan.understanding}\n`);
console.log(`verdicts: here ${by('here').length}, out ${by('out').length}, gone ${by('gone').length}, untouched ${by('untouched').length}, duplicate ${by('duplicate').length}; added ${plan.added.length}; unclear ${plan.unclear.length}; no verdict ${before.filter((c) => !plan.cards.some((v) => v.id === c.id)).length}`);

const goneNow = plan.cards.filter((c) => ['gone', 'out', 'duplicate'].includes(c.verdict));
console.log(`\nPUT BACK BY HAND LAST TIME (${kept.size}) - what the new reader does with them`);
[...kept].forEach((k) => { const v = plan.cards.find((c) => c.id === k); console.log(`  ${v?.verdict === 'untouched' || v?.verdict === 'here' ? 'ok  ' : 'MISS'} ${title.get(k)} -> ${v?.verdict || 'no verdict'}${v?.why ? ` — ${v.why}` : ''}`); });
console.log(`\nREMOVED LAST TIME AND LEFT REMOVED (${[...removedThen].filter((k) => !kept.has(k)).length})`);
[...removedThen].filter((k) => !kept.has(k)).forEach((k) => { const v = plan.cards.find((c) => c.id === k); console.log(`  ${goneNow.includes(v) ? 'ok  ' : 'kept'} ${title.get(k)} -> ${v?.verdict || 'no verdict'}${v?.sameAs ? ` (same as ${title.get(v.sameAs)})` : ''}${v?.why ? ` — ${v.why}` : ''}`); });
console.log('\nHERE, WITH A COUNT OR A REASON');
by('here').filter((c) => c.quantity > 0 || c.why).forEach((c) => console.log(`  ${title.get(c.id)}${c.quantity > 0 ? ` = ${c.quantity}` : ''}  "${c.heard}"${c.why ? ` — ${c.why}` : ''}`));
console.log('\nHERE BUT NOT CONFIRMED LAST TIME');
by('here').filter((c) => removedThen.has(c.id)).forEach((c) => console.log(`  ${title.get(c.id)}  "${c.heard}"${c.why ? ` — ${c.why}` : ''}`));
console.log('\nADDED');
plan.added.forEach((a) => console.log(`  ${a.name} = ${a.quantity}${a.perishable ? `, ${a.estimatedShelfLifeDays}d` : ' (pantry)'}  "${a.heard}"${a.why ? ` — ${a.why}` : ''}`));
console.log('\nUNCLEAR');
plan.unclear.forEach((u) => console.log(`  "${u.heard}" — ${u.why}`));
