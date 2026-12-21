// A map of the store (2026-12-20).
//
// Matt, in the store: "a really helpful thing would be a map, cause ... it says
// it's in a specific bay or in a specific cooler, but I don't know what that
// means. Like, I don't know where cooler 51 is ... and then even better ... if I
// find things that you weren't sure where they were, I can touch on the map
// where they are, and then you'll know how to map our trajectory through the
// store."
//
// The store's own data (Kroger's API) says WHICH aisle or case a product is in,
// which side, and which bay along it. It has no floor plan: nothing says where
// aisle 9 is in the building, or which wall the dairy cases are on (asked: no
// map, layout or aisles route exists). So the plan here is a drawing made of
// blocks: the numbered aisles as one group of lanes, and one block for each
// department and each numbered case. It starts as a guess, and he moves the
// blocks by hand if he likes.
//
// Mostly, though, the map is built from what he SAYS (2026-12-20: "could we
// use these voice instructions in order to build the map piece by piece
// instead of me having to rearrange things? ... These two things should play
// nicely"). "Tell me where it is" (harrisTeeter.js, pantry.js readPlace) gives
// each described place a `spot`: at an end of an aisle, along a wall, beside
// another place, by the door. `withDefaults` draws that place there. So one
// teaching does both jobs: the list's ORDER comes from what he said (`after`),
// and the PICTURE from the same sentence (`spot`). The map never orders the
// list; its dots are numbered in the list's order. A block moved by hand
// stays where he put it until he describes that place again (the newer of
// the two wins, by time).
//
// Everything is on a 100 x 150 grid (a phone held upright; the entrance at the
// bottom by default). Pure: no Vue, no Firebase.
//
//   map = { v, arranged, at, entrance: { x, y },
//           aisles: { x, y, w, h, turned, reversed, bayOneNear },
//           blocks: { <id>: { x, y, w, h } } }
//
// `turned`: the lanes run across instead of up and down. `reversed`: aisle 1 is
// at the far side of the group. `bayOneNear`: bay 1 is at the end nearer the
// entrance side of the grid (bottom, or left when turned); otherwise the far end.

import { sectionOf, placeName } from './harrisTeeter.js'

export const GRID = { w: 100, h: 150 }

// Where a block goes until he says otherwise. A guess at an ordinary
// supermarket: fresh food round the walls, the numbered aisles in the middle.
const DEPARTMENT_DEFAULTS = {
  produce: { x: 2, y: 96, w: 16, h: 40 },
  bakery: { x: 2, y: 64, w: 16, h: 28 },
  deli: { x: 2, y: 30, w: 16, h: 30 },
  meat: { x: 2, y: 4, w: 52, h: 12 },
  dairy: { x: 58, y: 4, w: 40, h: 12 },
  frozen: { x: 84, y: 24, w: 14, h: 60 },
  drinks: { x: 84, y: 88, w: 14, h: 22 },
  wine: { x: 84, y: 112, w: 14, h: 20 },
  health: { x: 60, y: 134, w: 22, h: 10 },
  checkout: { x: 26, y: 134, w: 30, h: 10 }
}

export const DEFAULT_MAP = Object.freeze({
  v: 1,
  arranged: false,
  entrance: { x: 10, y: 146 },
  aisles: { x: 24, y: 24, w: 54, h: 100, turned: false, reversed: false, bayOneNear: false },
  blocks: {}
})

const LABELS = { produce: 'Produce', bakery: 'Bakery', deli: 'Deli', meat: 'Meat & seafood', dairy: 'Dairy', frozen: 'Frozen', drinks: 'Drinks', wine: 'Wine & mixers', health: 'Health & beauty', checkout: 'Checkout' }
const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

/** The block a product lives in: 'aisle-3', 'case-51', a department key, or null when the store can't say. */
export function blockOf (ht) {
  if (!ht || ht.missing) return null
  const section = sectionOf(ht)
  if (section.key.startsWith('aisle-')) return section.key
  const number = num(ht.aisle?.number)
  if (number >= 50) return `case-${number}`
  return DEPARTMENT_DEFAULTS[section.key] ? section.key : null
}

/** A numbered case's department, for its label and where it starts. */
const caseDepartment = (number) => sectionOf({ aisle: { number } }).key

/** What a block is called on the map and in the list. */
export function blockLabel (id) {
  if (id.startsWith('aisle-')) return `Aisle ${id.slice(6)}`
  if (id.startsWith('case-')) { const n = num(id.slice(5)); return `${LABELS[caseDepartment(n)] || 'Case'} ${n}` }
  return LABELS[id] || id
}

