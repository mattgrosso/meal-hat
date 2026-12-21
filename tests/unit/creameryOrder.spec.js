import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { dueNotices, creameryReadDue } from '../../aws-lambda/push/plan.mjs'

const require = createRequire(import.meta.url)
const { parseOrders, parseCart, deliveryFor, closesOn, stepLink, changeOrder, readOrders } = require('../../aws-lambda/creameryOrder.js')
const { handleCreamery, badRecord, mayRead } = require('../../aws-lambda/creameryRoute.js')

// The store's Manage Orders page, cut down to the parts that are read, in its
// own markup (single-quoted attributes, the nesting it really has).
const LINK = (n) => `kNxkWrLyRAQDr4I740GU3~763jdiPO2~V5hGAgVEdX4_..${String(n).padStart(32, '0')}`
const cartRow = (id, name, qty) => `<div id='DODRow-1${id}' class='cart-item qv-button shop-item-cursor' data-qvid='${id}' data-qvgrab='pdp'> <div class='item-details'> <span class='item-name'><div>${name}</div></span> <span class='item-total'>$9.96</span> <div class='item-order '> <div class='btn-round item-order-remove qv-ignore ' onclick='orderManage("remove","${LINK(id)}","addons"); return false;'></div> <span class='item-order-quantity qv-ignore' data-item-quantity='${id}'>${qty}</span> </div> </div> </div>`
const listRow = (name, size, qty, price) => `<div class='account-item-multi-fields account-item-item-list' id='DashboardRow-1'> <div class='account-item-name'>${name} </div> <div class='account-item-vendor'>South Mountain Creamery</div> <div class='account-item-sub center'>${size}</div> <div class='account-item-qty center'> <span class='item-order-quantity qv-ignore' data-dod-qty='1'>${qty}</span> </div> <div class='account-item-sub right' data-dod-price='1'>${price}</div> </div>`
const delivery = (date, label, note, rows, total) => `<div class='account-item-container '> <div class='account-item-text'>${label}</div> <div class='account-item-days'><div>${note}</div></div> <div class='account-item-action'><div class='a underline ' data-init='${date}'>View More</div></div> </div> <div class='account-item-body hide-all' data-alternate='${date}'> ${rows.join('')} ${listRow('Bottle Deposits', '', 1, '$3.00')} <div>Order Total &nbsp; See Details $${total}</div> </div>`
const page = (cart) => `<html><div class='cart-selector ' data-cart-select='6107747'> <div class='x' data-cart-select='6107747'> <div data-cart-select='6107747'>Wed 12/30</div> </div> </div> <div class='cart-selector cart-selector-hover cart-header-option' data-cart-select='6059379'><div data-cart-select='6059379'>View 12/22</div></div>
<div class='cart-contents' data-cart-select='6107747'> ${cart.map(([id, name, qty]) => cartRow(id, name, qty)).join('')} </div>
<div class='cart-contents cart-contents-skipped' data-cart-select='6059379'> ${cartRow(6644, 'Butter - Unsalted', 2)} </div>
<div class='account-header-text'>Scheduled Deliveries</div>
${delivery('2026-12-22', 'Tuesday, December 22', "Arriving <span class='cart-timing-message'>tomorrow</span>", [listRow('Butter - Unsalted - 1 lbs - 4 sticks', '1 lb', 2, '$17.98')], '85.50')}
${delivery('2026-12-30', 'Wednesday, December 30', "<a href='/p/shop/addons' class='underline'>Add groceries</a> thru Saturday 12/26", cart.map(([, name, qty]) => listRow(name, '1 lb', qty, '$9.96')), '50.06')}
${delivery('2027-01-07', 'Thursday, January 7', "<a href='/p/shop/addons'>Add groceries</a> thru Monday 1/4", [listRow('Whole Homogenized - HG', '.5 gallon', 1, '$5.79')], '8.79')}
</html>`
const CART = [[6715, 'Beef - Hamburger Patties', 1], [6591, 'Whole Homogenized - HG', 1]]

