<template>
  <div class="notifications-screen">
    <Header headerText="Notifications"/>
    <div class="rv-body">
      <!-- This phone first: nothing below reaches it until it is on. -->
      <section class="notify-device" :class="{ 'is-on': on }">
        <i :class="on ? 'bi bi-bell-fill' : 'bi bi-bell-slash'" aria-hidden="true"/>
        <span class="notify-device__words">
          <strong>{{ on ? 'On for this phone' : 'Off for this phone' }}</strong>
          <span>{{ on ? 'A test notice arrives within fifteen minutes of turning them on.' : 'Turn them on here, then pick what you want below.' }}</span>
        </span>
      </section>
      <button v-if="!on" type="button" class="notify-go" :disabled="working" data-testid="notify-on" @click="turnOn">{{ working ? 'Turning on…' : 'Turn on notifications' }}</button>
      <p v-if="message" class="rv-problem" role="alert">{{ message }}</p>

      <h2 class="rv-label">What to tell you</h2>
      <p class="rv-muted notify-each">Each person picks their own, on their own phone.</p>
      <ul class="notify-kinds" data-testid="notify-kinds">
        <li v-for="kind in KINDS" :key="kind.id">
          <label class="notify-row">
            <span class="notify-row__words">
              <span class="notify-row__name">{{ kind.label }}</span>
              <span class="notify-row__line">{{ kind.detail }}</span>
            </span>
            <input type="checkbox" role="switch" class="notify-switch" :checked="kindIsOn(wants, kind.id)" :disabled="saving" :data-testid="`notify-${kind.id}`" @change="setWant(kind.id, $event.target.checked)">
          </label>
          <!-- Matt, 2026-12-17: "Carrie should get to pick the time". -->
          <label v-if="kind.id === 'prep' && wants.prep" class="notify-time">
            <span>Tell me at</span>
            <select :value="prepAt" :disabled="saving" data-testid="notify-prep-at" @change="setPrepAt(Number($event.target.value))">
              <option v-for="at in PREP_TIMES" :key="at" :value="at">{{ clockText(at) }}</option>
            </select>
          </label>
        </li>
      </ul>

      <p v-if="on" class="rv-foot"><button type="button" class="rv-link" :disabled="working" @click="turnOff">Turn them off for this phone</button></p>
    </div>
  </div>
</template>

<script>
// Matt, 2026-12-16: "notifications that prompt me to shop and her to cook",
// and "a prompt to tell me to do a read through of the food in the house."
// Six notices (the last two, 2026-12-22, on until turned off), each a thing a person turns on for themselves; when each is
// sent is aws-lambda/push/plan.mjs. This screen saves the choices and this
// device's subscription at <hat>/push/<uid>.
import { get, ref, set, update, remove } from 'firebase/database';
import { auth, db } from '@/firebase';
import Header from '@/components/Header.vue';
import { KINDS, kindIsOn, deviceSubscribed, subscribeThisDevice, unsubscribeThisDevice } from '@/utils/push.js';

// 6 am to 2 pm by half hours; the Lambda reads the same range (prepTimeOf).
const PREP_TIMES = Array.from({ length: 17 }, (_, i) => 6 * 60 + i * 30);
const clockText = (at) => `${((Math.floor(at / 60) + 11) % 12) + 1}:${String(at % 60).padStart(2, '0')} ${at < 720 ? 'am' : 'pm'}`;

