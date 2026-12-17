<template>
  <div class="phone-view">
    <!-- Signed-in only: this same component is what the wall tablet renders
         if it ever reports under 900px, and the wall is nobody's account. -->
    <Header v-if="signedIn" headerText="The house" />

    <div class="rv-body">
      <!-- The one thing this screen is for: telling Meal Hat what's here. -->
      <section class="house-check" data-testid="house-check">
        <button type="button" class="house-check__go" @click="$emit('talk')">
          <i class="bi bi-mic-fill" aria-hidden="true"/>
          <span class="house-check__words">
            <span class="house-check__title">Read out the kitchen</span>
            <span class="house-check__when">{{ lastCheckLine }}</span>
          </span>
        </button>
        <div class="house-check__more">
          <button type="button" class="rv-pill" @click="$emit('scan')"><i class="bi bi-receipt" aria-hidden="true"/> Scan a receipt</button>
          <button type="button" class="rv-pill" @click="$emit('add')"><i class="bi bi-plus-lg" aria-hidden="true"/> Add something</button>
        </div>
      </section>

      <p v-if="justAdded" class="rv-note house-added" role="status">{{ justAdded }} is in the house now.</p>

      <!-- What's here. Everything, pantry too: this is the list the menu is
           written from, so this is where to check it. -->
      <section class="house-list" data-testid="house-list">
        <div class="house-list__head">
          <h2 class="rv-label house-list__label">In the house <span class="rv-muted">{{ items.length }}</span></h2>
          <input v-model="search" class="house-search" type="search" placeholder="Find something" aria-label="Find something in the house" autocomplete="off">
        </div>
        <ul class="house-items">
          <li v-for="item in shown" :key="item.id" class="house-item" :class="{ 'is-confirming': confirming === item.id }">
            <span class="house-item__name">{{ item.title }}</span>
            <span v-if="item.count" class="house-item__count">{{ item.count }}</span>
            <template v-if="confirming === item.id">
              <button type="button" class="house-item__yes" @click="gone(item)">It's gone</button>
              <button type="button" class="house-item__no" aria-label="Keep it" @click="confirming = null"><i class="bi bi-x-lg" aria-hidden="true"/></button>
            </template>
            <button v-else type="button" class="house-item__drop" :aria-label="`${item.title} is gone`" @click="confirming = item.id"><i class="bi bi-trash3" aria-hidden="true"/></button>
          </li>
        </ul>
        <p v-if="!items.length" class="rv-empty">Nothing recorded yet. Read out the kitchen and it fills in.</p>
        <p v-else-if="!shown.length" class="rv-empty">Nothing called that.</p>
      </section>

      <p class="rv-foot">
        <button v-if="signedIn" type="button" class="rv-link" :disabled="loadingLastTalk" @click="openLastTalk">{{ loadingLastTalk ? 'Opening…' : 'Fix the last read-through' }}</button>
        <button type="button" class="rv-link" @click="$emit('history')">What's changed</button>
      </p>
      <p v-if="lastTalkMessage" class="rv-muted">{{ lastTalkMessage }}</p>
    </div>
  </div>
</template>

<script>
// The house (2026-12-16, the refresh). Matt: "the house, this looks bad. It
// looks old ... It seems like it really looks like what we have available
// right now." So: one job up top (read out the kitchen, with when it was
// last done), receipts and adding by hand beside it, and then simply what is
// here, searchable, each a tap from "it's gone". No use-by badges ("I can let
// you know if food goes bad"), no wall pairing, no Today's idea.
import { formatCount } from '@/store/fridge/timers'
import { readTalkRun } from '@/store/fridge/talkRuns'
import Header from '@/components/Header.vue'

const ago = (iso) => {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const days = Math.floor((Date.now() - at.getTime()) / 86400000)
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (days <= 0 && new Date().toDateString() === at.toDateString()) return `today at ${time}`
  if (days <= 1) return `yesterday at ${time}`
  if (days < 7) return `on ${at.toLocaleDateString('en-US', { weekday: 'long' })}`
  return `${days} days ago`
}