describe('reading the creamery’s order page', () => {
  it('gives each delivery its day, cutoff, total and food (deposits are not food)', () => {
    const { deliveries } = parseOrders(page(CART))
    expect(deliveries.map((d) => [d.date, d.closes, d.open, d.total])).toEqual([
      ['2026-12-22', null, false, 85.5], ['2026-12-30', '2026-12-26', true, 50.06], ['2027-01-07', '2027-01-04', true, 8.79]
    ])
    expect(deliveries[0].items).toEqual([{ name: 'Butter - Unsalted - 1 lbs - 4 sticks', vendor: 'South Mountain Creamery', size: '1 lb', qty: 2, price: 17.98 }])
    expect(deliveries[1].items.map((i) => i.name)).toEqual(['Beef - Hamburger Patties', 'Whole Homogenized - HG'])
    expect(parseOrders('<html>Sign in</html>').deliveries).toEqual([])
  })

  it('reads a cutoff with no year against its delivery, across New Year', () => {
    expect(closesOn('Add groceries thru Saturday 12/26', '2026-12-30')).toBe('2026-12-26')
    expect(closesOn('Add groceries thru Wednesday 12/30', '2027-01-02')).toBe('2026-12-30')
    expect(closesOn('Arriving tomorrow', '2026-12-22')).toBe(null)
  })

  it('knows which delivery the store has up, and what is in it', () => {
    const cart = parseCart(page(CART))
    expect(cart).toEqual({ id: '6107747', label: 'Wed 12/30', items: [{ id: '6715', name: 'Beef - Hamburger Patties', qty: 1 }, { id: '6591', name: 'Whole Homogenized - HG', qty: 1 }] })
    expect(deliveryFor(cart.label, parseOrders(page(CART)).deliveries).date).toBe('2026-12-30')
  })

  it('finds an item’s add and remove links in its quick view', () => {
    const view = `<button onclick='orderManage("add","${LINK(1)}","addons"); return false;'>Add</button><div onclick='orderManage("remove","${LINK(2)}","addons")'></div>`
    expect(stepLink(view, 'add')).toBe(LINK(1))
    expect(stepLink(view, 'remove')).toBe(LINK(2))
    expect(stepLink('<p>Sold out</p>', 'add')).toBe(null)
  })
})

