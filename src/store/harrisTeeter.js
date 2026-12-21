// The list knows the store (2026-12-17).
//
// Matt, after years at Giant: "Let's just jump in with both feet. Go for the
// whole hog." The house shops at Harris Teeter Constitution Square (NoMa).
// Every food in the catalog carries `ht`, the product it means there (from
// Kroger's official API, aws-lambda/kroger.js):
//
//   ht = { id, name, brand, size, aisle: { number, label, side, bay } | null,
//          price, promo, stock, categories, at, chosen? } | { missing, at }
//
// `chosen` means he picked it himself in the food's sheet; nothing replaces
// it. Produce, meat, the deli and the bakery are open sections with no aisle
// number, so the product's department names where to look.
//
// The store isn't asked on every render: the list asks once on open for any
// food on it with no product yet, and for fresh prices and stock on the rest
// when they're over STALE_MS old. All pure; the action is in store/index.js.

export const STORE_NAME = 'Harris Teeter'
export const STALE_MS = 6 * 60 * 60 * 1000

// The walk through the store: what to ask about, then fresh things, cold and frozen last so
// they ride in the cart for the shortest time. The numbered aisles 1 to 9
// sit between. Kroger numbers the store's dairy cases 60 to 63, its frozen
// cases 50 and 51, wine 120, health 200 and the checkout lanes 300.
const SECTIONS = [
  { key: 'produce', label: 'Produce', order: 0 },
  { key: 'bakery', label: 'Bakery', order: 1 },
  { key: 'deli', label: 'Deli', order: 2 },
  // aisles 1..9 sit at order 10 + number
  { key: 'meat', label: 'Meat & seafood', order: 30 },
  { key: 'dairy', label: 'Dairy', order: 31 },
  { key: 'frozen', label: 'Frozen', order: 32 },
  { key: 'drinks', label: 'Drinks', order: 33 },
  { key: 'wine', label: 'Wine & mixers', order: 34 },
  { key: 'health', label: 'Health & beauty', order: 35 },
  { key: 'checkout', label: 'By the checkout', order: 36 },
  // First, not last (Matt, in the store, 2026-12-20: "the things I need to ask
  // about should be at the top ... That way I know to keep an eye out for
  // them going through the whole store").
  { key: 'ask', label: 'Ask at the store', order: -2 },
  { key: 'none', label: 'Not at Harris Teeter', order: -1 }
]
const byKey = Object.fromEntries(SECTIONS.map((s) => [s.key, s]))

const DEPARTMENTS = [
  [/produce/i, 'produce'],
  [/bakery|bread/i, 'bakery'],
  [/deli/i, 'deli'],
  [/meat|seafood/i, 'meat'],
  [/dairy/i, 'dairy'],
  [/frozen/i, 'frozen'],
  [/beverage|drink/i, 'drinks'],
  [/wine|beer|spirit|adult/i, 'wine'],
  [/health|beauty|personal/i, 'health']
]

/** Where a food is in the walk: { key, label, order, number? }. */
export function sectionOf (ht) {
  if (!ht) return { ...byKey.ask, label: 'Anywhere in the store' }
  if (ht.missing) return byKey.none
  const number = Number(ht.aisle?.number) || 0
  if (number >= 1 && number < 50) return { key: `aisle-${number}`, label: `Aisle ${number}`, order: 10 + number, number }
  if (number >= 50 && number < 60) return { ...byKey.frozen, number }
  if (number >= 60 && number < 70) return { ...byKey.dairy, number }
  if (number >= 100 && number < 200) return { ...byKey.wine, number }
  if (number >= 200 && number < 300) return { ...byKey.health, number }
  if (number >= 300) return { ...byKey.checkout, number }
  for (const department of ht.categories || []) {
    for (const [pattern, key] of DEPARTMENTS) if (pattern.test(department)) return byKey[key]
  }
  return byKey.ask
}

const SIDES = { L: 'left', R: 'right' }
const OTHER_SIDE = { L: 'R', R: 'L' }

