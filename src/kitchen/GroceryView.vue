<template>
  <main class="glist" :class="{ 'glist--night': night }">
    <header class="glist__top">
      <div class="glist__heading">
        <p class="glist__date">{{ dateLine }}</p>
        <h1 class="glist__title">Grocery list</h1>
      </div>
      <div class="glist__side">
        <div class="glist__count" :aria-label="`${rows.length} things on the list`">
          <span class="glist__count-n">{{ rows.length }}</span>
          <span class="glist__count-u">{{ rows.length === 1 ? 'thing' : 'things' }}</span>
        </div>
        <button type="button" class="glist__link glist__dinner" @click="$emit('dinner')">Dinner &rsaquo;</button>
      </div>
    </header>

    <!-- The list, by kind of food, each kind under its own flat colour. Sized
         to fit the screen: the type comes down a step at a time, and only
         scrolls if even the smallest step will not fit. -->
    <section ref="board" class="glist__board" :style="{ '--g-scale': scale }">
      <p v-if="!rows.length" class="glist__empty">Nothing on the list. Nice.</p>
      <div v-else class="glist__groups">
        <section v-for="group in groups" :key="group.id" class="glist__group" :class="`glist__group--${group.id}`">
          <h2 class="glist__label"><span>{{ group.label }}</span></h2>
          <ul class="glist__items">
            <li v-for="row in group.rows" :key="row.id" class="glist__item">
              <span class="glist__name">{{ row.name }}</span>
              <span v-if="row.quantity > 1" class="glist__qty">&times;{{ row.quantity }}</span>
              <span v-if="row.fresh" class="glist__new">new</span>
            </li>
          </ul>
        </section>
      </div>
    </section>

    <p v-if="note" class="glist__note" role="status">{{ note }}</p>

    <!-- Adding: typed, or said once out loud on the wall. -->
    <section v-if="adding" class="glist__add">
      <form class="glist__form" @submit.prevent="addTyped">
        <input
          ref="box"
          v-model="typed"
          class="glist__input"
          type="text"
          enterkeyhint="done"
          autocomplete="off"
          autocapitalize="sentences"
          placeholder="What do we need?"
          aria-label="What do we need?"
        >
        <button type="submit" class="glist__btn glist__btn--solid" :disabled="!typed.trim() || saving">Add</button>
      </form>
      <div v-if="suggestions.length" class="glist__chips">
        <button v-for="name in suggestions" :key="name" type="button" class="glist__chip" @click="addNames([name])">{{ name }}</button>
      </div>
      <button type="button" class="glist__link" @click="closeAdd">Done</button>
    </section>

    <footer v-else class="glist__actions" :class="{ 'glist__actions--solo': !canListen }">
      <button type="button" class="glist__btn glist__btn--solid glist__btn--big" @click="openAdd">Add something</button>
      <button v-if="canListen" type="button" class="glist__btn glist__btn--big" :class="{ 'glist__btn--live': listening }" @click="listening ? stopListening() : startListening()">
        <i class="bi" :class="listening ? 'bi-soundwave' : 'bi-mic-fill'" aria-hidden="true"></i>
        <span class="glist__btn-text">{{ listening ? (heard || 'Listening…') : 'Say it' }}</span>
      </button>
    </footer>
  </main>
</template>

<script setup>
// The grocery list on the kitchen wall: groceries.js says what it shows and
// how an add is written. It is on the wall most of the day, so it is made to
// look like something you would hang there: a printed list on warm paper,
// grouped by kind under flat colours, dark in the evening.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { groupRows, listRows, planAdd, sayList, splitSpoken, suggestFoods } from './groceries.js';
import { dbPatch } from './db.js';
import { say } from './sound.js';

const props = defineProps({
  hat: { type: String, required: true },
  list: { type: Object, default: () => ({}) },
  catalog: { type: Object, default: () => ({}) }
});
const emit = defineEmits(['dinner', 'changed']);