// A pretend store: signs in, serves the page, and keeps a cart.
function store ({ cart = CART.map((row) => [...row]), refuse = false, answer = null } = {}) {
  const calls = []
  const reply = (body, status = 200) => ({ status, headers: { get: () => null, getSetCookie: () => ['sid=abc; Path=/'] }, text: async () => body })
  const fetchImpl = async (url, options = {}) => {
    const path = url.replace('https://store.southmountaincreamery.com', '')
    calls.push(`${options.method || 'GET'} ${path.replace(/\/\d{10,}$/, '/T')}`)
    if (path === '/x/popup/login') return reply("<input type='hidden' name='LoginSecurity' value='sec' /><input type='hidden' name='SubmitToken' value='tok' />")
    if (path.startsWith('/l/Ajax/check-login/')) return reply(refuse ? 'That email and password do not match.' : 'PASSED')
    if (path === '/s/submit/login') return reply('')
    if (path === '/p/dashboard/manage-orders') return reply(page(cart))
    const view = path.match(/^\/p\/Ajax\/quickview\/pdp\/(\d+)\//)
    if (view) {
      const has = cart.find((row) => String(row[0]) === view[1])
      return reply(`<button onclick='orderManage("add","${LINK(view[1])}","addons")'>Add</button>${has ? `<div onclick='orderManage("remove","${LINK(view[1])}","addons")'></div>` : ''}`)
    }
    const step = path.match(/^\/p\/Ajax\/order-manage\/(add|remove)\/[^/]+\.\.0*(\d+)\/-\/false\//)
    if (step) {
      if (answer) return reply(answer)
      let row = cart.find((r) => String(r[0]) === step[2])
      if (!row) { row = [Number(step[2]), `Item ${step[2]}`, 0]; cart.push(row) }
      row[2] += step[1] === 'add' ? 1 : -1
      const qty = row[2]
      if (qty <= 0) cart.splice(cart.indexOf(row), 1)
      return reply(`${step[2]}|||${qty}|||6107747|||1|||$1.00`)
    }
    return reply('', 404)
  }
  return { fetchImpl, calls, cart }
}
const CREDS = { email: 'household@example.com', password: 'not-a-real-one' }

describe('changing the creamery’s order', () => {
  it('adds each item a unit at a time, takes out only what is there, and reads the page again', async () => {
    const s = store()
    const out = await changeOrder({ ...CREDS, date: '2026-12-30', add: [{ id: 6643, qty: 2 }], remove: [{ id: 6715, qty: 3 }, { id: 9999, qty: 1 }], fetchImpl: s.fetchImpl, pause: 0 })
    expect(out.results).toEqual([
      { id: '6715', mode: 'remove', asked: 3, done: 1, qty: 0 },
      { id: '9999', mode: 'remove', asked: 1, done: 0, qty: 0, why: 'it isn’t in the order' },
      { id: '6643', mode: 'add', asked: 2, done: 2, qty: 2 }
    ])
    expect(out.deliveries[1].items.map((i) => `${i.qty} ${i.name}`)).toEqual(['1 Whole Homogenized - HG', '2 Item 6643'])
    // One sign-in (three calls), the page, two calls a unit, the page again. Never the password in an address.
    expect(s.calls.filter((c) => c.includes('order-manage/')).length).toBe(3)
    expect(s.calls.filter((c) => c.endsWith('/p/dashboard/manage-orders')).length).toBe(2)
    expect(s.calls.join(' ')).not.toContain('not-a-real-one')
  })

  it('says why when the creamery refuses, and stops that item', async () => {
    const s = store({ answer: 'ERROR-PAST-CUTOFF|||x' })
    const out = await changeOrder({ ...CREDS, email: 'b@example.com', date: '2026-12-30', add: [{ id: 6643, qty: 2 }], fetchImpl: s.fetchImpl, pause: 0 })
    expect(out.results[0]).toMatchObject({ done: 0, why: 'the order has closed' })
    expect(s.calls.filter((c) => c.includes('order-manage/')).length).toBe(1)
  })

  it('touches nothing for a delivery that is closed, missing, or not the one the store has up', async () => {
    const s = store()
    await expect(changeOrder({ ...CREDS, email: 'c@example.com', date: '2026-12-22', add: [{ id: 1234 }], fetchImpl: s.fetchImpl, pause: 0 })).rejects.toThrow('closed')
    await expect(changeOrder({ ...CREDS, email: 'c@example.com', date: '2027-01-07', add: [{ id: 1234 }], fetchImpl: s.fetchImpl, pause: 0 })).rejects.toThrow('Nothing was changed')
    await expect(changeOrder({ ...CREDS, email: 'c@example.com', date: '2026-12-30', add: [{ id: 1234, qty: 6 }, { id: 1235, qty: 2 }], fetchImpl: s.fetchImpl, pause: 0 })).rejects.toThrow('too many')
    expect(s.calls.some((c) => c.includes('order-manage/'))).toBe(false)
  })

  it('reports a refused sign-in in words and does not go on', async () => {
    const s = store({ refuse: true })
    await expect(readOrders({ email: 'd@example.com', password: 'x', fetchImpl: s.fetchImpl })).rejects.toThrow('refused the sign-in')
    expect(s.calls.length).toBe(2)
  })
})

describe('the app’s way in', () => {
  const env = { CREAMERY_EMAIL: 'e@example.com', CREAMERY_PASSWORD: 'x', CREAMERY_FRIDGE: 'k'.repeat(32) }
  const withDb = (s, kept = { value: null }) => ({
    kept,
    fetchImpl: async (url, options = {}) => {
      if (url.includes('algolia.net')) return { ok: true, json: async () => ({ hits: [{ ID: 6644, Name: 'Butter - Unsalted - 1 lbs - 4 sticks' }, { ID: 6591, Name: 'Whole Homogenized - HG' }] }) }
      if (!url.includes('firebaseio.com')) return s.fetchImpl(url, options)
      if (options.method === 'PATCH') { kept.patch = JSON.parse(options.body); return { ok: true, json: async () => ({}) } }
      if (options.method === 'PUT') { kept.value = JSON.parse(options.body); return { ok: true, json: async () => kept.value } }
      return { ok: true, json: async () => kept.value }
    }
  })

  it('does nothing at all for a fridge that is not the linked one', async () => {
    const s = store()
    const out = await handleCreamery({ read: true }, { key: 'z'.repeat(32), token: 't', fetchImpl: withDb(s).fetchImpl, env })
    expect(out).toEqual({ linked: false })
    expect(s.calls).toEqual([])
  })

  it('reads and keeps the order, and not again within ten minutes', async () => {
    const s = store()
    const d = withDb(s)
    const first = await handleCreamery({ read: true }, { key: env.CREAMERY_FRIDGE, token: 't', fetchImpl: d.fetchImpl, env, now: 1000000 })
    expect(first.order.deliveries).toHaveLength(3)
    expect(d.kept.value.readAt).toBe(1000000)
    // Items are numbered: from the cart the page has up, and by name from the catalog for the rest.
    expect(first.order.deliveries[1].items.map((i) => i.id)).toEqual(['6715', '6591'])
    expect(first.order.deliveries[0].items[0].id).toBe('6644')
    // A delivery that can no longer change is kept as what came, for the house.
    expect(Object.keys(d.kept.patch)).toEqual(['creameryDelivered/2026-12-22/date', 'creameryDelivered/2026-12-22/label', 'creameryDelivered/2026-12-22/total', 'creameryDelivered/2026-12-22/items'])
    const calls = s.calls.length
    await handleCreamery({ read: true }, { key: env.CREAMERY_FRIDGE, token: 't', fetchImpl: d.fetchImpl, env, now: 1000000 + 60000 })
    expect(s.calls.length).toBe(calls)
  })

  it('keeps the last good order beside what went wrong, and waits days after a refusal', () => {
    const record = badRecord({ readAt: 5, deliveries: [{ date: '2026-12-30' }] }, new Error('The creamery refused the sign-in: no'), 1000)
    expect(record).toMatchObject({ readAt: 5, deliveries: [{ date: '2026-12-30' }], error: { at: 1000, refused: true } })
    expect(mayRead(record, 1000 + 86400000)).toBe(false)
    expect(mayRead(record, 1000 + 4 * 86400000)).toBe(true)
  })
})

describe('the day’s read, and the reminder on the real cutoff', () => {
  const at = (iso) => new Date(iso)
  it('reads once a day, from six in the morning, and not after a refusal', () => {
    expect(creameryReadDue(null, at('2026-12-22T10:30:00Z'))).toBe(false) // 5:30 am Eastern
    expect(creameryReadDue(null, at('2026-12-22T11:05:00Z'))).toBe(true)
    expect(creameryReadDue({ readAt: at('2026-12-22T11:05:00Z').getTime() }, at('2026-12-22T20:00:00Z'))).toBe(false)
    expect(creameryReadDue({ readAt: at('2026-12-21T11:05:00Z').getTime() }, at('2026-12-22T11:05:00Z'))).toBe(true)
    expect(creameryReadDue({ readAt: 0, error: { at: at('2026-12-21T11:05:00Z').getTime(), refused: true } }, at('2026-12-22T11:05:00Z'))).toBe(false)
  })

  it('says the order closes on the day it really does (a Saturday in a holiday week), not on Monday', () => {
    const saturday = at('2026-12-26T15:00:00Z')
    const monday = at('2026-12-28T15:00:00Z')
    const told = (now, creameryCloses) => dueNotices({ creameryCount: 2, creameryCloses, now }).notices.some((n) => n.title === 'Creamery order closes today')
    expect(told(saturday, ['2026-12-26', '2027-01-04'])).toBe(true)
    expect(told(monday, ['2026-12-26', '2027-01-04'])).toBe(false)
    expect(told(monday, null)).toBe(true)
  })

  it('says once that a delivery has come, from mid-morning on its day', () => {
    const arrived = { date: '2026-12-22', count: 6 }
    const told = (now, state = {}) => dueNotices({ creameryArrived: arrived, state, now })
    expect(told(at('2026-12-21T16:00:00Z')).notices.some((n) => n.title === 'The creamery delivery')).toBe(false)
    expect(told(at('2026-12-22T13:00:00Z')).notices.some((n) => n.title === 'The creamery delivery')).toBe(false) // 8 am
    const said = told(at('2026-12-22T15:30:00Z'))
    expect(said.notices.find((n) => n.title === 'The creamery delivery').body).toBe('6 things came. Tap to put them in the house.')
    expect(told(at('2026-12-22T18:00:00Z'), said.state).notices.some((n) => n.title === 'The creamery delivery')).toBe(false)
  })
})

describe('the menu is told the real order', () => {
  const { menuRequest } = require('../../src/store/menu.js')
  const creameryLambda = require('../../aws-lambda/creamery.js')
  const cards = Object.fromEntries(['Rice', 'Eggs', 'Onions', 'Butter', 'Milk'].map((title, i) => [`c${i}`, { title, quantity: 1, expiresAt: Date.now() + 9e8 }]))
  const now = new Date(2026, 11, 21, 15)
  const order = {
    deliveries: [
      { date: '2026-12-22', open: false, closes: null, items: [{ name: 'Butter - Unsalted', size: '1 lb', qty: 2 }] },
      { date: '2026-12-30', open: true, closes: '2026-12-26', items: [{ name: 'Chicken - Breasts', size: '1 lb', qty: 1 }] }
    ]
  }

  it('sends the real dates, what is in the order and what is arriving', () => {
    expect(menuRequest({ timers: cards, creameryOrder: order, now }).pantry.creameryOrder).toEqual({ orderBy: '2026-12-26', arrives: '2026-12-30', inOrder: ['Chicken - Breasts (1 lb)'], arriving: { date: '2026-12-22', items: ['2 x Butter - Unsalted (1 lb)'] } })
    expect(menuRequest({ timers: cards, now }).pantry.creameryOrder).toBeUndefined()
  })

  it('writes them into the plan’s brief, and only trusts dates that make sense', () => {
    const real = creameryLambda.realOrder({ orderBy: '2026-12-26', arrives: '2026-12-30', inOrder: ['Chicken - Breasts (1 lb)'], arriving: { date: '2026-12-22', items: ['2 x Butter - Unsalted (1 lb)'] } }, '2026-12-21')
    const text = creameryLambda.creamerySection([{ name: 'Chicken - Breasts', size: '1 lb', price: 10.76 }], '2026-12-21', real)
    expect(text).toContain('closes Saturday, December 26 and arrives Wednesday, December 30')
    expect(text).toContain('ALREADY IN THAT ORDER')
    expect(text).toContain('- Chicken - Breasts (1 lb)')
    expect(text).toContain('ARRIVING Tuesday, December 22')
    expect(creameryLambda.realOrder({ orderBy: '2026-12-20', arrives: '2026-12-24' }, '2026-12-21')).toBe(null)
    expect(creameryLambda.realOrder({ orderBy: 'soon', arrives: '2026-12-24' }, '2026-12-21')).toBe(null)
    expect(creameryLambda.creamerySection([{ name: 'X', size: '', price: 1 }], '2026-12-21')).toContain('closes Monday, December 21')
  })
})
