<template>
  <div class="tonight-screen">
    <Header headerText="Tonight"/>
    <div class="rv-body">
      <!-- A hat that refused this account. initializeDB has already moved
           them back to their own hat when it can; this says what happened. -->
      <div v-if="deniedHat" class="rv-card rv-card--warn denied-hat" role="alert">
        <p><strong>{{ deniedHat }}</strong> is a hat this account isn't a member of, so it can't be opened. You're signed in as <strong>{{ userEmail }}</strong>.</p>
        <p>To join it, ask someone in that hat to send you its share link.</p>
        <p v-if="!onDeniedHat">You're on your own hat now.</p>
        <button v-if="onDeniedHat" type="button" class="btn btn-sm btn-primary" @click="signInAgain">Sign in with a different account</button>
        <button v-else type="button" class="btn btn-sm btn-secondary" @click="$store.commit('setDeniedHat', null)">OK</button>
      </div>

      <!-- No house yet: nothing can be worked out until it is described. -->
      <section v-if="fridgeChecked && !fridgeKey" class="rv-card" data-testid="tonight-nohouse">
        <h2 class="rv-title">Tell Suppergood what's in the house</h2>
        <p>Walk round the kitchen and read out what you have. Suppergood works out what you can cook from it and what to buy.</p>
        <router-link to="/fridge" class="btn btn-primary">Open the kitchen</router-link>
      </section>

      <template v-else>
        <!-- The one number, and where it came from. -->
        <section class="rv-summary" :class="`rv-summary--${tone}`" data-testid="tonight-summary">
          <span class="rv-summary__count">{{ menu ? now.together : '…' }}</span>
          <span class="rv-summary__words">
            <span class="rv-summary__headline">{{ headline }}</span>
            <span v-if="busyWriting" class="rv-summary__sub">Working out a new menu{{ elsewhereAgo }}. About four minutes; you can leave, it lands here by itself.</span>
            <span v-else-if="menu" class="rv-summary__sub">From the fridge check {{ writtenWhen }}.</span>
            <span v-else-if="loaded" class="rv-summary__sub">Do a fridge check and the first menu follows.</span>
          </span>
        </section>
        <p v-if="problem" class="rv-problem" role="alert">{{ problem }}</p>

        <template v-if="menu">
          <div class="rv-chips" role="group" aria-label="How long do you have?">
            <button v-for="choice in TIMES" :key="choice.label" type="button" class="rv-chip" :class="{ 'is-on': minutes === choice.minutes }" :aria-pressed="minutes === choice.minutes ? 'true' : 'false'" @click="minutes = choice.minutes">{{ choice.label }}</button>
          </div>

          <ul class="rv-dinners" data-testid="tonight-dinners">
            <li v-for="dinner in shown" :key="dinner.id">
              <router-link :to="`/dinner/${dinner.id}`" class="rv-dinner">
                <span class="rv-dinner__main">
                  <span class="rv-dinner__name">{{ dinner.name }}</span>
                  <span v-if="dinner.kind !== 'standby'" class="rv-tag">{{ dinner.kind === 'new' ? 'new' : 'a twist' }}</span>
                  <span class="rv-dinner__line">{{ dinner.line }}</span>
                </span>
                <span class="rv-dinner__min">{{ dinner.minutes }}<small>min</small></span>
              </router-link>
            </li>
          </ul>
          <p v-if="!shown.length" class="rv-empty">{{ makeable.length ? 'Nothing that quick tonight. Try a longer time.' : 'Nothing on the menu can be made from what is left. Time to shop.' }}</p>

          <p v-if="menu.note" class="rv-note">{{ menu.note }}</p>

          <details v-if="cannot.length" class="rv-more">
            <summary>{{ cannot.length }} more once you've shopped</summary>
            <ul class="rv-plain">
              <li v-for="dinner in cannot" :key="dinner.id">{{ dinner.name }} <span class="rv-muted">needs {{ lackingNames(dinner) }}</span></li>
            </ul>
          </details>

          <p class="rv-foot">
            <button type="button" class="rv-link" :disabled="busyWriting" @click="rewrite(true)">{{ busyWriting ? 'Working it out… about four minutes' : 'Work the menu out again' }}</button>
            <router-link to="/notifications" class="rv-link rv-link--next" data-testid="tonight-notify">Notifications</router-link>
          </p>
        </template>
      </template>
    </div>
  </div>
