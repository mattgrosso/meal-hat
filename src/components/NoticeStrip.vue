<template>
  <!-- The app's one way of saying "this is what we wanted you for": the
       newest notice this person was sent, still waiting (store/inbox.js).
       Under every screen's header. -->
  <section v-if="first" class="notice-strip" data-testid="notice-strip" role="status" aria-live="polite">
    <i class="bi bi-bell-fill notice-strip__bell" aria-hidden="true"/>
    <div class="notice-strip__words">
      <p class="notice-strip__title">{{ first.title }}</p>
      <p v-if="first.body" class="notice-strip__body">{{ first.body }}</p>
      <p class="notice-strip__when">{{ when }}<template v-if="more"> · {{ more }} more after this</template></p>
      <div class="notice-strip__buttons">
        <button type="button" class="notice-strip__go" data-testid="notice-go" @click="go(first)">{{ label }}</button>
        <button type="button" class="notice-strip__done" data-testid="notice-done" @click="done(first.key)">Done</button>
      </div>
    </div>
  </section>
</template>

<script>
import { onValue, ref, remove } from 'firebase/database';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, authReady, db } from '@/firebase';
import { actionLabel, liveEntries } from '@/store/inbox.js';

export default {
  name: 'NoticeStrip',
  data () {
    return { inbox: {}, uid: auth.currentUser?.uid || '', now: Date.now(), gone: {} };
  },
  computed: {
    hat () { return this.$store.state.databaseTopKey; },
    path () { return this.hat && this.uid ? `${this.hat}/push/${this.uid}/inbox` : null; },
    entries () { return liveEntries(this.inbox, this.now).filter((entry) => !this.gone[entry.key]); },
    first () { return this.entries[0] || null; },
    more () { return Math.max(0, this.entries.length - 1); },
    label () { return actionLabel(this.first || {}); },
    when () {
      const at = new Date(Number(this.first?.at) || this.now);
      const today = at.toDateString() === new Date(this.now).toDateString();
      const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      return `Sent ${today ? 'today' : at.toLocaleDateString('en-US', { weekday: 'long' })} at ${time}`;
    }
  },
  watch: {
    path: { immediate: true, handler () { this.listen(); } },
    // Tapping the notification opens the app with ?n=<key>: that is reading it.
    '$route.query.n': { handler () { this.clearFromAddress(); } }
  },
  mounted () {
    this.stopAuth = onAuthStateChanged(auth, (user) => { this.uid = user?.uid || ''; });
    this.tick = setInterval(() => { this.now = Date.now(); }, 60000);
  },
  beforeUnmount () {
    if (this.stop) this.stop();
    if (this.stopAuth) this.stopAuth();
    clearInterval(this.tick);
    clearTimeout(this.retry);
  },
  methods: {
    async listen () {
      if (this.stop) this.stop();
      this.stop = null;
      clearTimeout(this.retry);
      if (!this.path) { this.inbox = {}; return; }
      const path = this.path;
      // A listener opened before the session is restored goes without a token.
      await authReady;
      if (this.path !== path || this.stop) return;
      // A refusal (the session or the membership not settled yet, just after
      // opening) cancels a listener for good, so ask again a little later.
      this.stop = onValue(ref(db, path), (snapshot) => { this.inbox = snapshot.val() || {}; this.now = Date.now(); this.tries = 0; }, () => {
        this.tries = (this.tries || 0) + 1;
        if (this.tries <= 10 && this.path === path) this.retry = setTimeout(() => this.listen(), 1500);
      });
      this.clearFromAddress();
    },
    clearFromAddress () {
      const key = this.$route.query.n;
      if (typeof key === 'string' && key) this.done(key);
    },
    done (key) {
      this.gone = { ...this.gone, [key]: true };
      if (this.path) remove(ref(db, `${this.path}/${key}`)).catch(() => {});
    },
    go (entry) {
      this.done(entry.key);
      if (entry.path && entry.path !== this.$route.fullPath) this.$router.push(entry.path);
    }
  }
};
</script>

<style scoped>
.notice-strip {
  display: flex;
  gap: 0.7rem;
  align-items: flex-start;
  margin: 0.75rem 1rem 0;
  padding: 0.8rem 0.9rem;
  border: 2px solid #274c77;
  border-radius: 0.75rem;
  background: #f3f6fa;
  text-align: left;
  max-width: 42rem;
}

@media (min-width: 46rem) {
  .notice-strip { margin-left: auto; margin-right: auto; }
}

.notice-strip__bell { color: #274c77; font-size: 1.15rem; line-height: 1.4; }
.notice-strip__words { flex: 1; min-width: 0; }
.notice-strip__title { font-weight: 800; margin: 0; overflow-wrap: anywhere; }
.notice-strip__body { margin: 0.15rem 0 0; overflow-wrap: anywhere; }
.notice-strip__when { margin: 0.25rem 0 0; font-size: 0.82rem; color: #4a5560; }
.notice-strip__buttons { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.6rem; }

.notice-strip__go,
.notice-strip__done {
  min-height: 44px;
  padding: 0 1rem;
  border: 2px solid #274c77;
  border-radius: 0.75rem;
  font: inherit;
  font-weight: 700;
}

.notice-strip__go { background: #274c77; color: #fff; }
.notice-strip__done { background: #fff; color: #274c77; }
</style>
