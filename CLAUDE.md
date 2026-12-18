# CLAUDE.md

Guidance for working in this repo.

## What it is

**Meal Hat** is a Vue 3 PWA for meal planning + grocery shopping. You fill a
"hat" with meals you like; the app randomly **draws** meals onto dates so you
never have to decide what's for dinner, and it builds a shopping list from the
drawn meals' ingredients.

**Live:** https://mealhat.com

## Stack

- **Vue 3** built by **Vite 5** (`vite.config.mjs`), **Vuex** (single store),
  **Vue Router** in **hash mode** (`createWebHashHistory` — no server-side
  routing/SPA fallback needed)
- **Bootstrap 5** + bootstrap-icons, **Shepherd.js** for the guided tours
- **Firebase 9** — Google auth (`signInWithPopup`) + Realtime Database
- **Playwright** for tests (`tests/`, `playwright.config.js`)

## Commands

- `yarn serve` — Vite dev server (hot reload) on **port 8080**, on every interface
- `yarn build` — production build into `dist/` (runs an interactive version bump first; see Deploy gotcha)
- `yarn preview` — serve the built `dist/` (port 4173), which is the only way to
  exercise the service worker locally: it is never generated on `yarn serve`
- `yarn lint` — eslint (vue3-essential + @vue/standard) + stylelint
- `yarn test` / `yarn test:headed` / `yarn test:report` — Playwright

## The build is Vite, not Vue CLI

Since 2026-09-14 (the twelfth app of Matt's to move; the recipe is no-thanks
`e817419`, and Cinema Roll `ee3e00e` is the closest analogue). Nothing in `src/`
changed its behaviour: every `process.env.VUE_APP_*` and `process.env.BASE_URL`
read is statically replaced by Vite's `define`, exactly as webpack's
DefinePlugin did, so `.env` keeps the same variable names and `buildStamp.js` /
`firebase.js` / `bugReports.js` are untouched. `vite.config.mjs` carries the
reasoning for each option — read it before changing any of them. The three
that are load-bearing:

- **Output must stay `js/app.<hex>.js` and `css/app.<hash>.css`.** That is what
  `rollupOptions.output` (entry named `app`, `hashCharacters: 'hex'`) exists
  for. `appUpdate.js`'s `ENTRY_BUNDLE_PATTERN` reads the bundle name off
  index.html, and Rollup's default base64 hash alphabet would never match it.
- **The service worker must stay `service-worker.js` and precache exactly
  index.html** — see the auto-update section below.
- **`postcss.config.cjs` must exist.** Vue CLI ran autoprefixer over every
  stylesheet against the `browserslist` block in package.json; Vite only does
  when a PostCSS config is present. Without it iOS loses its `-webkit-` twins.

