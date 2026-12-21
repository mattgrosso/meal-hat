import { describe, it, expect } from 'vitest'
import { buildPlanReview, planInventory, planCatalog, skipsFromRuns, isPlan } from '@/store/fridge/talkPlan'
import { talkPayload } from '@/store/fridge/talkReview'
import { readerAnswer, storableReport } from '@/store/fridge/talkRuns'
import { normalizeFoodName } from '@/store/fridge/scanReview'

const now = new Date('2026-11-30T18:00:00.000Z')
const inDays = (n) => new Date(now.getTime() + n * 86400000).toISOString()
const timers = [
  { id: 'milk', title: 'Milk', expiryDate: inDays(5), createdAt: inDays(-3) },
  { id: 'beans', title: 'Refried Beans', expiryDate: inDays(3), quantity: 1 },
  { id: 'buns', title: 'Hamburger Buns', expiryDate: inDays(-2), quantity: 1 },
  { id: 'ziti', title: 'Ziti', expiryDate: inDays(600), shelfStable: true },
  { id: 'ziti2', title: 'Ziti or similar shape', expiryDate: inDays(600), shelfStable: true },
  { id: 'cereal', title: 'Bluey Cereal', expiryDate: inDays(300), shelfStable: true },
  { id: 'sushi', title: 'Sushi', expiryDate: inDays(-14) },
  { id: 'salt', title: 'Salt', expiryDate: inDays(700), shelfStable: true },
  { id: 'flour', title: 'Flour', expiryDate: inDays(300), shelfStable: true, quantity: 2 }
]
const card = (id, verdict, extra = {}) => ({ id, verdict, quantity: 0, sameAs: '', heard: '', why: '', ...extra })
const plan = (cards, added = [], extra = {}) => ({ kind: 'plan', understanding: 'You went through the fridge.', cards, added, unclear: [], ...extra })

describe('what the reader is shown', () => {
  it('every card, with its count, its age, whether it is pantry food and whether it is a regular', () => {
    const inventory = planInventory(timers, [{ name: 'flour', staple: true }, { name: 'Milk' }], now)
    expect(inventory).toHaveLength(9)
    expect(inventory[0]).toEqual({ id: 'milk', title: 'Milk', addedDaysAgo: 3 })
    expect(inventory.find((c) => c.id === 'buns').daysLeft).toBeUndefined()
    expect(inventory.find((c) => c.id === 'ziti')).toEqual({ id: 'ziti', title: 'Ziti', pantry: true })
    expect(inventory.find((c) => c.id === 'flour')).toEqual({ id: 'flour', title: 'Flour', quantity: 2, pantry: true, regular: true })
  })

  it('the catalog as names and pieces to a package', () => {
    expect(planCatalog([{ name: 'Hamburger Buns', packageSize: 8, staple: false }, { name: 'Orzo' }, { name: '' }]))
      .toEqual([{ name: 'Hamburger Buns', packageSize: 8 }, { name: 'Orzo' }])
  })

  it('the foods he skipped before and put back, newest run first, once each', () => {
    const runs = [
      { at: '2026-11-15', kept: { a: true }, report: { removed: [{ id: 'a', title: 'Flour' }, { id: 'b', title: 'Sushi' }] } },
      { at: '2026-11-30', kept: { c: true, d: true }, report: { removed: [{ id: 'c', title: 'Sugar' }, { id: 'd', title: 'flour' }] } }
    ]
    expect(skipsFromRuns(runs)).toEqual(['Sugar', 'flour'])
  })
})

describe('the plan, applied as the reader gave it', () => {
  const result = plan([
    card('milk', 'here', { quantity: 0.75, heard: 'quarter gallon ... half gallon', why: 'A quarter and a half make 0.75.' }),
    card('beans', 'here', { quantity: 0.5, heard: 'half a can of reef-fried beans' }),
    card('buns', 'here', { quantity: 0.88, heard: 'seven hamburger buns' }),
    card('ziti', 'untouched', { why: 'You have skipped it before.' }),
    card('ziti2', 'duplicate', { sameAs: 'ziti', why: 'The same pasta as Ziti.' }),
    card('cereal', 'untouched', { why: 'You did not look at the cereal.' }),
    card('sushi', 'gone', { why: 'Two weeks past its date.' }),
    card('salt', 'out', { heard: 'we definitely need to get salt' })
    // flour: no verdict at all
  ], [
    { heard: 'some pea shoots', name: 'Pea Shoots', quantity: 1, perishable: true, estimatedShelfLifeDays: 5, why: '' },
    { heard: 'half container of oatmeal', name: 'Oatmeal', quantity: 0.5, perishable: false, estimatedShelfLifeDays: 365, why: '' }
  ])
  const review = buildPlanReview(result, timers, [], now)

  it('recognises a plan', () => {
    expect(isPlan(result)).toBe(true)
    expect(isPlan({ items: [] })).toBe(false)
  })

  it('counts are the reader\'s, fractions and all', () => {
    const byId = Object.fromEntries(review.confirmed.map((row) => [row.id, row]))
    expect(byId.milk).toMatchObject({ had: 1, quantity: 0.75, why: 'A quarter and a half make 0.75.' })
    expect(byId.beans.quantity).toBe(0.5)
    expect(byId.buns).toMatchObject({ quantity: 0.88, pastDate: true })
  })

  it('only "gone" and "out" remove a card; a card with no verdict stays', () => {
    expect(review.notHeard.map((row) => [row.id, row.saidOutOf])).toEqual([['sushi', false], ['salt', true]])
    expect(review.untouched.map((row) => row.id)).toEqual(['ziti', 'cereal', 'flour'])
    expect(review.untouched.find((row) => row.id === 'flour').why).toMatch(/no answer/)
  })

  it('a duplicate folds into the card that stays', () => {
    expect(review.confirmed.find((row) => row.id === 'ziti2')).toMatchObject({ mergedAway: true, into: 'ziti' })
  })

  it('new foods become cards, with fractional counts', () => {
    expect(review.newItems.map((row) => [row.name, row.quantity, row.shelfStable])).toEqual([['Pea Shoots', 1, false], ['Oatmeal', 0.5, true]])
  })

  it('writes exactly that', () => {
    const payload = talkPayload(review, now)
    expect(payload.remove.sort()).toEqual(['salt', 'sushi', 'ziti2'])
    expect(payload.recount.map((row) => [row.id, row.quantity])).toEqual([['milk', 0.75], ['beans', 0.5], ['buns', 0.88]])
    expect(payload.seen.map((row) => row.id)).toEqual(['buns'])
    expect(payload.timers.map((t) => [t.title, t.quantity, t.shelfStable])).toEqual([['Pea Shoots', undefined, undefined], ['Oatmeal', 0.5, true]])
  })

  it('logs a count for what was said, zero for what went, nothing for what was left alone', () => {
    expect(review.counts).toMatchObject({ milk: 0.75, sushi: 0, salt: 0, [normalizeFoodName('Pea Shoots')]: 1 })
    expect(normalizeFoodName('Bluey Cereal') in review.counts).toBe(false)
    expect('flour' in review.counts).toBe(false)
  })

  it('is kept and read back whole', () => {
    expect(readerAnswer(result).cards).toHaveLength(8)
    const stored = storableReport({ understanding: review.understanding, added: review.newItems, confirmed: review.confirmed.filter((r) => !r.mergedAway), removed: review.notHeard, untouched: review.untouched, unclear: [], spoken: [] })
    expect(stored.understanding).toBe('You went through the fridge.')
    expect(stored.untouched.map((row) => row.id)).toEqual(['ziti', 'cereal', 'flour'])
    expect(stored.removed[0].why).toBe('Two weeks past its date.')
  })
})

