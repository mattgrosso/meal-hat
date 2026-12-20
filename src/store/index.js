import { createStore } from 'vuex';
import { onValue, ref, set, get, update, push, query, orderByChild, orderByKey, limitToLast, startAt, runTransaction } from "firebase/database";
import { GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut } from "firebase/auth";
import { isNativeShell, nativeGoogleSignIn } from '@/utils/houseShell.js';
import { db, auth, authReady, firebaseConfig } from '@/firebase';
import { judgedRows, judgementBasis, judgementRequest, readJudgement } from './listJudgement';
import { requestPantry, requestStore } from '@/utils/fridge/pantry';
import { storeRequest, storeWrites, chosenProduct } from './harrisTeeter';
import { shopPlanDue, shopPlanWrites } from './menu';
import { talkRequest, applyTalk, lessonLines } from './listTalk';
import { v4 as uuidv4 } from 'uuid';
import router from '@/router';
import { analyzeDuplicates, findSimilar, remapMealIngredients } from './ingredients';
import { compareByDate, isUpcoming, toISODate, isoDaysAgo } from './schedule';
import { readingsPatch, unreadingPatch, receiptPatch, prunePatch, mealUsage } from './usage';
import { planShoppingList } from './shoppingPlan';
import { onHandUntilFrom } from './fridge/inHouse';
import fridge from './fridge';
import { checkHatAccess, hatToFallBackTo } from './hatAccess';

// One list judgement at a time, and never the same one twice (refreshListJudgement).
let listJudgementAsk = { basis: '', asking: false, failedAt: 0 };

// How far back drawnMeals is loaded.
//
// The schedule shows the last 7 days and the calendar only needs enough history
// to mark days that already have a meal, so this is generous rather than
// necessary. What matters is that it is BOUNDED: the node was previously
// subscribed whole, so every page load pulled every meal ever drawn and the cost
// grew with the calendar rather than with the hat.
const DRAWN_MEALS_WINDOW_DAYS = 400;

