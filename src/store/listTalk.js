// Talking to Claude about the shopping list, and what the list learns from it.
//
// Matt, 2026-12-17: "I would like to be able to, on the shopping list page,
// tap a button and then chat with Claude about, or at least dictate something
// that we could send to Claude about what's on the list and why, so that I can
// modify the list in conversation, and then the app should be able to learn
// from the things I teach it. So as an example, the app added eggs to the
// list, but we get our eggs from a delivery service, so I don't need them to
// be on there ... it should be able to learn from that and keep that into its
// figuring going forward."
//
// The conversation is the `talk` pantry job (aws-lambda/pantry.js). Its answer
// is a reply, CHANGES to the list and LESSONS. This module turns the answer
// into database writes under the hat, all at once:
//
//   - remove: the row goes. A row the app put there (a meal's, a regular's,
//     the menu's) would come straight back on the next open, so its food is
//     also left off for a week (catalog `skippedUntil`).
//   - add / quantity: a row like the quick add's; a food the catalog doesn't
//     know joins it.
//   - a "never" lesson ("we get eggs delivered") sets `notShopped` on each
//     food it names and takes their open rows off. Every place that puts food
//     on the list asks `shopsFor` first: the regulars (shoppingPlan.js), the
//     menu's buy list (menu.js buyListWrites). Adding it by hand still
//     works; that's asking.
//   - every lesson is kept at <hat>/list-lessons/<id> and its text rides along
//     with every later list check and menu as standing rules.
//   - forgetting a lesson removes it, and lifts `notShopped` from foods no
//     other "never" lesson still covers.
//
// All pure.
import { toISODate, todayISO } from './schedule.js'
import { foodKey } from './fridge/foodName.js'

const list = (value) => Array.isArray(value)
  ? value.filter((entry) => entry != null)
  : (value && typeof value === 'object' ? Object.values(value) : [])
const clip = (value, max) => String(value ?? '').trim().slice(0, max)
const norm = (name) => String(name || '').trim().toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').replace(/(e?s)$/, '')

export const SKIP_DAYS = 7

/** Is this food one the list may put on by itself today? */
export function shopsFor (entry, now = new Date()) {
  if (!entry) return true
  if (entry.notShopped) return false
  const until = toISODate(entry.skippedUntil)
  return !(until && until >= todayISO(now))
}

