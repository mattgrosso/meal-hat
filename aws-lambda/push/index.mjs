// Lambda `meal-hat-push`: every 15 minutes it looks at each hat that has
// anyone signed up for notices, asks plan.mjs what is due, and sends it.
//
// The house recipe (cinemaroll-push and the rest): a service-account sign-in
// with node crypto, declarative web-push payloads for Home Screen copies, and
// Apple directly (apnsSend, a house file) for the iOS shell on Matt's Duo.
// Subscriptions that have died are pruned as they are found.
//
//   <hat>/push/<uid> = { wants: { cook, shop, check }, subscriptions: { <id>: web sub | { apns, sandbox } }, label }
//   <hat>/push/state = what was last said (plan.mjs), written here
//   <hat>/push/<uid>/inbox = what each person was told, for the app's strip (src/store/inbox.js)
//
// Env: FIREBASE_SA, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
// APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_TOPIC (com.mattgrosso.mealhat).
import crypto from 'node:crypto';
import webpush from 'web-push';
import apns from './apnsSend.cjs';
import { dueNotices, recipients, prepTimeOf, creameryReadDue, KIND_IDS, cookedOn, dayEndsAt, localTime } from './plan.mjs';
import { inboxEntry, inboxPrune, noticePath, noticeWhat } from '../../src/store/inbox.js';
import creameryRoute from '../creameryRoute.js';
import creameryOrder from '../creameryOrder.js';
import creameryCatalog from '../creamery.js';
import { mirrorMenuFeed, sameMirrorFeed, shopPlanDue, shopPlanWrites } from '../../src/store/menu.js';

const DATABASE_URL = 'https://meal-hat-default-rtdb.firebaseio.com';
const APP_URL = 'https://mealhat.com';
// Top-level nodes that are not hats.
const NOT_HATS = new Set(['bugReports', 'bugReportResolutions', 'fridge', 'mirrorFeed', 'pairings', 'usage', 'siteUsage']);

let token = { value: null, expires: 0 };
const b64 = (value) => Buffer.from(value).toString('base64url');
async function dbToken () {
  if (token.value && Date.now() < token.expires - 60000) return token.value;
  const sa = JSON.parse(process.env.FIREBASE_SA);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${unsigned}.${signature}` });
  if (!res.ok) throw new Error(`OAuth token exchange failed: ${res.status}`);
  const data = await res.json();
  token = { value: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return token.value;
}
async function db (path, { method = 'GET', body, query = '' } = {}) {
  const res = await fetch(`${DATABASE_URL}/${path}.json?${query}`, { method, headers: { Authorization: `Bearer ${await dbToken()}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`database ${method} ${path}: ${res.status}`);
  const text = await res.text();
  return text && text !== 'null' ? JSON.parse(text) : null;
}

let vapid = false;
const payloadFor = (notice, key = '') => JSON.stringify({ web_push: 8030, notification: { title: notice.title, body: notice.body, navigate: `${APP_URL}/#${noticePath(notice.path, key)}`, tag: `meal-hat-${notice.tag || notice.kind}`, app_badge: notice.badge, ...(notice.data ? { data: notice.data } : {}) } });

async function send (hat, uid, subscriptions, payload) {
  if (!vapid) { webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:mattgrosso@gmail.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY); vapid = true; }
  let delivered = 0;
  await Promise.all(Object.entries(subscriptions || {}).map(async ([id, sub]) => {
    const drop = () => db(`${hat}/push/${uid}/subscriptions/${id}`, { method: 'DELETE' }).catch(() => {});
    if (apns.isShellRow(sub)) {
      const result = await apns.sendToShell(sub, payload);
      if (result.delivered) delivered += 1;
      else if (result.dead) await drop();
      else console.error(`shell push to ${uid}/${id} failed:`, result.status, result.reason);
      return;
    }
    if (!sub?.endpoint || !sub.keys) return;
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 6 * 3600, urgency: 'normal', contentType: 'application/json' });
      delivered += 1;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) await drop();
      else console.error(`push to ${uid}/${id} failed:`, error.statusCode || error.message);
    }
  }));
  return delivered;
}

// The Magic Mirror's panel, from the menu (store/menu.js mirrorMenuFeed).
// Written here, by the server, so it stays current with nobody's phone open.
async function publishMirror (hat, now) {
  const [fridgeKey, secret] = await Promise.all([db(`${hat}/fridgeKey`), db(`${hat}/mirrorFeedKey`)]);
  if (!fridgeKey || !secret) return;
  const [menu, timers, published] = await Promise.all([db(`fridge/${fridgeKey}/menu`), db(`fridge/${fridgeKey}/timers`), db(`mirrorFeed/${hat}/${secret}`)]);
  if (!menu) return;
  const feed = mirrorMenuFeed(menu, timers || {}, now);
  if (sameMirrorFeed(published, feed)) return;
  await db(`mirrorFeed/${hat}/${secret}`, { method: 'PUT', body: { ...feed, updatedAt: now.getTime() } });
}