export default {
  name: 'Notifications',
  components: { Header },
  data () {
    return { KINDS, PREP_TIMES, wants: {}, prepAt: 540, on: false, working: false, saving: false, message: '' };
  },
  computed: {
    hat () { return this.$store.state.databaseTopKey; },
    mine () { return this.hat && auth.currentUser ? `${this.hat}/push/${auth.currentUser.uid}` : null; }
  },
  watch: {
    hat: { immediate: true, handler () { this.load(); } }
  },
  methods: {
    async load () {
      this.on = await deviceSubscribed();
      if (!this.mine) return;
      try {
        this.wants = (await get(ref(db, `${this.mine}/wants`))).val() || {};
        const at = (await get(ref(db, `${this.mine}/prepAt`))).val();
        if (PREP_TIMES.includes(at)) this.prepAt = at;
      } catch { /* nothing chosen yet */ }
    },
    async setWant (kind, value) {
      if (!this.mine) return;
      this.saving = true;
      this.wants = { ...this.wants, [kind]: value };
      try {
        // The two that are on until turned off must keep an explicit false.
        const keep = KINDS.find((k) => k.id === kind)?.onUnlessOff ? Boolean(value) : (value || null);
        await update(ref(db, this.mine), { [`wants/${kind}`]: keep, label: this.$store.state.userEmail || '' });
      } catch (error) {
        this.message = `Could not save that: ${error.message || error}`;
      } finally {
        this.saving = false;
      }
    },
    clockText,
    kindIsOn,
    async setPrepAt (at) {
      if (!this.mine || !PREP_TIMES.includes(at)) return;
      this.prepAt = at;
      try {
        await update(ref(db, this.mine), { prepAt: at });
      } catch (error) {
        this.message = `Could not save that: ${error.message || error}`;
      }
    },
    // From the tap itself: iOS only asks for permission inside one.
    async turnOn () {
      this.working = true;
      this.message = '';
      try {
        const { id, record } = await subscribeThisDevice();
        await set(ref(db, `${this.mine}/subscriptions/${id}`), record);
        // The Lambda says hello to this device on its next sweep: the delivery test.
        await update(ref(db, this.mine), { hello: id, label: this.$store.state.userEmail || '' });
        this.on = true;
      } catch (error) {
        this.message = error.message || String(error);
      } finally {
        this.working = false;
      }
    },
    async turnOff () {
      this.working = true;
      try {
        const id = await unsubscribeThisDevice();
        if (id) await remove(ref(db, `${this.mine}/subscriptions/${id}`));
        this.on = false;
      } catch (error) {
        this.message = error.message || String(error);
      } finally {
        this.working = false;
      }
    }
  }
};
</script>

<style scoped>
.notify-device { display: flex; align-items: center; gap: 0.9rem; padding: 1rem; border-radius: 0.9rem; background: #f3f6fa; }
.notify-device .bi { font-size: 1.6rem; color: #8a949e; flex: 0 0 auto; }
.notify-device.is-on .bi { color: #274c77; }
.notify-device__words { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
.notify-device__words span { color: #4a5560; }
.notify-go { width: 100%; min-height: 52px; margin-top: 0.7rem; border: 0; border-radius: 0.75rem; background: #274c77; color: #fff; font: inherit; font-weight: 800; font-size: 1.05rem; }
.notify-go:disabled { background: #b8c4d3; }
.notify-each { margin: -0.2rem 0 0.4rem; }
.notify-kinds { list-style: none; margin: 0; padding: 0; }
.notify-row { display: flex; align-items: center; gap: 1rem; min-height: 64px; padding: 0.6rem 0; border-bottom: 1px solid #eef0f2; cursor: pointer; }
.notify-row__words { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.notify-row__name { font-weight: 800; }
.notify-row__line { color: #4a5560; font-size: 0.92rem; }
/* A switch, drawn from the checkbox itself. */
.notify-switch { appearance: none; -webkit-appearance: none; flex: 0 0 auto; position: relative; width: 52px; height: 32px; margin: 0; border-radius: 999px; background: #cfd6de; transition: background 0.15s; cursor: pointer; }
.notify-switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 26px; height: 26px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); transition: transform 0.15s; }
.notify-switch:checked { background: #274c77; }
.notify-switch:checked::after { transform: translateX(20px); }
.notify-switch:disabled { opacity: 0.6; }
.notify-time { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.5rem 0 0.8rem; border-bottom: 1px solid #eef0f2; color: #4a5560; }
.notify-time select { min-height: 44px; padding: 0 0.8rem; border: 1px solid #cfd6de; border-radius: 0.6rem; background: #fff; color: #274c77; font: inherit; font-weight: 700; }
.notify-switch:focus-visible { outline: 3px solid #9bb4d3; outline-offset: 2px; }
</style>
