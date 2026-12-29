<template>
  <main class="cook">
    <!-- The app's updater will not reload over a `.timer-bar` (appUpdate.js):
         this marks "somebody is cooking" for it. -->
    <span class="timer-bar" hidden></span>
    <header class="cook__top">
      <div class="cook__title">
        <p class="cook__name">{{ dinner.name }}</p>
        <p class="cook__clock">{{ elapsedLabel }}<span v-if="phase !== 'done'"> of about {{ dinner.minutes }} min</span></p>
      </div>
      <button type="button" class="kbtn kbtn--quiet cook__sound" @click="cycleSound">{{ MODE_LABEL[sound] }}</button>
      <button type="button" class="kbtn kbtn--quiet" @click="confirmQuit = true">Stop</button>
    </header>

    <!-- Stopping is two taps: a wet thumb on the wrong corner must not lose her place. -->
    <div v-if="confirmQuit" class="cook__confirm" role="alertdialog">
      <p>Stop cooking {{ dinner.name }}?</p>
      <div class="cook__confirm-actions">
        <button type="button" class="kbtn kbtn--huge" @click="confirmQuit = false">Keep cooking</button>
        <button type="button" class="kbtn kbtn--huge kbtn--danger" @click="quit">Stop</button>
      </div>
    </div>

    <!-- 1. Get everything out. -->
    <section v-if="phase === 'gather'" class="cook__stage">
      <p class="cook__eyebrow">First, get these out</p>
      <p v-if="dinner.note" class="cook__note">{{ dinner.note }}</p>
      <div class="gather">
        <div v-for="group in groups" :key="group.from" class="gather__group">
          <h2 class="gather__from">{{ group.label }}</h2>
          <ul class="gather__list">
            <li v-for="item in group.items" :key="item.cardId || item.item" class="gather__item" :class="{ 'gather__item--missing': item.cardId && notHere.includes(item.cardId) }">
              <span class="gather__name">{{ item.item }}</span>
              <span v-if="item.amount" class="gather__amount">{{ item.amount }}</span>
              <!-- The house record said this was here. If it is not, she says so with one tap. -->
              <button v-if="item.cardId" type="button" class="gather__nothere" :aria-pressed="notHere.includes(item.cardId) ? 'true' : 'false'" @click="toggleNotHere(item.cardId)">{{ notHere.includes(item.cardId) ? 'Not here' : 'Not here?' }}</button>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <!-- 2. One step at a time, readable from across the room. -->
    <section v-else-if="phase === 'steps'" class="cook__stage">
      <p class="cook__eyebrow">Step {{ step + 1 }} of {{ dinner.steps.length }}</p>
      <!-- The step before started a clock that is still running: this one is for when it ends. -->
      <p v-if="waitingOn" class="cook__waiting">When the {{ waitingOn.label.toLowerCase() }} timer ends, in {{ formatSeconds(left(waitingOn)) }}</p>
      <h1 class="cook__step-title">{{ current.title }}</h1>
      <p class="cook__step-text">{{ current.text }}</p>
      <ul v-if="current.needs && current.needs.length" class="cook__needs">
        <li v-for="need in current.needs" :key="need">{{ need }}</li>
      </ul>
      <template v-if="current.how">
        <button v-if="!showHow" type="button" class="kbtn kbtn--quiet cook__how-btn" @click="showHow = true">More detail</button>
        <p v-else class="cook__how">{{ current.how }}</p>
      </template>
    </section>

    <!-- 3. On the table. -->
    <section v-else class="cook__stage cook__stage--done">
      <p class="cook__eyebrow">Dinner is ready</p>
      <h1 class="cook__step-title">{{ dinner.name }}</h1>
      <p class="cook__step-text">{{ dinner.finish }}</p>
      <p class="cook__took">{{ tookMinutes }} minutes, start to table.</p>
      <!-- Every dinner: was it made as written? (Carrie, 2026-12-29: "anytime we
           make something you should ask if and how we modify the recipe".) A
           change goes to the same reader as "We made it differently", and
           after "That's right" only what it says was used leaves the house.
           Not answering means as written. -->
      <div class="cook__verdict" data-testid="cook-as-written">
        <p class="cook__eyebrow">Did you make it as written?</p>
        <div class="cook__verdict-actions">
          <button type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': change.answer === 'same' }" :disabled="change.state === 'working'" data-testid="cook-same" @click="asWritten">Just like this</button>
          <button type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': change.answer === 'changed' }" :disabled="change.state === 'working'" data-testid="cook-changed" @click="openChange">We changed it</button>
        </div>
        <template v-if="change.answer === 'changed'">
          <template v-if="change.state === 'done'">
            <p class="cook__step-text">“{{ change.text }}”</p>
            <p class="cook__took">{{ change.result.uses.length ? `Finished takes out ${usedWords(change.result.uses)}.` : 'Finished takes nothing out of the house.' }}</p>
            <button type="button" class="kbtn kbtn--quiet" @click="change.state = 'confirm'">Change that</button>
          </template>
          <template v-else-if="change.state === 'confirm'">
            <p class="cook__step-text">{{ change.result.uses.length ? 'This comes out of the house:' : 'Nothing comes out of the house for that.' }}</p>
            <ul v-if="change.result.uses.length" class="made__uses" data-testid="cook-change-uses">
              <li v-for="use in change.result.uses" :key="use.cardId">
                <span class="made__food">{{ use.title }}</span>
                <span class="made__amount">{{ use.amount }}</span>
                <button type="button" class="made__drop" :aria-label="`Leave ${use.title} alone`" @click="dropChangeUse(use.cardId)">&times;</button>
              </li>
            </ul>
            <div class="cook__verdict-actions">
              <button type="button" class="kbtn kbtn--primary kbtn--huge" data-testid="cook-change-yes" @click="change.state = 'done'">That's right</button>
              <button type="button" class="kbtn kbtn--huge" @click="change.state = 'idle'">Say it again</button>
            </div>
          </template>
          <p v-else-if="change.state === 'working'" class="cook__step-text">Working out what that used… “{{ change.text }}”</p>
          <template v-else>
            <p v-if="change.state === 'listening'" class="cook__step-text">Listening… {{ change.heard }}</p>
            <p v-else-if="change.error" class="cook__step-text made__error" role="alert">{{ change.error }}</p>
            <p v-else class="cook__took">Say what went in and what you left out: “Swiss instead of cheddar, no soup”.</p>
            <form class="made__form" @submit.prevent="askChange(change.text)">
              <input v-model="change.text" class="made__input" type="text" aria-label="How you changed it" placeholder="We changed…" enterkeyhint="done" autocomplete="off" data-testid="cook-change-text">
              <button type="submit" class="kbtn" :disabled="!change.text.trim()" data-testid="cook-change-send">That's it</button>
            </form>
            <button v-if="canListen" type="button" class="kbtn kbtn--huge" @click="change.state === 'listening' ? stopChangeListening() : listenForChange()">{{ change.state === 'listening' ? 'Stop listening' : 'Say it' }}</button>
          </template>
        </template>
      </div>
      <!-- Every dinner: was there enough? It sizes the next menu (Matt, 2026-12-18). -->
      <div class="cook__verdict">
        <p class="cook__eyebrow">How much was there?</p>
        <div class="cook__amount-actions">
          <button v-for="choice in AMOUNTS" :key="choice.id" type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': amount === choice.id }" @click="amount = amount === choice.id ? null : choice.id">{{ choice.label }}</button>
        </div>
      </div>
      <!-- A new dinner: one answer, and it is how the hat grows. It is also
           the like (data.js reviewFrom). -->
      <div v-if="dinner.kind !== 'standby'" class="cook__verdict">
        <p class="cook__eyebrow">Make it again sometime?</p>
        <div class="cook__verdict-actions">
          <button type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': verdict === 'again' }" @click="verdict = 'again'">Yes, again sometime</button>
          <button type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': verdict === 'no' }" @click="verdict = 'no'">Not for us</button>
        </div>
      </div>
      <!-- One of theirs: did they like it this time? (Matt, 2026-12-22.) -->
      <div v-else class="cook__verdict">
        <p class="cook__eyebrow">Did you like it?</p>
        <div class="cook__verdict-actions">
          <button type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': liked === 'yes' }" data-testid="cook-liked-yes" @click="liked = liked === 'yes' ? null : 'yes'">Yes</button>
          <button type="button" class="kbtn kbtn--huge" :class="{ 'kbtn--primary': liked === 'no' }" @click="liked = liked === 'no' ? null : 'no'">Not really</button>
        </div>
      </div>
      <div class="cook__verdict">
        <label class="cook__eyebrow" for="cook-comment">Anything to remember for next time?</label>
        <textarea id="cook-comment" v-model="comment" class="cook__comment" rows="2" maxlength="500" placeholder="More garlic. Natalie wants it without the spinach." data-testid="cook-comment" />
      </div>
    </section>

    <!-- Every running timer, always on screen, whatever step she is on. -->
    <section v-if="liveTimers.length" class="timers" aria-label="Timers">
      <div v-for="timer in liveTimers" :key="timer.id" class="ktimer" :class="{ 'ktimer--done': left(timer) === 0 }" role="status">
        <span class="ktimer__label">{{ timer.label }}</span>
        <span class="ktimer__time">{{ left(timer) === 0 ? 'Done' : formatSeconds(left(timer)) }}</span>
        <span class="ktimer__actions">
          <button type="button" class="kbtn" @click="addMinute(timer.id)">+1 min</button>
          <button type="button" class="kbtn" :class="{ 'kbtn--primary': left(timer) === 0 }" @click="dismiss(timer.id)">{{ left(timer) === 0 ? 'Got it' : 'Cancel' }}</button>
        </span>
      </div>
    </section>

    <!-- The helper: a button, never a requirement. Out loud where the wall
         can listen, typed anywhere. -->
    <section v-if="ask.open" class="askpanel" :class="{ 'askpanel--live': ask.talking }">
      <p v-if="ask.state === 'listening'" class="askpanel__status">Listening… <span class="askpanel__heard">{{ ask.heard }}</span></p>
      <p v-else-if="ask.state === 'thinking'" class="askpanel__status">Thinking…</p>
      <p v-else-if="ask.error" class="askpanel__status askpanel__status--error">{{ ask.error }}</p>
      <template v-if="lastTurn">
        <p class="askpanel__q">{{ lastTurn.q }}</p>
        <p class="askpanel__a">{{ lastTurn.a }}</p>
      </template>
      <p v-else-if="ask.state === 'idle' && !ask.error" class="askpanel__hint">{{ canListen ? 'Ask anything about this dinner. Out loud you can also say "next", "back", "repeat that" or "start the timer".' : 'Ask anything about this dinner.' }}</p>
      <form class="askpanel__form" @submit.prevent="sendTyped">
        <input v-model="ask.typing" class="askpanel__input" type="text" enterkeyhint="send" autocomplete="off" placeholder="Type a question" aria-label="Type a question">
        <button type="submit" class="kbtn" :disabled="!ask.typing.trim() || ask.state === 'thinking'">Ask</button>
      </form>
      <div class="askpanel__actions">
        <button v-if="canListen" type="button" class="kbtn" :class="{ 'kbtn--primary': !ask.talking }" @click="ask.talking ? stopTalking() : startTalking()">{{ ask.talking ? 'Stop listening' : 'Ask out loud' }}</button>
        <button type="button" class="kbtn" @click="closeAsk">Close</button>
      </div>
    </section>

    <footer class="cook__foot">
      <p v-if="phase === 'steps' && next" class="cook__next"><span class="cook__next-label">Then</span> {{ next.title }}<span v-if="next.timer"> · {{ next.timer.minutes }} min timer</span></p>
      <p v-else-if="phase === 'gather'" class="cook__next"><span class="cook__next-label">Then</span> {{ dinner.steps[0].title }}</p>
      <p v-else-if="phase === 'steps'" class="cook__next"><span class="cook__next-label">Then</span> dinner is ready</p>

      <div v-if="!ask.open && phase !== 'done'" class="cook__ask-row">
        <button v-if="canListen" type="button" class="kbtn" @click="startTalking">Talk to it</button>
        <button type="button" class="kbtn" @click="ask.open = true">Ask a question</button>
      </div>
      <div class="cook__buttons">
        <button v-if="phase !== 'gather'" type="button" class="kbtn kbtn--huge cook__back" @click="back">Back</button>
        <button v-if="phase === 'gather' && notHere.length" type="button" class="kbtn kbtn--primary kbtn--huge cook__go" @click="reportNotHere">We don't have {{ notHere.length === 1 ? 'that' : 'those' }}. Pick another dinner</button>
        <button v-else-if="phase === 'gather'" type="button" class="kbtn kbtn--primary kbtn--huge cook__go" @click="forward">Got it all. Start</button>
        <template v-else-if="phase === 'steps'">
          <button v-if="current.timer && !timerStartedHere" type="button" class="kbtn kbtn--primary kbtn--huge cook__go" @click="startTimerAndGo">Done. Start {{ current.timer.minutes }} min timer</button>
          <button v-else type="button" class="kbtn kbtn--primary kbtn--huge cook__go" @click="forward">{{ step === dinner.steps.length - 1 ? 'Done. Dinner is ready' : 'Done. Next' }}</button>
        </template>
        <button v-else type="button" class="kbtn kbtn--primary kbtn--huge cook__go" :disabled="saving || changePending" data-testid="cook-finished" @click="finish">{{ saving ? 'Saving…' : changePending ? 'Say how you changed it first' : 'Finished' }}</button>
      </div>
      <button v-if="phase === 'steps' && current.timer && !timerStartedHere" type="button" class="kbtn kbtn--quiet cook__skip" @click="forward">Next without the timer</button>
    </footer>
  </main>
</template>

<script setup>
// Cooking a dinner from the wall. The screen carries everything (Matt,
// 2026-12-16: "the app needs to be able to function and give her all the
// info she needs without relying on the voice"): what to get out, then one
// titled step at a time in type she can read from the stove, timers that
// stay on screen whatever step she is on, and what comes next.
//
// A step with a timer ENDS at the moment the timer should start, so its
// button does both: "Done. Start 9 min timer" starts the clock and moves on
// to what she does while it runs.
//
// Where she is (phase, step, timers) is kept in localStorage: the kiosk
// reloads itself for updates and after a crash, and timers are wall-clock,
// so a reload mid-boil comes back with the right time left.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { createTimer, extend, formatSeconds, primeAudio, remaining } from './timers.js';
import { MODE_LABEL, nextSoundMode, ring, say, soundMode } from './sound.js';
import { askContext, askDinner, passOnAppRequest, stepAloud, voiceOrder } from './ask.js';
import { speakable } from './voice.js';
import { clearBusy, markBusy } from '@/utils/appUpdate.js';
import { clearCookingNow, logCooked, saveCookingNow } from './data.js';
import { askCooked } from './menu.js';
import { differentlySaid } from '../store/cookingNow.js';

const props = defineProps({
  hat: { type: String, required: true },
  dinner: { type: Object, required: true },
  startedAt: { type: Number, required: true },
  fridgeKey: { type: String, default: null },
  house: { type: Object, default: () => ({}) }, // the fridge's cards, by id
  catalog: { type: Object, default: () => ({}) }, // for reading "We changed it"
  timeChoice: { type: Number, default: null }
});
const emit = defineEmits(['finished', 'quit', 'missing']);

const STORE = 'enjoyCookingKitchenCook';
const FROM_LABEL = { house: 'In the house', fridge: 'Fridge', freezer: 'Freezer', pantry: 'Cupboard', tools: 'Tools' };
const RING_EVERY_MS = 6000;
const RING_FOR_MS = 3 * 60 * 1000;

const phase = ref('gather'); // gather | steps | done
const step = ref(0);
const timers = ref([]);
const startedSteps = ref([]); // step indexes whose timer has been started
const showHow = ref(false);
const confirmQuit = ref(false);
const saving = ref(false);
const verdict = ref(null); // for a new dinner: 'again' | 'no'
const AMOUNTS = [{ id: 'little', label: 'Too little' }, { id: 'right', label: 'About right' }, { id: 'much', label: 'Too much' }];
const amount = ref(null); // 'little' | 'right' | 'much', or not said
const liked = ref(null); // one of theirs: 'yes' | 'no', or not said
const comment = ref('');
const notHere = ref([]); // cards she says are not actually in the house
const toggleNotHere = (cardId) => { notHere.value = notHere.value.includes(cardId) ? notHere.value.filter((id) => id !== cardId) : [...notHere.value, cardId]; };
function reportNotHere () {
  forget();
  clearCookingNow(props.hat);
  emit('missing', { dinner: props.dinner, cardIds: notHere.value });
}
const sound = ref(soundMode());
const now = ref(Date.now());
const finishedAt = ref(null);
const lastRing = {}; // timer id → when it last chimed
let tick = null;

const current = computed(() => props.dinner.steps[step.value] || props.dinner.steps[0]);
const next = computed(() => props.dinner.steps[step.value + 1] || null);
const waitingOn = computed(() => liveTimers.value.find((timer) => timer.stepIndex === step.value - 1 && left(timer) > 0) || null);
const timerStartedHere = computed(() => startedSteps.value.includes(step.value));
const liveTimers = computed(() => timers.value.filter((timer) => !timer.dismissed));
const groups = computed(() => Object.keys(FROM_LABEL)
  .map((from) => ({ from, label: FROM_LABEL[from], items: (props.dinner.gather || []).filter((item) => item.from === from) }))
  .filter((group) => group.items.length));

const left = (timer) => remaining(timer, now.value);
const elapsedLabel = computed(() => formatSeconds(((finishedAt.value || now.value) - props.startedAt) / 1000));
const tookMinutes = computed(() => Math.max(1, Math.round(((finishedAt.value || now.value) - props.startedAt) / 60000)));

// --- remembering where she is ------------------------------------------------
function save () {
  try {
    window.localStorage.setItem(STORE, JSON.stringify({
      mealId: props.dinner.mealId,
      startedAt: props.startedAt,
      phase: phase.value,
      step: step.value,
      timers: timers.value,
      startedSteps: startedSteps.value,
      finishedAt: finishedAt.value
    }));
  } catch { /* fine */ }
}
function restore () {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORE) || 'null');
    if (!saved || saved.mealId !== props.dinner.mealId || saved.startedAt !== props.startedAt) return;
    phase.value = ['gather', 'steps', 'done'].includes(saved.phase) ? saved.phase : 'gather';
    step.value = Math.min(Math.max(0, Number(saved.step) || 0), props.dinner.steps.length - 1);
    timers.value = Array.isArray(saved.timers) ? saved.timers : [];
    startedSteps.value = Array.isArray(saved.startedSteps) ? saved.startedSteps : [];
    finishedAt.value = saved.finishedAt || null;
  } catch { /* start fresh */ }
}
const forget = () => { try { window.localStorage.removeItem(STORE); } catch { /* fine */ } };
watch([phase, step, timers, startedSteps, finishedAt], save, { deep: true });
// ...and, for the household, which dinner and how far (store/cookingNow.js):
// so a dinner nobody tapped Finished on can still be said eaten from any
// phone, and the notifications can ask how it was.
const shareProgress = () => saveCookingNow(props.hat, { dinner: props.dinner, startedAt: props.startedAt, phase: phase.value, step: step.value, timeChoice: props.timeChoice });
watch([phase, step], shareProgress);