const now = ref(new Date());
const dateLine = computed(() => now.value.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }));
// Paper by day; ink after 8:30 pm and before 6:30 am, so the wall is not a
// bright white slab in a dark kitchen.
const night = computed(() => {
  const minute = now.value.getHours() * 60 + now.value.getMinutes();
  return minute >= 20 * 60 + 30 || minute < 6 * 60 + 30;
});
const rows = computed(() => listRows(props.list, props.catalog, now.value.getTime()));
const groups = computed(() => groupRows(rows.value));

// --- the typefaces ----------------------------------------------------------------
// Fraunces for the title, Archivo for the list. Loaded only here, once.
const FONTS = 'https://fonts.googleapis.com/css2?family=Archivo:wght@500;600;700;800&family=Fraunces:opsz,wght@9..144,600;9..144,800&display=swap';
function loadFonts () {
  if (document.querySelector('link[data-glist-fonts]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS;
  link.dataset.glistFonts = '1';
  link.onload = () => fit();
  document.head.appendChild(link);
}

// --- fitting the board ------------------------------------------------------------
const board = ref(null);
const scale = ref(1);
async function fit () {
  scale.value = 1;
  await nextTick();
  const el = board.value;
  for (let step = 0; el && step < 10 && el.scrollHeight > el.clientHeight + 1; step += 1) {
    scale.value = Math.round((scale.value - 0.06) * 100) / 100;
    await nextTick();
  }
}
watch(() => rows.value.map((row) => `${row.id}${row.quantity}${row.fresh}`).join('|'), fit);

// --- adding ---------------------------------------------------------------------
const adding = ref(false);
const typed = ref('');
const saving = ref(false);
const note = ref('');
const box = ref(null);
let noteTimer = null;
const suggestions = computed(() => suggestFoods(typed.value, props.catalog));
// The add panel and the note take room from the board: fit again around them.
watch(() => [adding.value, Boolean(note.value), suggestions.value.length], () => nextTick(fit));

function show (text) {
  note.value = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note.value = ''; }, 6000);
}
async function openAdd () {
  adding.value = true;
  await nextTick();
  box.value?.focus();
}
function closeAdd () {
  adding.value = false;
  typed.value = '';
}

/** Puts each name on the list, one write for all of them. */
async function addNames (names, { spoken = false } = {}) {
  const wanted = names.map((name) => String(name).trim()).filter(Boolean);
  if (!wanted.length || saving.value) return;
  saving.value = true;
  try {
    let list = { ...props.list };
    const catalog = { ...props.catalog };
    const updates = {};
    const added = [];
    for (const name of wanted) {
      const plan = planAdd(name, { list, catalog });
      Object.assign(updates, plan.updates);
      list = { ...list, [plan.row.id]: plan.row };
      catalog[plan.food.id] = plan.food;
      added.push(plan.name);
    }
    await dbPatch(props.hat, updates);
    const line = `Added ${sayList(added)}.`;
    show(line);
    if (spoken) say(line);
    typed.value = '';
    emit('changed');
  } catch (error) {
    show(`Could not add that (${error.message}).`);
    if (spoken) say('Sorry, I could not add that.');
  } finally {
    saving.value = false;
  }
}
function addTyped () {
  const text = typed.value.trim();
  if (text) addNames([text]);
}

// --- saying it ------------------------------------------------------------------
// The wall's app hears (KitchenShell, as the cooking screen uses it): one
// phrase, "eggs and milk", then it stops.
const shell = () => (typeof window !== 'undefined' ? window.KitchenShell : null);
const canListen = ref(false);
const listening = ref(false);
const heard = ref('');
function startListening () {
  heard.value = '';
  listening.value = true;
  try { shell().listen(); } catch { listening.value = false; }
}
function stopListening () {
  listening.value = false;
  try { shell()?.stopListening?.(); } catch { /* fine */ }
}
function onHeard (event) {
  if (!event || event.type === 'spoken' || !listening.value) return;
  if (event.type === 'partial') { heard.value = event.text; return; }
  listening.value = false;
  if (event.type === 'final') {
    const names = splitSpoken(event.text);
    if (names.length) addNames(names, { spoken: true });
    else show(`Didn't catch a food in "${event.text}".`);
  } else if (event.type === 'error' && event.text !== 'nothing') {
    show(event.text === 'unavailable' ? 'This screen cannot listen.' : `Could not listen (${event.text}).`);
  }
}

