// The fridge: countdown timers for things that go off, ported from perishable.
//
// Registered as a NAMESPACED module rather than folded into the main store,
// for two reasons. The fridge is reached by a different door — the wall tablet
// arrives with a capability key and no Google session — so its state has to be
// able to exist when `userEmail` is null and no hat is loaded. And every other
// hat in the database is fridgeless; keeping this self-contained is what makes
// the feature opt-in rather than a schema change landing in 13 accounts.

import { ref, push, set, update, remove, get, onValue, off, query, limitToLast, serverTimestamp } from 'firebase/database'
import { db, ensureSession } from '@/firebase'
import { sortTimers, spanInDays, formatDaySpan } from './timers'
import { foldObservation } from './shelfLife'
import { sortHistory, HISTORY_LIMIT } from './history'
import { timersPath, templatesPath, historyPath, ideasPath, spokenForPath, templateKey } from './paths'
import { tallyLessSpokenFor } from './spokenFor'
import { ideaDay, tallyForIdea, recentIdeaNames, shouldAskForIdea, ideaDaysToDrop } from './idea'
import { requestIdea } from '@/utils/fridge/idea'
import { reconcileShelfLives, fridgeFoodId } from './reconcile'
import { onHandUntilFrom, topUpPlan } from './inHouse'
import { pairingPath, isFreshPairing } from '@/utils/fridge/pairing'
import { isValidKey } from '@/utils/fridge/fridgeKey'

// Every real fridge has templates — the migration wrote them and every
// signed-in visit republishes them — so their absence is the honest test for
// "no fridge has this key". Timers are checked too, in case a fridge was ever
// emptied of templates by hand. A read failure counts as absent: either way
// this key is not one to subscribe to.
const fridgeExists = async (key) => {
  try {
    const templates = await get(ref(db, templatesPath(key)))
    if (templates.exists()) return true
    const timers = await get(ref(db, timersPath(key)))
    return timers.exists()
  } catch {
    return false
  }
}

// The detach functions for whatever `subscribe` attached. Kept outside state
// because they are functions, not data, and nothing renders them.
let listeners = []

// Today's idea is asked for at most once at a time, and a failed ask waits
// (shouldAskForIdea). Module-level for the same reason as `listeners`.
let ideaAsk = { asking: false, lastTriedAt: 0 }