</template>

<script>
// The home screen. Matt, 2026-12-16: "I want to tell Claude what we like to
// eat ... keep Claude apprised of what we have in the kitchen ... I want
// Claude to determine what meals we can make from the food we have ... add
// new meals to the rotation and tell me what to buy ... help Carrie cook."
//
// So the first thing anyone sees is what can be cooked tonight, from the menu
// Claude wrote after the last fridge check (store/menu.js has its sums,
// aws-lambda/menu.js writes it). The schedule, the draw and the hat's fixed
// recipes that this screen used to lead with are gone.
//
// This screen is also where the phone notices the house has changed and asks
// for a new menu (the kitchen wall does the same; a marker in the fridge
// keeps them from both asking), and where the menu's "to buy" is put onto
// the shopping list.
import { v4 as uuidv4 } from 'uuid';
import { get, ref, set } from 'firebase/database';
import { auth, db } from '@/firebase';
import Header from '@/components/Header.vue';
import { buyListWrites, hasSettled, jobIsLive, menuIsStale, menuNow } from '@/store/menu.js';
import { markBusy, clearBusy } from '@/utils/appUpdate';
import { ensureMenu, readMenu } from '@/utils/fridge/menu.js';
import { refreshThisDevice } from '@/utils/push.js';

let refreshedThisOpen = false;

export const TIMES = [{ label: 'Any time', minutes: 0 }, { label: '15 min', minutes: 20 }, { label: '30 min', minutes: 35 }, { label: '45+', minutes: 999 }];

