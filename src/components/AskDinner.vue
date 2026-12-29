<template>
  <section class="ask" :class="{ 'ask--wall': wall }" data-testid="ask-dinner">
    <h2 class="ask__title">Ask for a dinner</h2>
    <p class="ask__hint">Name something you'd like to make sometime, like "chili" or "a creamy soup". Suppergood finds a real recipe, and you say whether it goes in.</p>

    <form class="ask__form" @submit.prevent="ask">
      <input v-model="text" class="ask__input" type="text" maxlength="200" aria-label="What would you like to make?" placeholder="I'd like to make…" enterkeyhint="go" autocomplete="off" data-testid="ask-input">
      <button type="submit" class="ask__btn ask__btn--main" :disabled="!text.trim() || sending" data-testid="ask-go">{{ sending ? 'Asking…' : 'Find a recipe' }}</button>
    </form>
    <!-- On the wall nobody is signed in as themselves, so it asks who (from the names people have asked under before). -->
    <div v-if="wall && names.length" class="ask__who" role="group" aria-label="Who is asking?">
      <span class="ask__muted">Who's asking?</span>
      <button v-for="name in names" :key="name" type="button" class="ask__chip" :class="{ 'is-on': asker === name }" :aria-pressed="asker === name ? 'true' : 'false'" @click="asker = asker === name ? '' : name">{{ name }}</button>
    </div>
    <p v-if="problem" class="ask__problem" role="alert">{{ problem }}</p>

    <ul v-if="shown.length" class="ask__list" data-testid="ask-list">
      <li v-for="wish in shown" :key="wish.id" class="ask__item" :data-status="wish.status">
        <p class="ask__eyebrow">{{ wish.who ? `${wish.who} asked for` : 'Asked for' }} &ldquo;{{ wish.said }}&rdquo;</p>

        <template v-if="wish.status === 'looking' && !wish.stuck">
          <p class="ask__line">Looking for a recipe. It takes a minute or two; you can leave, it will be here when you come back.</p>
        </template>

        <template v-else-if="wish.status === 'looking' || wish.status === 'failed'">
          <p class="ask__line">{{ wish.status === 'failed' ? (wish.error || 'No recipe was found.') : 'The search never came back.' }}</p>
          <div class="ask__actions">
            <button type="button" class="ask__btn ask__btn--main" :disabled="busy === wish.id" @click="again(wish)">Try again</button>
            <button type="button" class="ask__btn" :disabled="busy === wish.id" @click="drop(wish)">Never mind</button>
          </div>
        </template>

        <template v-else-if="wish.recipe">
          <h3 class="ask__name">{{ wish.recipe.name }} <span v-if="wish.recipe.minutes" class="ask__min">{{ wish.recipe.minutes }} min</span></h3>
          <p class="ask__line">{{ wish.recipe.line }}</p>
          <p v-if="sourceLine(wish.recipe)" class="ask__muted">
            From
            <a v-if="wish.recipe.source.url && !wall" :href="wish.recipe.source.url" target="_blank" rel="noopener noreferrer">{{ sourceLine(wish.recipe) }}</a>
            <span v-else>{{ sourceLine(wish.recipe) }}</span>
          </p>
          <p v-if="standing(wish).buy.length" class="ask__line"><strong>To buy:</strong> {{ standing(wish).buy.join(', ') }}</p>
          <p v-else class="ask__line"><strong>Nothing to buy:</strong> the house has it all.</p>
          <p v-if="standing(wish).have.length" class="ask__muted"><strong>Already in the house:</strong> {{ standing(wish).have.join(', ') }}</p>
          <details class="ask__more">
            <summary>What goes in and how it's made</summary>
            <ul class="ask__takes">
              <li v-for="(item, index) in wish.recipe.ingredients" :key="index">{{ item.amount }} {{ item.name }}</li>
            </ul>
            <p class="ask__how">{{ wish.recipe.how }}</p>
            <p v-if="wish.recipe.forCarrie" class="ask__how">{{ wish.recipe.forCarrie }}</p>
          </details>

          <div v-if="wish.status === 'found'" class="ask__actions">
            <button type="button" class="ask__btn ask__btn--main" :disabled="busy === wish.id" data-testid="ask-yes" @click="yes(wish)">Yes, put it in</button>
            <button type="button" class="ask__btn" :disabled="busy === wish.id" data-testid="ask-another" @click="again(wish)">Find another</button>
            <button type="button" class="ask__btn ask__btn--quiet" :disabled="busy === wish.id" @click="drop(wish)">Never mind</button>
          </div>
          <template v-else>
            <p class="ask__in" data-testid="ask-in">It's in. It joins tonight's dinners once the house has what it needs, and the next shop plan asks for the rest.</p>
            <div class="ask__actions">
              <button type="button" class="ask__btn ask__btn--quiet" :disabled="busy === wish.id" @click="drop(wish)">Take it back out</button>
            </div>
          </template>
        </template>
      </li>
    </ul>
  </section>
