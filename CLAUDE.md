# CLAUDE.md

Guidance for working in this repo.

## What it is

**Suppergood** (suppergood.com; it was Meal Hat until 2026-12-16, and the repo,
the Firebase project, the bucket and mealhat.com keep the old names). Matt shops
and keeps the house's food on record; one Claude request ("the menu") works out
every dinner the house can make and what to buy; Carrie cooks from the kitchen
tablet. The household is the only user.

**Read "How it works now" next, then "The revamp" and what follows it.**
Everything between is the older app's notes, kept only where the code they
describe still runs (membership, rules, the service worker, the read-out and
receipt readers, the scan endpoint, styling, deploy). The old model is gone and
must not come back: no draw, no schedule, no "hat" in words a person reads (say
household), no regulars or rule-built shopping rows, no use-by dates deciding
anything, no guided tours, no prices on the list.

## How it works now

- **The house** is a set of cards, one per food, at `fridge/<key>/timers` (the
  node name is old; a card is a food with a count). A card is in the house
  until something takes it off: a dinner cooked, "It's gone", a read-out, "We
  made something else". Cards still carry a guessed `expiryDate`; nothing
  reads it (`store/menu.js cardIsHere`). Food comes in by "Read out the
  kitchen" (TalkFlow), a receipt (ScanFlow) or "Add something", and, when
  no receipt came, the ticked shop ("Did you get a receipt?", below).
- **The menu** (`aws-lambda/menu.js`, `src/store/menu.js`) is written from the
  cards, their own dinners as taste, recent dinners, lessons and the foods they
  keep in (`stocked`: catalog foods flagged `staple`). It rewrites itself after
  the house changes; Tonight and the kitchen read it.
- **The shopping list** (`<hat>/shopping-list`) changes only by "Plan the shop"
  (`shopPlan`, `buyListWrites`), a hand add, or "Talk about the list". Opening
  it reads it afresh and clears rows ticked on an earlier day (`clearOldTicks`);
  nothing else is decided on open. It walks Harris Teeter
  (`store/harrisTeeter.js`), or the map's own walk once he has arranged the map
  (`store/storeMap.js`).
- **The kitchen** (`src/kitchen`, `/kitchen`, the wall tablet) offers and
  guides a dinner, takes its food out at "Finished", and records an off-menu
  dinner with "We made something else".
