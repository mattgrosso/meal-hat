<template>
  <section class="smap" aria-label="Map of the store">
    <p v-if="!arranging" class="smap__note">
      <template v-if="knownCount">{{ knownCount }} {{ knownCount === 1 ? 'place is' : 'places are' }} where you've said. The faint ones are still a guess.</template>
      <template v-else>This layout is a guess: the store's data says which aisle and bay, not where anything is in the building.</template>
      It fills in as you tell me where things are (tap a food, "Tell me").
      <button type="button" class="rv-link" @click="startArranging">Or move things by hand</button>
    </p>
    <p v-if="arranging" class="smap__note smap__note--on">
      Drag each block to where it is in the building. Tap a block to turn it. The door is where you come in.
    </p>
    <p v-if="placing" class="smap__note smap__note--on" role="status">
      Tap the map where {{ placing.name }} is.
      <button type="button" class="rv-link" @click="placing = null">Never mind</button>
    </p>

    <svg
      ref="svg"
      class="smap__svg"
      :class="{ 'smap__svg--arranging': arranging }"
      :viewBox="`0 0 ${GRID.w} ${GRID.h}`"
      role="img"
      :aria-label="`The store, with ${placed.length} of ${rows.length} things on the list marked`"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="drag = null"
    >
      <rect x="0" y="0" :width="GRID.w" :height="GRID.h" class="smap__floor"/>
      <g v-for="block in blocks" :key="block.id" :data-block="block.id">
        <rect
          :x="block.x" :y="block.y" :width="block.w" :height="block.h" rx="1"
          class="smap__block"
          :class="{ 'smap__block--aisle': block.kind === 'aisle', 'smap__block--on': selectedBlock === groupOf(block.id), 'smap__block--has': counts[block.id], 'smap__block--guess': block.kind !== 'aisle' && !block.known }"
        />
        <text v-if="block.kind === 'aisle'" :x="block.x + block.w / 2" :y="labelY(block)" class="smap__num" text-anchor="middle">{{ block.label }}</text>
        <text v-else :x="block.x + block.w / 2" :y="block.y + block.h / 2" class="smap__label" text-anchor="middle" dominant-baseline="middle" :transform="block.h > block.w * 1.4 ? `rotate(-90 ${block.x + block.w / 2} ${block.y + block.h / 2})` : null">{{ block.label }}</text>
      </g>
      <!-- Where bay 1 is on the aisles: he reads bay numbers off the list. -->
      <text v-if="bayOne" :x="bayOne.x" :y="bayOne.y" class="smap__hint" text-anchor="middle">bay 1 this end</text>

      <polyline v-if="!arranging && route.length > 1" :points="route" class="smap__route"/>
      <g v-if="!arranging">
        <g v-for="dot in placed" :key="dot.id" class="smap__dot" :class="{ 'smap__dot--on': selected === dot.id, 'smap__dot--tapped': dot.place.tapped }" :data-dot="dot.id">
          <circle :cx="dot.place.x" :cy="dot.place.y" r="2.5"/>
          <text :x="dot.place.x" :y="dot.place.y" text-anchor="middle" dominant-baseline="central">{{ dot.step + 1 }}</text>
        </g>
      </g>
      <g class="smap__door" :transform="`translate(${map.entrance.x} ${map.entrance.y})`" data-door="1">
        <rect x="-6" y="-2.6" width="12" height="5.2" rx="1.2"/>
        <text x="0" y="0" text-anchor="middle" dominant-baseline="central">Door</text>
      </g>
    </svg>

    <!-- Arranging: what can be done to the block in hand. -->
    <div v-if="arranging" class="smap__tools">
      <template v-if="selectedBlock === 'aisles'">
        <button type="button" class="rv-pill" @click="aisleFlag('turned')">Turn the aisles</button>
        <button type="button" class="rv-pill" @click="aisleFlag('reversed')">Aisle 1 at the other side</button>
        <button type="button" class="rv-pill" @click="aisleFlag('bayOneNear')">Bay 1 at the other end</button>
      </template>
      <button v-else-if="selectedBlock" type="button" class="rv-pill" @click="turnBlock">Turn {{ labelOf(selectedBlock) }}</button>
      <span v-else class="rv-muted">Tap a block to turn it.</span>
      <span class="smap__tools-end">
        <button type="button" class="rv-pill rv-pill--quiet" @click="startOver">Start over</button>
        <button type="button" class="rv-pill smap__done" :disabled="saving" @click="finishArranging">{{ saving ? 'Saving…' : 'Keep it like this' }}</button>
      </span>
    </div>

    <!-- The thing tapped. -->
    <div v-else-if="selectedItem" class="smap__card" role="status">
      <p class="smap__card-name"><span class="smap__step">{{ selectedItem.step + 1 }}</span> {{ selectedItem.name }}</p>
      <p class="rv-muted smap__card-where">{{ selectedItem.where }}</p>
      <span class="smap__card-actions">
        <button type="button" class="rv-pill" @click="$emit('open', selectedItem.row)">Open</button>
        <button type="button" class="rv-pill rv-pill--quiet" @click="place(selectedItem)">It's somewhere else</button>
        <button v-if="selectedItem.place.tapped" type="button" class="rv-pill rv-pill--quiet" @click="unplace(selectedItem)">Forget my spot</button>
      </span>
    </div>

    <div v-if="!arranging && unplaced.length" class="smap__unplaced">
      <p class="rv-label">Not on the map ({{ unplaced.length }})</p>
      <ul class="rv-plain">
        <li v-for="item in unplaced" :key="item.id">
          <span>{{ item.name }}</span>
          <button type="button" class="rv-pill rv-pill--quiet" :aria-label="`Show where ${item.name} is`" @click="place(item)">Found it: mark it</button>
        </li>
      </ul>
    </div>
    <p v-if="!arranging" class="smap__foot">
      <span v-if="error" class="smap__error" role="alert">{{ error }}</span>
    </p>
  </section>
