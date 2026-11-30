import { describe, it, expect } from 'vitest'
import { judgedRows, judgementBasis, judgementRequest, readJudgement, judgementFor, buyText } from '@/store/listJudgement'
import { partitionStaples } from '@/store/staples'

const now = new Date('2026-11-30T18:00:00.000Z')
const inDays = (n) => new Date(now.getTime() + n * 86400000).toISOString()
const catalog = {
  beans: { id: 'beans', name: 'Refried Beans', defaultUnits: 'can', packageSize: 1 },
  mozz: { id: 'mozz', name: 'Mozzarella', defaultUnits: 'cups', packageSize: 4 },
  chips: { id: 'chips', name: 'Tortilla Chips', defaultUnits: 'bag' },
  coke: { id: 'coke', name: 'Diet coke', defaultUnits: 'case', staple: true }
}
const rows = {
  'meal-beans': { id: 'meal-beans', groceryId: 'beans', quantity: 1, units: 'can', source: 'meal' },
  'meal-mozz': { id: 'meal-mozz', groceryId: 'mozz', quantity: 3, units: 'cups', source: 'meal', purchased: false },
  hand1: { id: 'hand1', groceryId: 'chips', quantity: 1, source: 'manual' },
  'stock-coke': { id: 'stock-coke', groceryId: 'coke', quantity: 1, source: 'stock', runningLow: { days: 3 } },
  ghost: { id: 'ghost', groceryId: 'nope', quantity: 1, source: 'manual' }
}
const timers = {
  t1: { title: 'Refried Beans', quantity: 0.5, expiryDate: inDays(3) },
  t2: { title: 'Mozzarella', quantity: 1, expiryDate: inDays(-2), seenAt: inDays(-1) },
  t3: { title: 'Orzo', quantity: 2, expiryDate: inDays(500), shelfStable: true }
}
const drawnMeals = [
  { assignedDate: '2026-12-02', mealId: 'tacos' },
  { assignedDate: '2026-11-20', mealId: 'old' },
  { assignedDate: '2026-12-03', name: 'Pizza night', manual: true }
]
const getMeal = (id) => ({ tacos: { name: 'Tacos', ingredients: [{ groceryItemId: 'beans', quantity: 1 }, { groceryItemId: 'nope', quantity: 2 }] } }[id] || null)

describe('what the reader is asked', () => {
  it('every row with a catalog food, but not the plan\'s own running-low calls', () => {
    expect(judgedRows(rows, catalog).map((row) => row.id)).toEqual(['hand1', 'meal-beans', 'meal-mozz'])
  })

  it('rows, upcoming meals and fridge cards under short ids, with the way back', () => {
    const request = judgementRequest({ rows, catalog, drawnMeals, getMeal, timers, now })
    expect(request.rowIds).toEqual(['hand1', 'meal-beans', 'meal-mozz'])
    expect(request.cardIds).toEqual(['t1', 't2', 't3'])
    expect(request.pantry.rows[1]).toEqual({ id: 'r1', name: 'Refried Beans', quantity: 1, units: 'can', packageSize: 1, source: 'meal' })
    expect(request.pantry.rows[0]).toMatchObject({ id: 'r0', name: 'Tortilla Chips', source: 'manual' })
    expect(request.pantry.meals).toEqual([
      { date: '2026-12-02', name: 'Tacos', ingredients: [{ name: 'Refried Beans', quantity: 1, units: 'can' }] },
      { date: '2026-12-03', name: 'Pizza night', ingredients: [] }
    ])
    expect(request.pantry.inventory).toEqual([
      { id: 'c0', title: 'Refried Beans', quantity: 0.5, daysLeft: 3 },
      { id: 'c1', title: 'Mozzarella', quantity: 1, seen: '2026-11-29' },
      { id: 'c2', title: 'Orzo', quantity: 2, pantry: true }
    ])
  })
})

