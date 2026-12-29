<template>
  <div ref="root" class="ate">
    <!-- A dinner someone cooked from the kitchen screens and nobody tapped
         Finished on (store/cookingNow.js). "We ate it" does what Finished
         does; nothing leaves the house before that tap. -->
    <section v-if="waiting" class="rv-card ate__card" :class="{ 'is-asked': asked }" data-testid="ate-waiting">
      <p class="rv-label ate__eyebrow">{{ rightNow ? 'Cooking now' : 'Cooked earlier' }}</p>
      <h2 class="rv-title">{{ waiting.name }}</h2>
      <p class="rv-muted">{{ whenText }}</p>
      <template v-if="!rightNow">
        <!-- Carrie, 2026-12-29: ask "if and how we modify the recipe". A change
             goes to "We made it differently" below; not answering is as written. -->
        <p class="ate__q">Did you make it as written?</p>
        <div class="rv-chips">
          <button type="button" class="rv-chip" :class="{ 'is-on': asWritten }" :disabled="saving" data-testid="ate-same" @click="asWritten = !asWritten">Just like this</button>
          <button type="button" class="rv-chip" :class="{ 'is-on': made.open && made.from }" :disabled="saving || made.open" data-testid="ate-differently" @click="openDifferently">We changed it</button>
        </div>
        <template v-if="waiting.kind === 'new' || waiting.kind === 'twist'">
          <p class="ate__q">Would you make it again?</p>
          <div class="rv-chips">
            <button type="button" class="rv-chip" :class="{ 'is-on': verdict === 'again' }" @click="verdict = verdict === 'again' ? null : 'again'">Yes, again</button>
            <button type="button" class="rv-chip" :class="{ 'is-on': verdict === 'no' }" @click="verdict = verdict === 'no' ? null : 'no'">Not for us</button>
          </div>
        </template>
        <template v-else>
          <p class="ate__q">Did you like it?</p>
          <div class="rv-chips">
            <button v-for="choice in LIKES" :key="choice.id" type="button" class="rv-chip" :class="{ 'is-on': liked === choice.id }" @click="liked = liked === choice.id ? null : choice.id">{{ choice.label }}</button>
          </div>
        </template>
        <p class="ate__q">Was there enough?</p>
        <div class="rv-chips">
          <button v-for="choice in AMOUNTS" :key="choice.id" type="button" class="rv-chip" :class="{ 'is-on': amount === choice.id }" @click="amount = amount === choice.id ? null : choice.id">{{ choice.label }}</button>
        </div>
        <label class="ate__q" for="ate-comment">Anything to remember for next time?</label>
        <textarea id="ate-comment" v-model="comment" class="form-control" rows="2" maxlength="500" placeholder="More garlic. Natalie wants it without the spinach." />
        <p v-if="usesText" class="rv-muted ate__uses">"We ate it" takes {{ usesText }} out of the house.</p>
        <p v-if="error" class="rv-problem" role="alert">{{ error }}</p>
        <div class="ate__actions">
          <button type="button" class="btn btn-primary" :disabled="saving || !houseLoaded" data-testid="ate-yes" @click="ateIt">{{ saving ? 'Saving…' : 'We ate it' }}</button>
          <button type="button" class="rv-link" :disabled="saving" data-testid="ate-no" @click="didNotMake">We didn't make it</button>
        </div>
      </template>
    </section>

    <!-- A dinner that was finished: how was it, for each person (Matt,
         2026-12-22: "if we had each gotten a notification that asked us how
         it went"). Its food has already come out of the house. -->
    <section v-else-if="review" class="rv-card ate__card" :class="{ 'is-asked': asked }" data-testid="ate-review">
      <p class="rv-label ate__eyebrow">How was it?</p>
      <h2 class="rv-title">{{ review.name }}</h2>
      <p class="rv-muted">{{ reviewWhen }}</p>
      <p class="ate__q">Did you like it?</p>
      <div class="rv-chips">
        <button v-for="choice in LIKES" :key="choice.id" type="button" class="rv-chip" :class="{ 'is-on': liked === choice.id }" :data-testid="`ate-review-${choice.id}`" @click="liked = liked === choice.id ? null : choice.id">{{ choice.label }}</button>
      </div>
      <label class="ate__q" for="review-comment">Anything to remember for next time?</label>
      <textarea id="review-comment" v-model="comment" class="form-control" rows="2" maxlength="500" placeholder="More garlic. Natalie wants it without the spinach." data-testid="ate-review-comment" />
      <p v-if="error" class="rv-problem" role="alert">{{ error }}</p>
      <div class="ate__actions">
        <button type="button" class="btn btn-primary" :disabled="saving || (!liked && !comment.trim())" data-testid="ate-review-save" @click="sendReview(false)">{{ saving ? 'Saving…' : 'Save' }}</button>
        <button type="button" class="rv-link" :disabled="saving" data-testid="ate-review-skip" @click="sendReview(true)">Skip</button>
      </div>
    </section>

    <!-- "We ate something else": a dinner that was not cooked from the menu,
         tonight or last night (the same reader as the wall's "We made
         something else"). -->
    <section v-if="made.open" class="rv-card" data-testid="ate-else">
      <p class="rv-label ate__eyebrow">{{ made.from ? `How you changed ${made.from.name}` : 'Not from the menu' }}</p>
      <template v-if="made.state === 'confirm'">
        <h2 class="rv-title">{{ made.result.name }}</h2>
        <p class="rv-muted">{{ made.result.uses.length ? 'This comes out of the house:' : 'Nothing comes out of the house for that.' }}</p>
        <ul v-if="made.result.uses.length" class="ate__list">
          <li v-for="use in made.result.uses" :key="use.cardId">
            <span>{{ use.title }} <span class="rv-muted">{{ use.amount }}</span></span>
            <button type="button" class="ate__drop" :aria-label="`Leave ${use.title} alone`" @click="dropUse(use.cardId)">&times;</button>
          </li>
        </ul>
        <div class="ate__actions">
          <button type="button" class="btn btn-primary" :disabled="made.saving" data-testid="ate-else-yes" @click="confirmMade">{{ made.saving ? 'Saving…' : "That's right" }}</button>
          <button type="button" class="rv-link" :disabled="made.saving" @click="made.state = 'idle'">Say it again</button>
        </div>
      </template>
      <template v-else>
        <h2 class="rv-title">{{ made.from ? 'How did you make it?' : 'What did you eat?' }}</h2>
        <div v-if="!made.from" class="rv-chips" role="group" aria-label="When">
          <button type="button" class="rv-chip" :class="{ 'is-on': made.when === 'tonight' }" :aria-pressed="made.when === 'tonight' ? 'true' : 'false'" @click="made.when = 'tonight'">Tonight</button>
          <button type="button" class="rv-chip" :class="{ 'is-on': made.when === 'last' }" :aria-pressed="made.when === 'last' ? 'true' : 'false'" @click="made.when = 'last'">Last night</button>
        </div>
        <form class="ate__form" @submit.prevent="askMade">
          <input v-model="made.text" class="form-control" type="text" aria-label="What you ate" placeholder="We made homemade pizza…" enterkeyhint="done" autocomplete="off" :disabled="made.state === 'working'">
          <button type="submit" class="btn btn-primary" :disabled="!made.text.trim() || made.state === 'working'">{{ made.state === 'working' ? 'Working…' : "That's it" }}</button>
        </form>
        <p v-if="made.state === 'working'" class="rv-muted">Working out what that used…</p>
        <p v-else-if="made.error" class="rv-problem" role="alert">{{ made.error }}</p>
        <p v-else-if="made.from" class="rv-muted">Say what went in and what you left out: "grilled cheese with Swiss on the sourdough, ham in one, no soup".</p>
        <p v-else class="rv-muted">Type it or use the keyboard's mic: "leftovers", "we got takeaway", "pasta with the last of the pesto".</p>
      </template>
      <button type="button" class="rv-link" :disabled="made.saving" @click="closeMade">Never mind</button>
    </section>
    <p v-else-if="fridgeKey" class="ate__else"><button type="button" class="rv-link" data-testid="ate-else-open" @click="openMade">We ate something else</button></p>
  </div>
</template>

<script setup>
// Saying a dinner was eaten from the phone (Matt, 2026-12-22: his daughter
// cooked from the kitchen screens and nobody tapped Finished). See
// store/cookingNow.js. The notice "How was ...?" opens Tonight with
// `?ate=1`, which brings this box into view.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { dbGet } from '@/kitchen/db.js';
import { clearCookingNow, logAteLater, logMadeDifferently, logMadeElse, reviewerId, saveReview, todayString } from '@/kitchen/data.js';
import { askCooked } from '@/kitchen/menu.js';
import { NOW_PATH, cookingRightNow, differentlySaid, progressText, reviewWaiting, unfinished } from '@/store/cookingNow.js';

const props = defineProps({
  hat: { type: String, default: null },
  fridgeKey: { type: String, default: null },
  timers: { type: Object, default: () => ({}) },
  catalog: { type: Object, default: () => ({}) },
  asked: { type: Boolean, default: false } // opened from the notice
});
const emit = defineEmits(['changed']);

const AMOUNTS = [{ id: 'little', label: 'Too little' }, { id: 'right', label: 'About right' }, { id: 'much', label: 'Too much' }];
const root = ref(null);
const record = ref(null);
const log = ref({});
const now = ref(Date.now());
const verdict = ref(null);
const amount = ref(null);
const LIKES = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'Not really' }];
const liked = ref(null);
const comment = ref('');
const asWritten = ref(false); // "Just like this": nothing else to do, it is what "We ate it" assumes
const saving = ref(false);
const error = ref('');
let poll = null;

