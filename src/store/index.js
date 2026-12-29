import { createStore } from 'vuex';
import { onValue, ref, set, get, update, push, query, orderByKey, limitToLast } from "firebase/database";
import { GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut } from "firebase/auth";
import { isNativeShell, nativeGoogleSignIn } from '@/utils/houseShell.js';
import { db, auth, authReady, firebaseConfig } from '@/firebase';
import { requestPantry, requestStore, requestCreamery } from '@/utils/fridge/pantry';
import { storeRequest, storeWrites, chosenProduct, placeKey, placeStoreName, walkPlaces } from './harrisTeeter';
import { shopPlanDue, shopPlanWrites } from './menu';
import { talkRequest, applyTalk } from './listTalk';
import { missingWrites } from './dinnerMissing.js';
import { listChanges, changeWrites } from './changeLog.js';
import { turns } from './creamery.js';
import { submitBugReport } from '@/utils/bugReports';
import { v4 as uuidv4 } from 'uuid';
import router from '@/router';
import { toISODate } from './schedule';
import fridge from './fridge';
import { checkHatAccess, hatToFallBackTo } from './hatAccess';

// Hats this session has already confirmed it belongs to (topKey -> promise).
//
// The router dispatches initializeDB on EVERY guarded navigation, and the
// existence check used to run each time — as a read of the whole hat. See
// ensureHat below; once a hat has answered, it is not asked again.
let followedRemembered = false;
const hatChecks = new Map();

// Detach for the hat's `fridgeKey` pointer listener. Sign-out closes it before
// the session ends (the rules would revoke it), and switching hats replaces it.
let fridgeKeyPointerOff = null;
const detachFridgeKeyPointer = () => {
  if (fridgeKeyPointerOff) fridgeKeyPointerOff();
  fridgeKeyPointerOff = null;
};

// Detaches for every other hat listener initializeDB attaches. Sign-out closes
// them all before the session ends: the rules want a signed-in user, so a
// listener left open is revoked by the server with a permission error (one
// Sentry event each), and its guard in initializeDB would never re-attach it.
// Attaching is refused with no user at all — drawnMeals attaches after an
// await, and a sign-out in that gap must not leave a fresh one behind.
let hatListeners = [];
const listenToHat = (node, callback) => {
  if (!auth.currentUser) return;
  hatListeners.push(onValue(node, callback));
};
const detachHatListeners = () => {
  hatListeners.forEach((detach) => detach());
  hatListeners = [];
};

const removeNaNAndUndefined = (obj) => {
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      if (typeof obj[key] === "object" && obj[key] !== null) {
        removeNaNAndUndefined(obj[key]);
      } else if (Number.isNaN(obj[key]) || obj[key] === undefined) {
        console.error(`NaN or undefined value found in ${key}. The Object was ${JSON.stringify(obj)}`);
        delete obj[key];
      }
    }
  }
  return obj;
};

