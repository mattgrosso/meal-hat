<template>
  <div class="native-signin">
    <p>{{ message }}</p>
    <a v-if="back" class="btn btn-primary" :href="back">Back to Suppergood</a>
    <button v-else type="button" class="btn btn-primary" :disabled="busy" @click="signIn">Continue with Google</button>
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
    return { message: 'Sign in with the Google account you use for Suppergood.', busy: false, back: '' };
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
.native-signin { padding: 32px 20px; text-align: center; display: grid; gap: 16px; justify-items: center; }
</style>
