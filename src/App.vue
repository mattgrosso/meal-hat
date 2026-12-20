<template>
  <div class="meal-hat" :class="{ 'has-tabbar': showTabs }">
    <!-- The pinned strip at the top of the screen; see .top-strip below. -->
    <div class="top-strip"></div>
    <router-view @showToast="showToast"></router-view>
    <BugReportButton/>
    <BugResolutionNotice/>
    <!-- Only inside the iOS shell on the Duo: the phone's column is the navigation. -->
    <ShellColumn v-if="inShell && $store.state.userEmail && !['/login', '/native-signin'].includes($route.path)"/>
    <!-- Everywhere else on a phone: the four places along the bottom. Not on
         the wall, not signed out, and not where the Duo's column has them. -->
    <TabBar v-if="showTabs"/>
    <div class="toast" role="alert" aria-live="assertive" aria-atomic="true" id="myToast">
      <div class="toast-body">
        {{toastMessage}}
      </div>
    </div>
  </div>
</template>

<script>
import { Toast } from 'bootstrap';
import BugReportButton from '@/components/BugReportButton.vue';
import BugResolutionNotice from '@/components/BugResolutionNotice.vue';
import ShellColumn from '@/components/ShellColumn.vue';
import TabBar from '@/components/TabBar.vue';
import { isNativeShell, onNativeForeground } from '@/utils/houseShell.js';
import { flushStashedBugReports } from '@/utils/bugReports.js';
import { clearBadge } from '@/utils/push.js';
import { startStallWatch } from '@/utils/stallWatch.js';
import {
  entryBundleFromHtml,
  entryBundleFromScripts,
  isSafeMomentForReload,
  reloadForUpdate,
  shouldAutoAttempt,
  cacheBustedUrl,
  waitForNewWorker
} from '@/utils/appUpdate.js';

// How long after opening or foregrounding the app still counts as a "fresh
// moment" — nothing is in flight yet, so an update can simply be applied.
const FRESH_MOMENT_MS = 5000;

// How long the user has to have done nothing before a reload counts as
// unnoticeable, once the fresh moment has passed.
const QUIET_STRETCH_MS = 25000;

// How often we re-check whether that quiet stretch has arrived.
const QUIET_POLL_MS = 5000;

// Backstop check, for an installed PWA left open and foregrounded for hours
// with no lifecycle event ever firing.
const PERIODIC_CHECK_MS = 30 * 60 * 1000;

// THE KITCHEN WALL (2026-10-11). A tablet in Fully Kiosk that is never closed,
// never foregrounded and never touched: none of the phone triggers fire, and
// Matt was still looking at the old wall long after a deploy. So on the wall
// the check runs every 2 minutes, an update is applied at once (there is no
// typing to protect), a reload that did not land is retried after 10, and the
// page reloads itself at 4am anyway in case anything else ever goes stale.
const WALL_CHECK_MS = 2 * 60 * 1000;
const WALL_RETRY_MS = 10 * 60 * 1000;
const WALL_NIGHTLY_HOUR = 4;
// The kitchen wall (its address carries the wall's key, ?kd=).
const isWallDisplay = () =>
  /^#\/kitchen/.test(window.location.hash) && new URLSearchParams(window.location.search).has('kd');

