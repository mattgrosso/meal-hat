import { createRouter, createWebHashHistory } from 'vue-router';
import store from '@/store';

// Every screen is loaded on demand rather than bundled into one chunk.
//
// These were static imports, so opening the app downloaded all seven screens —
// including the shopping list, far and away the largest — before it could show
// you tonight's dinner. Home is the only route most visits ever touch.
//
// Login stays static: it is the fallback for an unauthenticated visit, and a
// chunk fetch is a poor thing to depend on at that moment.
import Login from '@/components/Login.vue';

const Tonight = () => import('@/components/Tonight.vue');
const DinnerDetail = () => import('@/components/DinnerDetail.vue');
const Likes = () => import('@/components/Likes.vue');
const Notifications = () => import('@/components/Notifications.vue');
const KitchenApp = () => import('@/kitchen/KitchenApp.vue');
const AddMeal = () => import(/* webpackChunkName: "add-meal" */ '@/components/AddMeal.vue');
const ShoppingList = () => import(/* webpackChunkName: "shopping-list" */ '@/components/ShoppingList.vue');
const Household = () => import('@/components/Household.vue');
const Fridge = () => import(/* webpackChunkName: "fridge" */ '@/components/Fridge.vue');

const loggedIn = () => {
  const databaseTopKeyFromLocalStorage = window.localStorage.getItem('mealHatDatabaseTopKey');
  const userEmailFromLocalStorage = window.localStorage.getItem('mealHatUserEmail');

  if (store.getters.databaseTopKey && store.state.userEmail) {
    store.dispatch('initializeDB');
    return true;
  } else if (databaseTopKeyFromLocalStorage && userEmailFromLocalStorage) {
    store.dispatch('updateDatabaseTopKey', databaseTopKeyFromLocalStorage);
    store.commit('setUserEmail', userEmailFromLocalStorage);
    store.dispatch('initializeDB');
    return true;
  } else if (store.state.userEmail) {
    const topKey = store.state.mostRecentDatabase || store.state.userEmail;
    store.dispatch('updateDatabaseTopKey', topKey);
    store.dispatch('initializeDB');
    return true;
  } else {
    return false;
  }
};

const routes = [
  {
    path: '/login',
    component: Login,
    meta: { requiresLogin: false },
  },
  {
    // The iOS shell's sign-in hand-off, opened by the shell in the system sign-in sheet.
    path: '/native-signin',
    component: () => import('../components/NativeSignIn.vue'),
    meta: { requiresLogin: false },
  },
  {
    // The revamp (2026-12-16): home is what can be cooked tonight.
    path: '/',
    name: 'Home',
    component: Tonight,
    meta: { requiresLogin: true }
  },
  {
    path: '/dinner/:id',
    name: 'Dinner',
    component: DinnerDetail,
    props: true,
    meta: { requiresLogin: true }
  },
  {
    // The kitchen: tonight's dinners and the cooking, step by step. The wall
    // tablet's Dinner page (it signs in as its own account from the key in
    // its address, src/kitchen/session.js), and where "Cook it" leads on a
    // phone. Like /fridge it does its own signing in, so the login guard
    // stays out of it.
    path: '/kitchen',
    name: 'Kitchen',
    component: KitchenApp,
    meta: { requiresLogin: false }
  },
  { path: '/household', redirect: '/meal-hats' },
  {
    path: '/notifications',
    name: 'Notifications',
    component: Notifications,
    meta: { requiresLogin: true }
  },
  {
    path: '/likes',
    name: 'Likes',
    component: Likes,
    meta: { requiresLogin: true }
  },
  {
    path: '/add-meal/:id?',
    name: 'AddMeal',
    component: AddMeal,
    meta: { requiresLogin: true }
  },
  // The draw and the schedule are gone; old links land somewhere sensible.
  { path: '/draw-meals', redirect: '/' },
  { path: '/show-meals', redirect: '/likes' },
  {
    path: '/add-groceries',
    redirect: '/shopping-list'
  },
  {
    path: '/shopping-list',
    name: 'ShoppingList',
    component: ShoppingList,
    meta: { requiresLogin: true }
  },
  {
    // The household (was "Meal hats"). The old path stays: invite links
    // already sent are /meal-hats/<household>?code=…
    path: '/meal-hats/:sharedMealHatName?',
    name: 'MealHats',
    component: Household,
    meta: { requiresLogin: true }
  },
  {
    // The ONLY route that does not require login, besides the login screen
    // itself, and it is deliberate.
    //
    // The kitchen wall tablet is a Galaxy in Fully Kiosk. It cannot complete a
    // Google popup, and a lapsed session there fails silently — a blank kitchen
    // screen nobody notices for a week. It authorizes with the capability key
    // in its URL instead (/?k=<key>#/fridge) and an anonymous Firebase session,
    // which is what the fridge rules ask for.
    //
    // This is not a hole in the login guard: without a valid key the route
    // renders its own loud NOT-CONNECTED screen and reads nothing. A signed-in
    // phone reaching /fridge with no key in the URL falls back to the hat's
    // fridgeKey pointer, which only members can read.
    path: '/fridge',
    name: 'Fridge',
    component: Fridge,
    meta: { requiresLogin: false }
  }
];

const router = createRouter({
  history: createWebHashHistory(),
  routes
});

// Single auth guard for every route that requires login — replaces the identical
// beforeEnter block that used to be copy-pasted onto each protected route.
router.beforeEach((to, from, next) => {
  // loggedIn() is also what STARTS the session (initializeDB), so it runs for
  // /fridge too even though that route never redirects. Without it, a phone
  // opening #/fridge cold — a home-screen shortcut, a bookmark, the reload an
  // auto-update performs — never subscribed to the hat's fridgeKey pointer and
  // sat on THE FRIDGE ISN'T CONNECTED, while the same phone arriving from Home
  // worked. The kiosk has no session, so for it this is a harmless no-op.
  const signedIn = to.path === '/login' || to.path === '/native-signin' ? false : loggedIn();
  if (to.meta.requiresLogin && !signedIn) {
    next('/login');
  } else {
    next();
  }
});

export default router;