// Bumped when the shape of stored data changes in a way the client must repair.
// Kept per-hat, since hats are shared and migrate independently.
const DRAWN_MEALS_SCHEMA = 'iso';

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
    showTutorial: null,
    watchingShoppingListStale: null, // the hat whose flag is being watched
    meals: null,
    drawnMealsWithHistory: null,
    drawnMeals: null,

    // UNIFIED DATA MODEL
    groceryCatalog: {}, // Single source for all grocery items: id → { id, name, defaultUnits, defaultAisle, defaultLocation }
    // When this tab last worked the list out (ms), for the list's own header.
    shoppingListPlannedAt: null,
    // What the last plan read about how the house uses food (usage log, and
    // what the meals ate). Memory only: the "Maybe add these?" box on the
    // shopping list reads it, and must write nothing until he answers.
    planEvidence: { usageLog: {}, mealUseById: {} },
    // The reader's current judgement of the list against the fridge
    // (store/listJudgement.js): { basis, at, rows }, or null. `listJudging`
    // is true while one is being made.
    listJudgement: null,
    listJudging: false,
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
    setWatchingShoppingListStale (state, value) {
      state.watchingShoppingListStale = value;
    },
    setShowTutorial (state, value) {
      state.showTutorial = value;
    },
    setMeals (state, meals) {
      state.meals = meals;
    },
    setDrawnMealsWithHistory (state, drawnMealsWithHistory) {
      state.drawnMealsWithHistory = drawnMealsWithHistory;
    },
    setDrawnMeals (state, drawnMeals) {
      state.drawnMeals = drawnMeals;
    },
    // NEW UNIFIED DATA MUTATIONS
    setListLessons (state, lessons) {
      state.listLessons = lessons || {};
    },
    setListJudgement (state, judgement) {
      state.listJudgement = judgement || null;
    },
    setListJudging (state, value) {
      state.listJudging = Boolean(value);
    },
    setGroceryCatalog (state, groceryCatalog) {
      state.groceryCatalog = groceryCatalog || {};
    },
    setShoppingListPlannedAt (state, at) {
      state.shoppingListPlannedAt = at;
    },
    setPlanEvidence (state, evidence) {
      state.planEvidence = evidence;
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
      state.drawnMealsWithHistory = null;
      state.drawnMeals = null;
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
    // Read-only: report grocery entries that share a normalized name (likely the
    // same ingredient split across multiple ids), with how heavily each is
    // referenced, so duplicates can be reviewed before any merge. Writes nothing.
    analyzeIngredientDuplicates (context) {
      return analyzeDuplicates({
        catalog: context.state.groceryCatalog,
        meals: context.state.meals,
        shoppingList: context.state.shoppingList
      });
    },

    // Read-only: find catalog entries that are LIKELY the same ingredient but
    // named differently — close spellings (typos: "mozarella" vs "mozzarella")
    // and "one name contains the other" sharing a meaningful word ("mozzarella"
    // vs "mozzarella cheese"). Generic-word-only overlaps (e.g. plain "cheese")
    // are filtered out. These are HEURISTIC candidates for human review, not
    // automatic merges. Writes nothing.
    findSimilarGroceries (context) {
      return findSimilar(context.state.groceryCatalog);
    },

    // Apply approved merges. `mapping` is { oldId: canonicalId }. Repoints meal
    // ingredient references and shopping-list items from each old id to its
    // canonical id, then deletes the orphaned catalog (and legacy) entries — all
    // with surgical, key-scoped writes. Never auto-decides what to merge.
    async mergeDuplicateGroceries (context, { mapping }) {
      const remap = (id) => (mapping && mapping[id]) || id;
      const oldIds = Object.keys(mapping || {}).filter((id) => remap(id) !== id);
      if (!oldIds.length) {
        return { mealsChanged: 0, shoppingItemsChanged: 0, entriesRemoved: 0 };
      }

      // 1) Meals: repoint references, merging any that now collapse onto one id.
      let mealsChanged = 0;
      for (const meal of (context.state.meals || [])) {
        if (!meal.ingredients || !meal.ingredients.length) continue;
        const { ingredients, touched } = remapMealIngredients(meal.ingredients, remap);
        if (touched) {
          await context.dispatch('updateDBValue', { path: `meals/${meal.id}`, value: { ...meal, ingredients } });
          mealsChanged++;
        }
      }

      // 2) Shopping list: repoint groceryId on any referencing items.
      const shoppingUpdates = {};
      Object.values(context.state.shoppingList || {}).forEach((item) => {
        if (item.groceryId && remap(item.groceryId) !== item.groceryId) {
          shoppingUpdates[item.id] = { ...item, groceryId: remap(item.groceryId) };
        }
      });
      const shoppingItemsChanged = Object.keys(shoppingUpdates).length;
      if (shoppingItemsChanged) {
        await context.dispatch('mergeDBValue', { path: 'shopping-list', value: shoppingUpdates });
      }

      // 3) Delete the orphaned catalog entries.
      const catalogDeletes = {};
      oldIds.forEach((id) => { catalogDeletes[id] = null; });
      await context.dispatch('mergeDBValue', { path: 'grocery-catalog', value: catalogDeletes });

      return { mealsChanged, shoppingItemsChanged, entriesRemoved: oldIds.length };
    },

    // After a talk-through: log what he said was in the house. That is all.
    //
    // This used to add "running low" rows to the list on the spot, and take
    // back its own stale ones. Since 2026-10-11 the list is worked out when it
    // is OPENED (shoppingPlan.js), from the same log, so the talk-through and
    // the draw can happen in either order and nothing goes stale in between.
    //
    // Non-fatal: the talk-through has already landed.
    async recordTalkUsage (context, { counts } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat || !counts) return;
      const catalog = context.state.groceryCatalog || {};
      const now = new Date();

      try {
        const readings = readingsPatch(counts, catalog, now);
        if (Object.keys(readings).length) {
          await context.dispatch('mergeDBValue', { path: 'usage-log', value: readings });
        }
        const usageLog = (await get(ref(db, `${hat}/usage-log`))).val() || {};
        const pruned = prunePatch(usageLog, now);
        if (Object.keys(pruned).length) {
          await context.dispatch('mergeDBValue', { path: 'usage-log', value: pruned });
        }
      } catch (error) {
        console.error('Failed to learn from the talk-through:', error);
      }
    },

    // "We have it" after a talk-through: the zero it logged was wrong, and
    // there is no number to replace it with. See unreadingPatch.
    async forgetTalkReading (context, { name } = {}) {
      if (!context.state.databaseTopKey || !name) return;
      const patch = unreadingPatch(name, context.state.groceryCatalog || {}, new Date());
      if (!Object.keys(patch).length) return;
      try {
        await context.dispatch('mergeDBValue', { path: 'usage-log', value: patch });
      } catch (error) {
        console.error('Failed to forget the talk-through reading:', error);
      }
    },

    // The shopping list, judged against the fridge by the reader
    // (store/listJudgement.js, 2026-11-30). Called when the list is open and
    // whenever what it was judged from changes. Asks at most once per basis:
    // a judgement another phone already made for the same list and fridge is
    // read from the hat instead, a request in flight is not repeated, and a
    // failure is not retried for five minutes. Quiet on failure: the rules
    // go on deciding, as they did before there was a judgement at all.
    async refreshListJudgement (context) {
      const hat = context.state.databaseTopKey;
      const key = context.state.fridge?.fridgeKey;
      const catalog = context.state.groceryCatalog || {};
      const timers = context.state.fridge?.timers || {};
      const rows = context.state.shoppingList || {};
      if (!hat || !key || !judgedRows(rows, catalog).length) return 'nothing';
      // The emulator suite opens the list in a dozen specs; only the one that
      // stands in for the reader may ask. (Compile-time: production has no
      // such branch.)
      if (process.env.VUE_APP_FIREBASE_EMULATORS && localStorage.getItem('e2e.listJudgement') !== '1') return 'nothing';
      const basis = judgementBasis(rows, catalog, timers);
      if (context.state.listJudgement?.basis === basis) return 'current';
      if (listJudgementAsk.basis === basis && (listJudgementAsk.asking || Date.now() - listJudgementAsk.failedAt < 5 * 60 * 1000)) return 'waiting';

      listJudgementAsk = { basis, asking: true, failedAt: 0 };
      context.commit('setListJudging', true);
      try {
        const stored = (await get(ref(db, `${hat}/list-judgement`))).val();
        if (stored?.basis === basis) {
          context.commit('setListJudgement', stored);
          return 'current';
        }
        const request = judgementRequest({
          rows,
          catalog,
          drawnMeals: context.state.drawnMeals || [],
          getMeal: (id) => context.getters.getMeal(id),
          timers,
          notes: lessonLines(context.state.listLessons)
        });
        const user = await authReady.then(() => auth.currentUser);
        const idToken = user ? await user.getIdToken() : '';
        const result = await requestPantry(request.pantry, { householdKey: key, idToken });
        const judgement = { basis, at: new Date().toISOString(), rows: readJudgement(result, request) };
        if (context.state.databaseTopKey !== hat) return 'left';
        await set(ref(db, `${hat}/list-judgement`), removeNaNAndUndefined(judgement));
        context.commit('setListJudgement', judgement);
        return 'judged';
      } catch (error) {
        // Not console.error (that pages Sentry): the list works without it.
        console.warn('The list was not checked against the kitchen:', error?.message || error);
        listJudgementAsk.failedAt = Date.now();
        return 'failed';
      } finally {
        listJudgementAsk.asking = false;
        context.commit('setListJudging', false);
      }
    },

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
      const request = talkRequest({ shoppingList, catalog, judgement: context.state.listJudgement, lessons, history, message });
      const user = await authReady.then(() => auth.currentUser);
      const idToken = user ? await user.getIdToken() : '';
      const result = await requestPantry(request.pantry, { householdKey: key, idToken });
      if (context.state.databaseTopKey !== hat) throw new Error('The household changed while that was being worked out.');
      const { writes, done, reply } = applyTalk(result, request, { shoppingList, catalog, lessons, newId: uuidv4 });
      if (Object.keys(writes).length) {
        await update(ref(db, hat), removeNaNAndUndefined(writes));
        await context.dispatch('loadListLessons');
      }
      // Kept, like the talk-throughs, so a wrong turn can be looked at later.
      push(ref(db, `${hat}/list-talks`), removeNaNAndUndefined({ at: new Date().toISOString(), message, reply, done, writes: Object.keys(writes) })).catch(() => {});
      return { reply, done };
    },
    /**
     * The list asks Harris Teeter (store/harrisTeeter.js): a product for any
     * food on it with none yet, and today's price, sale and stock for the
     * rest when they're stale. Quiet on failure: the list works without it.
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

    // After a receipt: log each food as bought, with how many, on the shop's
    // date. This is what lets a rate be measured ACROSS a shop — what there
    // was, plus what came in, minus what is left — instead of every shop
    // wiping out what the talk-throughs had learned. See usage.js.
    //
    // Non-fatal: the timers have already landed, and a missing log entry
    // costs one unmeasured week.
    async recordReceiptUsage (context, { purchases = [] } = {}) {
      const hat = context.state.databaseTopKey;
      if (!hat || !purchases.length) return;
      const catalog = context.state.groceryCatalog || {};

      try {
        const usageLog = (await get(ref(db, `${hat}/usage-log`))).val() || {};
        const byDate = {};
        purchases.forEach((item) => {
          const date = toISODate(item.startsAt instanceof Date ? item.startsAt : new Date());
          (byDate[date] = byDate[date] || []).push(item);
        });
        const patch = Object.assign({}, ...Object.entries(byDate)
          .map(([date, items]) => receiptPatch(items, catalog, usageLog, date)));
        if (Object.keys(patch).length) {
          await context.dispatch('mergeDBValue', { path: 'usage-log', value: patch });
        }
      } catch (error) {
        console.error('Failed to log the receipt:', error);
      }
    },

    // Generate shopping list items from drawn meals
    async generateShoppingListFromMeals (context) {
      console.log('Generating shopping list from drawn meals...');

      if (!context.state.meals) {
        console.log('No meals data available');
        return;
      }

      // Re-read the authoritative drawn meals AND shopping list from the database
      // before touching anything.
      //
      // Drawn meals: the caller (e.g. drawMeals) writes the new draws to the
      // database and the listener only updates local state after a round-trip, so
      // this device's drawnMeals can be stale at this instant. Reading them back
      // here means a meal drawn moments ago is reflected in the shopping list now,
      // not just on the next regeneration.
      //
      // Shopping list: regenerating rewrites the meal-sourced items, and we must
      // base that on what's actually stored — not on possibly-stale memory — so we
      // never wipe items added on another device or by someone else sharing this
      // hat. If we can't confirm either, we fall back / abort rather than risk
      // generating from stale data or overwriting good data.
      let drawnMealsToUse = context.state.drawnMealsWithHistory || context.state.drawnMeals;
      if (context.state.databaseTopKey) {
        try {
          const drawnSnapshot = await get(ref(db, `${context.state.databaseTopKey}/drawnMeals`));
          const drawnData = drawnSnapshot.val();
          if (drawnData && typeof drawnData === 'object') {
            drawnMealsToUse = Object.keys(drawnData).map(key => drawnData[key]);
          }
        } catch (error) {
          console.error('Could not refresh drawn meals before regenerating; using local state:', error);
        }

        try {
          const snapshot = await get(ref(db, `${context.state.databaseTopKey}/shopping-list`));
          context.commit('setShoppingList', snapshot.val() || {});
        } catch (error) {
          console.error('Could not refresh shopping list before regenerating; aborting to avoid data loss:', error);
          return;
        }
      }

      if (!drawnMealsToUse) {
        console.log('No drawn meals data available');
        return;
      }

      // Everything else the plan reads, straight from the database for the
      // same reason as the two reads above: the fridge's timers may not have
      // arrived in this tab yet, and a plan made against an empty fridge would
      // call every regular "not seen in the house".
      const hat = context.state.databaseTopKey;
      let usageLog = {};
      let timers = context.state.fridge?.timers || {};
      if (hat) {
        try {
          usageLog = (await get(ref(db, `${hat}/usage-log`))).val() || {};
          const fridgeKey = (await get(ref(db, `${hat}/fridgeKey`))).val();
          if (fridgeKey) timers = (await get(ref(db, `fridge/${fridgeKey}/timers`))).val() || {};
        } catch (error) {
          console.error('Could not read the usage log or fridge; planning without them:', error);
        }
      }

      const getMeal = (id) => context.getters.getMeal(id);
      const mealUseById = mealUsage(drawnMealsToUse, getMeal, context.state.groceryCatalog || {});
      const { updates, rows } = planShoppingList({
        stored: context.state.shoppingList || {},
        drawnMeals: drawnMealsToUse,
        getMeal,
        catalog: context.state.groceryCatalog || {},
        usageLog,
        onHandUntil: onHandUntilFrom(timers),
        // The past is what a rate is measured over; see usage.js mealUsage.
        mealUseById,
        now: new Date()
      });

      context.commit('setShoppingList', rows);
      context.commit('setPlanEvidence', { usageLog, mealUseById });
      context.commit('setShoppingListPlannedAt', Date.now());

      // Surgical, and only what changed — opening the list twice writes
      // nothing the second time. See shoppingPlan.js.
      if (Object.keys(updates).length) {
        await context.dispatch('mergeDBValue', { path: 'shopping-list', value: updates });
      }
      console.log('Shopping list worked out:', Object.keys(updates).length, 'changes,', Object.keys(rows).length, 'rows');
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
      context.commit('setShowTutorial', null);
      context.commit('setMeals', null);
      context.commit('setDrawnMealsWithHistory', null);
      context.commit('setDrawnMeals', null);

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
          drawnMeals: {},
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

      // If there are no drawnMealsWithHistory and drawnMeals in the state, fetch them from the database.
      if (!context.state.drawnMealsWithHistory && !context.state.drawnMeals) {
        // Bounded to a window rather than the whole node. This used to subscribe
        // to every meal ever drawn — growth measured in calendar time, not in
        // how much the hat is used — and then throw nearly all of it away: the
        // schedule renders 7 days, the calendar just marks days that are taken.
        //
        // Only safe once assignedDate is ISO everywhere in this hat, because the
        // query orders by the stored string. If the migration hasn't run (or
        // failed), fall back to the unfiltered read.
        //
        // NOT awaited: the migration check is its own round trip, and every
        // subscription below (meals, catalog, shopping list...) used to queue
        // behind it. They are independent of it, so they now attach at once.
        const subscribeDrawnMeals = async () => {
          const migrated = await context.dispatch('migrateDrawnMealDates');
          const drawnMealsRef = ref(db, `${topKey}/drawnMeals`);
          const source = migrated
            ? query(drawnMealsRef, orderByChild('assignedDate'), startAt(isoDaysAgo(DRAWN_MEALS_WINDOW_DAYS)))
            : drawnMealsRef;

          listenToHat(source, (snapshot) => {
            const data = snapshot.val();

            let sortedByDate = [];
            let futureDates = [];

            // If data exists and it's an object, convert it to an array and sort it by date.
            if (data && typeof data === 'object') {
              sortedByDate = Object.values(data).sort(compareByDate);

              // Only meals still to come. This used to subtract raw timestamps and
              // compare against -86400000, which meant "within the last 24 hours"
              // rather than "today or later" — so whether yesterday's dinner still
              // counted depended on what time of day you looked.
              futureDates = sortedByDate.filter((meal) => isUpcoming(meal.assignedDate));
            }

            // Commit the fetched drawnMealsWithHistory and drawnMeals to the state.
            context.commit('setDrawnMealsWithHistory', sortedByDate);
            context.commit('setDrawnMeals', futureDates);
          });
        };
        subscribeDrawnMeals();
      }

      // The cooking course (mealhat.com/cook/) writes lesson nights straight
      // into drawnMeals, but it can't run this store's shopping-list rebuild.
      // It raises this flag instead, and whichever Meal Hat is open (or opens
      // next) does the rebuild — so a lesson night's ingredients reach the list
      // the same way a drawn meal's do.
      if (context.state.watchingShoppingListStale !== context.state.databaseTopKey) {
        context.commit('setWatchingShoppingListStale', context.state.databaseTopKey);
        listenToHat(ref(db, `${context.state.databaseTopKey}/schema/shoppingListStale`), (snapshot) => {
          if (snapshot.val()) context.dispatch('rebuildStaleShoppingList');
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

      // If there's no showTutorial in the state, fetch it from the database.
      if (context.state.showTutorial === null) {
        listenToHat(ref(db, `${context.state.databaseTopKey}/show-tutorial`), (snapshot) => {
          const data = snapshot.val();

          // Commit the fetched showTutorial to the state.
          if (data === null) {
            context.commit('setShowTutorial', true);
          } else {
            context.commit('setShowTutorial', data);
          }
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
      return set(ref(db, `${context.state.databaseTopKey}/${dbEntry.path}`), removeNaNAndUndefined(dbEntry.value));
    },
    // Surgically merge a map of child keys into a node. Unlike updateDBValue's
    // set(), this only touches the keys present in dbEntry.value (a value of null
    // deletes that key) and leaves every sibling key untouched — use this for any
    // shared collection where a full overwrite could clobber concurrent edits.
    async mergeDBValue (context, dbEntry) {
      return update(ref(db, `${context.state.databaseTopKey}/${dbEntry.path}`), removeNaNAndUndefined(dbEntry.value));
    },
    async updateUserDBValue (context, dbEntry) {
      const userDatabaseTopKey = context.getters.primaryDatabaseTopKey;
      return set(ref(db, `${userDatabaseTopKey}/${dbEntry.path}`), removeNaNAndUndefined(dbEntry.value));
    },
    /**
     * Put meals on dates — the whole draw, in ONE atomic write.
     *
     * `assignments` is [{ meal, isoDate }].
     *
     * Previously each caller looped and issued two set() calls per day: one to
     * append the drawnMeals record, one to rewrite the meal with its new
     * drawnDates. A fortnight's draw was 28 separate round-trips, and any
     * failure partway through left half a schedule with nothing to say so.
     *
     * Firebase update() with slash-separated keys applies every path or none,
     * so a draw now lands completely or not at all. It also only touches the
     * keys named here — sibling meals and anyone else's concurrent edits are
     * left alone, which set() on a parent node could not promise.
     */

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

    // See the shoppingListStale listener in initializeDB. Claims the flag in a
    // transaction first, so two open devices don't both rebuild at once and
    // double the list; waits (briefly) for the meals and catalog the rebuild
    // reads from.
    async rebuildStaleShoppingList (context) {
      const hat = context.state.databaseTopKey;
      if (!hat) return;
      for (let waited = 0; waited < 15000; waited += 250) {
        if (context.state.meals && Object.keys(context.state.groceryCatalog || {}).length) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      let claimed = false;
      try {
        await runTransaction(ref(db, `${hat}/schema/shoppingListStale`), (value) => {
          claimed = Boolean(value);
          return null;
        });
      } catch (error) {
        console.error('Could not claim the shopping-list rebuild:', error);
        return;
      }
      if (claimed) await context.dispatch('generateShoppingListFromMeals');
    },

    async migrateDrawnMealDates (context) {
      const topKey = context.state.databaseTopKey;
      if (!topKey) return false;

      try {
        const marker = await get(ref(db, `${topKey}/schema/drawnMealsDateFormat`));
        if (marker.val() === DRAWN_MEALS_SCHEMA) return true;

        const snapshot = await get(ref(db, `${topKey}/drawnMeals`));
        const rows = snapshot.val() || {};

        const updates = {};
        let unparseable = 0;

        Object.entries(rows).forEach(([key, row]) => {
          if (!row || typeof row !== 'object') return;

          const iso = toISODate(row.assignedDate);
          if (!iso) {
            unparseable++;
            return;
          }
          if (iso !== row.assignedDate) {
            updates[`drawnMeals/${key}/assignedDate`] = iso;
          }
        });

        updates['schema/drawnMealsDateFormat'] = DRAWN_MEALS_SCHEMA;

        await update(ref(db, topKey), updates);

        console.log(
          `Migrated ${Object.keys(updates).length - 1} drawn meal dates to ISO` +
          (unparseable ? ` (${unparseable} left alone — unreadable date)` : '')
        );

        return true;
      } catch (error) {
        // Fall back to loading the node whole. Slower, but correct — better than
        // a range query returning a partial schedule.
        console.error('Could not migrate drawn meal dates; loading unfiltered:', error);
        return false;
      }
    },

    /**
     * Move or remove existing schedule rows, and their meals' drawn history,
     * in ONE atomic write.
     *
     * `rows` is whole rows to write (see swapScheduleRows: a one-off's name and
     * a lesson night's marker and ingredients must survive a move), or
     * [{ id, value: null }] to delete. `meals` is the already-updated meal
     * records.
     *
     * Reordering the schedule used to be four independent set() calls and
     * deleting a meal two, with no ordering guarantee between them. An
     * interruption could leave the schedule showing one arrangement while the
     * meals' drawnDates recorded another — and since drawnDates drives
     * minDaysBetween, that quietly changes what can be drawn next time.
     */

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
