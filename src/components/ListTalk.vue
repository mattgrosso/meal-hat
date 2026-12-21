<template>
  <!-- Talking about the list (store/listTalk.js has the why): the
       conversation, a box to type or dictate into (the keyboard's own mic),
       and what the list has learned so far.
       Matt, 2026-12-21: "It would be really nice if I could see the list and
       this chat at the same time ... On a large screen it should go side by
       side and on my phone we'll need a different solution." So on a wide
       screen it is a panel down the right with the list still live beside it;
       on a phone it is a sheet with the list's rows pinned at its top. -->
  <div class="talk-backdrop" :class="{ 'talk-backdrop--side': wide }" @click.self="close">
    <section class="talk" role="dialog" :aria-modal="wide ? 'false' : 'true'" aria-label="Talk about the list">
      <header class="talk__head">
        <h2 class="talk__title">Talk about the list</h2>
        <button type="button" class="talk__close" aria-label="Close" @click="close"><i class="bi bi-x-lg" aria-hidden="true"/></button>
      </header>

      <!-- The list itself, always in view on a phone: a couple of lines of
           names, or all of them on a tap. It follows the list as it changes. -->
      <button v-if="!wide" type="button" class="talk__list" :class="{ 'talk__list--open': listOpen }" data-testid="talk-list" :aria-expanded="listOpen" @click="listOpen = !listOpen">
        <strong>On the list ({{ names.length }})</strong>
        <span v-if="names.length">{{ names.join(' · ') }}</span>
        <span v-else>Nothing on it.</span>
      </button>

      <div ref="scroller" class="talk__body">
        <p v-if="!turns.length" class="talk__hint">
          Ask why something's on the list, take things off, add things, or tell it how you shop.
          It remembers the last kind for next time. Tap the keyboard's mic to talk.
        </p>
        <p v-if="!turns.length" class="talk__example">"We get our eggs delivered, so they never need to be on here."</p>

        <div v-for="(turn, i) in turns" :key="i" class="talk__turn" :class="`talk__turn--${turn.role}`">
          <p class="talk__bubble">{{ turn.text }}</p>
          <ul v-if="turn.done && turn.done.length" class="talk__done">
            <li v-for="line in turn.done" :key="line"><i class="bi bi-check2" aria-hidden="true"/> {{ line }}</li>
          </ul>
        </div>
        <p v-if="busy" class="talk__turn talk__turn--claude"><span class="talk__bubble talk__bubble--wait">Thinking it over…</span></p>
        <p v-if="error" class="talk__error" role="alert">{{ error }}</p>

        <details v-if="lessons.length" class="talk__learned">
          <summary>What it has learned ({{ lessons.length }})</summary>
          <ul>
            <li v-for="lesson in lessons" :key="lesson.id">
              <span>{{ lesson.text }}</span>
              <button type="button" class="talk__forget" :aria-label="`Forget: ${lesson.text}`" @click="forget(lesson.id)"><i class="bi bi-x-lg" aria-hidden="true"/></button>
            </li>
          </ul>
        </details>
      </div>

      <form class="talk__form" @submit.prevent="send">
        <textarea
          ref="box"
          v-model="draft"
          class="talk__input"
          rows="2"
          placeholder="Say something about the list"
          aria-label="Say something about the list"
          enterkeyhint="send"
          :disabled="busy"
          @keydown.enter.exact.prevent="send"
        />
        <button type="submit" class="talk__send" :disabled="busy || !draft.trim()" aria-label="Send"><i class="bi bi-arrow-up" aria-hidden="true"/></button>
      </form>
    </section>
  </div>
</template>

<script>
import { lockScroll, unlockScroll } from '@/utils/scrollLock';
import { markBusy, clearBusy } from '@/utils/appUpdate';

// The conversation survives a reload of the page (not of the app's whole
// session): it's this trip's, and short.
const KEPT = 'mealhat.listTalk';
const BUSY = 'list-talk';

export default {
  emits: ['close'],
  data () {
    let turns = [];
    try { turns = JSON.parse(sessionStorage.getItem(KEPT) || '[]'); } catch { /* fine */ }
    // Wide enough for the list and the conversation side by side.
    const wide = typeof window !== 'undefined' && window.matchMedia?.('(min-width: 900px)').matches;
    return { turns: Array.isArray(turns) ? turns : [], draft: '', busy: false, error: '', wide: Boolean(wide), listOpen: false };
  },
  computed: {
    // What is on the list now, by name, in the list's own order.
    names () {
      const catalog = this.$store.state.groceryCatalog || {};
      return (this.$store.getters.unpurchasedShoppingItems || []).map((row) => catalog[row.groceryId]?.name).filter(Boolean);
    },
    lessons () {
      return Object.values(this.$store.state.listLessons || {}).filter((l) => l && l.text).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    }
  },
  mounted () {
    // An update must not reload the app out from under a conversation.
    markBusy(BUSY);
    // Side by side, the list stays live and scrolls: the page makes room for
    // the panel. As a sheet, the page behind is held still like any sheet's.
    if (this.wide) document.body.classList.add('list-talk-beside');
    else lockScroll(BUSY);
    this.$store.dispatch('loadListLessons').catch(() => {});
    this.$nextTick(() => { this.scrollDown(); this.$refs.box?.focus(); });
  },
  beforeUnmount () {
    document.body.classList.remove('list-talk-beside');
    unlockScroll(BUSY);
    clearBusy(BUSY);
  },
  methods: {
    close () {
      if (!this.busy) this.$emit('close');
    },
    keep () {
      try { sessionStorage.setItem(KEPT, JSON.stringify(this.turns.slice(-20))); } catch { /* fine */ }
    },
    scrollDown () {
      const el = this.$refs.scroller;
      if (el) el.scrollTop = el.scrollHeight;
    },
    async send () {
      const message = this.draft.trim();
      if (!message || this.busy) return;
      const history = this.turns.map((t) => ({ role: t.role, text: t.text }));
      this.turns.push({ role: 'you', text: message });
      this.draft = '';
      this.error = '';
      this.busy = true;
      this.$nextTick(this.scrollDown);
      try {
        const { reply, done } = await this.$store.dispatch('talkAboutList', { message, history });
        this.turns.push({ role: 'claude', text: reply || 'Done.', done });
      } catch (error) {
        this.error = `${error?.message || 'That did not go through.'} Try again in a moment.`;
        this.draft = message;
        this.turns.pop();
      } finally {
        this.busy = false;
        this.keep();
        this.$nextTick(this.scrollDown);
      }
    },
    async forget (id) {
      await this.$store.dispatch('forgetListLesson', id);
    }
  }
};
</script>

<style scoped>
.talk-backdrop { position: fixed; inset: 0; z-index: 1250; background: rgba(16, 24, 32, 0.45); display: flex; align-items: flex-end; justify-content: center; }

.talk {
  width: 100%; max-width: 560px; height: min(88dvh, 720px); display: flex; flex-direction: column;
  background: #fff; color: #1d2733; border-radius: 1.25rem 1.25rem 0 0;
  padding-bottom: env(safe-area-inset-bottom, 0);
}
.talk__list { flex: 0 0 auto; display: block; width: 100%; text-align: left; border: 0; border-bottom: 1px solid #eef0f2; background: #f6f8fb; color: #1d2733; padding: 0.5rem 1rem; font: inherit; font-size: 0.9rem; line-height: 1.35; max-height: 3.9rem; overflow: hidden; }
.talk__list strong { color: #274c77; margin-right: 0.4rem; }
.talk__list--open { max-height: 40%; overflow-y: auto; overscroll-behavior: contain; }

/* Side by side (wide screens): a panel down the right, nothing dimmed, the
   list beside it still scrolls and takes taps. */
.talk-backdrop--side { background: transparent; pointer-events: none; justify-content: flex-end; align-items: stretch; }
.talk-backdrop--side .talk { pointer-events: auto; width: 420px; max-width: 420px; height: 100dvh; border-radius: 0; border-left: 1px solid #dfe4ea; box-shadow: -8px 0 24px rgba(16, 24, 32, 0.08); }

.talk__head { display: flex; align-items: center; justify-content: space-between; padding: 0.9rem 1rem 0.5rem; border-bottom: 1px solid #eef0f2; }
.talk__title { margin: 0; font-size: 1.15rem; font-weight: 800; color: #274c77; }
.talk__close { width: 44px; height: 44px; border: 0; background: transparent; color: #4a5560; font-size: 1.1rem; }
.talk__body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0.9rem 1rem; display: flex; flex-direction: column; gap: 0.6rem; }
.talk__hint { margin: 0; color: #4a5560; }
.talk__example { margin: 0; color: #274c77; font-style: italic; }
.talk__turn { display: flex; flex-direction: column; margin: 0; }
.talk__turn--you { align-items: flex-end; }
.talk__turn--claude { align-items: flex-start; }
.talk__bubble { margin: 0; max-width: 85%; padding: 0.6rem 0.85rem; border-radius: 1rem; white-space: pre-wrap; overflow-wrap: anywhere; }
.talk__turn--you .talk__bubble { background: #274c77; color: #fff; border-bottom-right-radius: 0.3rem; }
.talk__turn--claude .talk__bubble { background: #eef2f7; color: #1d2733; border-bottom-left-radius: 0.3rem; }
.talk__bubble--wait { color: #4a5560; font-style: italic; }
.talk__done { list-style: none; margin: 0.35rem 0 0; padding: 0; color: #2e7d4f; font-size: 0.9rem; font-weight: 600; }
.talk__error { margin: 0; color: #b42318; }
.talk__learned { margin-top: 0.4rem; border-top: 1px solid #eef0f2; padding-top: 0.5rem; }
.talk__learned summary { font-weight: 700; color: #274c77; min-height: 40px; display: flex; align-items: center; }
.talk__learned ul { list-style: none; margin: 0; padding: 0; }
.talk__learned li { display: flex; align-items: center; gap: 0.5rem; padding: 0.35rem 0; border-bottom: 1px solid #f2f4f6; }
.talk__learned li span { flex: 1; }
.talk__forget { flex: 0 0 auto; width: 40px; height: 40px; border: 0; background: transparent; color: #8a949e; }
.talk__form { display: flex; align-items: flex-end; gap: 0.5rem; padding: 0.6rem 1rem 0.8rem; border-top: 1px solid #eef0f2; }
.talk__input { flex: 1; min-width: 0; resize: none; font: inherit; font-size: 16px; padding: 0.6rem 0.75rem; border: 2px solid #dee2e6; border-radius: 0.9rem; }
.talk__input:focus { outline: none; border-color: #274c77; }
.talk__send { flex: 0 0 auto; width: 48px; height: 48px; border: 0; border-radius: 50%; background: #274c77; color: #fff; font-size: 1.2rem; }
.talk__send:disabled { opacity: 0.45; }
</style>

<style>
/* The page makes room for the conversation when it sits beside the list. */
body.list-talk-beside { padding-right: 420px; }
body.list-talk-beside .tabbar { right: 420px; }
</style>
