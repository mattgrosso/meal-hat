<template>
  <div class="shopping-list">
    <Header headerText="Shopping List"/>
    <div class="shopping-list-body p-3">
      <div class="row">
        <div class="col-12">
          <!-- Quick Add Section -->
          <div class="my-3" data-step="1">
            <div class="input-group mb-2">
              <input
                type="text"
                class="form-control"
                placeholder="Add item to shopping list..."
                v-model="quickAddInput"
                @keyup.enter="handleQuickAdd"
                @input="updateSuggestions"
                ref="quickAddInput"
              >
              <button
                class="btn btn-primary"
                :disabled="!quickAddInput.trim()"
                @click="handleQuickAdd"
              >
                Add
              </button>
            </div>

            <!-- Suggestions Dropdown -->
            <div v-if="showSuggestions && filteredSuggestions.length" class="suggestions-dropdown">
              <div
                v-for="suggestion in filteredSuggestions"
                :key="suggestion.id"
                class="suggestion-item"
                @click="selectSuggestion(suggestion)"
              >
                <span class="suggestion-name">{{ suggestion.name }}</span>
                <span class="suggestion-details">{{ suggestion.quantity }} {{ suggestion.units }}</span>
              </div>
            </div>
          </div>

          <!-- Worked out fresh on every open (shoppingPlan.js) — from the
               schedule, the kitchen snapshot and the regulars. Safe to repeat:
               ticks and hand-added rows are never touched. -->
          <p class="planned-line small text-muted mb-2">
            <template v-if="planning">Working out the list…</template>
            <template v-else-if="plannedAtLabel">Worked out at {{ plannedAtLabel }} from the schedule and the kitchen ·
              <button type="button" class="btn btn-link btn-sm p-0 align-baseline" @click="planList">Refresh</button>
            </template>
            <!-- The reader's check of the list against the fridge
                 (store/listJudgement.js). Until it lands the rows are judged
                 by the old rules, so nothing waits on it. -->
            <span v-if="!planning && judgingList" class="d-block">Checking it against the kitchen…</span>
            <span v-else-if="!planning && judgementCurrent" class="d-block">Checked against the kitchen by Claude at {{ judgedAtLabel }}</span>
          </p>

          <!-- Maybe add these? Foods that look like regulars but are not
               staples yet (regularSuggestions.js). Worked out on read and
               written only when he answers: Yes makes it a staple and puts it
               on this list, No hides it for about two months. -->
          <div v-if="regularSuggestions.length" class="regular-suggestions my-3" data-step="6">
            <p class="regular-suggestions-title mb-1">Maybe add these?</p>
            <p class="small text-muted mb-2">Yes adds it to this list and keeps it coming back when you're due.</p>
            <ul class="list-group">
              <li class="list-group-item d-flex justify-content-between align-items-center gap-2" v-for="suggestion in regularSuggestions" :key="suggestion.groceryId">
                <span class="regular-suggestion-text">
                  {{ suggestion.name }}
                  <span class="staple-due-note">{{ suggestionReason(suggestion) }}</span>
                </span>
                <span class="d-flex gap-1 flex-shrink-0">
                  <button class="btn btn-sm btn-success" :aria-label="`Yes, add ${suggestion.name}`" @click="answerSuggestion(suggestion, true)">Yes</button>
                  <button class="btn btn-sm btn-outline-secondary" :aria-label="`No, not ${suggestion.name}`" @click="answerSuggestion(suggestion, false)">No</button>
                </span>
              </li>
            </ul>
          </div>

          <!-- Sort Toggle -->
          <div v-if="sortedShoppingList.length" class="d-flex gap-2 mb-3">
            <button
              class="btn btn-sm"
              :class="sortMode === 'aisle' ? 'btn-primary' : 'btn-outline-secondary'"
              @click="sortMode = 'aisle'"
            >Sort by Aisle</button>
            <button
              class="btn btn-sm"
              :class="sortMode === 'location' ? 'btn-primary' : 'btn-outline-secondary'"
              @click="sortMode = 'location'"
            >Sort by Home Location</button>
          </div>

          <!-- Shopping List -->
          <div v-if="sortedShoppingList.length">
            <h3>Your Shopping List</h3>
            <ul class="list-group my-3" data-step="2">
              <li class="list-group-item" v-for="ingredient in sortedShoppingList" :key="ingredient.id">
                <!-- First line: Item name and quantity -->
                <div class="d-flex justify-content-between align-items-center mb-2">
                  <span class="fw-bold">
                    {{ ingredient.groceryItem ? ingredient.groceryItem.name : ingredient.name }}
                    <button
                      type="button"
                      class="edit-grocery"
                      title="Edit this ingredient"
                      aria-label="Edit this ingredient"
                      @click="openGroceryEditor(ingredient)"
                    ><i class="bi bi-pencil"></i></button>
                    <!-- What to get, when the name alone isn't enough. -->
                    <span v-if="ingredient.groceryItem && ingredient.groceryItem.note" class="item-note">
                      {{ ingredient.groceryItem.note }}
                    </span>
                    <!-- A staple that came back says why, rather than just
                         reappearing without explanation. -->
                    <!-- Added by a talk-through because it is about to run
                         out — says how fast it goes, so a bad guess shows. -->
                    <span v-if="ingredient.runningLow" class="staple-due-note">
                      {{ runningLowNote(ingredient.runningLow) }}
                    </span>
                    <!-- The reader's sum: what the meals need, what is here. -->
                    <span v-else-if="ingredient.judged && ingredient.judged.why" class="staple-due-note">
                      {{ ingredient.judged.why }}
                    </span>
                    <span v-else-if="ingredient.stapleDue" class="staple-due-note">
                      {{ ingredient.daysSincePurchase === null || ingredient.daysSincePurchase === undefined
                        ? 'staple — not bought yet'
                        : `staple — last bought ${ingredient.daysSincePurchase} days ago` }}
                    </span>
                    <!-- Partly covered. The row stays, because a meal short of
                         an ingredient is the failure this whole area exists to
                         avoid — but saying what is already here stops it
                         reading as "buy the whole amount again". -->
                    <span v-else-if="ingredient.partlyOnHand" class="staple-due-note">
                      {{ partlyText(ingredient).note }}
                    </span>
                  </span>
                  <!-- Partly covered: the amount still to buy, not the whole
                       of what the meals need — the note carries the sum. -->
                  <span v-if="ingredient.judged && judgedBuy(ingredient)" class="text-nowrap ms-2">{{ judgedBuy(ingredient) }}</span>
                  <span v-else-if="ingredient.partlyOnHand && partlyText(ingredient).amount" class="text-nowrap ms-2">{{ partlyText(ingredient).amount }}</span>
                  <span v-else>{{ ingredient.quantity }} {{ pluralizedUnits(ingredient) }}</span>
                </div>
                <!-- Second line: Aisle input and location selector -->
                <div class="d-flex align-items-center gap-2 mb-2">
                  <label class="form-label me-1 mb-0 small text-muted">Aisle:</label>
                  <div class="input-group input-group-sm aisle-input-group" style="width: 120px;" :data-step="ingredient === sortedShoppingList[0] ? '3' : undefined">
                    <input type="number" class="form-control aisle-input" :value="ingredient.aisle" @focus="showAisleButton(ingredient)" @blur="handleAisleBlur" @input="updateAisleValue" placeholder="##">
                    <button v-if="activeAisleInputs[ingredient.id]" class="btn btn-outline-secondary btn-sm" type="button" @click="updateGroceryItemAisle(ingredient)"><i class="bi bi-arrow-right"></i></button>
                  </div>
                  <label class="form-label ms-2 me-1 mb-0 small text-muted">Location:</label>
                  <select
                    class="form-select form-select-sm location-select"
                    :value="ingredient.location || ''"
                    @change="updateItemLocation(ingredient, $event.target.value)"
                  >
                    <option value="">—</option>
                    <option value="upstairs">Upstairs</option>
                    <option value="downstairs">Downstairs</option>
                  </select>
                </div>
                <!-- Third line: +/- buttons -->
                <!-- Staple sits HERE rather than on the aisle/location line.
                     On a 402px phone that line was already using its full width:
                     adding a 52px control overflowed the row by 15px and
                     squeezed the aisle input from 72px down to 18px, which is
                     what "ruined the layout" meant. This line has three 40px
                     buttons and room to spare. -->
                <div class="d-flex justify-content-between align-items-center gap-2" :data-step="ingredient === sortedShoppingList[0] ? '4' : undefined">
                  <label class="staple-toggle" :title="stapleTitle(ingredient)">
                    <input type="checkbox" :checked="isStaple(ingredient)" @change="toggleStaple(ingredient, $event.target.checked)">
                    <span>Staple</span>
                  </label>
                  <span class="d-flex gap-2">
                  <button class="btn btn-sm btn-primary" @click="increaseShoppingListQuantity(ingredient)" style="width: 40px;">+1</button>
                  <button class="btn btn-sm btn-secondary" @click="decreaseShoppingListQuantity(ingredient)" style="width: 40px;">-1</button>
                  <!-- Marks it bought rather than deleting it. Same gesture and
                       the same immediate result — it leaves the list — but it is
                       now recorded, so a regeneration cannot bring it back. -->
                  <button class="btn btn-sm btn-success" title="Got it" aria-label="Got it" @click="markPurchased(ingredient)" style="width: 40px;"><i class="bi bi-check-lg" style="font-size: 1.2em;"></i></button>
                  </span>
                </div>
              </li>
            </ul>
          </div>

          <!-- Already here: food the fridge holds enough of, plus staples
               bought recently enough that you should still have them. NOT
               hidden and NOT deleted — the rows are intact, and each one can be
               pulled onto the list in a tap. Staples also return on their own
               once past their interval. -->
          <div v-if="cupboardItems.length" class="cupboard-section my-3" data-step="5">
            <button type="button" class="cupboard-toggle" @click="showCupboard = !showCupboard">
              <i :class="showCupboard ? 'bi bi-chevron-down' : 'bi bi-chevron-right'"></i>
              Already have ({{ cupboardItems.length }})
            </button>

            <ul v-if="showCupboard" class="list-group my-2">
              <li class="list-group-item d-flex justify-content-between align-items-center cupboard-item" v-for="ingredient in cupboardItems" :key="ingredient.id">
                <span>
                  {{ ingredient.groceryItem ? ingredient.groceryItem.name : ingredient.name }}
                  <!-- Which reason is keeping this off the list. "The fridge
                       has one" is evidence; "you bought one recently" is a
                       guess from a date. Saying which lets a wrong call be
                       spotted rather than silently trusted. -->
                  <span class="cupboard-meta">
                    {{ cupboardReason(ingredient) }}
                  </span>
                </span>
                <button class="btn btn-sm btn-outline-secondary" title="Add to the list anyway" aria-label="Add to the list anyway" @click="needStapleNow(ingredient)">
                  Need it
                </button>
              </li>
            </ul>
          </div>

          <!-- Bought. Collapsed by default: this is a record, not a worklist.
               Meal-sourced rows clear themselves once their meal is in the past,
               because regeneration stops deriving them. -->
          <div v-if="purchasedItems.length" class="purchased-section my-3" :data-step="cupboardItems.length ? null : '5'">
            <button type="button" class="purchased-toggle" @click="showPurchased = !showPurchased">
              <i :class="showPurchased ? 'bi bi-chevron-down' : 'bi bi-chevron-right'"></i>
              Bought ({{ purchasedItems.length }})
            </button>

            <ul v-if="showPurchased" class="list-group my-2">
              <li class="list-group-item d-flex justify-content-between align-items-center purchased-item" v-for="ingredient in purchasedItems" :key="ingredient.id">
                <span>{{ ingredient.groceryItem ? ingredient.groceryItem.name : ingredient.name }}</span>
                <span class="d-flex align-items-center gap-2">
                  <span class="small">{{ ingredient.quantity }} {{ pluralizedUnits(ingredient) }}</span>
                  <button class="btn btn-sm btn-outline-secondary" title="Put it back" aria-label="Put it back" @click="unmarkPurchased(ingredient)">
                    <i class="bi bi-arrow-counterclockwise"></i>
                  </button>
                </span>
              </li>
            </ul>
          </div>

          <!-- Empty State. Conditions spelled out rather than chained with
               v-else: the bought section sits between this and the list, so an
               v-else would attach to the wrong sibling. -->
          <div v-if="!sortedShoppingList.length && !purchasedItems.length" class="text-center py-4 text-muted">
            <i class="bi bi-cart3" style="font-size: 3rem; opacity: 0.5;"></i>
            <p class="mt-2">Start typing to add items to your shopping list</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Edit the GROCERY, not this week's row. Everything here lives on the
         catalog entry, so a rename shows up in every meal that uses it — meals
         reference the grocery by id, never by name. -->
    <AppModal
      v-if="editingGrocery"
      :showModal="Boolean(editingGrocery)"
      title="Edit ingredient"
      primaryButtonText="Save"
      secondaryButtonText="Cancel"
      :closeModalCallback="closeGroceryEditor"
      :primaryButtonCallback="saveGrocery"
      :secondaryButtonCallback="closeGroceryEditor"
    >
      <div class="row g-2 text-start">
        <div class="col-12">
          <label class="form-label">Name</label>
          <input type="text" class="form-control" v-model="editForm.name">
          <p v-if="nameClash" class="edit-warning">
            "{{ editForm.name }}" is already another ingredient. Two entries with the same
            name will both keep appearing — merge them instead if that isn't what you want.
          </p>
        </div>
        <div class="col-12">
          <label class="form-label">Note for the shop</label>
          <input type="text" class="form-control" v-model="editForm.note" placeholder="e.g. not black cherry">
        </div>
        <div class="col-6">
          <label class="form-label">Default units</label>
          <input type="text" class="form-control" v-model="editForm.defaultUnits" placeholder="cups, lbs…">
        </div>
        <div class="col-6">
          <label class="form-label">Default aisle</label>
          <input type="number" step="0.1" class="form-control" v-model="editForm.defaultAisle">
        </div>
        <div class="col-12">
          <label class="form-label">Default home location</label>
          <select class="form-select" v-model="editForm.defaultLocation">
            <option :value="null">—</option>
            <option value="upstairs">Upstairs</option>
            <option value="downstairs">Downstairs</option>
          </select>
        </div>
        <div class="col-12">
          <label class="staple-toggle">
            <input type="checkbox" v-model="editForm.staple">
            <span>Something you always have (a staple)</span>
          </label>
        </div>
        <!-- The per-item interval has existed in the data since staples shipped
             but had no way to set it. Salt and flour plainly want different
             numbers from the 60-day default. -->
        <div v-if="editForm.staple" class="col-12">
          <label class="form-label">Put it back on the list after</label>
          <div class="input-group">
            <input type="number" min="1" class="form-control" v-model="editForm.stapleIntervalDays" :placeholder="String(defaultStapleInterval)">
            <span class="input-group-text">days</span>
          </div>
          <p class="edit-hint">Leave blank for the default of {{ defaultStapleInterval }} days.</p>
        </div>

        <!-- How much of this food comes in one package.
             This is the bridge between a recipe and the fridge. Meal quantities
             are recorded in whatever unit suits the recipe — 28 for a can of
             tomato sauce, meaning 28 OUNCES — while the fridge holds physical
             packages. One number per food reconciles them, and without it
             checking a meal off has to assume a whole package. -->
        <div class="col-12">
          <label class="form-label">One package contains</label>
          <div class="input-group">
            <input type="number" min="0" step="any" class="form-control" v-model="editForm.packageSize" placeholder="1">
            <span class="input-group-text">{{ editForm.defaultUnits || 'units' }}</span>
          </div>
          <p class="edit-hint">
            What one package holds, in the units your recipes use for it. A
            28&nbsp;oz can of tomato sauce is 28. A box of orzo you use one of
            is 1.
          </p>
        </div>
      </div>
    </AppModal>

    <!-- Quick Details Modal -->
    <div class="modal fade" id="quickDetailsModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">Add "{{ pendingItemName }}"</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div class="row g-2">
              <div class="col-6">
                <label class="form-label">Quantity</label>
                <input type="number" class="form-control" v-model="pendingQuantity" min="1">
              </div>
              <div class="col-6">
                <label class="form-label">Units</label>
                <input type="text" class="form-control" v-model="pendingUnits" placeholder="lbs, cans, etc.">
              </div>
              <div class="col-12">
                <label class="form-label">Aisle (optional)</label>
                <input type="number" class="form-control" v-model="pendingAisle" placeholder="Aisle number">
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-primary" @click="confirmAddItem">Add to List</button>
          </div>
        </div>
      </div>
    </div>

    <span class="start-tour-button" @click="this.startTour()">
      <i class="bi bi-question-circle"/>
    </span>
  </div>
