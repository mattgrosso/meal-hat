// A full log of what changed on the shopping list, and why.
//
// Matt, 2026-12-21, after a morning of asking where a row had come from and
// finding nothing recorded: "we should maintain a full log of everything that
// gets changed and why so that we can always troubleshoot."
//
// Three logs, one for each thing that changes, all kept for good:
//   <hat>/changes/<id>          the shopping list (this file): every row
//                               added, removed, ticked or changed, by what,
//                               and why
//   fridge/<key>/history/<id>   the house: every card added, recounted,
//                               removed, used by a dinner
//   fridge/<key>/menus/<at>     every menu Claude wrote, whole, with the
//                               cards it was given (the scan Lambda keeps it)
// `yarn trace <food>` reads all three, with the conversations and read-outs,
// into one timeline for a food.
//
// An entry: { at (ISO), area: 'list', what, food, by, why, row, detail? }
//   what  added | removed | ticked | unticked | changed | kept | moved
//   by    app (a tap in the app) | talk (Talk about the list) | plan (Plan
//         the shop) | wall (the kitchen tablet) | tidy (the app's own
//         clearing of ticked rows)
// Pure. Imports nothing: the plan's own entries are written by menu.js, which
// the notifications Lambda bundles, and it repeats the few lines it needs.

const clip = (value, max) => String(value ?? '').trim().slice(0, max);

/** A sortable id for an entry. */
export const changeId = (now = Date.now()) => `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Writes against the shopping list -> the rows as they will be.
 * `writes` is path -> value under the hat: "shopping-list/<id>" (a whole row
 * or null) or "shopping-list/<id>/<field>". Other paths are ignored.
 */
export function rowsAfter (before = {}, writes = {}) {
  const after = {};
  const touched = new Set();
  for (const [path, value] of Object.entries(writes || {})) {
    const [node, id, field] = String(path).split('/');
    if (node !== 'shopping-list' || !id) continue;
    touched.add(id);
    if (!(id in after)) after[id] = before?.[id] ? { ...before[id] } : null;
    if (!field) after[id] = value ? { ...value } : null;
    else if (after[id]) { if (value === null || value === undefined) delete after[id][field]; else after[id][field] = value; }
  }
  return { after, touched: [...touched] };
}

/**
 * What a set of writes does to the list, as log entries.
 *   by   who made the change (see above)
 *   why  the reason, in a sentence, when the caller knows one
 */
export function listChanges (before = {}, writes = {}, { catalog = {}, by = 'app', why = '', now = new Date() } = {}) {
  const { after, touched } = rowsAfter(before, writes);
  const at = now.toISOString();
  const entries = [];
  const nameOf = (row) => clip(catalog?.[row?.groceryId]?.name || row?.groceryId || 'a food', 80);
  const add = (id, row, what, reason, detail = '') => entries.push({ at, area: 'list', what, food: nameOf(row), by, why: clip(reason, 300), row: id, ...(detail ? { detail: clip(detail, 200) } : {}) });
  for (const id of touched) {
    const was = before?.[id] || null;
    const is = after[id];
    if (!was && is) { add(id, is, 'added', why || is.fromMenu || '', is.shop === 'creamery' ? 'creamery' : ''); continue; }
    if (was && !is) { add(id, was, 'removed', why || (was.purchased ? 'bought on an earlier day' : ''), was.fromMenu ? `it was on for: ${was.fromMenu}` : ''); continue; }
    if (!was || !is) continue;
    if (!was.purchased && is.purchased) add(id, is, 'ticked', why);
    if (was.purchased && !is.purchased) add(id, is, 'unticked', why);
    if (Number(was.quantity) !== Number(is.quantity) && is.quantity !== undefined) add(id, is, 'changed', why, `how many: ${was.quantity ?? 1} to ${is.quantity}`);
    if (!was.tryConfirmed && is.tryConfirmed) add(id, is, 'kept', why || `said yes to trying ${is.tryFor || 'it'}`);
    if ((was.shop || 'store') !== (is.shop || 'store')) add(id, is, 'moved', why, `to ${is.shop === 'creamery' ? 'the creamery' : 'Harris Teeter'}`);
  }
  return entries;
}

/** Entries as writes under the hat, to go in the same update as the change. */
export function changeWrites (entries = [], now = Date.now()) {
  const writes = {};
  entries.forEach((entry, i) => { writes[`changes/${changeId(now + i)}`] = entry; });
  return writes;
}
