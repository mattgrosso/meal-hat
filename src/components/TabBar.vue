<template>
  <nav class="tabbar" aria-label="Suppergood">
    <router-link v-for="tab in tabs" :key="tab.to" :to="tab.to" class="tabbar__tab" :class="{ 'is-on': tab.on }" :aria-current="tab.on ? 'page' : null" :data-testid="`tab-${tab.id}`">
      <i class="bi" :class="tab.icon" aria-hidden="true"/>
      <span>{{ tab.label }}</span>
    </router-link>
  </nav>
</template>

<script>
// The four places, always at the bottom of the phone: what to cook, what to
// buy, what is in the house, what we like. (On the iPhone Duo inside the
// shell, the phone's side column carries the same four as bands and this bar
// is hidden: components/ShellColumn.vue, both built from utils/places.js.)
import { PLACES, placeFor } from '@/utils/places.js';

export default {
  name: 'TabBar',
  computed: {
    tabs () {
      const here = placeFor(this.$route?.path || '/');
      return PLACES.map((place) => ({ ...place, on: place.id === here }));
    }
  }
};
</script>

<style scoped>
/* Low in the stack on purpose: every sheet and dialog in the app opens OVER
   the bar (the fridge's add-food sheet has its Save button at the very
   bottom, and the bar once sat on top of it). */
.tabbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; background: #16304f; padding-bottom: env(safe-area-inset-bottom, 0px); border-top: 1px solid #0f2238; }
.tabbar__tab { flex: 1 1 0; min-width: 0; min-height: 56px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 6px 2px; color: #a9bdd6; text-decoration: none; font-size: 0.72rem; font-weight: 700; -webkit-tap-highlight-color: transparent; }
.tabbar__tab .bi { font-size: 1.25rem; line-height: 1; }
.tabbar__tab.is-on { color: #fff; background: #274c77; }
.tabbar__tab:active { background: #1d3d63; }
</style>