const addDays = (iso, days) => {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

/**
 * The catalog food a name means, or null. The same name (case and a plural
 * aside) first; failing that, the one food whose name holds it as whole words
 * ("feta" -> "Crumbled feta"), and only when exactly one does. Never the other
 * way round: "oat milk" is not "Milk".
 */
export function foodNamed (catalog = {}, name) {
  const want = norm(name)
  if (!want) return null
  const foods = list(catalog).filter((f) => f?.id && f?.name)
  const same = foods.find((f) => norm(f.name) === want)
  if (same) return same
  const holding = foods.filter((f) => ` ${norm(f.name)} `.includes(` ${want} `))
  return holding.length === 1 ? holding[0] : null
}

/** Where a row came from, in the words the reader is given. */
const sourceOf = (row) => (row.source === 'meal' ? 'meal' : row.source === 'stock' || row.runningLow ? 'stock' : row.menuStamp ? 'menu' : 'manual')

// Where a hand-added row came from, as far as anything recorded it. Before
// 2026-12-21 nothing was kept, and "added by hand" was all the conversation
// could say (Matt: "I really doubt someone did").
const WHERE_ADDED = { wall: 'on the kitchen tablet', talk: 'in a conversation like this one', app: 'in the app' }
export function howAdded (row) {
  if (row.fromMenu) return clip(row.fromMenu, 140)
  if (row.menuStamp || row.source === 'meal' || row.source === 'stock') return ''
  const day = row.addedAt ? toISODate(new Date(row.addedAt)) : ''
  if (!day && !row.addedOn) return 'nothing recorded about who put it on or when'
  return ['put on', WHERE_ADDED[row.addedOn] || '', day ? `on ${day}` : ''].filter(Boolean).join(' ')
}

/**
 * What the house holds of a food, for the row's reason: every card whose name
 * shares the food's words ("Eggs" also shows "Egg Salad"; the conversation
 * can tell them apart, and seeing too much is the cheap mistake here).
 */
export function inTheHouse (name, timers = {}) {
  const words = foodKey(name).split(' ').filter(Boolean)
  if (!words.length) return ''
  const cards = list(timers).filter((card) => {
    if (!card?.title) return false
    const have = new Set(foodKey(card.title).split(' '))
    return words.every((word) => have.has(word))
  }).slice(0, 4)
  if (!cards.length) return 'no card for it in the house'
  return `the house has ${cards.map((card) => `${clip(card.title, 30)} x${Number(card.quantity) > 0 ? Number(card.quantity) : 1}`).join(', ')}`
}

/** The open rows, as the conversation sees them (short ids r0, r1...). */
export function talkRows (shoppingList = {}, catalog = {}, judgement = null) {
  return Object.entries(shoppingList || {})
    .map(([key, row]) => ({ ...row, key }))
    .filter((row) => row && !row.purchased && catalog[row.groceryId]?.name)
    .sort((a, b) => String(a.key).localeCompare(String(b.key)))
}

/**
 * The `talk` request: the list with why each row is there, the household's
 * food names, what it already knows, and the conversation. `rowKeys` maps the
 * short ids back to the stored rows.
 */
export function talkRequest ({ shoppingList = {}, catalog = {}, judgement = null, lessons = {}, history = [], message = '', timers = null, now = new Date() } = {}) {
  const rows = talkRows(shoppingList, catalog, judgement)
  const judged = judgement?.rows || {}
  return {
    rowKeys: rows.map((row) => row.key),
    lessonIds: list(lessons).map((l) => l.id),
    pantry: {
      kind: 'talk',
      today: todayISO(now),
      rows: rows.map((row, i) => {
        const entry = catalog[row.groceryId]
        const why = clip([judged[row.key]?.why, howAdded(row), timers ? inTheHouse(entry.name, timers) : ''].filter(Boolean).join('; '), 300)
        return {
          id: `r${i}`,
          name: clip(entry.name, 80),
          quantity: row.quantity ?? null,
          units: row.units || entry.defaultUnits || '',
          source: sourceOf(row),
          ...(why ? { why } : {})
        }
      }),
      foods: [...new Set(list(catalog).filter((f) => f?.name && !f.fridgeOnly).map((f) => clip(f.name, 80)))].slice(0, 600),
      lessons: list(lessons).filter((l) => l?.id && l?.text).slice(0, 60).map((l) => ({ id: clip(l.id, 40), text: clip(l.text, 300) })),
      history: list(history).slice(-12).map((t) => ({ role: t.role === 'claude' ? 'claude' : 'you', text: clip(t.text, 2000) })).filter((t) => t.text),
      message: clip(message, 2000)
    }
  }
}

/** The standing rules, as lines for the list check and the menu. */
export const lessonLines = (lessons = {}) => list(lessons).filter((l) => l?.text).map((l) => clip(l.text, 300)).slice(0, 60)

/**
 * Turns the reader's answer into writes under the hat, and a plain list of
 * what was done ("Took Eggs off", "Will remember: ..."). Nothing it names that
 * doesn't exist is written.
 */
export function applyTalk (result, request, { shoppingList = {}, catalog = {}, lessons = {}, newId, now = new Date() } = {}) {
  const writes = {}
  const done = []
  const today = todayISO(now)
  const foods = { ...catalog }
  const rowOf = (shortId) => {
    const i = Number(String(shortId || '').replace(/^r/, ''))
    const key = Number.isInteger(i) ? request.rowKeys[i] : undefined
    return key && shoppingList[key] ? { key, row: shoppingList[key] } : null
  }
  const nameOf = (row) => foods[row.groceryId]?.name || 'it'
  const openRowsOf = (groceryId) => Object.entries(shoppingList || {})
    .filter(([key, row]) => row && row.groceryId === groceryId && !row.purchased && writes[`shopping-list/${key}`] !== null)
  const ensureFood = (name) => {
    let entry = foodNamed(foods, name)
    if (!entry) {
      entry = { id: newId(), name: clip(name, 80).replace(/^./, (c) => c.toUpperCase()), defaultUnits: '', defaultAisle: 0 }
      writes[`grocery-catalog/${entry.id}`] = entry
      foods[entry.id] = entry
    }
    return entry
  }

  for (const change of list(result?.changes)) {
    if (change.op === 'remove') {
      const hit = rowOf(change.row)
      if (!hit) continue
      writes[`shopping-list/${hit.key}`] = null
      // The app put it there and would put it back on the next open.
      if (sourceOf(hit.row) !== 'manual') writes[`grocery-catalog/${hit.row.groceryId}/skippedUntil`] = addDays(today, SKIP_DAYS)
      done.push(`Took ${nameOf(hit.row)} off`)
    } else if (change.op === 'quantity') {
      const hit = rowOf(change.row)
      const qty = Math.round(Number(change.quantity))
      if (!hit || !(qty > 0)) continue
      writes[`shopping-list/${hit.key}/quantity`] = qty
      done.push(`${nameOf(hit.row)}: ${qty}`)
    } else if (change.op === 'add') {
      const name = clip(change.food, 80)
      if (!name) continue
      const entry = ensureFood(name)
      const qty = Math.max(1, Math.round(Number(change.quantity)) || 1)
      const [open] = openRowsOf(entry.id)
      if (open) {
        writes[`shopping-list/${open[0]}/quantity`] = qty
      } else {
        const id = newId()
        writes[`shopping-list/${id}`] = { id, groceryId: entry.id, quantity: qty, units: entry.defaultUnits || '', aisle: entry.defaultAisle || 0, location: entry.defaultLocation || null, source: 'manual', purchased: false, addedAt: Date.now(), addedOn: 'talk' }
      }
      if (entry.skippedUntil || entry.notShopped) writes[`grocery-catalog/${entry.id}/skippedUntil`] = null
      done.push(`Added ${entry.name}`)
    }
  }

  // Lessons to forget first, so a corrected one can replace them.
  const forgotten = new Set(list(result?.forget).map((short) => {
    const i = request.lessonIds.indexOf(short)
    return i >= 0 ? request.lessonIds[i] : null
  }).filter(Boolean))
  const kept = list(lessons).filter((l) => l?.id && !forgotten.has(l.id))
  for (const id of forgotten) {
    writes[`list-lessons/${id}`] = null
    done.push(`Forgot: ${clip(list(lessons).find((l) => l.id === id)?.text, 120)}`)
  }

  const fresh = []
  for (const lesson of list(result?.lessons)) {
    const text = clip(lesson.text, 300)
    if (!text || kept.some((l) => norm(l.text) === norm(text))) continue
    const effect = lesson.effect === 'never' ? 'never' : 'note'
    const covered = effect === 'never' ? list(lesson.foods).map((name) => foodNamed(foods, name)).filter(Boolean) : []
    const id = newId()
    const record = { id, text, effect, at: now.toISOString(), foods: covered.map((f) => f.id) }
    writes[`list-lessons/${id}`] = record
    fresh.push(record)
    for (const food of covered) {
      writes[`grocery-catalog/${food.id}/notShopped`] = true
      for (const [key] of openRowsOf(food.id)) {
        if (writes[`shopping-list/${key}`] === null) continue
        writes[`shopping-list/${key}`] = null
        done.push(`Took ${food.name} off`)
      }
    }
    done.push(`Will remember: ${text}`)
  }

  // A food stays "never" while any kept or new lesson still says so.
  const stillNever = new Set([...kept, ...fresh].filter((l) => l.effect === 'never').flatMap((l) => list(l.foods)))
  for (const id of forgotten) {
    for (const foodId of list(list(lessons).find((l) => l.id === id)?.foods)) {
      if (!stillNever.has(foodId) && catalog[foodId]) writes[`grocery-catalog/${foodId}/notShopped`] = null
    }
  }

  // A request to change the app itself: not ours to apply. The store files it
  // where the bug button's reports go (talkAboutList).
  const forTheApp = clip(result?.forTheApp, 800)
  return { writes, done: [...new Set(done)], reply: clip(result?.reply, 1200), forTheApp }
}
