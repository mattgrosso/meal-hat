#!/usr/bin/env node
//
// Call the live scan endpoint's Harris Teeter route (aws-lambda/kroger.js) as
// the kitchen wall would: the wall's key (~/.config/apps-mcp/kitchen-key) is
// traded for a Firebase token, the hat's fridge key is read with it, and the
// store request is sent. Prints a summary, never a key or token.
//
//   node scripts/store-probe.mjs '{"match":["Eggs"],"fresh":["0001111060903"]}'
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const readEnv = (name) => Object.fromEntries(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const env = { ...readEnv('.env'), ...readEnv('.env.local') };
const config = readFileSync(new URL('../src/firebase.js', import.meta.url), 'utf8');
const apiKey = env.VUE_APP_GOOGLE_API_KEY;
const dbUrl = (config.match(/databaseURL:\s*['"]([^'"]+)/) || [])[1];
const wallKey = readFileSync(`${homedir()}/.config/apps-mcp/kitchen-key`, 'utf8').trim();

const custom = await (await fetch(`${env.VUE_APP_KITCHEN_API.replace(/\/$/, '')}/kitchen/token`, { method: 'POST', headers: { Authorization: `Bearer ${wallKey}` } })).json();
const signed = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: custom.token, returnSecureToken: true })
})).json();
const idToken = signed.idToken;
const hat = custom.hat || 'mattgrosso-gmail-com';
const fridgeKey = await (await fetch(`${dbUrl}/${hat}/fridgeKey.json?auth=${idToken}`)).json();

const started = Date.now();
const res = await fetch('https://ifnzds1okb.execute-api.us-east-1.amazonaws.com/scan', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fridgeKey}`, 'X-Firebase-Token': idToken, Origin: 'https://mealhat.com' },
  body: JSON.stringify({ store: JSON.parse(process.argv[2] || '{"match":["Eggs"]}') })
});
const body = await res.json();
console.log(res.status, `${Date.now() - started} ms`);
for (const [name, m] of Object.entries(body.matched || {})) console.log('match', name, '→', m.best ? `${m.best.name} ${m.best.size} aisle ${m.best.aisle?.number ?? '-'} $${m.best.price}` : 'none', `(+${m.others.length})`);
for (const p of Object.values(body.fresh || {})) console.log('fresh', p.name, p.price, p.promo, p.stock);
if (body.found) console.log('found', body.found.length, body.found.slice(0, 3).map((p) => p.name));
if (body.error) console.log(body.error);