// "Plan the shop" asked for, and the menu it asked for has landed: its buy
// list goes on the list here, so it arrives with every phone put away
// (store/menu.js shopPlanDue; the app does the same when it's open).
async function finishShopPlan (hat) {
  const plan = await db(`${hat}/shopPlan`);
  if (!plan?.wanted) return plan;
  const fridgeKey = await db(`${hat}/fridgeKey`);
  const menu = fridgeKey ? await db(`fridge/${fridgeKey}/menu`) : null;
  if (!shopPlanDue(plan, menu)) return plan;
  const [catalog, shoppingList] = await Promise.all([db(`${hat}/grocery-catalog`), db(`${hat}/shopping-list`)]);
  const { writes } = shopPlanWrites(menu, { catalog: catalog || {}, shoppingList: shoppingList || {}, newId: () => crypto.randomUUID() });
  await db(hat, { method: 'PATCH', body: writes });
  console.log(`${hat}: shop plan landed from the menu of ${new Date(menu.madeAt).toISOString()}`);
  return { ...plan, wanted: null, appliedFor: menu.madeAt, appliedAt: writes['shopPlan/appliedAt'] };
}

// The linked household's creamery order, read once a day (creameryOrder.js;
// four small requests). Env: CREAMERY_EMAIL, CREAMERY_PASSWORD, CREAMERY_FRIDGE.
// → the record now at fridge/<key>/creameryOrder, or null for any other fridge.
async function creameryDaily (fridgeKey, now) {
  if (!creameryRoute.linked(fridgeKey)) return null;
  const record = await db(`fridge/${fridgeKey}/creameryOrder`);
  if (!creameryReadDue(record, now)) return record;
  let next;
  const byName = await creameryCatalog.creameryIdsByName({ now: now.getTime() }).catch(() => ({}));
  try { next = creameryRoute.goodRecord(await creameryOrder.readOrders({ ...creameryRoute.creds(), now: now.getTime(), byName })); } catch (error) {
    next = creameryRoute.badRecord(record, error, now.getTime());
    console.error('creamery order read failed:', error.message);
  }
  await db(`fridge/${fridgeKey}/creameryOrder`, { method: 'PUT', body: next });
  const closed = creameryOrder.closedWrites(next.deliveries);
  if (Object.keys(closed).length) await db(`fridge/${fridgeKey}`, { method: 'PATCH', body: closed });
  if (!next.error) console.log(`creamery order read: ${next.deliveries.length} deliveries`);
  return next;
}