export default {
  name: 'MealHat',
  components: {
    BugReportButton,
    BugResolutionNotice,
    ShellColumn,
    TabBar
  },
  computed: {
    // Signed in, on a phone screen. (The wall is never signed in as a person.)
    showTabs () {
      return Boolean(this.$store.state.userEmail) && !['/login', '/native-signin', '/kitchen'].includes(this.$route.path) && !isWallDisplay();
    }
  },
  data () {
    return {
      inShell: isNativeShell(),
      toastMessage: "",
      lastActivityAt: Date.now(),
      lastBecameVisibleAt: Date.now(),
      deployedBundleSeen: null,
      autoUpdateTimer: null
    }
  },
  watch: {
    // Apply an update the moment it is spotted at a fresh moment (just opened
    // or just foregrounded — nothing is in progress), otherwise after ~25s of
    // no interaction, and never while typing, in a modal, mid-tour, or with a
    // screen holding something only memory knows about.
    '$store.state.updateAvailable' (available) {
      if (!available) return;
      this.armAutoUpdate();
    }
  },
  async mounted () {
    this.stopStallWatch = startStallWatch(this.$store, this.$router);
    // Drain anything filed while offline. Fire-and-forget: a failure here just
    // leaves the stash for the next launch, and must never block startup.
    flushStashedBugReports().catch(() => {});
    // The icon's badge comes off whenever the app is opened or comes forward.
    clearBadge();

    // visibilitychange alone is unreliable on iOS, particularly for a
    // home-screen-installed PWA — it is a long-standing WebKit quirk that it
    // sometimes just does not fire when the app is brought back to the
    // foreground. pageshow and window focus are more consistent there, and the
    // interval is a backstop that depends on no lifecycle event at all.
    // Between the four, an update gets picked up even if any single trigger
    // never fires. This app lives on a home screen; that is not theoretical.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        clearBadge();
        this.lastBecameVisibleAt = Date.now();
        this.checkForUpdate();
      }
    });
    window.addEventListener('pageshow', () => {
      this.lastBecameVisibleAt = Date.now();
      this.checkForUpdate();
    });
    window.addEventListener('focus', this.checkForUpdate);
    // The iOS shell says when the app comes forward (its web view may not).
    onNativeForeground(() => {
      clearBadge();
      this.lastBecameVisibleAt = Date.now();
      this.checkForUpdate();
    });

    // Activity signals for the quiet-moment detector. Passive: these must
    // never delay a scroll on a phone.
    ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((eventName) => {
      window.addEventListener(eventName, this.noteActivity, { passive: true });
    });

    this.loadedAt = Date.now();
    this.lastPeriodicCheckAt = Date.now();
    setInterval(() => {
      const wall = isWallDisplay();
      if (wall || Date.now() - this.lastPeriodicCheckAt >= PERIODIC_CHECK_MS) {
        this.lastPeriodicCheckAt = Date.now();
        this.checkForUpdate();
      }
      // Nightly backstop for the wall: reload once in the 4am hour, if it has
      // been up since before then.
      if (wall && new Date().getHours() === WALL_NIGHTLY_HOUR && Date.now() - this.loadedAt > 2 * 60 * 60 * 1000) {
        window.location.replace(cacheBustedUrl(window.location.href));
      }
    }, WALL_CHECK_MS);
  },
  methods: {
    noteActivity () {
      this.lastActivityAt = Date.now();
    },
    async checkForUpdate () {
      if ('serviceWorker' in navigator) {
        try {
          const registration = await navigator.serviceWorker.getRegistration();
          if (registration) {
            await registration.update();
          }
        } catch {
          // Best-effort — a failed check just means the next trigger tries
          // again, rather than blocking anything the user is doing.
        }
      }

      await this.checkDeployedBundle();
    },
    /**
     * Notices a new deploy by comparing bundle filenames, independent of any
     * service worker state.
     *
     * The service worker's `updated()` hook only fires while a new worker sits
     * in the `installed` state — but this app builds with `skipWaiting: true`
     * (vite.config.mjs, load-bearing against the 2026-08-19 reload loop), so a
     * new worker activates itself immediately instead of waiting. That makes
     * the hook a race the app often loses: you get the new version, you just
     * do not get told. Comparing what the server serves against what this page
     * actually loaded does not depend on that timing at all.
     *
     * The cache-busting param matters: the `meal-hat-pages` runtime cache is
     * NetworkFirst on navigations, and this is not a navigation — a unique
     * query plus `no-store` is what guarantees a fresh read of index.html
     * rather than whatever a cache decides to answer with.
     */
    async checkDeployedBundle () {
      if (this.$store.state.updateAvailable) {
        return;
      }

      const runningBundle = this.currentBundleName();
      if (!runningBundle) {
        return;
      }

      try {
        const response = await fetch(`${process.env.BASE_URL || '/'}index.html?updateCheck=${Date.now()}`, { cache: 'no-store' });
        if (!response.ok) {
          return;
        }
        const deployedBundle = entryBundleFromHtml(await response.text());
        if (deployedBundle && deployedBundle !== runningBundle) {
          this.deployedBundleSeen = deployedBundle;
          this.$store.commit('setUpdateAvailable', true);
        }
      } catch {
        // Offline, blocked, or the check simply failed — try again next time.
      }
    },
    /** The app bundle THIS page is running, read off its own script tags. */
    currentBundleName () {
      return entryBundleFromScripts(
        Array.from(document.querySelectorAll('script[src]'))
          .map((script) => script.getAttribute('src'))
      );
    },
    armAutoUpdate () {
      const target = this.deployedBundleSeen || 'unknown';

      // The wall: nobody types on it, so apply now, past any cache.
      if (isWallDisplay()) {
        if (!shouldAutoAttempt(target, window.sessionStorage, { retryAfterMs: WALL_RETRY_MS })) {
          // Tried this version within the last few minutes. Look again on the
          // next check rather than stopping for good.
          this.$store.commit('setUpdateAvailable', false);
          return;
        }
        waitForNewWorker().then(() => window.location.replace(cacheBustedUrl(window.location.href)));
        return;
      }

      if (!shouldAutoAttempt(target)) return; // once per version, never a loop

      // Fresh moment (just opened or just foregrounded): nothing is in flight
      // yet — apply right away.
      const fresh = Date.now() - (this.lastBecameVisibleAt || 0) < FRESH_MOMENT_MS;
      if (fresh && isSafeMomentForReload()) {
        reloadForUpdate();
        return;
      }

      // Otherwise: wait for a quiet stretch. The timer keeps running until one
      // arrives, so an app parked on a screen that is never safe simply
      // updates the moment the user leaves it.
      if (this.autoUpdateTimer) clearInterval(this.autoUpdateTimer);
      this.autoUpdateTimer = setInterval(() => {
        const quiet = Date.now() - this.lastActivityAt > QUIET_STRETCH_MS;
        if (quiet && isSafeMomentForReload()) {
          clearInterval(this.autoUpdateTimer);
          this.autoUpdateTimer = null;
          reloadForUpdate();
        }
      }, QUIET_POLL_MS);
    },
    showToast (config) {
      this.toastMessage = config.message;
      const toastEl = document.getElementById('myToast');
      const toast = new Toast(toastEl, {
        autohide: true,
        delay: config.delay || 5000
      });
      toast.show();

      setTimeout(() => {
        this.toastMessage = "";
      }, config.delay + 100 || 5100);
    },
  },
}
</script>