// --- moving through it ---------------------------------------------------------
function forward () {
  primeAudio();
  showHow.value = false;
  if (phase.value === 'gather') { phase.value = 'steps'; step.value = 0; return; }
  if (step.value < props.dinner.steps.length - 1) { step.value += 1; return; }
  finishedAt.value = Date.now();
  phase.value = 'done';
}
function back () {
  showHow.value = false;
  if (phase.value === 'done') { phase.value = 'steps'; finishedAt.value = null; return; }
  if (step.value > 0) step.value -= 1;
  else phase.value = 'gather';
}
function startTimerAndGo () {
  const spec = current.value.timer;
  timers.value = [...timers.value, createTimer({ label: spec.label, seconds: Math.round(spec.minutes * 60), stepIndex: step.value })];
  startedSteps.value = [...startedSteps.value, step.value];
  forward();
}
const addMinute = (id) => { timers.value = timers.value.map((timer) => (timer.id === id ? extend(timer, 60) : timer)); delete lastRing[id]; };
const dismiss = (id) => { timers.value = timers.value.map((timer) => (timer.id === id ? { ...timer, dismissed: true } : timer)); };
const cycleSound = () => { primeAudio(); sound.value = nextSoundMode(sound.value); };

// --- "Did you make it as written?" ---------------------------------------------
// answer: null (not said: as written) | 'same' | 'changed'.
// state: idle | listening | working | confirm (the reader's answer) | done ("That's right").
const change = reactive({ answer: null, state: 'idle', text: '', heard: '', error: '', result: null });
const changePending = computed(() => change.answer === 'changed' && change.state !== 'done');
const usedWords = (uses) => {
  const names = uses.map((use) => use.title);
  return names.length <= 3 ? names.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
};
function asWritten () {
  stopChangeListening();
  Object.assign(change, { answer: change.answer === 'same' ? null : 'same', state: 'idle', error: '', result: null });
}
function openChange () {
  if (change.answer === 'changed') { stopChangeListening(); Object.assign(change, { answer: null, state: 'idle', error: '', result: null }); return; }
  Object.assign(change, { answer: 'changed', state: 'idle', error: '', result: null });
}
function listenForChange () {
  Object.assign(change, { state: 'listening', heard: '', error: '' });
  try { shell().listen(); } catch { Object.assign(change, { state: 'idle', error: 'This screen cannot listen. Type it instead.' }); }
}
function stopChangeListening () {
  if (change.state !== 'listening') return;
  change.state = 'idle';
  try { shell()?.stopListening?.(); } catch { /* fine */ }
}
async function askChange (said) {
  const text = String(said || '').trim();
  if (!text || change.state === 'working') return;
  Object.assign(change, { text, state: 'working', error: '' });
  try {
    const record = { name: props.dinner.name, uses: props.dinner.uses };
    const result = await askCooked({ fridgeKey: props.fridgeKey, said: differentlySaid(record, props.house, text), timers: props.house, catalog: props.catalog });
    if (!result.understood) { Object.assign(change, { state: 'idle', error: result.reply || 'Could not tell what changed. Say it again in a few words.' }); return; }
    Object.assign(change, { state: 'confirm', result });
  } catch (error) {
    console.warn('Could not work out the change:', error?.message || error);
    Object.assign(change, { state: 'idle', error: 'Could not work that out just now. Try again, or tap Just like this.' });
  }
}
function dropChangeUse (cardId) { change.result = { ...change.result, uses: change.result.uses.filter((use) => use.cardId !== cardId) }; }

