<template>
  <nav class="shell-column" aria-label="Meal Hat">
    <div class="shell-column__name">Meal Hat</div>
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
const BANDS = [
  { id: 'home', label: 'Home', to: '/', paths: ['/'] },
  { id: 'draw', label: 'Draw', to: '/draw-meals', paths: ['/draw-meals'] },
  { id: 'meals', label: 'Meals', to: '/show-meals', paths: ['/show-meals', '/add-meal'] },
  { id: 'list', label: 'Shopping', to: '/shopping-list', paths: ['/shopping-list', '/add-groceries'] },
  { id: 'fridge', label: 'Fridge', to: '/fridge', paths: ['/fridge'] },
  { id: 'hats', label: 'Hats', to: '/meal-hats', paths: ['/meal-hats'] }
];

export default {
  name: 'ShellColumn',
  computed: {
    path () {
      return this.$route?.path || '/';
    },
    bands () {
      return BANDS.map((band) => ({ ...band, on: band.paths.some((p) => (p === '/' ? this.path === '/' : this.path.startsWith(p))) }));
    }
  },
  methods: {
    go (to) {
      if (this.path !== to) this.$router.push(to);
    }
  }
};
</script>