<style lang="scss">
:root {
  /* Every safe-area inset in this app goes through these, so one measurement
     can adjust them in one place. Requires viewport-fit=cover in index.html —
     without it iOS reports 0 here. */
  --safe-top: env(safe-area-inset-top, 0);
  /* iOS 26+ paints a Liquid Glass band over the top edge, and the safe-area
     inset does NOT grow to cover it: measured on an iPhone 16 Pro the band
     reaches ~96pt while env(safe-area-inset-top) reports 59. Padding by the
     inset alone therefore still leaves header content inside the band.
     30px is the settled value - enough to clear it where it actually shows,
     without the dead space a larger figure left at the top. */
  --band-top: calc(var(--safe-top) + 30px);
  --safe-bottom: env(safe-area-inset-bottom, 0);
}

body {
  touch-action: manipulation;
}

/* The strip behind the iPhone's clock is the BODY's colour (2026-10-13).
   Safari 26 tints that strip from the page background and no longer honours
   theme-color, so with Bootstrap's white body the navy header seemed to fade
   into white at the very top. The body is the header's navy, and the app's
   own root paints every screen white below it, so nothing else changes.
   `html body` outweighs the reboot's plain `body` whatever order the sheets
   load in. */
html body {
  background-color: #274C77;
}

.meal-hat {
  background-color: #fff;
  min-height: 100vh;
  min-height: 100dvh;
}

