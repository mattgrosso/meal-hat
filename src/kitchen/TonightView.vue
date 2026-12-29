<template>
  <main class="tonight">
    <!-- On a phone (a person, not the wall): the way back to the rest of Meal Hat. -->
    <a v-if="!onWall" href="/" class="tonight__home">&lsaquo; Suppergood</a>
    <header class="tonight__top">
      <p class="tonight__day">{{ dayLine }}</p>
      <p class="tonight__clock">{{ clock }}</p>
    </header>
    <button v-if="onWall" type="button" class="kbtn kbtn--quiet tonight__tolist" @click="$emit('list')">Grocery list &rsaquo;</button>

    <!-- "We made something else tonight" (Matt, 2026-12-20: "tap and just
         tell the app on the tablet on the wall in the kitchen, hey, we made
         homemade pizza tonight ... so that you can subtract those things from
         the household"). Said or typed; it comes back with what it thinks was
         used, and nothing leaves the house until someone taps that it's right. -->
    <!-- "Ask for a dinner" (2026-12-23): name something to make sometime and a
         real recipe is found and suggested (components/AskDinner.vue). -->
    <section v-if="asking" class="tonight__block" data-testid="wall-ask">
      <AskDinner wall :hat="hat" :fridge-key="data.fridgeKey" @changed="$emit('refresh')" />
      <div class="tonight__actions">
        <button type="button" class="kbtn kbtn--huge" @click="asking = false">Back to dinner</button>
      </div>
    </section>

    <section v-else-if="made.open" class="tonight__block made" data-testid="made-else">
      <p class="tonight__eyebrow">{{ made.from ? `Instead of ${made.from.name}` : 'Not from the menu' }}</p>
      <template v-if="made.state === 'confirm'">
        <h1 class="tonight__name">{{ made.result.name }}</h1>
        <p v-if="made.result.uses.length" class="tonight__why">This comes out of the house:</p>
        <p v-else class="tonight__why">Nothing comes out of the house for that.</p>
        <ul v-if="made.result.uses.length" class="made__uses">
          <li v-for="use in made.result.uses" :key="use.cardId">
            <span class="made__food">{{ use.title }}</span>
            <span class="made__amount">{{ use.amount }}</span>
            <button type="button" class="made__drop" :aria-label="`Leave ${use.title} alone`" @click="dropUse(use.cardId)">&times;</button>
          </li>
        </ul>
        <div class="tonight__actions">
          <button type="button" class="kbtn kbtn--primary kbtn--huge" :disabled="made.saving" @click="confirmMade">{{ made.saving ? 'Saving…' : "That's right" }}</button>
          <button type="button" class="kbtn kbtn--huge" :disabled="made.saving" @click="resetMade">Say it again</button>
        </div>
      </template>
      <template v-else-if="made.state === 'working'">
        <h1 class="tonight__ask">Working out what that used…</h1>
        <p class="tonight__why">“{{ made.text }}”</p>
      </template>
      <template v-else>
        <h1 class="tonight__ask">What did you make?</h1>
        <div v-if="!made.from" class="made__when" role="group" aria-label="When">
          <button type="button" class="kbtn" :class="{ 'kbtn--primary': made.when === 'tonight' }" :aria-pressed="made.when === 'tonight' ? 'true' : 'false'" data-testid="made-tonight" @click="made.when = 'tonight'">Tonight</button>
          <button type="button" class="kbtn" :class="{ 'kbtn--primary': made.when === 'last' }" :aria-pressed="made.when === 'last' ? 'true' : 'false'" data-testid="made-last-night" @click="made.when = 'last'">Last night</button>
        </div>
        <p v-if="made.state === 'listening'" class="tonight__why">Listening… {{ made.heard }}</p>
        <p v-else-if="made.error" class="tonight__why made__error" role="alert">{{ made.error }}</p>
        <p v-else-if="made.from" class="tonight__why">Say what went in and what you left out: “grilled cheese with Swiss on the sourdough, ham in one, no soup”.</p>
        <p v-else class="tonight__why">Say it or type it: “we made homemade pizza”, “leftovers”, “we got takeaway”.</p>
        <form class="made__form" @submit.prevent="askMade(made.text)">
          <input v-model="made.text" class="made__input" type="text" aria-label="What you made" placeholder="We made…" enterkeyhint="done" autocomplete="off">
          <button type="submit" class="kbtn" :disabled="!made.text.trim()">That's it</button>
        </form>
        <div class="tonight__actions">
          <button v-if="canListen" type="button" class="kbtn kbtn--primary kbtn--huge" @click="made.state === 'listening' ? stopListening() : startListening()">{{ made.state === 'listening' ? 'Stop listening' : 'Say it' }}</button>
        </div>
      </template>
      <button type="button" class="kbtn kbtn--quiet" :disabled="made.saving" @click="closeMade">Never mind</button>
    </section>

    <!-- A dinner already under way (the screen reloaded mid-cook). -->
    <section v-else-if="resume && resumeName" class="tonight__block">
      <p class="tonight__eyebrow">Cooking now</p>
      <h1 class="tonight__name">{{ resumeName }}</h1>
      <button type="button" class="kbtn kbtn--primary kbtn--huge" @click="$emit('resume')">Back to cooking</button>
    </section>

    <!-- Cooked earlier (here or on a phone) and nobody tapped Finished
         (store/cookingNow.js). "We ate it" does what Finished does. -->
    <section v-else-if="leftOver" class="tonight__block" data-testid="wall-ate">
      <p class="tonight__eyebrow">Cooked earlier</p>
      <h1 class="tonight__name">{{ leftOver.name }}</h1>
      <p class="tonight__why">Nobody tapped Finished. Did you eat it?</p>
      <div class="tonight__actions">
        <button type="button" class="kbtn kbtn--primary kbtn--huge" :disabled="ateSaving" @click="ateIt">{{ ateSaving ? 'Saving…' : 'We ate it' }}</button>
        <button type="button" class="kbtn kbtn--huge" :disabled="ateSaving" data-testid="wall-differently" @click="openDifferently">We made it differently</button>
        <button type="button" class="kbtn kbtn--huge" :disabled="ateSaving" @click="notMade">We didn't make it</button>
      </div>
    </section>

    <!-- Dinner is done for today. -->
    <section v-else-if="cookedToday && !another" class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <h1 class="tonight__name">{{ cookedToday.name }}</h1>
      <p v-if="cookedToday.offMenu" class="tonight__why">Not from the menu. What it used is out of the house.</p>
      <p v-else class="tonight__why">Made in {{ cookedToday.tookMinutes }} minutes.</p>
      <button type="button" class="kbtn kbtn--quiet" @click="another = true">Cook something else</button>
    </section>

    <section v-else-if="loading" class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <p class="tonight__why">Looking at what is in the house…</p>
    </section>

    <section v-else-if="!hasRecipes" class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <p class="tonight__why">No menu yet. Do a fridge check in Suppergood and one follows in a few minutes.</p>
    </section>

    <!-- First: how long does she have? Nothing is offered until she says. -->
    <section v-else-if="!minutes" class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <h1 class="tonight__ask">How long do you have?</h1>
      <div class="tonight__times">
        <button v-for="choice in TIME_CHOICES" :key="choice.minutes" type="button" class="timechoice" @click="choose(choice.minutes)">
          <span class="timechoice__n">{{ choice.label }}</span>
          <span class="timechoice__u">{{ choice.unit }}</span>
        </button>
      </div>
    </section>

    <section v-else-if="!offer" class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <h1 class="tonight__ask">Nothing on the menu fits {{ minutes }} minutes.</h1>
      <button type="button" class="kbtn kbtn--quiet" @click="minutes = 0">Change the time</button>
    </section>

    <!-- The offer: one dinner, and a way to say no. -->
    <section v-else class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <h1 class="tonight__name">{{ offer.name }}</h1>
      <p v-if="offer.kind === 'new' || offer.kind === 'twist'" class="tonight__kind">{{ offer.kind === 'new' ? 'Something new' : 'A twist on one of yours' }}</p>
      <p class="tonight__meta">
        <span class="tonight__minutes">{{ minutesLabel(offer.minutes) }}</span>
        <span v-if="offer.why" class="tonight__why">{{ offer.why }}</span>
      </p>
      <p v-if="offer.note" class="tonight__note">{{ offer.note }}</p>
      <p v-if="offer.have.length" class="tonight__have">In the house: {{ offer.have.join(', ') }}</p>
      <p v-if="offer.unseen.length" class="tonight__have tonight__check">Check you have: {{ offer.unseen.join(', ') }}</p>

      <div class="tonight__actions">
        <button type="button" class="kbtn kbtn--primary kbtn--huge" @click="cook(offer)">Let's cook it</button>
        <button v-if="others.length" type="button" class="kbtn kbtn--huge" @click="pass">Not tonight</button>
      </div>

      <div v-if="others.length" class="tonight__others">
        <p class="tonight__eyebrow">Or</p>
        <button v-for="item in others" :key="item.mealId" type="button" class="other" @click="cook(item)">
          <span class="other__name">{{ item.name }}<span v-if="item.kind === 'new'" class="other__new">new</span></span>
          <span class="other__min">{{ minutesLabel(item.minutes) }}</span>
        </button>
        <button v-if="hidden > 0" type="button" class="kbtn kbtn--quiet tonight__more" @click="showAll = true">Show {{ hidden }} more</button>
      </div>
      <button type="button" class="kbtn kbtn--quiet tonight__change" @click="minutes = 0">I have {{ minutes >= 60 ? '45 or more' : minutes }} minutes. Change</button>
    </section>

    <button v-if="canSayMade" type="button" class="kbtn kbtn--quiet tonight__else" @click="openMade">We made something else</button>
    <button v-if="canSayMade && !asking" type="button" class="kbtn kbtn--quiet tonight__else" data-testid="wall-ask-open" @click="asking = true">Ask for a dinner</button>
    <p v-if="writing" class="tonight__writing">Working out what you can make from the last fridge check…</p>
    <p class="tonight__stamp" role="button" @click="reload">{{ stamp }}</p>
  </main>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { TIME_CHOICES, menuOffers, askCooked } from './menu.js';
import { clearCookingNow, logAteLater, logMadeDifferently, logPass, logMadeElse, todayString } from './data.js';
import { cookingRightNow, differentlySaid, unfinished } from '../store/cookingNow.js';
import { buildStamp, forceRefresh } from '@/utils/buildStamp.js';
import { primeAudio } from './timers.js';
import AskDinner from '@/components/AskDinner.vue';

const minutesLabel = (minutes) => `${Math.round(minutes / 5) * 5 || 5} min`;

const props = defineProps({
  hat: { type: String, default: null },
  data: { type: Object, required: true },
  loading: { type: Boolean, default: false },
  resume: { type: Object, default: null },
  writing: { type: Boolean, default: false },
  onWall: { type: Boolean, default: true }
});
const emit = defineEmits(['cook', 'resume', 'refresh', 'list']);

const minutes = ref(0); // what she said she has; 0 = not asked yet
const declined = ref([]); // meal ids she passed on tonight, in order
const another = ref(false); // "cook something else" after dinner is done
const asking = ref(false); // "Ask for a dinner" is open
const now = ref(new Date());
let tick = null;

const stamp = buildStamp();
const reload = () => forceRefresh();

const dayLine = computed(() => now.value.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }));
const clock = computed(() => now.value.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
const today = computed(() => todayString(now.value));
const resumeName = computed(() => {
  if (!props.resume) return null;
  const dinner = (props.data.menu?.dinners || []).find((d) => `menu-${props.data.menu.madeAt}-${d.id}` === props.resume.mealId);
  return dinner ? dinner.name : null;
});
const hasRecipes = computed(() => usingMenu.value);

const cookedToday = computed(() => Object.values(props.data.log || {})
  .filter((entry) => entry && entry.date === today.value)
  .sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0))[0] || null);