/**
 * What the store's data says about its own shape, from every product the
 * household has matched: how many numbered aisles there are, how many bays
 * each aisle and case has, and which numbered cases exist.
 *   → { aisles: [1, 2, ...], bays: { 'aisle-3': 17, 'case-51': 19 }, cases: [50, 51, 60, ...] }
 */
export function storeShape (catalog = {}) {
  const bays = {}
  let most = 9
  const cases = new Set()
  for (const food of Object.values(catalog || {})) {
    const ht = food?.ht
    const id = blockOf(ht)
    if (!id) continue
    const bay = num(ht.aisle?.bay)
    if (bay > (bays[id] || 0)) bays[id] = bay
    if (id.startsWith('aisle-')) most = Math.max(most, num(id.slice(6)))
    if (id.startsWith('case-')) cases.add(num(id.slice(5)))
  }
  return { aisles: Array.from({ length: most }, (_, i) => i + 1), bays, cases: [...cases].sort((a, b) => a - b) }
}

/**
 * Where a described place is drawn: a rectangle from its `spot`, given the
 * aisles and the blocks placed so far. Null when the spot says nothing usable.
 * `slot` spreads several places that share a wall or an aisle end.
 */
export function rectForSpot (spot, map, shape, blocks = {}, slot = 0) {
  if (!spot || !spot.kind) return null
  const doorLow = map.entrance.y >= GRID.h / 2 // the door at the bottom: the back wall is the top
  if (spot.kind === 'aisle-end') {
    const count = shape.aisles.length
    const n = clamp(num(spot.aisle, 1), 1, count)
    const lane = aisleRect(map, n, count)
    const size = { w: 9, h: 7 }
    if (lane.along === 'y') {
      const frontIsBottom = doorLow
      const atBottom = (spot.end === 'front') === frontIsBottom
      const x = clamp(lane.x + lane.w / 2 - size.w / 2, 0, GRID.w - size.w)
      // Below the lanes the aisle numbers are drawn; leave them room.
      return { x, y: clamp(atBottom ? lane.y + lane.h + 5 + slot * (size.h + 1) : lane.y - size.h - 1 - slot * (size.h + 1), 0, GRID.h - size.h), ...size }
    }
    const frontIsLeft = map.entrance.x < GRID.w / 2
    const atLeft = (spot.end === 'front') === frontIsLeft
    const y = clamp(lane.y + lane.h / 2 - size.h / 2, 0, GRID.h - size.h)
    return { x: clamp(atLeft ? lane.x - size.w - 1 - slot * (size.w + 1) : lane.x + lane.w + 1 + slot * (size.w + 1), 0, GRID.w - size.w), y, ...size }
  }
  if (spot.kind === 'wall') {
    const back = doorLow ? 'top' : 'bottom'
    const front = doorLow ? 'bottom' : 'top'
    const side = spot.wall === 'back' ? back : spot.wall === 'front' ? front : spot.wall
    if (side === 'top' || side === 'bottom') {
      const size = { w: 22, h: 8 }
      return { x: clamp(26 + slot * (size.w + 2), 0, GRID.w - size.w), y: side === 'top' ? 2 : GRID.h - size.h - 12, ...size }
    }
    const size = { w: 9, h: 24 }
    return { x: side === 'left' ? 2 : GRID.w - size.w - 2, y: clamp(26 + slot * (size.h + 2), 0, GRID.h - size.h), ...size }
  }
  if (spot.kind === 'door') {
    const size = { w: 16, h: 8 }
    return { x: clamp(map.entrance.x + 8 + slot * (size.w + 1), 0, GRID.w - size.w), y: clamp(map.entrance.y - size.h - 4, 0, GRID.h - size.h), ...size }
  }
  if (spot.kind === 'beside') {
    const key = String(spot.beside || '')
    const b = key.startsWith('aisle-') ? aisleRect(map, clamp(num(key.slice(6), 1), 1, shape.aisles.length), shape.aisles.length) : blocks[key]
    if (!b || b.hidden) return null
    const size = { w: 12, h: 8 }
    // Next to it, on the side with more room.
    const right = b.x + b.w + 1 + size.w <= GRID.w
    return { x: clamp(right ? b.x + b.w + 1 : b.x - size.w - 1, 0, GRID.w - size.w), y: clamp(b.y + slot * (size.h + 1), 0, GRID.h - size.h), ...size }
  }
  return null
}

const spotGroup = (spot) => (spot.kind === 'aisle-end' ? `a${spot.aisle}${spot.end}` : spot.kind === 'wall' ? `w${spot.wall}` : spot.kind === 'beside' ? `b${spot.beside}` : spot.kind)