</template>

<script>
import pluralize from 'pluralize';
import { v4 as uuidv4 } from 'uuid';
import { Modal } from 'bootstrap';
// Shepherd is loaded ON DEMAND, inside startTour().
//
// It was a static import here and in five other components, so the tour library
// and its stylesheet were downloaded by every visit — to power a "?" button most
// visits never press.
import Header from '@/components/Header.vue';
// Aliased: `Modal` in this file is already Bootstrap's, used by the quick-add
// dialog. This one is the app's own hand-rolled component.
import AppModal from '@/components/Modal.vue';
import { partitionStaples, partlyCoveredText, formatPackages, DEFAULT_STAPLE_INTERVAL_DAYS } from '@/store/staples';
import { judgementBasis, judgementFor, buyText } from '@/store/listJudgement';
import { normalizeName } from '@/store/ingredients';
import { todayISO } from '@/store/schedule';
import { runningLowNote, packagesBought } from '@/store/usage';
import { openRowForGrocery } from '@/store/purchases';
import { suggestRegulars, suggestionReason, answerPatch } from '@/store/regularSuggestions';
import { markBusy, clearBusy } from '@/utils/appUpdate';

// The reason string this screen registers with the auto-update machinery.
const BUSY_REASON = 'shopping-list';

export default {
  name: 'ShoppingList',
  components: {
    Header,
    AppModal
  },
  data () {
    return {
      // Quick add functionality
      quickAddInput: '',
      showSuggestions: false,
      filteredSuggestions: [],

      // Modal data for new items
      pendingItemName: '',
      pendingQuantity: 1,
      pendingUnits: '',
      pendingAisle: null,

      // Track which aisle inputs are being used
      activeAisleInputs: {},

      // Track if user is actively interacting with the shopping list
      userInteracting: false,

      // Temporarily store aisle value while editing
      tempAisleValue: undefined,

      // Sort mode: 'aisle' or 'location'
      sortMode: 'aisle',

      // The bought list is a record you occasionally need, not part of shopping.
      showPurchased: false,

      // Same for the cupboard: a reassurance, not a worklist.
      showCupboard: false,

      // The grocery being edited (a catalog entry), and a working copy so
      // Cancel really cancels.
      editingGrocery: null,
      editForm: {},

      // True while the list is being worked out (see planList).
      planning: false,

      // Staples the user has explicitly pulled onto this list despite being in
      // the cupboard. Session-only on purpose — "I'm out of olive oil" is about
      // this shopping trip, and marking it bought records the real answer.
      forcedOntoList: []
    }
  },
  async mounted () {
    this.planList();
    this.askForJudgement();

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

    sortedShoppingList () {
      const items = [...this.stapleSplit.list];
      if (this.sortMode === 'location') {
        const order = { upstairs: 0, downstairs: 1 };
        return items.sort((a, b) => {
          const aHas = a.location in order;
          const bHas = b.location in order;
          if (!aHas && !bHas) return 0;
          if (!aHas) return -1;
          if (!bHas) return 1;
          return order[a.location] - order[b.location];
        });
      }
      return items.sort((a, b) => {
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
    async planList () {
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

    // Show modal for new item details
    showNewItemModal (itemName) {
      this.pendingItemName = itemName;
      this.pendingQuantity = 1;
      this.pendingUnits = '';
      this.pendingAisle = null;

      // Use Bootstrap's Modal API directly. Relying on a global window.bootstrap
      // (which our ESM build never sets) forced a manual show that Bootstrap's own
      // data-bs-dismiss handler then couldn't close, leaving the modal stuck on top
      // of the page and the whole screen unresponsive.
      this.$nextTick(() => {
        const modalEl = document.getElementById('quickDetailsModal');
        Modal.getOrCreateInstance(modalEl).show();
      });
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

      // Close modal and clear inputs
      const modalEl = document.getElementById('quickDetailsModal');
      Modal.getOrCreateInstance(modalEl).hide();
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
    openGroceryEditor (item) {
      const entry = (this.$store.state.groceryCatalog || {})[item.groceryId];
      if (!entry) return;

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
      this.editForm = {};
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

      this.$emit('showToast', { delay: 3000, message: `Updated ${name}.` });
      this.closeGroceryEditor();
    },
    isStaple (item) {
      return Boolean((this.$store.state.groceryCatalog || {})[item.groceryId]?.staple);
    },
    stapleTitle (item) {
      return this.isStaple(item)
        ? 'A staple — kept in the cupboard section until it is due again'
        : 'Mark as something you always have';
    },
    // Staple-ness belongs to the grocery, not to this week's row, so it is
    // written to the catalog — the same place aisle and location defaults go.
    toggleStaple (item, staple) {
      const entry = (this.$store.state.groceryCatalog || {})[item.groceryId];
      if (!entry) return;

      this.$store.dispatch('updateDBValue', {
        path: `grocery-catalog/${item.groceryId}`,
        value: { ...entry, staple }
      });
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
            value: { ...entry, lastPurchased: todayISO() }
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

    // Show update button when input is focused
    showAisleButton (ingredient) {
      this.activeAisleInputs[ingredient.id] = true;
      this.userInteracting = true;
    },

    // Hide update button when input loses focus
    hideAisleButton (ingredient) {
      // Delay hiding to allow button click
      setTimeout(() => {
        this.activeAisleInputs[ingredient.id] = false;
        // Check if any inputs are still active
        const hasActiveInputs = Object.values(this.activeAisleInputs).some(active => active);
        if (!hasActiveInputs) {
          this.userInteracting = false;
        }
      }, 150);
    },

    // Track aisle input changes
    updateAisleValue (event) {
      // Store the value temporarily - we'll save it on blur
      this.tempAisleValue = parseFloat(event.target.value) || 0;
    },

    // Handle blur event on aisle input - update aisle AND hide button
    handleAisleBlur (event) {
      const ingredient = this.getIngredientFromInputEvent(event);
      if (ingredient && this.tempAisleValue !== undefined) {
        // Update the ingredient's aisle value
        ingredient.aisle = this.tempAisleValue;
        // Save to database
        this.updateGroceryItemAisle(ingredient);
      }
      // Hide the button
      this.hideAisleButton(ingredient);
      this.tempAisleValue = undefined;
    },

    // Helper to find ingredient from input event
    getIngredientFromInputEvent (event) {
      const inputElement = event.target;
      // Find the ingredient by looking at the input's data or closest list item
      const listItem = inputElement.closest('li');
      const ingredientIndex = Array.from(listItem.parentElement.children).indexOf(listItem);
      return this.sortedShoppingList[ingredientIndex];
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

    updateItemLocation (ingredient, location) {
      const updatedItem = { ...ingredient, location: location || null };

      // Update local shopping list state
      this.$store.state.shoppingList[ingredient.id] = updatedItem;

      // Persist shopping list item
      this.$store.dispatch('updateDBValue', {
        path: `shopping-list/${ingredient.id}`,
        value: updatedItem
      });

      // Also persist as defaultLocation on the grocery catalog entry
      const groceryId = ingredient.groceryId;
      if (groceryId && this.$store.state.groceryCatalog && this.$store.state.groceryCatalog[groceryId]) {
        this.$store.state.groceryCatalog[groceryId].defaultLocation = location || null;
        this.$store.dispatch('updateDBValue', {
          path: `grocery-catalog/${groceryId}/defaultLocation`,
          value: location || null
        });
      }
    },

    updateGroceryItemAisle (ingredient) {
      // Update the local state immediately
      const updatedIngredient = {
        ...ingredient,
        aisle: ingredient.aisle
      };

      // Update in local shopping list state
      if (this.$store.state.shoppingList[ingredient.id]) {
        this.$store.state.shoppingList[ingredient.id] = updatedIngredient;
      }

      // Update the shopping list item in database
      const shoppingListEntry = {
        path: `shopping-list/${ingredient.id}`,
        value: updatedIngredient
      };
      this.$store.dispatch('updateDBValue', shoppingListEntry);

      // Also update the grocery catalog default aisle for future items
      const groceryId = ingredient.groceryId;
      if (groceryId && this.$store.state.groceryCatalog && this.$store.state.groceryCatalog[groceryId]) {
        // Update local grocery catalog state
        this.$store.state.groceryCatalog[groceryId].defaultAisle = ingredient.aisle;

        const catalogEntry = {
          path: `grocery-catalog/${groceryId}/defaultAisle`,
          value: ingredient.aisle
        };
        this.$store.dispatch('updateDBValue', catalogEntry);
      }

      this.$nextTick(() => {
        // Hide the button after successful update
        this.activeAisleInputs[ingredient.id] = false;
      });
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
    async startTour () {
      const [{ default: Shepherd }] = await Promise.all([
        import(/* webpackChunkName: "tour" */ 'shepherd.js'),
        import(/* webpackChunkName: "tour" */ 'shepherd.js/dist/css/shepherd.css')
      ]);

      const tour = new Shepherd.Tour({
        defaultStepOptions: {
          classes: 'mx-auto col-9',
          cancelIcon: {
            enabled: true
          }
        },
        useModalOverlay: true
      });

      tour.addStep({
        title: 'Shopping List - Now Enhanced!',
        text: 'Your shopping list now includes both ingredients from your meals and items you can add directly. Plus easy quantity adjustments for when you already have some items at home!',
        buttons: [
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Quick Add Items',
        text: 'Type any grocery item to add it to your shopping list. If you\'ve used it before, it will suggest it with saved details. Press Enter or click Add.',
        attachTo: {
          element: '[data-step="1"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Your Shopping List',
        text: 'This shows all items you need - from meals and items you added directly. Items are sorted by aisle number to make shopping easier.',
        attachTo: {
          element: '[data-step="2"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Aisle Numbers',
        text: 'Edit aisle numbers to match your store layout. Your list will automatically sort by aisle to make shopping efficient.',
        attachTo: {
          element: '[data-step="3"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Quantity Controls',
        text: 'Use + to add more of an item, or - to reduce the quantity if you already have some at home. The - button will remove the item entirely when quantity reaches zero.',
        attachTo: {
          element: '[data-step="4"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      if (document.querySelector('[data-step="6"]')) {
        tour.addStep({
          title: 'Maybe add these?',
          text: 'Things Meal Hat thinks you buy regularly but has not been told about. Yes adds it to this list and brings it back on its own when you are due. No hides it for about two months. Nothing is added unless you say yes.',
          attachTo: {
            element: '[data-step="6"]',
            on: 'bottom'
          },
          buttons: [
            {
              text: 'Back',
              action: tour.back,
              classes: 'btn-secondary btn btn-sm'
            },
            {
              text: 'Next',
              action: tour.next,
              classes: 'btn-success btn btn-sm'
            }
          ]
        });
      }

      // Only when the section is actually on screen: both the cupboard and the
      // bought list are conditional, and Shepherd cannot attach a step to an
      // element that is not rendered. Same guard MealHats uses for its delete
      // step.
      if (document.querySelector('[data-step="5"]')) {
        tour.addStep({
          title: 'Bought, and the cupboard',
          text: 'Things you tick off collect under "Bought", where the curved arrow puts one back if you tapped it by mistake. Staples you already have sit under "In the cupboard" — they come back to the list on their own once it has been a while, so you will not quietly run out.',
          attachTo: {
            element: '[data-step="5"]',
            on: 'top'
          },
          buttons: [
            {
              text: 'Back',
              action: tour.back,
              classes: 'btn-secondary btn btn-sm'
            },
            {
              text: 'Next',
              action: tour.next,
              classes: 'btn-success btn btn-sm'
            }
          ]
        });
      }

      // Closing step, matching every other screen's tour. It is also what lets
      // the step above be optional without leaving the tour ending on a "Next"
      // that goes nowhere.
      tour.addStep({
        title: 'That\'s all',
        text: 'Happy shopping!',
        buttons: [
          {
            text: 'Done',
            action: tour.complete,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.start();
    },
  },
};
</script>

<style lang="scss">
.shopping-list {
  .shopping-list-body {
    max-width: 600px;
    margin: 0 auto 30vh;

    // Suggestions dropdown styling
    .suggestions-dropdown {
      position: relative;
      border: 1px solid #ced4da;
      border-top: 0;
      border-radius: 0 0 0.375rem 0.375rem;
      background: white;
      box-shadow: 0 0.125rem 0.25rem rgba(0, 0, 0, 0.075);
      z-index: 1000;

      .suggestion-item {
        padding: 0.75rem;
        cursor: pointer;
        border-bottom: 1px solid #eee;
        display: flex;
        justify-content: space-between;
        align-items: center;

        &:hover {
          background-color: #f8f9fa;
        }

        &:last-child {
          border-bottom: 0;
        }

        .suggestion-name {
          font-weight: 500;
          color: #212529;
        }

        .suggestion-details {
          font-size: 0.875rem;
          color: #6c757d;
        }
      }
    }

    // Empty state styling
    .text-muted {
      i {
        display: block;
        margin-bottom: 1rem;
      }
    }

    // Modal styling
    .modal-content {
      border-radius: 0.5rem;
    }

    // Prevent iOS zoom on aisle inputs
    .aisle-input {
      font-size: 16px !important;
    }

    .location-select {
      font-size: 16px !important;
      width: auto;
    }
  }
}

  /* Bought items: present but plainly secondary to what is still to buy. */
  .purchased-section {
    .purchased-toggle {
      background: none;
      border: 0;
      padding: 0.25rem 0;
      color: #6a6a6a;
      font-size: 0.9rem;
      display: flex;
      align-items: center;
      gap: 0.4rem;
      /* Small to look at, big to tap. */
      min-height: 40px;
    }

    .purchased-toggle:active {
      color: #212529;
    }

    .purchased-item {
      color: #6a6a6a;
      text-decoration: line-through;
      text-decoration-color: #b9b9b9;
    }

    /* The undo control is not struck through — it is an action, not a record. */
    .purchased-item .btn {
      text-decoration: none;
    }
  }

  .staple-toggle {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
    color: #6a6a6a;
    white-space: nowrap;
    /* Small text, but the label and box together clear the tap minimum. */
    min-height: 40px;
  }

  .regular-suggestions-title {
    font-weight: 700;
  }

  .regular-suggestion-text {
    min-width: 0;
  }

  .staple-due-note {
    display: block;
    font-size: 0.7rem;
    font-weight: 400;
    /* #7a6a2a on white is ~5.5:1 — readable, and not the same green as the
       affirmative buttons. */
    color: #7a6a2a;
  }

  /* The cupboard is reassurance, not a worklist — quieter than the real list. */
  .item-note {
    display: block;
    font-size: 0.8rem;
    font-weight: 600;
    color: #b02a37;
  }

  .cupboard-section {
    .cupboard-toggle {
      background: none;
      border: 0;
      padding: 0.25rem 0;
      color: #6a6a6a;
      font-size: 0.9rem;
      display: flex;
      align-items: center;
      gap: 0.4rem;
      min-height: 40px;
    }

    .cupboard-toggle:active {
      color: #212529;
    }

    .cupboard-item {
      color: #6a6a6a;
    }

    .cupboard-meta {
      display: block;
      font-size: 0.7rem;
      color: #9a9a9a;
    }
  }

  .edit-grocery {
    background: none;
    border: 0;
    color: #9a9a9a;
    font-size: 0.8rem;
    line-height: 1;
    padding: 0 0.25rem;
    vertical-align: baseline;
  }

  .edit-grocery:active {
    color: #408558;
  }

  /* #7a6a2a on white is ~5.5:1. Bootstrap's .text-warning is unreadable here. */
  .edit-warning {
    color: #7a6a2a;
    font-size: 0.75rem;
    margin: 0.35rem 0 0;
  }

  .edit-hint {
    color: #6a6a6a;
    font-size: 0.72rem;
    margin: 0.25rem 0 0;
  }
</style>