// With a menu (Claude's reading of the house), tonight's dinners come from
// it. Without one yet, from the hat's meals by the old rules.
const usingMenu = computed(() => Boolean(props.data.menu));
const cookedNames = computed(() => Object.values(props.data.log || {}).filter((entry) => entry && entry.date === today.value).map((entry) => entry.name));
const ranked = computed(() => (usingMenu.value
  ? menuOffers(props.data.menu, props.data.timers, { minutes: minutes.value, declined: declined.value, cookedNames: cookedNames.value, now: now.value }).map((offer) => ({ have: [], unseen: [], ...offer }))
  : []));
const offer = computed(() => ranked.value[0] || null);
const showAll = ref(false); // the short list is four; the rest are a tap away
const others = computed(() => ranked.value.slice(1, showAll.value ? undefined : 5));
const hidden = computed(() => Math.max(0, ranked.value.length - 1 - others.value.length));

function choose (value) {
  primeAudio(); // her first tap is what lets a timer chime later
  showAll.value = false;
  minutes.value = value;
}
function cook (item) {
  primeAudio();
  emit('cook', { mealId: item.mealId, timeChoice: minutes.value });
}
function pass () {
  const item = offer.value;
  if (!item) return;
  declined.value = [...declined.value, item.mealId];
  logPass(props.hat, { mealId: item.mealId, name: item.name, minutes: minutes.value });
}

