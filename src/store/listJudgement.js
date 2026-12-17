// The shopping list's "do we already have this?", asked rather than computed.
//
// Matt, 2026-11-30, the day the fridge read-through became the reader's call:
// "this sort of thoughtful interpretation seems like it could be useful in
// other places in the app." The list was the first he picked.
//
// What it replaces, row by row: `rowCoverage` (fridge/inHouse.js) joins a list
// row to a fridge card by EXACT NAME and then does package arithmetic through
// the catalog's `packageSize`. Both halves have failed in ways he saw: a card
// called "Shredded Cheddar" beside a row for "Cheddar Cheese", two bags of
// mozzarella read as short of 3 cups because the size on file was a guess.
// The judgement is the same question put to the reader with the week's meals,
// the list and the whole fridge in front of it (the `list` pantry job,
// aws-lambda/pantry.js): have / short / need for every row, how many packages
// to buy, and the sum in a sentence.
//
// WHAT DOES NOT CHANGE. The stored list is still worked out on every open by
// shoppingPlan.js, for free and at once. A judgement never adds or deletes a
// row; like `partitionStaples`, it only decides which SECTION a row shows in
// and what the row says. And it is only used while it is CURRENT: it carries
// the `basis` it was made from (the rows, the fridge cards, the day), and a
// row is judged by rule again the moment that no longer matches - until the
// next judgement lands, a minute or so later.
//
// Ticking a row off does not change the basis, so shopping costs nothing.
//
// All pure.

import { toISODate } from './schedule'

const list = (value) => Array.isArray(value)
  ? value.filter((entry) => entry != null)
  : (value && typeof value === 'object' ? Object.values(value) : [])
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0)
const text = (value, max) => String(value ?? '').trim().slice(0, max)

// A small stable hash (djb2), so the basis is a short string in the database.
const hash = (input) => {
  let h = 5381
  for (let i = 0; i < input.length; i += 1) h = ((h << 5) + h + input.charCodeAt(i)) >>> 0
  return h.toString(36)
}

/** The rows a judgement is asked about: everything but the plan's own "running low" calls. */
export const judgedRows = (rows = {}, catalog = {}) => Object.entries(rows || {})
  .map(([id, row]) => ({ ...row, id: row?.id || id }))
  .filter((row) => row && row.groceryId && catalog[row.groceryId]?.name && !row.runningLow && !row.purchased)
  .sort((a, b) => String(a.id).localeCompare(String(b.id)))

const cardsOf = (timers = {}) => Object.entries(timers || {})
  .map(([id, timer]) => ({ ...timer, id: timer?.id || id }))
  .filter((timer) => timer && timer.title)
  .sort((a, b) => String(a.id).localeCompare(String(b.id)))

/**
 * What a judgement was made from. Ticking a row off must not ask again, so a
 * ticked row stays in the basis (it is only left out of the question). The
 * day is in, so yesterday's judgement about food that has since gone off is
 * not used.
 */
export const judgementBasis = (rows = {}, catalog = {}, timers = {}, now = new Date()) => hash(JSON.stringify([
  toISODate(now),
  judgedRows(Object.fromEntries(Object.entries(rows || {}).map(([id, row]) => [id, { ...row, purchased: false }])), catalog).map((row) => [row.id, row.groceryId, num(row.quantity), row.source || '']),
  cardsOf(timers).map((timer) => [timer.id, timer.title, num(timer.quantity) || 1, toISODate(timer.expiryDate) || '', timer.seenAt ? 1 : 0])
]))

/**
 * The request, with short ids (r0, c0): the real ones are long uuids, which
 * cost tokens and are easy to get a character wrong in. `rowIds` and `cardIds`
 * map the answer back.
 */
