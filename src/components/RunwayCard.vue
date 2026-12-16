<template>
  <!-- How long before the next shop. One glance: the dinners the house can
       make, the day to shop by, and what a quick stop would unlock. -->
  <section v-if="result" class="runway card text-start mb-3" :class="`runway--${tone}`" data-testid="runway">
    <button type="button" class="runway__head" :aria-expanded="open ? 'true' : 'false'" @click="open = !open">
      <span class="runway__count">{{ result.dinners.length }}</span>
      <span class="runway__words">
        <span class="runway__headline">{{ words.headline }}</span>
        <span class="runway__shop">{{ words.shop }}</span>
        <span v-if="words.sooner" class="runway__sooner">{{ words.sooner }}</span>
      </span>
      <i class="bi" :class="open ? 'bi-chevron-up' : 'bi-chevron-down'" aria-hidden="true"/>
    </button>
    <div v-if="open" class="runway__more">
      <template v-if="result.dinners.length">
        <h3 class="runway__label">Can be made from the house</h3>
        <ul class="runway__list">
          <li v-for="dinner in result.dinners" :key="dinner.mealId">{{ dinner.name }}<span v-if="dinner.inPool" class="runway__tag">planned</span></li>
        </ul>
      </template>
      <template v-if="result.short.length">
        <h3 class="runway__label">One thing short</h3>
        <ul class="runway__list">
          <li v-for="item in result.short" :key="item.mealId">{{ item.name }}<span class="runway__need">needs {{ item.missing.toLowerCase() }}</span></li>
        </ul>
      </template>
      <template v-if="result.runningOut.length">
        <h3 class="runway__label">Regulars running out</h3>
        <ul class="runway__list">
          <li v-for="item in result.runningOut" :key="item.name">{{ item.name }}<span class="runway__need">{{ item.days <= 0 ? 'now' : item.days === 1 ? 'tomorrow' : `in ${item.days} days` }}</span></li>
        </ul>
      </template>
      <p class="runway__note">Counted from what the fridge says is in the house. A food nobody has read out or scanned is not counted.</p>
    </div>
  </section>
</template>

<script>
// Matt, 2026-12-16: "a quick way for me to see how long of a runway we have
// before I need to go shopping." The sum is store/runway.js; this reads what
// it needs (the usage log and the fridge are not held by the home screen) and
// shows it. Reading only: nothing here writes.
import { get, ref } from 'firebase/database';
import { db } from '@/firebase';
import { runway, runwayWords } from '@/store/runway.js';

export default {
  name: 'RunwayCard',
  data () {
    return { usageLog: null, timers: null, open: false };
  },
  computed: {
    hat () { return this.$store.state.databaseTopKey; },
    fridgeKey () { return this.$store.state.fridgeKeyForHat; },
    result () {
      const { meals, groceryCatalog, drawnMeals } = this.$store.state;
      if (!this.timers || !meals) return null;
      return runway({ meals, catalog: groceryCatalog || {}, timers: this.timers, usageLog: this.usageLog || {}, drawn: drawnMeals || {} });
    },
    words () { return runwayWords(this.result); },
    // Green with three or more days in hand, amber with one or two, red at none.
    tone () { return this.result.daysLeft >= 3 ? 'good' : this.result.daysLeft >= 1 ? 'soon' : 'now'; }
  },
  watch: {
    fridgeKey: { immediate: true, handler () { this.load(); } }
  },
  methods: {
    async load () {
      if (!this.hat || !this.fridgeKey) return;
      try {
        const [timers, usageLog] = await Promise.all([
          get(ref(db, `fridge/${this.fridgeKey}/timers`)),
          get(ref(db, `${this.hat}/usage-log`))
        ]);
        this.timers = timers.val() || {};
        this.usageLog = usageLog.val() || {};
      } catch (error) {
        // No card is better than a wrong one.
        console.warn('Could not work out the runway:', error);
      }
    }
  }
};
</script>

<style scoped>
.runway { border-width: 2px; overflow: hidden; }
.runway--good { border-color: #2f7d4f; }
.runway--soon { border-color: #b7791f; }
.runway--now { border-color: #b02a37; }
.runway__head { display: flex; align-items: center; gap: 0.85rem; width: 100%; padding: 0.75rem 0.9rem; background: transparent; border: 0; text-align: left; color: inherit; min-height: 44px; }
.runway__head:active { background: rgba(0, 0, 0, 0.05); }
.runway__count { flex: 0 0 auto; min-width: 2.6rem; font-size: 2.4rem; font-weight: 800; line-height: 1; text-align: center; }
.runway--good .runway__count { color: #2f7d4f; }
.runway--soon .runway__count { color: #8a5a12; }
.runway--now .runway__count { color: #b02a37; }
.runway__words { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.runway__headline { font-weight: 700; overflow-wrap: anywhere; }
.runway__shop { color: #4a5560; overflow-wrap: anywhere; }
.runway__sooner { color: #8a5a12; font-size: 0.9rem; overflow-wrap: anywhere; }
.runway__more { padding: 0 0.9rem 0.8rem; border-top: 1px solid #dee2e6; }
.runway__label { font-size: 0.78rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #4a5560; margin: 0.8rem 0 0.3rem; }
.runway__list { list-style: none; margin: 0; padding: 0; }
.runway__list li { display: flex; justify-content: space-between; gap: 0.75rem; padding: 0.2rem 0; overflow-wrap: anywhere; }
.runway__tag, .runway__need { flex: 0 0 auto; color: #4a5560; font-size: 0.9rem; }
.runway__note { margin: 0.8rem 0 0; font-size: 0.82rem; color: #4a5560; }
</style>