// The walk snakes (Matt, in the store, 2026-12-20: "you go like a snake draft
// ... we're gonna be coming in at the high end of aisle one to start, and then
// alternate after that. It also affects the left and right indication"). So
// aisle 1, 3, 5... are walked from the highest bay down to bay 1, and aisle
// 2, 4, 6... from bay 1 up. The store's own left and right are as seen walking
// up from bay 1 (an assumption, not yet checked on the shelf), so on an aisle
// walked the other way they swap.
const walkedDown = (ht) => {
  const section = sectionOf(ht)
  return section.key.startsWith('aisle-') && section.number % 2 === 1
}

/** Left or right as he meets it on the walk: 'L' | 'R' | ''. */
export function walkSide (ht) {
  const side = ht?.aisle?.side
  if (!SIDES[side]) return ''
  return walkedDown(ht) ? OTHER_SIDE[side] : side
}

/**
 * Where a food comes along its section, smallest first: by case number, then
 * along the bays in the direction that aisle is walked. Both sides of an aisle
 * are passed together, so the side doesn't order anything. A food with no
 * place goes last.
 */
export function walkOrder (ht) {
  const a = ht?.aisle
  if (!a) return 1e9
  const bay = Number(a.bay) || 0
  return (Number(a.number) || 0) * 10000 + (walkedDown(ht) ? 5000 - bay : bay)
}

// --- where he says things are (2026-12-20) -------------------------------------
//
// Matt: "I want to explain in my own words, a voice message, where it is. And
// then I want ... the app to interpret that and turn it into something that
// you can use in the future. And so like if I say it's in the case at the end
// of aisle 7, I want you to ... figure out where it is, and then also realize
// that it needs to come in at the appropriate spot relative to the other
// things that we're going to. And then slowly we'll build a map of ... the
// order of how do we approach all the stuff in the store little by little."
//
// What he says is read by Claude (aws-lambda/pantry.js readPlace) into a short
// name and the place it comes straight AFTER on the walk. That is kept:
//   <hat>/storePlaces/<placeKey> = { name, after, said, at }   for a case or a
//       department (every food there follows), or the older plain string
//       (a name only, no position);
//   grocery-catalog/<food>/where  = { name, after, said, at }   for one food
//       the store's data can't place.
// `after` is a place key ('aisle-7', 'produce', 'case-51') or 'START'.

/** His name for a place, whichever shape it was saved in. */
export function placeName (places, key) {
  const saved = places?.[key]
  return String((saved && typeof saved === 'object' ? saved.name : saved) || '').trim()
}

/** What he taught about a place or a food, when it says where it comes on the walk. */
const learned = (value) => (value && typeof value === 'object' && typeof value.after === 'string' && value.after ? value : null)

/** Where on the walk something that comes straight after `after` sits. */
export function orderAfter (after, places = {}, depth = 0) {
  if (!after || after === 'START') return -0.5
  const taught = depth < 6 ? learned(places?.[after]) : null
  if (taught) return orderAfter(taught.after, places, depth + 1) + 0.25
  if (after.startsWith('aisle-')) return 10 + (Number(after.slice(6)) || 0) + 0.5
  if (after.startsWith('case-')) return sectionOf({ aisle: { number: Number(after.slice(5)) || 0 } }).order + 0.5
  return (byKey[after]?.order ?? byKey.checkout.order) + 0.5
}

/**
 * The group a food is listed under, and where that group comes on the walk:
 * { key, label, order }. What he has taught wins: a food he described, then
 * a place he described; otherwise the store's own section.
 */
export function groupOf (food, places = {}) {
  const own = learned(food?.where)
  if (own) return { key: `said:${own.after}:${String(own.name).toLowerCase()}`, label: own.name || 'Where you said', order: orderAfter(own.after, places) }
  const key = placeKey(food?.ht)
  const taught = key ? learned(places?.[key]) : null
  if (taught) return { key, label: taught.name || placeStoreName(key), order: orderAfter(taught.after, places) }
  return sectionOf(food?.ht)
}

/**
 * The walk as it stands, for the reader and for showing him: every place in
 * order, each { key, label, yours? }. Built from the store's sections, the
 * numbered cases the household's foods are in, and what he has taught.
 */