</template>

<script>
// "Ask for a dinner" (Matt, 2026-12-23, for Natalie: "say, I want to make
// chili at some point. And then that should get put into the mix. You should
// find a recipe and then suggest one"). One component for the phone's Tonight
// and the kitchen wall (`wall`: bigger, dark, no outside links, and it asks
// who is asking). store/wishes.js has the record; kitchen/wishes.js does the
// reading and writing; aws-lambda/wish.js finds the recipe.
import { askFor, closeMade, dropWish, findAnother, loadWishes, putItIn } from '@/kitchen/wishes.js';
import { recipeStanding, wishesToShow } from '@/store/wishes.js';

export default {
  name: 'AskDinner',
  props: {
    hat: { type: String, default: null },
    fridgeKey: { type: String, default: null },
    // The signed-in person's first name (the phone); the wall picks from names used before.
    who: { type: String, default: '' },
    by: { type: String, default: '' },
    wall: { type: Boolean, default: false }
  },
  emits: ['changed'],
  data () {
    return { text: '', asker: '', wishes: {}, sending: false, busy: '', problem: '', timer: null, now: Date.now() };
  },
  computed: {
    shown () { return wishesToShow(this.wishes, this.now); },
    looking () { return this.shown.some((w) => w.status === 'looking' && !w.stuck); },
    names () { return [...new Set(Object.values(this.wishes || {}).map((w) => w && w.who).filter(Boolean))].slice(0, 6); }
  },
  watch: {
    fridgeKey: { immediate: true, handler () { this.load(true); } }
  },
  mounted () {
    // Every 8 seconds while a search is out, else every 48; never while hidden.
    let ticks = 0;
    this.timer = setInterval(() => {
      ticks += 1;
      this.now = Date.now();
      if (document.visibilityState === 'visible' && (this.looking || ticks % 6 === 0)) this.load();
    }, 8000);
  },
  beforeUnmount () { clearInterval(this.timer); },
  methods: {
    standing (wish) { return recipeStanding(wish.recipe); },
    sourceLine (recipe) {
      const source = recipe.source || {};
      return [source.site, source.title && source.title !== recipe.name ? source.title : ''].filter(Boolean).join(': ');
    },
    async load (first = false) {
      if (!this.fridgeKey) return;
      const before = JSON.stringify(this.wishes);
      const wishes = await loadWishes(this.fridgeKey);
      this.wishes = wishes;
      this.now = Date.now();
      if (!first && JSON.stringify(wishes) !== before) this.$emit('changed');
      // A wanted dinner that has been cooked since is closed here, by whoever looks first.
      if (this.hat) {
        const made = await closeMade({ hat: this.hat, fridgeKey: this.fridgeKey, wishes }).catch(() => []);
        if (made.length) this.wishes = await loadWishes(this.fridgeKey);
      }
    },
    async act (wish, work) {
      this.busy = wish ? wish.id : 'new';
      this.problem = '';
      try { await work(); } catch (error) { this.problem = `That didn't save: ${error.message || error}`; } finally { this.busy = ''; await this.load(); this.$emit('changed'); }
    },
    async ask () {
      const said = this.text.trim();
      if (!said || this.sending) return;
      this.sending = true;
      await this.act(null, async () => {
        const wish = await askFor({ hat: this.hat, fridgeKey: this.fridgeKey, said, who: this.wall ? this.asker : this.who, by: this.by });
        if (!wish) throw new Error('nothing to ask for');
        this.text = '';
      });
      this.sending = false;
    },
    again (wish) { return this.act(wish, () => findAnother({ hat: this.hat, fridgeKey: this.fridgeKey, wish })); },
    yes (wish) { return this.act(wish, () => putItIn({ fridgeKey: this.fridgeKey, wish })); },
    drop (wish) { return this.act(wish, () => dropWish({ fridgeKey: this.fridgeKey, wish })); }
  }
};
</script>

