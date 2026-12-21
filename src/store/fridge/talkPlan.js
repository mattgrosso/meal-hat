// The whole-pantry read-through: the reader decides, Meal Hat applies.
//
// Matt, 2026-11-30, after a read-through he had to correct 25 times: "What I
// really want is for Claude to get my transcript, my current fridge, and
// whatever other context we might think is necessary and I want it to really
// think about each item ... Then I want it to update my pantry/fridge to what
// I currently have in hand. I'm afraid that our tooling has been built in such
// a way that it is making things harder. I just want Claude to work it out."
//
// Before this, the reader returned a list of mentions and talkReview.js worked
// out what they meant: which card each was, how much a spoken amount came to
// (whole numbers only), and - by his own earlier rule, "if I don't list it,
// then it isn't there" - that every card nobody mentioned was gone. That rule
// took 52 cards off on 2026-11-30 and he put 25 of them back by hand; he had
// not walked past the cereal or the baking shelf at all.
//
// Now the reader is handed the inventory itself (planInventory) and answers
// with a verdict for every card, each with its reason:
//
//   here       said to be in the house (with the count, fractions and all)
//   out        said to be out of it
//   gone       not mentioned, and the reader judges it is no longer there
//   untouched  not mentioned, and nothing said tells either way: it stays
//   duplicate  the same food as another card, which carries it from now on
//
// buildPlanReview turns that into the same review talkReview.js made, so the
// writes (talkPayload), the report and the kept run are the ones already
// there. It trusts the reader's verdicts and does no matching of its own. The
// two things it will not take on trust are both about removal: a card the
// reader gave no verdict on stays, and so does one it called a duplicate of a
// card that does not exist.
//
// All pure.

import { computeTimeLeft } from './timers'
import { normalizeFoodName, daysSince } from './scanReview'
import { buildTalkItem } from './talkReview'

const text = (value, max) => String(value ?? '').trim().slice(0, max)
const list = (value) => Array.isArray(value)
  ? value.filter((entry) => entry != null)
  : (value && typeof value === 'object' ? Object.values(value) : [])
// Packages, to two places: seven buns of an eight-pack is 0.88 of one.
const asCount = (n) => Math.max(0.01, Math.round(Number(n) * 100) / 100)
const countOf = (timer) => (Number(timer?.quantity) > 0 ? Number(timer.quantity) : 1)

/** The fridge as the reader is shown it: every card, with what bears on judging it. */
export const planInventory = (timers = [], catalog = [], now = new Date()) => {
  const regulars = new Set(list(catalog).filter((entry) => entry && entry.staple).map((entry) => normalizeFoodName(entry.name)))
  return list(timers)
    .filter((timer) => timer && timer.id && timer.title)
    .map((timer) => {
      const card = { id: text(timer.id, 40), title: text(timer.title, 80) }
      if (countOf(timer) !== 1) card.quantity = countOf(timer)
      if (timer.shelfStable) card.pantry = true
      if (timer.createdAt) card.addedDaysAgo = Math.max(0, daysSince(new Date(timer.createdAt), now))
      if (regulars.has(normalizeFoodName(timer.title))) card.regular = true
      return card
    })
    .filter((card) => card.title)
    .slice(0, 400)
}

/** The catalog as the reader is shown it: names, and pieces to a package where known. */
export const planCatalog = (catalog = []) => list(catalog)
  .filter((entry) => entry && entry.name)
  .map((entry) => ({
    name: text(entry.name, 80),
    ...(Number(entry.packageSize) > 0 ? { packageSize: Number(entry.packageSize) } : {})
  }))
  .filter((entry) => entry.name)
  .slice(0, 600)

/**
 * Foods taken off by an earlier read-through for going unmentioned and then
 * put back with "We have it": the ones he skips and still has. Newest runs
 * first, each name once.
 */
export const skipsFromRuns = (runs = [], limit = 80) => {
  const names = []
  const seen = new Set()
  list(runs)
    .slice()
    .sort((a, b) => String(b?.at || '').localeCompare(String(a?.at || '')))
    .forEach((run) => {
      const kept = run?.kept || {}
      list(run?.report?.removed).forEach((row) => {
        const key = normalizeFoodName(row?.title)
        if (!row || !kept[row.id] || !key || seen.has(key)) return
        seen.add(key)
        names.push(text(row.title, 80))
      })
    })
  return names.slice(0, limit)
}

/** Is this the whole-pantry reader's answer (as opposed to a list of mentions)? */
export const isPlan = (result) => result?.kind === 'plan' && Array.isArray(result?.cards)

/**
 * The reader's plan -> the review that gets applied and reported.
 *
 * Same shape as buildTalkReview's, plus `untouched` (cards left alone, shown
 * with a "Gone" button) and `understanding` (the reader's own two sentences
 * on how it read the walk).
 */
