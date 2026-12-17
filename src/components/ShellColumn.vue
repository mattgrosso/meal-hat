<template>
  <nav class="shell-column" aria-label="Suppergood">
    <div class="shell-column__name">Suppergood</div>
    <button
      v-for="band in bands"
      :key="band.id"
      type="button"
      class="shell-band"
      :class="[`shell-band--${band.id}`, { 'is-on': band.on }]"
      :aria-current="band.on ? 'page' : null"
      @click="go(band.to)"
    >
      {{ band.label }}
    </button>
    <button type="button" class="shell-band shell-band--back" :disabled="path === '/'" @click="$router.back()">Back</button>
  </nav>
</template>

<script>
// The phone's column as the navigation. ONLY inside the iOS shell on the Duo
// (App.vue mounts it only there; styles in assets/scss/shell.css behind
// html.native-shell.shell-column). The page reaches under the phone's own
// status column there, so the places you go stand in it as bands, each
// always in the same spot, with Back last. The column starts below the
// phone's status items wherever they reach (--shell-status, measured by the
// shell: a live activity pushes them down).
// The same four places as the phone's tab bar (utils/places.js), then the
// hats screen (sharing, switching), with Back last.
import { PLACES, placeFor } from '@/utils/places.js';

const BANDS = [
  ...PLACES.map((place) => ({ id: place.id, label: place.label, to: place.to })),
  { id: 'hats', label: 'Household', to: '/meal-hats' }
];

export default {
  name: 'ShellColumn',
  computed: {
    path () {
      return this.$route?.path || '/';
    },
    bands () {
      const here = placeFor(this.path) || (this.path.startsWith('/meal-hats') ? 'hats' : null);
      return BANDS.map((band) => ({ ...band, on: band.id === here }));
    }
  },
  methods: {
    go (to) {
      if (this.path !== to) this.$router.push(to);
    }
  }
};
</script>
