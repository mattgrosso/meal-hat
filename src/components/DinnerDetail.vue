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
        <div v-if="dinner.ahead" class="rv-carrie" data-testid="dinner-ahead">
          <p class="m-0"><strong>Earlier in the day ({{ dinner.ahead.minutes }} min, at least {{ dinner.ahead.hoursBefore }} {{ dinner.ahead.hoursBefore === 1 ? 'hour' : 'hours' }} before):</strong> {{ dinner.ahead.what }} Then it's {{ dinner.ahead.thenMinutes }} minutes at dinner.</p>
          <!-- Matt, 2026-12-17: "a 1-tap that could add it to her calendar for that day". -->
          <template v-if="prepEvent">
            <button v-if="nativeCalendar" type="button" class="dinner-cal" data-testid="dinner-calendar" @click="addToCalendar"><i class="bi bi-calendar-plus" aria-hidden="true"/> {{ calendarSaid || 'Add the prep to my calendar' }}</button>
            <a v-else :href="googleLink" target="_blank" rel="noopener" class="dinner-cal" data-testid="dinner-calendar"><i class="bi bi-calendar-plus" aria-hidden="true"/> Add the prep to my calendar</a>
          </template>
        </div>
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
import { addToNativeCalendar, nativeCalendarAvailable } from '@/utils/houseShell.js';
import { prepEventFor, googleCalendarLink } from '@/utils/prepCalendar.js';

export default {
  name: 'DinnerDetail',
  components: { Header },
  props: { id: { type: String, required: true } },
  data () {
    return { menu: null, timers: {}, loaded: false, nativeCalendar: nativeCalendarAvailable(), calendarSaid: '' };
  },
  computed: {
    fridgeKey () { return this.$store.state.fridgeKeyForHat; },
    dinner () { return menuNow(this.menu, this.timers).dinners.find((d) => d.id === this.id) || null; },
    prepEvent () { return this.dinner ? prepEventFor(this.dinner) : null; },
    googleLink () { return this.prepEvent ? googleCalendarLink(this.prepEvent) : ''; },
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
    async addToCalendar () {
      const said = await addToNativeCalendar(this.prepEvent);
      this.calendarSaid = said === 'added' ? 'On your calendar' : '';
    },
    titleOf (cardId) { return this.timers[cardId]?.title || 'Something no longer in the house'; }
  }
};
</script>

<style scoped>
.dinner-cal { display: inline-flex; align-items: center; gap: 0.45rem; min-height: 44px; margin-top: 0.6rem; padding: 0 1rem; border: 2px solid #274c77; border-radius: 999px; background: #fff; color: #274c77; font: inherit; font-weight: 800; text-decoration: none; }
.dinner-cal:active { background: #e6edf5; }
</style>