export default {
  namespaced: true,

  state: () => ({
    fridgeKey: null,
    timers: {},
    templates: {},
    history: {},
    // Day (YYYY-MM-DD) -> that day's idea. `ideasLoaded` is what tells "none
    // yet today" from "not heard from the database yet".
    ideas: {},
    ideasLoaded: false,
    // Day -> foods the schedule holds back that day (spokenFor.js). Loaded
    // before an idea is asked for, so the first ask of a day already leaves
    // the week's meals alone.
    spokenFor: {},
    spokenForLoaded: false,
    loading: false,
    subscribedTo: null,

    // 'unauthorized' means the database REFUSED us (bad or revoked key). The
    // wall display turns that into a loud full-screen state, because on a
    // screen nobody interacts with, a quiet failure is an invisible one.
    error: null
  }),

  getters: {
    allTimers: (state) => sortTimers(state.timers),

    // What the SCREENS show — the wall and the phone's on-hand strip.
    //
    // Matt's call, 2026-09-20: "we should try to only list things that are
    // perishable. We don't need to list that I have a can of beans that's
    // gonna last for years." A talk-through picks up the whole kitchen,
    // cupboards included, and all of it is worth knowing for the shopping
    // list — but a wall display glanced at from across the room stops working
    // the moment it becomes ninety rows of flour and tinned tomatoes.
    //
    // So pantry stores are TRACKED and not DISPLAYED. Everything that decides
    // what to buy — `onHandUntil`, the coverage math, cooking a meal — keeps
    // reading `allTimers` and sees the whole house.
    displayTimers: (state) => sortTimers(state.timers).filter((timer) => !timer.shelfStable),
    timerById: (state) => (id) => state.timers[id],
    templates: (state) => Object.values(state.templates),
    history: (state) => sortHistory(state.history),
    hasFridge: (state) => Boolean(state.fridgeKey),

    // Shelf life by normalized food name, for the staple logic on the shopping
    // list. This is the whole point of the merge: `lastPurchased` plus a
    // 60-day default is a GUESS at whether the olive oil is still there, and
    // the fridge holds the answer.
    // Normalized food name -> the LATEST expiry among its live timers.
    //
    // This is what lets the shopping list stop guessing. It answers exactly one
    // question — "is this food physically in the house right now?" — and the
    // staple logic may only ever act on a YES. A name missing from here means
    // nothing was photographed, not that the cupboard is bare.
    //
    // Latest rather than soonest: two cartons of eggs means you have eggs until
    // the later one goes. Taking the soonest would put eggs back on the list
    // while a good carton sat in the door.
    onHandUntil: (state) => onHandUntilFrom(state.timers),

    shelfLifeByName: (state) => {
      const out = {}
      Object.values(state.templates || {}).forEach((template) => {
        if (!template?.title || !Number.isInteger(template.days)) return
        out[String(template.title).trim().toLowerCase()] = template.days
      })
      return out
    }
  },

  mutations: {
    SET_FRIDGE_KEY (state, key) { state.fridgeKey = key || null },
    SET_LOADING (state, loading) { state.loading = loading },
    SET_ERROR (state, error) { state.error = error },
    SET_TIMERS (state, timers) { state.timers = timers || {} },
    SET_TEMPLATES (state, templates) { state.templates = templates || {} },
    SET_HISTORY (state, history) { state.history = history || {} },
    SET_IDEAS (state, ideas) {
      state.ideas = ideas || {}
      state.ideasLoaded = true
    },
    SET_SPOKEN_FOR (state, days) {
      state.spokenFor = (days && days.days) || {}
      state.spokenForLoaded = true
    },
    SET_SUBSCRIBED_TO (state, key) { state.subscribedTo = key || null },
    CLEAR (state) {
      state.timers = {}
      state.templates = {}
      state.history = {}
      state.ideas = {}
      state.ideasLoaded = false
      state.spokenFor = {}
      state.spokenForLoaded = false
      state.error = null
      state.subscribedTo = null
    }
  },

  actions: {
    // Attach the listeners for one fridge.
    //
    // Guarded on `subscribedTo` rather than on the data being empty. An empty
    // fridge is a perfectly normal answer — it is what a brand new one looks
    // like — so an emptiness check would re-attach a fresh listener every time
    // the route was entered.
    //
    // Takes a key, or `{ key, verify }`. `verify` is for a key that arrived
    // by URL or was typed: the rules grant any well-formed key a read of its
    // own (empty) node, so a key with one character wrong subscribes fine and
    // shows an EMPTY FRIDGE — which is what Matt's tablet did on 2026-09-11
    // after the key was typed in by hand. A verified key that names no fridge
    // is reported as `unknown` instead, and nothing is subscribed. The hat's
    // own pointer is never verified: it came from the database, not a keyboard.
    async subscribe ({ commit, state }, payload) {
      const { key: given, verify = false } = typeof payload === 'string' || !payload
        ? { key: payload }
        : payload
      const key = given || state.fridgeKey
      if (!key) {
        commit('SET_ERROR', 'unauthorized')
        return
      }
      if (state.subscribedTo === key) return

      // Loading goes up BEFORE the first await. The wall renders its grid the
      // moment loading is false and the timer list is empty, so a session
      // handshake with loading still false paints an empty wall with a lone
      // Add Timer card for a second on every load.
      commit('SET_LOADING', true)
      commit('SET_ERROR', null)

      // The token has to exist before the first read, or the SDK sends the
      // request unauthenticated and the rules answer with a permission error
      // that reads exactly like a bad key.
      await ensureSession()

      if (verify && !(await fridgeExists(key))) {
        commit('SET_ERROR', 'unknown')
        commit('SET_LOADING', false)
        return
      }

      commit('SET_FRIDGE_KEY', key)
      commit('SET_SUBSCRIBED_TO', key)

      listeners.push(onValue(ref(db, timersPath(key)), (snapshot) => {
        commit('SET_TIMERS', snapshot.val())
        commit('SET_ERROR', null)
        commit('SET_LOADING', false)
      }, (error) => {
        console.error('Failed to load fridge timers:', error)
        commit('SET_ERROR', 'unauthorized')
        commit('SET_LOADING', false)
      }))

      listeners.push(onValue(ref(db, templatesPath(key)), (snapshot) => {
        commit('SET_TEMPLATES', snapshot.val())
      }, (error) => {
        console.error('Failed to load fridge templates:', error)
      }))

      // Bounded, and its failure is swallowed on purpose: the timers are the
      // app, the change log is a convenience.
      listeners.push(onValue(query(ref(db, historyPath(key)), limitToLast(HISTORY_LIMIT)), (snapshot) => {
        commit('SET_HISTORY', snapshot.val())
      }, (error) => {
        console.error('Failed to load fridge history:', error)
      }))

      // Today's idea and the last month's. Small (one short recipe a day), and
      // like the history its failure is not the fridge's failure.
      listeners.push(onValue(ref(db, ideasPath(key)), (snapshot) => {
        commit('SET_IDEAS', snapshot.val())
      }, (error) => {
        console.error('Failed to load the ideas:', error)
      }))

      // What the week's meals will use. Its failure only means the idea is
      // made from the whole tally, as it was before this existed, so it
      // still counts as loaded.
      listeners.push(onValue(ref(db, spokenForPath(key)), (snapshot) => {
        commit('SET_SPOKEN_FOR', snapshot.val())
      }, (error) => {
        console.warn('Could not load what the week\'s meals need:', error?.message || error)
        commit('SET_SPOKEN_FOR', null)
      }))
    },

    // Make sure today has an idea, asking for one if it does not.
    //
    // Nobody presses anything: the wall calls this on its five-minute tick
    // and the phone when the fridge is opened, and whichever gets there
    // first writes the idea where every device reads it. The endpoint hands
    // two askers the same job and stops at three tries a day, so calling
    // this too often is harmless; calling it at all is gated by the screen
    // (resolveIdeaFlag), not here.
    //
    // Quiet on failure. An idea is a nicety, and "no idea today" is a normal
    // answer when nothing honest can be made from the tally.
    async ensureIdea ({ state, getters }) {
      const key = state.fridgeKey
      const day = ideaDay()
      // Food the coming week's meals will use is taken off first, so the idea
      // cannot use up Thursday's chicken (spokenFor.js).
      const tally = tallyLessSpokenFor(tallyForIdea(getters.allTimers), state.spokenFor, day)
      if (!key || !shouldAskForIdea({
        loaded: state.ideasLoaded && state.spokenForLoaded,
        ideas: state.ideas,
        day,
        tallyCount: tally.length,
        asking: ideaAsk.asking,
        lastTriedAt: ideaAsk.lastTriedAt
      })) return false

      ideaAsk = { asking: true, lastTriedAt: Date.now() }
      try {
        const user = await ensureSession()
        const idToken = user ? await user.getIdToken() : ''
        const idea = await requestIdea(
          { tally, recent: recentIdeaNames(state.ideas) },
          { householdKey: key, idToken }
        )
        // The fridge may have been left (sign-out) while this was away.
        if (state.fridgeKey !== key) return false
        await set(ref(db, `${ideasPath(key)}/${day}`), { ...idea, day, madeAt: new Date().toISOString() })
        for (const old of ideaDaysToDrop(state.ideas, day)) {
          await remove(ref(db, `${ideasPath(key)}/${old}`))
        }
        return true
      } catch (error) {
        // Not console.error: that goes to Sentry, and a day without an idea is
        // not a fault anyone needs paging about.
        console.warn('No idea today:', error?.message || error)
        return false
      } finally {
        ideaAsk.asking = false
      }
    },

    // Detach everything `subscribe` attached and forget the fridge.
    //
    // Sign-out calls this BEFORE ending the Firebase session. The rules want
    // `auth != null`, so a listener still open at sign-out is revoked by the
    // server — a permission error in the console and in Sentry — and,
    // worse, `subscribedTo` stayed set, so signing back in without a reload
    // hit the guard above and never reattached: a fridge frozen at whatever
    // it last held, and a shopping list reading stale timers.
    unsubscribe ({ commit }) {
      listeners.forEach((detach) => detach())
      listeners = []
      commit('CLEAR')
      commit('SET_FRIDGE_KEY', null)
      commit('SET_LOADING', false)
    },

    // The phone's half of pairing a wall display: publish this hat's key under
    // the code the wall is showing. Only a signed-in member has the pointer,
    // and the rules refuse the write from an anonymous session anyway.
    async offerPairing ({ rootState }, code) {
      const key = rootState.fridgeKeyForHat
      if (!key) throw new Error('This account has no fridge to pair.')
      await ensureSession()
      await set(ref(db, pairingPath(code)), { key, createdAt: serverTimestamp() })
    },

    // The wall's half: wait at `pairings/<code>` for a phone to answer.
    // Resolves with the key, having deleted the pairing so the code is spent
    // the instant it is used. `cancel` detaches the listener — the screen
    // calls it on unmount, and when a key arrives some other way first.
    async awaitPairing (_context, code) {
      await ensureSession()
      const pairingRef = ref(db, pairingPath(code))
      let settle
      const promise = new Promise((resolve) => { settle = resolve })
      const listener = onValue(pairingRef, (snapshot) => {
        const record = snapshot.val()
        if (!isFreshPairing(record, Date.now(), { isValidKey })) return
        off(pairingRef, 'value', listener)
        // Fire-and-forget: a pairing left behind expires by age anyway.
        remove(pairingRef).catch(() => {})
        settle(record.key)
      }, (error) => {
        console.error('Could not listen for a pairing:', error)
      })
      return { promise, cancel: () => off(pairingRef, 'value', listener) }
    },

    // Write one line to the change log. Deliberately fire-and-forget and
    // deliberately silent on failure: a log that can break a real write is
    // worse than no log at all.
    async recordHistory ({ state }, entry) {
      if (!state.fridgeKey) return
      try {
        // Firebase rejects the whole write if any value is undefined, and a
        // missing title would take the entire line down with it.
        const record = { at: new Date().toISOString(), source: 'hand', ...entry }
        for (const field of Object.keys(record)) {
          if (record[field] === undefined) record[field] = ''
        }
        await push(ref(db, historyPath(state.fridgeKey)), record)
      } catch (error) {
        console.error('Failed to record fridge history:', error)
      }
    },

    // `source` says where the add came from and is a log field, not part of
    // the timer.
    async addTimer ({ commit, state, dispatch }, { source = 'hand', ...timer }) {
      try {
        commit('SET_LOADING', true)
        const newTimerRef = push(ref(db, timersPath(state.fridgeKey)))
        const timerData = { ...timer, createdAt: new Date().toISOString() }

        await set(newTimerRef, timerData)
        commit('SET_ERROR', null)

        const days = spanInDays(timerData.createdAt, timerData.expiryDate)
        dispatch('recordHistory', {
          action: 'added',
          title: timerData.title,
          detail: days ? formatDaySpan(days) : '',
          source
        })
      } catch (error) {
        commit('SET_ERROR', 'Failed to add timer')
        console.error('Error adding fridge timer:', error)
      } finally {
        commit('SET_LOADING', false)
      }
    },

    // A food coming in from a receipt: top up the card already in the house
    // for it, and only start a new card when there is none. Matt, 2026-10-11:
    // "the first thing it does is check to see if we already had that so that
    // it can increase the quantity ... if it doesn't find a match, then it
    // will actually make a new line."
    //
    // The card keeps its date — the older food goes off first, and every
    // date here errs early. A card already past its date that nobody has
    // said is still here is treated as gone: the new food replaces it.
    //
    // WHICH card is the reader's call when it made one (`cardId`,
    // 2026-11-30): the receipt is read with the fridge in view, so the top-up
    // no longer depends on the two names being spelled alike.
    async addOrTopUpTimer ({ state, dispatch }, { source = 'scan', cardId, ...timer }) {
      const named = cardId && state.timers[cardId]
      const plan = named
        ? topUpPlan({ ...timer, title: named.title }, { [cardId]: named })
        : topUpPlan(timer, state.timers)
      // Food came in (a receipt, mostly): the menu is behind. Flagged here,
      // for each item; whoever rewrites it waits for the flag to settle.
      if (source === 'scan' || source === 'receipt') dispatch('wantMenu')
      if (!plan) return dispatch('addTimer', { ...timer, source })
      try {
        await update(ref(db, `${timersPath(state.fridgeKey)}/${plan.id}`), {
          ...plan.changes,
          updatedAt: new Date().toISOString()
        })
        dispatch('recordHistory', { action: 'recounted', title: plan.title, detail: plan.detail, source })
      } catch (error) {
        console.error(`Failed to top up ${timer.title}:`, error)
      }
    },

    // Accepts a bare id or { id, source }.
    async removeTimer ({ commit, state, dispatch }, payload) {
      const id = typeof payload === 'string' ? payload : payload?.id
      const source = (typeof payload === 'object' && payload?.source) || 'hand'
      // Read the title BEFORE the delete — afterwards there is nothing left to
      // name, and "removed something" is a useless line in a change log.
      const title = state.timers[id]?.title || ''
      try {
        commit('SET_LOADING', true)
        await remove(ref(db, `${timersPath(state.fridgeKey)}/${id}`))
        commit('SET_ERROR', null)
        dispatch('recordHistory', { action: 'removed', title, source })
      } catch (error) {
        commit('SET_ERROR', 'Failed to remove timer')
        console.error('Error removing fridge timer:', error)
      } finally {
        commit('SET_LOADING', false)
      }
    },

    // "We have it" on a talk-through's Removed list. Written back under its
    // OLD id, with its old record, so it is the same card rather than a new
    // one — a fresh add would restart the date. Unlike addTimer this throws,
    // so the button can say it did not save.
    async restoreTimer ({ state, dispatch }, { id, record, source = 'talk' }) {
      if (!state.fridgeKey || !id || !record) throw new Error('Nothing to restore')
      await set(ref(db, `${timersPath(state.fridgeKey)}/${id}`), record)
      dispatch('recordHistory', { action: 'restored', title: record.title, source })
    },

    // `addedDays` is what the edit actually changed, passed through so the log
    // can say "+1 week" rather than just "changed".
    async updateTimer ({ commit, state, dispatch }, { id, timer, source = 'edit', addedDays = 0 }) {
      try {
        commit('SET_LOADING', true)
        await set(ref(db, `${timersPath(state.fridgeKey)}/${id}`), {
          ...timer,
          updatedAt: new Date().toISOString()
        })
        commit('SET_ERROR', null)
        dispatch('recordHistory', {
          action: 'extended',
          title: timer.title,
          detail: addedDays > 0 ? `+${formatDaySpan(addedDays)}` : '',
          source
        })
      } catch (error) {
        commit('SET_ERROR', 'Failed to update timer')
        console.error('Error updating fridge timer:', error)
      } finally {
        commit('SET_LOADING', false)
      }
    },

    // Teach the household something about a food.
    //
    // THIS FOLDS, IT DOES NOT SET, and that is the 2026-09-20 change. It used
    // to write `days` outright — last edit wins, forever — which is how
    // sandwich bread and hamburger buns reached 76 days one extension at a
    // time. Matt: "If I modify a timer on perishable, that should inform
    // future guesses mostly. It shouldn't be seen as a fact of how long
    // something can last."
    //
    // Takes `{ title, observed, anchor }`. `observed` is one sighting, not a
    // verdict; shelfLife.js decides what it does to the running mean.
    async saveTemplate ({ state, dispatch }, { source = 'scan', title, observed, anchor, days }) {
      // `days` is still accepted for a caller that really does mean "this is
      // the number" — the hand-typed add form, where a person typed it on
      // purpose about this food rather than about one item of it.
      const observation = Number(observed ?? days)
      if (!Number.isFinite(observation) || observation <= 0) return

      const previous = state.templates[templateKey(title)]
      const next = foldObservation(previous, observation, { anchor })
      if (!next) return

      try {
        await set(ref(db, `${templatesPath(state.fridgeKey)}/${templateKey(title)}`), {
          title,
          days: next.days,
          // The precise running mean, so the belief can keep converging rather
          // than stalling on a rounding boundary. See shelfLife.js.
          mean: next.mean ?? next.days,
          count: next.count,
          anchor: next.anchor,
          updatedAt: new Date().toISOString(),
          createdAt: previous?.createdAt || new Date().toISOString()
        })
      } catch (error) {
        console.error('Failed to save fridge template:', error)
        return
      }

      // Only a CHANGE is worth a line, and now it can say how sure the house
      // is — "now 2 weeks, was 1 week (seen 4 times)" reads very differently
      // from the same sentence after one sighting.
      if (previous && Number.isInteger(previous.days) && previous.days !== next.days) {
        dispatch('recordHistory', {
          action: 'relearned',
          title,
          detail: `now ${formatDaySpan(next.days)}, was ${formatDaySpan(previous.days)} (seen ${next.count}x)`,
          source
        })
      }
    },

    async removeTemplate ({ state }, title) {
      try {
        await remove(ref(db, `${templatesPath(state.fridgeKey)}/${templateKey(title)}`))
      } catch (error) {
        console.error('Failed to remove fridge template:', error)
      }
    },

    // Apply a consumption plan that a person has already confirmed.
    //
    // Takes the plan rather than the meal on purpose. Planning is pure and
    // shown before anything happens (see consume.js); this only performs what
    // was on screen, so what you agreed to and what gets written cannot drift.
    //
    // Every change lands in the change log. A depleted timer clearing itself is
    // the one place this app removes something without being asked, so it had
    // better be able to say what happened and why.
    async applyConsumption ({ state, dispatch }, { plan, mealName = '' } = {}) {
      if (!state.fridgeKey || !plan?.uses?.length) return

      for (const use of plan.uses) {
        try {
          if (use.clears) {
            await remove(ref(db, `${timersPath(state.fridgeKey)}/${use.timerId}`))
            dispatch('recordHistory', {
              action: 'used up',
              title: use.name,
              detail: mealName ? `made ${mealName}` : '',
              source: 'meal'
            })
          } else {
            await update(ref(db, `${timersPath(state.fridgeKey)}/${use.timerId}`), {
              quantity: use.after,
              updatedAt: new Date().toISOString()
            })
            dispatch('recordHistory', {
              action: 'used some',
              title: use.name,
              detail: `${use.before} → ${use.after}${mealName ? `, made ${mealName}` : ''}`,
              source: 'meal'
            })
          }
        } catch (error) {
          // One failure must not abandon the rest. A half-applied plan is
          // recoverable — the quantities are still visible and the log says
          // what did land — whereas stopping leaves the fridge disagreeing with
          // a meal that was definitely cooked.
          console.error(`Failed to consume ${use.name}:`, error)
        }
      }
    },

    // Apply an agreed talk-through: what he said is there, and what he didn't.
    //
    // THIS IS THE ONE PLACE THAT REMOVES TIMERS IN BULK, and it does so because
    // Matt asked for exactly that — "we should assume that if I don't list it,
    // then it isn't there" (2026-09-20). Every removal was shown, checked, and
    // confirmed on the review screen before it reached here; nothing on this
    // path decides anything on its own. The log says `talk` so a removal that
    // happened because a food went unmentioned can be told apart from one
    // somebody deliberately tapped.
    //
    // The write ORDER is adds first, removals second. If the tab dies halfway
    // through, a fridge holding too much is a shopping list that is slightly
    // over-cautious; a fridge holding too little is a meal short an ingredient.
    async applyTalk ({ state, commit, dispatch }, { payload } = {}) {
      if (!state.fridgeKey || !payload) return { added: 0, removed: 0, failed: 0 }

      let added = 0
      let removed = 0
      let failed = 0

      // addTimer and removeTimer SWALLOW their own failures — they catch,
      // commit SET_ERROR and return normally — so awaiting one tells you
      // nothing about whether the write landed. Counting a completed dispatch
      // as a success would have this screen cheerfully report "added 12" after
      // twelve failures, which on the one flow that also DELETES things is the
      // worst possible lie. The store's error flag is the only signal there
      // is: clear it first, read it after.
      const didItLand = async (action, arg) => {
        commit('SET_ERROR', null)
        await dispatch(action, arg)
        return !state.error
      }

      for (const timer of payload.timers || []) {
        // One bad row must not abandon the rest — the same reasoning as
        // applyConsumption. A partial apply is visible and fixable; an
        // abandoned one leaves the fridge disagreeing with a walk that
        // definitely happened.
        if (await didItLand('addTimer', { ...timer, source: 'talk' })) added += 1
        else failed += 1
      }

      for (const template of payload.templates || []) {
        // A template is how the app gets FASTER next time, not how it is
        // correct this time. Losing one costs a re-answer, so it is not
        // counted as a failure and never holds anything up.
        await dispatch('saveTemplate', { ...template, source: 'talk' })
      }

      // A new count on a timer that was already there. Straight after the adds
      // and before the removals, for the same reason as that ordering.
      for (const row of payload.recount || []) {
        try {
          await update(ref(db, `${timersPath(state.fridgeKey)}/${row.id}`), {
            // One is a bare timer, as everywhere else — null deletes the field.
            quantity: row.quantity !== 1 ? row.quantity : null,
            updatedAt: new Date().toISOString()
          })
          dispatch('recordHistory', {
            action: 'recounted',
            title: row.title,
            detail: `${row.had} → ${row.quantity}`,
            source: 'talk'
          })
        } catch (error) {
          console.error(`Failed to recount ${row.title}:`, error)
          failed += 1
        }
      }

      // Past its date and said to be here: recorded as seen, and given a short
      // fresh countdown (talkPayload's SEEN_GRACE_DAYS) so it shows as "eat
      // soon" rather than sitting expired on the wall.
      for (const row of payload.seen || []) {
        try {
          await update(ref(db, `${timersPath(state.fridgeKey)}/${row.id}`), {
            seenAt: new Date().toISOString(),
            ...(row.expiryDate ? { expiryDate: row.expiryDate } : {})
          })
        } catch (error) {
          console.error(`Failed to mark ${row.title} as seen:`, error)
          failed += 1
        }
      }

      for (const id of payload.remove || []) {
        if (await didItLand('removeTimer', { id, source: 'talk' })) removed += 1
        else failed += 1
      }

      // The house has just been described afresh: the menu (what can be
      // cooked from it, and what to buy) is behind until it is rewritten.
      await dispatch('wantMenu')
      return { added, removed, failed }
    },

    // "The house changed; the menu is stale." Whichever screen is looking
    // next (the phone's home card, the kitchen wall) asks Claude for a new
    // one (store/menu.js, components/MenuCard.vue).
    async wantMenu ({ state }) {
      if (!state.fridgeKey) return
      try {
        await set(ref(db, `fridge/${state.fridgeKey}/menuWanted`), Date.now())
      } catch (error) {
        console.warn('Could not flag the menu as stale:', error)
      }
    },

    // Bring the catalog and the fridge's templates back into agreement.
    //
    // ONLY a signed-in client may run this: it writes the grocery catalog,
    // which the wall tablet cannot even read. The wall keeps teaching templates
    // and this picks the knowledge up next time a phone opens the app.
    //
    // Writes are MERGED, never set. Writing the whole grocery-catalog node from
    // a computed object would clobber concurrent edits and anything added on
    // another device — the invariant CLAUDE.md spells out.
    async reconcileCatalog ({ state, rootState, dispatch }) {
      const hat = rootState.databaseTopKey
      if (!hat || !state.fridgeKey) return
      // No catalog yet means the subscription has not filled in, not that the
      // catalog is empty. Reconciling against nothing would publish nothing and
      // adopt everything as a new food.
      if (!Object.keys(rootState.groceryCatalog || {}).length) return

      const { toCatalog, toTemplates, newFoods, conflicts } = reconcileShelfLives({
        catalog: rootState.groceryCatalog,
        templates: state.templates
      })

      const patch = {}
      toCatalog.forEach((item) => {
        // The value AND the base move together. Recording the base is what
        // makes the next edit attributable to the side that made it.
        patch[`${item.id}/shelfLifeDays`] = item.days
        patch[`${item.id}/shelfLifeSyncedDays`] = item.days
      })
      newFoods.forEach((item) => {
        const id = fridgeFoodId(item.title)
        patch[id] = {
          id,
          name: item.title,
          shelfLifeDays: item.days,
          shelfLifeSyncedDays: item.days,
          ...(item.fridgeOnly ? { fridgeOnly: true } : {})
        }
      })

      try {
        if (Object.keys(patch).length) {
          await update(ref(db, `${hat}/grocery-catalog`), patch)
        }
        for (const item of toTemplates) {
          await dispatch('saveTemplate', { title: item.title, days: item.days, source: 'catalog' })
        }
      } catch (error) {
        // Non-fatal by design. A failed sync leaves both copies as they were;
        // it does not cost anyone a timer or a shopping-list row.
        console.error('Failed to reconcile the fridge with the catalog:', error)
        return
      }

      conflicts.forEach((c) => {
        console.warn(
          `Shelf life for ${c.name}: the fridge says ${c.fromFridge}d, the catalog said ` +
          `${c.inCatalog}d, both changed from ${c.base}d. Took the fridge's.`
        )
      })
    }
  }
}
