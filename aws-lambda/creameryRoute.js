// The app's way to the household's real creamery order (creameryOrder.js):
//   { creamery: { read: true } }                         read it (at most every ten minutes)
//   { creamery: { change: { date, add: [{id, qty}], remove: [{id, qty}] } } }
// Answered at once, no model, no job. The result is also kept at
// fridge/<key>/creameryOrder, where every device (and the menu) reads it.
//
// ONE household has a creamery sign-in: the server's settings name its fridge
// (CREAMERY_FRIDGE) beside the sign-in (CREAMERY_EMAIL, CREAMERY_PASSWORD).
// Any other fridge is told plainly that it isn't linked, and nothing is tried.
// A flag in the database would not do: a fridge can write its own node.
const { readOrders, changeOrder, closedWrites, MAX_UNITS } = require('./creameryOrder.js');
const { creameryIdsByName } = require('./creamery.js');

const DATABASE_URL = 'https://meal-hat-default-rtdb.firebaseio.com';
const READ_EVERY = 10 * 60 * 1000;
// A refused sign-in is not tried again by itself for days: repeated bad
// sign-ins are how an account gets locked, and how a site takes notice.
const AFTER_REFUSAL = 3 * 24 * 60 * 60 * 1000;

const linked = (key, env = process.env) => Boolean(env.CREAMERY_EMAIL && env.CREAMERY_PASSWORD && env.CREAMERY_FRIDGE && key === env.CREAMERY_FRIDGE);
const creds = (env = process.env) => ({ email: env.CREAMERY_EMAIL, password: env.CREAMERY_PASSWORD });

/** What is kept after a read that worked: the deliveries, and when. */
const goodRecord = (order) => ({ readAt: order.readAt, deliveries: order.deliveries || [], error: null });
/** After one that didn't: the last good deliveries stay, with what went wrong. */
const badRecord = (previous, error, now) => ({
  readAt: previous?.readAt || 0,
  deliveries: previous?.deliveries || [],
  error: { at: now, message: String(error?.message || error).slice(0, 200), refused: /refused the sign-in/.test(String(error?.message || '')) }
});
/** May an automatic read be tried now? (Not soon after a refusal.) */
const mayRead = (record, now) => !(record?.error?.refused && now - record.error.at < AFTER_REFUSAL);

let busy = false;

async function handleCreamery (request, { key, token, fetchImpl = fetch, now = Date.now(), env = process.env } = {}) {
  if (!linked(key, env)) return { linked: false };
  const at = `${DATABASE_URL}/fridge/${key}/creameryOrder.json?auth=${encodeURIComponent(token)}`;
  const previous = await fetchImpl(at).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const keep = async (record) => {
    await fetchImpl(at, { method: 'PUT', body: JSON.stringify(record) }).catch(() => null);
    const closed = closedWrites(record.deliveries);
    if (Object.keys(closed).length) await fetchImpl(`${DATABASE_URL}/fridge/${key}.json?auth=${encodeURIComponent(token)}`, { method: 'PATCH', body: JSON.stringify(closed) }).catch(() => null);
  };
  // The catalog's names → ids; the order is still worth having without them.
  const byName = await creameryIdsByName({ fetchImpl, now }).catch(() => ({}));
  if (busy) return { linked: true, order: previous, busy: true };
  busy = true;
  try {
    if (request?.change) {
      const change = request.change;
      let result;
      try { result = await changeOrder({ ...creds(env), date: String(change.date || ''), add: change.add, remove: change.remove, fetchImpl, now, byName }); } catch (error) {
        // Nothing was changed (or nothing could be confirmed): say why, keep what we knew.
        return { linked: true, order: previous, error: String(error.message || error).slice(0, 200) };
      }
      const record = goodRecord(result);
      await keep(record);
      return { linked: true, order: record, results: result.results };
    }
    // A plain read: not more often than every ten minutes, whoever asks.
    if (previous?.readAt && now - previous.readAt < READ_EVERY && !previous.error) return { linked: true, order: previous };
    try {
      const record = goodRecord(await readOrders({ ...creds(env), fetchImpl, now, byName }));
      await keep(record);
      return { linked: true, order: record };
    } catch (error) {
      const record = badRecord(previous, error, now);
      await keep(record);
      return { linked: true, order: record };
    }
  } finally { busy = false; }
}

module.exports = { handleCreamery, linked, creds, goodRecord, badRecord, mayRead, READ_EVERY, AFTER_REFUSAL, MAX_UNITS };
