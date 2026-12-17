<template>
  <div class="dinner-screen">
    <Header :headerText="dinner ? dinner.name : 'Dinner'"/>
    <div class="rv-body">
      <p v-if="loaded && !dinner" class="rv-empty">That dinner is not on the menu any more. <router-link to="/">Back to tonight</router-link></p>
      <template v-if="dinner">
        <p class="rv-facts">
          <span class="rv-facts__min">{{ dinner.minutes }} min</span>
          <span v-if="dinner.kind !== 'standby'" class="rv-tag">{{ dinner.kind === 'new' ? 'new' : 'a twist' }}</span>
          <span v-if="!dinner.canMake" class="rv-tag rv-tag--no">not enough in the house</span>
        </p>
        <p class="rv-lead">{{ dinner.line }}</p>
        <p v-if="dinner.ahead" class="rv-carrie" data-testid="dinner-ahead"><strong>Earlier in the day ({{ dinner.ahead.minutes }} min, at least {{ dinner.ahead.hoursBefore }} {{ dinner.ahead.hoursBefore === 1 ? 'hour' : 'hours' }} before):</strong> {{ dinner.ahead.what }} Then it's {{ dinner.ahead.thenMinutes }} minutes at dinner.</p>
        <p v-if="dinner.forCarrie" class="rv-carrie"><strong>For Carrie:</strong> {{ dinner.forCarrie }}</p>

        <!-- Cooking happens on the kitchen screens (the same ones the wall
             shows), which walk it through with timers. -->
        <router-link v-if="dinner.canMake" :to="cookTo" class="btn btn-primary btn-lg w-100 rv-cook" data-testid="dinner-cook">Cook it</router-link>

        <h2 class="rv-label">It uses</h2>
        <ul class="rv-plain">
          <li v-for="use in dinner.uses" :key="use.cardId">
            <span>{{ titleOf(use.cardId) }}</span><span class="rv-muted">{{ use.amount }}</span>
          </li>
          <li v-if="dinner.basics && dinner.basics.length"><span>{{ dinner.basics.join(', ') }}</span><span class="rv-muted">basics</span></li>
        </ul>

        <h2 class="rv-label">How it goes</h2>
        <ol class="rv-steps">
          <li v-for="(step, index) in dinner.steps" :key="index">
            <strong>{{ step.title }}.</strong> {{ step.text }}
            <span v-if="step.timer" class="rv-muted">{{ step.timer.minutes }} min timer.</span>
          </li>
        </ol>
        <p v-if="dinner.finish" class="rv-note">{{ dinner.finish }}</p>
      </template>
    </div>
  </div>
</template>

<script>
// One dinner off the menu: what it is, what it takes out of the house, how it
// goes. "Cook it" opens the kitchen screens on this dinner
// (~/code/enjoy-cooking/src/kitchen, served at /cook/#/kitchen), which do the
// step by step, the timers, "Finished" (the food comes out of the house) and
// "Not here?" (a food is missing).
import Header from '@/components/Header.vue';
import { menuNow } from '@/store/menu.js';
import { readMenu } from '@/utils/fridge/menu.js';

export default {
  name: 'DinnerDetail',
  components: { Header },
  props: { id: { type: String, required: true } },
  data () {
    return { menu: null, timers: {}, loaded: false };
  },
  computed: {
    fridgeKey () { return this.$store.state.fridgeKeyForHat; },
    dinner () { return menuNow(this.menu, this.timers).dinners.find((d) => d.id === this.id) || null; },
    // The kitchen screens name a dinner by its menu and its place on it.
    cookTo () { return { path: '/kitchen', query: { cook: `menu-${this.menu.madeAt}-${this.id}` } }; }
  },
  watch: {
    fridgeKey: {
      immediate: true,
      async handler (key) {
        if (!key) return;
        try {
          const state = await readMenu(key);
          this.menu = state.menu;
          this.timers = state.timers;
        } finally {
          this.loaded = true;
        }
      }
    }
  },
  methods: {
    titleOf (cardId) { return this.timers[cardId]?.title || 'Something no longer in the house'; }
  }
};
</script>
