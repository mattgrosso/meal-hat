<template>
  <div class="likes-screen">
    <Header headerText="Our dinners"/>
    <div class="rv-body">
      <p class="rv-lead">The dinners you like. A new one joins this list when you say "Yes, again" after cooking it. Suppergood reads them as taste, not fixed recipes, and plans new dinners in the same spirit.</p>
      <router-link to="/add-meal" class="btn btn-primary w-100 mb-3" data-testid="likes-add">Add a dinner you like</router-link>

      <ul class="rv-dinners" data-testid="likes-list">
        <li v-for="meal in meals" :key="meal.id">
          <router-link :to="`/add-meal/${meal.id}`" class="rv-dinner">
            <span class="rv-dinner__main">
              <span class="rv-dinner__name">{{ meal.name }}</span>
              <span class="rv-dinner__line">{{ foods(meal) || 'Nothing listed for it yet.' }}</span>
            </span>
            <i class="bi bi-pencil rv-muted" aria-hidden="true"/>
          </router-link>
        </li>
      </ul>
      <p v-if="!meals.length" class="rv-empty">Nothing here yet. Add the dinners you already make and like.</p>

      <template v-if="keepers.length">
        <h2 class="rv-label">New ones you said yes to</h2>
        <ul class="rv-plain">
          <li v-for="keeper in keepers" :key="keeper.name"><span>{{ keeper.name }}</span><span class="rv-muted">{{ keeper.date }}</span></li>
        </ul>
      </template>
      <template v-if="noes.length">
        <h2 class="rv-label">Tried, not for you</h2>
        <ul class="rv-plain">
          <li v-for="item in noes" :key="item.name"><span>{{ item.name }}</span><span class="rv-muted">{{ item.date }}</span></li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script>
// "I want to tell Claude what we like to eat (the existing meals from the
// hat)" (Matt, 2026-12-16). This is that list: the hat's meals, each a tap
// from being edited, and under them what the kitchen has learned from
// dinners tried off the menu. No schedule, no draw, no "days before
// repeating": the menu decides what comes up.
import { get, ref } from 'firebase/database';
import { db } from '@/firebase';
import Header from '@/components/Header.vue';

export default {
  name: 'Likes',
  components: { Header },
  data () {
    return { tried: {} };
  },
  computed: {
    hat () { return this.$store.state.databaseTopKey; },
    meals () {
      return Object.values(this.$store.state.meals || {}).filter((meal) => meal && meal.name)
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    // Said yes to before a new dinner was saved as one of the list (older builds).
    keepers () {
      const have = new Set(this.meals.map((meal) => meal.name.trim().toLowerCase()));
      return Object.values(this.tried).filter((t) => t && t.verdict === 'again' && t.name && !have.has(t.name.trim().toLowerCase()));
    },
    noes () { return Object.values(this.tried).filter((t) => t && t.verdict === 'no' && t.name); }
  },
  watch: {
    hat: {
      immediate: true,
      async handler (hat) {
        if (!hat) return;
        try {
          this.tried = (await get(ref(db, `${hat}/cooking/kitchen/tried`))).val() || {};
        } catch { /* nothing learned yet */ }
      }
    }
  },
  methods: {
    foods (meal) {
      const catalog = this.$store.state.groceryCatalog || {};
      return Object.values(meal.ingredients || {}).map((i) => catalog[i.groceryItemId]?.name).filter(Boolean).join(', ');
    }
  }
};
</script>
