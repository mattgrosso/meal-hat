<template>
  <!-- The kitchen wall: its own screen, with none of the course's header,
       teacher or sign-in around it. -->
  <div class="kitchen" :class="{ 'kitchen--cooking': view === 'cook' }">
    <div v-if="state === 'connecting'" class="kitchen__wait">
      <p class="kitchen__wait-line">Getting dinner ready…</p>
    </div>

    <!-- A wall that cannot get in says so, loudly, with what to do. -->
    <div v-else-if="state === 'error'" class="kitchen__wait kitchen__wait--loud" role="alert">
      <h1>The kitchen screen is not connected</h1>
      <p>{{ problem }}</p>
      <button type="button" class="kbtn kbtn--primary" @click="connect">Try again</button>
    </div>

    <template v-else>
      <CookView
        v-if="view === 'cook' && cooking && dinnerFor(cooking.mealId)"
        :hat="hat"
        :dinner="dinnerFor(cooking.mealId)"
        :started-at="cooking.startedAt"
        :fridge-key="data.fridgeKey"
        :house="data.timers"
        :catalog="data.catalog"
        @missing="onMissing"
        :time-choice="cooking.timeChoice"
        @finished="onFinished"
        @quit="onQuit"
      />
      <GroceryView
        v-else-if="screen === 'list'"
        :hat="hat"
        :list="data.list"
        :catalog="data.catalog"
        @dinner="pick('dinner')"
        @changed="loadList"
      />
      <TonightView
        v-else
        @list="pick('list')"
        :hat="hat"
        :data="data"
        :loading="loading"
        :resume="cooking"
        :writing="writing"
        :on-wall="onWall"
        @cook="startCooking"
        @resume="view = 'cook'"
        @refresh="load"
      />
    </template>
  </div>
</template>

<script setup>
// Tonight's dinner, on the wall (Matt, 2026-12-16): "every day Carrie gets
// to the kitchen ready to make dinner and the tablet tells her what to make
// ... She taps 'let's cook it'". See pick.js for what is offered and
// CookView.vue for the cooking.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import TonightView from './TonightView.vue';
import GroceryView from './GroceryView.vue';
import { wallScreen } from './groceries.js';
import { dbGet } from './db.js';
import CookView from './CookView.vue';
import { ensureKitchenSession } from './session.js';
import { loadTonight, readCatalog, todayString } from './data.js';
import { ensureMenu, menuDinner, reportMissing } from './menu.js';
import './kitchen.css';

const NOW = 'enjoyCookingKitchenNow';
const state = ref('connecting');
const problem = ref('');
const hat = ref(null);
const loading = ref(true);
const view = ref('tonight');
const data = reactive({ meals: {}, recipes: {}, log: {}, catalog: {}, timers: {}, fridgeKey: null, menu: null, menuWanted: 0, menuJob: null, cookingNow: null, list: {} });
const writing = ref(false); // a new menu is being written right now
const onWall = ref(false); // the wall tablet's own account, as against a person on a phone
const fromMealHat = ref(false); // this cook was started from Meal Hat's dinner page
const router = useRouter();
const route = useRoute();
const backToMealHat = () => router.push('/');
// A dinner off the menu, in the cook screen's shape.
const dinnerFor = (mealId) => menuDinner(data.menu, data.timers, mealId);
// The dinner being cooked: { mealId, startedAt, timeChoice, date }. It
// outlives a reload (the kiosk reloads itself), but not the day.
const cooking = ref(null);
let refreshTimer = null;
let listTimer = null;

// Which screen the wall shows (Matt, 2026-12-17): the grocery list all day,
// dinner from 4:30 to 8:30 pm (groceries.js wallScreen). Either screen can
// cross to the other; that choice holds for ten minutes, then the clock
// takes over again. Off the wall (a person on a phone) it is always dinner,
// unless the address asks for the list (`?screen=list`).
const clockNow = ref(new Date());
const override = ref(null); // { screen, until }
const askedScreen = ref(null);
const screen = computed(() => {
  if (override.value && override.value.until > clockNow.value.getTime()) return override.value.screen;
  if (askedScreen.value) return askedScreen.value;
  return onWall.value ? wallScreen(clockNow.value) : 'dinner';
});
function pick (which) {
  override.value = { screen: which, until: Date.now() + 10 * 60 * 1000 };
  if (which === 'list') loadList();
}
async function loadList () {
  if (!hat.value) return;
  try {
    const list = (await dbGet(`${hat.value}/shopping-list`)) || {};
    // The catalog comes from the ten-minute copy unless the list names a food it doesn't know.
    const known = data.catalog || {};
    const unknown = Object.values(list).some((row) => row && row.groceryId && !known[row.groceryId]);
    const catalog = await readCatalog(hat.value, unknown ? { maxAgeMs: 0 } : {});
    data.list = list;
    if (catalog) data.catalog = catalog;
  } catch (error) {
    // Read every minute on the wall: a dropped connection (no status) is a
    // warning, retried next minute; a refusal from the database is an error.
    (error && error.status ? console.error : console.warn)('Could not read the grocery list', error);
  }
}

