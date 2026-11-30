<template>
  <!-- `phone` is the only surface now (the kitchen wall display was retired
       2026-11-30); the class stays because the sheets' styles hang off it. -->
  <div class="fridge-app phone">
    <!-- Not connected: no fridge key, or the database refused ours. Said out
         loud, with a way to fix it, rather than shown as an empty fridge. -->
    <div v-if="notConnected" class="not-connected">
      <div class="not-connected-title">THE FRIDGE ISN'T CONNECTED</div>
      <div class="not-connected-text">{{ notConnectedReason }}</div>
      <!-- Recovery without needing anyone to hand over the secret again:
           paste the setup link (or just the key) from any device that has it. -->
      <form class="reconnect" @submit.prevent="reconnect">
        <input
          v-model="pastedKey"
          type="text"
          class="reconnect-input"
          placeholder="Paste the setup link here"
          autocomplete="off"
          spellcheck="false"
        >
        <button type="submit" class="reconnect-btn" :disabled="!pastedKeyValid">Reconnect</button>
      </form>
      <p v-if="pastedKey && !pastedKeyValid" class="reconnect-hint">
        That doesn't have a key in it — paste the whole link, the one containing
        <code>?k=…</code>
      </p>
    </div>

    <div v-else-if="awaitingHatKey" class="loading">
      <div class="loading-text">Finding your fridge...</div>
    </div>

    <div v-else-if="loading && timers.length === 0" class="loading">
      <div class="loading-text">Loading the fridge...</div>
    </div>

    <div v-else-if="error" class="error">
      <div class="error-text">{{ error }}</div>
      <button class="retry-btn" @click="connect">Retry Connection</button>
    </div>

    <PhoneView
      v-else
      :just-added="justAdded"
      :idea="ideaShown"
      @talk="talkRun = null; showTalk = true"
      @reopen-talk="talkRun = $event; showTalk = true"
      @scan="showScan = true"
      @add="showAddForm = true"
      @history="showHistory = true"
    />

    <AddTimerModal
      v-if="showAddForm"
      @close="showAddForm = false"
      @add-timer="addTimer"
    />

    <ScanFlow
      v-if="showScan"
      :household-key="fridgeKey"
      :timers="timers"
      @close="showScan = false"
      @confirm="confirmScan"
    />

    <!-- The spoken inventory. Gets ALL cards, pantry included: this is the
         screen that decides what stays and what goes. -->
    <TalkFlow
      v-if="showTalk"
      :household-key="fridgeKey"
      :timers="allTimers"
      :reopen="talkRun"
      @close="showTalk = false; talkRun = null"
      @applied="onTalkApplied"
    />

    <!-- The change log. Read-only; it answers "where did that come from?" -->
    <HistorySheet v-if="showHistory" @close="showHistory = false" />

  </div>
</template>

<script>
import AddTimerModal from './fridge/AddTimerModal.vue';
import ScanFlow from './fridge/ScanFlow.vue';
import TalkFlow from './fridge/TalkFlow.vue';
import PhoneView from './fridge/PhoneView.vue';
import HistorySheet from './fridge/HistorySheet.vue';
import { adoptFridgeKey, extractKey, storeFridgeKey, urlWithKey } from '@/utils/fridge/fridgeKey';
import { ideaDay, ideaToShow } from '@/store/fridge/idea';
import { resolveIdeaFlag } from '@/utils/fridge/idea';