export default createStore({
  state: {
    userEmail: null,
    databaseTopKey: null,
    mostRecentDatabase: null,
    watchingShoppingListStale: null, // the hat whose flag is being watched
    meals: null,

    // UNIFIED DATA MODEL
    groceryCatalog: {}, // Single source for all grocery items: id → { id, name, defaultUnits, defaultAisle, defaultLocation }
    // When this tab last worked the list out (ms), for the list's own header.
    shoppingListPlannedAt: null,
    // The store as he has arranged it (store/storeMap.js): <hat>/storeMap, or
    // null while it is still the first guess.
    storeMap: null,
    // His own names for the store's places (<hat>/storePlaces): 'case-51' ->
    // "Freezer doors on the back wall".
    storePlaces: {},
    // What he has taught the list in conversation (store/listTalk.js):
    // <hat>/list-lessons, id -> { id, text, effect, foods, at }.
    listLessons: {},
    shoppingList: {}, // Unified shopping list: id → { groceryId, quantity, units, aisle, location, source, mealId?, purchased }

    // Hats this user belongs to — backs the MealHats sharing screen.
    mealHatsList: null,

    // Secret path segment for this hat's Magic Mirror feed, or null if the
    // feed has never been turned on. Per-hat, so clearState drops it.
    mirrorFeedKey: null,

    // Which hat mirrorFeedKey is subscribed to, so initializeDB can tell
    // "not subscribed" from "subscribed, and the answer is null".
    //
    // The other subscriptions here guard on their own data being empty, which
    // works because their first snapshot always fills it in. This one's normal
    // answer IS null — most hats have no feed — so the same shape would attach
    // a fresh listener on every initializeDB, and the router dispatches that on
    // every guarded navigation.
    mirrorFeedSubscribedFor: null,

    // This hat's fridge key, or null if the hat has no fridge. Per-hat, so
    // clearState drops it, and paired with its own subscribed-for marker for
    // the same reason mirrorFeedKey has one: null is the normal answer.
    fridgeKeyForHat: null,
    fridgeKeySubscribedFor: null,
    // Whether the pointer subscription has reported at all. null is the normal
    // VALUE (most hats have no fridge), so the value alone cannot say "still
    // loading" — and the fridge screen needs that distinction to avoid
    // declaring itself not connected while the answer is still on its way.
    fridgeKeyLoaded: false,

    // A newer build is live. Set by App.vue's bundle comparison (the primary
    // signal) and by registerServiceWorker's updated() hook (the secondary
    // one); App.vue watches it and applies the update at a safe moment.
    updateAvailable: false,

    // A hat this account was refused (exists, not a member), so Home can say
    // so instead of showing an empty app. Cleared once that hat opens.
    deniedHat: null
  },
  getters: {
    getMeal: (state) => (id) => {
      return state.meals.find((meal) => meal.id === id);
    },
    databaseTopKey (state) {
      return state.databaseTopKey;
    },
    primaryDatabaseTopKey (state) {
      if (!state.userEmail) {
        return;
      }

      return state.userEmail.replaceAll(/[-!$%@^&*()_+|~=`{}[\]:";'<>?,./]/g, "-");
    },
    // UNIFIED SHOPPING LIST GETTERS
    shoppingListItems: (state) => {
      return Object.values(state.shoppingList || {})
        .map(item => {
          let groceryItem = state.groceryCatalog[item.groceryId];

          // If the catalog has no entry, synthesize one from the item's own fields.
          if (!groceryItem) {
            groceryItem = {
              id: item.groceryId || item.id,
              name: item.name || 'Unknown Item',
              defaultUnits: item.units || '',
              defaultAisle: item.aisle || 0
            };
          }

          return {
            ...item,
            groceryItem: groceryItem
          };
        })
        .sort((a, b) => (a.aisle || 999) - (b.aisle || 999));
    },
    unpurchasedShoppingItems: (state, getters) => {
      return getters.shoppingListItems.filter(item => !item.purchased);
    },
    // The URL to paste into the Magic Mirror. Empty until the current hat has
    // a feed key, which is what the MealHats panel keys its two states on.
    mirrorFeedUrl (state) {
      if (!state.databaseTopKey || !state.mirrorFeedKey) return '';

      return `${firebaseConfig.databaseURL}/mirrorFeed/${state.databaseTopKey}/${state.mirrorFeedKey}.json`;
    },
  },
  mutations: {
    setUserEmail (state, value) {
      state.userEmail = value;
    },
    setDatabaseTopKey (state, parsedEmail) {
      state.databaseTopKey = parsedEmail;
    },
    setMostRecentDatabase (state, value) {
      state.mostRecentDatabase = value;
    },
    setUpdateAvailable (state, value) {
      state.updateAvailable = value;
    },
    setMeals (state, meals) {
      state.meals = meals;
    },
    // NEW UNIFIED DATA MUTATIONS
    setListLessons (state, lessons) {
      state.listLessons = lessons || {};
    },
    setGroceryCatalog (state, groceryCatalog) {
      state.groceryCatalog = groceryCatalog || {};
    },
    setShoppingListPlannedAt (state, at) {
      state.shoppingListPlannedAt = at;
    },
    setStoreMap (state, map) {
      state.storeMap = map || null;
    },
    setStorePlaces (state, places) {
      state.storePlaces = places || {};
    },
    setShoppingList (state, shoppingList) {
      state.shoppingList = shoppingList || {};
    },
    addToGroceryCatalog (state, groceryItem) {
      if (groceryItem && groceryItem.id) {
        state.groceryCatalog[groceryItem.id] = groceryItem;
      }
    },
    addToShoppingList (state, shoppingItem) {
      if (shoppingItem && shoppingItem.id) {
        state.shoppingList[shoppingItem.id] = shoppingItem;
      }
    },
    removeFromShoppingList (state, itemId) {
      delete state.shoppingList[itemId];
    },
    setMealHatsList (state, mealHatsList) {
      state.mealHatsList = mealHatsList;
    },
    setMirrorFeedKey (state, mirrorFeedKey) {
      state.mirrorFeedKey = mirrorFeedKey || null;
    },
    setMirrorFeedSubscribedFor (state, hat) {
      state.mirrorFeedSubscribedFor = hat || null;
    },
    setFridgeKeyForHat (state, key) {
      state.fridgeKeyForHat = key || null;
      state.fridgeKeyLoaded = true;
    },
    setFridgeKeySubscribedFor (state, hat) {
      state.fridgeKeySubscribedFor = hat || null;
    },
    setDeniedHat (state, hat) {
      state.deniedHat = hat || null;
    },
    clearState (state) {
      state.meals = null;
      state.groceryCatalog = {};
      state.shoppingList = {};
      state.mealHatsList = null;
      state.mirrorFeedKey = null;
      state.mirrorFeedSubscribedFor = null;
      state.fridgeKeyForHat = null;
      state.fridgeKeySubscribedFor = null;
      state.fridgeKeyLoaded = false;
    }
  },
  actions: {

    // Talking about the list (store/listTalk.js has the why, in Matt's words).
    async loadListLessons (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) return {};
      const lessons = (await get(ref(db, `${hat}/list-lessons`)).catch(() => null))?.val() || {};
      context.commit('setListLessons', lessons);
      return lessons;
    },
    /**
     * One turn of the conversation: sends what he said with the list, the
     * lessons and the turns so far; applies the answer in one write. Resolves
     * to { reply, done }. Throws with a message he can read.
     */
    async talkAboutList (context, { message, history = [] } = {}) {
      const hat = context.state.databaseTopKey;
      const key = context.state.fridge?.fridgeKey;
      if (!hat || !key) throw new Error('The household is not loaded yet.');
      const lessons = await context.dispatch('loadListLessons');
      // The list as it is in the database right now, not as this tab last saw it.
      const shoppingList = (await get(ref(db, `${hat}/shopping-list`))).val() || {};
      const catalog = context.state.groceryCatalog || {};
      // The house as it stands, so "why eggs?" can be answered from what is on record.
      const timers = (await get(ref(db, `fridge/${key}/timers`)).catch(() => null))?.val() || {};
      const request = talkRequest({ shoppingList, catalog, lessons, history, message, timers });
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      const result = await requestPantry(request.pantry, { householdKey: key, idToken });
      if (context.state.databaseTopKey !== hat) throw new Error('The household changed while that was being worked out.');
      const { writes, done, reply, forTheApp } = applyTalk(result, request, { shoppingList, catalog, lessons, newId: uuidv4 });
      if (Object.keys(writes).length) {
        const entries = listChanges(shoppingList, writes, { catalog, by: 'talk', why: `he said: "${String(message).slice(0, 240)}"` });
        await update(ref(db, hat), removeNaNAndUndefined({ ...writes, ...changeWrites(entries) }));
        await context.dispatch('loadListLessons');
      }
      // He asked for the app itself to change (Matt, 2026-12-20: "I wanna be
      // able to suggest fixes"): it goes where the bug button's reports go,
      // with his own words, and the worker on his Mac plans it.
      if (forTheApp) {
        try {
          const sent = await submitBugReport(this, `From "Talk about the list": ${forTheApp}\n\nWhat he said: "${String(message).slice(0, 1500)}"`, router.currentRoute.value);
          done.push(sent?.queued ? 'Saved your request for the app; it will send when you are back online' : 'Passed your request for the app on; it will show in Workbench');
        } catch (error) {
          console.error('Could not pass the request on:', error);
          done.push('Could not pass your request for the app on. Use the bug button for that one');
        }
      }
      // Kept, like the talk-throughs, so a wrong turn can be looked at later.
      push(ref(db, `${hat}/list-talks`), removeNaNAndUndefined({ at: new Date().toISOString(), message, reply, done, writes: Object.keys(writes) })).catch(() => {});
      return { reply, done };
    },
    /** The store's map, as last arranged (components/StoreMap.vue). */
    async loadStoreMap (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) return null;
      const map = (await get(ref(db, `${hat}/storeMap`))).val();
      if (context.state.databaseTopKey === hat) context.commit('setStoreMap', map);
      return map;
    },
    async saveStoreMap (context, map) {
      const hat = context.state.databaseTopKey;
      if (!hat) throw new Error('The household is not loaded yet.');
      // When it was moved by hand: a place described later than this is drawn
      // where he said, not where it was dragged (store/storeMap.js).
      const stamped = { ...map, at: Date.now() };
      await set(ref(db, `${hat}/storeMap`), removeNaNAndUndefined(stamped));
      context.commit('setStoreMap', stamped);
    },
    async loadStorePlaces (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) return {};
      const places = (await get(ref(db, `${hat}/storePlaces`))).val() || {};
      if (context.state.databaseTopKey === hat) context.commit('setStorePlaces', places);
      return places;
    },
    /**
     * He says where something is, in his own words (store/harrisTeeter.js has
     * the why). `groceryId` is the food whose sheet he said it in. If the
     * store puts that food in a numbered case or a department, what he said is
     * about that PLACE and every food there follows; otherwise it is about the
     * food alone. Claude reads it into a short name and the place it comes
     * straight after on the walk (aws-lambda/pantry.js readPlace); that is
     * saved, and the list reorders itself. Resolves { name, after, reply };
     * throws with words he can read.
     */
    async describePlace (context, { groceryId, said }) {
      const hat = context.state.databaseTopKey;
      const key = context.state.fridge?.fridgeKey;
      const food = context.state.groceryCatalog?.[groceryId];
      const words = String(said || '').trim().slice(0, 600);
      if (!hat || !key || !food) throw new Error('The household is not loaded yet.');
      if (!words) throw new Error('Say where it is first.');
      const place = placeKey(food.ht);
      const aboutPlace = place && !place.startsWith('aisle-') ? place : null;
      const catalog = context.state.groceryCatalog || {};
      const places = context.state.storePlaces || {};
      const walk = walkPlaces(catalog, places).filter((p) => p.key !== aboutPlace).map((p) => ({ key: p.key, label: p.label, ...(p.yours ? { yours: p.yours } : {}) }));
      const foods = aboutPlace
        ? Object.values(catalog).filter((f) => f?.name && placeKey(f.ht) === aboutPlace).map((f) => f.name).slice(0, 12)
        : [food.name];
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      const answer = await requestPantry({ kind: 'place', said: words, what: aboutPlace ? placeStoreName(aboutPlace) : food.name, about: aboutPlace ? 'place' : 'food', foods, walk }, { householdKey: key, idToken });
      const result = answer?.result || answer || {};
      if (!result.understood || !result.name) throw new Error(result.reply || 'Could not tell where that is. Say it again in a few words.');
      const after = result.after === 'START' || walk.some((p) => p.key === result.after) ? result.after : '';
      const saved = removeNaNAndUndefined({ name: String(result.name).slice(0, 60), after: after || null, spot: result.spot && result.spot.kind && result.spot.kind !== 'unknown' ? result.spot : null, said: words, at: Date.now() });
      if (context.state.databaseTopKey !== hat) throw new Error('The household changed while that was being worked out.');
      if (aboutPlace) {
        await set(ref(db, `${hat}/storePlaces/${aboutPlace}`), saved);
        context.commit('setStorePlaces', { ...context.state.storePlaces, [aboutPlace]: saved });
      } else {
        await set(ref(db, `${hat}/grocery-catalog/${groceryId}/where`), saved);
        food.where = saved;
      }
      return { name: saved.name, after, afterLabel: after === 'START' ? 'the door' : (walk.find((p) => p.key === after)?.yours || walk.find((p) => p.key === after)?.label || ''), reply: String(result.reply || ''), about: aboutPlace ? 'place' : 'food' };
    },
    /** Forget what he said about a place, or about one food. */
    async forgetPlace (context, { groceryId }) {
      const hat = context.state.databaseTopKey;
      const food = context.state.groceryCatalog?.[groceryId];
      if (!hat || !food) return;
      const place = placeKey(food.ht);
      if (place && !place.startsWith('aisle-') && context.state.storePlaces?.[place]) {
        await set(ref(db, `${hat}/storePlaces/${place}`), null);
        const places = { ...context.state.storePlaces };
        delete places[place];
        context.commit('setStorePlaces', places);
      } else if (food.where) {
        await set(ref(db, `${hat}/grocery-catalog/${groceryId}/where`), null);
        delete food.where;
      }
    },
    /** Where he found a food, tapped on the map; null forgets it. */
    async saveFoodSpot (context, { groceryId, spot }) {
      const hat = context.state.databaseTopKey;
      if (!hat || !groceryId) return;
      await set(ref(db, `${hat}/grocery-catalog/${groceryId}/spot`), spot ? { x: Number(spot.x), y: Number(spot.y), at: Date.now() } : null);
      const entry = context.state.groceryCatalog?.[groceryId];
      if (entry) { if (spot) entry.spot = { x: Number(spot.x), y: Number(spot.y) }; else delete entry.spot; }
    },

    /**
     * Opening the list: it is read afresh, and a row ticked on an earlier day
     * leaves it ("In the cart" is this trip's, not a history). This is the one piece of tidying the list still
     * does by itself; what is ON it changes only by Plan the shop, by hand,
     * or by talking about it.
     */
    async clearOldTicks (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) return 0;
      // Read afresh, as opening the list always has: the screen must show
      // what the database holds now, whatever this tab last heard.
      const [catalog, list] = await Promise.all([get(ref(db, `${hat}/grocery-catalog`)), get(ref(db, `${hat}/shopping-list`))]);
      context.commit('setGroceryCatalog', catalog.val() || {});
      context.commit('setShoppingList', list.val() || {});
      context.dispatch('loadStoreMap').catch(() => {});
      context.dispatch('loadStorePlaces').catch(() => {});
      const today = toISODate(new Date());
      const updates = {};
      for (const [id, row] of Object.entries(context.state.shoppingList || {})) {
        if (row && row.purchased && toISODate(row.purchasedOn) !== today) updates[id] = null;
      }
      if (Object.keys(updates).length) await context.dispatch('mergeDBValue', { path: 'shopping-list', value: updates, by: 'tidy', why: 'ticked on an earlier day; cleared when the list was opened' });
      return Object.keys(updates).length;
    },

    /**
     * The list asks Harris Teeter (store/harrisTeeter.js): a product for any
     * food on it with none yet, and where things are today for the rest.
     */
    async checkStore (context, { force = false } = {}) {
      const hat = context.state.databaseTopKey;
      // The fridge key arrives by listener; on a cold open it can trail the list.
      for (let waited = 0; waited < 8000 && !context.state.fridge?.fridgeKey; waited += 250) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const key = context.state.fridge?.fridgeKey;
      if (!hat || !key) return;
      const catalog = context.state.groceryCatalog || {};
      const rows = Object.values(context.state.shoppingList || {}).filter((row) => row && !row.purchased);
      // force: every price asked again ("Work it out again").
      const request = storeRequest(rows, catalog, force ? Number.POSITIVE_INFINITY : Date.now());
      if (!request) return;
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      const result = await requestStore({ match: request.match, fresh: request.fresh }, { householdKey: key, idToken });
      if (context.state.databaseTopKey !== hat) return;
      const writes = storeWrites(result, request, context.state.groceryCatalog || {});
      if (Object.keys(writes).length) await update(ref(db, `${hat}/grocery-catalog`), removeNaNAndUndefined(writes));
    },
    // ---- the creamery's real order (aws-lambda/creameryRoute.js) ----
    /** Ask the server to read the order now (it won't more than every ten minutes). → { linked, order } */
    async readCreameryOrder (context) {
      const key = context.state.fridge?.fridgeKey;
      if (!key) return { linked: false };
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      return requestCreamery({ read: true }, { householdKey: key, idToken });
    },
    /**
     * Add to and take out of one delivery, on a tap. Sent in turns of six
     * units (a request has thirty seconds). → { results, error }; the order
     * itself comes back through the fridge's listener.
     * `why` is for the change log: what he tapped.
     */
    async changeCreameryOrder (context, { date, add = [], remove = [], names = {}, why = '' }) {
      const key = context.state.fridge?.fridgeKey;
      if (!key) return { results: [], error: 'Not connected to a fridge.' };
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      const results = [];
      let error = '';
      const send = async (change) => {
        const answer = await requestCreamery({ change: { date, ...change } }, { householdKey: key, idToken });
        if (answer.linked === false) { error = 'This household has no creamery sign-in.'; return false; }
        if (answer.busy) { error = 'The creamery order is already being changed. Try again in a minute.'; return false; }
        if (answer.error) { error = answer.error; return false; }
        results.push(...(answer.results || []));
        return true;
      };
      try {
        for (const turn of turns(remove)) if (!(await send({ remove: turn }))) break;
        if (!error) for (const turn of turns(add)) if (!(await send({ add: turn }))) break;
      } catch (failure) { error = failure.message || 'Could not reach the creamery.'; }
      // Kept in the change log, like every other change to what is being bought.
      const hat = context.state.databaseTopKey;
      const done = results.filter((r) => r.done > 0);
      if (hat && done.length) {
        const entries = done.map((r) => ({ at: new Date().toISOString(), area: 'creamery', what: r.mode === 'add' ? 'added to the order' : 'taken out of the order', food: names[r.id] || `creamery item ${r.id}`, by: 'app', why: why || 'a tap on the shopping list', detail: `${r.done} for the ${date} delivery; now ${r.qty} in the order` }));
        update(ref(db, hat), removeNaNAndUndefined(changeWrites(entries))).catch(() => {});
      }
      return { results, error };
    },
    /** Products at the store for a search, for picking the right one by hand. */
    async searchStore (context, term) {
      const key = context.state.fridge?.fridgeKey;
      if (!key || !String(term || '').trim()) return [];
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      return (await requestStore({ search: String(term).trim().slice(0, 60) }, { householdKey: key, idToken })).found || [];
    },
    /** He picked this product for the food: kept for good. */
    async chooseStoreProduct (context, { groceryId, product }) {
      const hat = context.state.databaseTopKey;
      if (!hat || !groceryId || !product?.id) return;
      await set(ref(db, `${hat}/grocery-catalog/${groceryId}/ht`), removeNaNAndUndefined(chosenProduct(product)));
    },
    /**
     * "Plan the shop" (store/menu.js shopPlanDue): asks for a fresh menu
     * whose buy list will go on the list. Returns the stamp.
     */
    async askShopPlan (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) throw new Error('The household is not loaded yet.');
      const wanted = Date.now();
      await update(ref(db, `${hat}/shopPlan`), { wanted });
      return wanted;
    },
    /** A planned menu's buy list onto the list, once. Returns true when it did. */
    async applyShopPlan (context, menu) {
      const hat = context.state.databaseTopKey;
      if (!hat || !menu?.madeAt) return false;
      const plan = (await get(ref(db, `${hat}/shopPlan`))).val();
      if (!shopPlanDue(plan, menu)) return false;
      // Read afresh: against an empty list every food looks new.
      const [catalog, shoppingList] = await Promise.all([get(ref(db, `${hat}/grocery-catalog`)), get(ref(db, `${hat}/shopping-list`))]);
      const { writes } = shopPlanWrites(menu, { catalog: catalog.val() || {}, shoppingList: shoppingList.val() || {}, newId: uuidv4 });
      // One multi-path update, key by key (the shopping-list write invariant).
      await update(ref(db, hat), removeNaNAndUndefined(writes));
      return true;
    },
    /** "Put what's missing on the list" on a dinner's page (store/dinnerMissing.js). Returns the names added. */
    async putMissingOnList (context, { dinner, missing } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat || !dinner) return [];
      const [catalog, shoppingList] = await Promise.all([get(ref(db, `${hat}/grocery-catalog`)), get(ref(db, `${hat}/shopping-list`))]);
      const { writes, added } = missingWrites(dinner, missing, { catalog: catalog.val() || {}, shoppingList: shoppingList.val() || {}, newId: uuidv4 });
      if (!added.length) return [];
      const known = { ...(catalog.val() || {}), ...Object.fromEntries(Object.entries(writes).filter(([path]) => path.startsWith('grocery-catalog/')).map(([, entry]) => [entry.id, entry])) };
      await context.dispatch('logListWrites', { writes, before: shoppingList.val() || {}, catalog: known, why: `missing for ${String(dinner.name || 'a dinner').slice(0, 80)}; put on from the dinner's page` });
      await update(ref(db, hat), removeNaNAndUndefined(writes));
      return added;
    },
    /**
     * "Not this one" on the list's Something new: its food comes off the list
     * and the next menu hears they said no (store/menu.js menuRequest).
     */
    async turnDownNew (context, name) {
      const hat = context.state.databaseTopKey;
      if (!hat || !name) return;
      const writes = {};
      for (const [key, row] of Object.entries(context.state.shoppingList || {})) {
        if (row && row.tryFor === name && !row.purchased) writes[`shopping-list/${key}`] = null;
      }
      context.dispatch('logListWrites', { writes, why: `said "Not this one" to ${name}` });
      writes[`cooking/kitchen/turnedDown/${uuidv4()}`] = { name: String(name).slice(0, 80), date: new Date().toISOString().slice(0, 10) };
      await update(ref(db, hat), writes);
    },
    /** Taking a lesson back by hand (the list's "What it has learned"). */
    async forgetListLesson (context, id) {
      const hat = context.state.databaseTopKey;
      const lessons = context.state.listLessons || {};
      const lesson = lessons[id];
      if (!hat || !lesson) return;
      const writes = { [`list-lessons/${id}`]: null };
      const stillNever = new Set(Object.values(lessons).filter((l) => l && l.id !== id && l.effect === 'never').flatMap((l) => l.foods || []));
      for (const foodId of lesson.foods || []) {
        if (!stillNever.has(foodId)) writes[`grocery-catalog/${foodId}/notShopped`] = null;
      }
      await update(ref(db, hat), writes);
      await context.dispatch('loadListLessons');
    },

    // Each talk-through is KEPT now (2026-11-01): his words, what the reader
    // returned, and what changed — so it can be reopened and corrected, and so
    // a miss can be traced to the reader or to Meal Hat's own name matching.
    // See store/fridge/talkRuns.js. Hat-only: the wall tablet has no hat, and
    // returns null rather than failing the read-through that already landed.
    async saveTalkRun (context, { run } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat || !run) return null;
      try {
        const runRef = push(ref(db, `${hat}/talk-runs`));
        await set(runRef, removeNaNAndUndefined(run));
        return runRef.key;
      } catch (error) {
        console.error('Failed to keep the talk-through:', error);
        return null;
      }
    },

    // A field-scoped change to a kept run — a correction's report, a flag.
    async updateTalkRun (context, { id, patch } = {}) {
      if (!context.state.databaseTopKey || !id || !patch) return;
      try {
        await context.dispatch('mergeDBValue', { path: `talk-runs/${id}`, value: patch });
      } catch (error) {
        console.error('Failed to update the kept talk-through:', error);
      }
    },

    // The newest kept run, for "Last read-through" on the fridge screen. A
    // limited query, never the whole node: every run carries a transcript.
    async loadLastTalkRun (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) return null;
      const snapshot = await get(query(ref(db, `${hat}/talk-runs`), orderByKey(), limitToLast(1)));
      const runs = snapshot.val() || {};
      const [id] = Object.keys(runs);
      return id ? { id, run: runs[id] } : null;
    },

    // The last few kept runs, for the foods he skipped and then put back
    // (skipsFromRuns in store/fridge/talkPlan.js). Best effort.
    async loadRecentTalkRuns (context, { limit = 6 } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat) return [];
      try {
        const snapshot = await get(query(ref(db, `${hat}/talk-runs`), orderByKey(), limitToLast(limit)));
        return Object.values(snapshot.val() || {});
      } catch (error) {
        console.error('Failed to read the kept talk-throughs:', error);
        return [];
      }
    },

    // "Not right" and "You missed..." each leave one of these. Thrown on
    // failure, so the screen can say the correction did not save.
    async saveTalkLesson (context, { lesson } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat || !lesson) return null;
      const lessonRef = push(ref(db, `${hat}/talk-lessons`));
      await set(lessonRef, removeNaNAndUndefined(lesson));
      return lessonRef.key;
    },

    // The newest corrections, which ride along with every read-through so the
    // reader stops making the same mistake. Best effort: no lessons is just
    // how every read-through worked before.
    async loadTalkLessons (context, { limit = 30 } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat) return [];
      try {
        const snapshot = await get(query(ref(db, `${hat}/talk-lessons`), orderByKey(), limitToLast(limit)));
        return Object.values(snapshot.val() || {});
      } catch (error) {
        console.error('Failed to read the talk-through lessons:', error);
        return [];
      }
    },

    async login (context) {
      // Uses the module-level auth instance created at boot — a second
      // getAuth() here returns the same one, but shadowing it made it look as
      // though auth only existed during login, which is how the session-restore
      // gap went unnoticed.
      const provider = new GoogleAuthProvider();
      // provider.addScope('https://www.googleapis.com/auth/calendar');

      try {
        // Inside the iOS shell Google won't sign in (it refuses web views): the
        // shell opens the system sign-in sheet on /#/native-signin and hands
        // back Google's tokens (utils/houseShell.js, NativeSignIn.vue).
        const result = isNativeShell()
          ? await nativeGoogleSignIn().then(({ idToken, accessToken }) => signInWithCredential(auth, GoogleAuthProvider.credential(idToken || null, accessToken || null)))
          : await signInWithPopup(auth, provider);
        // const token = result.user.stsTokenManager.accessToken; // This is the Google API access token.
        // const user = result.user; // The signed-in user info.

        // Handle the result.
        if (result) {
          const userData = result.user;

          context.commit('setUserEmail', userData.email);

          if (context.state.userEmail) {
            context.dispatch('updateDatabaseTopKey', context.state.userEmail);
            window.localStorage.setItem('mealHatDatabaseTopKey', context.state.databaseTopKey);
            window.localStorage.setItem('mealHatUserEmail', context.state.userEmail);
            context.dispatch('initializeDB');
            router.push('/');
          } else {
            console.error("Login attempted but the user data didn't work");
          }
        }
      } catch (error) {
        // Closing the shell's sign-in sheet is a choice, not an error.
        if (isNativeShell() && error?.code === 'auth/popup-closed-by-user') return;
        console.error(error);
      }
    },
    logout (context) {
      // Close the listeners that need a signed-in user before the session
      // ends, or the server revokes them (see fridge/unsubscribe), and reset
      // the pointer flag so the next sign-in attaches them again.
      detachFridgeKeyPointer();
      context.commit('setFridgeKeyForHat', null);
      context.commit('setFridgeKeySubscribedFor', null);
      context.dispatch('fridge/unsubscribe');
      detachHatListeners();
      context.commit('setWatchingShoppingListStale', null);
      context.commit('setMirrorFeedKey', null);
      context.commit('setMirrorFeedSubscribedFor', null);
      hatChecks.clear();
      context.commit('setDeniedHat', null);
      followedRemembered = false;

      context.commit('setUserEmail', null);
      context.commit('setDatabaseTopKey', null);
      context.commit('setMostRecentDatabase', null);
      context.commit('setMeals', null);

      context.commit('setGroceryCatalog', {});
      context.commit('setShoppingList', {});
      context.commit('setMealHatsList', null);

      window.localStorage.removeItem('mealHatDatabaseTopKey');
      window.localStorage.removeItem('mealHatUserEmail');

      // Actually end the Firebase session too. Clearing local state alone left
      // the browser holding a live token that still satisfied the database
      // rules — logged out of the app, still authenticated to the data.
      signOut(auth).catch((error) => console.error('Could not sign out:', error));
    },
    // Signing in lands on your OWN household. If you last used someone
    // else's (Carrie, 2026-12-17: she joined Matt's, and a fresh install sent
    // her to her own empty one), go back to that. Once per page load; the
    // usual membership check still runs on the household it picks.
    async followRememberedHat (context) {
      if (followedRemembered) return;
      followedRemembered = true;
      const own = context.getters.primaryDatabaseTopKey;
      if (!own || context.state.databaseTopKey !== own) return;
      try {
        await authReady;
        const remembered = (await get(ref(db, `${own}/most-recent-database`))).val();
        if (remembered && typeof remembered === 'string' && remembered !== own && context.state.databaseTopKey === own) {
          context.dispatch('updateDatabaseTopKey', remembered);
        }
      } catch (error) {
        console.error('Could not read the last household used:', error);
      }
    },
    updateDatabaseTopKey (context, email) {
      const parsedEmail = email.replaceAll(/[-!$%@^&*()_+|~=`{}[\]:";'<>?,./]/g, "-");

      if (context.state.databaseTopKey !== parsedEmail) {
        context.commit('setDatabaseTopKey', parsedEmail);
        window.localStorage.setItem('mealHatDatabaseTopKey', context.state.databaseTopKey);
        context.dispatch('initializeDB');
      }
    },
    switchDatabase (context, newDatabaseTopKey) {
      // Dispatch the updateDatabaseTopKey action with the new key.
      context.dispatch('updateDatabaseTopKey', newDatabaseTopKey);

      // Clear the existing state.
      context.commit('clearState');

      // Re-initialize the database with the new key.
      context.dispatch('initializeDB');

      // Update the most-recent-database value in the database.
      const mostRecentDatabase = {
        path: `most-recent-database`,
        value: context.state.databaseTopKey
      }
      context.dispatch('updateUserDBValue', mostRecentDatabase);
    },
    async initializeDB (context) {
      // If there's no databaseTopKey in the state, exit the action.
      if (!context.state.databaseTopKey || !context.state.userEmail) {
        return;
      }
      context.dispatch('followRememberedHat');

      // Wait for Firebase to finish restoring the session before reading
      // anything. The route guard let us this far on the strength of
      // localStorage; the database rules want a token.
      //
      // Wait on the promise, but READ THE LIVE VALUE. On a first-ever visit
      // authReady resolves with null, and login() dispatches this action right
      // after the popup succeeds — trusting the resolved value would sign the
      // user out at the very moment they signed in.
      await authReady;
      const authUser = auth.currentUser;

      // localStorage says signed in, Firebase disagrees — the session really has
      // lapsed. Say so and send them to log in again, rather than leaving an
      // app that looks logged in and quietly reads nothing.
      //
      // A stand-in session counts as no session (2026-12-16, Matt on his Duo:
      // "It's telling me that I don't have the right account"). The fridge
      // screen signs in ANONYMOUSLY when it finds nobody (that is for the
      // wall), and the kitchen wall has its own account; either one on a
      // person's phone took the place of their Google sign-in, and the hat
      // then refused it as a stranger. Only a real account with an email may
      // open a hat; anything else signs out and goes to log in.
      if (!authUser || authUser.isAnonymous || !authUser.email) {
        console.warn('Stored session has no Firebase user with an email; signing out.');
        context.dispatch('logout');
        router.push('/login');
        return;
      }

      // Make sure the hat exists, creating it if this user is its first.
      //
      // The SHAPE of this matters, and the first version got it wrong in a way
      // that locked out every genuinely new user. It read the hat and created
      // it only when the read came back empty - but under the membership
      // rules, reading a hat you are not a member of is DENIED, and a hat
      // that does not exist yet has no members. So for a brand-new user the
      // read threw, the catch logged it, and the create was never reached:
      // a permanently empty app. Nobody noticed for a week because every
      // existing hat was backfilled with members before the rules shipped -
      // only a NEW account walks this path, and the first one to do so was
      // the E2E suite's tester (2026-08-27).
      //
      // The write rule is the honest probe here, exactly as the rules file
      // says: creation is allowed when the hat does not exist, and refused
      // when it exists and you are not a member - which is the case where the
      // user needs an invite link rather than a create.
      //
      // members + joinCode are written IN the create, not later. A hat with
      // no members is readable by nobody, so creating one without claiming it
      // would lock its own owner out on the very next load.
      const createHat = async () => {
        const joinCode = uuidv4().replace(/-/g, '').slice(0, 12);
        const uid = auth.currentUser?.uid;

        await set(ref(db, context.state.databaseTopKey), {
          "meal-hats-list": [context.state.databaseTopKey],
          meals: {},
          "most-recent-database": context.state.databaseTopKey,
          "shopping-list": [],
          joinCode,
          members: uid ? { [uid]: { joined: true, code: joinCode, email: auth.currentUser?.email || null } } : {}
        });
      };

      // The probe reads ONLY this user's own member record, a few bytes. It
      // used to read the whole hat — every meal ever drawn, the catalog, the
      // usage log, the dead split-model nodes — just to ask "does it exist?",
      // and every other read waited behind it. On 2026-10-20 the schedule
      // took ten seconds to appear on Matt's phone.
      //
      // The answer is the same as the whole-hat read gave: the rules let a
      // member read anything in the hat (members/<uid> included), and refuse
      // a non-member or a hat that does not exist — the two cases
      // checkHatAccess (hatAccess.js) tells apart by trying the create.
      const topKey = context.state.databaseTopKey;
      const ensureHat = () => checkHatAccess({
        readOwnMember: async () => (await get(ref(db, `${topKey}/members/${authUser.uid}`))).exists(),
        createHat,
        onDenied: (readError) => console.warn(
          `Hat "${topKey}" exists and this account is not a member - an invite link is needed.`,
          readError.message
        )
      });

      // Once per hat per session. A refused check is forgotten so the next
      // navigation asks again, as it always did.
      const checkKey = `${authUser.uid}:${topKey}`;
      if (!hatChecks.has(checkKey)) {
        hatChecks.set(checkKey, ensureHat().then((access) => {
          if (access === 'denied') hatChecks.delete(checkKey);
          return access;
        }));
      }
      const access = await hatChecks.get(checkKey);

      // Not a member: STOP. Every listener below would be refused, and the
      // person would see an empty app with nothing to say why. Remember which
      // hat said no, so Home can explain, and go back to their own hat if this
      // was someone else's. The topKey check keeps two navigations awaiting
      // the same probe from both switching.
      if (access === 'denied') {
        if (context.state.databaseTopKey !== topKey) return;
        context.commit('setDeniedHat', topKey);
        const fallBack = hatToFallBackTo({ deniedHat: topKey, primaryHat: context.getters.primaryDatabaseTopKey });
        // Not switchDatabase: it writes most-recent-database into the own hat
        // straight away, and for an account whose hat does not exist yet that
        // write would create it with no members - locked out of its own hat.
        // Here the switch re-enters initializeDB, which creates it properly.
        if (fallBack) {
          context.commit('clearState');
          context.dispatch('updateDatabaseTopKey', fallBack);
        }
        return;
      }
      if (context.state.deniedHat === topKey) context.commit('setDeniedHat', null);

      // If there are no meals in the state, fetch them from the database.
      if (!context.state.meals) {
        listenToHat(ref(db, `${context.state.databaseTopKey}/meals`), (snapshot) => {
          const data = snapshot.val();

          let mealsArray = [];

          // If data exists and it's an object, convert it to an array.
          if (data && typeof data === 'object') {
            mealsArray = Object.keys(data).map((key) => data[key]);
          }

          // Commit the fetched meals to the state.
          context.commit('setMeals', mealsArray);
        });
      }

      // If there's no mealHatsList in the state, fetch it from the database.
      if (!context.state.mealHatsList && context.getters.primaryDatabaseTopKey) {
        listenToHat(ref(db, `${context.getters.primaryDatabaseTopKey}/meal-hats-list`), (snapshot) => {
          const data = snapshot.val();

          // Commit the fetched mealHatsList to the state.
          context.commit('setMealHatsList', data);
        });
      }

      // If there's no mostRecentDatabase in the state, fetch it from the database.
      if (!context.state.mostRecentDatabase) {
        listenToHat(ref(db, `${context.state.databaseTopKey}/most-recent-database`), (snapshot) => {
          const data = snapshot.val();

          // Commit the fetched mealHatsList to the state.
          context.commit('setMostRecentDatabase', data);
        });
      }

      // Load the unified grocery catalog.
      if (Object.keys(context.state.groceryCatalog).length === 0) {
        listenToHat(ref(db, `${context.state.databaseTopKey}/grocery-catalog`), (snapshot) => {
          context.commit('setGroceryCatalog', snapshot.val());
        });
      }

      // Which fridge belongs to this hat.
      //
      // Subscribed the same way as mirrorFeedKey, and guarded the same way —
      // on "have we subscribed for this hat", not on the value being empty.
      // Most hats have no fridge, so null is the NORMAL answer here, and an
      // emptiness check would attach a fresh listener on every guarded
      // navigation.
      //
      // This is what lets a signed-in phone open the fridge without the secret
      // ever being pasted into it: the pointer is readable only by the hat's
      // members, and the wall tablet — which is a member of nothing — carries
      // the key in its URL instead.
      if (context.state.fridgeKeySubscribedFor !== context.state.databaseTopKey) {
        context.commit('setFridgeKeySubscribedFor', context.state.databaseTopKey);
        detachFridgeKeyPointer();
        const hat = context.state.databaseTopKey;
        fridgeKeyPointerOff = onValue(ref(db, `${hat}/fridgeKey`), (snapshot) => {
          const key = snapshot.val();
          context.commit('setFridgeKeyForHat', key);

          // Subscribe here rather than only on the /fridge route.
          //
          // The SHOPPING LIST needs the timers: a staple with a live timer is
          // in the house and must stay off the list. Waiting for someone to
          // visit /fridge first would mean the list quietly fell back to the
          // 60-day guess for the whole session — a wrong answer that looks
          // exactly like a right one.
          //
          // `subscribe` is guarded on its own subscribedTo, so dispatching it
          // on every guarded navigation costs nothing.
          if (key) context.dispatch('fridge/subscribe', key);
          // A household with no house yet gets one (2.7.0). Only Matt's had
          // one, from the Perishable migration; any other household's house
          // screen had nothing to read and no way to start. Nothing else
          // creates it. A 40-character random key: the path is the credential.
          else if (hat === context.state.databaseTopKey) {
            const bytes = crypto.getRandomValues(new Uint8Array(20));
            const fresh = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
            set(ref(db, `${hat}/fridgeKey`), fresh).catch((error) => console.error('Could not start this household\'s house record:', error));
          }
        });
      }

      // Initialize unified shopping list
      if (Object.keys(context.state.shoppingList).length === 0) {
        listenToHat(ref(db, `${context.state.databaseTopKey}/shopping-list`), (snapshot) => {
          const data = snapshot.val();
          context.commit('setShoppingList', data || {});
        });
      }

      // Magic Mirror feed key. Null for every hat that has never turned the
      // feed on, which is the normal case — the read costs one small node and
      // is what tells the MealHats screen which half of the panel to render.
      if (context.state.mirrorFeedSubscribedFor !== context.state.databaseTopKey) {
        context.commit('setMirrorFeedSubscribedFor', context.state.databaseTopKey);
        listenToHat(ref(db, `${context.state.databaseTopKey}/mirrorFeedKey`), (snapshot) => {
          context.commit('setMirrorFeedKey', snapshot.val());
        });
      }
    },

    async setDBValue (context, dbEntry) {
      const timestamp = Date.now();
      const uuid = uuidv4();
      const valueWithId = { ...dbEntry.value, id: `${timestamp}-${uuid}` };
      return set(ref(db, `${context.state.databaseTopKey}/${dbEntry.path}/${timestamp}-${uuid}`), removeNaNAndUndefined(valueWithId));
    },

    async updateDBValue (context, dbEntry) {
      context.dispatch('logListWrites', { writes: { [dbEntry.path]: dbEntry.value }, before: dbEntry.before, by: dbEntry.by, why: dbEntry.why });
      return set(ref(db, `${context.state.databaseTopKey}/${dbEntry.path}`), removeNaNAndUndefined(dbEntry.value));
    },
    /**
     * The change log (store/changeLog.js): what these writes do to the
     * shopping list, kept at <hat>/changes. Compared with the list as this
     * tab holds it; a failure to log never stops the change itself.
     */
    async logListWrites (context, { writes = {}, before = null, by = 'app', why = '', catalog = null } = {}) {
      try {
        const hat = context.state.databaseTopKey;
        if (!hat || !Object.keys(writes).some((path) => path.startsWith('shopping-list/'))) return;
        const entries = listChanges(before || context.state.shoppingList || {}, writes, { catalog: catalog || context.state.groceryCatalog || {}, by: by || 'app', why: why || '' });
        if (entries.length) await update(ref(db, hat), removeNaNAndUndefined(changeWrites(entries)));
      } catch (error) { console.warn('The change log missed an entry:', error?.message || error); }
    },
    // Surgically merge a map of child keys into a node. Unlike updateDBValue's
    // set(), this only touches the keys present in dbEntry.value (a value of null
    // deletes that key) and leaves every sibling key untouched — use this for any
    // shared collection where a full overwrite could clobber concurrent edits.
    async mergeDBValue (context, dbEntry) {
      if (dbEntry.path === 'shopping-list') context.dispatch('logListWrites', { writes: Object.fromEntries(Object.entries(dbEntry.value || {}).map(([key, value]) => [`shopping-list/${key}`, value])), by: dbEntry.by, why: dbEntry.why });
      return update(ref(db, `${context.state.databaseTopKey}/${dbEntry.path}`), removeNaNAndUndefined(dbEntry.value));
    },
    async updateUserDBValue (context, dbEntry) {
      const userDatabaseTopKey = context.getters.primaryDatabaseTopKey;
      return set(ref(db, `${userDatabaseTopKey}/${dbEntry.path}`), removeNaNAndUndefined(dbEntry.value));
    },

    // ------------------------------------------------------------------
    // Magic Mirror feed. See src/assets/javascript/mirrorFeed.js for why this
    // exists: the mirror used to read the whole hat over unauthenticated REST
    // and the 2026-08-19 lockdown ended that.
    //
    // The secret must never live in Meal Hat's public bundle, so it is
    // generated per-hat at runtime and stored on the hat itself, where only
    // its members can read it.
    async ensureMirrorFeedKey (context) {
      const topKey = context.state.databaseTopKey;
      if (!topKey) return null;

      const existing = context.state.mirrorFeedKey;
      if (typeof existing === 'string' && existing.length >= 16) return existing;

      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      const key = Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('');

      await set(ref(db, `${topKey}/mirrorFeedKey`), key);
      context.commit('setMirrorFeedKey', key);

      return key;
    },

    // Does a hat with this name already exist?
    //
    // This used to be answered from `allHatsList`, which was filled by an
    // onValue subscription on the DATABASE ROOT — every signed-in client
    // downloaded every other account's meals, shopping lists and grocery
    // catalogs, in full and on every session, just to call Object.keys() on the
    // result. That is both the privacy hole (the root was readable
    // unauthenticated, so those keys — which are email addresses — were public)
    // and the reason the root could not be closed off in the security rules.
    //
    // One targeted read instead. It is only asked when someone types a hat name
    // into "Add a hat", and if the answer is yes they are about to load that
    // hat anyway.
    //
    // Returns false rather than throwing if the read is refused: a denied
    // lookup should send you down the "create it?" path, not break the screen.
    async hatExists (context, hatName) {
      if (!hatName) return false;

      // Own member record, not the whole hat: the rules give the same answer
      // for both (readable only to a member), and this one is a few bytes.
      const uid = auth.currentUser?.uid;
      if (!uid) return false;

      try {
        const snapshot = await get(ref(db, `${hatName}/members/${uid}`));
        return snapshot.exists();
      } catch (error) {
        console.error('Could not check whether the hat exists:', error);
        return false;
      }
    },
    /**
     * Create a hat and become its first member.
     *
     * One atomic write, and it doubles as the existence check: the rules allow
     * writing a hat you are not a member of ONLY when it does not exist yet. So
     * if this is refused, the name is already taken by a hat you have no access
     * to — which is exactly when the user needs an invite link rather than a
     * "create it?" prompt.
     */
    async createNewHat (context, dBTitle) {
      if (!dBTitle) {
        return Promise.reject(new Error('dBTitle is required'));
      }

      const uid = auth.currentUser?.uid;
      if (!uid) return Promise.reject(new Error('Not signed in.'));

      const joinCode = uuidv4().replace(/-/g, '').slice(0, 12);

      await update(ref(db, dBTitle), {
        joinCode,
        // The email is stored so the members list can show a person rather than
        // a uid. Rules key on uid; this is purely a label for the roster, and
        // only visible to people already in the hat.
        [`members/${uid}`]: { joined: true, code: joinCode, email: auth.currentUser?.email || null },
        'most-recent-database': dBTitle
      });

      return joinCode;
    },

    /**
     * Join an existing hat using the code from its share link.
     *
     * The code is never compared here — it is checked server-side by the rules
     * against the hat's own joinCode, which the client cannot read until it is
     * a member. A wrong or missing code is a permission error, not a silent
     * no-op.
     */
    async joinHatWithCode (context, { hatName, code }) {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error('Not signed in.');
      if (!hatName) throw new Error('No household named.');

      await set(ref(db, `${hatName}/members/${uid}`), {
        joined: true,
        code: code || null,
        email: auth.currentUser?.email || null
      });
      return true;
    },

    /**
     * Who is in a hat. Readable only by its members, which is the point.
     *
     * `isSelf` is computed here rather than in the component so the "you cannot
     * remove yourself" guard has one definition.
     */
    async getHatMembers (context, hatName) {
      try {
        const snapshot = await get(ref(db, `${hatName}/members`));
        const members = snapshot.val() || {};
        const myUid = auth.currentUser?.uid;

        return Object.entries(members).map(([uid, record]) => ({
          uid,
          email: record?.email || null,
          isSelf: uid === myUid
        })).sort((a, b) => (a.email || a.uid).localeCompare(b.email || b.uid));
      } catch (error) {
        console.error('Could not read hat members:', error);
        return [];
      }
    },

    /**
     * Remove somebody from a hat.
     *
     * Refuses to remove YOU. Not politeness — a hat with no members is readable
     * by nobody, so removing yourself from a hat you are alone in would destroy
     * access to it permanently, with no way back short of a CLI write. Since
     * you can never remove yourself, the last member can never be removed.
     */
    async removeHatMember (context, { hatName, uid }) {
      if (!hatName || !uid) throw new Error('Missing household or member.');
      if (uid === auth.currentUser?.uid) {
        throw new Error('You cannot remove yourself from the household.');
      }

      await set(ref(db, `${hatName}/members/${uid}`), null);
      return true;
    },

    /** The share code for a hat. Readable only by its members, by design. */
    async getHatJoinCode (context, hatName) {
      try {
        const snapshot = await get(ref(db, `${hatName}/joinCode`));
        return snapshot.val();
      } catch (error) {
        console.error('Could not read the hat join code:', error);
        return null;
      }
    },
  },
  modules: {
    // The fridge, ported from perishable. Namespaced because it is reached by
    // a different door — the wall tablet arrives with a capability key and no
    // Google session — so its state must be able to exist while userEmail is
    // null and no hat is loaded.
    fridge
  }
})