export default {
  name: 'PhoneView',
  components: { Header },
  props: {
    justAdded: { type: String, default: '' }
  },
  emits: ['talk', 'reopen-talk', 'scan', 'add', 'history'],
  data () {
    return { search: '', confirming: null, lastCheckAt: null, loadingLastTalk: false, lastTalkMessage: '' }
  },
  computed: {
    signedIn () {
      return Boolean(this.$store.state.userEmail)
    },
    items () {
      return this.$store.getters['fridge/allTimers']
        .map((timer) => ({ id: timer.id, title: timer.title, count: formatCount(timer.quantity) }))
        .sort((a, b) => a.title.localeCompare(b.title))
    },
    shown () {
      const want = this.search.trim().toLowerCase()
      return want ? this.items.filter((item) => item.title.toLowerCase().includes(want)) : this.items
    },
    lastCheckLine () {
      return this.lastCheckAt ? `Last read out ${ago(this.lastCheckAt)}` : 'Say what you see, cupboard by cupboard'
    }
  },
  async mounted () {
    if (!this.signedIn) return
    try {
      const last = await this.$store.dispatch('loadLastTalkRun')
      this.lastCheckAt = last?.run?.at || null
    } catch { /* the line just says what to do */ }
  },
  methods: {
    async gone (item) {
      this.confirming = null
      await this.$store.dispatch('fridge/removeTimer', { id: item.id, source: 'phone' })
      // The menu was written with it in the house.
      this.$store.dispatch('fridge/wantMenu')
    },
    async openLastTalk () {
      this.loadingLastTalk = true
      this.lastTalkMessage = ''
      try {
        const last = await this.$store.dispatch('loadLastTalkRun')
        const run = last && readTalkRun(last.id, last.run)
        if (run) this.$emit('reopen-talk', run)
        else this.lastTalkMessage = 'No read-through kept yet. The next one will be.'
      } catch (error) {
        console.error('Failed to open the last read-through:', error)
        this.lastTalkMessage = "Couldn't open it. Try again."
      } finally {
        this.loadingLastTalk = false
      }
    }
  }
}
</script>

<style scoped>
.house-check { margin-bottom: 1.2rem; }
.house-check__go {
  display: flex; align-items: center; gap: 1rem; width: 100%; min-height: 84px; padding: 1rem 1.1rem;
  border: 0; border-radius: 0.9rem; background: #274c77; color: #fff; text-align: left; font: inherit;
  -webkit-tap-highlight-color: transparent;
}
.house-check__go:active { background: #1d3d63; }
.house-check__go .bi { font-size: 1.8rem; flex: 0 0 auto; }
.house-check__words { display: flex; flex-direction: column; min-width: 0; }
.house-check__title { font-size: 1.25rem; font-weight: 800; }
.house-check__when { color: #c8d6e8; }
.house-check__more { display: flex; gap: 0.6rem; margin-top: 0.6rem; }
.house-check__more .rv-pill { flex: 1 1 0; padding: 0 0.5rem; }
.house-added { margin: 0 0 1rem; }

.house-list__head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin: 0.4rem 0 0.4rem; }
.house-list__label { margin: 0; }
.house-search { flex: 0 1 12rem; min-width: 0; min-height: 40px; padding: 0 0.7rem; border: 2px solid #dee2e6; border-radius: 999px; font: inherit; }
.house-search:focus { outline: none; border-color: #274c77; }
.house-items { list-style: none; margin: 0; padding: 0; }
.house-item { display: flex; align-items: center; gap: 0.6rem; min-height: 48px; padding: 0.15rem 0; border-bottom: 1px solid #eef0f2; }
.house-item__name { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.house-item__count { flex: 0 0 auto; color: #4a5560; font-variant-numeric: tabular-nums; }
.house-item__drop, .house-item__no { flex: 0 0 auto; width: 44px; height: 44px; border: 0; background: transparent; color: #8a949e; border-radius: 0.5rem; }
.house-item__drop:active, .house-item__no:active { background: #f3f6fa; }
.house-item__yes { flex: 0 0 auto; min-height: 40px; padding: 0 0.8rem; border: 0; border-radius: 0.5rem; background: #b02a37; color: #fff; font: inherit; font-weight: 700; }
.house-item.is-confirming .house-item__name { color: #8a949e; text-decoration: line-through; }
</style>
