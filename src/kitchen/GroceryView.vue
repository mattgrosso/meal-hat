<template>
  <main class="glist">
    <header class="glist__top">
      <div class="glist__heading">
        <p class="glist__eyebrow">Grocery list</p>
        <p class="glist__count">{{ countLine }}</p>
      </div>
      <div class="glist__side">
        <p class="glist__clock">{{ clock }}</p>
        <button type="button" class="kbtn kbtn--quiet glist__switch" @click="$emit('dinner')">Dinner &rsaquo;</button>
      </div>
    </header>

    <!-- The list itself: big enough to read from across the kitchen, and
         sized to fit the screen (it shrinks a step at a time, never scrolls
         unless even the smallest step will not fit). -->
    <section ref="board" class="glist__board" :style="{ '--g-scale': scale }">
      <p v-if="!rows.length" class="glist__empty">Nothing on the list.</p>
      <ul v-else class="glist__items">
        <li v-for="row in rows" :key="row.id" class="glist__item" :class="{ 'glist__item--fresh': row.fresh }">
          <span class="glist__name">{{ row.name }}</span>
          <span v-if="row.quantity > 1" class="glist__qty">&times;{{ row.quantity }}</span>
        </li>
      </ul>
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
        <button type="submit" class="kbtn kbtn--primary" :disabled="!typed.trim() || saving">Add</button>
      </form>
      <div v-if="suggestions.length" class="glist__chips">
        <button v-for="name in suggestions" :key="name" type="button" class="glist__chip" @click="addNames([name])">{{ name }}</button>
      </div>
      <button type="button" class="kbtn kbtn--quiet" @click="closeAdd">Done</button>
    </section>

    <footer v-else class="glist__actions" :class="{ 'glist__actions--solo': !canListen }">
      <button type="button" class="kbtn kbtn--primary kbtn--huge" @click="openAdd">Add something</button>
      <button v-if="canListen" type="button" class="kbtn kbtn--huge" :class="{ 'glist__listening': listening }" @click="listening ? stopListening() : startListening()">
        {{ listening ? (heard || 'Listening…') : 'Say it' }}
      </button>
    </footer>
  </main>
</template>

<script setup>
// The grocery list on the kitchen wall: groceries.js says what it shows and
// how an add is written.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { listRows, planAdd, sayList, splitSpoken, suggestFoods } from './groceries.js';
import { dbPatch } from './db.js';
import { say } from './sound.js';

const props = defineProps({
  hat: { type: String, required: true },
  list: { type: Object, default: () => ({}) },
  catalog: { type: Object, default: () => ({}) }
});
const emit = defineEmits(['dinner', 'changed']);

const now = ref(new Date());
const clock = computed(() => now.value.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
const rows = computed(() => listRows(props.list, props.catalog, now.value.getTime()));
const countLine = computed(() => (rows.value.length === 1 ? '1 thing' : `${rows.value.length} things`));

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
watch(() => rows.value.map((row) => `${row.id}${row.quantity}`).join('|'), fit);

// --- adding ---------------------------------------------------------------------
const adding = ref(false);
const typed = ref('');
const saving = ref(false);
const note = ref('');
const box = ref(null);
let noteTimer = null;
const suggestions = computed(() => suggestFoods(typed.value, props.catalog));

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
.glist { flex: 1; display: flex; flex-direction: column; gap: clamp(16px, 3vw, 28px); padding: var(--k-gutter); min-height: 0; height: 100vh; height: 100dvh; box-sizing: border-box; }
.glist__top { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; }
.glist__heading { display: flex; flex-direction: column; gap: 0.2em; }
.glist__eyebrow { font-size: var(--k-lg); font-weight: 800; letter-spacing: -0.01em; line-height: 1; }
.glist__count { font-size: var(--k-sm); color: var(--k-accent); font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.glist__side { display: flex; flex-direction: column; align-items: flex-end; gap: 0.2em; }
.glist__clock { font-size: var(--k-sm); color: var(--k-muted); font-variant-numeric: tabular-nums; }
.glist__switch { min-height: 44px; padding: 0 0.2em; }

.glist__board { flex: 1; min-height: 0; overflow-y: auto; border-top: 3px solid var(--k-text); padding-top: clamp(10px, 2vw, 18px); }
.glist__items { columns: 2; column-gap: clamp(24px, 5vw, 48px); }
.glist__item {
  break-inside: avoid;
  display: flex; align-items: baseline; gap: 0.4em;
  padding: calc(0.32em * var(--g-scale)) 0;
  border-bottom: 1px solid var(--k-line);
  font-size: calc(var(--k-md) * var(--g-scale));
  line-height: 1.15;
}
.glist__name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
.glist__qty { color: var(--k-accent); font-weight: 800; font-variant-numeric: tabular-nums; }
/* Added in the last day: an orange bar in front, so a new ask stands out. */
.glist__item--fresh .glist__name::before { content: ""; display: inline-block; width: 0.3em; height: 0.9em; margin-right: 0.35em; background: var(--k-accent); border-radius: 2px; vertical-align: -0.08em; }
.glist__empty { font-size: var(--k-md); color: var(--k-muted); padding-top: 1em; }

.glist__note { font-size: var(--k-sm); color: var(--k-good); text-align: center; }

/* Clear of the house bug button in the bottom-right corner. */
.glist__actions { display: grid; grid-template-columns: 2fr 1fr; gap: clamp(12px, 2.5vw, 24px); padding-right: 64px; }
.glist__actions--solo { grid-template-columns: 1fr; }
.glist__actions .kbtn { width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.glist__listening { border-color: var(--k-accent); color: var(--k-accent); }

.glist__add { display: flex; flex-direction: column; gap: clamp(10px, 2vw, 18px); }
.glist__form { display: flex; gap: 12px; }
.glist__input {
  flex: 1; min-width: 0; min-height: 64px; padding: 0 0.7em;
  border-radius: 16px; border: 2px solid var(--k-line); background: var(--k-surface); color: var(--k-text);
  font: inherit; font-size: var(--k-md);
  user-select: text; -webkit-user-select: text;
}
.glist__input:focus { outline: none; border-color: var(--k-accent); }
.glist__chips { display: flex; flex-wrap: wrap; gap: 10px; }
.glist__chip {
  min-height: 52px; padding: 0 1em; border-radius: 999px;
  border: 2px solid var(--k-line); background: var(--k-surface); color: var(--k-text);
  font: inherit; font-size: var(--k-sm); font-weight: 600; cursor: pointer;
}
.glist__chip:active { background: var(--k-accent); border-color: var(--k-accent); color: var(--k-on-accent); }
</style>
