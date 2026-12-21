// Set up (or re-check) Suppergood's sign-in to South Mountain Creamery.
//
//   node scripts/creamery-signin.mjs           ask for the email and password, try them, save them
//   node scripts/creamery-signin.mjs --check   use the saved ones; sign in and read the orders page once
//
// Matt types the password here himself; it is never shown, printed or sent
// anywhere but the creamery. Saved to ~/.config/creamery/keys.env (only this
// account can read it). The page it reads is kept beside it as
// last-orders.html, private, so the reader can be built against the real thing.
// Four requests to the creamery per run, one at a time.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';

const require = createRequire(import.meta.url);
const { signIn, ordersPage } = require('../aws-lambda/creameryOrder.js');
const DIR = join(homedir(), '.config', 'creamery');
const KEYS = join(DIR, 'keys.env');
const check = process.argv.includes('--check');

// One reader for both questions (a second reader opened after the first one
// closed never got the keyboard back: the script sat silent after "Email:").
let rl = null;
let muted = false;
function ask(question, hidden = false) {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (text) => { if (!muted) write(text); }; // nothing typed into a hidden answer is echoed
  }
  return new Promise((resolve) => {
    // The reader writes the question itself (written by hand, its first
    // redraw wiped the line); only what is typed afterwards is muted.
    rl.question(question, (answer) => { muted = false; if (hidden) process.stdout.write('\n'); resolve(hidden ? answer : answer.trim()); });
    muted = hidden;
  });
}

function saved() {
  if (!existsSync(KEYS)) return {};
  return Object.fromEntries(readFileSync(KEYS, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), JSON.parse(l.slice(l.indexOf('=') + 1))]));
}

let email;
let password;
if (check) {
  ({ CREAMERY_EMAIL: email, CREAMERY_PASSWORD: password } = saved());
  if (!email || !password) { console.error('Nothing saved yet. Run it without --check first.'); process.exit(1); }
} else {
  console.log('The creamery account’s sign-in (the one you or Carrie use on their site).');
  email = await ask('Email: ');
  password = await ask('Password (not shown as you type): ', true);
  rl.close();
  if (process.env.CREAMERY_DRY) { console.log(`(dry run) got an email of ${email.length} characters and a password of ${password.length}`); process.exit(0); }
}

try {
  const cookies = await signIn({ email, password });
  const html = await ordersPage({ cookies });
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  if (!check) {
    // JSON-quoted so any character in the password survives the file.
    writeFileSync(KEYS, `CREAMERY_EMAIL=${JSON.stringify(email)}\nCREAMERY_PASSWORD=${JSON.stringify(password)}\n`, { mode: 0o600 });
    chmodSync(KEYS, 0o600);
  }
  writeFileSync(join(DIR, 'last-orders.html'), html, { mode: 0o600 });
  const items = (html.match(/class="cart-item /g) || []).length;
  console.log(`Signed in. The orders page came back (${Math.round(html.length / 1024)} KB, ${items} item rows).${check ? '' : ' Saved.'}`);
} catch (error) {
  console.error(`That didn’t work: ${error.message}`);
  if (!check) console.error('Nothing was saved.');
  process.exit(1);
}
