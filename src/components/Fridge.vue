<template>
  <!-- The house: what is in it, and the ways to tell Meal Hat. Signed in only
       since 2.7.0 (2026-12-16): the wall tablet no longer shows the fridge
       (Matt: "I don't need to be able to see what's in the fridge. I'll just
       trust that the app is tracking it"), so the kiosk key in the address,
       the pairing code and the black wall went with it. -->
  <div class="fridge-app phone">
    <div v-if="missingKey || (loading && allTimers.length === 0 && !error)" class="loading">
      <div class="loading-text">Opening the house…</div>
    </div>

    <div v-else-if="error" class="house-problem">
      <Header headerText="The house" />
      <div class="rv-body">
        <p class="rv-problem" role="alert">{{ problem }}</p>
        <button type="button" class="rv-pill" @click="connect">Try again</button>
      </div>
    </div>

    <PhoneView
      v-else
      :just-added="justAdded"
      @talk="talkRun = null; showTalk = true"
      @reopen-talk="talkRun = $event; showTalk = true"
      @scan="showScan = true"
      @add="showAddForm = true"
      @history="showHistory = true"
    />

    <AddTimerModal
      v-if="showAddForm"
      @close="showAddForm = false"
      @add-food="addFood"
    />

    <ScanFlow
      v-if="showScan"
      :household-key="fridgeKey"
      :timers="timers"
      @close="showScan = false"
      @confirm="confirmScan"
    />

    <!-- The spoken inventory. Gets ALL timers, pantry included: this is the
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
import Header from '@/components/Header.vue';

export default {
  name: 'Fridge',
  components: { AddTimerModal, ScanFlow, TalkFlow, PhoneView, HistorySheet, Header },
  data () {
    return {
      showAddForm: false,
      showScan: false,
      showTalk: false,
      // A kept read-through being looked over again — see talkRuns.js.
      talkRun: null,
      showHistory: false,
      missingKey: false,
      justAdded: '',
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
    // Pantry stores left out (`displayTimers`); the receipt reader wants the
    // cards a shop could top up.
    timers () {
      return this.$store.getters['fridge/displayTimers'];
    },
    allTimers () {
      return this.$store.getters['fridge/allTimers'];
    },
    loading () {
      return this.$store.state.fridge.loading;
    },
    error () {
      return this.$store.state.fridge.error;
    },
    // No key yet: the hat's pointer lands after mount on a cold load, and a
    // household without one has it made by the store. Both are a wait.
    problem () {
      return "Couldn't open the house just now. Check the connection and try again.";
    },
    // Both halves loaded, and a signed-in user to do the writing.
    canReconcile () {
      return Boolean(
        this.$store.state.databaseTopKey &&
        Object.keys(this.$store.state.groceryCatalog || {}).length &&
        Object.keys(this.$store.state.fridge.templates || {}).length
      );
    }
  },
  watch: {
    // The hat's pointer landing after mount is the NORMAL cold-load order.
    '$store.state.fridgeKeyForHat' (key) {
      if (key && this.missingKey) this.connect();
    },
    // Runs once, when both sides have actually arrived. Either can land
    // second; reconciling against a half-loaded catalog reads every food as new.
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
    this.connect();
  },
  beforeUnmount () {
    clearTimeout(this.justAddedTimer);
  },
  methods: {
    connect () {
      const key = this.$store.state.fridgeKeyForHat;
      if (key) {
        this.$store.dispatch('fridge/subscribe', { key, verify: false });
        this.missingKey = false;
      } else {
        this.missingKey = true;
      }
    },
    // "Add something" (fridge/AddTimerModal.vue, store/fridge/handAdd.js): a
    // food that already has a card is topped up, the same as a receipt line,
    // so a hand add never makes a second card.
    addFood ({ timer, plan }) {
      this.$store.dispatch('fridge/addOrTopUpTimer', { ...timer, source: 'hand' });
      this.showAddForm = false;
      this.noteAdded(plan.existing ? `More ${plan.title}` : plan.title);
    },
    noteAdded (message) {
      this.justAdded = message;
      clearTimeout(this.justAddedTimer);
      this.justAddedTimer = setTimeout(() => { this.justAdded = ''; }, 8000);
    },
    // The talk flow does its own writing (fridge/applyTalk). This only reports.
    onTalkApplied ({ added, removed }) {
      const parts = [];
      if (added) parts.push(`${added} added`);
      if (removed) parts.push(`${removed} gone`);
      if (parts.length) this.noteAdded(parts.join(', '));
    },
    // The scan applies itself the moment it lands, so this just writes what
    // it was handed and leaves the sheet open on its report.
    async confirmScan ({ timers, templates, purchases = [] }) {
      for (const timer of timers) {
        // Tops up the food's existing card when there is one.
        await this.$store.dispatch('fridge/addOrTopUpTimer', { ...timer, source: 'scan' });
      }
      // What was bought and how many, so the house's usage rates can be
      // measured across a shop instead of stopping at it (store/usage.js).
      await this.$store.dispatch('recordReceiptUsage', { purchases });
      for (const template of templates) {
        await this.$store.dispatch('fridge/saveTemplate', { ...template, source: 'scan' });
      }
      this.noteAdded(`${timers.length} thing${timers.length === 1 ? '' : 's'} from the receipt`);
    }
  }
};
</script>

<style lang="scss">
/* Deliberately NOT scoped, and deliberately narrow: everything is nested under
 * `.fridge-app` (a lazy chunk, so no other screen pays for it). Class names
 * used here must not be ones the rest of the app uses: an unscoped rule nested
 * under a layout class captures anything that layout comes to contain (the
 * 2026-09-20 build-stamp overlay; tests/unit/fridge/styles-do-not-leak.spec.js).
 *
 * The sheets (add something, the read-out, the receipt, what's changed) are
 * themed by these tokens. Until 2.7.0 they had a second, black set for the
 * wall tablet. */
.fridge-app {
  --fr-bg: #fff;
  --fr-surface: #fff;
  --fr-text: #212529;
  --fr-muted: #6c757d;
  --fr-faint: #adb5bd;
  --fr-line: #dee2e6;
  --fr-field: #f8f9fa;
  --fr-accent: #274c77;
  --fr-danger: #b02a37;
  --fr-warn: #8a5a12;
  --fr-scrim: rgba(33, 37, 41, 0.5);
  --fr-font: "Mulish", sans-serif;
  --fr-mono: "IBM Plex Mono", monospace;

  width: 100%;
  background: #fff;
  color: var(--fr-text);
  font-family: var(--fr-font);

  .loading {
    display: flex;
    align-items: center;
    justify-content: center;
    /* 100vh is the large viewport on iOS; dvh is what can be seen. */
    height: 100vh;
    height: 100dvh;
    color: var(--fr-muted);
  }

  /* The phone's sheets (add by hand, scan, what's changed). Bug report,
   * 2026-09-11: "Everything looks really weird and cramped along the
   * edges." Each sheet was a 90vw box centred in the viewport with 2rem of
   * padding: on a 402px phone that left 297px for content, and the add-by-
   * hand box, which had no height cap, was taller than the screen and got
   * centred right off the top of it — its header and close button out of
   * reach. Below the wall's width (viewMode.js: 900px) every sheet is a
   * bottom sheet instead: full width, its own scroll, room at the bottom for
   * the home indicator. (0,3,0) on purpose: heavier than the components'
   * own scoped (0,2,0) rules, so this wins without touching them — and the
   * wall, above 900px, never sees any of it. */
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