/**
 * The saved map over the defaults, with a block for every case the store has,
 * and every place he has described drawn where he said (`places` is
 * <hat>/storePlaces). A described place wins over a block's saved position
 * unless he moved that block by hand since.
 */
export function withDefaults (saved, shape = storeShape(), places = {}) {
  const map = {
    v: 1,
    arranged: Boolean(saved?.arranged),
    entrance: { x: num(saved?.entrance?.x, DEFAULT_MAP.entrance.x), y: num(saved?.entrance?.y, DEFAULT_MAP.entrance.y) },
    aisles: { ...DEFAULT_MAP.aisles, ...(saved?.aisles || {}) },
    blocks: {}
  }
  for (const [id, rect] of Object.entries(DEPARTMENT_DEFAULTS)) map.blocks[id] = { ...rect, ...(saved?.blocks?.[id] || {}) }
  // A numbered case starts as a slice of its department's block, in number order.
  const byDepartment = {}
  for (const n of shape.cases) (byDepartment[caseDepartment(n)] ||= []).push(n)
  for (const [department, numbers] of Object.entries(byDepartment)) {
    const home = DEPARTMENT_DEFAULTS[department] || DEPARTMENT_DEFAULTS.checkout
    const along = home.w >= home.h
    numbers.forEach((n, i) => {
      const id = `case-${n}`
      const part = along
        ? { x: home.x + (home.w / numbers.length) * i, y: home.y, w: home.w / numbers.length - 1, h: home.h }
        : { x: home.x, y: home.y + (home.h / numbers.length) * i, w: home.w, h: home.h / numbers.length - 1 }
      map.blocks[id] = { ...part, ...(saved?.blocks?.[id] || {}) }
    })
    // The department's own block is only drawn when no numbered case stands in for it.
    if (!saved?.blocks?.[department]) map.blocks[department].hidden = true
  }
  // What he has said: oldest first, so "beside the freezer case" finds the
  // freezer case already in its place.
  const movedAt = num(saved?.at)
  const slots = {}
  const said = Object.entries(places || {})
    .filter(([id, place]) => place && typeof place === 'object' && place.spot && map.blocks[id])
    .sort((a, b) => num(a[1].at) - num(b[1].at))
  for (const [id, place] of said) {
    const byHand = saved?.blocks?.[id] && movedAt > num(place.at)
    if (!byHand) {
      const group = spotGroup(place.spot)
      const rect = rectForSpot(place.spot, map, shape, map.blocks, slots[group] || 0)
      if (rect) { map.blocks[id] = rect; slots[group] = (slots[group] || 0) + 1 }
    }
    if (!map.blocks[id].hidden) map.blocks[id].taught = true
  }
  for (const id of Object.keys(places || {})) if (map.blocks[id] && placeName(places, id) && !map.blocks[id].hidden) map.blocks[id].named = true
  // He placed these by hand.
  for (const id of Object.keys(saved?.blocks || {})) if (map.blocks[id] && saved.arranged) map.blocks[id].byHand = true
  return map
}

/** One lane of the aisle group: its rectangle, and which way its bays run. */
export function aisleRect (map, number, count) {
  const g = map.aisles
  const index = clamp((g.reversed ? count - number : number - 1), 0, count - 1)
  const lane = (g.turned ? g.h : g.w) / count
  const gap = lane * 0.18
  return g.turned
    ? { x: g.x, y: g.y + lane * index + gap / 2, w: g.w, h: lane - gap, along: 'x' }
    : { x: g.x + lane * index + gap / 2, y: g.y, w: lane - gap, h: g.h, along: 'y' }
}

/** Every block to draw: { id, label, x, y, w, h, kind: 'aisle' | 'block' }. */
export function drawnBlocks (map, shape) {
  const out = shape.aisles.map((n) => ({ id: `aisle-${n}`, label: String(n), kind: 'aisle', ...aisleRect(map, n, shape.aisles.length) }))
  for (const [id, rect] of Object.entries(map.blocks)) {
    if (rect.hidden) continue
    out.push({ id, label: blockLabel(id), kind: 'block', x: rect.x, y: rect.y, w: rect.w, h: rect.h, along: rect.w >= rect.h ? 'x' : 'y', known: Boolean(rect.taught || rect.byHand) })
  }
  return out
}

/**
 * Where bay 1 of a block is, as 0 (the top or left end) or 1 (the bottom or
 * right end), so a bay number becomes a distance along it. Aisles follow the
 * group's `bayOneNear`; a block's bays run left to right or top to bottom.
 */