function readCooking () {
  try {
    const saved = JSON.parse(window.localStorage.getItem(NOW) || 'null');
    return saved && saved.date === todayString() && saved.mealId ? saved : null;
  } catch { return null; }
}
function saveCooking (value) {
  cooking.value = value;
  try {
    if (value) window.localStorage.setItem(NOW, JSON.stringify(value));
    else window.localStorage.removeItem(NOW);
  } catch { /* fine */ }
}

async function load () {
  if (!hat.value) return;
  try {
    try {
      Object.assign(data, await loadTonight(hat.value));
    } catch (error) {
      // Refused: somebody else is signed in on this origin. Meal Hat's fridge
      // wall shares it and signs in ANONYMOUSLY when it finds nobody, which
      // can land just after the wall's own sign-in and replace it. Sign in
      // as the wall again (the fridge is content with any session) and retry.
      if (error.status !== 401) throw error;
      hat.value = (await ensureKitchenSession()).hat;
      Object.assign(data, await loadTonight(hat.value));
    }
  } catch (error) {
    // The first load must succeed; a later refresh may fail quietly and keep what it had.
    if (loading.value) { state.value = 'error'; problem.value = `Could not read the meals (${error.message}).`; }
  } finally {
    loading.value = false;
  }
  rewriteMenuIfStale();
}

// The house changed since the menu was written (a fridge check, a receipt, a
// food found missing): ask for a new one, in the background. The old menu
// goes on working meanwhile, since it only ever offers what the cards can make.
async function rewriteMenuIfStale () {
  if (writing.value || view.value === 'cook') return;
  writing.value = true;
  try {
    const fresh = await ensureMenu({ hat: hat.value, fridgeKey: data.fridgeKey, menu: data.menu, wanted: data.menuWanted, job: data.menuJob, data });
    if (fresh) data.menu = fresh;
  } finally {
    writing.value = false;
  }
}

async function connect () {
  state.value = 'connecting';
  try {
    const session = await ensureKitchenSession();
    hat.value = session.hat;
    document.documentElement.classList.toggle('kitchen-wall', session.wall);
    await load();
    if (state.value === 'error') return;
    const saved = readCooking();
    if (saved && dinnerFor(saved.mealId)) { cooking.value = saved; view.value = 'cook'; }
    // Sent here from Meal Hat's own screens to cook one dinner ("Cook it" on
    // a dinner's page: /cook/#/kitchen?cook=<its id>). Start it, and go back
    // to Meal Hat when it is finished or stopped.
    const asked = route.query.cook;
    if (asked) {
      router.replace({ path: '/kitchen' });
      if (!cooking.value && dinnerFor(asked)) { fromMealHat.value = true; startCooking({ mealId: asked, timeChoice: null }); }
    }
    onWall.value = session.wall;
    if (route.query.screen === 'list' || route.query.screen === 'dinner') askedScreen.value = route.query.screen;
    await loadList();
    state.value = 'ready';
  } catch (error) {
    state.value = 'error';
    problem.value = error.code === 'no-key'
      ? 'This tablet has not been given its kitchen key. Ask Matt to set it up again.'
      : error.code === 'refused'
        ? 'Its kitchen key was not accepted. Ask Matt to set it up again.'
        : `${error.message} It will keep trying.`;
    // A wall nobody is watching should mend itself when the network returns.
    if (error.code === 'offline') setTimeout(() => { if (state.value === 'error') connect(); }, 30000);
  }
}

function startCooking ({ mealId, timeChoice }) {
  saveCooking({ mealId, startedAt: Date.now(), timeChoice: timeChoice || null, date: todayString() });
  view.value = 'cook';
}
async function onFinished () {
  saveCooking(null);
  if (fromMealHat.value) return backToMealHat();
  view.value = 'tonight';
  await load();
}
function onQuit () {
  saveCooking(null);
  if (fromMealHat.value) return backToMealHat();
  view.value = 'tonight';
}
// "We don't have that": the card goes, the miss is kept, and the menu is rewritten.
async function onMissing ({ dinner, cardIds }) {
  saveCooking(null);
  view.value = 'tonight';
  await reportMissing({ hat: hat.value, fridgeKey: data.fridgeKey, dinner, cardIds, timers: data.timers }).catch((error) => console.error('Could not report the missing food', error));
  await load();
}

onMounted(() => {
  document.body.classList.add('kitchen-body');
  connect();
  // Fresh fridge and schedule through the day, and a new day's offer after midnight.
  refreshTimer = setInterval(() => { if (state.value === 'ready' && view.value === 'tonight') load(); }, 3 * 60 * 1000);
  // The list changes from phones all day: read it every minute while it is up,
  // and move the clock on so 4:30 brings dinner.
  listTimer = setInterval(() => {
    clockNow.value = new Date();
    if (state.value === 'ready' && view.value !== 'cook' && screen.value === 'list') loadList();
  }, 60 * 1000);
});
onBeforeUnmount(() => {
  document.body.classList.remove('kitchen-body');
  clearInterval(refreshTimer);
  clearInterval(listTimer);
});
</script>
