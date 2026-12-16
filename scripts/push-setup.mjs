// One-time set-up for the notifications Lambda (meal-hat-push). Prints no
// secret.
//
//   node scripts/push-setup.mjs keys            make the web-push key pair if there is none
//                                               (~/.config/meal-hat/push.json) and write its
//                                               public half to src/utils/pushKey.js
//   node scripts/push-setup.mjs env <in> <out>  build the Lambda's environment from that pair,
//                                               the Meal Hat service key, and the Apple-push
//                                               settings of another push Lambda (<in>: its
//                                               Environment.Variables as JSON). <out> holds
//                                               secrets: delete it after use.
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const keyFile = `${os.homedir()}/.config/meal-hat/push.json`;
const [command, input, output] = process.argv.slice(2);

if (command === 'keys') {
  let keys;
  try {
    keys = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  } catch {
    keys = require('../aws-lambda/push/node_modules/web-push').generateVAPIDKeys();
    fs.writeFileSync(keyFile, JSON.stringify(keys), { mode: 0o600 });
  }
  fs.writeFileSync(new URL('../src/utils/pushKey.js', import.meta.url), [
    '// The public half of the web-push key pair (the private half is in the',
    '// meal-hat-push Lambda and ~/.config/meal-hat/push.json). Public by design.',
    `export const VAPID_PUBLIC_KEY = '${keys.publicKey}';`,
    ''
  ].join('\n'));
  console.log('key pair ready; public half written to src/utils/pushKey.js');
} else if (command === 'env') {
  const other = JSON.parse(fs.readFileSync(input, 'utf8'));
  const keys = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  const sa = JSON.parse(fs.readFileSync(`${os.homedir()}/.config/meal-hat/meal-hat-adminsdk.json`, 'utf8'));
  const Variables = {
    FIREBASE_SA: JSON.stringify(sa),
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: other.VAPID_SUBJECT || 'mailto:mattgrosso@gmail.com',
    APNS_KEY: other.APNS_KEY,
    APNS_KEY_ID: other.APNS_KEY_ID,
    APNS_TEAM_ID: other.APNS_TEAM_ID,
    APNS_TOPIC: 'com.mattgrosso.mealhat'
  };
  fs.writeFileSync(output, JSON.stringify({ Variables }), { mode: 0o600 });
  console.log(`environment written (${JSON.stringify(Variables).length} of 4096 characters); Apple key ${Variables.APNS_KEY ? 'present' : 'MISSING'}`);
} else {
  console.error('usage: node scripts/push-setup.mjs keys | env <in> <out>');
  process.exit(1);
}