let tick = null;
onMounted(() => {
  loadFonts();
  try { canListen.value = Boolean(shell()?.canListen?.()); } catch { canListen.value = false; }
  window.KitchenHeard = onHeard;
  tick = setInterval(() => { now.value = new Date(); }, 30 * 1000);
  window.addEventListener('resize', fit);
  fit();
});
onBeforeUnmount(() => {
  stopListening();
  if (window.KitchenHeard === onHeard) delete window.KitchenHeard;
  clearInterval(tick);
  clearTimeout(noteTimer);
  window.removeEventListener('resize', fit);
});
</script>

<style scoped>
.glist {
  /* Paper. */
  --g-paper: #f4eee3;
  --g-ink: #1c1a16;
  --g-soft: #6e665a;
  --g-rule: #ddd3c3;
  --g-red: #e23d28;
  /* The kinds: flat, full colours, each with the text colour it carries. */
  --g-produce: #2f9e55;
  --g-dairy: #2f5fe0;
  --g-bread: #f4b80b;
  --g-bread-on: #1c1a16;
  --g-protein: #e23d28;
  --g-pasta: #f07a1a;
  --g-jars: #8a3fc7;
  --g-snacks: #e0457b;
  --g-frozen: #1d8fd8;
  --g-drinks: #0f9d8f;
  --g-house: #7b7266;
  --g-other: #1c1a16;

  /* Exactly the screen: flex: 1 would let a long list stretch it past the bottom. */
  flex: none; display: flex; flex-direction: column; overflow: hidden;
  gap: clamp(14px, 2.6vw, 26px);
  padding: clamp(28px, 6vw, 56px) var(--k-gutter) var(--k-gutter);
  height: 100vh; height: 100dvh; box-sizing: border-box; min-height: 0;
  background: var(--g-paper); color: var(--g-ink);
  font-family: Archivo, Roboto, "Helvetica Neue", Arial, sans-serif;
}

.glist--night {
  --g-paper: #17150f;
  --g-ink: #f1eadc;
  --g-soft: #a39a8b;
  --g-rule: #34302a;
  --g-other: #f1eadc;
  --g-bread-on: #17150f;
}

/* ---- the top ---- */
.glist__top { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
.glist__heading { min-width: 0; }
.glist__date { font-size: var(--k-xs); font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--g-soft); margin-bottom: 0.35em; }

.glist__title {
  font-family: Fraunces, Georgia, "Times New Roman", serif;
  font-weight: 800; font-size: clamp(3rem, 11vw, 6rem); line-height: 0.92; letter-spacing: -0.02em;
  font-variation-settings: "opsz" 144;
}

