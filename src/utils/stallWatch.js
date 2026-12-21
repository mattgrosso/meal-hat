// Reports the page freezing (2026-12-16). On Matt's Duo the page stopped
// answering for six seconds after he came back to it, so taps on What we like
// and Household did nothing; the shell's journal recorded it ("busy 6s"), but
// neither Chrome nor WebKit on the laptop could reproduce it with the same
// data. So the page watches itself: a 250 ms heartbeat, and a gap of over two
// seconds while the page is in front goes to Sentry (console.error is the
// house channel) with the screen and the last things the store did.
const BEAT_MS = 250;
const STALL_MS = 2000;
const RECENT = 12;

export function startStallWatch (store, router) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const recent = [];
  const note = (what) => { recent.push(`${Math.round(performance.now())} ${what}`); if (recent.length > RECENT) recent.shift(); };
  const offActions = store.subscribeAction({ before: (action) => note(`action ${action.type}`) });
  const offMutations = store.subscribe((mutation) => note(`mutation ${mutation.type}`));
  const offRoute = router.afterEach((to) => note(`route ${to.path}`));

  // Gaps that start while hidden are the phone pausing the page, not a freeze.
  let visibleSince = document.visibilityState === 'visible' ? performance.now() : Infinity;
  const onVisibility = () => {
    visibleSince = document.visibilityState === 'visible' ? performance.now() : Infinity;
    note(`visibility ${document.visibilityState}`);
  };
  document.addEventListener('visibilitychange', onVisibility);

  let last = performance.now();
  let reported = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    const gap = now - last;
    last = now;
    if (gap < STALL_MS || document.visibilityState !== 'visible') return;
    if (now - gap < visibleSince) return; // the gap began before it came forward
    if (reported >= 3) return; // a few per page load is plenty
    reported += 1;
    const route = router.currentRoute.value.path;
    // The screen goes in the words too: Sentry titles an event by its text,
    // and the details object alone arrived as "[object Object]".
    console.error(`Page stalled ${(gap / 1000).toFixed(1)}s on ${route}`, {
      route,
      sinceVisibleMs: Math.round(now - visibleSince),
      recent: recent.slice()
    });
  }, BEAT_MS);

  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    offActions(); offMutations(); offRoute();
  };
}

// Only while someone is signed in (2026-12-21). The freeze it hunts is in the
// household's signed-in app; a signed-out page is the sign-in screen, and the
// one report from there came from a robot on a throttled Linux Chrome loading
// the new address, where a two-second pause means nothing.
export function stallWatchWhileSignedIn (store, router) {
  let stop = null;
  const follow = (signedIn) => {
    if (signedIn && !stop) stop = startStallWatch(store, router);
    else if (!signedIn && stop) { stop(); stop = null; }
  };
  const offWatch = store.watch((state) => Boolean(state.userEmail), follow, { immediate: true });
  return () => { offWatch(); follow(false); };
}