describe('what it will not take on trust', () => {
  it('a duplicate of nothing, of itself, or of a card that is going stays put', () => {
    const review = buildPlanReview(plan([
      card('ziti', 'gone'),
      card('ziti2', 'duplicate', { sameAs: 'ziti' }),
      card('cereal', 'duplicate', { sameAs: 'nope' }),
      card('flour', 'duplicate', { sameAs: 'flour' })
    ]), timers, [], now)
    expect(review.confirmed.filter((row) => row.mergedAway)).toEqual([])
    expect(review.untouched.map((row) => row.id)).toEqual(expect.arrayContaining(['ziti2', 'cereal', 'flour']))
  })

  it('a "new" food that already has a card is a sighting of the card, not a second card', () => {
    const review = buildPlanReview(plan([card('milk', 'untouched')], [
      { heard: 'two gallons of milk', name: 'Milk', quantity: 2, perishable: true, estimatedShelfLifeDays: 7, why: '' }
    ]), timers, [], now)
    expect(review.newItems).toEqual([])
    expect(review.confirmed.find((row) => row.id === 'milk')).toMatchObject({ quantity: 2, heard: 'two gallons of milk' })
  })

  // 2026-12-20: he read out a full bag of shredded cheddar; the reader called
  // it new; the old word matching turned it into the "Sliced Cheddar" card
  // and it was never added. The menu then told him to buy cheddar.
  it('a new food keeps the name the reader gave it, however close an existing card or template sounds', () => {
    const house = [
      { id: 'sliced', title: 'Sliced Cheddar', expiryDate: '2026-12-30T00:00:00.000Z' },
      { id: 'mozz', title: 'Mozzarella', expiryDate: '2026-12-30T00:00:00.000Z' },
      { id: 'peppers', title: 'Peppers', expiryDate: '2026-12-30T00:00:00.000Z' }
    ]
    const templates = [{ title: 'Sliced Cheddar', defaultDays: 21 }, { title: 'Mozzarella', defaultDays: 21 }]
    const review = buildPlanReview({
      kind: 'plan',
      cards: [{ id: 'sliced', verdict: 'here', quantity: 0.1, why: '' }, { id: 'mozz', verdict: 'untouched', why: '' }, { id: 'peppers', verdict: 'gone', why: '' }],
      added: [
        { heard: '32 ounces of shredded cheddar cheese', name: 'Shredded cheddar', quantity: 1, perishable: true, estimatedShelfLifeDays: 21, why: '' },
        { heard: '32 ounces of shredded mozzarella', name: 'Shredded mozzarella', quantity: 1, perishable: true, estimatedShelfLifeDays: 21, why: '' },
        { heard: 'and pepper', name: 'Pepper', quantity: 1, perishable: false, estimatedShelfLifeDays: 730, why: '' }
      ]
    }, house, templates, now, { catalogNames: ['Shredded cheddar', 'Cheddar Cheese', 'Mozzarella'] })
    expect(review.newItems.map((row) => row.name)).toEqual(['Shredded cheddar', 'Shredded mozzarella', 'Pepper'])
    expect(review.confirmed.find((row) => row.id === 'sliced').quantity).toBe(0.1)
    expect(review.notHeard.map((row) => row.id)).toEqual(['peppers'])
  })

  it('ids the reader made up are ignored, and the first verdict for a card wins', () => {
    const review = buildPlanReview(plan([card('ghost', 'gone'), card('milk', 'here'), card('milk', 'gone')]), timers, [], now)
    expect(review.notHeard).toEqual([])
    expect(review.confirmed.map((row) => row.id)).toEqual(['milk'])
  })
})
