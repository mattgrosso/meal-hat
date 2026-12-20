<template>
  <div class="modal-overlay" @click.self="tryClose">
    <div class="modal-content talk-content">
      <div class="modal-header">
        <h2>{{ title }}</h2>
        <button class="close-btn" @click="tryClose">×</button>
      </div>

      <!-- Say what's in the house -->
      <div v-if="stage === 'talk'" class="talk-stage">
        <p class="talk-hint">
          Open the fridge, the freezer and the cupboards and say what you see.
          Ramble — it's meant to be messy. Say when something's nearly gone,
          say when you're out of something, and take as long as you like.
        </p>

        <p class="talk-mic">
          Tap the 🎤 on your keyboard and talk.
        </p>

        <textarea
          ref="box"
          v-model="transcript"
          class="talk-box"
          rows="12"
          :placeholder="placeholder"
          @input="onType"
        ></textarea>

        <div class="talk-meta">
          <span>{{ wordCount }} words</span>
          <span v-if="savedAt" class="talk-saved">saved</span>
        </div>

        <!-- A few minutes of talking is a lot to lose to a backgrounded tab. -->
        <p v-if="restored" class="talk-restored">
          Picked up where you left off — {{ restoredAgo }}.
          <button class="link-btn" @click="discardDraft">Start over</button>
        </p>

        <button class="talk-btn" :disabled="!canSend" @click="send">
          Work out what we have
        </button>
        <p v-if="errorMessage" class="talk-error">{{ errorMessage }}</p>
      </div>

      <!-- Reading it -->
      <div v-else-if="stage === 'reading'" class="reading-stage">
        <div class="talk-spinner"></div>
        <p class="reading-text">Working through what you said…</p>
        <p class="reading-safe">You can leave the app — it'll finish either way.</p>
        <p class="reading-sub">{{ elapsedLabel }}</p>
      </div>

      <!-- What it did. NOT a confirmation — Matt, 2026-09-20: "I want my
           stream of consciousness read-through to just be interpreted, and
           I'm going to assume you got it right. I don't want any kind of
           checks." So this screen has no decision on it. It is a receipt for
           work already done, and it exists because being told what happened
           is not the same as being asked to approve it. -->
      <div v-else-if="stage === 'done'" class="review-stage">
        <!-- The Done button sits at the TOP. Matt, 2026-09-20: "the done
             button should be at the top so I don't have to scroll through it
             all if I don't want to." The list below is there to be read if he
             wants it, not waded through to get out. Sticky, so it stays
             reachable once he does start scrolling. -->
        <div class="done-bar">
          <p class="done-line">{{ doneMessage }}</p>
          <button class="done-btn" @click="$emit('close')">Done</button>
        </div>

        <p v-if="reopen && runAt" class="pile-note run-when">From {{ runWhen }}.</p>

        <!-- Matt, 2026-11-01: look over what it did, and say what it got
             wrong, "so that we can learn from our mistakes". Each row quotes
             what he said, so a misreading shows; "Not right" and the box at
             the bottom each leave a lesson the reader is given next time.
             See store/fridge/talkRuns.js. Only with a hat to keep them in. -->
        <!-- The reader's own account of how it read the walk (2026-11-30). -->
        <p v-if="report.understanding" class="understanding">{{ report.understanding }}</p>

        <!-- What needs him comes FIRST (Matt, 2026-12-20: "if I need to be
             prompted for something at the end, that needs to be at the top ...
             I should need to work through all the things that it is not sure
             about before I get to the list ... a big list of stuff at the top
             that I can't act on, and I had to scroll all the way to the bottom
             and actually interact with it"). So: what it couldn't place, what
             it may have missed, what it left alone, what it took off. Then
             the record of what it heard, which asks nothing of him. -->
        <template v-if="report.unclear.length">
          <h3 class="pile-head">Couldn't place these</h3>
          <ul class="unclear-list">
            <li v-for="(row, index) in report.unclear" :key="'u' + index">
              “{{ row.heard }}” — {{ row.why }}
            </li>
          </ul>
        </template>

        <!-- The other half of a correction: what it never heard at all. Read
             straight away and ADDED (never removes anything unless he says
             they're out of it), and kept as a lesson. -->
        <div v-if="canCorrect" class="missed-box">
          <h3 class="pile-head">Did it miss something?</h3>
          <textarea
            v-model="missedText"
            class="talk-box missed-input"
            rows="3"
            placeholder="e.g. you missed the hummus, and there are two bags of hot dog buns"
            :disabled="correcting"
          ></textarea>
          <button class="talk-btn" :disabled="correcting || !missedText.trim()" @click="saveMissed">
            {{ correcting ? 'Reading that…' : 'Add what it missed' }}
          </button>
        </div>
        <p v-if="correctionMessage" class="pile-note correction-note">{{ correctionMessage }}</p>
        <p v-if="flagError" class="talk-error">{{ flagError }}</p>

        <!-- Cards nobody mentioned that the reader had no reason to remove.
             They stay; "Gone" takes one off. (2026-11-30: the old rule removed
             all of these, and Matt put 25 of 52 back by hand.) -->
        <template v-if="report.untouched && report.untouched.length">
          <h3 class="pile-head">Left alone ({{ report.untouched.length }})</h3>
          <p class="pile-note">
            You didn't mention these and nothing you said settles it, so they
            stay as they were. Tap Gone on any that aren't there.
          </p>
          <ul class="seen-list">
            <li v-for="row in report.untouched" :key="'t' + row.id" class="seen-row removed-row">
              <span class="seen-tick" :class="{ gone: gone[row.id] }">{{ gone[row.id] ? '−' : '·' }}</span>
              <span class="seen-title">
                {{ row.title }}
                <span v-if="row.why && !gone[row.id]" class="seen-why">{{ row.why }}</span>
              </span>
              <span v-if="gone[row.id]" class="seen-left">removed</span>
              <button
                v-else-if="liveIds.has(row.id)"
                class="keep-btn"
                :disabled="removing[row.id]"
                @click="markGone(row)"
              >{{ removing[row.id] ? 'Removing…' : 'Gone' }}</button>
            </li>
          </ul>
        </template>

        <template v-if="report.removed.length">
          <h3 class="pile-head danger">Removed ({{ report.removed.length }})</h3>
          <p class="pile-note">
            {{ report.understanding ? 'These came off, each for the reason given.' : "You didn't mention these, so they're gone." }}
            Still have one? Tap We have it and it goes back exactly as it was.
          </p>
          <!-- Matt, 2026-10-18: "if I could tap one and say we have that".
               Puts the same card back — same date, same count — rather than
               waiting for next week's read-through to re-add it. -->
          <ul class="seen-list">
            <li v-for="row in report.removed" :key="row.id" class="seen-row removed-row">
              <span class="seen-tick" :class="{ gone: !kept[row.id] }">{{ kept[row.id] ? '✓' : '−' }}</span>
              <span class="seen-title">
                {{ row.title }}
                <span v-if="row.saidOutOf && !kept[row.id]" class="seen-left">you said you’re out</span>
                <span v-else-if="row.why && !kept[row.id]" class="seen-why">{{ row.why }}</span>
                <span v-if="restoreFailed[row.id]" class="seen-left fail">didn’t save — try again</span>
              </span>
              <span v-if="kept[row.id]" class="seen-left">kept</span>
              <button
                v-else-if="row.record"
                class="keep-btn"
                :disabled="restoring[row.id]"
                @click="keep(row)"
              >{{ restoring[row.id] ? 'Saving…' : 'We have it' }}</button>
            </li>
          </ul>
        </template>

        <h3 v-if="report.added.length || report.confirmed.length" class="pile-head pile-head--record">What it heard</h3>
        <p v-if="canCorrect && (report.added.length || report.confirmed.length)" class="pile-note">
          Nothing to do here unless something is wrong: tap <strong>Not right</strong> on it.
        </p>

        <template v-if="report.added.length">
          <h3 class="pile-head">Added ({{ report.added.length }})</h3>
          <ul class="seen-list">
            <li v-for="(row, i) in report.added" :key="'a' + i" class="seen-row">
              <span class="seen-tick" :class="{ gone: flagged[rowKey('added', row)] }">+</span>
              <span class="seen-title">
                {{ row.name }}<span v-if="row.quantity && row.quantity !== 1"> ×{{ row.quantity }}</span>
                <span v-if="row.why" class="seen-why">{{ row.why }}</span>
                <span v-if="row.heard || canCorrect" class="seen-heard">
                  <template v-if="row.heard">“{{ row.heard }}”</template>
                  <template v-if="row.readAs"> — heard as {{ row.readAs }}</template>
                  <template v-if="canCorrect">
                    <span v-if="flagged[rowKey('added', row)]" class="flag-done">noted, taken off</span>
                    <button v-else-if="flagging !== rowKey('added', row)" class="flag-btn" @click="startFlag('added', row)">Not right</button>
                  </template>
                </span>
                <span v-if="flagging === rowKey('added', row)" class="flag-form">
                  <span class="flag-help">It comes out of the house. What was it really? Leave it blank if it was nothing.</span>
                  <input v-model="flagText" class="flag-input" type="text" placeholder="e.g. pepper jack, one block" @keyup.enter="saveFlag('added', row)">
                  <span class="flag-actions">
                    <button class="keep-btn" :disabled="flagSaving" @click="saveFlag('added', row)">{{ flagSaving ? 'Saving…' : 'Save' }}</button>
                    <button class="link-btn" @click="flagging = ''">Cancel</button>
                  </span>
                </span>
              </span>
            </li>
          </ul>
        </template>

        <template v-if="report.confirmed.length">
          <h3 class="pile-head">Already had ({{ report.confirmed.length }})</h3>
          <ul class="seen-list">
            <li v-for="row in report.confirmed" :key="row.id" class="seen-row">
              <span class="seen-tick">✓</span>
              <span class="seen-title">
                {{ row.title }}
                <span v-if="row.why" class="seen-why">{{ row.why }}</span>
                <span v-if="row.heard || canCorrect" class="seen-heard">
                  <template v-if="row.heard">“{{ row.heard }}”</template>
                  <template v-if="canCorrect">
                    <span v-if="flagged[rowKey('confirmed', row)]" class="flag-done">noted</span>
                    <button v-else-if="flagging !== rowKey('confirmed', row)" class="flag-btn" @click="startFlag('confirmed', row)">Not right</button>
                  </template>
                </span>
                <span v-if="flagging === rowKey('confirmed', row)" class="flag-form">
                  <span class="flag-help">What did you actually mean? Anything you name here gets added.</span>
                  <input v-model="flagText" class="flag-input" type="text" placeholder="e.g. that was the pepper jack" @keyup.enter="saveFlag('confirmed', row)">
                  <span class="flag-actions">
                    <button class="keep-btn" :disabled="flagSaving" @click="saveFlag('confirmed', row)">{{ flagSaving ? 'Saving…' : 'Save' }}</button>
                    <button class="link-btn" @click="flagging = ''">Cancel</button>
                  </span>
                </span>
              </span>
              <span v-if="row.quantity" class="seen-left">now {{ row.quantity }}</span>
            </li>
          </ul>
        </template>

        <!-- Matt, 2026-09-28: "things that I definitely listed... still ended
             up on the shopping list". So the report says, food by food, what
             the list made of what he said. Live: it re-reads the fridge, so it
             settles as the writes above echo back. -->
        <template v-if="shoppingCheck.off.length || shoppingCheck.stillOn.length">
          <h3 class="pile-head">Your shopping list</h3>
          <ul class="seen-list">
            <li v-for="row in shoppingCheck.stillOn" :key="'on' + row.id" class="seen-row">
              <span class="seen-tick gone">!</span>
              <span class="seen-title">{{ row.name }}</span>
              <span class="seen-left">still on — {{ row.why }}</span>
            </li>
            <li v-for="row in shoppingCheck.off" :key="'off' + row.id" class="seen-row">
              <span class="seen-tick">✓</span>
              <span class="seen-title">{{ row.name }}</span>
              <span class="seen-left">off — you have it</span>
            </li>
          </ul>
        </template>

        <!-- His own words, exactly as sent. The check on everything above. -->
        <template v-if="savedTranscript">
          <button class="said-toggle" @click="showSaid = !showSaid">
            {{ showSaid ? '▾' : '▸' }} What I said
          </button>
          <p v-if="showSaid" class="said-text">{{ savedTranscript }}</p>
        </template>

      </div>

    </div>
  </div>
</template>

<script>
// The spoken inventory: a few minutes of "what's in the fridge", turned into
// what the house holds.
//
// WHY TYPING AND NOT RECORDING. The obvious build is a record button, audio to
// a transcription service, text back. Matt's call was the other one: the mic
// on the iOS keyboard is Apple's own dictation, it is more accurate on food
// names than anything we would send audio to, it costs nothing per use, and it
// needs no new infrastructure. The cost is that iOS stops dictating after a
// pause, so a long ramble means tapping the mic again — which is why the text
// is a real editable box he can also type into, and why the draft is saved on
// every keystroke.
//
// The endpoint, the auth and the job pipeline are the scan flow's, unchanged.

import { submitTranscript, awaitScan, ScanError } from '@/utils/fridge/scan'
import {
  buildTalkRun, storableReport, buildLesson, lessonsForReader,
  correctionReview, correctionCounts, addedTimerFor
} from '@/store/fridge/talkRuns'
import { ensureSession } from '@/firebase'
import { buildTalkReview, talkPayload, restoredTimer, cardsForReader } from '@/store/fridge/talkReview'
import { toISODate } from '@/store/schedule'
import { buildPlanReview, isPlan, planInventory, planCatalog, skipsFromRuns } from '@/store/fridge/talkPlan'
import { saveDraft, readDraft, clearDraft } from '@/utils/fridge/talkDraft'
import { rememberJob, readPendingJob, clearPendingJob } from '@/utils/fridge/pendingJob'
import { requestNotifyPermission, notifyDone } from '@/utils/fridge/notify'
import { knownFoodNames } from '@/store/fridge/vocabulary'
import { partitionStaples } from '@/store/staples'
import { normalizeFoodName } from '@/store/fridge/scanReview'

export default {
  name: 'TalkFlow',
  props: {
    householdKey: { type: String, required: true },
    // EVERY timer, pantry included — this screen decides what stays and what
    // goes, so it cannot be handed the wall's filtered view. A pantry item
    // missing from this list would be silently exempt from removal and would
    // then never leave the fridge record at all.
    timers: { type: Array, default: () => [] },
    // A kept read-through to look over again (talkRuns.js readTalkRun). Opens
    // straight on the report, with corrections still possible.
    reopen: { type: Object, default: null }
  },
  emits: ['close', 'applied'],
  data () {
    return {
      stage: 'talk',
      resuming: false,
      transcript: '',
      report: { added: [], confirmed: [], removed: [], untouched: [], unclear: [], spoken: [] },
      restored: false,
      restoredAt: null,
      savedAt: null,
      errorMessage: '',
      applied: null,
      // Removed rows put back with "We have it", by timer id.
      kept: {},
      // Left-alone rows taken off with "Gone", by timer id.
      gone: {},
      removing: {},
      restoring: {},
      restoreFailed: {},
      // The kept copy of this read-through, and the corrections made to it.
      runId: null,
      runAt: null,
      savedTranscript: '',
      showSaid: false,
      flagged: {},
      flagging: '',
      flagText: '',
      flagSaving: false,
      flagError: '',
      missedText: '',
      correcting: false,
      correctionMessage: '',
      elapsed: 0,
      ticker: null,
      placeholder: 'Okay, the fridge: there\'s a half gallon of milk, couple of eggs left maybe four, the cheddar\'s open but fine, lettuce is starting to go…'
    }
  },
  computed: {
    title () {
      if (this.reopen) return 'Last read-through'
      if (this.stage === 'done') return 'What I heard'
      return 'Say what\'s in the house'
    },
    wordCount () {
      const trimmed = this.transcript.trim()
      return trimmed ? trimmed.split(/\s+/).length : 0
    },
    canSend () {
      return this.wordCount >= 3
    },
    restoredAgo () {
      if (!this.restoredAt) return ''
      const mins = Math.round((Date.now() - this.restoredAt) / 60000)
      if (mins < 1) return 'a moment ago'
      if (mins < 60) return `${mins} min ago`
      const hours = Math.round(mins / 60)
      return `${hours}h ago`
    },
    elapsedLabel () {
      if (this.resuming) return 'picking up where it left off'
      return this.elapsed < 10
        ? 'this takes a moment'
        : `${this.elapsed}s — still going`
    },
    // A statement of what happened, not a question. Failures are said out
    // loud: a partial apply reported as a clean one sends him to the shop
    // trusting a list that is wrong.
    doneMessage () {
      if (!this.applied) return 'All set.'
      const { added, removed, failed } = this.applied
      const parts = []
      if (added) parts.push(`${added} added`)
      if (removed) parts.push(`${removed} removed`)
      // "Your shopping list knows about it" used to close every report, even
      // one whose own list below said cheddar and mozzarella were still on it
      // (2026-10-07). Point at the exceptions instead of vouching for them.
      const stillOn = this.shoppingCheck.stillOn.length
      const listNote = stillOn
        ? ` ${stillOn === 1 ? '1 thing you mentioned is' : `${stillOn} things you mentioned are`} still on the shopping list: see the end of this page.`
        : ''
      const done = parts.length
        ? `${parts.join(', ')}.${listNote}`
        : `Nothing changed.${listNote}`
      // Say it out loud. A partial apply that reports itself as a clean one
      // sends him to the shop trusting a list that is wrong.
      return failed
        ? `${done} ${failed} didn't save. Check The house before you shop.`
        : done
    },
    templates () {
      return this.$store.getters['fridge/templates']
    },
    // Corrections need somewhere to be kept: a signed-in phone, a hat, and
    // this read-through saved in it. The wall tablet has none of those.
    // "Gone" needs the card to still be on the fridge (a reopened report may
    // be about cards long since removed).
    liveIds () {
      return new Set((this.timers || []).map((timer) => timer.id))
    },

    canCorrect () {
      return Boolean(this.runId && this.$store.state.databaseTopKey)
    },
    runWhen () {
      if (!this.runAt) return ''
      return new Date(this.runAt).toLocaleString(undefined, {
        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
      })
    },

    // Every shopping-list row for a food he just mentioned, and what the list
    // made of it — the same partition the shopping list itself renders, so
    // this cannot disagree with it. A row still on the list says why: the
    // house holds some but not enough, or nothing matched it at all.
    shoppingCheck () {
      const empty = { off: [], stillOn: [] }
      if (this.stage !== 'done' || !this.report.spoken.length) return empty
      const catalog = this.$store.state.groceryCatalog || {}
      const rows = this.$store.getters.unpurchasedShoppingItems || []
      if (!rows.length) return empty

      const spoken = new Set(this.report.spoken)
      const nameOf = (row) => catalog[row.groceryId]?.name || ''
      const mentioned = (row) => spoken.has(normalizeFoodName(nameOf(row)))
      const { list, cupboard } = partitionStaples(
        rows, catalog, new Date(),
        this.$store.getters['fridge/onHandUntil'],
        this.$store.state.fridge.timers
      )

      return {
        off: cupboard.filter(mentioned).map((row) => ({ id: row.id, name: nameOf(row) })),
        stillOn: list.filter(mentioned).map((row) => ({
          id: row.id,
          name: nameOf(row),
          why: row.runningLow
            ? 'running low'
            : row.partlyOnHand
              ? `you have ${row.partlyOnHand}, need ${row.partlyShort ?? 'more'} more`
              : 'nothing in the house matched it'
        }))
      }
    },

    // Both vocabularies, not just the fridge's — see vocabulary.js. A signed-in
    // phone has the catalog; the wall tablet cannot read it at all and falls
    // back to templates alone, which is exactly what it had before.
    // The cards the review will be built against, so the reader can say which
    // card each mention is and Meal Hat never has to match names (2026-11-15).
    readerCards () {
      return cardsForReader(this.timers)
    },

    knownFoods () {
      return knownFoodNames({
        templates: this.templates,
        timers: this.$store.getters['fridge/allTimers'] || {},
        catalog: this.$store.state.groceryCatalog || {},
        shoppingList: this.$store.state.shoppingList || {}
      })
    }
  },
  mounted () {
    if (this.reopen) {
      this.runId = this.reopen.id
      this.runAt = this.reopen.at
      this.savedTranscript = this.reopen.transcript
      this.report = { untouched: [], ...this.reopen.report }
      this.applied = this.reopen.applied
      this.flagged = { ...this.reopen.flagged }
      this.kept = { ...this.reopen.kept }
      this.gone = { ...(this.reopen.gone || {}) }
      this.stage = 'done'
      return
    }

    // A read-through that was still being worked on when the app went away.
    // Collecting it is the whole reason leaving is safe: the model has already
    // finished and the answer is sitting in S3, so this usually resolves in
    // one poll. See pendingJob.js.
    const pending = readPendingJob()
    if (pending?.kind === 'talk') {
      this.resume(pending)
      return
    }

    const draft = readDraft()
    if (draft) {
      this.transcript = draft.text
      this.restored = true
      this.restoredAt = draft.at
    }
    this.$nextTick(() => this.$refs.box?.focus())
  },
  beforeUnmount () {
    if (this.ticker) clearInterval(this.ticker)
  },
  methods: {
    onType () {
      saveDraft(this.transcript)
      this.savedAt = Date.now()
      this.restored = false
    },

    discardDraft () {
      this.transcript = ''
      this.restored = false
      clearDraft()
      this.$refs.box?.focus()
    },

    // Closing mid-sentence must not throw the text away — it is the only copy
    // of a walk around the kitchen, and the draft outlives the sheet.
    tryClose () {
      if (this.stage === 'reading') return
      this.$emit('close')
    },

    // Pick up a job submitted before the app was closed, and apply it.
    async resume (pending) {
      this.stage = 'reading'
      this.resuming = true
      try {
        const user = await ensureSession()
        const idToken = user ? await user.getIdToken() : ''
        const result = await awaitScan(pending.id, { householdKey: this.householdKey, idToken })
        await this.applyResult(result)
      } catch (error) {
        // A job that has expired or failed is not recoverable, and the draft
        // is still here — so drop the pointer and put him back in the box with
        // his words rather than on an error he can do nothing about.
        clearPendingJob()
        this.errorMessage = error instanceof ScanError
          ? `${error.message} Your words are still here.`
          : 'That read-through did not finish. Your words are still here.'
        const draft = readDraft()
        if (draft) { this.transcript = draft.text; this.restored = true; this.restoredAt = draft.at }
        this.stage = 'talk'
      } finally {
        this.resuming = false
      }
    },

    async send () {
      this.errorMessage = ''
      // Asked here, with the spinner about to appear, rather than on a cold
      // screen — a permission prompt with no context in front of it is the one
      // that gets denied forever.
      requestNotifyPermission()
      this.stage = 'reading'
      this.elapsed = 0
      this.ticker = setInterval(() => { this.elapsed += 1 }, 1000)

      try {
        // Fetched per send, never held: a token lasts an hour and this screen
        // can sit open far longer than that. ensureSession() rather than
        // currentUser, because the wall tablet's anonymous session may not have
        // been established yet and a missing token reads as a rejected key.
        const user = await ensureSession()
        const idToken = user ? await user.getIdToken() : ''
        const auth = { householdKey: this.householdKey, idToken }

        // Submit and REMEMBER, in that order, before waiting on anything. The
        // answer lands in S3 whether or not this page is still alive to
        // collect it — so the id is the receipt, and it is written down before
        // there is any chance of the page going away. See pendingJob.js.
        const lessons = lessonsForReader(await this.$store.dispatch('loadTalkLessons'))
        // The whole fridge goes with it, and the reader answers card by card
        // (2026-11-30, see store/fridge/talkPlan.js). The wall tablet has no
        // catalog and no kept runs; it sends the cards alone.
        const catalog = Object.values(this.$store.state.groceryCatalog || {})
        const now = new Date()
        const jobId = await submitTranscript(this.transcript, {
          ...auth,
          lessons,
          inventory: planInventory(this.timers, catalog, now),
          catalog: planCatalog(catalog),
          skips: skipsFromRuns(await this.$store.dispatch('loadRecentTalkRuns')),
          today: toISODate(now)
        })
        rememberJob({ id: jobId, kind: 'talk' })

        const result = await awaitScan(jobId, auth)

        await this.applyResult(result)
      } catch (error) {
        this.errorMessage = error instanceof ScanError
          ? error.message
          : 'Something went wrong working that out.'
        this.stage = 'talk'
      } finally {
        clearInterval(this.ticker)
        this.ticker = null
      }
    },

    // NO CONFIRMATION STEP. Read it, apply it, say what happened. Matt was
    // explicit twice: "I don't want any kind of checks." Every row is included
    // and every unmentioned timer goes, which is what the review screen
    // defaulted to anyway — it was only ever a place to change one's mind.
    //
    // What makes that safe is not carefulness here, it is the loop: a
    // talk-through rebuilds the whole picture every week, so a wrong removal
    // costs one mention next time. The change log keeps the record either way.
    //
    // Shared by a fresh submit and by a job resumed after the app was closed,
    // so both land in exactly the same place.
    reviewOptions () {
      const catalog = Object.values(this.$store.state.groceryCatalog || {})
      return {
        // Regulars he didn't mention stay — see buildTalkReview.
        keepUnmentioned: new Set(catalog
          .filter((entry) => entry && entry.staple)
          .map((entry) => normalizeFoodName(entry.name))),
        // "Six buns" -> packages, through each food's packageSize — see inPackages.
        packageSizes: new Map(catalog
          .filter((entry) => entry && Number(entry.packageSize) > 0)
          .map((entry) => [normalizeFoodName(entry.name), Number(entry.packageSize)])),
        // "Shredded cheddar" -> the catalog's Cheddar Cheese — see asCatalogName.
        catalogNames: catalog.map((entry) => entry && entry.name).filter(Boolean)
      }
    },

    async applyResult (result) {
      const now = new Date()
      // His words, from the box or (after a resume) from the saved draft —
      // taken before the draft is cleared below.
      const words = this.transcript || readDraft()?.text || ''
      // A plan (a verdict per card) is applied as the reader gave it; an
      // older list of mentions still goes through the name matching.
      const review = isPlan(result)
        ? buildPlanReview(result, this.timers, this.templates, now, this.reviewOptions())
        : buildTalkReview(result, this.timers, this.templates, now, this.reviewOptions())
      // Each removed card's record, taken NOW — once the removals land it is
      // gone from the fridge, and "We have it" needs it to put the card back.
      const byId = new Map(this.timers.map((timer) => [timer.id, timer]))
      const removed = review.notHeard.map((row) => ({ ...row, record: restoredTimer(byId.get(row.id)) }))
      const applied = await this.$store.dispatch('fridge/applyTalk', {
        payload: talkPayload(review, now)
      })

      // Only a signed-in phone has a hat to log into; the store action checks.
      await this.$store.dispatch('recordTalkUsage', { counts: review.counts })

      this.applied = applied
      // A card folded into its twin went too, and can be put back the same way.
      const merged = review.confirmed.filter((row) => row.mergedAway && row.into)
        .map((row) => ({ id: row.id, title: row.title, why: row.why || `The same food as ${byId.get(row.into)?.title || 'another card'}.`, record: restoredTimer(byId.get(row.id)) }))
      this.report = {
        understanding: review.understanding || '',
        added: review.newItems,
        confirmed: review.confirmed.filter((row) => !row.mergedAway),
        removed: [...removed, ...merged],
        untouched: review.untouched || [],
        unclear: review.unclear,
        spoken: Object.entries(review.counts || {}).filter(([, n]) => n > 0).map(([key]) => key)
      }
      clearDraft()
      clearPendingJob()
      this.$emit('applied', applied)
      this.stage = 'done'
      this.savedTranscript = words
      this.runAt = now.toISOString()
      // Kept, so it can be looked over and corrected — see talkRuns.js. Not
      // awaited before the report shows; corrections appear once it lands.
      this.$store.dispatch('saveTalkRun', {
        run: buildTalkRun({ transcript: words, result, report: this.report, applied, now })
      }).then((id) => { this.runId = id })
      // Only fires if he is looking elsewhere — see notify.js.
      notifyDone('The house is up to date', this.doneMessage)
    },

    // "We have it": the card goes back as it was, and the zero this
    // talk-through logged for it is taken back out of the usage log.
    async keep (row) {
      if (this.restoring[row.id] || this.kept[row.id] || !row.record) return
      this.restoring = { ...this.restoring, [row.id]: true }
      this.restoreFailed = { ...this.restoreFailed, [row.id]: false }
      try {
        await this.$store.dispatch('fridge/restoreTimer', { id: row.id, record: row.record })
        this.kept = { ...this.kept, [row.id]: true }
        if (this.runId) {
          this.$store.dispatch('updateTalkRun', { id: this.runId, patch: { [`kept/${row.id}`]: true } })
        }
        // Only a signed-in phone has a usage log; the store action checks.
        await this.$store.dispatch('forgetTalkReading', { name: row.title })
      } catch (error) {
        console.error(`Failed to put ${row.title} back:`, error)
        this.restoreFailed = { ...this.restoreFailed, [row.id]: true }
      } finally {
        this.restoring = { ...this.restoring, [row.id]: false }
      }
    },

    // "Gone" on a card the reader left alone: it comes off, like the × on
    // the wall. Noted on the kept run so a reopened report shows it.
    async markGone (row) {
      if (this.removing[row.id] || this.gone[row.id]) return
      this.removing = { ...this.removing, [row.id]: true }
      try {
        await this.$store.dispatch('fridge/removeTimer', { id: row.id, source: 'talk' })
        this.gone = { ...this.gone, [row.id]: true }
        if (this.runId) {
          this.$store.dispatch('updateTalkRun', { id: this.runId, patch: { [`gone/${row.id}`]: true } })
        }
      } catch (error) {
        console.error(`Failed to remove ${row.title}:`, error)
      } finally {
        this.removing = { ...this.removing, [row.id]: false }
      }
    },

    // A Firebase-safe key for a row, stable across reopening.
    rowKey (section, row) {
      const raw = section === 'added' ? `a-${normalizeFoodName(row.name)}` : `c-${row.id}`
      return raw.replace(/[.$#[\]/\s]+/g, '-')
    },

    startFlag (section, row) {
      this.flagging = this.rowKey(section, row)
      this.flagText = ''
      this.flagError = ''
    },

    // "Not right": keep the lesson FIRST — it is the part that makes next
    // time better, and it must not depend on the re-read below succeeding.
    // A wrong Added row comes off the fridge; whatever he says it really was
    // is read and added like anything missed.
    async saveFlag (section, row) {
      if (this.flagSaving) return
      const key = this.rowKey(section, row)
      const said = this.flagText.trim()
      this.flagSaving = true
      this.flagError = ''
      try {
        await this.$store.dispatch('saveTalkLesson', {
          lesson: buildLesson({
            kind: 'wrong',
            heard: row.heard,
            readAs: section === 'added' ? (row.readAs || row.name) : row.title,
            said,
            runId: this.runId
          })
        })
      } catch (error) {
        console.error('Failed to save the correction:', error)
        this.flagError = 'That correction didn’t save. Try again.'
        this.flagSaving = false
        return
      }
      this.flagged = { ...this.flagged, [key]: true }
      this.flagging = ''
      this.flagSaving = false
      this.$store.dispatch('updateTalkRun', { id: this.runId, patch: { [`flagged/${key}`]: true } })

      if (section === 'added') {
        const timer = addedTimerFor(row, this.timers, this.runAt)
        if (timer) await this.$store.dispatch('fridge/removeTimer', { id: timer.id, source: 'talk' })
      }
      if (said) {
        // His original words ride along, so "one bag, not six" has a food to
        // attach to. The last word wins in the reader's rules.
        await this.readCorrection(row.heard ? `I said "${row.heard}". ${said}` : said)
      } else {
        this.correctionMessage = section === 'added'
          ? `Took ${row.name} off, and noted it for next time.`
          : 'Noted for next time.'
      }
    },

    async saveMissed () {
      const said = this.missedText.trim()
      if (!said || this.correcting) return
      this.flagError = ''
      try {
        await this.$store.dispatch('saveTalkLesson', {
          lesson: buildLesson({ kind: 'missed', said, runId: this.runId })
        })
      } catch (error) {
        console.error('Failed to save the correction:', error)
        this.flagError = 'That didn’t save. Try again.'
        return
      }
      this.missedText = ''
      await this.readCorrection(said)
    },

    // A few words, read the same way as a whole talk-through, and applied as
    // ADDITIONS only — see correctionReview. Folded into this report and the
    // kept copy, so reopening shows what the correction did too.
    async readCorrection (said) {
      this.correcting = true
      this.correctionMessage = ''
      try {
        const user = await ensureSession()
        const idToken = user ? await user.getIdToken() : ''
        const auth = { householdKey: this.householdKey, idToken }
        const lessons = lessonsForReader(await this.$store.dispatch('loadTalkLessons'))
        const jobId = await submitTranscript(said, { ...auth, knownFoods: this.knownFoods, lessons, cards: this.readerCards })
        const result = await awaitScan(jobId, auth)

        const now = new Date()
        const review = buildTalkReview(result, this.timers, this.templates, now, this.reviewOptions())
        const fixed = correctionReview(review)
        const byId = new Map(this.timers.map((timer) => [timer.id, timer]))
        const removed = fixed.notHeard.map((row) => ({ ...row, record: restoredTimer(byId.get(row.id)) }))
        const applied = await this.$store.dispatch('fridge/applyTalk', { payload: talkPayload(fixed, now) })
        await this.$store.dispatch('recordTalkUsage', { counts: correctionCounts(review) })

        const confirmed = fixed.confirmed.filter((row) => !row.mergedAway)
        const confirmedIds = new Set(confirmed.map((row) => row.id))
        this.report = {
          ...this.report,
          added: [...this.report.added, ...fixed.newItems],
          confirmed: [...this.report.confirmed.filter((row) => !confirmedIds.has(row.id)), ...confirmed],
          removed: [...this.report.removed, ...removed],
          unclear: [...this.report.unclear, ...fixed.unclear],
          spoken: [...new Set([...this.report.spoken, ...Object.keys(correctionCounts(review)).filter((key) => review.counts[key] > 0)])]
        }
        const total = this.applied || { added: 0, removed: 0, failed: 0 }
        this.applied = {
          added: total.added + applied.added,
          removed: total.removed + applied.removed,
          failed: total.failed + applied.failed
        }
        if (this.runId) {
          this.$store.dispatch('updateTalkRun', {
            id: this.runId,
            patch: { report: storableReport(this.report), applied: this.applied }
          })
        }
        this.$emit('applied', applied)

        const parts = []
        if (fixed.newItems.length) parts.push(`Added ${fixed.newItems.map((row) => row.name).join(', ')}.`)
        if (confirmed.length) parts.push(`Already had ${confirmed.map((row) => row.title).join(', ')}${confirmed.some((row) => row.quantity) ? ' — count updated' : ''}.`)
        if (removed.length) parts.push(`Took off ${removed.map((row) => row.title).join(', ')}.`)
        if (applied.failed) parts.push(`${applied.failed} didn't save.`)
        this.correctionMessage = parts.length
          ? `${parts.join(' ')} Noted for next time.`
          : 'Noted for next time — there was nothing in that to add.'
      } catch (error) {
        this.correctionMessage = error instanceof ScanError
          ? `Noted for next time, but it couldn’t add it: ${error.message}`
          : 'Noted for next time, but it couldn’t add it. Try again, or add it by hand.'
      } finally {
        this.correcting = false
      }
    }
  }
}
</script>

<style lang="scss" scoped>
/* Scoped, and it must stay that way — the fridge's styles live in a lazy
 * chunk and anything unscoped here would leak into every meal-hat screen.
 *
 * WHICH MEANS THE SHELL HAS TO BE REPEATED HERE. The class names are shared
 * with the scan sheet, but ScanFlow's rules are scoped to ScanFlow and do not
 * reach this component — so borrowing the markup borrowed nothing, and the
 * sheet came up as transparent, unpositioned and half off-screen, because
 * BOOTSTRAP also defines `.modal-content` and `.modal-header` and its rules
 * were the only ones landing. Only caught by opening it in a browser.
 *
 * Fridge.vue's phone rules DO reach both (they match a descendant), so the
 * bottom-sheet treatment below 900px still comes for free. */

.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  /* iOS: `100vh` is the LARGE viewport — the height the page would have if
     the browser toolbars were hidden — so a bottom-aligned sheet is measured
     against a box taller than what you can actually see, and its last rows sit
     underneath the toolbar. Matt, 2026-09-20: "the bottom edge is getting cut
     off... we need to figure out how to make sure that doesn't happen across
     all these screens." `dvh` tracks the visible area. The `vh` line stays as
     the fallback for anything that doesn't know `dvh`. */
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  background: var(--fr-scrim);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1250; /* above the bug button (1200) */
}

.modal-content {
  background: var(--fr-surface);
  border-radius: 16px;
  padding: 2rem;
  width: 90vw;
  max-width: 440px;
  max-height: 85vh;
  overflow-y: auto;
  border: 1px solid var(--fr-line);
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1.5rem;

  h2 {
    font-size: 1.5rem;
    font-weight: 600;
    color: var(--fr-text);
  }

  .close-btn {
    background: none;
    border: 0;
    color: var(--fr-text);
    font-size: 2rem;
    cursor: pointer;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;

    &:hover {
      background: var(--fr-field);
    }
  }
}

.talk-stage {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.talk-hint {
  color: var(--fr-muted);
  line-height: 1.45;
}

.talk-mic {
  color: var(--fr-muted);
  font-size: 0.9rem;
  margin: 0;
}

.talk-box {
  width: 100%;
  background: var(--fr-field);
  border: 1px solid var(--fr-line);
  border-radius: 10px;
  color: var(--fr-text);
  padding: 0.85rem;
  font-family: inherit;
  /* 16px or more, or iOS zooms the whole page on focus and the sheet jumps. */
  font-size: 1rem;
  line-height: 1.5;
  resize: vertical;

  &::placeholder {
    color: var(--fr-faint);
  }

  &:focus {
    outline: none;
    border-color: var(--fr-accent);
  }
}

.talk-meta {
  display: flex;
  justify-content: space-between;
  font-size: 0.8rem;
  color: var(--fr-faint);
}

.talk-saved {
  color: var(--fr-accent);
}

.talk-restored {
  font-size: 0.85rem;
  color: var(--fr-muted);
  margin: 0;
}

.link-btn {
  background: none;
  border: 0;
  color: var(--fr-accent);
  text-decoration: underline;
  cursor: pointer;
  padding: 0;
  font: inherit;
}

.talk-btn {
  padding: 1.1rem;
  background: var(--fr-accent);
  color: #fff;
  border: 0;
  border-radius: 8px;
  font-size: 1.05rem;
  font-weight: 500;
  cursor: pointer;

  &:disabled {
    background: var(--fr-field);
    color: var(--fr-faint);
    /* An outline, or on the phone's white sheet a disabled button is a pale
       word floating in nothing rather than a control waiting to be usable. */
    box-shadow: inset 0 0 0 1px var(--fr-line);
    cursor: default;
  }
}

.talk-error {
  color: var(--fr-danger);
  margin: 0;
}

.reading-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 2rem 0;
  text-align: center;
}

.talk-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--fr-line);
  border-top-color: var(--fr-accent);
  border-radius: 50%;
  animation: talk-spin 1s linear infinite;
}

@keyframes talk-spin {
  to {
    transform: rotate(360deg);
  }
}

.reading-text {
  color: var(--fr-text);
  margin: 0;
}

.reading-sub {
  color: var(--fr-faint);
  font-size: 0.85rem;
  margin: 0;
}

.done-bar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  /* The sheet scrolls under this, so it needs its own background or the list
     shows through the gap between rows. */
  background: var(--fr-surface);
  padding: 0 0 0.75rem;
  margin-bottom: 0.25rem;
  border-bottom: 1px solid var(--fr-line);

  .done-line {
    flex: 1;
    color: var(--fr-text);
    font-size: 1rem;
    line-height: 1.4;
    margin: 0;
  }

  .done-btn {
    flex: none;
    padding: 0.7rem 1.4rem;
    background: var(--fr-accent);
    color: #fff;
    border: 0;
    border-radius: 8px;
    font-size: 1rem;
    cursor: pointer;
  }
}