`index.html` lives at the repo ROOT now (Vite's entry), not in `public/`, and
it hand-writes the manifest/apple/favicon tags `@vue/cli-plugin-pwa` used to
inject. `public/manifest.json` is that plugin's generated file, committed
byte-for-byte. Two webpack-only spellings in `src/` had to go: the `require()`
calls for `uuid` (ShoppingList) and for the header icon (Header.vue) are now
imports. The `/* webpackChunkName */` hints are inert — Rollup names lazy
chunks after their module, so `js/Home.<hash>.js` rather than
`js/home.<hash>.js`. Nothing reads those names.

**Launch splash (2026-10-20, same as Cinema Roll's).** `index.html` paints
white inline and carries a `.launch-splash` (icon + "Meal Hat") INSIDE
`#app`, which Vue's mount replaces — no script removes it. iOS gets
`apple-touch-startup-image`s from `public/img/launch/`, drawn by
`scripts/generate-launch-images.mjs` to the same layout (re-run it if the
icon, name or colours change). White, not the header navy, because the icon
is an opaque square with white corners and the app's root is white.
`tests/unit/launchSplash.spec.js` guards it. Neither the icon nor the launch
images are precached (the precache stays exactly index.html, see below).

## The E2E suite runs against the Firebase EMULATORS

Since 2026-08-27. `playwright.config.js` starts the Auth + Database emulators
(the database one runs on brew's keg-only openjdk — `/usr/bin/java` is only
Apple's "install a runtime" stub) and a dev server on **port 8085** with
`VUE_APP_FIREBASE_EMULATORS=1`, which is what makes `src/store/index.js`
point the SDK at localhost. The flag is compile-time, so production builds
contain no emulator path at all.

Why: the suite used to fake a session with two localStorage keys. When the
membership lockdown made `initializeDB` require a real Firebase user, every
test landed on the Login screen — and for as long as the fake HAD worked, the
tests were writing meals into the **production** database. Now
`tests/e2e/test-utils.js` signs a real tester into the auth emulator over
REST and seeds the browser's IndexedDB with the same session record the SDK
writes (`emulatorSignIn` / `seedFirebaseSession`). If a Firebase SDK upgrade
ever turns the whole suite red at the login screen, that seeding record's
shape is the first suspect.

Port 8085 on purpose: Matt keeps another app's dev server running on 8080,
and with `reuseExistingServer` the suite would silently test whatever app
answered there.

**Fixing the suite exposed a real production bug**: a brand-new user's hat
was never created. `initializeDB` read the hat and created it only if the
read came back empty — but reading a hat you're not a member of is DENIED,
and a hat that doesn't exist has no members, so a new user's read always
threw and the create was unreachable. Invisible until now because every
existing hat was backfilled with members before the rules shipped. The fix
probes with the WRITE (allowed when `!data.exists()`, refused when the hat
exists and you're not a member — which is exactly the invite-link case).

**The existence check reads `<hat>/members/<uid>`, never the whole hat**
(2026-10-20). It used to `get` the entire hat — draw history, catalog,
usage log, dead split-model nodes — on every navigation, and every
subscription queued behind it; Matt's schedule took ten seconds to appear.
The rules answer the small read exactly as they did the big one (members
only), which `src/test/emulated/hatProbe.test.js` pins. It runs once per hat
per session, and the drawnMeals date-migration check no longer blocks the
other subscriptions. `tests/unit/no-root-database-reads.spec.js` fails on any
store read that names a hat with no path below it.
- `yarn deploy` — build + ship to AWS (see Deploy)

## Architecture

Almost all logic lives in **`src/store/index.js`** (the Vuex store) and the
components under `src/components/`. Routes are in `src/router/index.js`; every
authed route repeats the same `beforeEnter` login guard (candidate for dedup).

### Firebase data model

Everything for a user is stored under a **"database top key"** — the user's
email with special chars replaced by `-` (e.g. `mattgrosso-gmail-com`). A user
can switch between "hats" (shared meal collections) via the MealHats screen,
which changes the top key.

The shopping data uses a **unified model** (the current source of truth):

- `groceryCatalog` — `id → { id, name, defaultUnits, defaultAisle, defaultLocation }`
- `shoppingList` — `id → { groceryId, quantity, units, aisle, location, source, mealId?, purchased }`
  where `source` is `'manual'` (added by the user) or `'meal'` (generated from drawn meals).

A **deprecated split model** still lingers in the database
(`grocery-items`, `non-meal-grocery-items`) but is **dead data**: nothing reads
it. `migrateToUnifiedSystem` no longer exists in the store, so those nodes are
neither read at startup nor kept in step with the catalog. They hold stale
copies of records the catalog has since renamed or merged. Do not update them
alongside a catalog change — rewriting dead data only makes it look live. They
are safe to delete whenever someone wants to.

### The shopping list is worked out when it is opened

Matt, 2026-10-11, after a few weeks of wrong lists: *"one side is what we
have, one side is what we need"*, *"it shouldn't matter what order I do this
in"*, and *"sometimes I just open the list because I just got to the store ...
we don't reset things just because I've opened it twice."*

`src/store/shoppingPlan.js` (pure, `tests/unit/shoppingPlan.spec.js`, and
`tests/e2e/shopping-list-plan.spec.js` end to end). `generateShoppingListFromMeals`
runs it on every open of the list (and the Refresh link, a draw, a schedule
edit, a cook-app lesson):

- **NEED** = every meal on the schedule from today on (`meal-<groceryId>`
  rows) + **regulars** — catalog `staple` foods ("Staple" checkbox) predicted
  to run out within a week by `usage.js`, or past their interval and not in
  the house (`stock-<groceryId>` rows, `source: 'stock'`). Non-staples are
  never added for running low, however low: being out of cocktail cherries
  is not a reason to buy them.
- **HAVE** = the fridge timers, subtracted at DISPLAY time by
  `partitionStaples` / `rowCoverage`, so draw and talk-through can come in
  either order.
- **Idempotent.** Fixed ids, `withPreservedPurchases`, and only changed keys
  are written — a second open writes nothing (asserted in both suites).
- **Cleared:** stale meal rows (meal eaten), the old talk-through running-low
  rows, and any non-meal row ticked on an EARLIER day (`purchasedOn`, stamped
  by the tick). Unticked rows he added himself are never touched.

The talk-through no longer adds rows; `recordTalkUsage` only logs counts. It
keeps a regular he did not mention (`keepUnmentioned`) — *"sometimes I won't
read every staple ... flour or sugar"* — while "we're out of flour" still
removes it.

**Counts are packages, and pieces are converted** (2026-10-11). "Six hot dog
buns" used to be six BAGS. The Lambda's talk schema now returns `counted:
'pieces' | 'packages'`, and `inPackages` divides pieces by `packageSize`, so
timer quantities can be fractional (`formatCount` shows quarters). A count
said for a food on several cards folds them onto the soonest-expiring one.
Receipts top up the food's existing card (`topUpPlan`) instead of adding a
second one.

### "Maybe add these?" — finding the regulars

Matt, 2026-10-11: suggest what Meal Hat thinks should be on the list, *"but I
don't want you to just guess and add them automatically"* — a yes or no on
each. The plan only acts on the usage log for `staple` foods, and very few
are flagged, so this is how the rest get found.

`src/store/regularSuggestions.js` (pure, `tests/unit/regularSuggestions.spec.js`,
and the second test in `tests/e2e/shopping-list-plan.spec.js`). A non-staple
is offered when `predictRunOut` puts it inside the week, or he has bought it
from his own rows 3+ times in 120 days and the fridge does not hold it. Never
for anything already on the list. At most five.

It is computed at READ time from `state.planEvidence` (the usage log and meal
use the last plan read, memory only), so showing it writes nothing. Yes is a
field-scoped catalog write (`staple: true`, plus `stapleIntervalDays` from a
known buying rhythm) and a manual row for this trip. No stamps
`regularDeclinedOn`, which hides it for 60 days, not forever.

### Drawing meals

`src/store/draw.js` picks weighted by how OVERDUE a meal is, not flat random.
The weight is `daysSinceLastDrawn / minDaysBetween`, capped at 3 — measured
against each meal's own cadence rather than in raw days, so a meal you
deliberately marked rare does not become likelier than a frequent one simply by
virtue of being rare. Never-drawn meals get the cap.

It is a nudge, not a rotation: on live data the most overdue meal was 3x as
likely as the most recent, and the least likely still held 8.5%. Keep it that
way — a strict "longest wait wins" makes the schedule deterministic, which is
the opposite of a hat.

**Food already in the house nudges it too** (Matt, 2026-10-11). On top of the
overdue weight, `onHandBoost` multiplies a meal's weight by up to 2: +0.25 per
ingredient with a live perishable timer, +0.5 if that food goes off within 5
days. `shelfStable` timers never count (they are in every meal), names join
exactly as in `consume.js`, and within one draw a food boosts only the first
meal picked, so one pack of chicken cannot pull the whole week toward chicken.

### Editing an ingredient

The pencil beside a shopping-list item edits the GROCERY CATALOG entry, not the
row: name, default units, default aisle, default home location, staple, and the
staple interval. Meals reference a grocery by id and never by name, so a rename
propagates everywhere it is used — verified live, where renaming one entry
changed how it read on the shopping list while three meals kept referencing it.

A name that collides with another catalog entry warns rather than blocks. Two
entries sharing a name is legal and occasionally deliberate, and the repo
already has merge tooling (`analyzeIngredientDuplicates`, `findSimilarGroceries`)
for when it is not.

Note `ShoppingList.vue` imports Bootstrap's `Modal` for the quick-add dialog, so
the app's own modal component is aliased to `AppModal` there.

### Pantry staples

A grocery can be flagged `staple` in the catalog. Staples are kept out of the
main shopping list while you should still have them — but the requirement that
shaped the whole design was Matt's: *"in a way where I won't ever end up wishing
I had olive oil but not having it."*

So two rules, and neither is optional:

1. **Relocated, never removed.** `partitionStaples` only decides which SECTION a
   row renders in. The row stays in the stored list with its real quantity, and
   there is a test asserting every input row comes out somewhere. A bug here can
   misplace an item; it cannot lose one.
2. **It returns on its own.** `lastPurchased` is written to the catalog entry
   when an item is ticked off, and once that is `stapleIntervalDays` (default
   60) old the staple goes back on the main list, labelled with how long it has
   been. Never bought, unreadable date, or missing catalog entry all resolve to
   "on the list" — every uncertain case errs toward showing it.

The cupboard section also has a "Need it" button, which forces a staple onto the
list for this session without editing the grocery.

### Running low (learned usage rates)

Matt, 2026-09-28: learn how fast the house drinks Diet Coke and, when a
talk-through shows it is low, put it on the list before it runs out.

`src/store/usage.js` (pure, tested). The hat keeps `usage-log/<groceryId>/<date>`:
`count` from each talk-through (said-out-of and unmentioned are 0, the same
rule that removes their timers), `bought` from each tick (`'manual'` or
`'meal'`) or receipt (`'receipt'`), and `boughtCount`, how many PACKAGES, when
known. A rate is what there was, plus what was bought, minus what is left,
between consecutive counts; a gap holding a purchase of unknown size is
skipped. A purchase on the later reading's day is taken to follow it (the
talk-through happens before the shop). With only one count, known purchases
before it give a LOW floor. Failing a rate, a buying rhythm from `'manual'`
purchases only — meal ingredients are bought on the draw's schedule, not the
house's.

Amounts come from the receipt (the Lambda reads `quantity` per line since
2026-09-28, dated to the shop) and from ticks: a manual row's own quantity, a
meal row's through `packageSize` (unknown without one). Why it matters, from
Matt's first report: one count is never a rate, and without amounts every shop
wiped out what the talk-throughs had learned. `scripts/backfill-usage-log.mjs`
rebuilt the history from the fridge's change log and lists fridge names that
match no catalog food — those can never learn a rate until the names agree.
Since 2026-10-11 the rate only acts for REGULARS, and only when the list is
opened — see "The shopping list is worked out when it is opened". The two
paragraphs below describe the talk-through era it replaced.

**Add-only, except for its own guesses.** No rate means nothing happens, and
`partitionStaples` never moves a `runningLow` row off the list — the fridge
holding a few is exactly why it was added. But each talk-through re-checks the
unbought `runningLow` rows (`staleRunningLowRows`) and deletes any the fresh
numbers no longer put inside the week. Before 2026-10-07 nothing did, and the
list had piled up 36 of them.

**The rate is the house's, not the meals'** (2026-10-07). What the drawn meals
called for in a gap (`mealUsage`, via `packageSize`) is subtracted from what
was used, because the meal rows already buy for the schedule against the
fridge — counting last week's pizza too asked for mozzarella beside two full
bags. And a food whose latest stretch shows nothing used gets no prediction,
however fast an older stretch went. Counts are whatever unit he speaks in ("six cans", "two cases"),
so a food read out in mixed units learns a rough rate.

### Checking items off

The tick on a shopping-list row sets `purchased: true`; it does **not** delete
the row. Deleting was the old behaviour and it did not survive: the meal half of
the list is rebuilt from the upcoming schedule on every regeneration, with a new
uuid per row, so a deletion was simply never an input to that calculation and
anything bought for a still-upcoming meal came back. Manual items stayed gone,
so the same gesture quietly meant two different things.

`src/store/purchases.js` (`withPreservedPurchases`) re-applies the flag to the
rebuilt rows. It matches on **`groceryId`, not row id** — the id is regenerated
every time — and reopens an item when the newly required quantity exceeds what
was bought, so a redraw that needs more chicken does not leave you short.

Purchased meal rows clean themselves up: once their meal is in the past,
`aggregateMealIngredients` stops deriving them and the row goes.

### Shopping-list write invariant (don't regress this)

Drawing meals regenerates the `source: 'meal'` items while **preserving manual
items and items added on other devices**. To make that safe:

- **`generateShoppingListFromMeals`** re-reads the authoritative `shopping-list`
  (and `drawnMeals`) from the database before computing, then persists via
  **`mergeDBValue`** (Firebase `update()` — surgical, key-scoped) rather than a
  full-node `set()`.
- **Never** write the whole `shopping-list` (or `grocery-catalog`) node from
  in-memory state with `updateDBValue`/`set()`. That overwrites the entire
  collection and clobbers concurrent edits. Use `mergeDBValue` for shared
  collections; use per-key `updateDBValue` (`path: shopping-list/<id>`) for
  single-item changes (as the manual add/edit paths do).

### Hat membership

Access to a hat is by **membership, not by knowing its name**. Before
2026-08-19 any signed-in user who guessed a hat name could read and write it,
and the names are guessable — emails with the punctuation swapped for hyphens.

Members are keyed by **`auth.uid`**, never by the email-derived database key:
rules can test `auth.uid` directly and cannot apply the app's punctuation
stripping to an email to rebuild a key.

Joining requires the hat's `joinCode`, which the Share button now puts in the
link. The code is checked SERVER-SIDE by the rules against
`root.child($hat).child('joinCode')`, so a client never needs to read it — and
cannot, until it is a member. Typing a bare hat name no longer joins anything.

`!data.exists()` on the `$hat` write rule is what still allows creating a new
hat, and it is also the app's only honest way to tell "this name is free" from
"this hat exists and you cannot see it": the write is refused in the second
case, which is when the UI tells the user to ask for a share link.

**Anything that creates a hat must write `members` and `joinCode` in the same
breath** — `initializeDB` and `createNewHat` both do. A hat with no members is
readable by nobody, so creating one without claiming it locks out its own owner
on the next load.

Each member record carries an `email` purely as a LABEL for the roster on the
Meal Hats screen — rules key on uid and never look at it. It is visible only to
people already in that hat.

**Nobody can remove themselves.** The guard is in `removeHatMember`, not just in
the template: a hat with no members is readable by nobody, so self-removal from
a hat you are alone in would destroy access permanently, recoverable only by a
CLI write. Because self-removal is impossible, the last member can never be
removed either.

**A refused hat stops startup** (2026-11-01, from Sentry: someone opened a
hat they were not in and got an empty app). `checkHatAccess`
(`src/store/hatAccess.js`) answers member / created / denied; on denied,
`initializeDB` returns before attaching a single listener, records
`deniedHat`, and, if it was not their own hat, goes back to their own one.
Home explains what happened. The switch deliberately avoids `switchDatabase`,
which writes `most-recent-database` into the own hat BEFORE the existence
check. For an account whose hat does not exist yet, that write creates it
with no members and locks them out (the E2E test `refused-hat.spec.js` caught
it).

`scripts/backfill-hat-membership.mjs` grandfathered every existing hat before
the rule was deployed; re-run it (dry by default) if membership ever needs
repairing.

### Security rules

Rules live in **`database.rules.json`** (wired up by `firebase.json`) and deploy
with `firebase deploy --only database`. Before 2026-08-19 they existed only in
the Firebase console and left the database open — an unauthenticated
`GET /.json?shallow=true` returned every top-level key, and those keys are email
addresses.

Now: root read and write denied; each `$hat` readable and writable by any signed
-in user. That is the sharing model the app has always had (know a hat's name,
join it). It is **not** a membership model — closing that needs a per-hat member
list, which is a product change.

Two consequences to respect:

- **Never read the database root.** `initializeDB` used to subscribe to it just
  to build a list of hat names, which handed every client every other account's
  data. Use a targeted read (see the `hatExists` action).
  `tests/unit/no-root-database-reads.spec.js` fences this.
- **Auth must be live, not just remembered.** The router's `loggedIn()` decides
  from localStorage, which tells Firebase nothing. `getAuth()` therefore runs at
  module scope in the store and `initializeDB` awaits the restored session
  before reading — otherwise the database client sends requests with no token
  and every read silently returns nothing.

### Service worker (read before deploying)

### Auto-update must keep working

An open app is expected to pick up a deploy on its own, at a moment that does
not cost the user anything. Since 2026-08-22 that is Cinema Roll's mechanism,
ported wholesale — `src/utils/appUpdate.js` plus the wiring in `App.vue`.

**Detection does not go through the service worker.** `App.vue` fetches
`index.html?updateCheck=<ts>` with `cache: 'no-store'` and compares the hashed
`js/app.<hash>.js` filename it finds against the one this page actually loaded
off its own `<script>` tags. The SW `updated()` hook is a race the app usually
loses — `skipWaiting: true` means a new worker activates instead of sitting in
the `installed` state where the hook fires — so it is kept only as a SECONDARY
signal, setting the same `updateAvailable` flag. Both bundle helpers live in
`appUpdate.js` behind `ENTRY_BUNDLE_PATTERN`, so a change in the build's output
naming breaks `tests/unit/appUpdate.spec.js` instead of silently switching
auto-update off.

**Four triggers, because no single one is reliable.** visibilitychange,
pageshow, window focus, and a 30-minute interval. On an iOS home-screen PWA
visibilitychange sometimes just never fires, and `registered()` still polls
`registration.update()` every five minutes for the same reason.

**Applying it is guarded, and the guards are the point.** Reload immediately
only within 5s of opening or foregrounding (nothing is in flight yet);
otherwise poll every 5s for a 25-second stretch with no pointerdown, keydown,
wheel, touchstart or scroll. Either way `isSafeMomentForReload()` must agree:
never with a form control or contenteditable focused, never with a modal open
(`body.modal-open` for Bootstrap's, `.modal.show` for `Modal.vue`'s), never
with a Shepherd tour step in the document, and never while a screen has
registered a busy reason. `reloadForUpdate()` awaits `waitForNewWorker()` first
so the reload cannot land on a mixed old/new state.

**Busy reasons are for state only memory knows about.** `markBusy` in mounted,
`clearBusy` in beforeUnmount — a reason left behind by a destroyed component
blocks every future update, forever. `ShoppingList` registers while the user is
mid-edit, has the grocery edit form open (a working copy, unsaved until Save),
or has forced a staple onto the list (session-only by design). `DrawMeals`
registers for its whole lifetime: the picked date range is in memory, and a
reload between `applyDraw` and `generateShoppingListFromMeals` leaves a
schedule with no shopping list behind it.

**The kitchen wall is stricter** (2026-10-11, App.vue `isWallDisplay`). A
Fully Kiosk tablet is never foregrounded or touched, and its sessionStorage
lives for weeks, so "once per version" could strand it on an old build. On the
wall: check every 2 minutes, reload at once (nothing to protect), retry the
same version after 10 minutes (`retryAfterMs`), reload via `cacheBustedUrl`
(adds `_v`, keeps `k`, the view pin and `#/fridge`), and reload in the 4am
hour regardless. Verified live: an untouched headless wall moved to a new
deploy about a minute after it landed.

**The loop guard is `shouldAutoAttempt`:** one attempt per detected bundle,
in sessionStorage. It replaced the old 30-second rate limit in
`registerServiceWorker.js` and is strictly stronger, because each deploy
carries its own key — a loop is impossible, and a genuine second deploy still
gets through.

**service-worker.js must still CHANGE between builds.** The browser compares
bytes. Precaching index.html is what supplies the variance, via its revision
hash — with an empty manifest the generated worker is pure static config and
comes out byte-identical every time. Silent: the app looks healthy and deploys
simply never arrive. The one-entry manifest is now
`workbox.globPatterns: ['index.html']` in `vite.config.mjs` (it was workbox's
inverse, `exclude: [/^(?!index\.html$).*/]`, under Vue CLI); do not widen it and
do not empty it. `precacheAndRoute()` must list exactly one URL, `/index.html`,
**with** a non-null revision — `scripts/check-build.mjs` checks that (plus the
`service-worker.js` name and the `js/app.<hex>.js` entry) on every `yarn deploy`
and stops the upload if any fails; `yarn check-build` runs it by hand.

The worker's filename is also load-bearing: `service-worker.js`, never the
vite-plugin-pwa default `sw.js`. It is what `registerServiceWorker.js`
registers and what every installed phone is checking for updates at; a rename
leaves them controlled by the old worker forever. So is `cacheId: 'meal-hat'` —
same prefix means the new worker updates the existing precache in place.

If a deploy is not reaching an open app, check in that order: is the bundle
comparison seeing a different filename, is something holding a busy reason,
is service-worker.js changing between builds.

### The 2026-08-19 reload loop

On 2026-08-19 a deploy put the live app into a reload loop, ~3 page loads per
second, indefinitely. A new worker installs into the **waiting** state;
`updated()` answered that with `location.reload()`, but reloading does not
promote a waiting worker, so the page returned on the old cached bundle,
`register-service-worker` saw `registration.waiting` still there, fired
`updated()` again, and reloaded again.

Three things keep it dead, all load-bearing:

- **`skipWaiting` + `clientsClaim`** — the worker activates on install and never
  occupies the `waiting` slot the re-fire branch keys on. Verified by
  measurement: a fresh registration reports `everSatInWaiting: false` and
  reaches `activated` in under a millisecond.
- **`exclude: [/.*/]` — precache nothing.** This is what makes a *stuck* client
  recoverable. The default manifest was 1.25MB, which cannot finish installing
  inside the ~300ms the loop left between reloads, so the corrected worker was
  aborted mid-install every time. Zero install payload wins that race on any
  connection. Do not reintroduce precaching without re-checking this.
- **`updated()` no longer reloads at all** (2026-08-22). It sets the
  `updateAvailable` flag and App.vue decides, behind `shouldAutoAttempt` — one
  attempt per detected bundle, in sessionStorage. Belt and braces: if promotion
  ever fails again the cost is one wasted reload, not a loop.

Offline comes from **runtime caching**, not precaching: `meal-hat-pages`
(NetworkFirst, the app shell), `meal-hat-assets`, `meal-hat-images`,
`meal-hat-fonts`. An earlier attempt precached only `index.html` and turned out
to precache nothing at all, leaving `navigateFallback` bound to an entry that
never existed — assets cached, HTML did not, and a cold offline start would have
failed. If you change caching, verify `caches.match('/')` actually hits.

`kill-service-worker.js` is kept as the remedy if a bad worker ever ships again:
upload it over `s3://meal-hat/service-worker.js`, let clients shed the bad
worker, then `yarn deploy` to restore the real one. It is NOT currently
deployed.

### Magic Mirror feed

Matt's hallway Magic Mirror shows the next three meals. It has no keyboard and
no login, so it cannot authenticate — and it used to read
`mattgrosso-gmail-com.json` over unauthenticated REST, which is precisely what
the 2026-08-19 lockdown closed. The panel went blank and said nothing: the
mirror's fetch is inside a try/catch that leaves its list empty, and an empty
list renders as no panel.

So the app **publishes** rather than the mirror peeking. `buildMirrorFeed`
(`src/assets/javascript/mirrorFeed.js`) reduces the hat to dates and meal names
— nothing else — and it goes to `mirrorFeed/<hat>/<secret>`. The rules grant
public read at the **`$secret`** level only, so `mirrorFeed/<hat>.json` is
denied and a feed cannot be found without its 128-bit secret. The secret lives
at `<hat>/mirrorFeedKey`, readable only by members. Same arrangement as Cinema
Roll, which broke the same way five days earlier.

Three things that are deliberate:

- **The feed carries three weeks, not the three meals the mirror shows.** It is
  a snapshot of a moving schedule, refreshed only when someone draws or opens
  the app. Publishing three would empty the mirror three days after a draw even
  though the schedule runs another fortnight. The mirror re-filters by date, so
  a stale feed shows less rather than showing yesterday's dinner.
- **`publishMirrorFeed` re-reads the database** instead of using
  `state.drawnMeals`, which is a trailing window already filtered to upcoming
  entries and may not have echoed back a just-landed draw.
- **Every schedule change republishes, from wherever it came** (2026-11-02:
  the mirror said pesto pasta while the app said tortellini soup, after a
  swap). `reassignDrawnMeals` (swap, delete) publishes like a draw does, and
  every drawnMeals / meals snapshot runs `mirrorScheduleChanged`, so Enjoy
  Cooking's moves and other phones' edits reach the mirror too. It is cheap
  on purpose: nothing happens unless the three weeks this device holds
  changed (`feedSignature`), the publish reads drawnMeals from today onward
  only, and it writes nothing when the live feed already shows the same.
  `tests/e2e/mirror-feed-refresh.spec.js`.
- **The six-hour throttle stamp is written BEFORE the publish, not after.**
  A hat whose publish keeps failing would otherwise retry on every snapshot
  callback for the rest of the session.

`node scripts/publish-mirror-feed.mjs --write` does the same job from the CLI
(dry by default), for bootstrapping the URL before anyone has pressed the button
and for repairing a stale feed. It prints the URL to paste into the mirror.

The mirror end is the `magic-mirror` repo: `src/mealHatFeed.js` holds the URL
and the date helpers, `src/App.vue`'s `getUpcomingMeals` reads the feed.

## The fridge (merged in from Perishable, 2026-08-29)

> **Since 2.7.0 (2026-12-16) there is no fridge wall.** Matt: "I don't need
> to be able to see what's in the fridge. I'll just trust that the app is
> tracking it." `/fridge` is The house, signed in only. Gone: the kiosk key in
> the address (`?k=`, `fridgeKey.js`), pairing (`pairing.js`, the
> not-connected screen), `viewMode.js`, the black wall and its
> CountdownTimer / AddTimerButton cards, `wallTimers`, Today's idea. The
> subsections below about the wall, pairing, the eat-soon board and Today's
> idea describe removed code; the ones about the data (packages, shelf lives,
> the read-through, receipts, names as the join) still hold. A household
> with no `<hat>/fridgeKey` gets one the first time it loads (store
> `initializeDB`); before, only Matt's had one.

Countdown timers for things that go off, on a `/fridge` route. Two surfaces:
the **kitchen wall tablet** (a Galaxy in Fully Kiosk, glanced at from across
the room) and the **phone** (a capture surface — camera first). Split by
viewport width in `utils/fridge/viewMode.js`; `?view=wall` pins it.

**Do NOT change the wall display's look without asking.** Matt likes it as it
is. That constraint survived the merge intact and is the reason for most of
the styling care below.

### The wall tablet cannot log in, and cannot read the catalog

Both facts drive the whole design.

Google's popup refuses to run in a kiosk WebView, and a session that lapses on
a wall display fails silently — a blank kitchen screen nobody notices for a
week. So the fridge authorizes by **capability key in the path**:
`fridge/<32-char-secret>`. Knowing the key IS the authorization, because RTDB
rules have nowhere to receive a credential as a parameter. `auth != null` rides
alongside, satisfied by a silent **anonymous** session (`ensureSession()` in
`src/firebase.js`) — the one kind a kiosk can get, with no popup and nothing to
lapse. The anonymous session grants nothing on its own; the key is still what
picks the fridge.

`/fridge` is therefore the only route besides `/login` with
`requiresLogin: false`. That is not a hole: without a valid key it renders its
own loud NOT-CONNECTED screen and reads nothing.

**THE KEY MUST STAY IN THE URL.** Perishable stripped it after storing it, for
tidiness, and on 2026-08-26 both devices lost their storage and neither could
get back in. `adoptFridgeKey` leaves it in the address bar and puts it BACK
when a load arrives without it — and, because this app routes on the hash, it
must preserve `location.hash` too. The kiosk URL is `/?k=<key>#/fridge`;
rebuilding it as `pathname?query` drops `#/fridge` and lands the tablet on Home.

The tablet is a member of no hat, so it can **never** read
`<hat>/grocery-catalog`. Hence `fridge/<key>/templates`: a projection of the
catalog's shelf lives, published by the signed-in app — the same arrangement as
the Magic Mirror feed, for the same reason.

### A wrong key must be loud, and the wall pairs by code

Two rules, both learned on 2026-09-11 when Matt typed the kiosk URL into the
tablet by hand and got one character wrong.

**A well-formed key that names no fridge is an error, not an empty fridge.**
The rules grant any 32+ character key a read of its own node, so a typo
subscribes successfully to nothing and the wall shows an empty fridge with no
hint why. `fridge/subscribe` now takes `{ key, verify }`; a key that arrived by
URL or storage is verified (templates or timers must exist — every real fridge
has templates) and reported as `unknown`, which the screen says out loud. The
hat's own pointer is never verified: it came from the database, not a keyboard.

**Nobody types the key on the tablet.** The not-connected screen shows a
six-digit code and listens at `pairings/<code>`; the phone's "Pair a wall
display" writes `{ key, createdAt }` there; the tablet adopts the key, deletes
the pairing, and reloads with `?k=` in its URL as before (`urlWithKey` keeps
the `view=wall` pin and the `#/fridge` hash). Rules: an anonymous session may
read a pairing and may only write null; creating one needs a real account.
`src/utils/fridge/pairing.js`. From the CLI, the phone's half is
`firebase database:set /pairings/<code> '{"key":"<key>","createdAt":<ms>}'`.

**Fully Kiosk's start URL still has to be right.** A pairing fixes THIS load;
the next kiosk restart reloads the start URL, and a valid-looking key in the
URL wins over the stored one. If the wall keeps asking to pair after restarts,
fix the one character in Fully's settings.

### The wall is an eat-soon board (2026-10-11)

Matt: the timers "just sit there expired" and the wall had "gotten out of
hand" — 53 cards, 17 past date (13 of them kept alive by a talk-through
`seenAt` that never moved the date), plus frozen patties and mustard months
out. Now:

- **The wall shows `wallTimers`**: perishables going off within 5 days,
  soonest first, at most 8. Everything stays tracked; the phone and the
  shopping list still read all of it. Fridge.vue ticks `wallNow` every 5
  minutes so a card arrives as it comes into range.
- **Mentioned while past date = a fresh 3-day countdown** (`SEEN_GRACE_DAYS`
  in talkReview.js), not just `seenAt`. Unmentioned next time, it goes.
- **A receipt never buries fresh food under an old date** (`topUpPlan`).
- The card's own controls were already the resolve step: × is "gone",
  double-tap gives +1 day / +1 week. Look unchanged, per the standing rule.
- Matt said NO to putting meals on the wall: they live on the Magic Mirror.
  (The scheduled meals, that is. Today's idea, below, is the one exception and
  he asked for it.)

### Today's idea (2026-11-09, on since 1.38.0)

Carrie's idea, Matt's rules: the wall shows **one** meal suggestion a day,
quietly, made **only from food the tally says is in the house**. A comfortable
spice rack, salt, pepper and water are assumed; oil, butter, flour and the like
are NOT (they have to be in the tally). **No photos, generated or otherwise**:
Matt said no twice. It has to look good with type and colour alone.

**It is on by default** since Matt's yes on 2026-11-09 (`IDEA_ON_BY_DEFAULT`
in `utils/fridge/idea.js`). `?idea=0` turns it off for that device and sticks
(localStorage `fridge.idea`); `?idea=1` turns it back on. With it off the wall
is exactly the eat-soon board.

**The wall tablet hangs in PORTRAIT** (Matt, 2026-11-09), roughly 800 × 1280.
Both `IdeaPoster` and `IdeaWall` carry an `@media (orientation: portrait)`
block and that is the layout that matters; landscape is kept working for a
laptop. Check any change to the wall at 800 × 1280 first.

- **The day** turns over at 4am Eastern (`ideaDay`, written twice: the Lambda's
  `aws-lambda/idea.js` and the app's `store/fridge/idea.js`; a test checks they
  agree hour by hour). One idea per fridge per day, kept at
  `fridge/<key>/ideas/<YYYY-MM-DD>`, pruned after 30 days. Yesterday's stays up
  until today's arrives.
- **Who asks:** Fridge.vue (`askForIdea`, on load and on the 5-minute tick) for
  wall and phone alike, through the store's `ensureIdea`. The scan Lambda
  writes it: `kind: 'idea'` on the same submit/poll endpoint, with the tally
  (title, packages, days left) and the last fortnight's names so it doesn't
  repeat itself.
- **The house rule is checked in code, not trusted** (`checkIdea`): every
  ingredient marked `house` must name a row of the tally, at least two of them,
  and no step may mention a staple (oil, butter, flour...) that isn't an
  ingredient. One retry with the reasons; after that it's "no idea today" and
  the wall stays the eat-soon board.
- **Spending is capped on the server:** a marker in the jobs bucket
  (`jobs/idea-<hash of key>-<day>.json`) makes simultaneous askers share one
  job and stops at `MAX_TRIES_PER_DAY` (3) with a 429. Measured 2026-11-09:
  about 3,300 tokens in, 1,800 out, 24 seconds, **about 6 cents an idea**
  (so about $2 a month) on the Lambda's own key.
- **The wall** (`IdeaWall` > `IdeaPoster`): the dish name huge, one line about
  it, the minutes on the day's flat swatch (`swatchFor(day)`), and what it
  uses, with food about to go off underlined. Tap for the recipe (type shrinks
  itself to fit, `fitHow`; nothing scrolls on the wall). The open recipe takes
  the whole screen: the poster emits `how` and the wall hides the strip. The bottom strip is
  "Eat soon"; tapping it opens the timers grid unchanged, with a way back, and
  it returns by itself after 3 minutes. No animation: it's a wall.
- **The phone** gets `IdeaCard` under the buttons, closed until tapped.
- **It leaves the week's meals alone** (2026-11-13). The wall can't read the
  schedule, so the signed-in app publishes `fridge/<key>/spokenFor`: per
  day, today and the next six (`SPOKEN_FOR_DAYS`), the foods and PACKAGES the
  scheduled meals need (`aggregateMealIngredients`, then `packageSize`; none
  set = one whole package). Foods only, no meal names. `ensureIdea` takes
  them off the tally (`tallyLessSpokenFor`): wholly spoken for drops out,
  partly goes with the spare. Days before today are ignored, so a stale
  publish frees food on its own. Republished from every meals / drawnMeals /
  catalog / fridge-pointer snapshot (`publishSpokenFor`, writes only on a
  change). `store/fridge/spokenFor.js`, `tests/unit/fridge/spokenFor.spec.js`,
  `tests/e2e/spoken-for.spec.js` (run that one with `--workers=1` beside the
  other schedule specs: they share the tester's hat).
- **Deploying the Lambda now means two files**: `perishable-vision.js` and
  `idea.js` both go in the zip.
- Local look: emulators + `yarn serve`, seed a fridge and an idea, open
  `/?k=<key>&view=wall&idea=1#/fridge`.

### Two copies of a shelf life, and how they stay honest

The catalog is authoritative. Templates are the wall-readable cache. But the
wall also WRITES — a scan teaches a shelf life — so it is a two-way sync, and
`src/store/fridge/reconcile.js` is the merge.

A two-way sync needs a base to tell "they changed it" from "we changed it".
That is **`shelfLifeSyncedDays`** on the catalog entry: the value both sides
last agreed on. Each side's edit is then attributable alone, and only a genuine
simultaneous edit is a conflict. When both moved, **the fridge wins** — someone
stood in the kitchen and confirmed a real date — and it is logged rather than
swallowed.

`reconcileCatalog` runs only for a signed-in client, and only once BOTH
subscriptions have landed. Either can arrive second, and reconciling against a
half-loaded catalog reads every food as new.

### The food record

One record. `shelfLifeDays` sits beside `defaultUnits`, `defaultAisle`,
`staple` and the rest. **`fridgeOnly: true`** marks a food that lives in the
fridge but is never shopped for — `Leftover pizza`, `Leftover chinese`.

That flag is inferred ONLY from a "leftover" prefix. The tempting rule — "any
template with no catalog entry is fridge-only" — would have hidden Grapes,
Potatoes, Watermelon, English muffins and nine other ordinary groceries.
Wrongly hiding something from the shopping list is the expensive direction,
which is the same reasoning that makes every uncertain staple resolve to "on
the list".

### Styling is scoped, and must stay that way

Perishable owned its whole page and styled `body` and `*` from an unscoped
sheet. Here the body-level rules hang off a **`fridge-active`** class that
`Fridge.vue`'s mounted/beforeUnmount add and remove, and everything else nests
under `.fridge-app`. It all rides in the lazy-loaded fridge chunk, so no other
screen pays for it. Break the scoping and every meal-hat screen turns black and
starts fighting Bootstrap's reboot.

### Putting a meal on the schedule by hand

Bug report (2026-08-31, Carrie): *"I'd like to be able to manually enter a
meal."* The schedule could reorder and delete; the only way to get anything
ONTO it was the draw — so there was no way to say "chili on Thursday", and no
way to record a night the hat has no opinion about.

`scheduleMeal` writes one of two shapes, in the same atomic `update()` as
`applyDraw`:

- **a meal from the hat** — `{ mealId }`, and the meal's `drawnDates` gains the
  date exactly as a draw would, so `mealWeight` keeps counting it. A meal you
  placed and ate yesterday must not come straight back up.
- **a one-off** — `{ name, manual: true }` and NO `mealId`. Nothing is added to
  the hat: "we're getting pizza" is not a meal you want drawn later. It brings
  no ingredients, and `aggregateMealIngredients` already skips a drawn row
  whose meal it cannot resolve, so the shopping list is untouched.

**Moving a row must carry the whole row.** Dragging on the schedule swaps
everything but the id and date (`swapScheduleRows`). It used to rewrite both
rows as `{ id, mealId, assignedDate }`, so a dragged one-off lost its name
and vanished, and a Learn to Cook lesson night lost the `lesson` marker and
`ingredients` that app writes on it.

**Both readers of a drawn row must fall back to its own `name`.** The schedule's
`drawnMeals` computed and `buildMirrorFeed` each drop a row they cannot resolve
to a hat meal — correct for a meal deleted out of the hat, catastrophic for a
one-off, which would simply never appear. Anything new that joins `mealId` to a
meal needs the same fallback.

### Checking a meal off

"Made it" on a schedule row opens a sheet, and the sheet is the point: cooking a
meal can CLEAR timers, and clearing is the one thing this app will not do
quietly. The plan shown is literally the plan applied (`planMealConsumption` is
pure and returns it), so what you agreed to and what happens cannot drift.

**`packageSize` is the bridge, and it exists because the units do not line up.**
A meal ingredient is `{ groceryItemId, quantity }` with no unit of its own, and
across real meals those quantities are not one kind of thing:

    1  Ziti          (Pound)  package count
    2  Mozzarella    (cups)   recipe measure
    13 Ricotta       (Oz)     recipe measure
    28 Tomato Sauce  (can)    28 OUNCES, mislabelled as cans
    24 Cottage cheese ()      no unit at all

So a timer cannot just hold "quantity" and have meals subtract from it — buying
one can of tomato sauce and subtracting 28 would clear a can that was exactly
right. `packageSize` says how much of a food comes in one package, in whatever
unit that food's recipes already use (Tomato Sauce 28, Mozzarella 4, Ricotta
15, a Box of orzo 1). Timers then hold PACKAGES, and every comparison happens
inside one food's own unit. No meal had to be re-recorded.

Unknown `packageSize` assumes one whole package and **says so in the sheet**. A
guess that clears a timer has to be visible before it happens.

Two rules carried over from the scan flow: a food with no timer is reported and
never acted on (no record ≠ you are out of it), and wanting more than the fridge
holds clamps at zero and reports the shortfall rather than going negative.

Confirming also writes `lastCooked`, which `mealWeight` prefers over the drawn
date. Being drawn is a plan; being cooked is what happened. A meal drawn and
then skipped used to count as recent anyway, so the meals most often skipped
were the ones the hat kept skipping. Meals with no `lastCooked` fall back to the
drawn dates and behave exactly as before.

**The row is stamped too** (1.41.0, 2026-11-23). The same atomic `update()`
writes `cookedOn` on the schedule row (`cookedUpdates` in `schedule.js`), and
the schedule shows a cooked night with a small green check and muted name;
tapped, it says "Made it Sat" where the button was, so a second tick cannot
take the meal's food out of the fridge twice. Unstamped past rows look as they
always did — nothing nags. The date is the ROW's night once it has come
(`cookedDateFor`), not the day of the tick, and `lastCooked` only moves
forward. A one-off is stamped but writes no meal: its stand-in's id is the
row id, and `meals/<that>` would be a phantom meal. `cookedOn` travels with
the meal on a drag (`swapScheduleRows` carries every field). Enjoy Cooking
does not stamp lesson nights yet. `tests/e2e/made-it-stamp.spec.js`.

### Names are the join, and they were broken

`planMealConsumption` matches a timer to a catalog entry by **exact name**
(lowercased and trimmed, nothing fuzzier). `reconcileShelfLives` uses the same
equality to decide whether a template names a food the catalog already knows.
So a food spelled two ways is not a cosmetic problem — it is a silently
severed join, and both sides fail quietly.

It happened twice, in mirror-image forms, and both were repaired on 2026-08-30:

- **A template naming nothing.** `migrate-fridge.mjs` used its `RESOLVED` map
  to push each template's shelf life onto the right catalog entry but never
  renamed the template, so the fridge said `Mozzarella Cheese` where the catalog
  said `Mozzarella`. Twelve of them. Only 15 of the 53 groceries the meals use
  could be matched to a timer at all, and the next signed-in visit to `/fridge`
  would have invented twelve duplicate catalog foods.
  `scripts/align-fridge-names.mjs`.
- **Two catalog entries for one food.** `Parmesean` (5 meals) beside
  `Parmesan Cheese` (1 meal), and `Sliced Cheese` beside a
  `fridge-american-cheese-slices` that the migration invented and no meal used.
  `scripts/merge-duplicate-groceries.mjs`.

If a timer looks right on the wall but "Made it" declines to touch it, this is
the first thing to check — compare the timer's title against the catalog name,
not against what the food is called out loud.

### Every grocery needs a packageSize

`consume.js` explains the mechanism; what the comment cannot say is that for a
long time **no entry had one** — 0 of 112 — so every meal assumed one whole
package and a recipe calling for `1 Bottle` of olive oil cleared the olive oil
timer. Filled in on 2026-08-30 from Matt's numbers
(`scripts/set-package-sizes.mjs`, which records the arithmetic per row).

He gives these as **uses per purchase**, which is the natural way to think about
it and is NOT what the field holds. `packageSize` is in the recipe's own unit:

    packageSize = uses per purchase x what one recipe asks for

Olive oil is 25 either way, because the recipe asks for 1 Bottle. Basil is not:
30 uses of 2 tbsp is a 60 tbsp jar. Ask for uses, then convert, and show the
conversion — a wrong number should be visibly wrong.

Err large. Too big means a timer survives a meal that should have cleared it,
which costs a glance; too small deletes a timer on food that is still there.

**A new grocery ships with no packageSize**, so anything added since needs one
before it consumes correctly. Two places set it: "One package contains" in
the shopping list's pencil editor, and (2026-10-30) a field under any guessed
row in the "Made it" sheet, which saves only `packageSize` on the food and
re-plans as the number is typed — so each meal cooked fills in what it found
missing, at the moment the guess is on screen.

### Starting the fridge over

`scripts/reset-fridge.mjs` clears every timer so the house can be
re-photographed from scratch. **Timers only** — templates and the catalog's
shelf lives are the accumulated knowledge, and they are what makes the re-scan
fast: a template match arrives with its duration filled in, so re-photographing
is a few taps rather than forty manual answers.

All four scripts here are dry by default, take `--apply`, and write a
timestamped backup into `backups/` (gitignored) BEFORE they delete anything.
`reset-fridge` prints the `firebase database:set` line that puts it all back.

### Saying what's in the house, instead of photographing it

Matt, 2026-09-20: *"What we built for that previously was a thing where I take
a photo and then you interpret the photo. I don't really trust that."* So the
way food gets into the fridge is now a **talk-through**: he opens the fridge,
the freezer and the cupboards and says what he sees, into a text box, and the
whole dump is read at once.

`TalkFlow.vue` → `store/fridge/talkReview.js` (pure) → `fridge/applyTalk`.

**It is typing, not recording, and that was the call.** The obvious build is a
record button and a transcription service. The mic on the iOS keyboard is
Apple's own dictation: more accurate on food names than anything we would send
audio to, free per use, and no new infrastructure. The cost is that iOS stops
dictating after a pause, so a long ramble means tapping the mic again — which
is why the box is a real editable textarea and why **the draft is saved on
every keystroke** (`utils/fridge/talkDraft.js`). Losing four minutes of talking
to a backgrounded tab would end the feature.

**The absence rule INVERTS here, and only here.** Everywhere else in this app a
thing missing from a photo is a suggestion, and those rows arrive unchecked,
because a camera cannot see behind the milk. A spoken inventory is a deliberate
enumeration by the one person who can open the drawer, so Matt's call was:
*"We should assume that if I don't list it, then it isn't there."* Unmentioned
timers arrive **checked for removal**. They are all still shown, with how long
is left and how recently they were added, and it is one confirm — the plan
shown is the plan applied — but the default is flipped on purpose.

**"We're out of milk" must never become a milk timer.** A stream-of-
consciousness dump is full of absences and self-corrections ("there's milk — no
wait, that's gone"). The schema has a separate `outOf` array, the prompt says
in as many words that getting this backwards is the one unacceptable error, and
`buildTalkReview` lets `outOf` beat a passing mention of the same food. Tested
both directions.

**A match does NOT restart the timer.** Seeing food again says nothing about how
fresh it is; restarting on every talk-through would keep a dying carton of milk
alive forever. **But a spoken COUNT does update it** (2026-09-28): "two packages
of mozzarella" against a one-package timer used to leave it at one, and a
pizza's 3 cups against one 2-cup bag kept mozzarella on the list. Only a number
he actually said, and only for a food with a single timer (`recount` in
`talkPayload`).

**A new food arrives with the estimate filled in** rather than stopping for
input, which is a deliberate departure from the scan flow's "every new food
stops for your input". That rule was written where a printed date and a guess
were both on offer and choosing silently would have hidden the difference. Here
there is only ever an estimate, and forty of them in one sitting is data entry,
not review. The number is shown, labelled `estimate`, and editable on the row.

**The condition he describes is the most valuable thing in the transcript and
no photo could ever provide it.** "The lettuce is starting to go" comes back as
2 days, not 10. The prompt asks for it explicitly.

### Every talk-through is kept, and can be corrected (2026-11-01)

Matt: it *"seems to miss the same things, and strange things get missed and
I'm not sure why"*. Nothing was kept — the draft was cleared on apply and the
reader's answer dropped — so a miss could not be traced to the READER (never
heard it) or to MEAL HAT (heard it, and the name match lost it).

`store/fridge/talkRuns.js` (pure, `tests/unit/fridge/talkRuns.spec.js`,
`tests/e2e/talk-run-review.spec.js`). Each run goes to `<hat>/talk-runs/<id>`:
his words, the reader's raw answer, and the report. "Look over the last
read-through" on the fridge screen reopens the newest; every row quotes what
he said, and "What I said" shows the whole text.

Corrections go to `<hat>/talk-lessons/<id>`, and the newest 30, as short
sentences, ride along with every read-through as `lessons` (the Lambda caps
them at 40 x 400 characters and tells the model they describe PAST
transcripts, never what is in the house today). "Not right" on an Added row
also takes that card off; anything he types there, or in "Did it miss
something?", is read straight away and applied as **additions only**
(`correctionReview`): a correction is not a walk round the kitchen, so
nothing goes for being unmentioned — only for "we're out of".

`yarn talk-runs` (`--last`, `--run <id>`, `--lessons`) reads them via the
Firebase CLI. Its "LOST BY MEAL HAT" column is the reader's items that never
reached the report — a matching bug, not a hearing one. Repeat misses belong
in `buildTranscriptPrompt`, not in an ever-growing lesson list.

### The reader says which card (2026-11-15)

Matt: "it feels like you're already interpreting my text... this handoff maybe
isn't necessary." Meal Hat used to match the reader's NAMES to the fridge cards
by spelling, and "Teriyaki Baked Tofu" never found the receipt's "Baked Tofu
(Teriyaki)": a second card, and the first one counted as gone. Now the
transcript request carries `cards` (`cardsForReader`: id + title, max 400) and
the reader answers `cardIds` on every item and outOf. `buildTalkReview` takes
its word: a mention lands on the cards it names (the card's title becomes the
row's name), a card no mention claims is unmentioned, and an id it invented is
ignored. Names (`foodName.js`, a word-set match) are only the fallback. Replayed
on the real run: 105 of 106 items claimed a card, none invented, and it paired
up duplicate cards ("Larabars" + "Lara Bars") on its own, which the count then
folds onto one card.

### The reader works out the whole pantry (2026-11-30, 1.42.0)

Matt, after a read-through he corrected 25 times: "I want Claude to get my
transcript, my current fridge, and whatever other context ... and really
think about each item ... I'm afraid that our tooling has been built in such
a way that it is making things harder. I just want Claude to work it out."

So the main read-through no longer returns mentions for Meal Hat to
interpret. The request carries `inventory` (`planInventory`: every card with
its count, days left, age, pantry flag, regular flag), `catalog`
(`planCatalog`: names + pieces to a package), `lessons`, `skips`
(`skipsFromRuns`: foods earlier runs removed and he put back) and `today`.
The Lambda's `readPlan` (Opus 5.5, `PLAN_SCHEMA`) answers with a verdict
and a reason for EVERY card - `here` (with a count in packages, fractions
allowed), `out`, `gone`, `untouched`, `duplicate` - plus the new foods and
two sentences on how it read the walk. `store/fridge/talkPlan.js`
(`buildPlanReview`) turns that into the same review `talkPayload` applies.

**"If I don't list it, it isn't there" is retired for the main read-through.**
It removed 52 cards on 2026-11-30; he had not walked past the cereal or the
baking shelf. An unmentioned card is now the reader's judgement: gone if he
went through where it lives and would have named it, untouched if he did not
look there. Untouched cards stay and are listed under "Left alone" with a
"Gone" button. `keepUnmentioned`, `asCatalogName`, `inPackages` and the name
matching play no part in a plan; they remain for the old reader, which still
serves the "Did it miss something?" box (a request with `cards` or neither)
and any phone on an older build.

**What is not taken on trust:** a card with no verdict stays; a duplicate of
a missing or departing card stays; a "new" food that already has a card is
a sighting of that card. `tests/unit/fridge/talkPlan.spec.js`,
`tests/e2e/talk-plan-report.spec.js`.

**Check a prompt change by replay:** `npx vite-node scripts/talk-replay.mjs
[--run <id>]` rebuilds the fridge as it stood before a kept run, sends it
through the live Lambda's worker path, and prints the verdicts against what
he put back by hand. One Opus read, about two minutes. First replay of the
Nov 30 run: 4 wrong removals where there had been 25, fractions right
(milk 0.75, half a can 0.5), "chila" read as his Cholula, "a box of pepper"
not bell peppers.

### Three more judgements handed to the reader (2026-11-30, 1.43.0)

Matt, once the read-through worked: "this sort of thoughtful interpretation
seems like it could be useful in other places in the app." He picked four.
`aws-lambda/pantry.js` holds three as `pantry` jobs (`kind: list | tidy |
sizes`); the receipt is in `perishable-vision.js`. Deploy the Lambda with
`bash scripts/deploy-scan-lambda.sh` (every `aws-lambda/*.js` goes in).

**1. The shopping list is checked against the fridge by the reader**
(`store/listJudgement.js`, `refreshListJudgement` in the store). The stored
list is still worked out on open by `shoppingPlan.js`, at once and for free.
Then, a few seconds later, the rows, the upcoming meals and every fridge card
go to the `list` job, which answers have / short / need for every row, how
many packages to buy and the sum in a sentence. `partitionStaples` takes the
verdict in place of `rowCoverage`'s exact-name match and package arithmetic.
- It only decides the section and the words. No row is added or deleted.
- It is used only while CURRENT: it carries the `basis` it was made from
  (rows, cards, the day). Anything else falls back to the rules until the
  next one lands (about 45 seconds).
- Ticking a row is not in the basis, so shopping never asks. Kept at
  `<hat>/list-judgement`, so a second phone reads it instead of asking.
- `runningLow` rows are not judged: the plan put them on because the house
  is nearly out, and the fridge holding some is why.
- Cards carrying the three-day placeholder date (`seenAt`) are sent as "seen
  on <day>, no date on file". Sent as "2 days left", three cans of tomato
  sauce were judged gone before Saturday's pasta.
- `npx vite-node scripts/list-judgement.mjs` judges the live list and prints
  it beside what the rules say. The e2e spec stands in for the reader with a
  route; other specs never ask (`e2e.listJudgement` in localStorage).

**2. The receipt is read with the fridge in view.** The photo request carries
`inventory` and `catalog`; each item comes back with `cardId` (the card it
tops up) and `why`. `buildReviewItem` takes the card's name, `confirmPayload`
carries the id, `addOrTopUpTimer` tops up THAT card. No `inventory` (an older
build) reads as before. `scripts/receipt-replay.mjs <photo>` reads a photo
against the live fridge without writing.

**3. Tidying the fridge.** `scripts/pantry-tidy.mjs` (dry; `--apply` backs up
first): folds two cards for one food, renames a card to the catalog's name
for the same food. Run 2026-11-30: 3 folded, 5 renamed ("Baked Tofu
(Teriyaki)" -> "Teriyaki Baked Tofu", "Celery Hearts" -> "Celery"). The
read-through folds duplicates as it goes; it does not rename yet.

**4. Package sizes.** `scripts/pantry-sizes.mjs` (dry; `--apply` fills only
what is missing; `--changes [ids]` applies a correction; `--labels` also the
unit label). 42 of 53 meal foods were fine and one was missing (Thin bread,
20 slices). Its other suggestions were unit LABELS ("Bottle" -> "serving" for
oil). Not applied: `defaultUnits` is also what the list prints.

### Pantry stores are tracked, and kept off the wall

*"We don't need to list that I have a can of beans that's gonna last for years
— it should just list the things that actually are going to go bad."*

A talk-through picks up the whole kitchen, and all of it matters to the
shopping list: saying "we've got rice" is exactly the kind of thing that should
stop rice being bought. But a wall display glanced at from across the room
stops working the moment it is ninety rows of flour and tinned tomatoes.

So a timer can carry **`shelfStable: true`**, and the screens read
`fridge/displayTimers` (which filters it out) while everything that decides
what to buy — `onHandUntil`, the coverage math, cooking a meal — keeps reading
`allTimers` and sees the whole house.

The line is a **year** (`PANTRY_THRESHOLD_DAYS`), not the six months that first
suggested itself: his own wall already carries frozen spinach, frozen mixed
vegetables and mustard at four to eight months and he wants them there. **A
household template always wins** — a template exists because somebody taught
this app that this food goes off and how fast, which beats any general
knowledge about the food.

Pantry rows deliberately teach **no template**, or the next hand-typed tin of
beans would arrive on the wall with a two-year countdown.

### The fridge speaks for every food now, not just staples

`store/fridge/inHouse.js`, and it closed a gap worth knowing about.

The fridge could already take a row off the shopping list — but only for a food
flagged `staple`, and exactly **2 of the 126 groceries were**. On the real list
of 2026-09-20, seven rows (Cheddar, American Cheese Slices, Hamburger Buns,
Garlic, Sandwich Bread, Tortellini, Lettuce) sat there asking to be bought
while live timers for all seven sat in the fridge. The inventory existed and the
list ignored it. A staple was never the right gate: "do I already have this?"
is the same question for olive oil and for lettuce.

`rowCoverage` answers it in **quantities**, via the same `packageSize` bridge
`consume.js` uses — a timer holds packages, a row asks in recipe units. 10
slices of bread against a 20-slice loaf is covered. **3 cups of cheddar against
one 2-cup block is NOT**, and that row stays on the list carrying
`partlyOnHand` so it can say "you have some — 1 package, not enough". Suppressing
a partly-covered row is the one mistake that leaves a meal short.

**A partly-covered row asks for the SHORTFALL** (2026-10-18): the amount on the
right is "1 more package", and the note under the name shows the sum ("you
have 2 packages (4 cups), meals need 5 cups"). It used to show the meals' whole
amount, and Matt read two counted bags of mozzarella as two bags the app had
missed, week after week. When a food keeps landing on the list despite being
counted, check its `packageSize` first: Mozzarella's 2 cups was a guess, and
his bags are a pound (4 cups, set live 2026-10-19).

The direction rule is unchanged: the fridge may only ever say YOU HAVE IT. No
timer means nobody has described that food, not that you are out of it, and an
**expired timer does not suppress** — it argues for buying more.

**Unless a talk-through has mentioned it since** (2026-09-28). One read-through
mentioned seven foods whose timers had already run out (cheddar, hot dog buns,
hamburger buns, cottage cheese...), and every one of them stayed on the list.
A match still does not restart the timer, so the wall still shows it past
date. But the talk-through stamps `seenAt`, and `liveTimersFor` counts a timer
seen after it expired. The next talk-through that leaves it out removes it.
The talk-through's report also has a "Your shopping list" block that shows what
the list made of each food he mentioned. It uses the same partition the list
itself runs, so the two cannot disagree.

Everything the partition attaches to a row (`onHand`, `packagesOnHand`,
`partlyOnHand`, `stapleDue`…) is derived at read time and **stripped before any
write**. Persisting it would freeze one moment's answer into the row.

### Names are the join TWICE, so send both vocabularies

`store/fridge/vocabulary.js`. The scan flow only ever sent the fridge's
templates as `knownFoods`, which is right for shelf lives and wrong for
shopping: a template match decides a *duration*, a CATALOG match decides whether
a shopping row can come *off the list*.

The first real transcript proved it. A spoken "box of rotini" came back as
"Rotini Pasta" — a perfectly good name matching nothing, while the catalog calls
it "Rotini or Farfalle" and had it on that week's list. Pantry stores are worse:
they have no templates at all. Sending the catalog names too fixed it in one
run.

Order matters because the list is capped at 200: **what is on the shopping list
first**, then templates, then the rest of the catalog. One bad name (empty, or
over 60 characters) is dropped rather than 400ing the whole list.

### An unscoped rule captures whatever its layout comes to contain

`Fridge.vue`'s styles are deliberately unscoped and nested under `.fridge-app`
(a lazy chunk, so nothing else pays for them). The moment the house `Header`
moved INSIDE the fridge, that rule set started capturing the header's own
elements — and `.build-stamp` exists in both.

The result was worse than a cosmetic clash. The two rules between them set ALL
FOUR offsets on a `position: fixed` element — `top: 1px` and `right: 3px` from
the header, `bottom: -4px` and `left: 0` from the fridge — and **a fixed box
with all four offsets stretches**. The header's build stamp became an invisible
497x848 overlay across the whole page, swallowing every tap. What Matt saw was
one symptom of it: *"tapping the logo in the top right... here it seems to just
reload the page"* — his tap was landing on a screen-sized build stamp, and
tapping a build stamp reloads the app.

The fridge's own stamp is `.wall-stamp` now (it is wall-only anyway).
`tests/unit/fridge/styles-do-not-leak.spec.js` fails if the unscoped block ever
shares a class name with `Header.vue` again, and checks every other fridge
stylesheet is still `scoped`.

### 100vh is the wrong height on iOS

`100vh` is the LARGE viewport — the height the page would have if the browser
toolbars were hidden. A bottom-aligned sheet measured against it hangs below
what can actually be seen, and its last rows are unreachable even by scrolling.
On Matt's 402x633 Safari viewport that was about 100px of sheet below the fold:
*"the bottom edge is getting cut off... we need to figure out how to make sure
that doesn't happen across all these screens."*

Every full-height rule in the fridge now reads

    height: 100vh;
    height: 100dvh;

and the same spec fails if a `100vh` is ever added without the `dvh` line under
it. Note this is invisible in desktop Chrome, where the two are equal — it can
only be reproduced on a phone with browser chrome showing, which is why the
guard is a source scan rather than a rendering test.

### The fridge looks like meal-hat on a phone, and like Perishable on the wall

Matt, 2026-09-20: *"Bring the fridge into meal hat, incorporate it into the
design of the main site."*

The black full-bleed page was going on for BOTH surfaces — a hangover from
Perishable owning the whole screen — which is exactly why the fridge "felt like
a separate thing". `body.fridge-active` is now added only in wall mode, and the
root carries `.wall` or `.phone`.

On a phone it is an ordinary meal-hat screen: the house `Header`, Mulish,
white, Bootstrap buttons in the app's palette. That header is also the answer
to "no easy way to get back" — tapping the icon goes home. **It renders only
when signed in**, and that condition is load-bearing: this same component is
what the wall tablet shows if it ever reports under 900px, and the tablet is a
member of no hat.

**The sheets are shared, so they are themed by TOKEN, not forked.** The wall
opens add-by-hand and the change log; the phone opens all four. They used to
hard-code Perishable's palette, so bringing the phone into meal-hat's design
would have meant maintaining two copies of every sheet. Instead `.fridge-app`
declares `--fr-surface`, `--fr-text`, `--fr-muted`, `--fr-line`, `--fr-accent`
and the rest, and redefines them under `&.phone`. A sheet says
`var(--fr-surface)` and comes out black on the wall and white on the phone
knowing nothing about which it is in. The wall's values reproduce exactly what
it looked like before — writing them down is what makes the standing "don't
change the wall" rule cheap to keep.

`CountdownTimer` and `AddTimerButton` are wall-only and keep the dark palette
outright.

### Today's meal belongs on today's shopping list

`aggregateMealIngredients` filtered `new Date(assignedDate) >= today`, and a
bare `YYYY-MM-DD` parses as **UTC midnight** — 8pm the previous day in Matt's
timezone. So a meal drawn for TODAY sorted before local midnight and its
ingredients silently never reached the shopping list. Every day, all year.

He found it by noticing an absence, which is the hardest kind: *"I didn't say
that we have sausage but it isn't on the shopping list."* Sausage Pasta was
drawn for that very day; sausage, penne and tomato sauce were missing.

**This is the third time this exact trap has been paid for in this repo.**
`formatDate` carried a comment warning about it, `nextMeal` didn't and shipped
a bug, the fix landed in `schedule.js` as `nextMealId` — and this function,
in a different file, never got it. Dates are compared as ISO strings here now:
they sort chronologically and involve no parsing at all. **Anything that
compares an `assignedDate` should do the same; reach for `toISODate`.**

Worth knowing separately: the shopping list is a STORED node, regenerated only
on a draw or a schedule edit. Fixing a derivation bug does not repair a list
already written — `scripts/add-missing-meal-rows.mjs` did that, and its own
lesson is in its header (a PURCHASED row still counts as covering a grocery;
skipping them would have sent him back round the shop for six things already
in the trolley).

### Leaving the app mid-scan is safe

Matt, 2026-09-20, after his first real read-through: *"Is it safe for me to
leave the app and do other things while it's thinking?"* It was not, and two
separate things were wrong.

**The answer was only ever collected by the page that asked for it.** A scan's
result lands in S3; close the tab — or let iOS discard a backgrounded web
view, which it does freely — and the model has done the work, been paid for,
and nobody picks the answer up. Nothing applied, nothing said so. Fixed by
`utils/fridge/pendingJob.js`: the job id is written to storage the instant it
is submitted, and both flows look for one on mount. **Coming back to the app IS
the recovery**, and it usually resolves in one poll because the answer has been
waiting.

**And the poll gave up after four minutes of WALL CLOCK.** Lock a phone for
five minutes and the first check after unlocking fails a deadline that expired
while nothing was running — reporting a job that finished in twenty seconds as
broken. It counts POLLS now (`MAX_POLLS`). A frozen tab is not polling, so a
frozen tab must not run down a clock.

`utils/fridge/notify.js` fires a local notification when a run finishes while
the page is hidden. That is all it is: a page that is still alive telling him
it is done. It is not web push and cannot cover a discarded page — what covers
that is the resume above, which is why the two shipped together.

### One timer per food, carrying a count

His first read-through put **41 duplicate cards** on the wall: *"I see four
entries for hot dogs. I see five entries for hot dog buns. I see three entries
for pesto."* 120 timers for 79 foods.

My bug, and one I had written a confident comment defending: `talkPayload`
emitted one timer PER PACKAGE, reasoning that a timer had always meant one
physical thing. The data model never wanted that — `consume.js` decrements
`timer.quantity` and `packagesOnHand` sums it, so a single timer holding six is
understood everywhere it matters. Six identical cards bought nothing and cost
the wall the one thing it is for.

`quantity` is left OFF at one, because a bare timer has always meant one and
writing `quantity: 1` everywhere would say nothing while making every older
record look different. `scripts/collapse-duplicate-timers.mjs` repaired the
data.

### A "forget this" script is not idempotent, and must be emptied after it runs

`scripts/reset-drifted-templates.mjs` held a list of templates to delete. It
ran, and hours later Matt's read-through re-created all three from real
sightings — Cheddar at 7 days instead of 74, which is exactly what forgetting
them was for. Running the script again at that point would have deleted the
good new values and restarted the cycle; its `DROP_TIMERS_FOR` list would have
deleted brand-new timers that merely shared a name.

A merge describes a state the data should be in and can be reapplied forever.
A reset describes a moment. So those lists are emptied once they have run, and
the record of what they did lives in git.

### There is no confirmation step, anywhere

Matt, 2026-09-20, after a first pass that only removed the duration pickers:
*"You're still saying that there's a confirmation screen. I don't even want a
confirmation screen. I want the receipt to just get interpreted, and I'm just
going to assume you got it right... I don't want any kind of checks."*

So both flows are now **read it, apply it, say what happened**. Submitting a
talk-through writes the timers and the removals in the same breath;
photographing a receipt adds the food before the sheet has finished animating.
Neither has a button that means "yes, go ahead".

**The screen that remains is a report, not a confirmation.** It lists what was
added, what was already there, what was removed and what could not be placed —
and it carries no decision. Being told what happened is not the same as being
asked to approve it, and he objected to the second, not the first.

**What makes this safe is the LOOP, not carefulness at the moment of writing.**
A talk-through happens every week and rebuilds the whole picture from scratch,
so a wrong removal costs one mention next time and a wrong add costs one
unmention. The change log records every write with its source. Nothing here is
precious: timers are derived data with a seven-day half-life.

Things that went with the confirmation step, and should not come back without
him asking: the per-row include checkbox, the rename field, the duration
pickers, the crop thumbnails and their zoom viewer, and the photo-reconcile
stage. The receipt's printed line survived, because it is the only way a
misexpanded abbreviation is ever catchable — but it is there to be noticed,
not approved.

### Nothing asks how long a food lasts

Matt, 2026-09-20: *"Don't confirm with me how long something should be in the
pantry or whatever the timers. Just make your best guess. If I modify a timer
on perishable, that should inform future guesses mostly. It shouldn't be seen
as a fact of how long something can last."*

Two instructions, both load-bearing, both in `store/fridge/shelfLife.js`.

**Never ask.** The old rule — "a NEW food always stops for input" — was right
when a printed use-by date and a model's guess were both on offer and choosing
silently would have hidden the difference. It is wrong as a standing rule: it
turns describing a kitchen into forty small decisions. Every path now returns a
number, and both review screens SHOW the guess with where it came from
("printed on the pack" / "what yours usually lasts" / "best guess") rather than
offering a picker. A wrong one is corrected on the wall — which is also how the
app learns.

**A correction is evidence, not truth.** A template holds a running `mean`, a
`count`, and an `anchor`. `foldObservation` averages a new sighting in rather
than overwriting; `guessDays` reads it back.

Three things in that module were got wrong first and are worth not repeating:

- **Clamping each observation against the current mean does not bound a
  runaway.** The mean rises, so the next clamp is looser. Twelve extensions
  still took 7-day bread to 57. The bound has to be fixed to something that
  does not move — hence `anchor`, set once from the model's estimate for the
  food and never updated.
- **Storing only the rounded mean stalls convergence.** Fold the whole-day
  value back in and each round throws away the sub-day progress: a 2-day belief
  fed twenty observations of 10 climbs to 8 and sticks there forever, because
  an increment of 0.22 rounds to nothing. `mean` is the precise value, `days`
  its whole-day face for the catalog sync and the displays.
- **The two directions are NOT symmetric, and blending them produces answers
  worse than either input.** The first version averaged household and model and
  clamped both ways: a carefully taught 240-day frozen spinach, against a model
  guessing 900, came out at 680 — nobody's number and nobody's food. A belief
  that is too LONG lets food rot behind a timer saying it is fine; one that is
  too SHORT costs a glance at something still good, and every other rule here
  errs early on purpose. So the household is simply believed, capped at
  `MAX_DRIFT_FACTOR` x the model and uncapped downward.

That cap is what makes the old drift unreachable without touching his data:
76-day bread against a model saying a week now produces a fortnight.

**Only a real signal teaches.** A printed use-by date, or a number somebody
typed on purpose, or a timer edited on the wall. A row that merely accepted the
standing guess carries `learn: false` — folding a guess back into the belief
that produced it is an echo, not evidence, and it would make the app more
confident purely by agreeing with itself. This is also why a receipt teaches
nothing: receipts carry no use-by dates, so every duration on one is a guess.
(It is the new form of the old "teach the full shelf life, not the shortened
remainder" protection.)

### The receipt is the SECOND input, not a convenience

Matt corrected me on this the same day, and he was right: *"The receipt
essentially adds more things to our pantry that weren't on the fridge list
because we didn't have them then. And it stops me from having to read through
everything I got from the grocery store."*

Both halves matter. The talk-through describes the house **before** the shop;
the receipt describes what came in **after** it, which by definition the
talk-through could not have seen. Two inputs, one inventory — and it saves a
second brain-dump at the kitchen counter.

**Which exposed a leak: the receipt used to DISCARD tinned and dry food.** The
prompt said to skip "canned goods, dry pasta and rice, unopened shelf-stable
items" along with the non-food. Fine when the fridge only tracked perishables;
a hole in the loop the moment the talk-through started tracking the pantry. He
buys rice, the receipt ignores it, next week's list asks for rice again.

Receipts now record **all food**, flagged `perishable` or not, and skip only
NON-food — paper goods, cleaning supplies, totals. Measured on a synthetic
receipt: 10 foods kept (5 of them pantry, correctly flagged), paper towels,
detergent and the totals correctly skipped.

`isPerishable` lives in `store/fridge/perishable.js` and is imported by BOTH
flows on purpose. If they disagreed, a bag of rice would be pantry when spoken
and perishable when bought, and the wall would fill up with whichever one was
wrong.

**Two presentation rules for a pantry row**, both learned by looking at one:
it gets no duration ladder (offering "3 days / 5 days / 2 weeks" for a 5lb bag
of rice is noise) and no backdating line ("104 weeks 1 day left" is true,
useless and alarming). It shows `pantry — tracked, no countdown` instead. Note
`formatDaySpan` only knows weeks and days, which is why any long duration reads
absurdly — don't route one through it.

A new PERISHABLE food still stops for input. A pantry store does not: nobody
wants to type a number for a tin of beans.

### Retiring the camera, carefully

Matt kept **receipts** and retired the other two photo modes. A receipt is
printed text, which is the one thing that flow was genuinely reliable at; the
haul pile and the fridge reconcile were the guessing.

`ScanFlow` is receipt-facing now, and a photo that comes back as `storage` says
so and points at the talk-through instead of quietly running the retired flow.
**`buildReconcile` and its 15 tests are still in `scanReview.js`**, and the
reconcile stage is still in ScanFlow's template — re-importing it is the whole
of bringing the flow back. Delete both once the talk-through has real weeks
behind it, not before it has actually replaced anything.

### The scan endpoint

`aws-lambda/perishable-vision.js` (the file name is the Lambda's configured
handler — renaming it breaks the function). Deployed with the **`personal`** AWS
profile; `personal-deploy` has no Lambda permissions. There is no
`node_modules` in the repo's `aws-lambda/`: deploy by downloading the live
zip, swapping in the changed `.js` files, and `update-function-code`.

**Its failures reach Sentry** (2026-10-11): the handler is wrapped by the
house module `sentryLambda.js` (byte-identical to Cinema Roll's — change it
there and copy), reporting into Meal Hat's own Sentry project tagged
`runtime=lambda`. A failed job in `runJob`, the 503 key-check failure and the
502 catch-all are all `console.error`s, which the wrapper reports once per
shape; it also warns just before the 300-second timeout.

**Its key check reads the database, so that read must be authenticated.** It
was a bare unauthenticated GET, which worked only while the node was open to
anyone. When every path started requiring `auth != null` the read began
returning 401 for EVERY key — verification failed for everybody and every scan
was rejected before reaching the model, with nothing logging it as a fault.
Scanning simply stopped working. The client now sends its Firebase ID token
beside the capability key (`X-Firebase-Token`) and it rides on the read as
`?auth=`. Both the submit AND the poll carry it; omitting it on the poll
strands a job already paid for. `tests/unit/fridge/scan.spec.js` fences this.

The token is fetched per scan, never held: Firebase tokens last an hour and a
wall tablet sits on this page for weeks.

**API Gateway's CORS config overrides the Lambda's.** `ALLOWED_ORIGINS` in the
Lambda is not what the browser sees: the HTTP API `ifnzds1okb` has its own CORS
configuration, and when one is set API Gateway answers the preflight itself and
rewrites the CORS headers on every response. On 2026-09-11 it still listed only
Perishable's old CloudFront origin and no `x-firebase-token` header, so every
scan from mealhat.com reached the model and then failed in the browser as
"Something went wrong reading that photo." Fixed with `aws apigatewayv2
update-api --cors-configuration` (profile `personal`). Keep the two lists in
step; the gateway's is the one that counts.

## Bug reports

In-app reports go to a top-level `bugReports/` node, outside any hat, and the
rule makes it **write-only** — see the note in `database.rules.json` for why
that block is load-bearing against the `$hat` wildcard.

Triage reads through the **Firebase CLI**, not the Admin SDK: the CLI's own
project-owner login bypasses security rules, so there is no service-account key
to generate or keep out of git. The tradeoff is that both scripts need
`firebase login` to still be valid; they say so plainly if it is not.

`src/utils/bugReports.js` stashes to localStorage when a write fails and drains
on the next submit and on app launch. That matters here more than it looks —
this is a PWA used in a grocery store, which is exactly where signal dies.

## Measure at phone width

This is a PWA used on a phone. A layout verified in a desktop browser window is
a layout no phone ever renders.

Learned the expensive way on 2026-08-19: the staple checkbox was added to the
shopping list, checked at 1559px where it looked fine, and shipped. On the
reporter's 402px iPhone that row was already using its full width — the extra
52px control overflowed it by 15px and squeezed the aisle input from 72px to
18px. Constrain to ~402px and measure `scrollWidth` against
`getBoundingClientRect().width` before shipping any row that gains a control.

## Guided tours

Each step attaches by `[data-step="N"]`. Nothing at runtime checks the anchor
exists — Shepherd just floats an unanchored step in the middle of the screen,
pointing at nothing, with no error. `tests/unit/tour-anchors.spec.js` pairs the
two halves and fails in both directions: a step pointing at a missing anchor,
and an anchor no step uses. It found ShowMeals had been skipping the Schedule
button entirely.

It cannot check the WORDS are still true. When a screen gains a feature, update
its tour copy by hand — the shopping list tour described `+`/`-` long after the
tick, staples and the cupboard existed.

## Styling

Bootstrap is imported as **hand-picked Sass partials** from
`src/assets/scss/bootstrap.scss`, not as the full `bootstrap.min.css`. The file
lists which components are in and why. **Add a Bootstrap component to a template
and you must add its partial there**, or it renders unstyled.

The configuration block at the top (`functions`, `variables`, `variables-dark`,
`maps`, `mixins`, `utilities`) is Bootstrap 5.3's own required order and is not
negotiable — omitting `maps` fails the build with a bare "Undefined variable"
pointing at `_root.scss` rather than at the missing import. `utilities/api` must
come last; it is what emits the utility classes.

**Responsive utility variants are NOT generated** (`responsive: false` applied
across `$utilities`). The templates use exactly one breakpoint class, `col-md-2`
in Header.vue, and that comes from the grid rather than the utilities API.

This has a silent failure mode — `d-md-none` added later will not error, it will
simply do nothing — so `tests/unit/no-responsive-utilities.spec.js` scans the
templates and fails with an explanation if one appears. Grid breakpoints
(`col-*`, `offset-*`, `row-cols-*`) stay allowed. To use a responsive utility,
either write a media query in the component's own `<style>`, or re-enable
responsive utilities and delete that test.

### The page behind everything is navy

Natalie, 2026-10-12: the banner "blurs into white" at the top of her iPhone.
Safari 26 colours the strip behind the clock from the BODY's background and
no longer honours `theme-color`, and the body was Bootstrap's white. So `body`
is the header's `#274C77` (App.vue), the `.meal-hat` root paints each screen
white at full height, and `theme-color` is the same navy. The wall keeps its
black: `body.fridge-active` beats it, the root goes transparent there, and
Fridge.vue swaps `theme-color` to black while the wall is up. Desktop browsers
cannot show that strip, so check it on a phone.

## Toolchain

**Node is pinned to 22.22.3** (`.tool-versions`), raised from 18.4.0 on
2026-08-19. The old pin could not install at all: `stylelint-scss` and
`stylelint-config-sass-guidelines` require `>=18.12.0`, so `yarn install` failed
with "incompatible module". It stayed invisible because the committed
`node_modules` kept working.

**`.yarnrc` and its `--ignore-engines` are gone** (2026-09-14). It existed for
`@achrinza/node-ipc`, a transitive dependency of `@vue/cli-service`'s dev
server, which declares `engines.node` as an enumeration ending at 19 and is
unmaintained. The Vue CLI dev server went away with the Vite move and that
package is no longer anywhere in the lockfile, so the flag was deleted and a
clean `yarn install --frozen-lockfile` re-run to see what it had been
covering: nothing. Engine checks are enforced again.

**`postcss-html` is NOT a direct devDependency, deliberately.** It was pinned
at `^1.6.0`, which stylelint 13 cannot use (1.x is for stylelint 14+'s
`customSyntax`, and `.stylelintrc.json` sets none). `stylelint@13.12.0` brings
its own `postcss-html@^0.36.0`, whose `extract.js` is what `postcss-syntax`
requires to read `.vue` files. It only ever worked because yarn happened to
nest `postcss-syntax` under `stylelint/`; when the dependency set changed,
`postcss-syntax` hoisted to the root, found the 1.6.0 copy, and `yarn lint`
died with "Cannot find module 'postcss-html/extract'". Put it back and you get
that crash on the next clean install.

## Deploy (AWS S3 + CloudFront)

`yarn deploy` runs the unit tests (`scripts/preflight.mjs`, before the version
bump so a red run uses up no version; `SKIP_CHECKS=1` skips them for a hotfix),
builds, checks the build (`scripts/check-build.mjs`, see the service worker
section), then `aws s3 sync dist/ s3://meal-hat` and invalidates CloudFront,
all via the **`personal-deploy`** AWS profile. It calls `~/aws-cli/aws` by path:
the `aws` on yarn's PATH is an Intel binary that fails with "Bad CPU type"
after the build, so the upload silently never happened. The Playwright and
emulator suites stay manual (they need Java and the emulators). Infra (account
`298682183644`):

- S3 static-website bucket **`meal-hat`** (us-east-1)
- CloudFront distribution **`E1C9X1FV3WBDN6`**, custom domain `mealhat.com` + www
- Route 53 hosted zone `Z097753917S7LG3I2FEWJ`, ACM cert in us-east-1

**`cook/` in the bucket is another app** (enjoy-cooking, the cooking course,
since 2026-10-02) deployed into this site so it opens inside Meal Hat's
installed app and shares the sign-in. This deploy syncs WITHOUT `--delete`,
which is what keeps it alive: never add `--delete` without
`--exclude 'cook/*'`.

`yarn build` runs `update-version` (`src/assets/javascript/version.js`), which
prompts for a semver bump. It no longer needs a terminal: name the bump up
front with **`VERSION_BUMP=minor yarn deploy`** (`patch`/`minor`/`major`), and
with no TTY and no variable it patches quietly rather than throwing. The
interactive prompt still falls back to a patch after 20 seconds.

## Dates

Calendar dates are ISO `YYYY-MM-DD`, handled by **`src/store/schedule.js`**.
Use it rather than hand-rolling — `new Date('2026-08-19')` parses as UTC
midnight, which is the previous day anywhere west of Greenwich, and that had
already produced four separate off-by-one bugs. `toISODate` stays tolerant of
the older stored shapes (`toDateString()` strings, epoch numbers) indefinitely.

Pass **Date objects** to `VDatePicker`, not ISO strings — v-calendar makes the
same UTC-midnight mistake and will highlight the wrong day.

### drawnMeals is windowed, not whole

`initializeDB` subscribes to a trailing window (`DRAWN_MEALS_WINDOW_DAYS`, 400)
via `orderByChild('assignedDate')`, not to the entire node. It used to load
everything ever drawn — 461 rows at migration time, growing with the calendar
rather than with use — to render a 7-day schedule and some calendar marks.

Two things make that safe, and both matter:

- **`.indexOn: "assignedDate"`** in `database.rules.json`. Without it Firebase
  still answers the query, by downloading the whole node and filtering on the
  client — the exact cost the query exists to avoid — and only warns. Its
  absence is invisible in behaviour and expensive in practice.
- **The `migrateDrawnMealDates` action**, gated on a per-hat marker at
  `<hat>/schema/drawnMealsDateFormat`. The query orders by the stored string, so
  it cannot be trusted until every `assignedDate` in that hat is ISO. An
  unmigrated hat is read in full (as before), repaired in one atomic write, and
  marked; thereafter it is queried. That gating is why the migration and the
  query could ship together instead of waiting for every device to visit.

If you widen the window or add another query, check the index covers it.

## Idea backlog

See `BACKLOG.md`. (It replaced `FeatureIdeas.md` and `todos.md`, which had
drifted — most of what was in them had already been built.)

## The iOS shell (2026-12-10)

Only on Matt's iPhone Duo: the house shell (`~/code/tools/ios-shell`; its README is the
guide) around the live site, so the page reaches under the phone's status column.
**Everyone else must see no difference**: everything is behind `isNativeShell()`
(`src/utils/houseShell.js`, a house module: edit it in tools and copy it here) or
`html.native-shell` in `src/assets/scss/shell.css` (`tests/unit/shell.spec.js` fails on a
rule that isn't). `shell.json` holds the shell's facts; `node
~/code/tools/ios-shell/stamp.mjs .` rewrites `ios/` and `scripts/ios.sh`; `sh
scripts/ios.sh phone` installs. Web deploys reach the installed app on their own.

- **The column is the navigation** (`components/ShellColumn.vue`, mounted by App.vue only
  in the shell, signed in): Home, Draw, Meals, Shopping, Fridge, Hats, and Back last, each
  always in the same place. It starts below the phone's status items wherever they reach
  (`--shell-status`, measured by the shell; a live activity pushes them down), never at a
  fixed height. The header's icon is hidden there (Home is a band).
- **Sign-in**: Google refuses web views, so `login` asks the shell, which opens
  `/#/native-signin` (`components/NativeSignIn.vue`) in the system sign-in sheet; that page
  signs in on a second, in-memory Firebase app from a tap and hands Google's tokens to
  `mealhat://auth`, only for the owner (`utils/shellHandoff.js`, by hash).
- Meal Hat sends no notifications, so there is nothing to route through Apple.
- **Not screenshotted signed in** (2026-12-10): the E2E sign-in needs the emulators, so
  only the sign-in screen was checked in a Duo-sized browser
  (`node ~/code/tools/ios-shell/look.mjs <dir> http://localhost:4173/#/` against `vite preview`).

## The revamp (2026-12-16)

Matt: Meal Hat "hasn't been working all that well for a few months ... we end
up eating the same 4 or 5 meals all the time because the things we have in
the hat that are a bit more time consuming don't ever get picked", and: "I
want you to think of this as a revamp of meal hat. Not a new app", with "full
reign to change the meal hat app to make all of this work." He plans, shops
and reads out the pantry; Carrie cooks, usually with 15 to 30 minutes.

The new shape, and where each piece lives:

- **The kitchen wall tells Carrie what to cook, by how long she has, and
  walks her through it.** Screens in `~/code/enjoy-cooking/src/kitchen`
  (served here at `/cook/#/kitchen`; its CLAUDE.md, "The kitchen wall", is the
  guide), on the wall tablet inside our own Android app (`~/code/kitchen-wall`)
  with this repo's fridge wall as its second page. This supersedes the
  2026-10-11 "no meals on the wall".
- **The schedule is a pool.** The day on a drawn row is when its food was
  planned for, not a rule about when to cook it; the wall offers every drawn
  meal not yet made, and cooking one moves its row to today.
- **THE MENU** (later the same day; Matt: "None of our recipes should be seen
  as locked. I want to hand total control of our meals over to Claude and
  have you derive meals based on what we have. The existing meals are a good
  starting point of what we like and how we make them but they are not
  rigid"; "As soon as I do a fridge check, the app should figure out what
  meals we can make and find/invent new ideas from what we have"; "I'm
  worried that adherence to our previous iterations is going to cause
  complexity that we don't want").
  - `aws-lambda/menu.js`: a fourth `pantry` job, `kind: 'menu'`. One Opus
    read of the whole house (every card and its count), the hat's meals as
    TASTE AND METHOD, recent dinners, keepers, dislikes and foods found
    missing. Back comes every dinner that can be made now (their meals
    adapted with sense, twists, a few new ones), each naming the cards it
    draws on and how much (`uses: [{ cardId, amount, packages }]`), its
    steps for the wall, and what to buy. `checkMenu` drops any dinner that
    names a card that is not there or wants more than there is.
  - `src/store/menu.js` (pure; the kitchen wall imports this very file):
    what Claude is sent (`menuRequest`), which dinners the cards can make
    now and how many can be made one after another (`menuNow`: the "dinners
    in the house" number), what cooking one uses up (`cookedPatch`), and
    when the menu is behind (`menuIsStale`, `hasSettled`, `jobIsLive`).
    Because a dinner is tied to cards, the menu needs no rewrite when
    something is cooked: the cards change and the sums follow.
  - Kept at `fridge/<key>/menu`. A fridge check (`applyTalk`) and a receipt
    (`addOrTopUpTimer` from a scan) set `fridge/<key>/menuWanted`; whoever
    looks next and finds the menu older than that, quiet for 90 seconds and
    nobody already asking (`menuJob`) rewrites it: the phone
    (`components/MenuCard.vue`, `utils/fridge/menu.js`) or the wall.
  - **Home** (`Home.vue`): "Tonight's dinner" (the kitchen screens, on any
    phone) and the menu card: "8 dinners in the house", the dinners, the
    note, **To buy** with "Put these on the shopping list" (manual rows,
    matched to the catalog by name, new foods added to it; nothing already
    waiting is doubled), and "Work it out again".
  - Measured on the first one (2026-12-16, 131 cards): 14 dinners, 8 that
    can be made one after another, 18 things to buy; 202 seconds; about 10k
    tokens in and 23k out, about 60 cents. `npx vite-node
    scripts/menu-try.mjs [--apply]` asks from the live house and prints it.
  - `tests/unit/menu.spec.js`, `tests/e2e/menu-card.spec.js`.
  - The first try at "how long before I shop" was arithmetic over the hat's
    fixed ingredient lists (`store/runway.js`, deleted the same day): it
    demanded rotini for pesto pasta. Do not bring literal matching back.

### The app was rebuilt around it (2.0.0, the same evening)

Matt: "Mealhat needs a full site redesign from the ground up to make it live
in this new world ... the whole thing was built around a concept that we are
more or less abandoning ... Nothing is sacred. Make the app serve that
paradigm. Don't worry about anything that it used to do." (Checked first:
none of the other thirteen hats has more than three meals or any activity;
this household is the only user.)

**Four places** (`utils/places.js`, one list): the phone's bottom tab bar
(`TabBar.vue`) and the Duo's side column (`ShellColumn.vue`) both draw from
it. `tests/unit/places.spec.js`, `tests/e2e/tonight.spec.js` (both shapes).

1. **Tonight** (`/`, `Tonight.vue`): "N dinners in the house", how long is
   there (Any, 15, 30, 45+; a long night leads with the long dinners), the
   dinners the house can make, Claude's note, what would come back after a
   shop, "Work the menu out again". It is also where the phone notices the
   house changed and asks for a new menu, and where the menu's "to buy" is
   put on the shopping list (`buyListWrites`: once per menu, safe to repeat,
   last menu's unbought rows cleared, his own rows never touched).
   `/dinner/:id` (`DinnerDetail.vue`) is one dinner: what it uses, how it
   goes, and "Cook it", which opens the kitchen screens on that dinner
   (`/cook/#/kitchen?cook=<id>`; they come back here when it is finished).
2. **Shopping** (`/shopping-list`): the list as before inside (aisles, ticks,
   regulars), now fed by the menu and not by a schedule.
3. **The house** (`/fridge`): the fridge check, receipts, the cards. Unchanged.
4. **What we like** (`/likes`, `Likes.vue`): the hat's meals as the taste
   list, a tap from editing (`/add-meal/:id`), and what was tried off the
   menu (kept, not for us).

The tab bar sits UNDER every sheet and dialog (z-index 5): the fridge's
add-food sheet has its Save button at the very bottom and the bar once
covered it. The bug button rides above the bar.

**Removed:** the home screen, the draw, the schedule and its "Made it"
sheet, the meals screen with its "days before repeating" and Schedule
button, their tours, the first menu card, and the end-to-end tests of all of
them. `/draw-meals` and `/show-meals` redirect. Everything above this
section that describes drawing, the schedule, "Checking a meal off" or
"Putting a meal on the schedule by hand" describes code that is gone or no
longer reached; the store still carries their actions (`applyDraw`,
`scheduleMeal`, `generateShoppingListFromMeals`'s meal rows, the mirror
feed, `spokenFor`, Today's idea) and they are the next thing to delete.
The Magic Mirror's "next three meals" has nothing to show now except a
dinner already cooked tonight; it wants a new feed from the menu.

### Notifications (2.1.0, the same evening)

Matt: "notifications that prompt me to shop and her to cook" and "a prompt
to tell me to do a read through of the food in the house." Meal Hat sent
none before; this is the house push recipe (Punchlist's is the model).

- Three notices, each one a person turns on for themselves at
  `/notifications` (`Notifications.vue`, linked from Tonight), and
  notifications turned on per device: a Home Screen copy holds a web-push
  subscription, the Duo's shell registers with Apple (`utils/push.js`). Kept
  at `<hat>/push/<uid>` = `{ wants: { cook, shop, check }, subscriptions,
  label }`.
- **When each is sent** is `aws-lambda/push/plan.mjs` (pure,
  `tests/unit/pushPlan.spec.js`), in Eastern time:
  - `cook`: once a day between 4:30 and 7:30 pm, naming a dinner the house
    can make that fits a weeknight ("Stir Fry Night, 20 min. Or 4 others.").
    Not if dinner is already logged today.
  - `shop`: when the dinners in the house run down to two, said ONCE (news,
    not state) and not again until the house has been restocked past four.
  - `check`: when the last fridge check (`talk-runs`) is a week old, once
    per lapse.
  - `prep` (2026-12-17, Matt: "if you spend 10 minutes right now doing some
    prep, then we could have this meal at dinner time", and early enough
    "that she could find a time to fit it into her day"): at 9 am, "10
    minutes of prep, any time before 2 pm", for a dinner whose menu entry
    has `ahead` ({ minutes, what, hoursBefore, thenMinutes }; the menu job
    fills it for longer dinners and makes their first step "Ahead: ...").
    At most twice a week, never two days running, not the same dinner
    within ten days; a deadline under 90 minutes after the notice is
    skipped. That day's cook notice leads with the prepped dinner.
    Same day, Matt: "Carrie should get to pick the time", a snooze, and "a
    1-tap that could add it to her calendar". So: `<hat>/push/<uid>/prepAt`
    (minutes, 6 am to 2 pm by half hours, picker under the switch; 9 am
    unset), the day's dinner chosen at the earliest time and each person told
    at theirs (`notice.to`). On the iOS app the notice carries "Remind me in
    30 min" (re-shown by the phone itself) and "Add to calendar" (Apple's
    add-event sheet; no calendar permission on iOS 17+): house shell
    HouseShell/2, `data.category` / `data.calendar` through apnsSend. The
    dinner page has "Add the prep to my calendar" (`utils/prepCalendar.js`;
    Google Calendar's add page outside the app). Snooze and the calendar
    button exist only in the iOS app: web push gets the plain notice.
- Lambda **`meal-hat-push`** (`aws-lambda/push/index.mjs`; profile
  `personal`, role `cinemaroll-push-role`, EventBridge `meal-hat-push-sweep`
  every 15 minutes) sweeps every hat with a `push` node. It bundles
  `src/store/menu.js`, so "how many dinners" is the app's own sum. What was
  last said is `<hat>/push/state`, written BEFORE sending so a failed send
  is not repeated every 15 minutes. A newly enabled device gets a hello on
  the next sweep (`hello`): the delivery test. Dead subscriptions are pruned.
  `bash scripts/deploy-push-lambda.sh` ships code; its keys were set once
  with `scripts/push-setup.mjs` (web-push pair in `~/.config/meal-hat/push.json`,
  public half in `src/utils/pushKey.js`; Apple's key copied from
  punchlist-push's settings).
- Payloads are declarative web push (`web_push: 8030`), which iOS shows
  without any service-worker code; the worker here has none. A browser that
  needs a `push` handler (desktop Chrome) would show nothing.
- **Not confirmed on a phone:** nobody has turned one on yet. The Lambda runs
  and finds no subscribers.

### Finishing the list (2026-12-16, late; 2.2 to 2.3)

- **The kitchen is part of Meal Hat now** (`src/kitchen/`, route `/kitchen`,
  2.3.0). Moved from `~/code/enjoy-cooking/src/kitchen`, MENU ONLY: the
  course's fixed weeknight recipes, Today's idea as a dinner and the old
  rule-based picker stayed behind. Its own REST helpers (`kitchen/db.js`,
  local database under the emulators), its own sign-in for the wall
  (`kitchen/session.js`: `?kd=` key traded at the household server; the
  address is `VUE_APP_KITCHEN_API` in `.env.local`, never in the repo), and
  `requiresLogin: false` on the route. "Cook it" on a dinner's page is
  `/kitchen?cook=<menu-madeAt-dinnerId>` and comes back to Tonight. While a
  dinner is cooking the updater is held off (`markBusy('cooking')`). The tab
  bar and the navy strip are hidden there; the wall's update rules apply
  when the address has `?kd=` (`isWallDisplay`). The tablet's Dinner page
  is `https://mealhat.com/?kd=<key>#/kitchen` (`~/code/kitchen-wall`).
  `tests/e2e/tonight.spec.js` cooks one through to "Finished".
- **First real dinner from it, 2026-12-16:** Carrie cooked "Pesto Pasta with
  Asparagus and Zucchini" off the menu in 20 minutes (the menu said 20);
  "Finished" took the cavatappi and the asparagus off the house, halved the
  zucchini, took a jar of pesto and a serving of parmesan. It works.
- **The Magic Mirror is fed by the server** (2.2.0): `meal-hat-push` writes
  `mirrorFeed/<hat>/<secret>` from the menu every sweep (`mirrorMenuFeed`:
  how many dinners and four that can be made, quick ones first). The app no
  longer publishes a feed at all: its schedule-shaped one would have
  overwritten the server's. The mirror (`~/code/magic-mirror` 0.3.0) shows
  "N dinners in the house" and the dinners with their minutes.
- **Removed from the store:** `applyDraw`, `scheduleMeal`,
  `reassignDrawnMeals`, `markMealCooked`, `publishMirrorFeed` and its two
  triggers, `publishSpokenFor` and the listener calls to them.
- **Notifications refresh themselves:** each app open re-saves this device's
  subscription if notices are on (`refreshThisDevice`, from Tonight).
- **New icon** (2.2.1): a white chef's hat with a red band on Meal Hat's
  navy. Drawn in `design/icon/make.mjs` (flat shapes; it renders every PNG,
  the favicon, the header's hat-only icon and the launch screens' source).
  Re-stamped into the iOS shell and installed on the Duo; the tablet app has
  it too.

### The refresh (2.4.0 to 2.7.0, the same night)

Matt: "redesign all the screens one by one with the new concept in mind.
Get rid of whatever isn't applicable. Make everything look nice." Shared
pieces in `assets/scss/revamp.css` (`rv-*`). Navy `#274c77` is the accent
everywhere; buttons are navy blocks or navy-outlined pills.

- **The house** (`fridge/PhoneView.vue`): "Read out the kitchen" with when it
  was last done, receipt and "Add something" beside it, then simply what is
  in the house, searchable, each with "It's gone".
- **Household** (`Household.vue`, at `/meal-hats`, which invite links still
  use) replaced the Meal Hats screen: who's in, invite, this phone's
  notifications, the hallway mirror, sign out. The header's right-hand
  button opens it; the email row is gone.
- **Shopping**: an add box (a new food goes straight on, no dialog), the list
  by aisle, a circle to tick, a tap on the name for one details sheet
  (how many this trip, name, note, aisle, units, package size, regular).
  Inline aisle and location editing went.
- **A dinner you like** (`AddMeal.vue`): name, what goes in it, and "how you
  make it" (`meal.how`, sent to the menu job). No frequency, no aisles.
  "We don't make this any more" deletes it.
- **Sign in, Notifications, the sheets** redone; sheets sit at z-index 1250,
  above the bug button.
- **Every guided tour is gone** (and `tour-anchors.spec.js`). `Modal.vue` is
  now a real dialog to screen readers (it said `aria-hidden` while open).
- The tablet (`~/code/kitchen-wall` 1.2.0) is the dinner screen only.

Still here and worth deleting when someone is in the area: the Lambda's
Today's idea job (`aws-lambda/idea.js`; nothing asks for it now),
`generateShoppingListFromMeals`'s meal rows (nothing is drawn any more, so
they come out empty), the `pairings` rules, and the enjoy-cooking copy of
the kitchen. Not checked on the phone itself: the Duo column, the tab bar,
notifications.

### Talking about the list, and what it learns (2026-12-17)

Matt: "tap a button and then chat with Claude ... about what's on the list and
why, so that I can modify the list in conversation, and then the app should be
able to learn from the things I teach it ... the app added eggs to the list,
but we get our eggs from a delivery service." Also: the tick circles are on
the RIGHT of each row ("I'm right-handed ... easier to reach them with my
thumb when I'm at the store").

- "Talk about the list" on Shopping opens `ListTalk.vue` (type or dictate with
  the keyboard's mic). Each turn is the `talk` pantry job (aws-lambda/pantry.js:
  reply, changes, lessons, forget), applied in one write by
  `src/store/listTalk.js` `applyTalk`. Kept at `<hat>/list-talks`.
- **Lessons** live at `<hat>/list-lessons/<id>` `{ text, effect: never|note, foods }`.
  A "never" lesson sets `notShopped` on the catalog food. Taking a row the app
  added off (a regular's, the menu's) sets `skippedUntil` a week out, or it
  would come straight back on the next open.
- **Everything that adds food on its own asks first** (`shopsFor`): the
  regulars (`regularDue` in shoppingPlan.js), the menu's buy list
  (`buyListWrites`, an inline copy because menu.js imports nothing: the push
  Lambda bundles it), and "Maybe add these?" (regularSuggestions.js). A food he
  adds by hand still goes on.
- Lesson texts ride along as standing rules with the list check (`notes`) and
  every menu (`shopping`), on the phone and the kitchen wall.
- Food matching (`foodNamed`): same name first, else the ONE food whose name
  holds it as whole words. Never the reverse: "oat milk" is not "Milk".
- Tests: tests/unit/listTalk.spec.js, tests/e2e/list-talk.spec.js (the eggs
  case, at the Duo's folded and open shapes). Live dry run on the real list:
  9 s, eggs off, one "never" lesson; a "why" question changed nothing.

### The list walks Harris Teeter (2026-12-17, 2.15.0)

Matt asked whether the app could know "exactly what they sell and where it
is". Giant publishes nothing; Whole Foods is Amazon's and has no feed; Trader
Joe's has no official one. Kroger's official developer API does, for Harris
Teeter. He moved the household's shopping there: "Let's just jump in with
both feet."

- **The store:** Harris Teeter Constitution Square, 1201 1st St NE (NoMa),
  Kroger location `09700352`. Its numbered aisles are 1 to 9; Kroger numbers
  the frozen cases 50/51, dairy 60 to 63, wine 120, health 200, checkout 300.
  Produce, meat, the deli and the bakery have no aisle, so the product's
  department names the section.
- **Keys:** Matt's Kroger app (client credentials, `product.compact` only).
  In `~/.config/kroger/keys.env` for scripts and in the scan Lambda's
  environment (`KROGER_CLIENT_ID` / `KROGER_CLIENT_SECRET`). Never print them.
- **Server:** `aws-lambda/kroger.js`, a synchronous `{ store: { match, fresh,
  search } }` POST on the scan endpoint (no job, no model; bounded per
  request; not counted against the photo limit). `pickProduct` chooses
  among Kroger's results: words of the food in the name, short names over
  long ones, never baby or pet food unless asked.
- **Data:** each catalog food carries `ht` (product id, name, size, aisle
  {number, side, bay}, price, promo, stock, categories, soldBy, at), or
  `{ missing }`. `ht.chosen` = he picked it in the food's sheet; nothing
  replaces it, fresh prices only update price/sale/stock/aisle.
- **App:** `src/store/harrisTeeter.js` (pure). The list opens, works itself
  out, then `checkStore` asks for a product for any food without one and
  today's price and stock for anything older than six hours. Sections walk
  the store: produce, bakery, deli, aisles 1 to 9, meat, dairy, frozen,
  drinks, wine, health, checkout. Each row: side and bay, price (per lb for
  loose produce), a SALE tag, out-of-stock or running-low. The top line
  estimates the trip. The sheet shows the product and "Choose a different
  one" (a search there). The manual Aisle field shows only when the store
  doesn't know the food.
- **Bulk match:** `scripts/harris-teeter-match.mjs [--apply] [--only Name]`
  (TERMS are search words for foods whose names search badly). Run on
  2026-12-17 for all 198 foods: none found for Paw paw and Pea Shoots.
  `scripts/store-probe.mjs '<store json>'` calls the live route as the wall.
- **The menu** is told he shops at Harris Teeter, so Something new asks
  only for things a supermarket like that stocks.
- Tests: `tests/unit/harrisTeeter.spec.js`, `tests/e2e/harris-teeter.spec.js`
  (run e2e files one at a time: they share the emulator's hat).

### South Mountain Creamery, and the meat Carrie eats (2026-12-17, 2.16.0)

Matt: the planner should suggest things from the creamery, "but we need to
update our order by a certain date", and "Carrie will eat meat from the
creamery". Then, rather than tagging foods: "I think the app should keep
track of where it told me to buy things."

- **The menu sees the creamery** (`aws-lambda/creamery.js`): its meat,
  seafood and produce from the public Algolia index (the cooking course's
  reader), cached a day per warm Lambda, and the next order: closes Monday,
  arrives Thursday (`creameryWeek`; a holiday can move it, nothing knows).
  Each `buy` / `tryNext.buy` item says `shop: store | creamery`; `checkMenu`
  keeps "creamery" only for a name on the creamery's list (with its
  `creameryId`), else it's a Harris Teeter buy. The stored menu keeps
  `creamery: { orderBy, arrives }`.
- **Carrie's rule** (HOUSEHOLD text): vegetarian except the creamery's meat
  and fish. A card marked "from the creamery" needs no meat-free portion;
  any other meat does. Fresh meat and fish are to be bought at the creamery.
- **Where it was bought is recorded, not tagged:** a creamery row carries
  `shop: 'creamery'`, `creameryId`, `orderBy`, `arrives` (menu.js
  `whereFrom`). Ticking any row writes `boughtAt: { shop, on }` on its food
  (`src/store/creamery.js boughtAt`). `menuRequest` marks a card
  `creamery: true` when its food's `boughtAt.shop` is the creamery.
  NOT covered: receipts (a Harris Teeter receipt doesn't set `boughtAt`).
- **The list:** a green "South Mountain Creamery · Order by Monday …" box
  above the Harris Teeter walk (a tick = it's in the order; "Open the
  creamery's store"); creamery rows are left out of the walk and the
  estimate. The food's sheet has "Buy it at: Harris Teeter / The creamery".
- **Reminder:** `meal-hat-push` says "Creamery order closes today" once on
  a Monday morning when creamery rows wait (rides on the "shop" setting).
- Tests: `tests/unit/creamery.spec.js`, the second test in
  `tests/e2e/harris-teeter.spec.js`.

### Plan the shop: the list changes only when asked (2026-12-17, 2.18.0)

Matt: "Maybe the meal generator should only happen manually. So, I'll see
that the runway is getting short and I'll load the list and tell it to
generate the menu." Agreed shape: Tonight's dinners keep rewriting themselves
after read-outs and receipts; the SHOPPING LIST changes only on "Plan the
shop".

- `<hat>/shopPlan = { wanted, appliedFor, appliedAt }`. "Plan the shop"
  (Shopping) sets `wanted` and forces a menu. `shopPlanDue(plan, menu)`
  (src/store/menu.js): wanted set, menu made at/after it, not yet applied.
  `shopPlanWrites` = `buyListWrites` + closing the plan, one multi-path
  update at the hat.
- Applied by whoever sees it first: the Shopping screen (polls every 10 s
  while waiting; gives up after 15 min with no live job), Tonight's
  `syncShopping` (now `applyShopPlan`), and the notifications Lambda's sweep
  (`finishShopPlan`, every 15 min) so it lands with phones put away.
- Rows a "We'll try it" confirmed (`tryConfirmed`) survive later plans.
- Notices: Monday's creamery one asks "Plan the shop" when nothing was
  planned in the last six days, else lists what to add; "Time to shop" says
  "Time to plan the shop."
- `storeMenu` (scan Lambda) now keeps `menu.creamery`.