const waiting = computed(() => unfinished(record.value, log.value, now.value));
// A finished dinner this person has not had their say on (cookingNow.js).
const review = computed(() => (waiting.value ? null : reviewWaiting(log.value, reviewerId(), now.value)));
const reviewWhen = computed(() => {
  const r = review.value;
  if (!r) return '';
  const done = new Date(Number(r.finishedAt));
  const day = done.toDateString() === new Date(now.value).toDateString() ? 'Today' : 'Yesterday';
  return `${day} at ${clock(done.getTime())}. Its food has already come out of the house.`;
});
// The cards must be in hand first, or "We ate it" would take nothing out.
const houseLoaded = computed(() => Object.keys(props.timers || {}).length > 0 || !(waiting.value?.uses || []).length);
const rightNow = computed(() => cookingRightNow(waiting.value, now.value));
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const whenText = computed(() => {
  const r = waiting.value;
  if (!r) return '';
  const started = new Date(r.startedAt);
  const sameDay = started.toDateString() === new Date(now.value).toDateString();
  const yesterday = new Date(now.value - 86400000).toDateString() === started.toDateString();
  const day = sameDay ? '' : yesterday ? 'Yesterday, ' : `${started.toLocaleDateString('en-US', { weekday: 'long' })}, `;
  const by = `Started at ${clock(r.startedAt)}, ${progressText(r)}`;
  return `${day}${sameDay ? by : by.charAt(0).toLowerCase() + by.slice(1)}${rightNow.value ? '.' : `, last step at ${clock(r.at)}.`}`;
});
const usesText = computed(() => {
  const names = (waiting.value?.uses || []).map((use) => props.timers?.[use.cardId]?.title).filter(Boolean);
  if (!names.length) return '';
  return names.length <= 3 ? names.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
});

