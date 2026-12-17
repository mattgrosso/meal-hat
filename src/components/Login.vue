<template>
  <!-- Sign in (2026-12-16, the refresh). No house header: its Household
       button means nothing to someone who is not signed in. -->
  <div class="login">
    <div class="login__inner">
      <img class="login__icon" src="/img/icons/apple-touch-icon-180x180.png" alt="" width="96" height="96">
      <h1 class="login__name">Suppergood</h1>
      <p class="login__line">Dinner worked out from what's in the house.</p>
      <button type="button" class="login__go" @click="login">
        <i class="bi bi-google" aria-hidden="true"/>
        Sign in with Google
      </button>
    </div>
  </div>
</template>

<script>
export default {
  name: 'Login',
  methods: {
    async login () {
      await this.$store.dispatch('login');
    }
  }
}
</script>

<style scoped>
/* Fixed over the whole screen, so it centres on the screen and not on the
   page: on the Duo the page keeps room for a side column that only exists
   once you are signed in, which pushed all of this off to the left. */
.login {
  position: fixed;
  inset: 0;
  z-index: 1050;
  overflow-y: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(env(safe-area-inset-top, 0px) + 2rem) max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)) calc(env(safe-area-inset-bottom, 0px) + 2rem);
  /* The same gutter on both sides: the Duo reports its status column as a
     right inset, and padding only that side pushed everything left. */
  background: #274c77;
  color: #fff;
  text-align: center;
}
.login__inner { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; width: 100%; max-width: 22rem; }
.login__icon { width: 96px; height: 96px; border-radius: 22px; }
.login__name { margin: 0.5rem 0 0; font-family: "Playfair Display", serif; font-size: 2.6rem; font-weight: 700; }
.login__line { margin: 0 0 1.5rem; color: #c8d6e8; font-size: 1.05rem; }

.login__go {
  display: flex; align-items: center; justify-content: center; gap: 0.6rem;
  width: 100%; min-height: 54px; border: 0; border-radius: 0.8rem;
  background: #fff; color: #274c77; font: inherit; font-weight: 800; font-size: 1.05rem;
}
.login__go:active { background: #e6edf5; }
</style>