export function walkPlaces (catalog = {}, places = {}) {
  const seen = new Map()
  const add = (key, label, order, yours = '') => { if (!seen.has(key)) seen.set(key, { key, label, order, ...(yours ? { yours } : {}) }) }
  let aisles = 9
  for (const food of Object.values(catalog || {})) {
    const key = placeKey(food?.ht)
    if (!key) continue
    if (key.startsWith('aisle-')) { aisles = Math.max(aisles, Number(key.slice(6)) || 0); continue }
    const taught = learned(places?.[key])
    const order = taught ? orderAfter(taught.after, places) : sectionOf(food.ht).order + (key.startsWith('case-') ? (Number(key.slice(5)) % 10) / 100 : 0)
    add(key, key.startsWith('case-') ? `${sectionOf(food.ht).label}, ${placeStoreName(key)}` : placeStoreName(key), order, placeName(places, key))
  }
  for (const section of SECTIONS) if (!['ask', 'none'].includes(section.key)) add(section.key, section.label, section.order, placeName(places, section.key))
  for (let n = 1; n <= aisles; n += 1) add(`aisle-${n}`, `Aisle ${n}`, 10 + n)
  return [...seen.values()].sort((a, b) => a.order - b.order)
}

/**
 * The place a product is in, as one key: 'aisle-3', 'case-51', or a
 * department ('produce'). Null when the store can't say.
 */
export function placeKey (ht) {
  if (!ht || ht.missing) return null
  const section = sectionOf(ht)
  if (section.key.startsWith('aisle-')) return section.key
  const number = Number(ht.aisle?.number) || 0
  if (number >= 50) return `case-${number}`
  return section.key === 'ask' || section.key === 'none' ? null : section.key
}

/** What the store calls a place that isn't a numbered aisle: "Case 51", "Produce". */
export function placeStoreName (key) {
  if (!key || key.startsWith('aisle-')) return ''
  if (key.startsWith('case-')) return `Case ${key.slice(5)}`
  return byKey[key]?.label || ''
}

/**
 * "Left side, bay 12" / "Case 63, bay 1": the finer place, after the section.
 *
 * `places` are his own names for the store's places (<hat>/storePlaces; Matt,
 * 2026-12-20: "you gave me locations for some items, but then I didn't know
 * what that location meant, because like I don't know what case number 51
 * is"). A case he has named reads "Freezer doors on the back wall, bay 9"
 * instead of "Case 51, bay 9"; a department he has named gets its name too.
 */