</template>

<script>
// The store, drawn (store/storeMap.js has the why and the sums). The list's
// rows are numbered dots IN THE LIST'S ORDER (the map never orders anything);
// a tap on one says what it is. Places he has described are drawn where he
// said; the rest are a faint guess. Blocks can be dragged by hand too, and a
// food the store could not place can be marked by tapping where it was found.
import { GRID, DEFAULT_MAP, storeShape, withDefaults, drawnBlocks, placeOf, moved, turned, toSave, blockLabel } from '@/store/storeMap';
import { spotOf, placeName } from '@/store/harrisTeeter';
import { markBusy, clearBusy } from '@/utils/appUpdate';

const BUSY = 'store-map';

export default {
  name: 'StoreMap',
  props: {
    // The rows still to buy at this store, in the list's own order.
    rows: { type: Array, default: () => [] }
  },
  emits: ['open'],
  data () {
    return { GRID, arranging: false, draft: null, selected: null, selectedBlock: null, placing: null, drag: null, saving: false, error: '' };
  },
  computed: {
    catalog () { return this.$store.state.groceryCatalog || {}; },
    shape () { return storeShape(this.catalog); },
    // What is drawn: the working copy while arranging, else the saved map.
    map () { return this.draft || withDefaults(this.$store.state.storeMap, this.shape, this.places); },
    knownCount () { return this.blocks.filter((block) => block.kind !== 'aisle' && block.known).length; },
    places () { return this.$store.state.storePlaces || {}; },
    // A block he has named carries his name ("Freezer doors, back wall").
    blocks () {
      return drawnBlocks(this.map, this.shape).map((block) => {
        const yours = block.kind !== 'aisle' ? placeName(this.places, block.id) : '';
        return yours ? { ...block, label: yours.length > 22 ? `${yours.slice(0, 21)}…` : yours } : block;
      });
    },
    items () {
      return this.rows.map((row) => {
        const food = this.catalog[row.groceryId] || {};
        return { id: row.id, row, name: food.name || row.name || 'Something', food, place: placeOf(food, this.map, this.shape, this.blocks) };
      });
    },
    // Numbered as the list has them.
    steps () { return this.items.map((item, step) => ({ ...item, block: item.place?.block || null, step })); },
    // Numbered from 1 in the order they are met; what has no place has no number.
    placed () { return this.steps.filter((item) => item.place).map((item, index) => ({ ...item, step: index })); },
    unplaced () { return this.steps.filter((item) => !item.place); },
    counts () {
      const out = {};
      for (const item of this.placed) out[item.block] = (out[item.block] || 0) + 1;
      return out;
    },
    route () {
      const points = [this.map.entrance, ...this.placed.map((item) => item.place)];
      return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    },
    selectedItem () {
      const item = this.placed.find((dot) => dot.id === this.selected);
      if (!item) return null;
      const where = [item.block ? blockLabel(item.block) : '', item.place.tapped ? 'where you marked it' : item.place.said ? (item.food.where?.name || 'where you said') : spotOf(item.food.ht, this.places)].filter(Boolean).join(' · ');
      return { ...item, where };
    },
    // A word at the end of the aisles where bay 1 is.
    bayOne () {
      const first = this.blocks.find((b) => b.kind === 'aisle');
      if (!first) return null;
      const g = this.map.aisles;
      if (g.turned) return { x: g.bayOneNear ? g.x + 9 : g.x + g.w - 9, y: g.y - 1.5 };
      return { x: g.x + g.w / 2, y: g.bayOneNear ? g.y + g.h + 7 : g.y - 1.5 };
    }
  },
  mounted () {
    this.$store.dispatch('loadStoreMap').catch(() => {});
  },
  beforeUnmount () {
    clearBusy(BUSY);
  },
  methods: {
    labelOf (id) { return id === 'aisles' ? 'the aisles' : blockLabel(id); },
    // The aisles move and turn as one.
    groupOf (id) { return id && id.startsWith('aisle-') ? 'aisles' : id; },
    labelY (block) {
      // The aisle's number sits just outside its entrance-side end.
      return block.along === 'y' ? block.y + block.h + 3.4 : block.y + block.h / 2 + 1.2;
    },
    point (event) {
      const svg = this.$refs.svg;
      const matrix = svg.getScreenCTM();
      if (!matrix) return { x: 0, y: 0 };
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      return { x: p.x, y: p.y };
    },
    hit (event) {
      const el = event.target.closest('[data-dot], [data-door], [data-block]');
      if (!el) return {};
      return { dot: el.dataset.dot, door: Boolean(el.dataset.door), block: el.dataset.block };
    },
    down (event) {
      const at = this.point(event);
      const hit = this.hit(event);
      if (this.placing) return;
      if (!this.arranging) return;
      const what = hit.door ? 'door' : this.groupOf(hit.block);
      if (!what) { this.selectedBlock = null; return; }
      this.drag = { what, from: at, last: at, moved: 0 };
      this.$refs.svg.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    },
    move (event) {
      if (!this.drag) return;
      const at = this.point(event);
      const dx = at.x - this.drag.last.x;
      const dy = at.y - this.drag.last.y;
      this.drag.last = at;
      this.drag.moved += Math.abs(dx) + Math.abs(dy);
      const draft = this.draft;
      if (this.drag.what === 'door') {
        draft.entrance = { x: Math.min(GRID.w - 6, Math.max(6, draft.entrance.x + dx)), y: Math.min(GRID.h - 3, Math.max(3, draft.entrance.y + dy)) };
      } else if (this.drag.what === 'aisles') {
        draft.aisles = moved(draft.aisles, dx, dy);
      } else if (draft.blocks[this.drag.what]) {
        draft.blocks[this.drag.what] = moved(draft.blocks[this.drag.what], dx, dy);
      }
    },
    up (event) {
      if (this.placing) { this.dropSpot(this.point(event)); return; }
      if (this.drag) {
        // A tap, not a drag: the block is picked up for the buttons below.
        if (this.drag.moved < 1.5 && this.drag.what !== 'door') this.selectedBlock = this.drag.what;
        this.drag = null;
        return;
      }
      if (this.arranging) return;
      const hit = this.hit(event);
      this.selected = hit.dot || null;
    },
    startArranging () {
      this.draft = JSON.parse(JSON.stringify(withDefaults(this.$store.state.storeMap, this.shape, this.places)));
      this.arranging = true;
      this.selected = null;
      this.selectedBlock = null;
      this.error = '';
      // A reload would throw the arrangement away before it is saved.
      markBusy(BUSY);
    },
    startOver () {
      this.draft = JSON.parse(JSON.stringify(withDefaults(DEFAULT_MAP, this.shape, this.places)));
      this.selectedBlock = null;
    },
    aisleFlag (flag) {
      if (flag === 'turned') this.draft.aisles = { ...turned(this.draft.aisles), turned: !this.draft.aisles.turned, reversed: this.draft.aisles.reversed, bayOneNear: this.draft.aisles.bayOneNear };
      else this.draft.aisles = { ...this.draft.aisles, [flag]: !this.draft.aisles[flag] };
    },
    turnBlock () {
      const rect = this.draft.blocks[this.selectedBlock];
      if (rect) this.draft.blocks[this.selectedBlock] = turned(rect);
    },
    async finishArranging () {
      this.saving = true;
      this.error = '';
      try {
        await this.$store.dispatch('saveStoreMap', toSave({ ...this.draft, arranged: true }));
        this.arranging = false;
        this.draft = null;
        this.selectedBlock = null;
        clearBusy(BUSY);
      } catch (error) {
        console.error('Could not save the store map:', error);
        this.error = 'That did not save. Try again.';
      } finally {
        this.saving = false;
      }
    },
    place (item) {
      this.selected = null;
      this.placing = { groceryId: item.row.groceryId, name: item.name };
    },
    async dropSpot (at) {
      const placing = this.placing;
      this.placing = null;
      if (!placing?.groceryId) return;
      const spot = { x: Math.round(Math.min(GRID.w, Math.max(0, at.x)) * 10) / 10, y: Math.round(Math.min(GRID.h, Math.max(0, at.y)) * 10) / 10 };
      try {
        await this.$store.dispatch('saveFoodSpot', { groceryId: placing.groceryId, spot });
      } catch (error) {
        console.error('Could not save the spot:', error);
        this.error = 'That did not save. Try again.';
      }
    },
    async unplace (item) {
      this.selected = null;
      await this.$store.dispatch('saveFoodSpot', { groceryId: item.row.groceryId, spot: null }).catch(() => { this.error = 'That did not save. Try again.'; });
    }
  }
};
</script>