async function load () {
  if (!props.hat) return;
  now.value = Date.now();
  const [current, recent] = await Promise.all([
    dbGet(`${props.hat}/${NOW_PATH}`).catch(() => undefined),
    dbGet(`${props.hat}/cooking/kitchen/log`, 'orderBy="$key"&limitToLast=10').catch(() => undefined)
  ]);
  if (current !== undefined) record.value = current;
  if (recent !== undefined) log.value = recent || {};
}

async function ateIt () {
  if (saving.value || !waiting.value) return;
  saving.value = true;
  error.value = '';
  try {
    await logAteLater(props.hat, waiting.value, { verdict: verdict.value, amount: amount.value, liked: liked.value, comment: comment.value, fridgeKey: props.fridgeKey, timers: props.timers });
    record.value = null;
    emit('changed');
  } catch (e) {
    console.error('Could not save the dinner', e);
    error.value = 'That did not save. Try again.';
  } finally {
    saving.value = false;
    load();
  }
}
async function sendReview (skipped) {
  const r = review.value;
  if (saving.value || !r) return;
  saving.value = true;
  error.value = '';
  try {
    await saveReview(props.hat, r.id, { liked: liked.value, comment: comment.value, skipped });
    log.value = { ...log.value, [r.id]: { ...r, reviews: { ...(r.reviews || {}), [reviewerId()]: { skipped, at: Date.now() } } } };
    liked.value = null;
    comment.value = '';
  } catch (e) {
    console.error('Could not save how it was', e);
    error.value = 'That did not save. Try again.';
  } finally {
    saving.value = false;
  }
}
async function didNotMake () {
  if (saving.value) return;
  saving.value = true;
  await clearCookingNow(props.hat);
  record.value = null;
  saving.value = false;
}