async function finish () {
  if (changePending.value) return;
  saving.value = true;
  try {
    const changed = change.answer === 'changed' && change.state === 'done' ? { said: change.text, name: change.result.name, uses: change.result.uses } : null;
    await logCooked(props.hat, { dinner: props.dinner, startedAt: props.startedAt, finishedAt: finishedAt.value || Date.now(), timeChoice: props.timeChoice, verdict: verdict.value, amount: amount.value, liked: liked.value, comment: comment.value, fridgeKey: props.fridgeKey, timers: props.house, changed });
  } catch (error) {
    // Dinner is on the table either way; the log is a nicety.
    console.error('Could not save the dinner', error);
  }
  forget();
  emit('finished');
}
function quit () {
  forget();
  clearCookingNow(props.hat);
  emit('quit');
}

// --- asking, out loud or typed ---------------------------------------------------
// Out loud needs the wall's own app (KitchenShell: Android hears and speaks;
// an embedded browser can do neither). One tap starts a conversation: it
// listens, obeys or answers, speaks, and listens again, until she says
// "thanks" or "stop", taps Stop listening, or says nothing.
const shell = () => (typeof window !== 'undefined' ? window.KitchenShell : null);
const canListen = ref(false);
const ask = reactive({ open: false, talking: false, state: 'idle', heard: '', typing: '', error: '', turns: [] });
const lastTurn = computed(() => ask.turns[ask.turns.length - 1] || null);
let afterSpeech = null; // what to do when the wall has finished speaking

