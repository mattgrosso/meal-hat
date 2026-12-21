#!/usr/bin/env node
//
// Everything on record about a food, in one timeline: the troubleshooting
// tool for "why is X on the list?" and "I told it we have X".
//
//   yarn trace eggs               the last 30 days
//   yarn trace "cheddar" --days 90
//   yarn trace --list             the shopping list's whole log, newest last
//   --hat <name>                another household (default: Matt's own)
//
// Reads four records (store/changeLog.js says what each holds):
//   the list's change log   <hat>/changes
//   the house's log         fridge/<key>/history
//   every menu kept         fridge/<key>/menus  (what it asked to buy and why,
//                           and what the house held of the food at the time)
//   the conversations       <hat>/list-talks, and each read-out (<hat>/talk-runs)
// Through the Firebase CLI, like fetch-bug-reports. Writes nothing.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const PROJECT = 'meal-hat';
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const HAT = flag('--hat') || 'mattgrosso-gmail-com';
const DAYS = Number(flag('--days')) || 30;
const wholeList = args.includes('--list');
const food = args.filter((a, i) => !a.startsWith('--') && !['--hat', '--days'].includes(args[i - 1])).join(' ').trim();
if (!food && !wholeList) { console.log('Say a food: yarn trace eggs   (or: yarn trace --list)'); process.exit(1); }

const read = async (path) => {
  try { return JSON.parse((await run('firebase', ['database:get', path, '--project', PROJECT], { maxBuffer: 256 * 1024 * 1024 })).stdout || 'null'); } catch (error) {
    if (/login|auth/i.test(String(error.stderr))) { console.error('The Firebase CLI is signed out: run `firebase login`.'); process.exit(1); }
    return null;
  }
};
const words = food.toLowerCase().replace(/s\b/g, '').split(/\s+/).filter(Boolean);
const about = (text) => wholeList || (text && words.every((word) => new RegExp(`\\b${word.replace(/[^a-z0-9]/g, '')}`).test(String(text).toLowerCase()))));
const since = Date.now() - DAYS * 864e5;
const when = (at) => new Date(at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const lines = [];
const say = (at, text) => { const t = typeof at === 'number' ? at : Date.parse(at); if (t >= since) lines.push([t, text]); };

const key = await read(`/${HAT}/fridgeKey`);
const [changes, history, menus, talks, runs] = await Promise.all([
  read(`/${HAT}/changes`), key ? read(`/fridge/${key}/history`) : null, key ? read(`/fridge/${key}/menus`) : null, read(`/${HAT}/list-talks`), read(`/${HAT}/talk-runs`)
]);

for (const c of Object.values(changes || {})) {
  if (about(c.food)) say(c.at, `LIST   ${c.what} ${c.food}  [${c.by}]${c.why ? `  ${c.why}` : ''}${c.detail ? `  (${c.detail})` : ''}`);
}
if (!wholeList) {
  for (const h of Object.values(history || {})) {
    if (about(h.title)) say(h.at, `HOUSE  ${h.action} ${h.title}  [${h.source}]${h.detail ? `  ${h.detail}` : ''}`);
  }
  for (const m of Object.values(menus || {})) {
    const buys = [...(m.buy || []), ...(m.tryNext || []).flatMap((d) => (d.buy || []).map((b) => ({ ...b, why: `to try ${d.name}` })))].filter((b) => about(b.name));
    const had = (m.given?.cards || []).filter(about);
    const dinners = (m.dinners || []).filter((d) => (d.uses || []).some((u) => about(u.title || u.name || ''))).map((d) => d.name);
    if (buys.length || had.length) {
      say(m.madeAt, `MENU   written (${m.given?.asked || 'reason not kept'}). House held: ${had.join(', ') || 'no card for it'}.` +
        (buys.length ? ` ASKED TO BUY: ${buys.map((b) => `${b.name}, ${b.amount || '?'} (${b.why || 'no reason'})`).join('; ')}.` : ' Did not ask to buy it.') +
        (dinners.length ? ` Dinners using it: ${dinners.slice(0, 6).join(', ')}.` : ''));
    }
  }
  for (const t of Object.values(talks || {})) {
    if (about(`${t.message} ${t.reply} ${(t.done || []).join(' ')}`)) say(t.at, `TALK   he said: "${String(t.message).slice(0, 200)}"  ->  ${(t.done || []).join('; ') || 'nothing changed'}`);
  }
  for (const [id, r] of Object.entries(runs || {})) {
    const heard = [...(r.reader?.cards || []).filter((c) => about(c.heard)), ...(r.reader?.added || []).filter((a) => about(`${a.name} ${a.heard}`))];
    const did = [...(r.report?.added || []).filter((a) => about(a.name)).map((a) => `added ${a.name}`), ...(r.report?.removed || []).filter((a) => about(a.title)).map((a) => `removed ${a.title}`), ...(r.report?.confirmed || []).filter((a) => about(a.title)).map((a) => `kept ${a.title}${a.quantity ? ` at ${a.quantity}` : ''}`)];
    if (heard.length || did.length) say(r.at, `READ-OUT ${id}  heard: ${heard.map((h) => `"${h.heard}"${h.name ? ` as ${h.name}` : ''}${h.verdict ? ` (${h.verdict})` : ''}`).join('; ') || 'nothing'}  |  did: ${did.join('; ') || 'NOTHING'}`);
  }
}
lines.sort((a, b) => a[0] - b[0]);
console.log(`\n${wholeList ? 'The shopping list' : `"${food}"`}, the last ${DAYS} days (Eastern time). ${lines.length} entries.\n`);
for (const [t, text] of lines) console.log(`${when(t).padEnd(18)} ${text}`);
if (!changes) console.log('\n(The list\'s change log starts 2026-12-21; nothing was kept before that.)');
if (!menus) console.log('(Menus have been kept since 2026-12-21; earlier ones were overwritten.)');
process.exit(0);
