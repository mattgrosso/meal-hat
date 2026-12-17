<template>
  <!-- The second half of one sign-in, in the system sheet. It looks like the
       app's own sign-in screen so it does not read as a second one. -->
  <div class="native-signin">
    <div class="native-signin__inner">
      <img class="native-signin__icon" src="/img/icons/apple-touch-icon-180x180.png" alt="" width="72" height="72">
      <h1 class="native-signin__title">{{ back ? 'Signed in' : 'One more tap' }}</h1>
      <p class="native-signin__line">{{ message }}</p>
      <a v-if="back" class="native-signin__go" :href="back">Back to Suppergood</a>
      <button v-else type="button" class="native-signin__go" :disabled="busy" @click="signIn">
        <i class="bi bi-google" aria-hidden="true"/> {{ busy ? 'Opening Google…' : 'Continue with Google' }}
      </button>
    </div>
  </div>
</template>

<script>
// The page the iOS shell opens in the system sign-in sheet (real Safari),
// because Google refuses to sign in inside an app's own web view. It signs
// in with Google from a tap (a pop-up; a redirect loses its place on iOS the
// first time), then hands Google's tokens to the shell through
// mealhat://auth. utils/shellHandoff.js says who it will do that for.
//
// It uses its OWN Firebase app, kept in memory only, so opening this page in
// a browser never touches a Meal Hat session that browser already has.
import { initializeApp, getApp, getApps } from 'firebase/app';
import { initializeAuth, getAuth, inMemoryPersistence, browserPopupRedirectResolver, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { handBackUrl, isOwner } from '../utils/shellHandoff.js';

const APP_NAME = 'nativeHandoff';

function handoffAuth () {
  const existing = getApps().find((app) => app.name === APP_NAME);
  if (existing) return getAuth(existing);
  return initializeAuth(initializeApp(getApp().options, APP_NAME), {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver
  });
}

export default {
  name: 'NativeSignIn',
  data () {
    return { message: "Google won't sign in inside an app, so it happens here. Pick the account you use for Suppergood and you'll go straight back.", busy: false, back: '' };
  },
  mounted () {
    handoffAuth();
  },
  methods: {
    async signIn () {
      this.busy = true;
      try {
        const result = await signInWithPopup(handoffAuth(), new GoogleAuthProvider());
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (!(await isOwner(result.user?.email))) {
          this.message = 'This page is only for the Suppergood iPhone app. Use suppergood.com to sign in.';
          return;
        }
        if (!credential?.idToken && !credential?.accessToken) throw new Error('Google sent nothing back');
        this.back = handBackUrl({ idToken: credential.idToken, accessToken: credential.accessToken });
        this.message = 'Signed in. Going back to Suppergood…';
        window.location.href = this.back;
      } catch (error) {
        this.message = `Google sign-in didn't finish (${error?.code || error?.message || 'unknown'}). Try again.`;
      } finally {
        this.busy = false;
      }
    }
  }
};
</script>

<style scoped>
.native-signin {
  position: fixed; inset: 0; z-index: 1050; overflow-y: auto;
  display: flex; align-items: center; justify-content: center;
  padding: calc(env(safe-area-inset-top, 0px) + 2rem) max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)) calc(env(safe-area-inset-bottom, 0px) + 2rem);
  /* The same gutter on both sides: the Duo reports its status column as a
     right inset, and padding only that side pushed everything left. */
  background: #274c77; color: #fff; text-align: center;
}
.native-signin__inner { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; width: 100%; max-width: 22rem; }
.native-signin__icon { width: 72px; height: 72px; border-radius: 16px; }
.native-signin__title { margin: 0.4rem 0 0; font-family: "Playfair Display", serif; font-size: 2rem; font-weight: 700; }
.native-signin__line { margin: 0 0 1.2rem; color: #c8d6e8; font-size: 1.02rem; line-height: 1.45; }

.native-signin__go {
  display: flex; align-items: center; justify-content: center; gap: 0.6rem;
  width: 100%; min-height: 54px; border: 0; border-radius: 0.8rem;
  background: #fff; color: #274c77; font: inherit; font-weight: 800; font-size: 1.05rem; text-decoration: none;
}
.native-signin__go:active { background: #e6edf5; }
.native-signin__go:disabled { opacity: 0.7; }
</style>