// --- a dinner left without "Finished" -------------------------------------------
const leftOver = computed(() => {
  const record = unfinished(props.data.cookingNow, props.data.log, now.value.getTime());
  return record && !cookingRightNow(record, now.value.getTime()) ? record : null;
});
const ateSaving = ref(false);
async function ateIt () {
  if (ateSaving.value || !leftOver.value) return;
  ateSaving.value = true;
  try { await logAteLater(props.hat, leftOver.value, { fridgeKey: props.data.fridgeKey, timers: props.data.timers }); } catch (error) { console.error('Could not save the dinner', error); }
  ateSaving.value = false;
  emit('refresh');
}
async function notMade () {
  ateSaving.value = true;
  await clearCookingNow(props.hat);
  ateSaving.value = false;
  emit('refresh');
}

// --- we made something else ---------------------------------------------------
// `from`: the unfinished cook it replaces ("We made it differently"), or null.
// `when`: tonight or last night, for something else said the morning after.
const made = reactive({ open: false, when: 'tonight', from: null, state: 'idle', text: '', heard: '', error: '', result: null, saving: false });
const canSayMade = computed(() => !made.open && !props.loading && !(props.resume && resumeName.value) && !leftOver.value && !(cookedToday.value && !another.value) && Boolean(props.data.fridgeKey));
const shell = () => (typeof window !== 'undefined' ? window.KitchenShell : null);
const canListen = ref(false);
function resetMade () { Object.assign(made, { state: 'idle', text: '', heard: '', error: '', result: null, saving: false }); }
function openMade () { resetMade(); Object.assign(made, { open: true, from: null, when: new Date().getHours() < 12 ? 'last' : 'tonight' }); }
function openDifferently () {
  const record = leftOver.value;
  if (!record) return;
  openMade();
  made.from = record;
}
function closeMade () { stopListening(); made.open = false; made.from = null; resetMade(); }
function startListening () {
  made.heard = ''; made.error = ''; made.state = 'listening';
  try { shell().listen(); } catch { made.state = 'idle'; made.error = 'This screen cannot listen. Type it instead.'; }
}
function stopListening () {
  if (made.state === 'listening') made.state = 'idle';
  try { shell()?.stopListening?.(); } catch { /* fine */ }
}
/** What the wall's app reports: { type: listening | partial | final | error | spoken, text }. */
function onHeard (event) {
  if (!event || event.type === 'spoken' || made.state !== 'listening') return;
  if (event.type === 'partial') { made.heard = event.text; return; }
  made.state = 'idle';
  if (event.type === 'final' && String(event.text || '').trim()) askMade(event.text);
  else if (event.type === 'error' && event.text !== 'nothing') made.error = event.text === 'unavailable' ? 'This screen cannot listen. Type it instead.' : `Could not listen (${event.text}).`;
}
async function askMade (said) {
  const text = String(said || '').trim();
  if (!text || made.state === 'working') return;
  Object.assign(made, { text, state: 'working', error: '' });
  try {
    const sent = made.from ? differentlySaid(made.from, props.data.timers, text) : text;
    const result = await askCooked({ fridgeKey: props.data.fridgeKey, said: sent, timers: props.data.timers, catalog: props.data.catalog });
    if (!result.understood) { Object.assign(made, { state: 'idle', error: result.reply || 'Could not tell what that was. Say it again in a few words.' }); return; }
    Object.assign(made, { state: 'confirm', result });
  } catch (error) {
    console.warn('Could not work out what was made:', error?.message || error);
    Object.assign(made, { state: 'idle', error: 'Could not work that out just now. Try again.' });
  }
}
function dropUse (cardId) {
  made.result = { ...made.result, uses: made.result.uses.filter((use) => use.cardId !== cardId) };
}
async function confirmMade () {
  if (made.saving || !made.result) return;
  made.saving = true;
  try {
    if (made.from) {
      await logMadeDifferently(props.hat, made.from, { name: made.result.name, uses: made.result.uses, said: made.text, fridgeKey: props.data.fridgeKey, timers: props.data.timers });
    } else {
      const date = made.when === 'last' ? todayString(new Date(Date.now() - 86400000)) : todayString();
      await logMadeElse(props.hat, { name: made.result.name, uses: made.result.uses, said: made.text, fridgeKey: props.data.fridgeKey, timers: props.data.timers, date });
    }
    made.open = false;
    made.from = null;
    resetMade();
    emit('refresh');
  } catch (error) {
    console.error('Could not save what was made:', error);
    Object.assign(made, { saving: false, error: 'That did not save. Try again.' });
    made.state = 'idle';
  }
}

onMounted(() => {
  try { canListen.value = Boolean(shell()?.canListen?.()); } catch { canListen.value = false; }
  window.KitchenHeard = onHeard;
  tick = setInterval(() => {
    const before = today.value;
    now.value = new Date();
    // A new day: forget last night's answers.
    if (todayString(now.value) !== before) { minutes.value = 0; declined.value = []; another.value = false; emit('refresh'); }
  }, 20000);
});
onBeforeUnmount(() => { clearInterval(tick); if (window.KitchenHeard === onHeard) delete window.KitchenHeard; });
</script>
