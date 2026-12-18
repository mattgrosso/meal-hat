<template>
  <div class="shopping-list">
    <Header headerText="Shopping"/>
    <div class="rv-body">
      <!-- Add something: a food the household already buys, or a new one. -->
      <div class="shop-add" ref="quickAddInput">
        <input
          v-model="quickAddInput"
          class="shop-add__input"
          type="text"
          placeholder="Add something"
          aria-label="Add something to the list"
          autocomplete="off"
          enterkeyhint="done"
          @keyup.enter="handleQuickAdd"
          @input="updateSuggestions"
        >
        <button type="button" class="shop-add__go" :disabled="!quickAddInput.trim()" @click="handleQuickAdd">Add</button>
        <ul v-if="showSuggestions && filteredSuggestions.length" class="shop-suggest">
          <li v-for="suggestion in filteredSuggestions" :key="suggestion.id">
            <button type="button" @click="selectSuggestion(suggestion)">{{ suggestion.name }}</button>
          </li>
        </ul>
      </div>

      <!-- Working the list out again, at the top where it's found (Matt,
           2026-12-17: "I'm still getting no feedback when I click the rerun
           button. Let's move that button to the top and make it feel
           responsive"). It spins while it works, takes long enough to be
           seen, and then says what changed. -->
      <div class="shop-top">
      <p class="shop-status rv-muted">
        <template v-if="planning">Working out the list…</template>
        <template v-else>
          <strong class="shop-status__count">{{ sortedShoppingList.length }} to buy</strong>
          <span v-if="judgingList"> · checking it against the house…</span>
          <span v-else-if="judgementCurrent"> · checked against the house at {{ judgedAtLabel }}</span>
        </template>
      </p>
      <button type="button" class="rv-pill shop-rework" :class="{ 'shop-rework--busy': reworking }" :disabled="reworking" :aria-busy="reworking" @click="rework">
        <i class="bi bi-arrow-clockwise" aria-hidden="true"/> {{ reworking ? 'Working…' : 'Work it out again' }}
      </button>
      </div>
      <p v-if="reworkNote" class="shop-rework__note" role="status">{{ reworkNote }}</p>

      <!-- Planning the shop is asked for, never automatic (store/menu.js
           shopPlanDue; Matt, 2026-12-17: "I'll see that the runway is
           getting short and I'll load the list and tell it to generate").
           A fresh menu's buy list goes on the list when it lands, even with
           the phone put away (the notifications Lambda applies it too). -->
      <div class="shop-plan">
        <button type="button" class="rv-pill shop-plan__go" :class="{ 'shop-rework--busy': planningShop }" :disabled="planningShop" :aria-busy="planningShop" @click="planShop">
          <i class="bi bi-stars" aria-hidden="true"/> {{ planningShop ? 'Planning the shop…' : 'Plan the shop' }}
        </button>
        <p class="shop-plan__note" :class="{ 'shop-plan__note--done': shopPlanDone }" role="status">{{ shopPlanLine }}</p>
      </div>

      <!-- Talking about the list (ListTalk.vue, store/listTalk.js). -->
      <button type="button" class="rv-pill shop-talk" @click="talking = true">
        <i class="bi bi-chat-dots" aria-hidden="true"/> Talk about the list
      </button>
      <ListTalk v-if="talking" @close="talking = false"/>

      <!-- Regulars it noticed you keep buying (regularSuggestions.js). -->
      <section v-if="regularSuggestions.length" class="shop-regulars">
        <h2 class="rv-label">Maybe add these?</h2>
        <ul class="rv-plain">
          <li v-for="suggestion in regularSuggestions" :key="suggestion.groceryId">
            <span>{{ suggestion.name }} <span class="rv-muted shop-why">{{ suggestionReason(suggestion) }}</span></span>
            <span class="shop-regulars__answer">
              <button type="button" class="rv-pill" :aria-label="`Yes, add ${suggestion.name}`" @click="answerSuggestion(suggestion, true)">Yes</button>
              <button type="button" class="rv-pill rv-pill--quiet" :aria-label="`No, not ${suggestion.name}`" @click="answerSuggestion(suggestion, false)">No</button>
            </span>
          </li>
        </ul>
      </section>

      <!-- Something new: the menu's dinners to try, each with what it needs
           (store/menu.js buyListWrites, tryNext). Buy it, and the dinner turns
           up on the menu; "Not this one" takes it off and tells the menu. -->
      <section v-for="dish in newDishes" :key="dish.name" class="shop-new">
        <p class="shop-new__eyebrow">Something new</p>
        <h2 class="shop-new__name">{{ dish.name }}</h2>
        <p v-if="dish.line" class="shop-new__line">{{ dish.line }}</p>
        <ul class="shop-items">
          <li v-for="ingredient in dish.items" :key="ingredient.id" class="shop-item">
            <button type="button" class="shop-item__main" @click="openGroceryEditor(ingredient)">
              <span class="shop-item__name">{{ nameOf(ingredient) }}</span>
              <span v-if="metaOf(ingredient).length" class="shop-meta"><span class="shop-meta__row"><span v-for="part in metaOf(ingredient)" :key="part.key" class="shop-meta__part" :class="`shop-meta__part--${part.key}`">{{ part.text }}</span></span></span>
              <span v-if="outOf(ingredient)" class="shop-out">{{ outOf(ingredient) }}</span>
            </button>
            <button type="button" class="shop-item__tick" :aria-label="`Got ${nameOf(ingredient)}`" @click="markPurchased(ingredient)"><span/></button>
          </li>
        </ul>
        <!-- "We'll try it" (Matt, 2026-12-17: "When I'm at the store I want
             to ... progress through the store linearly ... put a button at
             the bottom of each of the new meals that confirms them and moves
             them into the normal flow by aisle"). -->
        <div class="shop-new__answer">
          <button type="button" class="rv-pill rv-pill--quiet shop-new__no" @click="turnDown(dish.name)">Not this one</button>
          <button type="button" class="rv-pill shop-new__yes" @click="keepNew(dish.name)">We'll try it</button>
        </div>
      </section>

      <!-- The creamery's order (store/creamery.js): what the menu wants from
           the farm delivery, under the order's deadline. A tick means it's in
           the order; the food then counts as the creamery's (Carrie eats its
           meat). -->
      <section v-if="creameryRows.length" class="shop-creamery" aria-labelledby="creamery-title">
        <p class="shop-new__eyebrow shop-creamery__eyebrow">South Mountain Creamery</p>
        <h2 id="creamery-title" class="shop-creamery__title">Order by {{ dayLabel(creameryOrder.orderBy) }}</h2>
        <p class="shop-new__line">Arrives {{ dayLabel(creameryOrder.arrives) }}. Tick each one once it's in the order.</p>
        <ul class="shop-items">
          <li v-for="ingredient in creameryRows" :key="ingredient.id" class="shop-item">
            <button type="button" class="shop-item__main" @click="openGroceryEditor(ingredient)">
              <span class="shop-item__name">{{ nameOf(ingredient) }}</span>
              <span v-if="metaOf(ingredient).length" class="shop-meta"><span class="shop-meta__row"><span v-for="part in metaOf(ingredient)" :key="part.key" class="shop-meta__part" :class="`shop-meta__part--${part.key}`">{{ part.text }}</span></span></span>
              <span v-if="whyOf(ingredient)" class="shop-why">{{ whyOf(ingredient) }}</span>
            </button>
            <button type="button" class="shop-item__tick" :aria-label="`${nameOf(ingredient)} is in the creamery order`" @click="markPurchased(ingredient)"><span/></button>
          </li>
        </ul>
        <a :href="creameryStore" target="_blank" rel="noopener" class="rv-pill shop-creamery__open">Open the creamery's store <i class="bi bi-box-arrow-up-right" aria-hidden="true"/></a>
      </section>

      <!-- The list, aisle by aisle. A tap on the circle and it's in the cart.
           The circle is on the RIGHT (Matt, 2026-12-17: "I'm right-handed, it'll
           be easier to reach them with my thumb when I'm at the store"). -->
      <section v-for="group in aisleGroups" :key="group.label" class="shop-group">
        <h2 class="rv-label shop-group__label">{{ group.label }}</h2>
        <ul class="shop-items">
          <li v-for="ingredient in group.items" :key="ingredient.id" class="shop-item">
            <button type="button" class="shop-item__main" @click="openGroceryEditor(ingredient)">
              <span class="shop-item__name">{{ nameOf(ingredient) }}</span>
              <span v-if="metaOf(ingredient).length" class="shop-meta"><span class="shop-meta__row"><span v-for="part in metaOf(ingredient)" :key="part.key" class="shop-meta__part" :class="`shop-meta__part--${part.key}`">{{ part.text }}</span></span></span>
              <span v-if="outOf(ingredient)" class="shop-out">{{ outOf(ingredient) }}</span>
              <span v-if="whyOf(ingredient)" class="shop-why">{{ whyOf(ingredient) }}</span>
            </button>
            <button type="button" class="shop-item__tick" :aria-label="`Got ${nameOf(ingredient)}`" @click="markPurchased(ingredient)"><span/></button>
          </li>
        </ul>
      </section>

      <div v-if="!sortedShoppingList.length && !planning" class="rv-empty shop-empty">
        <i class="bi bi-cart-check" aria-hidden="true"/>
        <p>Nothing to buy. The menu adds what it needs after each fridge check.</p>
      </div>

      <!-- Food the house already holds enough of: kept, a tap from the list. -->
      <details v-if="cupboardItems.length" class="rv-more shop-more">
        <summary>Already in the house ({{ cupboardItems.length }})</summary>
        <ul class="rv-plain">
          <li v-for="ingredient in cupboardItems" :key="ingredient.id">
            <span>{{ nameOf(ingredient) }} <span class="rv-muted shop-why">{{ cupboardReason(ingredient) }}</span></span>
            <button type="button" class="rv-pill rv-pill--quiet" @click="needStapleNow(ingredient)">Need it</button>
          </li>
        </ul>
      </details>

      <details v-if="purchasedItems.length" class="rv-more shop-more">
        <summary>In the cart ({{ purchasedItems.length }})</summary>
        <ul class="rv-plain">
          <li v-for="ingredient in purchasedItems" :key="ingredient.id" class="shop-bought">
            <span>{{ nameOf(ingredient) }}</span>
            <button type="button" class="rv-pill rv-pill--quiet" :aria-label="`Put ${nameOf(ingredient)} back`" @click="unmarkPurchased(ingredient)"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"/></button>
          </li>
        </ul>
      </details>

    </div>

    <!-- A food on the list: how many this trip, and the food itself (a rename
         shows everywhere it is used; meals point at the food by id). -->
    <AppModal
      v-if="editingGrocery"
      :showModal="Boolean(editingGrocery)"
      :title="editingGrocery.name"
      primaryButtonText="Save"
      secondaryButtonText="Cancel"
      :closeModalCallback="closeGroceryEditor"
      :primaryButtonCallback="saveGrocery"
      :secondaryButtonCallback="closeGroceryEditor"
    >
      <div class="shop-edit text-start">
        <div v-if="editingRow" class="shop-edit__qty">
          <span>How many this trip</span>
          <span class="shop-edit__stepper">
            <button type="button" class="rv-pill rv-pill--quiet" aria-label="One fewer" @click="decreaseShoppingListQuantity(liveRow || editingRow)"><i class="bi bi-dash-lg" aria-hidden="true"/></button>
            <strong>{{ liveRow ? liveRow.quantity : editingRow.quantity }}</strong>
            <button type="button" class="rv-pill rv-pill--quiet" aria-label="One more" @click="increaseShoppingListQuantity(liveRow || editingRow)"><i class="bi bi-plus-lg" aria-hidden="true"/></button>
          </span>
        </div>
        <label class="shop-edit__field">Name
          <input v-model="editForm.name" type="text" class="form-control">
        </label>
        <p v-if="nameClash" class="edit-warning">"{{ editForm.name }}" is already another food. Two with one name both keep appearing.</p>
        <div v-if="editingRow" class="shop-where" role="group" aria-label="Buy it at">
          <span>Buy it at</span>
          <span class="shop-where__choices">
            <button type="button" class="rv-pill" :class="{ 'rv-pill--quiet': editingIsCreamery }" :aria-pressed="!editingIsCreamery" @click="moveRow(false)">Harris Teeter</button>
            <button type="button" class="rv-pill" :class="{ 'rv-pill--quiet': !editingIsCreamery }" :aria-pressed="editingIsCreamery" @click="moveRow(true)">The creamery</button>
          </span>
        </div>
        <section v-if="editingIsCreamery && creameryPhotoSrc" class="shop-ht" aria-label="At the creamery">
          <p class="shop-ht__head">At the creamery</p>
          <img :src="creameryPhotoSrc" class="shop-ht__photo" :alt="`What ${editingGrocery ? editingGrocery.name : 'it'} looks like`" @error="creameryPhotoSrc = null">
        </section>
        <section v-if="!editingIsCreamery" class="shop-ht" aria-label="At Harris Teeter">
          <p class="shop-ht__head">At Harris Teeter</p>
          <template v-if="editHt && !editHt.missing">
            <img v-if="photoOf(editHt) && !brokenPhotos[editHt.id]" :key="editHt.id" :src="photoOf(editHt)" class="shop-ht__photo" :alt="`What ${editHt.name} looks like`" @error="brokenPhotos[editHt.id] = true">
            <p class="shop-ht__name">{{ editHt.name }} <span class="rv-muted">{{ editHt.size }}</span></p>
            <p class="shop-ht__where">{{ sectionLabel(editHt) }}<template v-if="spotText(editHt)"> · {{ spotText(editHt) }}</template></p>
            <p v-if="outOfStockHt(editHt)" class="shop-out">Out of stock there right now</p>
          </template>
          <p v-else-if="editHt && editHt.missing" class="rv-muted shop-ht__where">Not found there yet.</p>
          <p v-else class="rv-muted shop-ht__where">Not looked up yet.</p>
          <button v-if="!pickingProduct" type="button" class="rv-link shop-ht__change" @click="startPicking">{{ editHt && !editHt.missing ? 'Choose a different one' : 'Find it there' }}</button>
          <div v-else class="shop-ht__pick">
            <form class="shop-ht__search" @submit.prevent="searchProducts">
              <input v-model="productSearch" type="search" class="form-control" aria-label="Search Harris Teeter" enterkeyhint="search">
              <button type="submit" class="rv-pill" :disabled="searchingProducts">Search</button>
            </form>
            <p v-if="searchingProducts" class="rv-muted">Looking…</p>
            <p v-else-if="productError" class="shop-out">{{ productError }}</p>
            <ul class="shop-ht__results">
              <li v-for="product in productResults" :key="product.id">
                <button type="button" @click="pickProduct(product)">
                  <img v-if="photoOf(product, 'thumbnail') && !brokenPhotos[product.id]" :src="photoOf(product, 'thumbnail')" class="shop-ht__thumb" alt="" loading="lazy" @error="brokenPhotos[product.id] = true">
                  <span class="shop-ht__result-text">
                    <span class="shop-ht__name">{{ product.name }} <span class="rv-muted">{{ product.size }}</span></span>
                    <span class="shop-ht__where">{{ sectionLabel(product) }}<template v-if="product.size"> · {{ product.size }}</template><template v-if="outOfStockHt(product)"> · out of stock</template></span>
                  </span>
                </button>
              </li>
            </ul>
          </div>
        </section>
        <label class="shop-edit__field">Note for the shop
          <input v-model="editForm.note" type="text" class="form-control" placeholder="e.g. not black cherry">
        </label>
        <div class="shop-edit__pair">
          <label v-if="!editHt || editHt.missing" class="shop-edit__field">Aisle
            <input v-model="editForm.defaultAisle" type="number" step="0.1" class="form-control">
          </label>
          <label class="shop-edit__field">Units
            <input v-model="editForm.defaultUnits" type="text" class="form-control" placeholder="cups, lbs…">
          </label>
        </div>
        <label class="shop-edit__field">One package holds
          <span class="shop-edit__inline">
            <input v-model="editForm.packageSize" type="number" min="0" step="any" class="form-control" placeholder="1">
            <span class="rv-muted">{{ editForm.defaultUnits || 'units' }}</span>
          </span>
        </label>
        <label class="shop-edit__check">
          <input v-model="editForm.staple" type="checkbox">
          <span>A regular: put it back on the list when it's due</span>
        </label>
        <label v-if="editForm.staple" class="shop-edit__field">Due again after
          <span class="shop-edit__inline">
            <input v-model="editForm.stapleIntervalDays" type="number" min="1" class="form-control" :placeholder="String(defaultStapleInterval)">
            <span class="rv-muted">days</span>
          </span>
        </label>
      </div>
    </AppModal>
  </div>
</template>

<script>
import pluralize from 'pluralize';
import { v4 as uuidv4 } from 'uuid';
//
// It was a static import here and in five other components, so the tour library
// and its stylesheet were downloaded by every visit — to power a "?" button most
// visits never press.
import Header from '@/components/Header.vue';
// Aliased: `Modal` in this file is already Bootstrap's, used by the quick-add
// dialog. This one is the app's own hand-rolled component.
import AppModal from '@/components/Modal.vue';
import ListTalk from '@/components/ListTalk.vue';
import { partitionStaples, partlyCoveredText, formatPackages, DEFAULT_STAPLE_INTERVAL_DAYS } from '@/store/staples';
import { judgementBasis, judgementFor, buyText } from '@/store/listJudgement';
import { normalizeName } from '@/store/ingredients';
import { todayISO } from '@/store/schedule';
import { runningLowNote, packagesBought } from '@/store/usage';
import { openRowForGrocery } from '@/store/purchases';
import { suggestRegulars, suggestionReason, answerPatch } from '@/store/regularSuggestions';
import { markBusy, clearBusy } from '@/utils/appUpdate';
import { sectionOf, spotOf, outOfStock, runningLow, photoOf } from '@/store/harrisTeeter';
import { inNewBox, jobIsLive } from '@/store/menu';
import { ensureMenu, readMenu } from '@/utils/fridge/menu.js';
import { get, ref } from 'firebase/database';
import { auth, db } from '@/firebase';
import { creameryPhoto } from '@/utils/creameryPhoto';
import { isCreamery, openOrder, dayLabel, boughtAt, movePatch, creameryWeek, CREAMERY_STORE } from '@/store/creamery';

// The reason string this screen registers with the auto-update machinery.
const BUSY_REASON = 'shopping-list';

export default {
  name: 'ShoppingList',
  components: {
    Header,
    AppModal,
    ListTalk
  },
  data () {
    return {
      // Products whose store photo failed to load (none on file): hidden.
      brokenPhotos: {},
      // The creamery's photo of the row in the sheet, once looked up.
      creameryPhotoSrc: null,
      // The "Talk about the list" sheet is open.
      talking: false,
      // Quick add functionality
      quickAddInput: '',
      showSuggestions: false,
      filteredSuggestions: [],

      // Modal data for new items
      pendingItemName: '',
      pendingQuantity: 1,
      pendingUnits: '',
      pendingAisle: null,

      // Track if user is actively interacting with the shopping list
      userInteracting: false,

      // The grocery being edited (a catalog entry), and a working copy so
      // Cancel really cancels.
      editingGrocery: null,
      // The list row the editor was opened from (its quantity is edited there).
      editingRow: null,
      editForm: {},

      // Choosing the food's product at Harris Teeter, in its sheet.
      pickingProduct: false,
      productSearch: '',
      productResults: [],
      searchingProducts: false,
      productError: '',

      // True while the list is being worked out (see planList).
      planning: false,
      // "Plan the shop": the household's plan (<hat>/shopPlan), whether this
      // screen is waiting on it, and what happened.
      shopPlan: null,
      planningShop: false,
      shopPlanProblem: '',
      shopPlanDone: '',
      // "Work it out again" pressed: spinning, then what it changed.
      reworking: false,
      reworkNote: '',

      // Staples the user has explicitly pulled onto this list despite being in
      // the cupboard. Session-only on purpose — "I'm out of olive oil" is about
      // this shopping trip, and marking it bought records the real answer.
      forcedOntoList: []
    }
  },
  async mounted () {
    this.planList();
    this.askForJudgement();
    this.watchShopPlan();

    // Close suggestions when clicking outside
    this.handleDocumentClick = (e) => {
      if (!this.$refs.quickAddInput || !this.$refs.quickAddInput.contains(e.target)) {
        this.showSuggestions = false;
      }
    };
    document.addEventListener('click', this.handleDocumentClick);

    // Protect against service worker reloads during user interaction
    this.setupReloadProtection();
  },
  beforeUnmount () {
    // Remove the listeners added in mounted / setupReloadProtection so they don't
    // accumulate on every visit to this page.
    clearTimeout(this.judgementTimer);
    clearTimeout(this.reworkTimer);
    clearInterval(this.shopPlanPoll);
    document.removeEventListener('click', this.handleDocumentClick);
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    if (this.handleServiceWorkerMessage && 'serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', this.handleServiceWorkerMessage);
    }

    // Drop safeReload too. It closes over THIS component's userInteracting
    // flag, so leaving it on window after the component is gone means the
    // update path consults a destroyed instance's state — which is permanently
    // false, so it would appear to work while actually protecting nothing.
    // Better to fall back to a plain reload once this screen is not mounted.
    delete window.safeReload;

    // Same hazard, same fix: a busy reason left behind by a component that no
    // longer exists blocks every future update, forever.
    clearBusy(BUSY_REASON);
  },
  watch: {
    editCreameryId: {
      immediate: true,
      handler (id) {
        this.creameryPhotoSrc = null;
        if (!id) return;
        creameryPhoto(id).then((url) => { if (this.editCreameryId === id) this.creameryPhotoSrc = url; });
      }
    },
    // The list or the fridge changed: what the reader judged is no longer
    // what is on screen. Ask again (debounced; ticking a row changes nothing).
    listBasis () {
      this.askForJudgement();
    },

    // Hold off an auto-update while this screen is holding something a reload
    // would destroy. Three cases, all of them real losses:
    //
    //  - userInteracting: mid aisle/quantity edit, debounced, so keystrokes
    //    are still on their way to the database.
    //  - editingGrocery: the edit form is a WORKING COPY so Cancel can really
    //    cancel — nothing is written until Save.
    //  - forcedOntoList: "I'm out of olive oil" is session-only by design. It
    //    is never persisted, so a reload silently un-says it, and the olive
    //    oil quietly leaves the list you are standing in the shop reading.
    //
    // The last one can block for a whole shopping trip, which is correct: it
    // clears the moment the user leaves this screen, and the update lands then.
    shoppingListBusy: {
      immediate: true,
      handler (busy) {
        if (busy) {
          markBusy(BUSY_REASON);
        } else {
          clearBusy(BUSY_REASON);
        }
      }
    }
  },
  computed: {
    // Is this screen holding state a reload would lose? Watched above.
    plannedAtLabel () {
      const at = this.$store.state.shoppingListPlannedAt;
      return at ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    },

    // What a judgement of this list would be made from; it is used only
    // while it matches (store/listJudgement.js).
    listBasis () {
      return judgementBasis(
        this.$store.state.shoppingList || {},
        this.$store.state.groceryCatalog || {},
        this.$store.state.fridge.timers || {}
      );
    },

    judgementCurrent () {
      const judgement = this.$store.state.listJudgement;
      return Boolean(judgement && judgement.basis === this.listBasis);
    },

    judgingList () {
      return this.$store.state.listJudging && !this.judgementCurrent;
    },

    judgedAtLabel () {
      const at = this.$store.state.listJudgement?.at;
      return at ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    },

    shoppingListBusy () {
      return Boolean(this.userInteracting || this.editingGrocery || this.forcedOntoList.length);
    },

    // All catalog grocery items, for the quick-add suggestions.
    groceryItems () {
      const catalog = this.$store.state.groceryCatalog || {};
      return Object.values(catalog).sort((a, b) => a.name.localeCompare(b.name));
    },

    defaultStapleInterval () {
      return DEFAULT_STAPLE_INTERVAL_DAYS;
    },

    // Warn, do not block. Two entries sharing a name is legal and sometimes
    // deliberate, but it is almost always a mistake worth noticing — and the
    // repo already has merge tooling for when it is not.
    nameClash () {
      if (!this.editingGrocery || !this.editForm.name) return false;

      const wanted = normalizeName(this.editForm.name);
      if (!wanted || wanted === normalizeName(this.editingGrocery.name)) return false;

      return Object.values(this.$store.state.groceryCatalog || {})
        .some((entry) => entry.id !== this.editingGrocery.id && normalizeName(entry.name) === wanted);
    },

    purchasedItems () {
      return this.$store.getters.shoppingListItems
        .filter((item) => item.purchased)
        .sort((a, b) => {
          const left = a.groceryItem ? a.groceryItem.name : (a.name || '');
          const right = b.groceryItem ? b.groceryItem.name : (b.name || '');
          return left.localeCompare(right);
        });
    },

    // Staples split off here, and ONLY here — nothing is removed from the
    // stored list, so a mistake in this rule can misplace an item but never
    // lose one.
    stapleSplit () {
      const { list, cupboard } = partitionStaples(
        this.$store.getters.unpurchasedShoppingItems,
        this.$store.state.groceryCatalog || {},
        new Date(),
        // What the fridge actually holds. Empty until the hat has a fridge, in
        // which case this falls back to the date arithmetic exactly as before.
        this.$store.getters['fridge/onHandUntil'],
        // The timers themselves, so coverage can be answered in quantities
        // rather than yes/no — see `fridge/inHouse.js`.
        this.$store.state.fridge.timers,
        // The reader's judgement, row by row, while it is current.
        (row) => judgementFor(row, this.$store.state.listJudgement, this.listBasis)
      );

      // Anything explicitly asked for this session goes back on the list.
      const forced = new Set(this.forcedOntoList);
      const pulled = cupboard.filter((item) => forced.has(item.groceryId));

      return {
        list: [...list, ...pulled],
        cupboard: cupboard.filter((item) => !forced.has(item.groceryId))
      };
    },

    cupboardItems () {
      return this.stapleSplit.cupboard;
    },

    // Read-only: nothing is written until Yes or No. Hidden while the list is
    // still being worked out, so it never offers something the plan is about
    // to add anyway.
    regularSuggestions () {
      if (this.planning) return [];
      const evidence = this.$store.state.planEvidence || {};
      return suggestRegulars({
        catalog: this.$store.state.groceryCatalog || {},
        usageLog: evidence.usageLog,
        shoppingList: this.$store.state.shoppingList || {},
        onHandUntil: this.$store.getters['fridge/onHandUntil'],
        mealUseById: evidence.mealUseById,
        now: new Date()
      });
    },

    // The row being edited, as the database has it now.
    liveRow () {
      return this.editingRow ? (this.$store.state.shoppingList || {})[this.editingRow.id] || null : null;
    },

    shopPlanLine () {
      if (this.shopPlanProblem) return this.shopPlanProblem;
      if (this.shopPlanDone) return this.shopPlanDone;
      if (this.planningShop) return 'About four minutes. You can leave; the list fills in by itself.';
      const at = Number(this.shopPlan?.appliedAt);
      const when = at ? new Date(at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' }) : '';
      const creamery = `Creamery order closes ${dayLabel(creameryWeek().orderBy).split(',')[0]}.`;
      return when ? `Last planned ${when}. ${creamery}` : `Plans the next week's buying from what's in the house. ${creamery}`;
    },

    // What the menu wants from the creamery (Something new keeps its own).
    creameryRows () {
      return this.sortedShoppingList.filter((row) => isCreamery(row) && !inNewBox(row));
    },
    creameryOrder () {
      return openOrder(this.sortedShoppingList.filter(isCreamery));
    },
    creameryStore () {
      return CREAMERY_STORE;
    },
    editingIsCreamery () {
      return isCreamery(this.liveRow || this.editingRow);
    },
    editCreameryId () {
      const row = this.liveRow || this.editingRow;
      return isCreamery(row) ? row.creameryId || null : null;
    },

    // The food in the sheet, as the store knows it now.
    editHt () {
      if (!this.editingGrocery) return null;
      return (this.$store.state.groceryCatalog || {})[this.editingGrocery.id]?.ht || null;
    },

    // The Something new rows, by the dinner they are for.
    newDishes () {
      const dishes = new Map();
      for (const item of this.sortedShoppingList) {
        if (!inNewBox(item)) continue;
        if (!dishes.has(item.tryFor)) dishes.set(item.tryFor, { name: item.tryFor, line: item.tryLine || '', items: [] });
        dishes.get(item.tryFor).items.push(item);
      }
      return [...dishes.values()];
    },
    // The list in the order you walk Harris Teeter (store/harrisTeeter.js):
    // produce, the numbered aisles, then the cold cases and frozen. Inside a
    // section, by case number, side and bay, so you work along the shelf.
    aisleGroups () {
      const catalog = this.$store.state.groceryCatalog || {};
      const groups = new Map();
      const along = (item) => {
        const a = catalog[item.groceryId]?.ht?.aisle;
        return a ? (Number(a.number) || 0) * 10000 + (a.side === 'R' ? 5000 : 0) + (Number(a.bay) || 0) : 1e9;
      };
      for (const item of this.sortedShoppingList) {
        if (inNewBox(item) || isCreamery(item)) continue; // shown in their own boxes
        // A food the store doesn't know goes by the aisle typed in its sheet.
        const ht = catalog[item.groceryId]?.ht;
        const typed = Number(item.aisle) || 0;
        const section = sectionOf((!ht || ht.missing) && typed ? { aisle: { number: typed } } : ht);
        if (!groups.has(section.key)) groups.set(section.key, { label: section.label, order: section.order, items: [] });
        groups.get(section.key).items.push(item);
      }
      for (const group of groups.values()) group.items.sort((a, b) => along(a) - along(b));
      return [...groups.values()].sort((a, b) => a.order - b.order);
    },

    sortedShoppingList () {
      return [...this.stapleSplit.list].sort((a, b) => {
        if (!a.aisle && b.aisle) return 1;
        if (a.aisle && !b.aisle) return -1;
        if (!a.aisle && !b.aisle) return 0;
        return a.aisle - b.aisle;
      });
    }
  },
  methods: {
    runningLowNote,
    suggestionReason,

    // Plan the shop: a fresh menu, asked for here; its buy list goes on the
    // list when it lands (applyShopPlan), here or wherever it's seen first.
    async planShop () {
      if (this.planningShop) return;
      this.shopPlanProblem = '';
      this.shopPlanDone = '';
      const fridgeKey = this.$store.state.fridgeKeyForHat;
      if (!fridgeKey) { this.shopPlanProblem = 'The house isn\'t set up yet: read out the kitchen first.'; return; }
      this.planningShop = true;
      markBusy('shop-plan');
      try {
        await this.$store.dispatch('askShopPlan');
        await this.readShopPlan();
        this.pollShopPlan();
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
        const fresh = await ensureMenu({ hat: this.$store.state.databaseTopKey, fridgeKey, idToken, meals: this.$store.state.meals || {}, catalog: this.$store.state.groceryCatalog || {}, force: true });
        if (fresh) await this.landShopPlan(fresh);
      } catch (error) {
        this.shopPlanProblem = `Couldn't plan the shop: ${error.message || error}. Try again in a moment.`;
        this.planningShop = false;
        clearInterval(this.shopPlanPoll);
        this.$store.dispatch('mergeDBValue', { path: 'shopPlan', value: { wanted: null } }).catch(() => {});
      } finally {
        clearBusy('shop-plan');
      }
    },
    async readShopPlan () {
      const hat = this.$store.state.databaseTopKey;
      if (!hat) return null;
      this.shopPlan = (await get(ref(db, `${hat}/shopPlan`))).val();
      return this.shopPlan;
    },
    // On open: a plan asked for (here or on another phone) and not landed
    // yet shows as working, and is watched until it lands.
    async watchShopPlan () {
      for (let waited = 0; waited < 8000 && !this.$store.state.databaseTopKey; waited += 250) await new Promise((resolve) => setTimeout(resolve, 250));
      const plan = await this.readShopPlan().catch(() => null);
      if (plan?.wanted) { this.planningShop = true; this.pollShopPlan(); this.checkShopPlan(); }
    },
    pollShopPlan () {
      clearInterval(this.shopPlanPoll);
      this.shopPlanPoll = setInterval(() => this.checkShopPlan(), 10000);
    },
    async checkShopPlan () {
      const fridgeKey = this.$store.state.fridgeKeyForHat;
      if (!fridgeKey) return;
      try {
        const plan = await this.readShopPlan();
        const { menu, job } = await readMenu(fridgeKey);
        if (!plan?.wanted) {
          // Landed elsewhere (another phone, or the server's sweep).
          if (this.planningShop) this.finishShopPlan(plan);
          return;
        }
        if (menu && Number(menu.madeAt) >= Number(plan.wanted)) return this.landShopPlan(menu);
        // Nothing working on it and nothing came: say so rather than spin.
        if (!jobIsLive(job) && Date.now() - Number(plan.wanted) > 15 * 60 * 1000) {
          this.planningShop = false;
          clearInterval(this.shopPlanPoll);
          this.shopPlanProblem = 'The plan never came back. Try again.';
          this.$store.dispatch('mergeDBValue', { path: 'shopPlan', value: { wanted: null } }).catch(() => {});
        }
      } catch (error) {
        console.warn('Could not check the shop plan:', error);
      }
    },
    async landShopPlan (menu) {
      const before = this.sortedShoppingList.length;
      await this.$store.dispatch('applyShopPlan', menu);
      const plan = await this.readShopPlan();
      if (!plan?.wanted) this.finishShopPlan(plan, before);
    },
    finishShopPlan (plan, before = null) {
      this.planningShop = false;
      clearInterval(this.shopPlanPoll);
      this.$nextTick(() => {
        const creamery = this.creameryRows.length;
        const total = this.sortedShoppingList.length;
        this.shopPlanDone = `Planned: ${total} to buy${creamery ? `, ${creamery} of them from the creamery` : ''}.${before !== null && total !== before ? ` (${total > before ? '+' : ''}${total - before} since before.)` : ''}`;
      });
    },
    // Yes to a dinner to try: its food joins the aisles (and the creamery
    // box), each row still saying which dinner it is for.
    async keepNew (name) {
      const patch = {};
      for (const row of this.sortedShoppingList) {
        if (row.tryFor === name && inNewBox(row)) patch[`${row.id}/tryConfirmed`] = true;
      }
      if (Object.keys(patch).length) await this.$store.dispatch('mergeDBValue', { path: 'shopping-list', value: patch });
    },
    async turnDown (name) {
      await this.$store.dispatch('turnDownNew', name);
    },

    // Yes: a staple from now on (field-scoped, so nothing else on the entry
    // is touched) and on this trip's list as his own row, which the plan
    // leaves alone until it is ticked. No: quiet for about two months.
    async answerSuggestion (suggestion, yes) {
      const patch = answerPatch(suggestion, yes);
      // Local first, so the row leaves the box at once.
      const entry = (this.$store.state.groceryCatalog || {})[suggestion.groceryId];
      if (entry) {
        Object.entries(patch).forEach(([path, value]) => {
          const field = path.split('/')[1];
          if (value === null) delete entry[field];
          else entry[field] = value;
        });
      }
      try {
        await this.$store.dispatch('mergeDBValue', { path: 'grocery-catalog', value: patch });
      } catch (error) {
        console.error('Could not save the answer:', error);
      }
      if (yes && entry) {
        this.addToShoppingList({ ...entry, id: suggestion.groceryId, quantity: 1 });
        this.$emit('showToast', { delay: 3000, message: `Added ${entry.name}. It will come back when you're due.` });
      }
    },

    // Work the list out from scratch. Runs on every open, and from the
    // Refresh link. It waits briefly for the hat's meals and catalog on a cold
    // start, the same as rebuildStaleShoppingList.
    // The button at the top: the list worked out afresh and Harris Teeter
    // asked again for every price, held long enough to be seen, then a line
    // saying what changed.
    async rework () {
      if (this.reworking) return;
      this.reworking = true;
      this.reworkNote = '';
      clearTimeout(this.reworkTimer);
      const before = new Set(this.sortedShoppingList.map((row) => row.groceryId));
      const started = Date.now();
      let failed = false;
      try {
        await this.planList({ quiet: true });
        await this.$store.dispatch('checkStore', { force: true }).catch(() => { failed = true; });
      } finally {
        const wait = 900 - (Date.now() - started);
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        this.reworking = false;
      }
      const after = new Set(this.sortedShoppingList.map((row) => row.groceryId));
      const added = [...after].filter((id) => !before.has(id)).length;
      const gone = [...before].filter((id) => !after.has(id)).length;
      const changes = [added ? `${added} added` : '', gone ? `${gone} off` : ''].filter(Boolean).join(', ');
      this.reworkNote = `${changes ? `Done: ${changes}.` : 'Done: nothing needed changing.'}${failed ? ' Couldn\'t reach Harris Teeter just now.' : ' Shelves checked just now.'}`;
      this.reworkTimer = setTimeout(() => { this.reworkNote = ''; }, 6000);
    },
    async planList ({ quiet = false } = {}) {
      if (this.planning) return;
      this.planning = true;
      try {
        for (let waited = 0; waited < 15000; waited += 250) {
          const state = this.$store.state;
          if (state.databaseTopKey && state.meals && Object.keys(state.groceryCatalog || {}).length) break;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        await this.$store.dispatch('generateShoppingListFromMeals');
      } catch (error) {
        console.error('Could not work out the shopping list:', error);
      } finally {
        this.planning = false;
      }
      // Then the store: products for new foods, today's prices and stock.
      if (!quiet) this.$store.dispatch('checkStore').catch((error) => console.warn('Could not check Harris Teeter:', error?.message));
    },
    // Update suggestions as user types
    updateSuggestions () {
      const query = this.quickAddInput.toLowerCase().trim();

      if (query.length === 0) {
        this.showSuggestions = false;
        this.filteredSuggestions = [];
        return;
      }

      this.filteredSuggestions = this.groceryItems
        .filter(item => item.name.toLowerCase().includes(query))
        .slice(0, 5); // Show max 5 suggestions

      this.showSuggestions = this.filteredSuggestions.length > 0;
    },

    // Handle quick add (Enter key or Add button)
    handleQuickAdd () {
      const itemName = this.quickAddInput.trim();
      if (!itemName) return;

      // Check if this exact item already exists
      const existingItem = this.groceryItems.find(
        item => item.name.toLowerCase() === itemName.toLowerCase()
      );

      if (existingItem) {
        // Use existing item with its stored details
        this.addToShoppingList(existingItem);
      } else {
        // New item - show modal for details
        this.showNewItemModal(itemName);
      }
    },

    // Select item from suggestions dropdown
    selectSuggestion (suggestion) {
      this.addToShoppingList(suggestion);
      this.quickAddInput = '';
      this.showSuggestions = false;
    },

    // A food the household has never bought: it joins the catalog and the
    // list at once (one of it, no aisle yet). Its details are a tap away on
    // the row, for whoever cares about aisles.
    showNewItemModal (itemName) {
      this.pendingItemName = itemName;
      this.pendingQuantity = 1;
      this.pendingUnits = '';
      this.pendingAisle = null;
      this.confirmAddItem();
    },

    // Confirm adding new item from modal
    confirmAddItem () {
      const groceryId = uuidv4();

      // Create grocery catalog entry
      const groceryCatalogItem = {
        id: groceryId,
        name: this.pendingItemName,
        defaultUnits: this.pendingUnits || '',
        defaultAisle: this.pendingAisle || 0
      };

      // Update local grocery catalog state immediately
      this.$store.state.groceryCatalog[groceryId] = groceryCatalogItem;

      // Save grocery catalog entry to database
      const groceryCatalogEntry = {
        path: `grocery-catalog/${groceryId}`,
        value: groceryCatalogItem
      };
      this.$store.dispatch('updateDBValue', groceryCatalogEntry);

      // Create item object for adding to shopping list
      const newItem = {
        id: groceryId,
        name: this.pendingItemName,
        quantity: this.pendingQuantity || 1,
        defaultUnits: this.pendingUnits || '',
        defaultAisle: this.pendingAisle || 0
      };

      // Add to shopping list
      this.addToShoppingList(newItem);

      // Clear the box
      this.quickAddInput = '';
      this.showSuggestions = false;
    },

    // Add item directly to shopping list
    addToShoppingList (item) {
      // Top up an existing row by groceryId (not id) — but only one still to
      // buy. A ticked-off row stays as the record of what was bought.
      const existingItem = openRowForGrocery(this.$store.state.shoppingList, item.id);
      const shoppingItemId = uuidv4();

      if (existingItem) {
        // If item already in shopping list, increase quantity
        const updatedItem = {
          ...existingItem,
          quantity: existingItem.quantity + (item.quantity || 1)
        };

        // Update local state immediately
        this.$store.state.shoppingList[existingItem.id] = updatedItem;

        // Update database
        const dbEntry = {
          path: `shopping-list/${existingItem.id}`,
          value: updatedItem
        };
        this.$store.dispatch('updateDBValue', dbEntry);
      } else {
        // Add new item to unified shopping list
        const catalogEntry = this.$store.state.groceryCatalog && this.$store.state.groceryCatalog[item.id];
        const newItem = {
          id: shoppingItemId,
          groceryId: item.id,
          quantity: item.quantity || 1,
          units: item.units || item.defaultUnits || '',
          aisle: item.aisle || item.defaultAisle || 0,
          location: item.location || (catalogEntry && catalogEntry.defaultLocation) || null,
          source: 'manual',
          purchased: false
        };

        // Update local state immediately
        this.$store.state.shoppingList[shoppingItemId] = newItem;

        // Update database
        const dbEntry = {
          path: `shopping-list/${shoppingItemId}`,
          value: newItem
        };
        this.$store.dispatch('updateDBValue', dbEntry);
      }

      // Clear input
      this.quickAddInput = '';
      this.showSuggestions = false;
    },

    // Increase item quantity in shopping list
    increaseShoppingListQuantity (item) {
      this.userInteracting = true;

      // Update the unified shopping list item directly
      const dbEntry = {
        path: `shopping-list/${item.id}`,
        value: {
          ...item,
          quantity: item.quantity + 1
        }
      };
      this.$store.dispatch('updateDBValue', dbEntry);

      // Clear interaction flag after operation
      setTimeout(() => {
        this.userInteracting = false;
      }, 500);
    },

    // Decrease item quantity in shopping list
    decreaseShoppingListQuantity (item) {
      this.userInteracting = true;

      if (item.quantity > 1) {
        // Decrease quantity
        const dbEntry = {
          path: `shopping-list/${item.id}`,
          value: {
            ...item,
            quantity: item.quantity - 1
          }
        };
        this.$store.dispatch('updateDBValue', dbEntry);
      } else {
        // Remove item from list when quantity is 1
        const dbEntry = {
          path: `shopping-list/${item.id}`,
          value: null
        };
        this.$store.dispatch('updateDBValue', dbEntry);
      }

      // Clear interaction flag after operation
      setTimeout(() => {
        this.userInteracting = false;
      }, 500);
    },

    // Remove item entirely from shopping list
    nameOf (item) {
      return item.groceryItem ? item.groceryItem.name : (item.name || 'Something');
    },
    // Why it is on the list, in a few words. A row the menu put there carries
    // "amount: why" (store/menu.js buyListWrites).
    htOf (item) {
      return (this.$store.state.groceryCatalog || {})[item.groceryId]?.ht || null;
    },
    // Everything under a row's name, as short pieces that wrap between
    // each other, never inside: how many, where on the shelf, the price.
    // The name keeps the row's full width on every row (Matt, 2026-12-17:
    // "On the closed Duo, the list items don't quite fit cleanly when they
    // are too long"; the amount used to be a column of its own, so each row's
    // name column was a different width).
    metaOf (item) {
      const parts = [];
      const amount = this.amountOf(item);
      if (amount) parts.push({ key: 'qty', text: amount });
      if (isCreamery(item)) {
        if (inNewBox(item)) parts.push({ key: 'spot', text: `From the creamery, order by ${dayLabel(this.creameryOrder.orderBy).split(',')[0]}` });
        return parts;
      }
      const ht = this.htOf(item);
      if (!ht || ht.missing) return parts;
      const spot = spotOf(ht);
      if (spot) parts.push({ key: 'spot', text: spot });
      // No prices (Matt, 2026-12-17: "I don't really care about the 'sale'
      // info", then "I'm honestly not sure I care about the prices at all").
      // They're still fetched with the stock, so they can come back.
      return parts;
    },
    dayLabel,
    // Harris Teeter or the creamery, by hand: the row moves boxes.
    async moveRow (toCreamery) {
      const row = this.liveRow || this.editingRow;
      if (!row || isCreamery(row) === toCreamery) return;
      const patch = movePatch(row, toCreamery);
      await this.$store.dispatch('mergeDBValue', { path: `shopping-list/${row.id}`, value: patch });
    },
    outOf (item) {
      const ht = this.htOf(item);
      if (outOfStock(ht)) return ht.stock === 'NOT_CARRIED' ? 'Harris Teeter may not carry this any more' : 'Out of stock there right now';
      if (runningLow(ht)) return 'Running low there';
      return '';
    },
    sectionLabel (ht) {
      return sectionOf(ht).label;
    },
    spotText (ht) {
      return spotOf(ht);
    },
    outOfStockHt (ht) {
      return outOfStock(ht);
    },
    photoOf (ht, size) {
      return photoOf(ht, size);
    },
    startPicking () {
      this.pickingProduct = true;
      this.productSearch = this.editingGrocery?.name || '';
      this.searchProducts();
    },
    async searchProducts () {
      if (!this.productSearch.trim()) return;
      this.searchingProducts = true;
      this.productError = '';
      try {
        this.productResults = await this.$store.dispatch('searchStore', this.productSearch);
        if (!this.productResults.length) this.productError = 'Nothing there by that name. Try other words.';
      } catch (error) {
        this.productError = 'Could not reach Harris Teeter just now.';
      } finally {
        this.searchingProducts = false;
      }
    },
    async pickProduct (product) {
      if (!this.editingGrocery) return;
      await this.$store.dispatch('chooseStoreProduct', { groceryId: this.editingGrocery.id, product });
      this.pickingProduct = false;
      this.productResults = [];
    },
    whyOf (item) {
      if (item.runningLow) return runningLowNote(item.runningLow);
      if (item.judged && item.judged.why) return item.judged.why;
      if (item.fromMenu) return item.fromMenu.includes(':') ? item.fromMenu.slice(item.fromMenu.indexOf(':') + 1).trim() : item.fromMenu;
      if (item.stapleDue) return item.daysSincePurchase === null || item.daysSincePurchase === undefined ? 'a regular, not bought yet' : `a regular, last bought ${item.daysSincePurchase} days ago`;
      if (item.partlyOnHand) return this.partlyText(item).note;
      return item.groceryItem && item.groceryItem.note ? item.groceryItem.note : '';
    },
    amountOf (item) {
      if (item.judged && this.judgedBuy(item)) return this.judgedBuy(item);
      if (item.partlyOnHand && this.partlyText(item).amount) return this.partlyText(item).amount;
      if (item.fromMenu && item.fromMenu.includes(':') && Number(item.quantity) === 1) return item.fromMenu.slice(0, item.fromMenu.indexOf(':')).trim();
      const units = this.pluralizedUnits(item);
      return Number(item.quantity) === 1 && !units ? '' : `${item.quantity} ${units}`.trim();
    },
    openGroceryEditor (item) {
      const entry = (this.$store.state.groceryCatalog || {})[item.groceryId];
      if (!entry) return;
      this.editingRow = item;

      this.editingGrocery = entry;
      // A copy, so Cancel leaves the catalog untouched.
      this.editForm = {
        name: entry.name || '',
        defaultUnits: entry.defaultUnits || '',
        defaultAisle: entry.defaultAisle ?? '',
        defaultLocation: entry.defaultLocation || null,
        staple: Boolean(entry.staple),
        stapleIntervalDays: entry.stapleIntervalDays || '',
        packageSize: entry.packageSize || '',
        note: entry.note || ''
      };
    },
    closeGroceryEditor () {
      this.editingGrocery = null;
      this.editingRow = null;
      this.editForm = {};
      this.pickingProduct = false;
      this.productResults = [];
      this.productError = '';
    },
    saveGrocery () {
      const entry = this.editingGrocery;
      if (!entry) return;

      const name = (this.editForm.name || '').trim();
      // A nameless ingredient is unreadable everywhere it appears, so keep the
      // old one rather than writing an empty string.
      if (!name) return;

      const interval = Number(this.editForm.stapleIntervalDays);
      const packageSize = Number(this.editForm.packageSize);

      this.$store.dispatch('updateDBValue', {
        path: `grocery-catalog/${entry.id}`,
        value: {
          ...entry,
          name,
          defaultUnits: (this.editForm.defaultUnits || '').trim(),
          defaultAisle: Number(this.editForm.defaultAisle) || 0,
          defaultLocation: this.editForm.defaultLocation || null,
          staple: Boolean(this.editForm.staple),
          // Only persisted when it is a real override; otherwise the default
          // applies and the field stays empty next time it is opened.
          stapleIntervalDays: this.editForm.staple && interval > 0 ? interval : null,
          // Same rule: blank means "unknown", which is not the same as 1.
          // Checking a meal off says out loud when it had to assume.
          packageSize: packageSize > 0 ? packageSize : null,
          // Shown under the name at the shop ("not black cherry").
          note: (this.editForm.note || '').trim() || null
        }
      });

      // The row moves to the food's aisle now, not just next time.
      const row = this.liveRow;
      const aisle = Number(this.editForm.defaultAisle) || 0;
      if (row && (Number(row.aisle) || 0) !== aisle) this.$store.dispatch('updateDBValue', { path: `shopping-list/${row.id}/aisle`, value: aisle });

      this.closeGroceryEditor();
    },
    // "I'm out of it after all." Session-scoped: it puts the row back on this
    // list without editing the grocery, and ticking it off records the real
    // purchase date, which is what actually resets the cycle.
    needStapleNow (item) {
      if (!this.forcedOntoList.includes(item.groceryId)) {
        this.forcedOntoList.push(item.groceryId);
      }
    },

    // Mark bought. Deliberately NOT a delete.
    //
    // Deleting was the old behaviour and it did not stick: the meal half of the
    // list is rebuilt from the upcoming schedule whenever meals are drawn, the
    // schedule is reordered, a drawn meal is deleted, or one is scheduled from
    // Show Meals. A deletion was never an input to that calculation, so anything
    // bought for a still-upcoming meal simply came back. Manual items stayed
    // gone, which meant the same gesture quietly did two different things.
    markPurchased (item) {
      this.setPurchased(item, true);
    },
    unmarkPurchased (item) {
      this.setPurchased(item, false);
    },
    setPurchased (item, purchased) {
      this.userInteracting = true;

      const updated = { ...item, purchased };
      // The day it was ticked: a regular or a hand-added row bought today
      // stays in Bought for the rest of the trip and is cleared after that
      // (shoppingPlan.js). Opening the list again must not undo a tick.
      if (purchased) updated.purchasedOn = todayISO();
      else delete updated.purchasedOn;
      delete updated.groceryItem; // a read-time join, never persisted
      // Everything the partition attaches is DERIVED AT READ TIME from the
      // catalog and the fridge. Persisting any of it would freeze a moment's
      // answer into the row and have it read back as fact after the fridge had
      // moved on — the row would go on claiming you have two blocks of cheddar
      // long after they were eaten.
      delete updated.stapleDue;
      delete updated.daysSincePurchase;
      delete updated.onHand;
      delete updated.packagesOnHand;
      delete updated.packagesNeeded;
      delete updated.assumedPackageSize;
      delete updated.partlyOnHand;
      delete updated.partlyShort;
      delete updated.partlyAmount;
      delete updated.judged;

      this.$store.dispatch('updateDBValue', {
        path: `shopping-list/${item.id}`,
        value: updated
      });

      // Record WHEN it was bought, on the grocery itself. This is what lets a
      // staple settle down and, more importantly, come back later — without it
      // a staple would be hidden forever, which is exactly the failure mode
      // this feature must not have.
      if (purchased) {
        const entry = (this.$store.state.groceryCatalog || {})[item.groceryId];
        // The purchase half of the usage log (store/usage.js): a rate is
        // measured across a shop only when it says how many were bought, and
        // the rows he adds himself give the buying rhythm.
        if (item.groceryId) {
          const count = packagesBought(item, entry);
          this.$store.dispatch('mergeDBValue', {
            path: `usage-log/${item.groceryId}`,
            value: {
              [`${todayISO()}/bought`]: item.source === 'meal' ? 'meal' : 'manual',
              ...(count ? { [`${todayISO()}/boughtCount`]: count } : {})
            }
          }).catch((error) => console.error('Failed to log the purchase:', error));
        }
        if (entry) {
          this.$store.dispatch('updateDBValue', {
            path: `grocery-catalog/${item.groceryId}`,
            // Where it was bought, as the list said to (store/creamery.js):
            // the menu reads it back to know which meat is the creamery's.
            value: { ...entry, lastPurchased: todayISO(), boughtAt: boughtAt(item, todayISO()) }
          });
        }
        // No longer forced onto the list — it has been dealt with.
        this.forcedOntoList = this.forcedOntoList.filter((id) => id !== item.groceryId);
      }

      // Clear interaction flag after operation
      setTimeout(() => {
        this.userInteracting = false;
      }, 500);
    },

    // Setup protection against service worker reloads
    setupReloadProtection () {
      // Create a flag to prevent reloads
      window.preventReload = false;

      // Override the reload by adding an event listener
      this.handleBeforeUnload = (e) => {
        if (this.userInteracting) {
          e.preventDefault();
          e.returnValue = '';
          return '';
        }
      };
      window.addEventListener('beforeunload', this.handleBeforeUnload);

      // Store original reload and create protected version
      const originalReload = window.location.reload.bind(window.location);

      // Create a custom reload function
      window.safeReload = () => {
        if (this.userInteracting) {
          this.scheduleDelayedReload();
        } else {
          originalReload();
        }
      };

      // Listen for service worker updates
      if ('serviceWorker' in navigator) {
        this.handleServiceWorkerMessage = (event) => {
          if (event.data && event.data.type === 'SKIP_WAITING') {
            window.safeReload();
          }
        };
        navigator.serviceWorker.addEventListener('message', this.handleServiceWorkerMessage);
      }
    },

    // Schedule a delayed reload when user is done
    scheduleDelayedReload () {
      const checkAndReload = () => {
        if (!this.userInteracting) {
          window.location.reload();
        } else {
          setTimeout(checkAndReload, 1000);
        }
      };
      setTimeout(checkAndReload, 1000);
    },

    pluralizedUnits (ingredient) {
      if (!ingredient.units) return '';

      // Always pluralize based on the item's quantity
      return pluralize(ingredient.units, ingredient.quantity);
    },

    formatPackages,

    // "1 more package", with "you have 2 packages (4 cups), meals need 5 cups"
    // under the name — see partlyCoveredText.
    partlyText (ingredient) {
      return partlyCoveredText(ingredient);
    },

    // Ask the reader to check the list against the fridge, a few seconds
    // after the last change (a plan lands as a burst of row writes). The
    // store asks at most once for any given list and fridge.
    askForJudgement () {
      clearTimeout(this.judgementTimer);
      this.judgementTimer = setTimeout(() => {
        if (!this.planning) this.$store.dispatch('refreshListJudgement');
        else this.askForJudgement();
      }, 4000);
    },

    // Which evidence is keeping this row off the list, in the order of how
    // much it is worth trusting. "The fridge holds enough" is something
    // somebody described; "you bought one recently" is arithmetic on a date.
    // Saying which lets a wrong call be spotted rather than silently believed.
    // "1 more can": what the reader says to buy for a judged row.
    judgedBuy (ingredient) {
      return buyText(ingredient.judged);
    },

    cupboardReason (ingredient) {
      // The reader's own sentence, when it is the one that decided.
      if (ingredient.judged && ingredient.judged.why) return ingredient.judged.why;
      if (ingredient.onHand) {
        const held = ingredient.packagesOnHand
          ? `in the house — ${this.formatPackages(ingredient.packagesOnHand)}`
          : 'in the house';
        // A guessed package size is what decided this, and a guess that takes
        // something off a shopping list has to be visible before the shop, not
        // explained in the kitchen afterwards.
        return ingredient.assumedPackageSize ? `${held} (assuming one covers it)` : held;
      }
      if (ingredient.daysSincePurchase === null || ingredient.daysSincePurchase === undefined) {
        return 'no purchase recorded';
      }
      return `bought ${ingredient.daysSincePurchase} days ago`;
    },
  },
};
</script>

<style scoped>
/* The shopping list (2026-12-16, the refresh): an add box, then the list
   aisle by aisle, a circle to tick, a tap on the name for the details. */
.shop-add { position: relative; display: flex; gap: 0.5rem; margin-bottom: 0.6rem; }
.shop-add__input { flex: 1; min-width: 0; min-height: 50px; padding: 0 0.9rem; border: 2px solid #dee2e6; border-radius: 0.75rem; font: inherit; font-size: 1.05rem; }
.shop-add__input:focus { outline: none; border-color: #274c77; }
.shop-add__go { flex: 0 0 auto; min-width: 70px; min-height: 50px; border: 0; border-radius: 0.75rem; background: #274c77; color: #fff; font: inherit; font-weight: 800; }
.shop-add__go:disabled { background: #b8c4d3; }
.shop-suggest { position: absolute; top: calc(100% + 4px); left: 0; right: 78px; z-index: 20; list-style: none; margin: 0; padding: 0.3rem; background: #fff; border: 2px solid #dee2e6; border-radius: 0.75rem; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12); }
.shop-suggest button { display: block; width: 100%; min-height: 44px; padding: 0 0.7rem; border: 0; border-radius: 0.5rem; background: transparent; text-align: left; font: inherit; }
.shop-suggest button:active { background: #f3f6fa; }

.shop-status { margin: 0 0 0.4rem; }
.shop-talk { width: 100%; margin: 0.2rem 0 0.9rem; }
.shop-top { display: flex; align-items: center; gap: 0.6rem; margin: 0 0 0.4rem; }
.shop-top .shop-status { flex: 1; min-width: 0; margin: 0; }
.shop-rework { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 0.35rem; min-height: 44px; white-space: nowrap; transition: transform 0.08s ease, background-color 0.15s ease; }
.shop-rework:active:not(:disabled) { transform: scale(0.94); background: #274c77; color: #fff; }
.shop-rework--busy, .shop-rework:disabled { opacity: 1; background: #eef2f7; }
.shop-rework--busy .bi { animation: shop-spin 0.8s linear infinite; }
@keyframes shop-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .shop-rework--busy .bi { animation: none; } }
.shop-plan { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.2rem 0 0.6rem; }
.shop-plan__go { width: 100%; min-height: 48px; display: inline-flex; align-items: center; justify-content: center; gap: 0.45rem; background: #274c77; border-color: #274c77; color: #fff; font-weight: 800; }
.shop-plan__go.shop-rework--busy { background: #eef2f7; color: #274c77; }
.shop-plan__go.shop-rework--busy .bi { animation: shop-spin 1.2s linear infinite; }
.shop-plan__note { margin: 0; color: #4a5560; font-size: 0.88rem; }
.shop-plan__note--done { color: #1f4d2c; font-weight: 600; }
.shop-rework__note { margin: 0 0 0.6rem; padding: 0.45rem 0.7rem; border-radius: 0.6rem; background: #e8f3ec; color: #1f4d2c; font-weight: 600; font-size: 0.92rem; }
.shop-new { margin: 0 0 1.2rem; padding: 0.9rem 1rem 0.6rem; border: 2px solid #274c77; border-radius: 1rem; background: #f5f8fc; }
.shop-new__eyebrow { margin: 0; font-size: 0.75rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: #c2410c; }
.shop-new__name { margin: 0.1rem 0 0.2rem; font-size: 1.2rem; font-weight: 800; color: #274c77; }
.shop-new__line { margin: 0 0 0.3rem; color: #4a5560; }
.shop-new .shop-item { border-bottom-color: #e3e9f1; }
.shop-new__answer { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.6rem; }
.shop-new__answer .rv-pill { min-height: 44px; }
.shop-new__yes { background: #274c77; border-color: #274c77; color: #fff; }
.shop-status__count { color: #212529; }

.shop-regulars .rv-plain li { align-items: center; }
.shop-regulars__answer { display: flex; gap: 0.4rem; flex: 0 0 auto; }
.shop-regulars__answer .rv-pill { min-height: 40px; padding: 0 0.8rem; }

.shop-items { list-style: none; margin: 0; padding: 0; }
.shop-item { display: flex; align-items: center; gap: 0.5rem; min-height: 56px; border-bottom: 1px solid #eef0f2; }
.shop-item__tick { flex: 0 0 auto; width: 48px; height: 48px; display: flex; align-items: center; justify-content: flex-end; border: 0; background: transparent; }
.shop-item__tick span { width: 26px; height: 26px; border: 2px solid #274c77; border-radius: 50%; }
.shop-item__tick:active span { background: #274c77; }
.shop-item__main { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 0.4rem 0; border: 0; background: transparent; text-align: left; font: inherit; color: inherit; }
.shop-item__name { font-weight: 700; overflow-wrap: anywhere; }
.shop-store { color: #274c77; font-size: 0.85rem; font-weight: 600; }
.shop-out { color: #b42318; font-size: 0.85rem; font-weight: 600; }
.shop-ht { margin: 0 0 0.9rem; padding: 0.7rem 0.8rem; border-radius: 0.8rem; background: #f5f8fc; border: 1px solid #dde6f0; }
.shop-ht p { margin: 0; }
.shop-ht__head { font-size: 0.75rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: #274c77; }
.shop-ht__name { font-weight: 700; overflow-wrap: anywhere; }
.shop-ht__where { color: #4a5560; font-size: 0.88rem; }
.shop-ht__change { margin-top: 0.3rem; min-height: 40px; }
.shop-ht__search { display: flex; gap: 0.4rem; margin: 0.5rem 0; }
.shop-ht__search input { flex: 1; min-width: 0; font-size: 16px; }
.shop-ht__results { list-style: none; margin: 0; padding: 0; max-height: 40dvh; overflow-y: auto; }
.shop-ht__photo { display: block; width: 100%; height: 11rem; margin: 0.4rem 0 0.5rem; object-fit: contain; background: #fff; border-radius: 0.6rem; }
.shop-ht__thumb { flex: none; width: 3rem; height: 3rem; object-fit: contain; background: #fff; border-radius: 0.4rem; }
.shop-ht__result-text { display: flex; flex-direction: column; min-width: 0; }
.shop-ht__results button { display: flex; flex-direction: row; align-items: center; gap: 0.6rem; width: 100%; padding: 0.5rem 0.2rem; border: 0; border-bottom: 1px solid #e3e9f1; background: transparent; text-align: left; font: inherit; color: inherit; }
.shop-creamery { margin: 0 0 1.2rem; padding: 0.9rem 1rem 0.8rem; border: 2px solid #2e6b3f; border-radius: 1rem; background: #f3f8f2; }
.shop-creamery__eyebrow { color: #2e6b3f; }
.shop-creamery__title { margin: 0.1rem 0 0.2rem; font-size: 1.2rem; font-weight: 800; color: #1f4d2c; }
.shop-creamery .shop-item { border-bottom-color: #dfeadb; }
.shop-creamery .shop-item__tick span { border-color: #2e6b3f; }
.shop-creamery__open { display: inline-flex; align-items: center; gap: 0.4rem; margin-top: 0.6rem; min-height: 44px; text-decoration: none; }
.shop-where { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; margin: 0 0 0.8rem; }
.shop-where__choices { display: flex; gap: 0.4rem; }
.shop-where__choices [aria-pressed="true"] { background: #274c77; border-color: #274c77; color: #fff; }
.shop-why { color: #4a5560; font-size: 0.88rem; font-weight: 400; overflow-wrap: anywhere; }
/* The dots between the pieces: each piece carries its dot in front, and the
   row is pulled left by one dot's width inside a clipping box, so a piece
   that starts a wrapped line has its dot cut off rather than leading it. */
.shop-meta { display: block; overflow: hidden; color: #274c77; font-size: 0.85rem; font-weight: 600; line-height: 1.45; }
.shop-meta__row { display: flex; flex-wrap: wrap; align-items: baseline; margin-left: -1.1em; }
.shop-meta__part { position: relative; padding-left: 1.1em; white-space: nowrap; }
.shop-meta__part::before { content: "·"; position: absolute; left: 0; width: 1.1em; text-align: center; color: #8a949e; font-weight: 400; }
.shop-meta__part--qty { color: #1d2733; }

.shop-empty { text-align: center; padding: 1.5rem 0; }
.shop-empty .bi { font-size: 2.4rem; color: #8a949e; }
.shop-more .rv-plain li { align-items: center; }
.shop-more .rv-pill { min-height: 40px; padding: 0 0.8rem; flex: 0 0 auto; }
.rv-pill--quiet { border-color: #dee2e6; color: #4a5560; }

.shop-edit { display: flex; flex-direction: column; gap: 0.7rem; }
.shop-edit__qty { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding-bottom: 0.7rem; border-bottom: 1px solid #eef0f2; font-weight: 700; }
.shop-edit__stepper { display: flex; align-items: center; gap: 0.6rem; }
.shop-edit__stepper .rv-pill { width: 44px; min-height: 44px; padding: 0; }
.shop-edit__stepper strong { min-width: 2ch; text-align: center; font-size: 1.15rem; }
.shop-edit__field { display: flex; flex-direction: column; gap: 0.25rem; font-weight: 600; font-size: 0.9rem; }
.shop-edit__pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
.shop-edit__inline { display: flex; align-items: center; gap: 0.5rem; }
.shop-edit__check { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; font-weight: 600; }
.shop-edit__check input { width: 1.3rem; height: 1.3rem; }
.edit-warning { margin: 0; color: #8a5a12; font-size: 0.88rem; }
</style>