function listen () {
  ask.state = 'listening';
  ask.heard = '';
  ask.error = '';
  try { shell().listen(); } catch { ask.talking = false; ask.state = 'idle'; }
}
function startTalking () {
  primeAudio();
  ask.open = true;
  ask.talking = true;
  listen();
}
function stopTalking () {
  ask.talking = false;
  ask.state = 'idle';
  afterSpeech = null;
  try { shell()?.stopListening?.(); shell()?.stopSpeaking?.(); } catch { /* fine */ }
}
function closeAsk () {
  stopTalking();
  ask.open = false;
}
/** Speaks, and (in a conversation) listens again once the speaking is over. */
function speakThenListen (text) {
  if (!ask.talking) return;
  ask.state = 'speaking';
  afterSpeech = () => { if (ask.talking) listen(); };
  say(speakable(text));
  // If the wall never reports the end of speech, do not sit deaf for ever.
  const mine = afterSpeech;
  setTimeout(() => { if (afterSpeech === mine && ask.state === 'speaking') { afterSpeech = null; mine(); } }, 4000 + text.length * 80);
}
async function question (text, { spoken = false } = {}) {
  ask.state = 'thinking';
  ask.error = '';
  try {
    const history = ask.turns.slice(-3).flatMap((turn) => [{ role: 'you', text: turn.q }, { role: 'claude', text: turn.a }]);
    const { answer, forTheApp } = await askDinner({ context: askContext(props.dinner, phase.value, step.value, timers.value, Date.now()), question: text, history, voice: spoken });
    // A request to change the app goes where the bug button's reports go.
    if (forTheApp) passOnAppRequest({ request: forTheApp, said: text, dinner: props.dinner?.name }).catch((error) => console.error('Could not pass the request on:', error));
    ask.turns.push({ q: text, a: answer });
    if (spoken && ask.talking) speakThenListen(answer);
    else ask.state = 'idle';
  } catch (error) {
    ask.error = `Could not get an answer (${error.message}).`;
    ask.state = 'idle';
    if (ask.talking) speakThenListen('Sorry, I could not get an answer.');
  }
}
function sendTyped () {
  const text = ask.typing.trim();
  if (!text) return;
  ask.typing = '';
  question(text);
}
function obey (order) {
  if (order === 'stop') { stopTalking(); return; }
  if (order === 'next' && phase.value !== 'done') {
    if (phase.value === 'steps' && current.value.timer && !timerStartedHere.value) startTimerAndGo(); else forward();
  } else if (order === 'back') back();
  else if (order === 'timer' && phase.value === 'steps' && current.value.timer && !timerStartedHere.value) {
    const label = current.value.timer;
    startTimerAndGo();
    speakThenListen(`${label.minutes} minute ${label.label.toLowerCase()} timer started. ${phase.value === 'steps' ? stepAloud(props.dinner, step.value) : ''}`);
    return;
  }
  const line = phase.value === 'steps' ? stepAloud(props.dinner, step.value) : phase.value === 'done' ? `Dinner is ready. ${props.dinner.finish}` : 'First, get everything out.';
  speakThenListen(line);
}
/** What the wall's app reports: { type: listening | partial | final | error | spoken, text }. */
function heard (event) {
  if (!event) return;
  if (event.type === 'spoken') { const then = afterSpeech; afterSpeech = null; then?.(); return; }
  // Saying how the recipe was changed, on the finish screen.
  if (change.state === 'listening') {
    if (event.type === 'partial') { change.heard = event.text; return; }
    if (event.type === 'listening') return;
    change.state = 'idle';
    if (event.type === 'final' && String(event.text || '').trim()) askChange(event.text);
    else if (event.type === 'error' && event.text !== 'nothing') change.error = event.text === 'unavailable' ? 'This screen cannot listen. Type it instead.' : `Could not listen (${event.text}).`;
    return;
  }
  if (!ask.talking) return;
  if (event.type === 'partial') ask.heard = event.text;
  else if (event.type === 'final') {
    ask.heard = event.text;
    const order = voiceOrder(event.text);
    if (order) obey(order); else question(event.text, { spoken: true });
  } else if (event.type === 'error') {
    // Said nothing: the conversation is over, quietly. Anything else: say why.
    ask.talking = false;
    ask.state = 'idle';
    if (event.text !== 'nothing') ask.error = event.text === 'unavailable' ? 'This screen cannot listen yet.' : `Could not listen (${event.text}).`;
  }
}