<style scoped>
.smap { margin: 0 0 1rem; }
.smap__note { margin: 0 0 0.5rem; color: #4a5560; font-size: 0.9rem; }
.smap__note--on { padding: 0.5rem 0.7rem; border-radius: 0.6rem; background: #eef2f7; color: #274c77; font-weight: 600; }
.smap__svg { display: block; width: 100%; height: auto; max-height: 78dvh; border: 2px solid #dde6f0; border-radius: 0.8rem; background: #fff; touch-action: pan-y; user-select: none; -webkit-user-select: none; }
.smap__svg--arranging { touch-action: none; border-color: #274c77; }
.smap__floor { fill: #f8fafc; }
.smap__block { fill: #e7edf4; stroke: #b9c6d6; stroke-width: 0.3; }
.smap__block--aisle { fill: #dfe7f0; }
.smap__block--guess { fill: #f1f4f8; stroke: #c9d3df; stroke-dasharray: 1 0.8; }
.smap__block--has { fill: #cfdcec; stroke: #274c77; }
.smap__block--on { stroke: #c2410c; stroke-width: 0.9; }
.smap__svg--arranging .smap__block { cursor: grab; }
.smap__label { font-size: 3px; font-weight: 700; fill: #33475f; pointer-events: none; }
.smap__num { font-size: 3.4px; font-weight: 800; fill: #274c77; pointer-events: none; }
.smap__hint { font-size: 2.4px; fill: #6b7785; pointer-events: none; }
.smap__route { fill: none; stroke: #c2410c; stroke-width: 0.45; stroke-dasharray: 1.2 1; opacity: 0.7; pointer-events: none; }
.smap__dot circle { fill: #274c77; stroke: #fff; stroke-width: 0.4; }
.smap__dot text { font-size: 2.7px; font-weight: 800; fill: #fff; pointer-events: none; }
.smap__dot--tapped circle { fill: #2e6b3f; }
.smap__dot--on circle { fill: #c2410c; }
.smap__door rect { fill: #c2410c; }
.smap__door text { font-size: 2.6px; font-weight: 800; fill: #fff; pointer-events: none; }
.smap__svg--arranging .smap__door { cursor: grab; }
.smap__tools { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: 0.6rem; }
.smap__tools .rv-pill { min-height: 44px; }
.smap__tools-end { display: flex; gap: 0.4rem; margin-left: auto; }
.smap__done { background: #274c77; border-color: #274c77; color: #fff; font-weight: 800; }
.smap__card { margin-top: 0.6rem; padding: 0.6rem 0.8rem; border: 2px solid #274c77; border-radius: 0.8rem; background: #f5f8fc; }
.smap__card p { margin: 0; }
.smap__card-name { font-weight: 800; overflow-wrap: anywhere; }
.smap__card-where { font-size: 0.9rem; }
.smap__card-actions { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.5rem; }
.smap__card-actions .rv-pill { min-height: 44px; }
.smap__step { display: inline-flex; align-items: center; justify-content: center; min-width: 1.6rem; height: 1.6rem; padding: 0 0.3rem; border-radius: 0.8rem; background: #274c77; color: #fff; font-size: 0.85rem; }
.smap__unplaced { margin-top: 0.8rem; }
.smap__unplaced li { align-items: center; }
.smap__unplaced .rv-pill { min-height: 40px; flex: 0 0 auto; }
.smap__foot { margin: 0.5rem 0 0; }
.smap__error { color: #b42318; font-weight: 600; }
.rv-pill--quiet { border-color: #dee2e6; color: #4a5560; }
</style>