export function spotOf (ht, places = {}, { underItsName = false } = {}) {
  const a = ht?.aisle
  const key = placeKey(ht)
  const named = key && !key.startsWith('aisle-') ? placeName(places, key) : ''
  if (!a) return named
  const section = sectionOf(ht)
  const parts = []
  // Under a heading that already says his name for the place, only the rest.
  if (named) { if (!underItsName) parts.push(named) } else if (!section.key.startsWith('aisle-') && a.number) parts.push(`case ${a.number}`)
  const side = walkSide(ht)
  if (side) parts.push(`${SIDES[side]} side`)
  if (a.bay) parts.push(`bay ${a.bay}`)
  const text = parts.join(', ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

const money = (n) => `$${Number(n).toFixed(2)}`

/** The price this trip, per package: the sale price when there is one. */
export const unitPrice = (ht) => (ht && !ht.missing ? (ht.promo || ht.price || 0) : 0)

/** "$2.19", or { sale } "$2.00" with "was $2.19". */
export function priceOf (ht) {
  if (!ht || ht.missing || !ht.price) return null
  // Loose produce and meat are priced by the pound.
  const per = /weight/i.test(ht.soldBy || '') ? '/lb' : ''
  return ht.promo
    ? { now: `${money(ht.promo)}${per}`, was: `${money(ht.price)}${per}`, sale: true }
    : { now: `${money(ht.price)}${per}`, was: '', sale: false }
}

/**
 * The store's own photo of the product, so an unfamiliar food can be spotted
 * on the shelf (Matt, 2026-12-18). Kroger serves every product's front photo
 * at a fixed address built from its id (checked: loads from any site); a
 * product without one 404s, and the sheet then hides the picture.
 * Sizes: thumbnail, small, medium, large, xlarge.
 */
export function photoOf (ht, size = 'large') {
  if (!ht || ht.missing || !/^\d{6,20}$/.test(String(ht.id || ''))) return null
  return `https://www.kroger.com/product/images/${size}/front/${ht.id}`
}

export const outOfStock = (ht) => Boolean(ht && /OUT_OF_STOCK|NOT_CARRIED/.test(ht.stock || ''))
export const runningLow = (ht) => Boolean(ht && ht.stock === 'LOW')

/** About what the trip costs, and how many rows it couldn't price. */
export function estimate (rows = [], catalog = {}) {
  let total = 0
  let unknown = 0
  for (const row of rows) {
    const each = unitPrice(catalog[row.groceryId]?.ht)
    if (!each) { unknown += 1; continue }
    const count = Math.max(1, Math.ceil(Number(row.quantity) || 1))
    total += each * count
  }
  return { total: Math.round(total * 100) / 100, unknown }
}

/**
 * What to ask the store about the rows on the list: foods with no product
 * yet (by name) and products not checked for STALE_MS. Null when nothing.
 */
export function storeRequest (rows = [], catalog = {}, now = Date.now()) {
  const match = []
  const fresh = []
  const matchIds = []
  for (const row of rows) {
    const food = catalog[row.groceryId]
    if (!food?.name) continue
    const ht = food.ht
    if (!ht) {
      if (!matchIds.includes(food.id)) { match.push(food.name); matchIds.push(food.id) }
    } else if (!ht.missing && ht.id && !(now - (Number(ht.at) || 0) < STALE_MS)) {
      if (!fresh.includes(ht.id)) fresh.push(ht.id)
    }
  }
  if (!match.length && !fresh.length) return null
  return { match: match.slice(0, 25), matchIds: matchIds.slice(0, 25), fresh: fresh.slice(0, 150) }
}

const keep = (p) => ({
  id: String(p.id),
  name: String(p.name || '').slice(0, 120),
  brand: String(p.brand || '').slice(0, 60),
  size: String(p.size || '').slice(0, 40),
  aisle: p.aisle ? { number: Number(p.aisle.number) || 0, label: String(p.aisle.label || ''), side: String(p.aisle.side || ''), bay: Number(p.aisle.bay) || 0 } : null,
  price: Number(p.price) || 0,
  promo: Number(p.promo) || 0,
  stock: String(p.stock || ''),
  soldBy: String(p.soldBy || ''),
  categories: Array.isArray(p.categories) ? p.categories.slice(0, 4).map(String) : []
})

/** The product he picked in the food's sheet: kept for good. */
export const chosenProduct = (product, now = Date.now()) => ({ ...keep(product), at: now, chosen: true })

/**
 * The store's answer as catalog writes (paths under grocery-catalog/).
 * A fresh price never replaces a product he chose with a different one; it
 * only updates what the product costs and where it is today.
 */
export function storeWrites (result, request, catalog = {}, now = Date.now()) {
  const writes = {}
  request?.match?.forEach((name, i) => {
    const id = request.matchIds[i]
    const found = result?.matched?.[name]
    if (!id || !catalog[id] || catalog[id].ht || !found) return
    writes[`${id}/ht`] = found.best ? { ...keep(found.best), at: now } : { missing: true, at: now }
  })
  const fresh = result?.fresh || {}
  for (const food of Object.values(catalog)) {
    const ht = food?.ht
    if (!ht?.id || ht.missing || !request?.fresh?.includes(ht.id)) continue
    const p = fresh[ht.id]
    // Not returned: the store no longer stocks it. Say so at the next look.
    if (!p) { writes[`${food.id}/ht/stock`] = 'NOT_CARRIED'; writes[`${food.id}/ht/at`] = now; continue }
    const k = keep(p)
    writes[`${food.id}/ht/price`] = k.price
    writes[`${food.id}/ht/promo`] = k.promo
    writes[`${food.id}/ht/stock`] = k.stock
    writes[`${food.id}/ht/aisle`] = k.aisle
    writes[`${food.id}/ht/at`] = now
  }
  return writes
}
