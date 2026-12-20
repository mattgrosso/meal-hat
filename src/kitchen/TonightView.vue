<template>
  <main class="tonight">
    <!-- On a phone (a person, not the wall): the way back to the rest of Meal Hat. -->
    <a v-if="!onWall" href="/" class="tonight__home">&lsaquo; Suppergood</a>
    <header class="tonight__top">
      <p class="tonight__day">{{ dayLine }}</p>
      <p class="tonight__clock">{{ clock }}</p>
    </header>
    <button v-if="onWall" type="button" class="kbtn kbtn--quiet tonight__tolist" @click="$emit('list')">Grocery list &rsaquo;</button>

    <!-- A dinner already under way (the screen reloaded mid-cook). -->
    <section v-if="resume && resumeName" class="tonight__block">
      <p class="tonight__eyebrow">Cooking now</p>
      <h1 class="tonight__name">{{ resumeName }}</h1>
      <button type="button" class="kbtn kbtn--primary kbtn--huge" @click="$emit('resume')">Back to cooking</button>
    </section>

    <!-- Dinner is done for today. -->
    <section v-else-if="cookedToday && !another" class="tonight__block">
      <p class="tonight__eyebrow">Dinner tonight</p>
      <h1 class="tonight__name">{{ cookedToday.name }}</h1>
      <p class="tonight__why">Made in {{ cookedToday.tookMinutes }} minutes.</p>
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

    <p v-if="writing" class="tonight__writing">Working out what you can make from the last fridge check…</p>
    <p class="tonight__stamp" role="button" @click="reload">{{ stamp }}</p>
  </main>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { TIME_CHOICES, menuOffers } from './menu.js';
import { logPass, todayString } from './data.js';
import { buildStamp, forceRefresh } from '@/utils/buildStamp.js';
import { primeAudio } from './timers.js';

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

onMounted(() => {
  tick = setInterval(() => {
    const before = today.value;
    now.value = new Date();
    // A new day: forget last night's answers.
    if (todayString(now.value) !== before) { minutes.value = 0; declined.value = []; another.value = false; emit('refresh'); }
  }, 20000);
});
onBeforeUnmount(() => clearInterval(tick));
</script>