// --- we ate something else ---------------------------------------------------
// `from`: the unfinished cook it replaces ("We made it differently"), or null.
const made = reactive({ open: false, when: 'tonight', from: null, state: 'idle', text: '', error: '', result: null, saving: false });
function openMade () { Object.assign(made, { open: true, when: new Date().getHours() < 12 ? 'last' : 'tonight', from: null, state: 'idle', text: '', error: '', result: null, saving: false }); }
function openDifferently () {
  if (!waiting.value) return;
  openMade();
  made.from = waiting.value;
}
function closeMade () { made.open = false; }
async function askMade () {
  const text = made.text.trim();
  if (!text || made.state === 'working') return;
  Object.assign(made, { state: 'working', error: '' });
  try {
    const said = made.from ? differentlySaid(made.from, props.timers, text) : text;
    const result = await askCooked({ fridgeKey: props.fridgeKey, said, timers: props.timers, catalog: props.catalog });
    if (!result.understood) { Object.assign(made, { state: 'idle', error: result.reply || 'Could not tell what that was. Say it again in a few words.' }); return; }
    Object.assign(made, { state: 'confirm', result });
  } catch (e) {
    console.warn('Could not work out what was eaten:', e?.message || e);
    Object.assign(made, { state: 'idle', error: 'Could not work that out just now. Try again.' });
  }
}
function dropUse (cardId) { made.result = { ...made.result, uses: made.result.uses.filter((use) => use.cardId !== cardId) }; }
async function confirmMade () {
  if (made.saving || !made.result) return;
  made.saving = true;
  try {
    if (made.from) {
      await logMadeDifferently(props.hat, made.from, { name: made.result.name, uses: made.result.uses, said: made.text, liked: liked.value, comment: comment.value, fridgeKey: props.fridgeKey, timers: props.timers });
      record.value = null;
      liked.value = null;
      comment.value = '';
    } else {
      const date = made.when === 'last' ? todayString(new Date(Date.now() - 86400000)) : todayString();
      await logMadeElse(props.hat, { name: made.result.name, uses: made.result.uses, said: made.text, fridgeKey: props.fridgeKey, timers: props.timers, date });
    }
    made.open = false;
    emit('changed');
    load();
  } catch (e) {
    console.error('Could not save what was eaten:', e);
    Object.assign(made, { saving: false, state: 'idle', error: 'That did not save. Try again.' });
  }
}

async function bringIntoView () {
  if (!props.asked) return;
  await load();
  if (!waiting.value && !review.value && !made.open) openMade();
  await nextTick();
  root.value?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
}

watch(() => props.hat, load);
watch(() => props.asked, bringIntoView);
onMounted(() => {
  if (props.asked) bringIntoView(); else load();
  poll = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
});
onBeforeUnmount(() => clearInterval(poll));
</script>

<style scoped>
.ate__card.is-asked { border-color: #274c77; }
.ate__eyebrow { margin-top: 0; }
.ate__q { font-weight: 700; margin: 0.9rem 0 0.4rem; }
.ate__card textarea { margin-top: 0.2rem; }
label.ate__q { display: block; }
.ate__uses { margin: 0.9rem 0 0; font-size: 0.92rem; }
.ate__actions { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; margin-top: 1rem; }
.ate__form { display: flex; gap: 0.5rem; margin: 0.8rem 0 0.5rem; }
.ate__form .form-control { min-width: 0; flex: 1 1 auto; }
.ate__list { list-style: none; padding: 0; margin: 0.5rem 0 0; }
.ate__list li { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; padding: 0.35rem 0; border-bottom: 1px solid #eef0f2; }
.ate__drop { border: 0; background: none; font-size: 1.4rem; line-height: 1; color: #4a5560; min-width: 44px; min-height: 44px; }
.ate__else { margin: 0.5rem 0 1rem; }
</style>