// --- the clock ----------------------------------------------------------------
function everySecond () {
  now.value = Date.now();
  for (const timer of liveTimers.value) {
    if (left(timer) > 0) continue;
    const over = now.value - timer.endsAt;
    const last = lastRing[timer.id];
    // Rings when it ends and keeps ringing until she says "Got it" (for three minutes).
    if (over <= RING_FOR_MS && (!last || now.value - last >= RING_EVERY_MS)) {
      ring(sound.value, `${timer.label} is done.`, { first: !last });
      lastRing[timer.id] = now.value;
    }
  }
}

onMounted(() => {
  // Someone is cooking: the app's updater must not reload under her.
  markBusy('cooking');
  restore();
  shareProgress();
  // The wall's own app keeps this screen in front while dinner is being made.
  try { window.KitchenShell?.cooking?.(true); } catch { /* not on the wall */ }
  try { canListen.value = Boolean(shell()?.canListen?.()); } catch { canListen.value = false; }
  window.KitchenHeard = heard;
  // A timer that ended while the page was reloading has already rung, or is too old to.
  tick = setInterval(everySecond, 1000);
});
onBeforeUnmount(() => {
  clearBusy('cooking');
  clearInterval(tick);
  stopTalking();
  if (window.KitchenHeard === heard) delete window.KitchenHeard;
  try { window.KitchenShell?.cooking?.(false); } catch { /* not on the wall */ }
});
</script>