export default {
  name: 'Tonight',
  components: { Header },
  data () {
    return { TIMES, menu: null, timers: {}, loaded: false, writing: false, elsewhere: 0, problem: '', minutes: 0, poll: null, syncedFor: 0 };
  },
  computed: {
    // A menu is being written, here or by another device (the wall, another phone).
    busyWriting () {
      return this.writing || Boolean(this.elsewhere);
    },
    elsewhereAgo () {
      if (this.writing || !this.elsewhere) return '';
      const mins = Math.max(0, Math.round((Date.now() - this.elsewhere) / 60000));
      return mins ? ` (started ${mins} min ago)` : '';
    },
    hat () { return this.$store.state.databaseTopKey; },
    fridgeKey () { return this.$store.state.fridgeKeyForHat; },
    fridgeChecked () { return this.$store.state.fridgeKeyLoaded; },
    deniedHat () { return this.$store.state.deniedHat; },
    userEmail () { return this.$store.state.userEmail; },
    onDeniedHat () { return this.deniedHat === this.$store.state.databaseTopKey; },
    now () { return menuNow(this.menu, this.timers); },
    makeable () { return this.now.dinners.filter((dinner) => dinner.canMake); },
    cannot () { return this.now.dinners.filter((dinner) => !dinner.canMake); },
    // "45+" is every dinner, the long ones first: it is the only night they can be made.
    shown () {
      if (!this.minutes) return this.makeable;
      if (this.minutes >= 999) return [...this.makeable.filter((d) => d.minutes >= 35), ...this.makeable.filter((d) => d.minutes < 35)];
      return this.makeable.filter((dinner) => dinner.minutes <= this.minutes);
    },
    headline () {
      if (!this.menu) return 'Dinners in the house';
      const n = this.now.together;
      return `${n} dinner${n === 1 ? '' : 's'} in the house`;
    },
    tone () { return !this.menu ? 'soon' : this.now.together >= 4 ? 'good' : this.now.together >= 2 ? 'soon' : 'now'; },
    writtenWhen () {
      const at = new Date(this.menu.madeAt);
      const today = new Date().toDateString() === at.toDateString();
      return `${today ? 'today' : `on ${at.toLocaleDateString('en-US', { weekday: 'long' })}`} at ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    }
  },
  watch: {
    fridgeKey: { immediate: true, handler () { this.look(); } }
  },
  mounted () {
    // Once per app open: if notices are on for this device, save its current
    // subscription again (utils/push.js refreshThisDevice).
    if (!refreshedThisOpen && this.hat && auth.currentUser) {
      refreshedThisOpen = true;
      const mine = `${this.hat}/push/${auth.currentUser.uid}/subscriptions`;
      refreshThisDevice((id, record) => set(ref(db, `${mine}/${id}`), record));
    }
    // A fridge check on this phone flags the menu; this is what notices.
    // Every 30 s, or 10 while a menu is being written somewhere, so it shows up soon after it lands.
    let ticks = 0;
    this.poll = setInterval(() => {
      ticks += 1;
      if (document.visibilityState === 'visible' && (this.elsewhere || ticks % 3 === 0)) this.look();
    }, 10000);
  },
  beforeUnmount () {
    clearInterval(this.poll);
  },
  methods: {
    signInAgain () {
      this.$store.dispatch('logout');
      this.$router.push('/login');
    },
    lackingNames (dinner) {
      const names = (dinner.lacking || []).map((cardId) => {
        const use = (dinner.uses || []).find((u) => u.cardId === cardId);
        return this.timers[cardId]?.title || use?.amount || 'something';
      });
      return [...new Set(names)].slice(0, 3).join(', ').toLowerCase() || 'something that is gone';
    },
    async look () {
      if (!this.hat || !this.fridgeKey || this.writing) return;
      try {
        const state = await readMenu(this.fridgeKey);
        this.elsewhere = jobIsLive(state.job) ? Number(state.job.startedAt) || Date.now() : 0;
        this.menu = state.menu;
        this.timers = state.timers;
        this.loaded = true;
        if (state.menu) this.syncShopping(state.menu);
        if (state.wanted && menuIsStale(state.menu, state.wanted) && hasSettled(state.wanted)) this.rewrite(false, state);
      } catch (error) {
        console.warn('Could not read the menu:', error);
        this.loaded = true;
      }
    },
    async rewrite (force, state = null) {
      if (this.writing) return;
      this.writing = true;
      this.problem = '';
      // An update must not reload the app out from under it (the server
      // stores the menu regardless, but the screen would stop saying so).
      markBusy('menu');
      try {
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
        const fresh = await ensureMenu({ hat: this.hat, fridgeKey: this.fridgeKey, idToken, meals: this.$store.state.meals || {}, catalog: this.$store.state.groceryCatalog || {}, state, force });
        if (fresh) { this.menu = fresh; this.syncShopping(fresh); }
      } catch (error) {
        this.problem = `Could not work out the menu: ${error.message || error}`;
      } finally {
        this.writing = false;
        clearBusy('menu');
        this.look();
      }
    },
    // The menu's "to buy" goes onto the shopping list by itself, once per
    // menu (buyListWrites is safe to repeat, so a second phone doing the same
    // adds nothing).
    async syncShopping (menu) {
      if (!menu?.madeAt || this.syncedFor === menu.madeAt || !this.hat) return;
      this.syncedFor = menu.madeAt;
      try {
        // Read both afresh: this screen can be up before the store's own
        // copies arrive, and against an empty list every food looks new.
        const [catalog, shoppingList] = await Promise.all([
          get(ref(db, `${this.hat}/grocery-catalog`)), get(ref(db, `${this.hat}/shopping-list`))
        ]);
        const { writes } = buyListWrites(menu, { catalog: catalog.val() || {}, shoppingList: shoppingList.val() || {}, newId: uuidv4 });
        const byNode = { 'grocery-catalog': {}, 'shopping-list': {} };
        for (const [path, value] of Object.entries(writes)) { const [node, id] = path.split('/'); byNode[node][id] = value; }
        // Merged key by key, never a whole-node write (CLAUDE.md, the shopping-list write invariant).
        for (const [node, value] of Object.entries(byNode)) {
          if (Object.keys(value).length) await this.$store.dispatch('mergeDBValue', { path: node, value });
        }
      } catch (error) {
        this.syncedFor = 0;
        console.warn('Could not put the menu\'s shopping on the list:', error);
      }
    }
  }
};
</script>
