<template>
  <!-- What the house can cook right now, and what to buy: the menu Claude
       writes after every fridge check and receipt. -->
  <section v-if="menu || writing" class="menu card text-start mb-3" :class="`menu--${tone}`" data-testid="menu-card">
    <button type="button" class="menu__head" :aria-expanded="open ? 'true' : 'false'" @click="open = !open">
      <span class="menu__count">{{ menu ? now.together : '…' }}</span>
      <span class="menu__words">
        <span class="menu__headline">{{ headline }}</span>
        <span v-if="writing" class="menu__sub">Working out what you can make from the house…</span>
        <span v-else-if="menu" class="menu__sub">{{ buyLine }}</span>
      </span>
      <i class="bi" :class="open ? 'bi-chevron-up' : 'bi-chevron-down'" aria-hidden="true"/>
    </button>
    <div v-if="open && menu" class="menu__more">
      <p v-if="menu.note" class="menu__note">{{ menu.note }}</p>

      <h3 class="menu__label">Dinners you can make</h3>
      <ul class="menu__list">
        <li v-for="dinner in makeable" :key="dinner.id">
          <span class="menu__name">{{ dinner.name }}<span v-if="dinner.kind === 'new'" class="menu__tag">new</span></span>
          <span class="menu__min">{{ dinner.minutes }} min</span>
        </li>
      </ul>
      <p v-if="!makeable.length" class="menu__empty">Nothing on the menu can be made from what is left.</p>

      <template v-if="menu.buy && menu.buy.length">
        <h3 class="menu__label">To buy</h3>
        <ul class="menu__list">
          <li v-for="item in menu.buy" :key="item.name">
            <span class="menu__name">{{ item.name }}<span class="menu__amount">{{ item.amount }}</span></span>
            <span class="menu__why">{{ item.why }}</span>
          </li>
        </ul>
        <button type="button" class="btn btn-success btn-sm mt-2" :disabled="adding || added" data-testid="menu-add-buy" @click="addBuyToList">
          {{ added ? `Added ${addedCount} to the shopping list` : adding ? 'Adding…' : 'Put these on the shopping list' }}
        </button>
      </template>

      <p class="menu__foot">
        Written {{ writtenWhen }} from your last fridge check.
        <button type="button" class="menu__again" :disabled="writing" @click="rewrite(true)">Work it out again</button>
      </p>
      <p v-if="problem" class="menu__problem" role="alert">{{ problem }}</p>
    </div>
  </section>
</template>

<script>
// Matt, 2026-12-16: "As soon as I do a fridge check, the app should figure
// out what meals we can make and find/invent new ideas from what we have",
// and "tell me what to buy when I go shopping."
//
// The menu lives at fridge/<key>/menu (store/menu.js has its sums;
// aws-lambda/menu.js writes it). This card shows it, and asks for a new one
// when the house has changed since it was written. The kitchen wall does the
// same; a marker in the fridge keeps the two from both asking.
import { v4 as uuidv4 } from 'uuid';
import { auth } from '@/firebase';
import { menuNow, menuIsStale, hasSettled } from '@/store/menu.js';
import { ensureMenu, readMenu } from '@/utils/fridge/menu.js';

const same = (a, b) => String(a || '').trim().toLowerCase().replace(/s$/, '') === String(b || '').trim().toLowerCase().replace(/s$/, '');