async function sweepHat (hat, now) {
  await publishMirror(hat, now).catch((error) => console.error(`mirror feed for ${hat} failed:`, error.message));
  const push = await db(`${hat}/push`);
  if (!push) return 0;
  // A just-enabled device asks for a hello: it is the delivery test.
  let sent = 0;
  for (const [uid, person] of Object.entries(push)) {
    if (uid === 'state' || !person?.hello) continue;
    const only = person.subscriptions?.[person.hello] ? { [person.hello]: person.subscriptions[person.hello] } : null;
    if (only) sent += await send(hat, uid, only, payloadFor({ kind: 'hello', title: 'Suppergood', body: 'Notifications are on for this device.', path: '/', badge: 0 }));
    await db(`${hat}/push/${uid}/hello`, { method: 'DELETE' }).catch(() => {});
  }
  const shopPlan = await finishShopPlan(hat).catch((error) => { console.error(`shop plan for ${hat} failed:`, error.message); return null; });
  const fridgeKey = await db(`${hat}/fridgeKey`);
  if (!fridgeKey) return sent;
  const creamery = await creameryDaily(fridgeKey, now).catch((error) => { console.error(`creamery read for ${hat} failed:`, error.message); return null; });
  const anyone = KIND_IDS.some((kind) => recipients(push, kind).length);
  if (!anyone) return sent;
  // A delivery that has come and isn't in the house yet (kept by the reads).
  let creameryArrived = null;
  if (creamery) {
    const delivered = await db(`fridge/${fridgeKey}/creameryDelivered`, { query: 'orderBy="$key"&limitToLast=4' }).catch(() => null);
    const waiting = Object.values(delivered || {}).filter((d) => d && d.date && !d.takenAt && Array.isArray(d.items) && d.items.length && now.getTime() - Date.parse(`${d.date}T12:00:00Z`) < 3 * 86400000).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (waiting) creameryArrived = { date: waiting.date, count: waiting.items.length };
  }
  // The days the open orders close, once the real order has been read.
  const creameryCloses = creamery?.deliveries?.length ? creamery.deliveries.map((d) => d.closes).filter(Boolean) : null;
  const [menu, timers, log, lastRun, list, trip, cookingNow] = await Promise.all([
    db(`fridge/${fridgeKey}/menu`), db(`fridge/${fridgeKey}/timers`),
    db(`${hat}/cooking/kitchen/log`, { query: 'orderBy="$key"&limitToLast=10' }),
    db(`${hat}/talk-runs`, { query: 'orderBy="$key"&limitToLast=1' }),
    db(`${hat}/shopping-list`),
    db(`${hat}/shopTrip`),
    db(`${hat}/cooking/kitchen/now`)
  ]);
  const lastCheckAt = Date.parse(Object.values(lastRun || {})[0]?.at || '') || 0;
  const listCount = Object.values(list || {}).filter((row) => row && !row.purchased).length;
  // Creamery rows still to go into the order: with the real order read, a
  // row whose item is already in an open delivery no longer counts.
  const inOpenOrders = new Set((creamery?.deliveries || []).filter((d) => d.open).flatMap((d) => d.items.map((item) => String(item.id || ''))).filter(Boolean));
  const creameryCount = Object.values(list || {}).filter((row) => row && !row.purchased && row.shop === 'creamery' && !inOpenOrders.has(String(row.creameryId || '-'))).length;
  const prepTimes = Object.fromEntries(recipients(push, 'prep').map(({ uid }) => [uid, prepTimeOf(push[uid])]));
  const { notices, state } = dueNotices({ menu, timers: timers || {}, log: log || {}, lastCheckAt, listCount, creameryCount, creameryCloses, creameryArrived, shopPlan, trip, cookingNow, state: push.state || {}, prepTimes, now });
  // Said first, then sent: a send that fails must not be repeated every 15 minutes.
  if (JSON.stringify(state) !== JSON.stringify(push.state || {})) await db(`${hat}/push/state`, { method: 'PUT', body: state });
  // Each notice is also kept in its people's inboxes, so the app can say what
  // it was after the dot has gone (src/store/inbox.js). Kept first, then sent.
  const { day } = localTime(now);
  const ends = dayEndsAt(now);
  const aboutOf = (what) => (what === 'ate' ? state.ateAskedFor : what === 'receipt' ? trip?.firstTickAt : what === 'delivery' ? creameryArrived?.date : null) ?? null;
  const facts = { cookedToday: cookedOn(log || {}, cookingNow, day), lastCheckAt, trip, creameryArrived, shopPlan, log: log || {}, cookingNow };
  const inboxWrites = {};
  for (const [uid, person] of Object.entries(push)) {
    if (uid === 'state' || !person?.inbox) continue;
    for (const key of inboxPrune(person.inbox, facts, uid, now.getTime())) inboxWrites[`push/${uid}/inbox/${key}`] = null;
  }
  const deliveries = notices.map((notice) => {
    const people = recipients(push, notice.kind).filter((p) => (!notice.to || notice.to.includes(p.uid)) && !(notice.notTo || []).includes(p.uid));
    const { key, entry } = inboxEntry(notice, { now: now.getTime(), day, dayEndsAt: ends, about: aboutOf(noticeWhat(notice)) });
    for (const person of people) inboxWrites[`push/${person.uid}/inbox/${key}`] = entry;
    return { notice, people, key };
  });
  if (Object.keys(inboxWrites).length) await db(hat, { method: 'PATCH', body: inboxWrites }).catch((error) => console.error(`inbox for ${hat} failed:`, error.message));
  for (const { notice, people, key } of deliveries) {
    for (const person of people) sent += await send(hat, person.uid, person.subscriptions, payloadFor(notice, key));
  }
  if (notices.length) console.log(`${hat}: ${notices.map((n) => n.kind).join(', ')}`);
  return sent;
}

export async function handler () {
  const now = new Date();
  const root = await db('', { query: 'shallow=true' });
  const hats = Object.keys(root || {}).filter((key) => !NOT_HATS.has(key));
  let sent = 0;
  for (const hat of hats) {
    try { sent += await sweepHat(hat, now); } catch (error) { console.error(`sweep of ${hat} failed:`, error.message); }
  }
  return { hats: hats.length, sent };
}
