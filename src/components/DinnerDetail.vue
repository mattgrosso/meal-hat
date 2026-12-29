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
          <li v-for="use in dinner.uses" :key="use.cardId" :class="{ 'dinner-short': isShort(use) }" :data-testid="isShort(use) ? 'dinner-short' : null">
            <span>{{ titleOf(use) }}<span v-if="isShort(use)" class="dinner-short__tag">not enough</span></span><span class="rv-muted">{{ use.amount }}</span>
          </li>
          <li v-if="dinner.basics && dinner.basics.length"><span>{{ dinner.basics.join(', ') }}</span><span class="rv-muted">basics</span></li>
        </ul>

        <!-- The list changes only when asked: this is asking, for this dinner. -->
        <div v-if="!dinner.canMake && missing.length" class="dinner-missing">
          <button v-if="!addedSaid" type="button" class="dinner-cal" data-testid="dinner-missing" :disabled="adding || !namedMissing.length" @click="putMissingOnList"><i class="bi bi-cart-plus" aria-hidden="true"/> {{ adding ? 'Putting it on…' : "Put what's missing on the list" }}</button>
          <p v-else class="rv-muted m-0" data-testid="dinner-missing-said">{{ addedSaid }} <router-link to="/shopping-list">See the list</router-link></p>
        </div>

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
import { missingFor } from '@/store/dinnerMissing.js';
import { readMenu } from '@/utils/fridge/menu.js';
import { addToNativeCalendar, nativeCalendarAvailable } from '@/utils/houseShell.js';
import { prepEventFor, googleCalendarLink } from '@/utils/prepCalendar.js';

export default {
  name: 'DinnerDetail',
  components: { Header },
  props: { id: { type: String, required: true } },
  data () {
    return { menu: null, timers: {}, loaded: false, nativeCalendar: nativeCalendarAvailable(), calendarSaid: '', adding: false, addedSaid: '' };
  },
  computed: {
    fridgeKey () { return this.$store.state.fridgeKeyForHat; },
    dinner () { return menuNow(this.menu, this.timers).dinners.find((d) => d.id === this.id) || null; },
    missing () { return this.dinner ? missingFor(this.dinner, this.timers) : []; },
    namedMissing () { return this.missing.filter((item) => item.name); },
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
    isShort (use) { return (this.dinner.lacking || []).includes(use.cardId); },
    // A used-up card is deleted; the menu keeps its name on the use (since 2026-12-29).
    titleOf (use) { return this.timers[use.cardId]?.title || use.title || 'Something no longer in the house'; },
    async putMissingOnList () {
      this.adding = true;
      try {
        const added = await this.$store.dispatch('putMissingOnList', { dinner: this.dinner, missing: this.namedMissing });
        this.addedSaid = added.length ? `On the list: ${added.join(', ')}.` : 'Already on the list.';
      } catch (error) {
        console.error('Could not put the missing food on the list:', error);
        this.addedSaid = 'That did not go through. Try again in a moment.';
      } finally {
        this.adding = false;
      }
    }
  }
};
</script>

<style scoped>
.dinner-cal { display: inline-flex; align-items: center; gap: 0.45rem; min-height: 44px; margin-top: 0.6rem; padding: 0 1rem; border: 2px solid #274c77; border-radius: 999px; background: #fff; color: #274c77; font: inherit; font-weight: 800; text-decoration: none; }
.dinner-cal:active { background: #e6edf5; }
.dinner-cal:disabled { opacity: 0.6; }
.dinner-missing { margin-top: 0.6rem; }
.dinner-short__tag { margin-left: 0.5rem; padding: 0.05rem 0.45rem; border-radius: 999px; background: #fdecea; color: #a3261b; font-size: 0.78rem; font-weight: 800; white-space: nowrap; }
</style>