.pile-head {
  font-size: 1rem;
  font-weight: 600;
  color: var(--fr-text);
  margin: 1.25rem 0 0.5rem;

  &.danger {
    color: var(--fr-danger);
  }
}

.pile-head--record {
  margin-top: 2rem;
  padding-top: 1rem;
  border-top: 1px solid var(--fr-line, #e5e7eb);
}

.pile-note {
  font-size: 0.85rem;
  color: var(--fr-faint);
  margin: 0 0 0.75rem;
  line-height: 1.4;
}

.seen-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.seen-row {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  padding: 0.35rem 0;
  border-bottom: 1px solid var(--fr-line);
}

.seen-tick {
  color: var(--fr-accent);
  width: 1rem;
  flex: none;

  &.gone {
    color: var(--fr-danger);
  }
}

.seen-title {
  flex: 1;
  color: var(--fr-text);
}

.seen-left {
  font-size: 0.8rem;
  color: var(--fr-faint);
}

.removed-row {
  align-items: center;

  // The button must never be pushed off a 402px phone by a long name.
  .seen-title {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .seen-title .seen-left {
    display: block;

    &.fail {
      color: var(--fr-danger);
    }
  }
}

.keep-btn {
  flex: none;
  background: transparent;
  color: var(--fr-accent);
  border: 1px solid var(--fr-accent);
  border-radius: 6px;
  padding: 0.3rem 0.6rem;
  font-size: 0.85rem;
  font-family: inherit;
  white-space: nowrap;
  cursor: pointer;

  &:disabled {
    opacity: 0.6;
  }
}

.review-row {
  padding: 0.75rem 0;
  border-bottom: 1px solid var(--fr-line);

  &.excluded {
    opacity: 0.45;
  }
}

.review-top {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.review-check {
  width: 22px;
  height: 22px;
  flex: none;
  accent-color: var(--fr-accent);
}

.review-name {
  flex: 1;
  background: var(--fr-field);
  border: 1px solid var(--fr-line);
  border-radius: 6px;
  color: var(--fr-text);
  padding: 0.45rem 0.6rem;
  font-size: 1rem;
  font-family: inherit;
}

.review-heard {
  margin: 0.4rem 0 0 2.2rem;
  font-size: 0.85rem;
  font-style: italic;
  color: var(--fr-faint);
  line-height: 1.35;
}

.review-renamed {
  margin: 0.3rem 0 0 2.2rem;
  font-size: 0.8rem;
  color: var(--fr-warn);
}

.review-bottom {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin: 0.5rem 0 0 2.2rem;
  flex-wrap: wrap;
}

.days-chip {
  padding: 0.3rem 0.65rem;
  background: var(--fr-accent);
  border-radius: 999px;
  color: #fff;
  font-size: 0.85rem;
}

.days-source {
  font-size: 0.75rem;
  color: var(--fr-faint);
}

.qty-label {
  font-size: 0.85rem;
  color: var(--fr-muted);
}

.pantry-chip {
  font-size: 0.72rem;
  color: var(--fr-faint);
  border: 1px solid var(--fr-line);
  border-radius: 999px;
  padding: 0.1rem 0.5rem;
}

.gone-row {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--fr-line);
}

.gone-body {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  flex: 1;
}

.gone-title {
  color: var(--fr-text);
}

.gone-meta {
  font-size: 0.78rem;
  color: var(--fr-faint);
}

.understanding {
  font-size: 0.95rem;
  line-height: 1.45;
  color: var(--fr-text);
  margin: 0 0 0.9rem;
}

.seen-why {
  display: block;
  font-size: 0.8rem;
  color: var(--fr-muted);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.seen-heard {
  display: block;
  font-size: 0.8rem;
  font-style: italic;
  color: var(--fr-faint);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.flag-btn {
  background: none;
  border: 0;
  padding: 0 0 0 0.35rem;
  font: inherit;
  font-style: normal;
  color: var(--fr-accent);
  text-decoration: underline;
  cursor: pointer;
}

.flag-done {
  font-style: normal;
  padding-left: 0.35rem;
}

.flag-form {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin-top: 0.4rem;
}

.flag-help {
  font-size: 0.8rem;
  color: var(--fr-muted);
}

.flag-input {
  width: 100%;
  min-width: 0;
  background: var(--fr-field);
  border: 1px solid var(--fr-line);
  border-radius: 6px;
  color: var(--fr-text);
  padding: 0.45rem 0.6rem;
  /* 16px or iOS zooms the page on focus. */
  font-size: 1rem;
  font-family: inherit;
}

.flag-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.seen-title {
  min-width: 0;
}

.missed-box {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 1.25rem;
}

.missed-input {
  min-height: 0;
}

.correction-note {
  margin-top: 0.5rem;
}

.run-when {
  margin-top: 0.5rem;
}

.said-toggle {
  display: block;
  margin-top: 1.25rem;
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  color: var(--fr-accent);
  cursor: pointer;
}

.said-text {
  margin: 0.5rem 0 1rem;
  white-space: pre-wrap;
  font-size: 0.9rem;
  color: var(--fr-muted);
  line-height: 1.5;
}

.unclear-list {
  margin: 0;
  padding-left: 1.1rem;
  color: var(--fr-faint);
  font-size: 0.85rem;
  line-height: 1.5;
}

.review-actions {
  display: flex;
  gap: 0.75rem;
  margin-top: 1.5rem;
}

.cancel-btn,
.confirm-btn {
  flex: 1;
  padding: 0.9rem;
  border-radius: 8px;
  font-size: 1rem;
  border: 0;
  cursor: pointer;
}

.cancel-btn {
  background: var(--fr-line);
  color: var(--fr-text);
}

.confirm-btn {
  background: var(--fr-accent);
  color: #fff;

  &:disabled {
    background: var(--fr-field);
    color: var(--fr-faint);
    /* An outline, or on the phone's white sheet a disabled button is a pale
       word floating in nothing rather than a control waiting to be usable. */
    box-shadow: inset 0 0 0 1px var(--fr-line);
    cursor: default;
  }
}

.done-stage {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1rem 0;
  text-align: center;
}

.done-text {
  color: var(--fr-text);
  margin: 0;
  line-height: 1.5;
}
</style>