export const buildPlanReview = (result, timers, templates, now, { packageSizes = new Map(), catalogNames = [] } = {}) => {
  const tracked = list(timers).filter((timer) => timer && timer.id && timer.title)
  const cardById = new Map(tracked.map((timer) => [timer.id, timer]))

  // One verdict per card: the first the reader gave. Ids it made up are ignored.
  const verdicts = new Map()
  list(result?.cards).forEach((row) => {
    if (row && cardById.has(row.id) && !verdicts.has(row.id)) verdicts.set(row.id, row)
  })
  const verdictOf = (timer) => verdicts.get(timer.id)?.verdict || 'untouched'
  const whyOf = (timer) => text(verdicts.get(timer.id)?.why, 300)

  // A duplicate folds into a card that is staying. Pointing at itself, at
  // nothing, or at a card that is going leaves it where it is.
  const staysHere = (id) => cardById.has(id) && ['here', 'untouched'].includes(verdictOf(cardById.get(id)))
  const duplicateOf = (timer) => {
    const row = verdicts.get(timer.id)
    if (row?.verdict !== 'duplicate') return null
    return row.sameAs !== timer.id && staysHere(row.sameAs) ? row.sameAs : null
  }

  // A "new" food that already has a card is a sighting of that card. The
  // reader is told not to do this; when it does, the card must not double.
  const extraSightings = new Map()
  const added = []
  // The reader saw every card and still called this food new, so its NAME is
  // taken as given. The older word matching must not rename it: on 2026-12-20
  // "Shredded cheddar" (a full bag he had just read out) was matched to the
  // "Sliced Cheddar" card, "Shredded mozzarella" to "Mozzarella" and black
  // "Pepper" to "Peppers", each counted as a sighting of that card and never
  // added, and the menu then sent him to buy cheddar. Only the very same
  // name (case and a plural s aside) is a sighting of an existing card.
  const plain = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')
  const cardByPlainName = new Map(tracked.map((timer) => [plain(timer.title), timer]))
  list(result?.added).forEach((item) => {
    const built = buildTalkItem({ ...item, knownFoodMatch: '', counted: 'packages' }, templates, now, packageSizes, catalogNames)
    const given = text(item?.name, 80)
    if (!given) return
    const row = { ...built, name: list(catalogNames).find((name) => plain(name) === plain(given)) || given, readAs: '' }
    const existing = cardByPlainName.get(plain(row.name))
    if (existing) {
      if (!extraSightings.has(existing.id)) extraSightings.set(existing.id, { ...item, quantity: Number(item.quantity) || 0 })
      return
    }
    const twin = added.find((other) => plain(other.name) === plain(row.name))
    if (twin) {
      twin.quantity = asCount((twin.quantity ?? 1) + (Number(item.quantity) > 0 ? Number(item.quantity) : 1))
      return
    }
    const said = Number(item.quantity)
    added.push({ ...row, quantity: said > 0 ? asCount(said) : 1, why: text(item.why, 300) })
  })

  const isHere = (timer) => verdictOf(timer) === 'here' ||
    (extraSightings.has(timer.id) && !['out'].includes(verdictOf(timer)))

  const confirmed = []
  const untouched = []
  const notHeard = []
  const counts = {}

  tracked.forEach((timer) => {
    const key = normalizeFoodName(timer.title)
    const row = verdicts.get(timer.id)
    const timeLeft = computeTimeLeft(timer.expiryDate, now)
    const into = duplicateOf(timer)

    if (into) {
      confirmed.push({ id: timer.id, title: timer.title, mergedAway: true, into, why: whyOf(timer) })
      return
    }
    if (isHere(timer)) {
      const sighting = row?.verdict === 'here' ? row : extraSightings.get(timer.id)
      const said = Number(sighting?.quantity)
      const had = countOf(timer)
      const recount = said > 0 ? asCount(said) : null
      confirmed.push({
        id: timer.id,
        title: timer.title,
        heard: text(sighting?.heard, 300),
        why: text(sighting?.why, 300),
        expiryDate: timer.expiryDate,
        timeLeft,
        ...(timeLeft.expired ? { pastDate: true } : {}),
        ...(recount !== null && recount !== had ? { had, quantity: recount } : {})
      })
      counts[key] = (counts[key] || 0) + (recount ?? had)
      return
    }
    if (['out', 'gone'].includes(verdictOf(timer))) {
      notHeard.push({
        id: timer.id,
        title: timer.title,
        remove: true,
        saidOutOf: verdictOf(timer) === 'out',
        heard: text(row?.heard, 300),
        why: whyOf(timer),
        addedDaysAgo: timer.createdAt ? daysSince(new Date(timer.createdAt), now) : null,
        timeLeft
      })
      if (!(key in counts)) counts[key] = 0
      return
    }
    // Untouched, a duplicate that could not be folded, or no verdict at all:
    // the card stays exactly as it is, and no count is logged for it.
    untouched.push({
      id: timer.id,
      title: timer.title,
      why: row ? whyOf(timer) : 'The reader gave no answer for this one, so it was left alone.',
      timeLeft
    })
  })

  added.forEach((row) => { counts[normalizeFoodName(row.name)] = row.quantity ?? 1 })
  // A food on a card that is staying is not at zero because its twin went.
  confirmed.filter((row) => !row.mergedAway).forEach((row) => {
    const key = normalizeFoodName(row.title)
    if (!counts[key]) counts[key] = row.quantity ?? countOf(cardById.get(row.id))
  })

  return {
    understanding: text(result?.understanding, 1200),
    confirmed,
    newItems: added,
    notHeard,
    untouched,
    counts,
    unclear: list(result?.unclear).map((row) => ({ heard: text(row?.heard, 300), why: text(row?.why, 300) })).filter((row) => row.heard)
  }
}
