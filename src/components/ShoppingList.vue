<template>
  <div class="shopping-list">
    <Header headerText="Shopping"/>
    <div class="rv-body">
      <p class="rv-lead" data-testid="screen-purpose">What to buy next time you shop.</p>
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

      <p class="shop-status rv-muted"><strong class="shop-status__count">{{ sortedShoppingList.length }} to buy</strong></p>

      <!-- The shop is over and no receipt came in (store/shopTrip.js; the
           notifications Lambda asks the same thing). A receipt is still the
           way food comes in; this is for one that was lost or forgotten. -->
      <section v-if="tripShown" class="shop-trip" data-testid="shop-trip" aria-labelledby="shop-trip-title">
        <h2 id="shop-trip-title" class="shop-trip__title">Did you get a receipt?</h2>
        <p class="shop-trip__line">You ticked {{ tripCount }} {{ tripWhen }}, and no receipt has been scanned since.</p>
        <p class="shop-trip__foods">{{ tripNames }}</p>
        <div class="shop-trip__go">
          <button type="button" class="btn btn-primary" :disabled="tripBusy" data-testid="shop-trip-add" @click="tripAdd">{{ tripBusy ? 'Adding…' : 'Add them to the house' }}</button>
          <button type="button" class="rv-pill" :disabled="tripBusy" data-testid="shop-trip-later" @click="tripLater">No, I'll scan it</button>
        </div>
      </section>
      <p v-if="tripDone" class="shop-trip__done" role="status">{{ tripDone }}</p>

      <!-- A creamery delivery has come (store/creamery.js deliveriesToTakeIn):
           creamery food has no receipt, and Carrie's own adds never touch the
           list, so the order itself is what goes into the house. Each name
           can be put right, and is remembered for that item. -->
      <section v-if="delivery" class="shop-trip shop-delivery" data-testid="creamery-delivery" aria-labelledby="creamery-delivery-title">
        <h2 id="creamery-delivery-title" class="shop-trip__title">{{ deliveryTitle }}</h2>
        <p class="shop-trip__line">Put it in the house? Fix any name that isn't what you call it; it's remembered.</p>
        <ul class="shop-delivery__lines">
          <li v-for="line in deliveryLines" :key="line.key" class="shop-delivery__line" :class="{ 'shop-delivery__line--out': deliverySkip[line.key] }">
            <span class="shop-delivery__qty">{{ line.qty }}</span>
            <span class="shop-delivery__what">
              <input v-model="deliveryNames[line.key]" type="text" class="form-control shop-delivery__name" maxlength="60" autocomplete="off" :aria-label="`What you call ${line.creamery}`" :disabled="deliverySkip[line.key] || deliveryBusy">
              <small>{{ line.creamery }}</small>
            </span>
            <button type="button" class="shop-delivery__skip" :aria-pressed="!!deliverySkip[line.key]" :aria-label="deliverySkip[line.key] ? `Include ${line.creamery}` : `Leave out ${line.creamery}`" @click="deliverySkip[line.key] = !deliverySkip[line.key]">{{ deliverySkip[line.key] ? 'Include' : 'Leave out' }}</button>
          </li>
        </ul>
        <div class="shop-trip__go">
          <button type="button" class="btn btn-primary" :disabled="deliveryBusy || !deliveryCount" data-testid="creamery-delivery-add" @click="deliveryAdd">{{ deliveryBusy ? 'Adding…' : `Add ${deliveryCount} thing${deliveryCount === 1 ? '' : 's'} to the house` }}</button>
          <button type="button" class="rv-pill" :disabled="deliveryBusy" data-testid="creamery-delivery-skip" @click="deliveryDismiss">It's already in</button>
        </div>
      </section>
      <p v-if="deliveryDone" class="shop-trip__done" role="status" data-testid="creamery-delivery-done">{{ deliveryDone }}</p>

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

      <!-- The store, drawn, with the list on it (StoreMap.vue). -->
      <button type="button" class="rv-pill shop-talk shop-map" :aria-expanded="showMap" @click="showMap = !showMap">
        <i class="bi bi-map" aria-hidden="true"/> {{ showMap ? 'Hide the map' : 'Map of the store' }}
      </button>
      <StoreMap v-if="showMap" :rows="rowsInOrder" @open="openGroceryEditor"/>

      <!-- Something new: the menu's dinners to try, each with what it needs
           (store/menu.js buyListWrites, tryNext). Buy it, and the dinner turns
           up on the menu; "Not this one" takes it off and tells the menu. -->
      <section v-for="dish in newDishes" :key="dish.name" class="shop-new">
        <p class="shop-new__eyebrow">Something new</p>
        <h2 class="shop-new__name">{{ dish.name }}</h2>
        <p v-if="dish.line" class="shop-new__line">{{ dish.line }}</p>
        <ul class="shop-items">
          <li v-for="ingredient in dish.items" :key="ingredient.id" class="shop-item">
            <button type="button" class="shop-item__photo" tabindex="-1" aria-hidden="true" @click="openGroceryEditor(ingredient)"><img v-if="rowPhoto(ingredient)" :key="rowPhoto(ingredient)" :src="rowPhoto(ingredient)" alt="" loading="lazy" @error="photoFailed(ingredient)"></button>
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
      <section v-if="creameryRows.length || creameryNext" class="shop-creamery" aria-labelledby="creamery-title" data-testid="creamery-box">
        <p class="shop-new__eyebrow shop-creamery__eyebrow">South Mountain Creamery</p>
        <h2 id="creamery-title" class="shop-creamery__title">Order by {{ dayLabel(creameryOrder.orderBy) }}</h2>
        <p class="shop-new__line">Arrives {{ dayLabel(creameryOrder.arrives) }}.<template v-if="!creameryNext"> Tick each one once it's in the order.</template></p>
        <ul v-if="creameryRows.length" class="shop-items">
          <li v-for="ingredient in creameryRows" :key="ingredient.id" class="shop-item shop-item--creamery">
            <button type="button" class="shop-item__photo" tabindex="-1" aria-hidden="true" @click="openGroceryEditor(ingredient)"><img v-if="rowPhoto(ingredient)" :key="rowPhoto(ingredient)" :src="rowPhoto(ingredient)" alt="" loading="lazy" @error="photoFailed(ingredient)"></button>
            <button type="button" class="shop-item__main" @click="openGroceryEditor(ingredient)">
              <span class="shop-item__name">{{ nameOf(ingredient) }}</span>
              <span v-if="metaOf(ingredient).length" class="shop-meta"><span class="shop-meta__row"><span v-for="part in metaOf(ingredient)" :key="part.key" class="shop-meta__part" :class="`shop-meta__part--${part.key}`">{{ part.text }}</span></span></span>
              <span v-if="whyOf(ingredient)" class="shop-why">{{ whyOf(ingredient) }}</span>
            </button>
            <!-- The real order is known: the row says where it stands in it. -->
            <template v-if="creameryNext">
              <span class="shop-creamery__state" :class="{ 'shop-creamery__state--in': planOf(ingredient).have >= planOf(ingredient).want }" :data-testid="`creamery-state-${ingredient.id}`">{{ creameryStateOf(ingredient) }}</span>
              <button v-if="planOf(ingredient).have > 0" type="button" class="shop-item__creamery-link shop-creamery__out" :disabled="creameryBusy" @click="takeOutOfOrder(ingredient)">Take it out of the order</button>
              <a v-else :href="creameryLink(ingredient)" target="_blank" rel="noopener" class="shop-item__creamery-link">Open at the creamery <i class="bi bi-box-arrow-up-right" aria-hidden="true"/></a>
            </template>
            <template v-else>
              <button type="button" class="shop-item__tick" :aria-label="`${nameOf(ingredient)} is in the creamery order`" @click="markPurchased(ingredient)"><span/></button>
              <a :href="creameryLink(ingredient)" target="_blank" rel="noopener" class="shop-item__creamery-link">Open at the creamery <i class="bi bi-box-arrow-up-right" aria-hidden="true"/></a>
            </template>
          </li>
        </ul>
        <!-- One tap puts what the list wants into the real order (Matt,
             2026-12-21: "I remove anything I don't want you to order and then
             click one button"). Never by itself. -->
        <template v-if="creameryNext">
          <button v-if="creameryToAdd.length" type="button" class="rv-pill shop-creamery__add" :disabled="creameryBusy" data-testid="creamery-add" @click="addToOrder">{{ creameryBusy ? 'Adding to the order…' : creameryAddLabel }}</button>
          <p v-if="creameryNote" class="shop-new__line shop-creamery__sent" role="status" data-testid="creamery-note">{{ creameryNote }}</p>
          <p class="shop-new__line shop-creamery__now" data-testid="creamery-now"><strong>In the order now{{ creameryNext.total ? ` ($${creameryNext.total.toFixed(2)})` : '' }}:</strong> {{ creameryNowText }}</p>
          <p v-if="creameryArriving" class="shop-new__line shop-creamery__now"><strong>{{ creameryArriving.head }}</strong> {{ creameryArriving.text }}</p>
          <p class="shop-new__line shop-creamery__read">
            <template v-if="creameryReadError">Couldn't read the creamery's order ({{ creameryReadError }}). Showing it as of {{ creameryReadAgo || 'earlier' }}.</template>
            <template v-else>Read from the creamery {{ creameryReadAgo }}.</template>
            <button type="button" class="shop-creamery__again" :disabled="creameryBusy" @click="checkCreamery">Check again</button>
          </p>
        </template>
        <!-- Carrie places the order (Matt, 2026-12-21), so the box can still
             write it to her: the phone's share sheet, or a new text. -->
        <button v-if="creameryRows.length" type="button" class="rv-pill shop-creamery__open shop-creamery__send" @click="sendCreameryOrder">Send the order to Carrie <i class="bi bi-send" aria-hidden="true"/></button>
        <p v-if="creamerySent" class="shop-new__line shop-creamery__sent" role="status">{{ creamerySent }}</p>
      </section>

      <!-- The list, aisle by aisle. A tap on the circle and it's in the cart.
           The circle is on the RIGHT (Matt, 2026-12-17: "I'm right-handed, it'll
           be easier to reach them with my thumb when I'm at the store"). -->
      <section v-for="(group, groupIndex) in aisleGroups" :key="`${groupIndex}-${group.label}`" class="shop-group">
        <h2 class="rv-label shop-group__label">{{ group.label }}</h2>
        <ul class="shop-items">
          <li v-for="ingredient in group.items" :key="ingredient.id" class="shop-item">
            <button type="button" class="shop-item__photo" tabindex="-1" aria-hidden="true" @click="openGroceryEditor(ingredient)"><img v-if="rowPhoto(ingredient)" :key="rowPhoto(ingredient)" :src="rowPhoto(ingredient)" alt="" loading="lazy" @error="photoFailed(ingredient)"></button>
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

      <div v-if="!sortedShoppingList.length" class="rv-empty shop-empty">
        <i class="bi bi-cart-check" aria-hidden="true"/>
        <p>Nothing to buy. Tap Plan the shop when the dinners are running low.</p>
      </div>

      <!-- The walk as he has taught it: built up a place at a time. -->
      <details v-if="sortedShoppingList.length || taughtCount" class="rv-more shop-more shop-walk">
        <summary>The order you walk the store<template v-if="taughtCount"> ({{ taughtCount }} in your words)</template></summary>
        <ol class="shop-walk__list">
          <li v-for="place in walkSoFar" :key="place.key" :class="{ 'shop-walk__yours': place.yours }">
            <template v-if="place.yours">{{ place.yours }} <span class="rv-muted">({{ place.label }})</span></template>
            <template v-else>{{ place.label }}</template>
          </li>
        </ol>
        <p class="rv-muted shop-walk__note">To put a place where it belongs, tap a food there and tell me where it is.</p>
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
        <section v-if="editingIsCreamery" class="shop-ht" aria-label="At the creamery">
          <p class="shop-ht__head">At the creamery</p>
          <img v-if="creameryPhotoSrc" :src="creameryPhotoSrc" class="shop-ht__photo" :alt="`What ${editingGrocery ? editingGrocery.name : 'it'} looks like`" @error="creameryPhotoSrc = null">
          <a :href="creameryLink(liveRow || editingRow)" target="_blank" rel="noopener" class="rv-pill shop-creamery__open">Open at the creamery <i class="bi bi-box-arrow-up-right" aria-hidden="true"/></a>
        </section>
        <section v-if="!editingIsCreamery" class="shop-ht" aria-label="At Harris Teeter">
          <p class="shop-ht__head">At Harris Teeter</p>
          <template v-if="editHt && !editHt.missing">
            <img v-if="photoOf(editHt) && !brokenPhotos[editHt.id]" :key="editHt.id" :src="photoOf(editHt)" class="shop-ht__photo" :alt="`What ${editHt.name} looks like`" @error="brokenPhotos[editHt.id] = true">
            <p class="shop-ht__name">{{ editHt.name }} <span class="rv-muted">{{ editHt.size }}</span></p>
            <p class="shop-ht__where">{{ sectionLabel(editHt) }}<template v-if="spotText(editHt)"> · {{ spotText(editHt) }}</template></p>
          </template>
          <p v-else-if="editHt && editHt.missing" class="rv-muted shop-ht__where">Not found there yet.</p>
          <p v-else class="rv-muted shop-ht__where">Not looked up yet.</p>
          <!-- "Tell me where it is" (store/harrisTeeter.js groupOf; Matt,
               2026-12-20: "explain in my own words, a voice message, where it
               is ... and then slowly we'll build a map of ... the order").
               About the place when the store numbers it, about this food
               when the store can't place it; an aisle says where it is. -->
          <form v-if="canDescribe" class="shop-place" @submit.prevent="describePlace">
            <label for="place-said">{{ placeAsk }}</label>
            <textarea id="place-said" v-model="placeSaid" class="form-control" rows="2" maxlength="600" :placeholder="placeExample" :disabled="placeBusy" enterkeyhint="done" autocomplete="off"/>
            <span class="shop-place__row">
              <button type="submit" class="rv-pill" :disabled="placeBusy || !placeSaid.trim()">{{ placeBusy ? 'Working it out…' : 'Work it out' }}</button>
              <button v-if="placeTaught" type="button" class="rv-pill rv-pill--quiet" :disabled="placeBusy" @click="forgetPlace">Forget it</button>
            </span>
            <span v-if="placeResult" class="shop-place__note shop-place__note--done" role="status">{{ placeResult }}</span>
            <span v-else-if="placeError" class="shop-place__note shop-place__note--error" role="alert">{{ placeError }}</span>
            <span v-else-if="placeTaught" class="rv-muted shop-place__note">You said: “{{ placeTaught.said || placeTaught.name }}”</span>
            <span v-else class="rv-muted shop-place__note">Tap the mic on the keyboard and say it how you'd tell a person.</span>
          </form>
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
import StoreMap from '@/components/StoreMap.vue';
import { normalizeName } from '@/store/ingredients';
import { todayISO } from '@/store/schedule';
import { openRowForGrocery } from '@/store/purchases';
import { markBusy, clearBusy } from '@/utils/appUpdate';
import { sectionOf, spotOf, placeKey, placeStoreName, groupOf, walkPlaces, walkOrder, outOfStock, runningLow, photoOf } from '@/store/harrisTeeter';
import { inNewBox, jobIsLive } from '@/store/menu';
import { ensureMenu, readMenu } from '@/utils/fridge/menu.js';
import { get, onValue, ref, update } from 'firebase/database';
import { auth, db } from '@/firebase';
import { creameryPhoto, creameryItem, creameryIdForName } from '@/utils/creameryPhoto';
import { tickWrites, untickWrites, tripOpen, tripWaiting, tripFoods, tripCountText } from '@/store/shopTrip';
import { handAddPlan, handAddTimer } from '@/store/fridge/handAdd';
import { isCreamery, openOrder, nextOpenDelivery, orderPlan, changeSummary, readAgo, deliveriesToTakeIn, takeInLines, dayLabel, boughtAt, movePatch, creameryWeek, creameryItemUrl, orderMessage, smsLink, CREAMERY_STORE } from '@/store/creamery';

// The reason string this screen registers with the auto-update machinery.
const BUSY_REASON = 'shopping-list';

export default {
  name: 'ShoppingList',
  components: {
    Header,
    AppModal,
    ListTalk,
    StoreMap
  },
  data () {
    return {
      // Products whose store photo failed to load (none on file): hidden.
      brokenPhotos: {},
      // What happened to "Send the order to Carrie" on a computer (copied).
      creamerySent: '',
      // The creamery's photo of the row in the sheet, once looked up.
      creameryPhotoSrc: null,
      // The creamery's photos for the rows on the list, by its item id.
      creameryPhotos: {},
      // The creamery's package size for the rows on the list, by its item id.
      creamerySizes: {},
      // Adding to or taking out of the real order is under way; what came of it.
      creameryBusy: false,
      creameryNote: '',
      // Creamery rows already looked up by name, so each is tried once.
      creameryTried: {},
      // Ticks over so "read 20 minutes ago" keeps up.
      creameryClock: Date.now(),
      // A delivery being put in the house: the names as edited, lines left
      // out, what he has called each creamery item before, and how it went.
      deliveryNames: {},
      deliverySkip: {},
      creameryRemembered: {},
      deliveryBusy: false,
      deliveryDone: '',
      // The "Talk about the list" sheet is open.
      talking: false,
      // The map of the store is open.
      showMap: false,
      // His name for the place of the food in the sheet, as typed.
      placeSaid: '',
      placeBusy: false,
      placeResult: '',
      placeError: '',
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

      // "Plan the shop": the household's plan (<hat>/shopPlan), whether this
      // screen is waiting on it, and what happened.
      shopPlan: null,
      planningShop: false,
      shopPlanProblem: '',
      shopPlanDone: '',

      // The shop ticked off, until a receipt covers it (<hat>/shopTrip).
      trip: null,
      tripBusy: false,
      tripDone: '',
      tripNow: Date.now()
    }
  },
  async mounted () {
    this.creameryTick = setInterval(() => { this.creameryClock = Date.now(); }, 60000);
    this.loadCreameryNames();
    this.openList();
    this.watchShopPlan();
    this.watchTrip();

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
    clearInterval(this.shopPlanPoll);
    clearInterval(this.creameryTick);
    this.gone = true;
    if (this.stopTrip) this.stopTrip();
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
    // A creamery row with no creamery item behind it, named exactly as the
    // creamery names something: it is given that item, so it can be ordered.
    creameryUnmatched: {
      immediate: true,
      handler (rows) {
        for (const row of rows) {
          if (this.creameryTried[row.id]) continue;
          this.creameryTried[row.id] = true;
          creameryIdForName(this.nameOf(row)).then((id) => {
            if (id) this.$store.dispatch('mergeDBValue', { path: `shopping-list/${row.id}`, value: { creameryId: id }, why: 'named exactly as a creamery item; matched to it' }).catch(() => {});
          });
        }
      }
    },
    // A delivery to take in: each line starts with its name, and an edit is kept.
    deliveryLines: {
      immediate: true,
      handler (lines) {
        for (const line of lines) if (!(line.key in this.deliveryNames)) this.deliveryNames[line.key] = line.name;
      }
    },
    // Names remembered from before load a moment later: they replace a guess he hasn't touched.
    creameryRemembered () {
      this.deliveryNames = Object.fromEntries(this.deliveryLines.map((line) => [line.key, line.name]));
    },
    // Creamery rows get the creamery's own photo (one lookup per item).
    editingGrocery () {
      this.placeSaid = '';
      this.placeResult = '';
      this.placeError = '';
    },
    creameryIdsOnList: {
      immediate: true,
      handler (ids) {
        for (const id of ids) {
          if (id in this.creameryPhotos) continue;
          this.creameryPhotos[id] = null;
          creameryPhoto(id).then((url) => { this.creameryPhotos[id] = url; });
          creameryItem(id).then((item) => { if (item?.size) this.creamerySizes[id] = item.size; });
        }
      }
    },
    // Hold off an auto-update while this screen is holding something a reload
    // would destroy:
    //
    //  - userInteracting: mid quantity edit, so writes are still on their way.
    //  - editingGrocery: the edit form is a WORKING COPY so Cancel can really
    //    cancel; nothing is written until Save.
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
    // Asked once the shop looks over (three quiet hours), or straight away
    // when the notice brought him here (?trip=1).
    tripShown () {
      if (!tripOpen(this.trip)) return false;
      return Boolean(this.$route.query.trip) || tripWaiting(this.trip, this.tripNow);
    },
    tripCount () { return tripCountText(this.trip); },
    tripWhen () {
      const at = new Date(Number(this.trip?.lastTickAt) || Date.now());
      const today = at.toDateString() === new Date(this.tripNow).toDateString();
      return today ? 'today' : `on ${at.toLocaleDateString('en-US', { weekday: 'long' })}`;
    },
    tripNames () {
      const names = tripFoods(this.trip).map((food) => food.name);
      return names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', ');
    },
    // Is this screen holding state a reload would lose? Watched above.
    shoppingListBusy () {
      return Boolean(this.userInteracting || this.editingGrocery);
    },

    // All catalog grocery items, for the quick-add suggestions.
    groceryItems () {
      const catalog = this.$store.state.groceryCatalog || {};
      return Object.values(catalog).sort((a, b) => a.name.localeCompare(b.name));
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
      const creamery = `Creamery order closes ${this.creameryNext ? dayLabel(this.creameryOrder.orderBy) : dayLabel(creameryWeek().orderBy).split(',')[0]}.`;
      return when ? `Last planned ${when}. ${creamery}` : `Plans the next week's buying from what's in the house. ${creamery}`;
    },

    // What the menu wants from the creamery (Something new keeps its own).
    creameryRows () {
      return this.sortedShoppingList.filter((row) => isCreamery(row) && !inNewBox(row));
    },
    creameryOrder () {
      return openOrder(this.sortedShoppingList.filter(isCreamery), new Date(), this.$store.state.fridge?.creameryOrder);
    },
    // The oldest delivery that has come and isn't in the house yet.
    delivery () {
      return deliveriesToTakeIn(this.$store.state.fridge?.creameryDelivered, new Date(this.creameryClock))[0] || null;
    },
    deliveryLines () {
      if (!this.delivery) return [];
      const rows = this.sortedShoppingList.filter(isCreamery).map((row) => ({ id: row.id, creameryId: row.creameryId, name: this.nameOf(row) }));
      return takeInLines(this.delivery, { remembered: this.creameryRemembered, rows });
    },
    deliveryTitle () {
      const today = new Date(this.creameryClock);
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      return this.delivery.date === iso ? 'Today\'s creamery delivery' : `The creamery delivery from ${dayLabel(this.delivery.date)}`;
    },
    deliveryCount () {
      return this.deliveryLines.filter((line) => !this.deliverySkip[line.key] && String(this.deliveryNames[line.key] || '').trim()).length;
    },
    // The real next delivery that can still be changed, once the server has
    // read the creamery's own page (null for a household with no sign-in there).
    creameryNext () {
      return nextOpenDelivery(this.$store.state.fridge?.creameryOrder);
    },
    // Each creamery row against that delivery: how many it means, how many are in.
    creameryPlan () {
      return orderPlan(this.creameryRows.map((row) => ({ key: row.id, name: this.nameOf(row), creameryId: row.creameryId, amount: this.amountOf(row), size: this.creamerySizes[String(row.creameryId)] || '' })), this.creameryNext);
    },
    creameryToAdd () {
      return this.creameryPlan.filter((p) => p.add > 0);
    },
    creameryAddLabel () {
      const units = this.creameryToAdd.reduce((sum, p) => sum + p.add, 0);
      const things = this.creameryToAdd.length;
      return things === 1 ? `Add ${units > 1 ? `${units} ` : ''}${this.creameryToAdd[0].name} to our order` : `Add these ${things} to our order`;
    },
    creameryNowText () {
      const items = this.creameryNext?.items || [];
      return items.length ? items.map((item) => `${item.qty > 1 ? `${item.qty} ` : ''}${item.name}`).join(', ') : 'nothing yet.';
    },
    // A delivery on its way that can no longer be changed.
    creameryArriving () {
      const today = new Date(this.creameryClock);
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const coming = (this.$store.state.fridge?.creameryOrder?.deliveries || []).find((d) => !d.open && d.date >= iso && d.items.length);
      if (!coming) return null;
      return { head: coming.date === iso ? 'Arriving today:' : `Arriving ${dayLabel(coming.date)}:`, text: coming.items.map((item) => `${item.qty > 1 ? `${item.qty} ` : ''}${item.name}`).join(', ') };
    },
    creameryReadAgo () {
      return readAgo(this.$store.state.fridge?.creameryOrder?.readAt, this.creameryClock);
    },
    creameryReadError () {
      return this.$store.state.fridge?.creameryOrder?.error?.message || '';
    },
    creameryUnmatched () {
      return this.creameryNext ? this.creameryRows.filter((row) => !row.creameryId) : [];
    },
    creameryIdsOnList () {
      return [...new Set(this.sortedShoppingList.filter((row) => isCreamery(row) && row.creameryId).map((row) => String(row.creameryId)))];
    },
    editingIsCreamery () {
      return isCreamery(this.liveRow || this.editingRow);
    },
    editCreameryId () {
      const row = this.liveRow || this.editingRow;
      return isCreamery(row) ? row.creameryId || null : null;
    },

    storePlaces () {
      return this.$store.state.storePlaces || {};
    },
    // The place of the food in the sheet when the store numbers it (a case)
    // or only names its department; an aisle says where it is by itself.
    editPlaceKey () {
      const key = placeKey(this.editHt);
      return key && !key.startsWith('aisle-') ? key : null;
    },
    // What he says is about the place when there is one, else about this food
    // (one the store can't place, or hasn't been asked about yet).
    canDescribe () {
      if (!this.editingGrocery || this.editingIsCreamery) return false;
      return Boolean(this.editPlaceKey) || !placeKey(this.editHt);
    },
    placeTaught () {
      if (!this.editingGrocery) return null;
      const saved = this.editPlaceKey ? this.storePlaces[this.editPlaceKey] : (this.$store.state.groceryCatalog || {})[this.editingGrocery.id]?.where;
      if (!saved) return null;
      return typeof saved === 'object' ? saved : { name: saved };
    },
    placeAsk () {
      const what = this.editPlaceKey ? placeStoreName(this.editPlaceKey) : (this.editingGrocery?.name || 'it');
      return this.placeTaught ? `Where ${what} is: say it again to change it` : `Where is ${what}? Tell me`;
    },
    placeExample () {
      return this.editPlaceKey?.startsWith('case-') ? 'e.g. it\'s the freezer case at the end of aisle 7' : 'e.g. on the left as you come in, before the bakery';
    },
    // The walk as he has taught it so far, for the foot of the screen.
    walkSoFar () {
      return walkPlaces(this.$store.state.groceryCatalog || {}, this.storePlaces);
    },
    taughtCount () {
      return this.walkSoFar.filter((p) => p.yours).length;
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
    // section, by case number and then bay in the direction that aisle is
    // walked, so you work along the shelf.
    // The walked rows in the order the list shows them (the map's dots).
    rowsInOrder () {
      return this.aisleGroups.flatMap((group) => group.items);
    },
    aisleGroups () {
      const catalog = this.$store.state.groceryCatalog || {};
      const groups = new Map();
      // Along each aisle the way it's walked (the snake: harrisTeeter.js walkOrder).
      const along = (item) => walkOrder(catalog[item.groceryId]?.ht);
      for (const item of this.sortedShoppingList) {
        if (inNewBox(item) || isCreamery(item)) continue; // shown in their own boxes
        // A food the store doesn't know goes by the aisle typed in its sheet.
        const ht = catalog[item.groceryId]?.ht;
        const typed = Number(item.aisle) || 0;
        const food = catalog[item.groceryId];
        // What he has said about where things are wins over the store's own
        // sections (harrisTeeter.js groupOf).
        const section = (!ht || ht.missing) && typed && !food?.where ? sectionOf({ aisle: { number: typed } }) : groupOf(food, this.storePlaces);
        if (!groups.has(section.key)) groups.set(section.key, { label: section.label, order: section.order, items: [] });
        groups.get(section.key).items.push(item);
      }
      for (const group of groups.values()) group.items.sort((a, b) => along(a) - along(b));
      return [...groups.values()].sort((a, b) => a.order - b.order);
    },

    // Everything still to buy, exactly as the list holds it. Nothing here
    // decides what belongs on the list: Plan the shop, a hand add and talking
    // about it are the only things that change it (the old rules that added
    // "regulars" and hid rows as "already in the house" went on 2026-12-20).
    sortedShoppingList () {
      return this.$store.getters.unpurchasedShoppingItems;
    }
  },
  methods: {
    // The row's own page at the creamery (the item id is enough; the store
    // ignores the name after it), or the store when the menu named no item.
    creameryLink (row) {
      return row?.creameryId ? creameryItemUrl(row.creameryId, this.nameOf(row)) : CREAMERY_STORE;
    },
    // "Add N things to the house": each line tops up its card or starts one,
    // as "Add something" does; its name is remembered for that creamery item;
    // a list row that asked for it is ticked as bought at the creamery.
    async deliveryAdd () {
      const hat = this.$store.state.databaseTopKey;
      const key = this.$store.state.fridgeKeyForHat;
      const delivery = this.delivery;
      if (!hat || !key || !delivery || this.deliveryBusy) return;
      this.deliveryBusy = true;
      markBusy('creamery-delivery');
      try {
        await this.$store.dispatch('fridge/subscribe', { key });
        const [timers, templates] = await Promise.all([get(ref(db, `fridge/${key}/timers`)), get(ref(db, `fridge/${key}/templates`))]);
        this.$store.commit('fridge/SET_TIMERS', timers.val());
        this.$store.commit('fridge/SET_TEMPLATES', templates.val());
        const lines = this.deliveryLines.filter((line) => !this.deliverySkip[line.key]).map((line) => ({ ...line, name: String(this.deliveryNames[line.key] || '').trim().slice(0, 60) })).filter((line) => line.name);
        const names = {};
        for (const line of lines) {
          const plan = handAddPlan({ title: line.name, count: line.qty }, { timers: this.$store.state.fridge.timers, templates: this.$store.state.fridge.templates, catalog: this.$store.state.groceryCatalog || {} });
          const timer = handAddTimer(plan);
          if (timer) await this.$store.dispatch('fridge/addOrTopUpTimer', { ...timer, source: 'creamery' });
          if (line.id) names[`creameryNames/${line.id}`] = line.name;
        }
        if (Object.keys(names).length) await update(ref(db, hat), names);
        // The list rows that asked for these: ticked, bought at the creamery.
        for (const line of lines) {
          const row = line.rowId ? this.sortedShoppingList.find((r) => r.id === line.rowId) : null;
          if (row) await this.markPurchased(row);
        }
        await update(ref(db, `fridge/${key}/creameryDelivered/${delivery.date}`), { takenAt: Date.now(), took: lines.length });
        this.deliveryDone = `${lines.length} thing${lines.length === 1 ? '' : 's'} from the creamery added to the house. Tonight's dinners will catch up in a few minutes.`;
      } catch (error) {
        console.error('Could not add the creamery delivery to the house:', error);
        this.deliveryDone = "Couldn't add them just now. Check the connection and try again.";
      } finally {
        this.deliveryBusy = false;
        clearBusy('creamery-delivery');
      }
    },
    // "It's already in": someone read it out or added it by hand.
    async deliveryDismiss () {
      const key = this.$store.state.fridgeKeyForHat;
      if (!key || !this.delivery) return;
      await update(ref(db, `fridge/${key}/creameryDelivered/${this.delivery.date}`), { takenAt: Date.now(), took: 0 }).catch(() => {});
    },
    planOf (row) {
      return this.creameryPlan.find((p) => p.key === row.id) || { want: 1, have: 0, add: 0, id: null };
    },
    creameryStateOf (row) {
      const plan = this.planOf(row);
      if (!plan.id) return 'Not matched to a creamery item';
      if (plan.have >= plan.want) return plan.have > 1 ? `${plan.have} in the order` : 'In the order';
      const size = this.creamerySizes[plan.id];
      const more = plan.have ? `${plan.add} more` : `${plan.add}`;
      return `Will add ${more}${size ? ` (${size} each)` : ''}`;
    },
    creameryNames () {
      return Object.fromEntries(this.creameryPlan.filter((p) => p.id).map((p) => [p.id, p.name]));
    },
    async addToOrder () {
      if (this.creameryBusy || !this.creameryNext) return;
      this.creameryBusy = true;
      this.creameryNote = '';
      const names = this.creameryNames();
      const add = this.creameryToAdd.map((p) => ({ id: p.id, qty: p.add }));
      const { results, error } = await this.$store.dispatch('changeCreameryOrder', { date: this.creameryNext.date, add, names, why: '“Add these to our order” on the shopping list' });
      this.creameryNote = [results.length ? changeSummary(results, names) : '', error].filter(Boolean).join(' ');
      this.creameryBusy = false;
    },
    async takeOutOfOrder (row) {
      const plan = this.planOf(row);
      if (this.creameryBusy || !this.creameryNext || !plan.id || !plan.have) return;
      this.creameryBusy = true;
      this.creameryNote = '';
      const names = this.creameryNames();
      const { results, error } = await this.$store.dispatch('changeCreameryOrder', { date: this.creameryNext.date, remove: [{ id: plan.id, qty: Math.min(plan.have, plan.want) }], names, why: '“Take it out of the order” on the shopping list' });
      this.creameryNote = [results.length ? changeSummary(results, names) : '', error].filter(Boolean).join(' ');
      this.creameryBusy = false;
    },
    // What he has called each creamery item before (<hat>/creameryNames/<id>).
    async loadCreameryNames () {
      for (let waited = 0; waited < 8000 && !this.$store.state.databaseTopKey; waited += 250) await new Promise((resolve) => setTimeout(resolve, 250));
      const hat = this.$store.state.databaseTopKey;
      if (!hat) return;
      try { this.creameryRemembered = (await get(ref(db, `${hat}/creameryNames`))).val() || {}; } catch { /* the guesses will do */ }
    },
    async checkCreamery () {
      if (this.creameryBusy) return;
      this.creameryBusy = true;
      try { await this.$store.dispatch('readCreameryOrder'); } catch { /* the line under the box says how old it is */ }
      this.creameryClock = Date.now();
      this.creameryBusy = false;
    },
    creameryMessage () {
      return orderMessage({
        orderBy: this.creameryOrder.orderBy,
        items: this.creameryRows.map((row) => ({ name: this.nameOf(row), amount: this.amountOf(row), url: this.creameryLink(row) }))
      });
    },
    async sendCreameryOrder () {
      const text = this.creameryMessage();
      this.creamerySent = '';
      if (navigator.share) {
        try {
          await navigator.share({ text });
          return;
        } catch (error) {
          if (error?.name === 'AbortError') return; // they closed the sheet
        }
      }
      if (/iPhone|iPad|Android/i.test(navigator.userAgent || '')) {
        window.location.href = smsLink(text);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        this.creamerySent = 'Copied. Paste it into a message to Carrie.';
      } catch {
        this.creamerySent = 'Couldn\'t open a message here. Try it from your phone.';
      }
    },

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
    // The trip: kept live, so a receipt scanned on another phone hides the box.
    async watchTrip () {
      for (let waited = 0; waited < 8000 && !this.$store.state.databaseTopKey; waited += 250) await new Promise((resolve) => setTimeout(resolve, 250));
      const hat = this.$store.state.databaseTopKey;
      if (!hat || this.gone) return;
      this.stopTrip = onValue(ref(db, `${hat}/shopTrip`), (snapshot) => { this.trip = snapshot.val(); this.tripNow = Date.now(); }, () => {});
    },
    // A tick joins the trip (an untick leaves it), read fresh so two phones
    // ticking the same shop build one trip.
    async noteTick (item, purchased) {
      const hat = this.$store.state.databaseTopKey;
      if (!hat || !item?.id) return;
      try {
        const tripRef = ref(db, `${hat}/shopTrip`);
        const trip = (await get(tripRef)).val();
        const name = (this.$store.state.groceryCatalog || {})[item.groceryId]?.name || item.groceryItem?.name || '';
        const writes = purchased ? tickWrites(trip, item, name) : untickWrites(trip, item.id);
        if (writes) await update(tripRef, writes);
      } catch (error) {
        console.warn('Could not note the tick on the trip:', error?.message);
      }
    },
    // "Add them to the house": each ticked food tops up its card or starts
    // one, as "Add something" does, and the menu is flagged as behind.
    async tripAdd () {
      const hat = this.$store.state.databaseTopKey;
      const key = this.$store.state.fridgeKeyForHat;
      if (!hat || !key || this.tripBusy) return;
      this.tripBusy = true;
      markBusy('shop-trip');
      try {
        await this.$store.dispatch('fridge/subscribe', { key });
        const [timers, templates] = await Promise.all([get(ref(db, `fridge/${key}/timers`)), get(ref(db, `fridge/${key}/templates`))]);
        this.$store.commit('fridge/SET_TIMERS', timers.val());
        this.$store.commit('fridge/SET_TEMPLATES', templates.val());
        const foods = tripFoods(this.trip);
        for (const food of foods) {
          const plan = handAddPlan({ title: food.name, count: food.count }, { timers: this.$store.state.fridge.timers, templates: this.$store.state.fridge.templates, catalog: this.$store.state.groceryCatalog || {} });
          const timer = handAddTimer(plan);
          if (timer) await this.$store.dispatch('fridge/addOrTopUpTimer', { ...timer, source: 'trip' });
        }
        await update(ref(db, `${hat}/shopTrip`), { done: 'added', doneAt: Date.now() });
        this.tripDone = `${foods.length} thing${foods.length === 1 ? '' : 's'} added to the house. Tonight's dinners will catch up in a few minutes.`;
      } catch (error) {
        console.error('Could not add the shop to the house:', error);
        this.tripDone = "Couldn't add them just now. Check the connection and try again.";
      } finally {
        this.tripBusy = false;
        clearBusy('shop-trip');
      }
    },
    async tripLater () {
      const hat = this.$store.state.databaseTopKey;
      if (!hat) return;
      await update(ref(db, `${hat}/shopTrip`), { done: 'declined', doneAt: Date.now() }).catch((error) => console.warn('Could not close the trip:', error?.message));
      this.tripDone = 'Scan it from The house when you have it.';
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

    // On open: yesterday's ticks leave the list, then the store is asked for
    // products for new foods and where things are today.
    async openList () {
      for (let waited = 0; waited < 15000; waited += 250) {
        const state = this.$store.state;
        if (state.databaseTopKey && Object.keys(state.groceryCatalog || {}).length) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await this.$store.dispatch('clearOldTicks').catch((error) => console.warn('Could not clear old ticks:', error?.message));
      this.$store.dispatch('checkStore').catch((error) => console.warn('Could not check Harris Teeter:', error?.message));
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

        // The list as it was, for the change log (the next line changes this tab's copy first).
        const before = { ...this.$store.state.shoppingList, [existingItem.id]: { ...existingItem } };
        // Update local state immediately
        this.$store.state.shoppingList[existingItem.id] = updatedItem;

        // Update database
        const dbEntry = {
          path: `shopping-list/${existingItem.id}`,
          value: updatedItem,
          before,
          why: 'added again by hand in the app'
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
          purchased: false,
          // Who put it on and when: "added by hand" alone could not answer
          // "who added cheddar?" (2026-12-21).
          addedAt: Date.now(),
          addedOn: 'app'
        };

        const before = { ...this.$store.state.shoppingList };
        // Update local state immediately
        this.$store.state.shoppingList[shoppingItemId] = newItem;

        // Update database
        const dbEntry = {
          path: `shopping-list/${shoppingItemId}`,
          value: newItem,
          before,
          why: 'added by hand in the app'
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
    // The picture beside a row (Matt, in the store, 2026-12-20: "I'm looking
    // at the pictures on pretty much every item. I think if we could get
    // those to be on the main list, that would be awesome"): the store's own
    // photo of the product, or the creamery's. None on file: an empty square,
    // so every name still starts at the same place.
    rowPhoto (item) {
      if (isCreamery(item)) return (item.creameryId && this.creameryPhotos[String(item.creameryId)]) || null;
      const ht = this.htOf(item);
      const src = photoOf(ht, 'medium');
      return src && !this.brokenPhotos[ht.id] ? src : null;
    },
    photoFailed (item) {
      if (isCreamery(item)) this.creameryPhotos[String(item.creameryId)] = null;
      else if (this.htOf(item)?.id) this.brokenPhotos[this.htOf(item).id] = true;
    },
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
      // A place he described heads its own group, so the row needn't repeat it.
      const ownGroup = groupOf((this.$store.state.groceryCatalog || {})[item.groceryId], this.storePlaces).key === placeKey(ht);
      const spot = spotOf(ht, this.storePlaces, { underItsName: ownGroup });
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
    async describePlace () {
      if (this.placeBusy || !this.editingGrocery) return;
      this.placeBusy = true;
      this.placeResult = '';
      this.placeError = '';
      try {
        const done = await this.$store.dispatch('describePlace', { groceryId: this.editingGrocery.id, said: this.placeSaid });
        this.placeResult = `Got it: “${done.name}”${done.afterLabel ? `, after ${done.afterLabel} on your walk` : '. I couldn\'t tell where it comes on your walk, so it stays where it was'}.`;
        this.placeSaid = '';
      } catch (error) {
        this.placeError = error?.message || 'That did not go through. Try again.';
      } finally {
        this.placeBusy = false;
      }
    },
    async forgetPlace () {
      if (!this.editingGrocery) return;
      await this.$store.dispatch('forgetPlace', { groceryId: this.editingGrocery.id }).catch(() => {});
      this.placeResult = '';
    },
    spotText (ht) {
      return spotOf(ht, this.storePlaces);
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
      if (item.fromMenu) return item.fromMenu.includes(':') ? item.fromMenu.slice(item.fromMenu.indexOf(':') + 1).trim() : item.fromMenu;
      return item.groceryItem && item.groceryItem.note ? item.groceryItem.note : '';
    },
    amountOf (item) {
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

      const packageSize = Number(this.editForm.packageSize);

      this.$store.dispatch('updateDBValue', {
        path: `grocery-catalog/${entry.id}`,
        value: {
          ...entry,
          name,
          defaultUnits: (this.editForm.defaultUnits || '').trim(),
          defaultAisle: Number(this.editForm.defaultAisle) || 0,
          defaultLocation: this.editForm.defaultLocation || null,
          // Blank means "unknown", which is not the same as 1.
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
    // Mark bought: the row moves to "In the cart" for the rest of the trip
    // (clearOldTicks takes it off the next day).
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
      this.$store.dispatch('updateDBValue', {
        path: `shopping-list/${item.id}`,
        value: updated
      });

      this.noteTick(item, purchased);

      // Where and when it was bought, on the food itself.
      if (purchased) {
        const entry = (this.$store.state.groceryCatalog || {})[item.groceryId];
        if (entry) {
          this.$store.dispatch('updateDBValue', {
            path: `grocery-catalog/${item.groceryId}`,
            // Where it was bought, as the list said to (store/creamery.js):
            // the menu reads it back to know which meat is the creamery's.
            value: { ...entry, lastPurchased: todayISO(), boughtAt: boughtAt(item, todayISO()) }
          });
        }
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
    }
  }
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
.shop-rework--busy .bi { animation: shop-spin 0.8s linear infinite; }
@keyframes shop-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .shop-rework--busy .bi { animation: none; } }
.shop-trip { margin: 0.2rem 0 0.8rem; padding: 0.9rem 1rem; border: 2px solid #274c77; border-radius: 12px; background: #f2f6fb; }
.shop-trip__title { margin: 0 0 0.3rem; font-size: 1.1rem; font-weight: 700; color: #274c77; }
.shop-trip__line { margin: 0 0 0.3rem; }
.shop-trip__foods { margin: 0 0 0.7rem; color: #4a5560; font-size: 0.88rem; }
.shop-trip__go { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.shop-delivery { border-color: #2e6b3f; background: #f3f8f2; }
.shop-delivery .shop-trip__title { color: #1f4d2c; }
.shop-delivery__lines { list-style: none; margin: 0.5rem 0 0.8rem; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.shop-delivery__line { display: flex; align-items: flex-start; gap: 0.6rem; }
.shop-delivery__line--out { opacity: 0.5; }
.shop-delivery__qty { flex: 0 0 auto; min-width: 2rem; height: 44px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; background: #dfeadb; color: #1f4d2c; font-weight: 800; }
.shop-delivery__what { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 0.1rem; }
.shop-delivery__name { min-height: 44px; font-size: 16px; }
.shop-delivery__what small { color: #4a5560; font-size: 0.78rem; overflow-wrap: anywhere; }
.shop-delivery__skip { flex: 0 0 auto; min-height: 44px; border: none; background: none; padding: 0 0.2rem; font: inherit; font-size: 0.82rem; text-decoration: underline; color: #1f4d2c; cursor: pointer; }
.shop-trip__done { margin: 0 0 0.6rem; color: #1f4d2c; font-weight: 600; font-size: 0.9rem; }
.shop-plan { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.2rem 0 0.6rem; }
.shop-plan__go { width: 100%; min-height: 48px; display: inline-flex; align-items: center; justify-content: center; gap: 0.45rem; background: #274c77; border-color: #274c77; color: #fff; font-weight: 800; }
.shop-plan__go.shop-rework--busy { background: #eef2f7; color: #274c77; }
.shop-plan__go.shop-rework--busy .bi { animation: shop-spin 1.2s linear infinite; }
.shop-plan__note { margin: 0; color: #4a5560; font-size: 0.88rem; }
.shop-plan__note--done { color: #1f4d2c; font-weight: 600; }
.shop-new { margin: 0 0 1.2rem; padding: 0.9rem 1rem 0.6rem; border: 2px solid #274c77; border-radius: 1rem; background: #f5f8fc; }
.shop-new__eyebrow { margin: 0; font-size: 0.75rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: #c2410c; }
.shop-new__name { margin: 0.1rem 0 0.2rem; font-size: 1.2rem; font-weight: 800; color: #274c77; }
.shop-new__line { margin: 0 0 0.3rem; color: #4a5560; }
.shop-new .shop-item { border-bottom-color: #e3e9f1; }
.shop-new__answer { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.6rem; }
.shop-new__answer .rv-pill { min-height: 44px; }
.shop-new__yes { background: #274c77; border-color: #274c77; color: #fff; }
.shop-status__count { color: #212529; }

.shop-items { list-style: none; margin: 0; padding: 0; }
.shop-item { display: flex; align-items: center; gap: 0.6rem; min-height: 64px; border-bottom: 1px solid #eef0f2; }
.shop-item__tick { flex: 0 0 auto; width: 48px; height: 48px; display: flex; align-items: center; justify-content: flex-end; border: 0; background: transparent; }
.shop-item__tick span { width: 26px; height: 26px; border: 2px solid #274c77; border-radius: 50%; }
.shop-item__tick:active span { background: #274c77; }
.shop-item__photo { flex: 0 0 auto; width: 52px; height: 52px; padding: 0; border: 0; border-radius: 0.5rem; background: #f3f5f7; overflow: hidden; }
.shop-item__photo img { display: block; width: 100%; height: 100%; object-fit: contain; background: #fff; }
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
.shop-place { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.6rem 0 0.2rem; font-size: 0.9rem; font-weight: 600; }
.shop-place textarea { font-size: 16px; }
.shop-place__row { display: flex; gap: 0.4rem; }
.shop-place__row .rv-pill { min-height: 44px; }
.shop-place__note { font-weight: 400; overflow-wrap: anywhere; }
.shop-place__note--done { color: #1f4d2c; font-weight: 600; }
.shop-place__note--error { color: #b42318; font-weight: 600; }
.shop-walk__list { margin: 0.4rem 0 0.4rem 1.4rem; padding: 0; }
.shop-walk__list li { padding: 0.15rem 0; }
.shop-walk__yours { font-weight: 700; color: #274c77; }
.shop-walk__note { margin: 0 0 0.4rem; font-size: 0.88rem; }
.shop-creamery { margin: 0 0 1.2rem; padding: 0.9rem 1rem 0.8rem; border: 2px solid #2e6b3f; border-radius: 1rem; background: #f3f8f2; }
.shop-creamery__eyebrow { color: #2e6b3f; }
.shop-creamery__title { margin: 0.1rem 0 0.2rem; font-size: 1.2rem; font-weight: 800; color: #1f4d2c; }
.shop-creamery .shop-item { border-bottom-color: #dfeadb; }
.shop-creamery .shop-item__tick span { border-color: #2e6b3f; }
.shop-item--creamery { flex-wrap: wrap; row-gap: 0; }
.shop-item__creamery-link { flex: 0 0 auto; width: calc(100% - 52px - 0.6rem); display: inline-flex; align-items: center; gap: 0.35rem; min-height: 40px; margin: -0.3rem 0 0.2rem calc(52px + 0.6rem); color: #2e6b3f; font-size: 0.88rem; font-weight: 700; text-decoration: none; }
.shop-creamery__state { flex: 0 0 auto; width: calc(100% - 52px - 0.6rem); margin: -0.2rem 0 0 calc(52px + 0.6rem); font-size: 0.85rem; font-weight: 700; color: #7a5a12; }
.shop-creamery__state--in { color: #2e6b3f; }
.shop-creamery__out { border: none; background: none; padding: 0; text-align: left; font: inherit; font-size: 0.85rem; text-decoration: underline; color: #1f4d2c; min-height: 44px; cursor: pointer; }
.shop-creamery__add { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; margin-top: 0.7rem; background: #2e6b3f; border-color: #2e6b3f; color: #fff; font-weight: 800; }
.shop-creamery__add:disabled { opacity: 0.7; }
.shop-creamery__now { margin-top: 0.6rem; }
.shop-creamery__read { margin-top: 0.4rem; font-size: 0.8rem; opacity: 0.8; }
.shop-creamery__again { border: none; background: none; padding: 0 0 0 0.4rem; font: inherit; text-decoration: underline; color: inherit; min-height: 32px; cursor: pointer; }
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
.rv-pill--quiet { border-color: #dee2e6; color: #4a5560; }

.shop-edit { display: flex; flex-direction: column; gap: 0.7rem; }
.shop-edit__qty { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding-bottom: 0.7rem; border-bottom: 1px solid #eef0f2; font-weight: 700; }
.shop-edit__stepper { display: flex; align-items: center; gap: 0.6rem; }
.shop-edit__stepper .rv-pill { width: 44px; min-height: 44px; padding: 0; }
.shop-edit__stepper strong { min-width: 2ch; text-align: center; font-size: 1.15rem; }
.shop-edit__field { display: flex; flex-direction: column; gap: 0.25rem; font-weight: 600; font-size: 0.9rem; }
.shop-edit__pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
.shop-edit__inline { display: flex; align-items: center; gap: 0.5rem; }
.edit-warning { margin: 0; color: #8a5a12; font-size: 0.88rem; }
</style>
