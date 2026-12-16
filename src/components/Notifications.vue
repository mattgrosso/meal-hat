<template>
  <div class="notifications-screen">
    <Header headerText="Notifications"/>
    <div class="rv-body">
      <p class="rv-lead">Pick what Meal Hat tells you. Each person chooses their own, on their own phone.</p>

      <ul class="rv-dinners" data-testid="notify-kinds">
        <li v-for="kind in KINDS" :key="kind.id">
          <label class="rv-dinner notify-row">
            <span class="rv-dinner__main">
              <span class="rv-dinner__name">{{ kind.label }}</span>
              <span class="rv-dinner__line">{{ kind.detail }}</span>
            </span>
            <input type="checkbox" class="form-check-input notify-row__check" :checked="wants[kind.id]" :disabled="saving" :data-testid="`notify-${kind.id}`" @change="setWant(kind.id, $event.target.checked)">
          </label>
        </li>
      </ul>

      <h2 class="rv-label">This device</h2>
      <p v-if="on" class="rv-note">Notifications are on for this device.</p>
      <p v-else class="rv-note">Notifications are off for this device. Nothing above reaches it until you turn them on.</p>
      <button v-if="!on" type="button" class="btn btn-primary w-100 mt-2" :disabled="working" data-testid="notify-on" @click="turnOn">{{ working ? 'Turning on…' : 'Turn on notifications here' }}</button>
      <button v-else type="button" class="btn btn-outline-secondary w-100 mt-2" :disabled="working" @click="turnOff">Turn them off here</button>
      <p v-if="message" class="rv-problem" role="alert">{{ message }}</p>
      <p v-if="on" class="rv-foot rv-muted">A test notice arrives within fifteen minutes of turning them on.</p>
    </div>
  </div>
</template>

<script>
// Matt, 2026-12-16: "notifications that prompt me to shop and her to cook",
// and "a prompt to tell me to do a read through of the food in the house."
// Three notices, each a thing a person turns on for themselves; when each is
// sent is aws-lambda/push/plan.mjs. This screen saves the choices and this
// device's subscription at <hat>/push/<uid>.
import { get, ref, set, update, remove } from 'firebase/database';
import { auth, db } from '@/firebase';
import Header from '@/components/Header.vue';
import { KINDS, deviceSubscribed, subscribeThisDevice, unsubscribeThisDevice } from '@/utils/push.js';

export default {
  name: 'Notifications',
  components: { Header },
  data () {
    return { KINDS, wants: {}, on: false, working: false, saving: false, message: '' };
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
      } catch { /* nothing chosen yet */ }
    },
    async setWant (kind, value) {
      if (!this.mine) return;
      this.saving = true;
      this.wants = { ...this.wants, [kind]: value };
      try {
        await update(ref(db, this.mine), { [`wants/${kind}`]: value || null, label: this.$store.state.userEmail || '' });
      } catch (error) {
        this.message = `Could not save that: ${error.message || error}`;
      } finally {
        this.saving = false;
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
.notify-row { cursor: pointer; }
.notify-row__check { flex: 0 0 auto; width: 1.6rem; height: 1.6rem; margin: 0; }
</style>
