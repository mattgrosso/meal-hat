// Give the server the household's creamery sign-in. Prints no secret.
//
//   node scripts/creamery-setup.mjs [hat]      (hat defaults to mattgrosso-gmail-com)
//
// Reads ~/.config/creamery/keys.env (made by scripts/creamery-signin.mjs) and
// the hat's fridge key, and adds three settings to BOTH Lambdas that touch the
// creamery, leaving every other setting as it is:
//   perishable-vision   the app's taps (read now, add to / take out of the order)
//   meal-hat-push       the one read a day
//   CREAMERY_EMAIL, CREAMERY_PASSWORD, CREAMERY_FRIDGE (the one fridge that may use them)
// Run it again after changing the creamery password.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const hat = process.argv[2] || 'mattgrosso-gmail-com';
const AWS = join(homedir(), 'aws-cli', 'aws');
const ARGS = ['--profile', 'personal', '--region', 'us-east-1'];
const keys = Object.fromEntries(readFileSync(join(homedir(), '.config', 'creamery', 'keys.env'), 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), JSON.parse(l.slice(l.indexOf('=') + 1))]));
if (!keys.CREAMERY_EMAIL || !keys.CREAMERY_PASSWORD) throw new Error('No saved sign-in. Run scripts/creamery-signin.mjs first.');
const fridge = JSON.parse(execFileSync('firebase', ['database:get', `/${hat}/fridgeKey`, '--project', 'meal-hat'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'null');
if (typeof fridge !== 'string' || fridge.length < 32) throw new Error(`No fridge key found for ${hat}.`);

const dir = mkdtempSync(join(tmpdir(), 'creamery-'));
try {
  for (const fn of ['perishable-vision', 'meal-hat-push']) {
    const now = JSON.parse(execFileSync(AWS, ['lambda', 'get-function-configuration', '--function-name', fn, ...ARGS, '--query', 'Environment.Variables', '--output', 'json'], { encoding: 'utf8' })) || {};
    const Variables = { ...now, CREAMERY_EMAIL: keys.CREAMERY_EMAIL, CREAMERY_PASSWORD: keys.CREAMERY_PASSWORD, CREAMERY_FRIDGE: fridge };
    const size = JSON.stringify(Variables).length;
    if (size > 4000) throw new Error(`${fn}: its settings would be ${size} characters; the limit is 4096.`);
    const file = join(dir, `${fn}.json`);
    writeFileSync(file, JSON.stringify({ Variables }), { mode: 0o600 });
    execFileSync(AWS, ['lambda', 'update-function-configuration', '--function-name', fn, ...ARGS, '--environment', `file://${file}`, '--query', 'LastUpdateStatus', '--output', 'text'], { encoding: 'utf8' });
    execFileSync(AWS, ['lambda', 'wait', 'function-updated', '--function-name', fn, ...ARGS]);
    console.log(`${fn}: ${Object.keys(Variables).length} settings (${size} characters), the creamery's three among them`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