.glist__count {
  flex: none; display: flex; flex-direction: column; align-items: center; justify-content: center;
  width: clamp(96px, 17vw, 150px); aspect-ratio: 1; border-radius: 50%;
  background: var(--g-red); color: #fff; line-height: 1;
}
.glist__count-n { font-size: clamp(2.6rem, 8.5vw, 4.6rem); font-weight: 800; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.glist__count-u { font-size: var(--k-xs); font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; margin-top: 0.15em; }

/* ---- the list ---- */
.glist__board { flex: 1; min-height: 0; overflow-y: auto; border-top: 4px solid var(--g-ink); padding-top: clamp(18px, 3vw, 28px); }
.glist__groups { columns: 2; column-gap: clamp(28px, 5.5vw, 52px); }
.glist__group { break-inside: avoid; margin-bottom: calc(clamp(18px, 3.4vw, 30px) * var(--g-scale)); }
.glist__label { margin: 0 0 calc(0.35em * var(--g-scale)); line-height: 1; }

.glist__label span {
  display: inline-block; padding: 0.38em 0.6em 0.32em;
  font-size: calc(var(--k-xs) * var(--g-scale)); font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase;
  background: var(--g-kind); color: var(--g-kind-on, #fff);
}
.glist__group--produce { --g-kind: var(--g-produce); }
.glist__group--dairy { --g-kind: var(--g-dairy); }
.glist__group--bread { --g-kind: var(--g-bread); --g-kind-on: var(--g-bread-on); }
.glist__group--protein { --g-kind: var(--g-protein); }
.glist__group--pasta { --g-kind: var(--g-pasta); }
.glist__group--jars { --g-kind: var(--g-jars); }
.glist__group--snacks { --g-kind: var(--g-snacks); }
.glist__group--frozen { --g-kind: var(--g-frozen); }
.glist__group--drinks { --g-kind: var(--g-drinks); }
.glist__group--house { --g-kind: var(--g-house); }
.glist__group--other { --g-kind: var(--g-other); --g-kind-on: var(--g-paper); }
.glist__items { list-style: none; margin: 0; padding: 0; }

.glist__item {
  display: flex; align-items: baseline; gap: 0.4em;
  padding: calc(0.26em * var(--g-scale)) 0;
  border-bottom: 2px solid var(--g-rule);
  font-size: calc(clamp(1.3rem, 4vw, 2rem) * var(--g-scale));
  font-weight: 600; line-height: 1.12; letter-spacing: -0.005em;
}
.glist__name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.glist__qty { font-weight: 800; color: var(--g-kind); font-variant-numeric: tabular-nums; }

.glist__new {
  align-self: center; flex: none;
  font-size: 0.45em; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase;
  padding: 0.3em 0.5em 0.25em; border-radius: 999px; background: var(--g-red); color: #fff;
}
.glist__empty { font-family: Fraunces, Georgia, serif; font-weight: 600; font-size: var(--k-lg); color: var(--g-soft); padding-top: 1em; }

.glist__note { font-size: var(--k-sm); font-weight: 700; text-align: center; color: var(--g-produce); }

/* ---- buttons ---- */
.glist__actions { display: grid; grid-template-columns: 3fr 2fr; align-items: center; gap: clamp(12px, 2.5vw, 22px); padding-right: 60px; }
.glist__actions--solo { grid-template-columns: 1fr; }

.glist__btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 0.45em; min-width: 0;
  min-height: 60px; padding: 0.45em 1em; border-radius: 18px;
  border: 3px solid var(--g-ink); background: transparent; color: var(--g-ink);
  font: inherit; font-size: var(--k-sm); font-weight: 800; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.glist__btn:active { transform: translateY(2px); }
.glist__btn:disabled { opacity: 0.45; }
.glist__btn--solid { background: var(--g-ink); color: var(--g-paper); }
.glist__btn--big { min-height: clamp(76px, 11vw, 100px); font-size: var(--k-md); }
.glist__btn--live { border-color: var(--g-red); color: var(--g-red); }
.glist__btn-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.glist__link {
  background: none; border: 0; padding: 0.4em 0.2em; min-height: 48px;
  font: inherit; font-size: var(--k-xs); font-weight: 700; color: var(--g-soft);
  text-decoration: underline; text-underline-offset: 0.25em; cursor: pointer;
}
.glist__side { flex: none; display: flex; flex-direction: column; align-items: center; }
.glist__dinner { white-space: nowrap; min-height: 40px; padding-bottom: 0; }

/* ---- adding ---- */
.glist__add { display: flex; flex-direction: column; gap: clamp(10px, 2vw, 16px); }
.glist__form { display: flex; gap: 12px; }

.glist__input {
  flex: 1; min-width: 0; min-height: 68px; padding: 0 0.7em; box-sizing: border-box;
  border-radius: 18px; border: 3px solid var(--g-ink); background: transparent; color: var(--g-ink);
  font: inherit; font-size: var(--k-md); font-weight: 600;
  user-select: text; -webkit-user-select: text;
}
.glist__input::placeholder { color: var(--g-soft); }
.glist__input:focus { outline: none; border-color: var(--g-red); }
.glist__chips { display: flex; flex-wrap: wrap; gap: 10px; }

.glist__chip {
  min-height: 52px; padding: 0 1em; border-radius: 999px;
  border: 2px solid var(--g-rule); background: transparent; color: var(--g-ink);
  font: inherit; font-size: var(--k-sm); font-weight: 700; cursor: pointer;
}
.glist__chip:active { background: var(--g-ink); color: var(--g-paper); }
</style>
