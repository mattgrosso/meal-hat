#!/usr/bin/env node
//
// "Talk about the list", asked of the live list and printed (the `talk`
// pantry job). One model read per sentence. Writes nothing and files nothing:
// it shows what the app WOULD change, remember, and pass on as a request for
// the app itself.
//
//   npx vite-node scripts/list-talk-try.mjs "why is ricotta on here?" ...
import { talkRequest, applyTalk } from '../src/store/listTalk.js';
import { runLambdaJob, dbGet, HAT } from './lib/lambda-job.mjs';

const sentences = process.argv.slice(2);
if (!sentences.length) { console.error('usage: list-talk-try.mjs "what he says" ...'); process.exit(1); }
const [catalog, shoppingList, lessons] = await Promise.all([dbGet(`/${HAT}/grocery-catalog`), dbGet(`/${HAT}/shopping-list`), dbGet(`/${HAT}/list-lessons`)]);
let n = 0;
for (const message of sentences) {
  const request = talkRequest({ shoppingList: shoppingList || {}, catalog: catalog || {}, lessons: lessons || {}, message });
  const { result, seconds } = await runLambdaJob({ pantry: request.pantry });
  const out = applyTalk(result, request, { shoppingList: shoppingList || {}, catalog: catalog || {}, lessons: lessons || {}, newId: () => `try-${n += 1}` });
  console.log(`"${message}"  (${seconds}s)`);
  console.log(`   says: ${out.reply}`);
  for (const line of out.done) console.log(`   would do: ${line}`);
  if (out.forTheApp) console.log(`   FOR THE APP: ${out.forTheApp}`);
  console.log('');
}