export default {
  name: 'Fridge',
  components: {
    AddTimerModal,
    ScanFlow,
    TalkFlow,
    PhoneView,
    HistorySheet
  },
  data () {
    return {
      showAddForm: false,
      showScan: false,
      showTalk: false,
      // A kept read-through being looked over again — see talkRuns.js.
      talkRun: null,
      showHistory: false,
      missingKey: false,
      // Today's idea: whether this device shows it at all (resolveIdeaFlag).
      ideaOn: false,
      // Ticks every five minutes, so the idea's day turns over on a screen
      // left open.
      clock: Date.now(),
      justAdded: '',
      pastedKey: '',
      // Once per visit. The watcher below fires whenever either side's
      // subscription updates, and re-running the merge on every snapshot would
      // write the catalog repeatedly for no gain.
      reconciled: false
    };
  },
  computed: {
    fridgeKey () {
      return this.$store.state.fridge.fridgeKey;
    },
    timers () {
      // Pantry stores are tracked but not listed on the screen — see the
      // `displayTimers` getter.
      return this.$store.getters['fridge/displayTimers'];
    },
    allTimers () {
      return this.$store.getters['fridge/allTimers'];
    },
    loading () {
      return this.$store.state.fridge.loading;
    },
    // { day, idea, today } or null.
    ideaShown () {
      if (!this.ideaOn) return null;
      return ideaToShow(this.$store.state.fridge.ideas, ideaDay(new Date(this.clock)));
    },
    // The timers and the ideas have both arrived, so "there is no idea for
    // today" is known and not just not-loaded-yet.
    ideaReady () {
      return this.ideaOn && !this.loading && !this.notConnected &&
        this.$store.state.fridge.ideasLoaded;
    },
    error () {
      const error = this.$store.state.fridge.error;
      return error === 'unauthorized' || error === 'unknown' ? null : error;
    },
    // Signed in, no key in the URL, and the hat's pointer hasn't reported
    // yet. That is a moment to wait through, not a failure: the pointer is a
    // Firebase subscription and always lands AFTER mount on a cold load.
    awaitingHatKey () {
      return this.missingKey &&
        Boolean(this.$store.state.databaseTopKey) &&
        !this.$store.state.fridgeKeyLoaded;
    },
    notConnected () {
      const error = this.$store.state.fridge.error;
      return (this.missingKey && !this.awaitingHatKey) ||
        error === 'unauthorized' || error === 'unknown';
    },
    // Say which of the three it actually is. The old copy claimed "no key"
    // even when the key was present and the database had refused it, which
    // sent you looking for the wrong problem. "Unknown" is the typo case: a
    // well-formed key that names no fridge, which used to render as an empty
    // fridge and say nothing.
    notConnectedReason () {
      if (this.missingKey) return 'This device has no fridge key yet.';
      if (this.$store.state.fridge.error === 'unknown') {
        return 'No fridge has the key in this link — there is probably a typo in it.';
      }
      return 'The fridge key on this device was refused. It may have been replaced.';
    },
    pastedKeyValid () {
      return Boolean(extractKey(this.pastedKey));
    },
    // Both halves loaded, and a signed-in user to do the writing. A device
    // holding only the fridge key is a member of no hat and cannot read or
    // write the catalog, so it never satisfies this.
    canReconcile () {
      return Boolean(
        this.$store.state.databaseTopKey &&
        Object.keys(this.$store.state.groceryCatalog || {}).length &&
        Object.keys(this.$store.state.fridge.templates || {}).length
      );
    }
  },
  watch: {
    ideaReady: {
      immediate: true,
      handler () {
        this.askForIdea();
      }
    },
    // The hat's pointer landing after mount is the NORMAL cold-load order.
    // connect() ran once already and found nothing; run it again now.
    '$store.state.fridgeKeyForHat' (key) {
      if (key && this.missingKey) this.connect();
    },
    // Runs once, when both sides have actually arrived — not on a timer and
    // not on mount. Both are async subscriptions and either can land second;
    // reconciling against a half-loaded catalog would read every food as new.
    canReconcile: {
      immediate: true,
      handler (ready) {
        if (!ready || this.reconciled) return;
        this.reconciled = true;
        this.$store.dispatch('fridge/reconcileCatalog');
      }
    }
  },
  mounted () {
    this.ideaOn = resolveIdeaFlag();
    this.connect();
    this.clockTick = setInterval(() => {
      this.clock = Date.now();
      this.askForIdea();
    }, 5 * 60 * 1000);
  },
  beforeUnmount () {
    clearInterval(this.clockTick);
    clearTimeout(this.justAddedTimer);
  },
  methods: {
    // Ask for today's idea if there isn't one. The store decides whether
    // that is needed (shouldAskForIdea) and the endpoint keeps it to one a
    // day, so calling this often is free.
    askForIdea () {
      if (this.ideaReady) this.$store.dispatch('fridge/ensureIdea');
    },
    // Two doors to the same fridge. A device can arrive holding the key in
    // its URL (`?k=`); a signed-in phone has no key in the address bar and
    // looks up the hat's pointer instead, so the secret never has to be
    // pasted onto a device that is already authenticated.
    connect () {
      const fromUrl = adoptFridgeKey();
      const key = fromUrl || this.$store.state.fridgeKeyForHat;
      if (key) {
        // A key from the address bar or storage was typed by someone at some
        // point, so it is verified; the hat's own pointer is not.
        this.$store.dispatch('fridge/subscribe', { key, verify: Boolean(fromUrl) });
        this.missingKey = false;
      } else {
        this.missingKey = true;
      }
    },
    // A full reload rather than re-dispatching: it re-runs adoptFridgeKey,
    // which puts the key in the address bar, and clears any half-built state
    // from the failed attempt. The hash is carried explicitly — assigning to
    // location.search alone would drop the route.
    adoptKey (key) {
      storeFridgeKey(key);
      window.location.href = urlWithKey(key, window.location);
    },
    addTimer (timerData) {
      this.$store.dispatch('fridge/addTimer', {
        title: timerData.title,
        expiryDate: timerData.expiryDate,
        source: 'hand'
      });
      this.showAddForm = false;
      this.noteAdded(`Added ${timerData.title}`);
    },
    reconnect () {
      const key = extractKey(this.pastedKey);
      if (!key) return;
      this.adoptKey(key);
    },
    // A write says so out loud.
    noteAdded (message) {
      this.justAdded = message;
      clearTimeout(this.justAddedTimer);
      this.justAddedTimer = setTimeout(() => { this.justAdded = ''; }, 8000);
    },
    // The talk flow does its own writing (fridge/applyTalk), because it is one
    // agreed plan rather than a pile of separate decisions. This only reports.
    onTalkApplied ({ added, removed }) {
      const parts = [];
      if (added) parts.push(`Added ${added}`);
      if (removed) parts.push(`removed ${removed}`);
      if (parts.length) this.noteAdded(parts.join(', '));
    },
    // The scan applies itself the moment it lands — there is no confirm step
    // any more — so this just writes what it was handed and leaves the sheet
    // open on its report.
    async confirmScan ({ timers, templates, purchases = [] }) {
      for (const timer of timers) {
        // Tops up the food's existing card when there is one.
        await this.$store.dispatch('fridge/addOrTopUpTimer', { ...timer, source: 'scan' });
      }
      // What was bought and how many, so the house's usage rates can be
      // measured across a shop instead of stopping at it (store/usage.js).
      await this.$store.dispatch('recordReceiptUsage', { purchases });
      // Each confirmed food teaches a template — the same learning loop a
      // hand-typed add runs.
      for (const template of templates) {
        await this.$store.dispatch('fridge/saveTemplate', { ...template, source: 'scan' });
      }
      this.noteAdded(`Added ${timers.length} food${timers.length === 1 ? '' : 's'}`);
    },
    async confirmReconcile ({ timers, templates, removeIds }) {
      this.showScan = false;
      for (const timer of timers) {
        await this.$store.dispatch('fridge/addTimer', { ...timer, source: 'fridge' });
      }
      for (const template of templates) {
        await this.$store.dispatch('fridge/saveTemplate', { ...template, source: 'fridge' });
      }
      // Removals are only ever the ones deliberately ticked — see
      // buildReconcile for why absence from a photo is never enough.
      for (const id of removeIds) {
        await this.$store.dispatch('fridge/removeTimer', { id, source: 'fridge' });
      }
      const parts = [];
      if (timers.length) parts.push(`added ${timers.length}`);
      if (removeIds.length) parts.push(`removed ${removeIds.length}`);
      this.noteAdded(parts.length ? `Fridge updated — ${parts.join(', ')}` : 'Nothing changed');
    }
  }
};
</script>