- **Talking to Claude inside the app** ("Talk about the list", the cook
  screen's "Ask") carries a brief of the app (`aws-lambda/about.js`, and the
  kitchen's copy in `~/code/enjoy-cooking/aws-lambda/enjoy-cooking-api.js`):
  KEEP BOTH TRUE when a screen changes. Neither can change the app; a request
  for that is filed as a bug report.
- Dry runs against the live house, writing nothing: `npx vite-node
  scripts/menu-try.mjs`, `scripts/cooked-try.mjs "..."`,
  `scripts/list-talk-try.mjs "..."`.

## Stack

- Vue 3 + Vuex 4 + Vue Router 4 (hash history), Vite 7, vite-plugin-pwa
- Firebase 10: Google Auth + Realtime Database
- Bootstrap 5 + SCSS; the revamp's screens use `assets/scss/revamp.css` (`rv-*`)
- Playwright (E2E, against the emulators), Vitest (unit)
- Lambdas: `perishable-vision` (the scan endpoint: readers, the menu, pantry
  jobs, the store), `meal-hat-push` (notifications, the mirror feed, landing a
  shop plan)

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


### Meat first (2026-12-30)

Carrie, through Matt, the day a delivery came: make sure the app is
"particularly aggressive about using the meat before it goes bad". Each
card that is not a pantry store now goes to the menu with how long it has
been in the house (`days`, from the card's `createdAt`; `menuRequest`), and
the prompt has a MEAT FIRST rule: every raw meat, poultry or fish card gets
at least two dinners (one in 30 minutes or less) at the top of the menu,
longest in the house first, fish and ground meat before poultry before
whole cuts, and the note opens by saying which to cook first. This ORDERS
the menu; it still never takes a card off it or decides a food has gone
(the "no use-by dates deciding anything" rule stands). Test in
`tests/unit/creamery.spec.js`.

### The creamery's real order (2026-12-21, 2.34.0 and 2.35.0)

Matt (a Workbench report): "what I really like is for me to be able to or
Carrie to be able to go to add things to our order and for you to be able to
see when that order is coming and what's in the order … I would very much like
to not have to think about it. Even better if you could just add stuff to our
order for us." And on how: "don't build anything that will overload their
systems or trigger any notice. We're not pressed for time on these checks so
let's take it easy."

- **Light on purpose.** The whole order is one ordinary page of the store
  (Manage Orders). A read is the sign-in (three small requests, what the
  store's own page does) and that page; a warm server keeps the sign-in for
  15 minutes. One read a day (`meal-hat-push`, first sweep after 6 am) plus
  "Check again" (at most every ten minutes). Requests go one at a time; a
  refused sign-in is not retried by itself for three days. The store's robots
  file asks crawlers to stay out; reading the household's own account is
  Matt's call ("I'm not that worried about the robots file for my own stuff").
- **`aws-lambda/creameryOrder.js`**: `signIn`, `ordersPage`, `parseOrders`
  (each delivery: date, cutoff, open?, total, items), `parseCart` (the delivery
  the store has "selected", whose rows carry item ids), `changeOrder`,
  `withIds`, `closedWrites`. `aws-lambda/creameryRoute.js`: the app's way in,
  `{ creamery: { read } | { change: { date, add, remove } } }` on the scan
  endpoint. Pure parsers, tested against the page's own markup with a pretend
  store (`tests/unit/creameryOrder.spec.js`).
- **Changing the order** (watched once in a browser with Matt's yes): an
  item's quick view (`/p/Ajax/quickview/pdp/<id>`) carries a one-unit link;
  `GET /p/Ajax/order-manage/<add|remove>/<link>/-/false/<time>` answers
  `<id>|||<new qty>|||<delivery id>|||…` or `ERROR-…` (past cutoff, maxed out,
  not offered, paused). Two requests a unit, six units a request (the gateway
  gives 30 s); the app sends a longer list in turns (`turns`). Only ever on a
  tap; only the delivery the store has selected, which must be the open one.
- **Who may:** ONE fridge. The sign-in is in both Lambdas' settings beside the
  fridge it belongs to (`CREAMERY_EMAIL`, `CREAMERY_PASSWORD`,
  `CREAMERY_FRIDGE`); a flag in the database would not do, since a fridge can
  write its own node. `node scripts/creamery-signin.mjs` (Matt types the
  password; saved to `~/.config/creamery/keys.env`, never printed) then
  `node scripts/creamery-setup.mjs`. It is Carrie's creamery account.
- **Kept at** `fridge/<key>/creameryOrder` = `{ readAt, deliveries, error }`
  (the last good deliveries stay beside an error) and
  `fridge/<key>/creameryDelivered/<date>` = what a delivery held once it could
  no longer change (the page drops it after it arrives), plus `takenAt`.
- **The list** (`ShoppingList.vue`, `store/creamery.js`): the green box shows
  the real cutoff and day, each row's standing (`orderPlan`, `packagesFor`:
  "2 lb" of a 1 lb pack is 2), "Add these to our order", "Take it out of the
  order", what's in the order now, what's arriving, how old the read is. A
  household with no sign-in keeps the old box (Monday guess, ticks).
- **The menu** is told the real dates, what is already in the order and what
  is arriving (`menuRequest` → `pantry.creameryOrder` → `creamerySection`).
- **Notices:** "Creamery order closes today" on the real cutoff day and only
  counting rows not yet in the order; "The creamery delivery" once it has come.
- **Into the house:** `deliveriesToTakeIn` / `takeInLines`; the card at the
  top of Shopping; names remembered at `<hat>/creameryNames/<creamery id>`;
  cards made the hand-add way (`source: 'creamery'`); the list row that asked
  for an item is ticked (`boughtAt` the creamery).
- Not seen live yet: a real "Add these to our order" from the app (only the
  browser test with one butter), the delivery card on a real delivery day
  (first one: Dec 22), and whether the creamery's page changes shape.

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

### After the first real shop (2026-12-20, 2.21 to 2.26)

Matt shopped from the list for the first time and filed ten reports, with one
standing worry: "there's cul-de-sacs of this app that you have not yet turned
into the new paradigm ... I want us to be really thorough." A read-only audit
of old-model leftovers followed, and most of it was deleted the same day.

- **Gone:** regulars (he said "you can drop regulars") and with them
  `shoppingPlan.js`, `staples.js`, the list-check job (`listJudgement.js`,
  pantry kind `list`), "Maybe add these?", "Already in the house", "Work it out
  again", the usage log, the draw, meal consumption, the app's own mirror feed,
  shelf-life reconcile on opening The house, the `drawnMeals` subscription and
  the row written per cooked dinner, the `show-tutorial` listener, Today's
  idea (`aws-lambda/idea.js`), tour styles and three unused dependencies, the
  one-off migration scripts, MERGE-PLAN.md and BACKLOG.md.
- **Use-by dates decide nothing.** `cardIsHere` is "has a title"; a receipt
  always adds to the card (`inHouse.js topUpPlan`); no reader is sent days
  left. Still present and harmless: cards get a guessed `expiryDate`
  (`shelfLife.js guessDays`), templates still fold observations
  (`saveTemplate`), and the receipt reader's prompt still asks for a shelf
  life. Removing those is a data-shape change; nothing shows them.
- **The walk snakes** (`harrisTeeter.js walkOrder`, `walkSide`): aisle 1 from
  its high end, alternating; left and right swap on aisles walked from the
  high end. ASSUMPTION, unchecked in the store: Kroger's side is as seen
  walking up from bay 1. Sides also come back as `F` and `B` (the two ends of
  an aisle); the list's text ignores those, the map uses them.
- **Rows carry photos**; "Ask at the store" and "Not at Harris Teeter" lead.
- **The read-out review** puts what needs him first (couldn't place, "Did it
  miss something?", left alone, removed), then "What it heard".
- **"We made something else"** (kitchen): pantry kind `cooked`
  (`pantry.js readCooked`), `kitchen/menu.js askCooked`, `data.js
  logMadeElse` (log entry `offMenu: true`). Nothing leaves the house until
  "That's right".
- **A map of the store** (`store/storeMap.js`, `components/StoreMap.vue`,
  `<hat>/storeMap`, catalog `spot`). Kroger's API has no floor plan (probed:
  no map, layout or aisles route), so the plan is blocks on a 100 x 150 grid:
  the aisles as one group, a block per department and per numbered case. The
  first layout is a guess; "Arrange it" drags blocks, turns them, flips the
  aisles' numbering and bay-1 end, and moves the door. A food the store can't
  place is marked by a tap. Once `arranged`, the list's order is `walk()`:
  from the door, block by block, each from the end reached first. Blocks
  cannot be resized yet.
- **e2e files that share the household run serially** (`list-talk`, `tonight`,
  `harris-teeter`): with `fullyParallel` their tests read each other's
  fixtures. The old open-time rebuild had been hiding that.
- **"Tell me where it is"** (2.28.0; Matt: "explain in my own words, a voice
  message, where it is ... if I say it's in the case at the end of aisle 7 ...
  it needs to come in at the appropriate spot ... slowly we'll build a map of
  the order"). In a food's sheet he says where it is (the keyboard's mic).
  Pantry kind `place` (`pantry.js readPlace`) reads it against the walk as it
  stands into `{ name, after }`: a short heading in his words and the place it
  comes straight after (`aisle-7`, `produce`, another taught place, `START`).
  Saved at `<hat>/storePlaces/<placeKey>` when the store numbers the place (a
  case or a department: every food there follows) or at
  `grocery-catalog/<food>/where` when the store can't place the food.
  `harrisTeeter.js`: `groupOf` (the list's group and its order; what he taught
  wins over the store's section), `orderAfter`, `walkPlaces` (the walk so far,
  shown at the foot of Shopping), `placeName` (a place saved as a plain string
  is a name with no position, from 2.27). Dry run: `npx vite-node scripts/place-try.mjs "Case 51" "..."`.
- **One teaching, two results** (2.29.0; Matt: "could we use these voice
  instructions in order to build the map piece by piece instead of me having
  to rearrange things? ... These two things should play nicely"). The `place`
  job also returns `spot` ({ kind: aisle-end | wall | beside | door, ... }),
  kept with the place. `storeMap.js withDefaults(saved, shape, places)` draws
  each described place from its spot (`rectForSpot`); undescribed blocks are a
  faint guess. THE MAP NO LONGER ORDERS THE LIST (`walk()` and the "arranged
  map wins" rule are gone): order comes only from what he says (`after`), and
  the map's dots are numbered in the list's order. Dragging still works as a
  touch-up; a block moved by hand stays until that place is described again
  (the newer of `storeMap.at` and the place's `at` wins).

### After the second look at the list (2026-12-21, 2.30.0)

Three reports from "Talk about the list", the day after the first shop.

- **A read-out's new foods keep the reader's names** (`talkPlan.js
  buildPlanReview`). The old word matching (`foodName.js foodKey` drops
  "shredded" and "sliced"; `findTemplate`) was still renaming them: he read out
  "32 ounces of shredded cheddar", the reader called it a new food, the app
  turned it into the "Sliced Cheddar" card and added nothing (also "Shredded
  mozzarella" -> "Mozzarella", black "Pepper" -> "Peppers"). The menu then put
  cheddar on the list twice. Now only the very same name is a sighting of an
  existing card. `yarn talk-runs` "LOST BY MEAL HAT" did not show these: it
  compares by the same loose key.
- **The old regulars' rows were still in the list.** `staples.js` kept every
  regular as a permanent row, hidden in a "cupboard" group. Deleting that code
  (2.21) left the rows, which then showed as ordinary rows the conversation
  called "added by hand" (Cheddar Cheese, Veggie Dogs, Shells). Removed.
- **Rows record where they came from**: `addedAt` and `addedOn`
  (`app` | `talk` | `wall`). The conversation is told that
  (`listTalk.js howAdded`), or "nothing recorded" for an older row, and what
  the house holds of each row's food (`inTheHouse`, from the cards), so "why
  eggs?" can be answered from the record. The menu's prompt says a card's
  count is packages and to check the card before listing a food.
- **The conversation and the list together** (`ListTalk.vue`): from 900px
  wide it is a 420px panel on the right, nothing dimmed, the page padded to
  make room and still live; on a phone it stays a sheet with "On the list (N)"
  and the rows' names pinned at its top (tap for all of them).

### A log of everything that changes, and why (2026-12-21, 2.31.0)

Matt: "we should maintain a full log of everything that gets changed and why
so that we can always troubleshoot." Before this, the live menu was
overwritten each time and the list kept no history, so "why did Saturday's
plan ask for eggs?" could not be answered.

- **The list**: `<hat>/changes/<id>` (`store/changeLog.js`): every row added,
  removed, ticked, unticked, recounted, moved or kept, with `by` (app, talk,
  plan, wall, tidy) and `why` (the menu's reason, his words in a
  conversation, "ticked on an earlier day"). Written by the store's
  `updateDBValue` / `mergeDBValue` for any `shopping-list` path
  (`logListWrites`), by the conversation and the plan in the same update as
  the change (`shopPlanWrites` writes its own entries, so the notifications
  Lambda logs too), and by the kitchen tablet (`groceries.js planAdd`).
  ANY NEW WRITER of `shopping-list` must log: go through those two store
  actions or add entries with `listChanges` + `changeWrites`.
- **The house**: `fridge/<key>/history` already recorded every card change
  from the app; the kitchen's "Finished", "We made something else" and "not
  there" now write to it too (`kitchen/menu.js useUp`, `reportMissing`).
- **Every menu is kept whole** at `fridge/<key>/menus/<madeAt>` with `given`:
  the cards it was written from and their counts, the foods kept in, the
  shopping notes, and whether it was asked for (`perishable-vision.js
  keepMenu`). About 40 KB each, never pruned.
- **`yarn trace <food>`** (`scripts/trace.mjs`; `--days N`, `--list` for the
  list's whole log) merges all of it with the conversations and read-outs
  into one timeline. Start there for any "why".
- Nothing was kept before 2026-12-21.

### "Did you get a receipt?" (2026-12-21, 2.32.0)

Matt: a notice "a few hours after I've stopped checking items off the list
that asks me if I did in fact get the receipt if it hasn't seen the receipt
yet ... but if I scan the receipt, then it doesn't bother." A receipt stays
the way food comes in; this is the backstop for a lost one.

- `store/shopTrip.js` (pure, import-free: the push Lambda bundles it).
  `<hat>/shopTrip = { firstTickAt, lastTickAt, items: { rowId: { groceryId,
  name, count } }, receiptAt, done, doneAt }`, kept apart from the list
  because ticked rows clear the next day. A tick on Shopping joins it
  (`tickWrites`; a new trip after 12 quiet hours, a settled one, or a
  receipt), an untick leaves it. Creamery rows never join. A tick within 12
  hours after a receipt is taken as covered by it.
- Reading a receipt (`Fridge.vue confirmScan`) writes `receiptAt`.
- `tripWaiting`: open, three quiet hours since the last tick, under three
  days old, no receipt since the first tick. The sweep (`plan.mjs`, rides on
  "shop", daytime only, once per trip via `state.receiptAskedFor`) says "Did
  you get a receipt? You ticked N things." to `/shopping-list?trip=1`.
  Shopping shows the same box whenever it is waiting, notices on or not.
- "Add them to the house" runs each food through `handAddPlan` and
  `addOrTopUpTimer` with `source: 'trip'` (history: "from the shopping
  list"; flags the menu, like a receipt). "No, I'll scan it" closes it.
- Tests: `tests/unit/shopTrip.spec.js`, `tests/e2e/shop-trip.spec.js`.

### Sheets hold the page still (2026-12-20)

Matt: scrolling in a food's sheet "scrolls the page behind it". Every sheet
and dialog pins the page while open (`utils/scrollLock.js`: the body goes
`position: fixed` at its scroll offset and is put back on close; iOS ignores
`overflow: hidden` on the body). `Modal.vue` and the bug button lock on
their open flag; the v-if'd sheets use the `lockWhileMounted` mixin. A new
sheet needs one of the two, and `overscroll-behavior: contain` on whatever
scrolls inside it. Creamery rows and their sheet link to the item's own page
at the creamery (`creameryItemUrl`; the item number alone opens the right
page, checked live), or the store when the menu named no item.

### Send the order to Carrie (2026-12-21, 2.33.0)

Carrie places the creamery order. The box's button is "Send the order to
Carrie" (it replaced "Open the creamery's store"): `creamery.js orderMessage`
writes one text (the deadline, each item with its amount and its own page)
and it goes to the phone's share sheet; with no share sheet a phone opens a
new text (`smsLink`), a computer copies it. No number is stored (he picks
Carrie in the sheet) and sending ticks nothing: a tick still means it is in
the order. Checked in `tests/e2e/harris-teeter.spec.js`.

### "We ate it" without "Finished" (2026-12-22)

Matt: his daughter cooked grilled cheese and soup from the kitchen screens
and nobody tapped Finished, "and I don't see an easy way to do it"; and "a
notification after ... someone stepped through most/all of the steps ...
Infer when we ate something and ask us how it was."

- The cook screen keeps `<hat>/cooking/kitchen/now` (`store/cookingNow.js`,
  pure, the push Lambda bundles it): the dinner with its `uses`, the step,
  `startedAt`, `at` (last step). Written on open and every step; cleared by
  Finished, stopping, "not there", "We ate it" and "We didn't make it". The
  device's own localStorage resume (forgotten at midnight) is unchanged.
- `unfinished`: still waiting unless something was logged after it started,
  and for three days at most. Tonight on the phone (`components/AteBox.vue`)
  shows it as "Cooked earlier" (or "Cooking now" within 20 minutes of a step)
  with "We ate it" (`kitchen/data.js logAteLater`: exactly logCooked, dated at
  the last step, `saidLater` on the log entry; asks enough? and, for a new
  dinner, again?) and "We didn't make it". The wall's first screen shows the
  same when it is not resuming a cook of its own.
- "We ate something else" on Tonight: the wall's reader (`askCooked`,
  `logMadeElse`) with Tonight / Last night (`date`).
- Notice (`plan.mjs`, rides on "cook", tag `ate`): "How was <dinner>?" an
  hour after the last step of a cook at least 60% through, under 20 hours
  old, 9 am to 10 pm, once per cook (`state.ateAskedFor`), to `/?ate=1`. A
  dinner started on the kitchen screens after 3 pm also stops that day's
  dinner suggestion.
- Tests: `tests/unit/cookingNow.spec.js`, `pushPlan.spec.js` ("how was
  dinner?"), the second cook test in `tests/e2e/tonight.spec.js`.

### Our dinners and Settings (2026-12-22)

Matt: "What we like is just a list of the meals that we seeded with ... will
new meals get added to that as we approve them and eat them and like them?"
and he wasn't sure what Household was for.

- **A new dinner said "Yes, again" becomes one of theirs.** `logCooked`
  (`kitchen/data.js saveKeeper`) writes `store/keeperMeal.js keeperMeal` to
  `<hat>/meals/<id>`, the AddMeal shape: the name, the cards it used matched
  to the catalog by exact name, the menu's steps and finish as `how`, plus
  `fromMenu` (the menu dinner id) and `addedAt`. A dinner said eaten later
  has no steps on its record, so they come from the live menu while it
  still holds that dinner. Not for `standby` (theirs as made) or a name
  already on the list. `cooking/kitchen/tried` still records the verdict.
  Nothing to backfill: no dinner had been said "Yes, again" yet.
- **Renamed:** "What we like" is "Our dinners" (still `/likes`), "Household"
  is "Settings" (still `/meal-hats`; the header button is a gear). Each
  place opens with one line saying what it is for (`screen-purpose`).
  Both briefs (about.js and the kitchen's) say so.

### "How was it?", and two switches of their own (2026-12-22, late)

Matt: the creamery delivery notice came but "I don't see that as an option
in my notifications ... and my wife didn't get it", and after his daughter
made tortellini soup (Finished WAS tapped on the tablet, so nothing asked):
"if we had each gotten a notification that asked us how it went ... whether
we liked it or not, and leave a comment".

- **Two new switches, on until turned off** (`plan.mjs ON_UNLESS_OFF`,
  `wants()`; `utils/push.js kindIsOn`): `ate` ("How was dinner?") and
  `delivery` ("Creamery delivery"). Before, they rode on `cook` and `shop`;
  Carrie had shop off and Matt had cook off. Only an explicit `false` stops
  them, so Notifications.vue saves `false` for these two, never `null`.
- **Reviews**: a kitchen log entry carries `reviews/<uid>` = `{ liked:
  yes|no, comment, at }` or `{ skipped, at }` (`cookingNow.js reviewOf`;
  the wall writes under its own account's uid). Written by Finished
  (CookView: "Did you like it?" for one of theirs, "Make it again?" is the
  like for a new one, and a note), "We ate it", and Tonight's "How was it?"
  card (`AteBox.vue`, `reviewWaiting`: a dinner finished in the last 20
  hours this person hasn't had their say on; Save or Skip).
- **The notice** also comes for a FINISHED dinner (`reviewAskDue`): an hour
  after Finished, once per dinner, not to those already in `reviews`
  (`notice.notTo`). Cutoff is now 11:30 pm (`ATE_UNTIL`).
- **The menu hears them** (`menuRequest` `reviews`, 90 days; menu.js
  "WHAT THEY SAID AFTER DINNER").

### Ask for a dinner (2026-12-23, 2.39.0)

Matt, for Natalie: "say, I want to make chili at some point. And then that
should get put into the mix. You should find a recipe and then suggest one and
we'll sort of put it into the system", on the phone and the kitchen tablet.

- **One record per ask** at `fridge/<key>/wishes/<id>` (`store/wishes.js`,
  pure, the comment at its top is the state list): looking, found, wanted,
  failed, passed, made. In the fridge so the wall's account reaches it too.
- **Finding the recipe** is a fifth pantry job, `kind: 'wish'`
  (`aws-lambda/wish.js`): a web search by Claude for a real published recipe
  that suits the house (Carrie's rule, no cilantro, a weeknight, Harris
  Teeter), then a second read that turns the write-up and the house's cards
  into the suggestion (ingredients tied to cards, what to buy, the method
  retold in our words). `checkWish` keeps the link only if the search really
  returned that page. About 90 seconds. The server writes the answer onto the
  record itself (`perishable-vision.js storeWish`, as the person who asked),
  so nobody has to keep the screen open.
- **The screens:** `components/AskDinner.vue`, one component, at the foot of
  Tonight and behind "Ask for a dinner" on the kitchen's first screen
  (`wall`: dark, bigger, no outside links, "Who's asking?" from names used
  before, since the wall is nobody's account). `kitchen/wishes.js` does the
  reading and writing over the kitchen's REST helpers, which work for both.
  "Yes, put it in" / "Find another" (the turned-down ones are sent as
  `earlier`) / "Never mind"; a search with no answer after ten minutes offers
  "Try again".
- **"Put into the mix" means the menu is told**, not that a meal is written:
  `wishLines` makes one whole line per wanted dinner (who asked, what goes
  in, how) and both menu askers pass them as `asked` (`menuRequest`; menu.js
  "DINNERS SOMEONE IN THE HOUSE ASKED FOR"). The menu puts it in tonight's
  dinners under exactly that name once the house can make it, and until then
  puts what it lacks in `buy` ("for the chili Natalie asked for"), which
  reaches the list at the next "Plan the shop". Saying yes sets `menuWanted`.
  It closes (`made`) when the kitchen log has a dinner of that name
  (`wishesMade`, checked by whoever opens the box); "Yes, again" after
  cooking then makes it one of Our dinners the usual way (keeperMeal.js).
- Dry run on the live house, writing nothing: `npx vite-node
  scripts/wish-try.mjs "chili"`. Tests: `tests/unit/wishes.spec.js`,
  `tests/e2e/ask-dinner.spec.js` (the test plays the server's part).
- First live tries ("chili", 148 cards): a Purdue Extension weeknight chili,
  then America's Test Kitchen's, both on creamery beef so Carrie eats it;
  seven ingredients matched to cards, six things to buy. The search read 74k
  and 121k tokens of web pages (five searches), so an ask costs about 60 to
  90 cents, as much as a menu; `SEARCH_TOOL.max_uses` is the lever. Not yet seen: a real
  ask from a phone or the tablet, and a menu written with one asked for.

### What a dinner is short of (2026-12-29)

A used-up card is deleted, so a dinner that drew on it could only say it
"needs 1 lb" or "something". The menu job now keeps each card's title on its
use (`aws-lambda/menu.js checkMenu`: `uses: [{ cardId, title, amount,
packages }]`); Tonight's "more once you've shopped" and the dinner page read
it when the card is gone. The dinner page marks the short foods "not enough"
and has "Put what's missing on the list" (`store/dinnerMissing.js`, store
`putMissingOnList`): hand rows (no `menuStamp`, so "Plan the shop" leaves
them), `fromMenu` "<amount>: for <dinner>", logged in `changes`, nothing
already waiting doubled. Menus from before keep no titles and their kept
copies (`menus/<madeAt>.given`) list cards by name without ids, so a gone
card on an older menu stays unnamed and off the button until the next menu.
Tests: `tests/unit/dinnerMissing.spec.js`, the first test in
`tests/e2e/tonight.spec.js`.

### "We made it differently" (2026-12-29)

Carrie, on the tablet, the day after: the menu's grilled cheese and soup
became grilled cheese with Swiss (Matt's with ham), on the sourdough and her
own bread, and no soup. Nobody had tapped Finished, and "Cooked earlier" only
offered "We ate it" (would take the soup out too) and "We didn't make it"
(takes nothing). Now it also offers "We made it differently", on the tablet
(`TonightView.vue`) and the phone (`AteBox.vue`): the "something else" reader
(`askCooked`, pantry kind `cooked`) is sent their words after the dinner they
started and what it meant to use (`cookingNow.js differentlySaid`, made on the
phone so the Lambda did not change), and after "That's right" only what it
answered comes out (`data.js logMadeDifferently`): logged `offMenu` with
`instead` (the menu dinner), dated the night of the last step (`nightOf`),
any like and note from the phone's card kept, the cook closed. The tablet's
"We made something else" gained "Tonight / Last night" like the phone's
(last night by default before noon). Test: the last one in
`tests/e2e/tonight.spec.js`.

### "Did you make it as written?" (2026-12-29, 2.42.0)

Carrie, on the tablet: "anytime we make something you should ask if and how
we modify the recipe". Finished (`kitchen/CookView.vue`) asks it first: "Just
like this" or "We changed it". A change is said or typed and goes to the
"something else" reader (`askCooked`, with `differentlySaid` naming the
dinner and what it meant to use); Finished stays disabled until "That's
right", and then only what the reader answered comes out of the house
(`data.js logCooked` `changed: { said, name, uses }`; the log entry keeps
`changed: { said, name }` and stays a menu dinner). Not answering means as
written. On the phone's "Cooked earlier" card (`AteBox.vue`) the same
question's "We changed it" opens "We made it differently". The menu hears
both in `recent` (`menuRequest` `howChanged`). Not done (Matt's call, for
later): "make it this way from now on" for one of Our dinners. Test: the
last one in `tests/e2e/tonight.spec.js` (the reader's stand-in is routed
after the page loads: `**/scan**` also matches app modules).

### What a notification was about (2026-12-30)

Matt: "Sometimes I get a notification, like a red dot on this app, but then
when I click it, there's nowhere in here that indicates what it was notifying
me of ... we should have like a standard way to message in this app." Opening
the app takes the dot and the delivered notices down (`clearBadge`), so the
notice was the only record.

- **Kept per person:** `meal-hat-push` writes each notice it sends to
  `<hat>/push/<uid>/inbox/<key>` = `{ what, title, body, path, at, until,
  about }` before sending (`src/store/inbox.js`, pure, import-free: the Lambda
  bundles it). One key per thing (`dinner-<day>`, `receipt-<first tick>`,
  `ate-<cook start>`, `check`, `shop` ...), so a re-told notice replaces itself.
- **Shown:** `components/NoticeStrip.vue`, inside `Header.vue`, so it is under
  the header of every screen: the newest live entry, when it was sent, how
  many more, a button to where it led (`actionLabel`) and "Done". This is THE
  way the app says "this is what we wanted you for"; use it for any new notice
  rather than a screen-specific banner.
- **Goes when:** Done or the button (deletes the entry); tapping the
  notification itself (its address carries `n=<key>`, `noticePath`; the strip
  deletes that key); the thing is done (each sweep runs `inboxPrune` /
  `resolved` against the facts it just read: dinner logged today, kitchen read
  out, shop planned, receipt scanned or trip settled, delivery put in, this
  person said how dinner was); or it runs out (`until`: dinner, prep and the
  creamery cutoff at the household's midnight, `dayEndsAt` in plan.mjs; "how
  was it?" 20 hours; the rest three days). "Done by doing it" can lag up to
  15 minutes (the sweep).
- The strip retries its listener: one opened before the session settles is
  refused and cancelled for good. The e2e helper `navigateDirectly` clicks any
  "Done" button (a leftover from the tours), so seed an inbox after it.
- The icon's dot still comes off on open; whether it should stay until Done
  is Matt's call, not decided.
- Tests: `tests/unit/inbox.spec.js`, `tests/e2e/notice-strip.spec.js`.