describe('when a judgement still holds', () => {
  const basis = judgementBasis(rows, catalog, timers, now)

  it('ticking a row off changes nothing', () => {
    const ticked = { ...rows, 'meal-beans': { ...rows['meal-beans'], purchased: true, purchasedOn: '2026-11-30' } }
    expect(judgementBasis(ticked, catalog, timers, now)).toBe(basis)
  })

  it('a new amount, a changed fridge or a new day does', () => {
    expect(judgementBasis({ ...rows, 'meal-mozz': { ...rows['meal-mozz'], quantity: 5 } }, catalog, timers, now)).not.toBe(basis)
    expect(judgementBasis(rows, catalog, { ...timers, t1: { ...timers.t1, quantity: 1 } }, now)).not.toBe(basis)
    expect(judgementBasis(rows, catalog, timers, new Date('2026-12-01T18:00:00.000Z'))).not.toBe(basis)
  })

  it('a judgement from another basis, or with no row for this one, falls back to the rules', () => {
    const judgement = { basis, rows: { 'meal-beans': { verdict: 'short', buy: 1 } } }
    expect(judgementFor(rows['meal-beans'], judgement, basis)).toEqual({ verdict: 'short', buy: 1 })
    expect(judgementFor(rows['meal-mozz'], judgement, basis)).toBeNull()
    expect(judgementFor(rows['meal-beans'], judgement, 'other')).toBeNull()
    expect(judgementFor(rows['meal-beans'], null, basis)).toBeNull()
  })
})

describe('the answer', () => {
  const request = judgementRequest({ rows, catalog, drawnMeals, getMeal, timers, now })
  const judged = readJudgement({
    rows: [
      { id: 'r1', verdict: 'short', buy: 0.5, buyUnit: 'can', cardIds: ['c0'], why: 'Tacos need one can of refried beans; you have half a can.' },
      { id: 'r2', verdict: 'have', buy: 3, buyUnit: 'bag', cardIds: ['c1', 'c9'], why: 'One 4-cup bag covers the 3 cups.' },
      { id: 'r0', verdict: 'maybe', buy: 0, buyUnit: '', cardIds: [], why: '' },
      { id: 'r7', verdict: 'have', buy: 0, buyUnit: '', cardIds: [], why: '' },
      { id: 'r1', verdict: 'have', buy: 0, buyUnit: '', cardIds: [], why: 'a second answer for the same row' }
    ]
  }, request)

  it('comes back under the real ids; made-up rows and cards are dropped, the first answer wins', () => {
    expect(Object.keys(judged).sort()).toEqual(['hand1', 'meal-beans', 'meal-mozz'])
    expect(judged['meal-beans']).toEqual({ verdict: 'short', buy: 1, buyUnit: 'can', why: 'Tacos need one can of refried beans; you have half a can.', cards: ['t1'] })
    expect(judged['meal-mozz']).toMatchObject({ verdict: 'have', buy: 0, buyUnit: '', cards: ['t2'] })
  })

  it('an answer it cannot read keeps the row on the list', () => {
    expect(judged.hand1).toMatchObject({ verdict: 'need', buy: 1 })
  })

  it('says what to buy', () => {
    expect(buyText(judged['meal-beans'])).toBe('1 more can')
    expect(buyText({ verdict: 'need', buy: 2, buyUnit: 'bag' })).toBe('2 bags')
    expect(buyText({ verdict: 'need', buy: 2, buyUnit: 'loaf' })).toBe('2 loaves')
    expect(buyText({ verdict: 'need', buy: 3, buyUnit: 'box' })).toBe('3 boxes')
    expect(buyText({ verdict: 'need', buy: 1, buyUnit: '' })).toBe('1 package')
    expect(buyText(judged['meal-mozz'])).toBe('')
  })

  it('decides the section in place of the rules, and only where it speaks', () => {
    const basis = judgementBasis(rows, catalog, timers, now)
    const judgement = { basis, rows: judged }
    const all = Object.values(rows).filter((row) => row.id !== 'ghost')
    const { list, cupboard } = partitionStaples(all, catalog, now, {}, timers, (row) => judgementFor(row, judgement, basis))
    // By rule, half a can would not cover one can either - but mozzarella past
    // its date and seen since is the reader's call here.
    expect(cupboard.map((row) => row.id)).toEqual(['meal-mozz'])
    expect(cupboard[0].judged.why).toBe('One 4-cup bag covers the 3 cups.')
    expect(list.map((row) => row.id).sort()).toEqual(['hand1', 'meal-beans', 'stock-coke'])
    expect(list.find((row) => row.id === 'meal-beans').judged.verdict).toBe('short')
    // Every row comes out somewhere.
    expect(list.length + cupboard.length).toBe(all.length)
  })
})