export const judgementRequest = ({ rows = {}, catalog = {}, drawnMeals = [], getMeal = () => null, timers = {}, notes = [], now = new Date() } = {}) => {
  const today = toISODate(now)
  const asked = judgedRows(rows, catalog)
  const cards = cardsOf(timers)
  const nameOf = (groceryId) => catalog[groceryId]?.name || ''
  const meals = list(drawnMeals)
    .map((drawn) => ({ drawn, date: toISODate(drawn.assignedDate) }))
    .filter(({ date }) => date && date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ drawn, date }) => {
      const meal = drawn.mealId ? getMeal(drawn.mealId) : null
      return {
        date,
        name: text(meal?.name || drawn.name || 'A meal', 80),
        ingredients: list(meal?.ingredients || drawn.ingredients)
          .filter((ing) => nameOf(ing.groceryItemId))
          .map((ing) => ({ name: nameOf(ing.groceryItemId), quantity: ing.quantity ?? null, units: catalog[ing.groceryItemId]?.defaultUnits || '' }))
      }
    })
    .slice(0, 60)

  return {
    rowIds: asked.map((row) => row.id),
    cardIds: cards.map((card) => card.id),
    pantry: {
      kind: 'list',
      today,
      // Standing rules he taught the list in conversation (listTalk.js).
      ...(notes.length ? { notes: notes.slice(0, 60).map((n) => text(n, 300)) } : {}),
      rows: asked.map((row, i) => {
        const entry = catalog[row.groceryId]
        return {
          id: `r${i}`,
          name: text(entry.name, 80),
          quantity: row.quantity ?? null,
          units: row.units || entry.defaultUnits || '',
          ...(Number(entry.packageSize) > 0 ? { packageSize: Number(entry.packageSize) } : {}),
          source: row.source === 'meal' ? 'meal' : row.source === 'stock' ? 'stock' : 'manual'
        }
      }),
      meals,
      inventory: cards.map((card, i) => {
        const ms = new Date(card.expiryDate).getTime() - now.getTime()
        const out = { id: `c${i}`, title: text(card.title, 80), quantity: num(card.quantity) || 1 }
        // A card that ran past its date and was then said to be in the house
        // carries a three-day placeholder date (SEEN_GRACE_DAYS), not a real
        // one: three cans of tomato sauce "2 days left". The reader is told
        // when it was seen instead, and judges the food for what it is.
        if (card.shelfStable) out.pantry = true
        else if (card.seenAt) out.seen = toISODate(card.seenAt)
        else if (Number.isFinite(ms)) out.daysLeft = ms >= 0 ? Math.floor(ms / 86400000) : -Math.max(1, Math.ceil(-ms / 86400000))
        return out
      })
    }
  }
}

/** The reader's answer -> { <row id>: { verdict, buy, buyUnit, why, cards } }, in real ids. */
export const readJudgement = (result, { rowIds = [], cardIds = [] } = {}) => {
  const rows = {}
  list(result?.rows).forEach((row) => {
    const id = rowIds[Number(String(row?.id || '').slice(1))]
    if (!id || String(row.id)[0] !== 'r' || rows[id]) return
    const verdict = ['have', 'short', 'need'].includes(row.verdict) ? row.verdict : 'need'
    rows[id] = {
      verdict,
      buy: verdict === 'have' ? 0 : Math.max(1, Math.ceil(num(row.buy) - 1e-6)),
      buyUnit: verdict === 'have' ? '' : text(row.buyUnit, 20),
      why: text(row.why, 240),
      cards: list(row.cardIds).map((c) => cardIds[Number(String(c).slice(1))]).filter(Boolean)
    }
  })
  return rows
}

/**
 * The judgement for one row, or null to fall back to the rules: no judgement,
 * one made from a different list or fridge, or a row it did not cover.
 */
export const judgementFor = (row, judgement, basis) => {
  if (!row || !judgement || !basis || judgement.basis !== basis) return null
  return (judgement.rows || {})[row.id] || null
}

/** "1 more can" / "2 bags": what a judged row shows on the right. */
export const buyText = (judged) => {
  if (!judged || judged.verdict === 'have' || !(judged.buy > 0)) return ''
  const unit = judged.buyUnit || 'package'
  const plural = judged.buy === 1 ? unit : (/(s|x|ch|sh)$/i.test(unit) ? `${unit}es` : /[^aeiou]y$/i.test(unit) ? `${unit.slice(0, -1)}ies` : unit === 'loaf' ? 'loaves' : `${unit}s`)
  return `${judged.buy}${judged.verdict === 'short' ? ' more' : ''} ${plural}`
}