/* A navy strip pinned behind the iPhone's clock (2026-12-01). iOS 26+ fades
   whatever scrolls under the top edge of an installed web app. On Next Seat
   Over and Movie Hat a solid bar pinned at the top cured it (Matt: "much
   better"). Meal Hat's header is too tall to pin whole, so this pins only a
   strip in the header's navy; the page scrolls under it. This is the trial
   of the strip-only version, the one Cinema Roll and the games would use.
   A strip only as tall as the status bar changed nothing (1.44.2, Matt: "the
   top edge is fuzzy"), so it is now as tall as the fade itself (--band-top),
   which is the empty navy above the title anyway. On the wall tablet the
   inset is 0, so it is switched off there.
   1.44.4 drew it as a ::before with pointer-events: none, and iOS ignored
   it: the page still showed, fuzzy, above the strip. iOS seems to pick the
   edge colour from a real pinned element it can hit, as on the two apps
   where this works. So: a real div, and it takes taps. */
/* Only in the Home Screen app: that is where the fade is. */
@media (display-mode: standalone) {
  .top-strip {
    background-color: #274C77;
    height: var(--band-top);
    left: 0;
    position: fixed;
    right: 0;
    top: 0;
    z-index: 1030;
  }
}

body.kitchen-body .top-strip {
  display: none;
}

/* The kitchen's black has to show through the white root. */
body.kitchen-body .meal-hat {
  background-color: transparent;
}

#app {
  font-family: "Mulish", sans-serif;

  .btn-primary {
    background: #408558;
    border-color: #408558;
  }

  .btn-secondary {
    background: #274C77;
    border-color: #274C77;
  }

  .btn-tertiary {
    background: #91C4F2;
    border-color: #91C4F2;
  }

  .btn-success {
    background: #FE7F2D;
    border-color: #FE7F2D;
    color: white;
  }

  .btn-warning {
    background: #F8333C;
    border-color: #F8333C;
    color: white;
  }

  /* A sheet's close X and title stay below the iPhone's status area (EDGE-RULES.md E1). */
  .modal { padding-top: var(--safe-top); padding-bottom: var(--safe-bottom); }
  .toast.show {
    position: absolute;
    top: calc(var(--safe-top) + 16px);
    width: 80%;
    left: 50%;
    transform: translateX(-50%);
  }
}


.shepherd-element.shepherd-has-title {
  margin-top: 15px;

  &[data-popper-placement^="top"] {
    margin-top: -15px;

    .shepherd-arrow::before {
      background-color: white !important;
    }
  }

  .shepherd-arrow::before {
    background-color: #274C77 !important;
  }

  .shepherd-content {
    .shepherd-header {
      align-items: center;
      background: #274C77;
      display: flex;
      padding: 12px;

      .shepherd-title {
        align-items: center;
        color: white;
        display: flex;
        font-size: 1.2rem;
        width: 75%;
      }

      .shepherd-cancel-icon {
        align-items: center;
        color: white;
        display: flex;
        height: 20px;
        justify-content: center;
        width: 20px;

        span {
          align-items: center;
          display: flex;
          font-size: 25px;
          height: 18px;
          justify-content: center;
          position: relative;
          top: -1px;
          width: 18px;
        }
      }
    }

    .shepherd-text {
      font-size: 0.9rem;
    }

    .shepherd-footer {
      padding: 6px;
    }
  }
}
</style>
