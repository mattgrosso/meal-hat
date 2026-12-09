// "Add by hand" on the fridge screen: a food typed in, never a duration picked.
//
// It was the last part of the fridge still built the Perishable way: titled
// "Add New Timer", it made you pick "5 days / 1 week / 10 days / 2 weeks" and
// always started a NEW card, so adding milk beside a milk card made two milk
// cards, the duplicate mess the read-through and the receipt were fixed to
// avoid. Now it works like them: the food and how many, a date guessed the
// same way the read-through guesses one, and the result goes through
// `addOrTopUpTimer`, so a food that already has a card is topped up.
//
// Matt, 2026-09-20: "Don't confirm with me how long something should be in the
// pantry or whatever the timers. Just make your best guess." So nothing here
// asks; the sheet SHOWS the guess and where it came from, and a wrong one is
// corrected on the card like any other.
//
// The guess teaches nothing. A hand add used to write its picked duration
// back into the food's learned shelf life as if typed on purpose; with no
// number typed there is nothing to learn, and folding a guess back into the
// belief that produced it is an echo, not evidence (shelfLife.js).

import { foodKey } from './foodName.js'
import { guessDays } from './shelfLife.js'
import { PANTRY_THRESHOLD_DAYS } from './perishable.js'

// Nothing anywhere knows this food: a week, what the old sheet started on.
// Errs short on purpose, like every date here.
export const UNKNOWN_FOOD_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

const asDays = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Names to suggest as he types: the cards in the house first (so a food
 * already here lands on its card), then the catalog. Case-insensitive
 * de-duplication by food, keeping the first spelling.
 */
export function handAddNames ({ timers = {}, catalog = {} } = {}) {
  const out = []
  const seen = new Set()
  const add = (name) => {
    const text = String(name || '').trim()
    const key = foodKey(text)
    if (!text || !key || seen.has(key)) return
    seen.add(key)
    out.push(text)
  }
  Object.values(timers || {}).forEach((timer) => add(timer?.title))
  Object.values(catalog || {}).forEach((entry) => add(entry?.name))
  return out
}

/**
 * What a hand add becomes.
 *
 * @returns null for an empty name, else
 *   { title, quantity, days, basis, shelfStable, expiryDate, existing }
 *   `basis`: 'yours' (the house's learned shelf life), 'catalog' (the food's
 *   shelf life on the grocery), or 'guess' (nothing knows it).
 *   `existing`: the card it will top up, if there is one.
 */
export function handAddPlan ({ title, count } = {}, { timers = {}, templates = {}, catalog = {} } = {}, now = new Date()) {
  const typed = String(title || '').trim()
  const key = foodKey(typed)
  if (!key) return null

  const card = Object.values(timers || {}).find((timer) => foodKey(timer?.title) === key)
  const entry = Object.values(catalog || {}).find((item) => foodKey(item?.name) === key)
  // Card spelling first, then the catalog's, then what he typed: one food,
  // one name, so the joins elsewhere keep working.
  const name = card?.title || entry?.name || typed

  const template = Object.values(templates || {}).find((t) => foodKey(t?.title) === key)
  const learned = guessDays({ template })
  const inCatalog = asDays(entry?.shelfLifeDays)
  let days, basis
  if (learned) {
    days = learned; basis = 'yours'
  } else if (inCatalog) {
    days = Math.round(inCatalog); basis = 'catalog'
  } else {
    days = UNKNOWN_FOOD_DAYS; basis = 'guess'
  }

  const quantity = asDays(count) ?? 1
  return {
    title: name,
    quantity,
    days,
    basis,
    // The wall's rule: a household template always means "goes off".
    shelfStable: !template && days > PANTRY_THRESHOLD_DAYS,
    expiryDate: new Date(now.getTime() + days * DAY_MS).toISOString(),
    existing: card ? { title: card.title, quantity: asDays(card.quantity) ?? 1 } : null
  }
}

/** The new card's fields, for addOrTopUpTimer. `quantity` left off at one. */
export function handAddTimer (plan) {
  if (!plan) return null
  return {
    title: plan.title,
    expiryDate: plan.expiryDate,
    ...(plan.quantity !== 1 ? { quantity: plan.quantity } : {}),
    ...(plan.shelfStable ? { shelfStable: true } : {})
  }
}