<style lang="scss">
/* Deliberately NOT scoped, and deliberately narrow.
 *
 * This is a lazy-loaded route, so everything here lands in the fridge chunk
 * and no meal-hat screen pays for it. What it may not do is leak: everything
 * is nested under `.fridge-app`, and class names used here must not be ones
 * the rest of the app uses (an unscoped rule under a layout class captures
 * anything that layout comes to contain - the house Header's `.build-stamp`
 * was once stretched over the whole page by a rule of the same name here).
 */
@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;700&display=swap");

/* THE SHEETS ARE THEMED BY TOKEN.
 *
 * Add by hand, the talk-through, the receipt scan and the change log all say
 * `var(--fr-surface)` and friends rather than naming colours. There were two
 * palettes while the kitchen wall display existed (black, Roboto Serif); it
 * was retired on 2026-11-30 and this is the one that is left: a meal-hat page.
 * Mulish, the house green, Bootstrap's body colour on white. */
.fridge-app {
  --fr-bg: #fff;
  --fr-surface: #fff;
  --fr-text: #212529;
  --fr-muted: #6c757d;
  --fr-faint: #adb5bd;
  --fr-line: #dee2e6;
  --fr-field: #f8f9fa;
  --fr-accent: #408558;
  --fr-danger: #f8333c;
  --fr-warn: #b06a00;
  /* Behind a sheet: light enough over a white page that the sheet has an edge. */
  --fr-scrim: rgba(33, 37, 41, 0.5);
  --fr-font: "Mulish", sans-serif;
  --fr-mono: "IBM Plex Mono", monospace;

  width: 100%;
  background: #fff;
  color: var(--fr-text);
  font-family: var(--fr-font);

  .loading, .error, .not-connected {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    /* 100vh is the LARGE viewport on iOS; dvh is what can be seen. */
    min-height: 70vh;
    min-height: 70dvh;
    text-align: center;
    padding: 2rem 1.25rem;
  }

  .loading-text, .error-text {
    font-size: 1.25rem;
    margin-bottom: 1.5rem;
    color: var(--fr-muted);
  }

  .not-connected {
    .not-connected-title {
      font-size: 1.5rem;
      font-weight: 700;
      color: var(--fr-danger);
      margin-bottom: 1rem;
    }

    .not-connected-text {
      font-size: 1.1rem;
      color: var(--fr-muted);
      max-width: 32rem;
    }

    code {
      font-family: var(--fr-mono);
    }

    .reconnect {
      display: flex;
      gap: 0.75rem;
      margin-top: 1.5rem;
      width: 100%;
      max-width: 30rem;
      flex-wrap: wrap;
      justify-content: center;
    }

    .reconnect-input {
      flex: 1 1 16rem;
      min-width: 0;
      padding: 0.75rem 1rem;
      background: var(--fr-field);
      border: 1px solid var(--fr-line);
      border-radius: 8px;
      color: var(--fr-text);
      font-family: inherit;
      font-size: 1rem;

      &:focus {
        outline: none;
        border-color: var(--fr-accent);
      }
    }

    .reconnect-btn {
      padding: 0.75rem 1.5rem;
      background: var(--fr-accent);
      border: none;
      border-radius: 8px;
      color: #fff;
      font-family: inherit;
      font-size: 1rem;
      font-weight: 600;
      cursor: pointer;

      &:disabled {
        opacity: 0.4;
        cursor: not-allowed;
      }
    }

    .reconnect-hint {
      margin-top: 0.75rem;
      font-size: 0.95rem;
      color: var(--fr-muted);
    }
  }

  .retry-btn {
    padding: 0.75rem 1.5rem;
    background: var(--fr-accent);
    border: none;
    border-radius: 8px;
    color: #fff;
    font-size: 1rem;
    font-weight: 600;
    cursor: pointer;
  }

  /* On a phone every sheet is a bottom sheet: full width, its own scroll,
   * room at the bottom for the home indicator. Bug report, 2026-09-11:
   * "Everything looks really weird and cramped along the edges" - each was a
   * 90vw box centred in the viewport, and the add-by-hand one was taller than
   * the screen. (0,3,0) on purpose: heavier than the components' own scoped
   * (0,2,0) rules, so this wins without touching them. Wider screens keep
   * the centred box. */
  @media (max-width: 899px) {
    .modal-overlay {
      align-items: flex-end;
    }

    .modal-overlay .modal-content {
      width: 100%;
      max-width: none;
      /* Bootstrap's reboot gives a .modal-content a margin; a sheet sits
         flush with the edges and the bottom of the screen. */
      margin: 0;
      max-height: 92vh;
      max-height: 92dvh;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      border-radius: 20px 20px 0 0;
      border-width: 1px 0 0;
      padding: 1.25rem 1.25rem calc(1.5rem + env(safe-area-inset-bottom));
    }

    .modal-overlay .modal-header {
      margin-bottom: 1.25rem;
    }
  }
}
</style>