export default {
  name: 'MenuCard',
  data () {
    return { menu: null, wanted: 0, job: null, timers: {}, open: false, writing: false, problem: '', adding: false, added: false, addedCount: 0, timer: null };
  },
  computed: {
    hat () { return this.$store.state.databaseTopKey; },
    fridgeKey () { return this.$store.state.fridgeKeyForHat; },
    now () { return menuNow(this.menu, this.timers); },
    makeable () { return this.now.dinners.filter((dinner) => dinner.canMake); },
    headline () {
      if (!this.menu) return 'Dinners in the house';
      const n = this.now.together;
      return `${n} dinner${n === 1 ? '' : 's'} in the house`;
    },
    buyLine () {
      const n = (this.menu.buy || []).length;
      const can = this.makeable.length;
      return `${can} to choose from tonight${n ? `. ${n} thing${n === 1 ? '' : 's'} to buy.` : '.'}`;
    },
    // Green with four or more dinners in hand, amber with two or three, red below that.
    tone () { return !this.menu ? 'soon' : this.now.together >= 4 ? 'good' : this.now.together >= 2 ? 'soon' : 'now'; },
    writtenWhen () {
      const at = new Date(this.menu.madeAt);
      const today = new Date().toDateString() === at.toDateString();
      return `${today ? 'today' : at.toLocaleDateString('en-US', { weekday: 'long' })} at ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    }
  },
  watch: {
    fridgeKey: { immediate: true, handler () { this.look(); } }
  },
  mounted () {
    // A fridge check on this phone flags the menu; this is what notices.
    this.timer = setInterval(() => { if (document.visibilityState === 'visible') this.look(); }, 30000);
  },
  beforeUnmount () {
    clearInterval(this.timer);
  },
  methods: {
    async look () {
      if (!this.hat || !this.fridgeKey || this.writing) return;
      try {
        const state = await readMenu(this.fridgeKey);
        Object.assign(this, { menu: state.menu, wanted: state.wanted, job: state.job, timers: state.timers });
        if (state.wanted && menuIsStale(state.menu, state.wanted) && hasSettled(state.wanted)) this.rewrite(false, state);
      } catch (error) {
        console.warn('Could not read the menu:', error);
      }
    },
    async rewrite (force, state = null) {
      if (this.writing) return;
      this.writing = true;
      this.problem = '';
      try {
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
        const fresh = await ensureMenu({ hat: this.hat, fridgeKey: this.fridgeKey, idToken, meals: this.$store.state.meals || {}, catalog: this.$store.state.groceryCatalog || {}, state, force });
        if (fresh) { this.menu = fresh; this.added = false; }
      } catch (error) {
        this.problem = `Could not work out the menu: ${error.message || error}`;
      } finally {
        this.writing = false;
      }
    },
    // The "to buy" list onto the shopping list, as rows he added himself:
    // a food the catalog knows by name tops up or joins the list; a new food
    // is added to the catalog first. Nothing already waiting is doubled.
    async addBuyToList () {
      this.adding = true;
      let count = 0;
      try {
        const catalog = this.$store.state.groceryCatalog || {};
        const list = this.$store.state.shoppingList || {};
        for (const item of this.menu.buy || []) {
          let entry = Object.values(catalog).find((food) => food && same(food.name, item.name));
          if (!entry) {
            entry = { id: uuidv4(), name: item.name, defaultUnits: '', defaultAisle: 0 };
            await this.$store.dispatch('updateDBValue', { path: `grocery-catalog/${entry.id}`, value: entry });
          }
          const waiting = Object.values(list).some((row) => row && row.groceryId === entry.id && !row.purchased);
          if (waiting) continue;
          const id = uuidv4();
          await this.$store.dispatch('updateDBValue', {
            path: `shopping-list/${id}`,
            value: { id, groceryId: entry.id, quantity: 1, units: entry.defaultUnits || '', aisle: entry.defaultAisle || 0, location: entry.defaultLocation || null, source: 'manual', purchased: false, fromMenu: `${item.amount}: ${item.why}`.slice(0, 200) }
          });
          count += 1;
        }
        this.addedCount = count;
        this.added = true;
      } catch (error) {
        this.problem = `Could not add them all: ${error.message || error}`;
      } finally {
        this.adding = false;
      }
    }
  }
};
</script>

<style scoped>
.menu { border-width: 2px; overflow: hidden; }
.menu--good { border-color: #2f7d4f; }
.menu--soon { border-color: #b7791f; }
.menu--now { border-color: #b02a37; }
.menu__head { display: flex; align-items: center; gap: 0.85rem; width: 100%; padding: 0.75rem 0.9rem; background: transparent; border: 0; text-align: left; color: inherit; min-height: 44px; }
.menu__head:active { background: rgba(0, 0, 0, 0.05); }
.menu__count { flex: 0 0 auto; min-width: 2.6rem; font-size: 2.4rem; font-weight: 800; line-height: 1; text-align: center; }
.menu--good .menu__count { color: #2f7d4f; }
.menu--soon .menu__count { color: #8a5a12; }
.menu--now .menu__count { color: #b02a37; }
.menu__words { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.menu__headline { font-weight: 700; overflow-wrap: anywhere; }
.menu__sub { color: #4a5560; overflow-wrap: anywhere; }
.menu__more { padding: 0 0.9rem 0.8rem; border-top: 1px solid #dee2e6; }
.menu__note { margin: 0.8rem 0 0; }
.menu__label { font-size: 0.78rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #4a5560; margin: 0.9rem 0 0.3rem; }
.menu__list { list-style: none; margin: 0; padding: 0; }
.menu__list li { display: flex; justify-content: space-between; align-items: baseline; gap: 0.75rem; padding: 0.25rem 0; border-bottom: 1px solid #f0f1f3; }
.menu__name { overflow-wrap: anywhere; font-weight: 600; }
.menu__tag { margin-left: 0.5rem; font-size: 0.7rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #2f7d4f; }
.menu__amount { margin-left: 0.5rem; font-weight: 400; color: #4a5560; }
.menu__min { flex: 0 0 auto; color: #4a5560; }
.menu__why { flex: 0 1 50%; text-align: right; color: #4a5560; font-size: 0.88rem; overflow-wrap: anywhere; }
.menu__empty, .menu__foot { margin: 0.8rem 0 0; font-size: 0.85rem; color: #4a5560; }
.menu__again { border: 0; background: transparent; padding: 0.4rem 0; min-height: 40px; color: #274c77; text-decoration: underline; }
.menu__problem { margin: 0.5rem 0 0; color: #b02a37; }
</style>