<style scoped>
.ask { --a-ink: #1c2530; --a-soft: #4a5560; --a-line: #dee2e6; --a-accent: #274c77; --a-on: #fff; --a-well: #fff; --a-good: #1f5e36; --a-bad: #b02a37;
  border: 2px solid var(--a-line); border-radius: 0.75rem; padding: 1rem; margin: 0 0 1rem; display: flex; flex-direction: column; gap: 0.75rem; color: var(--a-ink); min-width: 0; }

.ask--wall { --a-ink: #f6f4ef; --a-soft: #b3ada5; --a-line: #34343a; --a-accent: #fb923c; --a-on: #14100b; --a-well: #1a1a1d; --a-good: #4ade80; --a-bad: #f87171;
  border: 0; padding: 0; margin: 0; gap: clamp(14px, 2.4vw, 24px); font-size: clamp(1.05rem, 2.9vw, 1.5rem); }
.ask__title { font-size: 1.25rem; font-weight: 800; margin: 0; }
.ask--wall .ask__title { font-size: clamp(1.9rem, 6.6vw, 3.6rem); }
.ask__hint, .ask__muted { color: var(--a-soft); margin: 0; font-size: 0.95em; }
.ask__form { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.ask__input { flex: 1 1 12rem; min-width: 0; min-height: 48px; padding: 0 0.8rem; border: 2px solid var(--a-line); border-radius: 0.6rem; background: var(--a-well); color: var(--a-ink); font: inherit; }
.ask--wall .ask__input { min-height: 64px; border-radius: 14px; padding: 0 18px; }
.ask__input:focus { outline: none; border-color: var(--a-accent); }
.ask__btn { min-height: 48px; padding: 0.4rem 1rem; border: 2px solid var(--a-accent); border-radius: 0.6rem; background: transparent; color: var(--a-accent); font: inherit; font-weight: 700; }
.ask--wall .ask__btn { min-height: 64px; border-radius: 16px; padding: 0.4rem 1.2rem; }
.ask__btn--main { background: var(--a-accent); color: var(--a-on); }
.ask__btn--quiet { border-color: transparent; text-decoration: underline; font-weight: 500; padding-left: 0.3rem; padding-right: 0.3rem; }
.ask__btn:disabled { opacity: 0.5; }
.ask__btn:active { filter: brightness(0.9); }
.ask__who { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
.ask__chip { min-height: 48px; padding: 0.3rem 1rem; border: 2px solid var(--a-line); border-radius: 999px; background: transparent; color: var(--a-ink); font: inherit; }
.ask__chip.is-on { background: var(--a-accent); border-color: var(--a-accent); color: var(--a-on); font-weight: 700; }
.ask__problem { color: var(--a-bad); margin: 0; }
.ask__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.75rem; }
.ask__item { border-top: 2px solid var(--a-line); padding-top: 0.75rem; display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.ask__eyebrow { margin: 0; font-size: 0.8em; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; color: var(--a-accent); overflow-wrap: anywhere; }
.ask__name { margin: 0; font-size: 1.2em; font-weight: 800; overflow-wrap: anywhere; }
.ask__min { font-weight: 600; color: var(--a-soft); font-size: 0.8em; white-space: nowrap; margin-left: 0.4rem; }
.ask__line { margin: 0; }
.ask__muted a { color: var(--a-accent); }
.ask__more summary { min-height: 44px; display: flex; align-items: center; color: var(--a-accent); text-decoration: underline; cursor: pointer; }
.ask__takes { margin: 0 0 0.6rem; padding-left: 1.2rem; }
.ask__how { margin: 0 0 0.5rem; }
.ask__in { margin: 0; color: var(--a-good); font-weight: 700; }
.ask__actions { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
</style>