const bayOneEnd = (map, block) => {
  if (block.kind !== 'aisle') return 0
  // "Near" is the bottom of an upright lane, the left of a turned one.
  if (map.aisles.turned) return map.aisles.bayOneNear ? 0 : 1
  return map.aisles.bayOneNear ? 1 : 0
}

/**
 * Where a food is on the map: { x, y, block } on the grid, or null when
 * nothing places it. A spot he tapped (`food.spot`) wins over the store's data.
 */
export function placeOf (food, map, shape, blocks = drawnBlocks(map, shape)) {
  if (food?.spot && Number.isFinite(Number(food.spot.x)) && Number.isFinite(Number(food.spot.y))) {
    const spot = { x: clamp(num(food.spot.x), 0, GRID.w), y: clamp(num(food.spot.y), 0, GRID.h) }
    return { ...spot, block: nearestBlock(spot, blocks)?.id || null, tapped: true }
  }
  // A food the store can't place, that he described: where he said, or failing
  // that beside the place it follows on the walk.
  const own = food?.where && typeof food.where === 'object' ? food.where : null
  if (own) {
    const byId = Object.fromEntries(blocks.map((b) => [b.id, b]))
    const rect = rectForSpot(own.spot, map, shape, byId) || (own.after && own.after !== 'START' ? byId[own.after] : null)
    if (rect) return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, block: own.after && byId[own.after] ? own.after : nearestBlock({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, blocks)?.id || null, said: true }
    if (own.after === 'START') return { x: clamp(map.entrance.x + 6, 0, GRID.w), y: clamp(map.entrance.y - 8, 0, GRID.h), block: null, said: true }
  }
  const id = blockOf(food?.ht)
  const block = id && blocks.find((b) => b.id === id)
  if (!block) return null
  const a = food.ht.aisle || {}
  const bays = Math.max(shape.bays[id] || 0, num(a.bay), 1)
  // Middle of the bay; a product with no bay sits in the middle of the block.
  const t = num(a.bay) ? (num(a.bay) - 0.5) / bays : 0.5
  const from = bayOneEnd(map, block)
  const along = from ? 1 - t : t
  // Across: the store's left and right are as seen walking up from bay 1.
  // Front and back are the two ends of the aisle.
  let across = 0.5
  if (block.kind === 'aisle') {
    const left = block.along === 'y' ? (from ? 0.2 : 0.8) : (from ? 0.8 : 0.2)
    if (a.side === 'L') across = left
    if (a.side === 'R') across = 1 - left
  }
  let pos = along
  if (a.side === 'F') pos = from ? 0.98 : 0.02
  if (a.side === 'B') pos = from ? 0.02 : 0.98
  return block.along === 'y'
    ? { x: block.x + block.w * across, y: block.y + block.h * pos, block: id }
    : { x: block.x + block.w * pos, y: block.y + block.h * across, block: id }
}

const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
export function nearestBlock (point, blocks) {
  let best = null
  for (const b of blocks) {
    const dx = Math.max(b.x - point.x, 0, point.x - (b.x + b.w))
    const dy = Math.max(b.y - point.y, 0, point.y - (b.y + b.h))
    const d = Math.hypot(dx, dy)
    if (!best || d < best.d) best = { id: b.id, d }
  }
  return best
}

/** Move a block (or the aisle group) so it stays on the grid. */
export function moved (rect, dx, dy) {
  return { ...rect, x: clamp(rect.x + dx, 0, GRID.w - rect.w), y: clamp(rect.y + dy, 0, GRID.h - rect.h) }
}

/** Turn a block a quarter: its width and height swap about its centre. */
export function turned (rect) {
  const c = centre(rect)
  return moved({ ...rect, w: rect.h, h: rect.w, x: c.x - rect.h / 2, y: c.y - rect.w / 2 }, 0, 0)
}

/** What is kept in the database: positions only, rounded. */
export function toSave (map) {
  const r = (n) => Math.round(num(n) * 10) / 10
  const rect = (b) => ({ x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) })
  return {
    v: 1,
    arranged: Boolean(map.arranged),
    entrance: { x: r(map.entrance.x), y: r(map.entrance.y) },
    aisles: { ...rect(map.aisles), turned: Boolean(map.aisles.turned), reversed: Boolean(map.aisles.reversed), bayOneNear: Boolean(map.aisles.bayOneNear) },
    blocks: Object.fromEntries(Object.entries(map.blocks).filter(([, b]) => !b.hidden).map(([id, b]) => [id, rect(b)]))
  }
}
