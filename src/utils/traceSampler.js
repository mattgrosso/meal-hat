// Which page loads send a performance trace to Sentry (2026-12-18).
//
// A tenth of them, as before, so Sentry's N+1 and large-payload detectors
// keep auditing the app's database reads — except the kitchen. The kitchen
// wall reads its handful of small nodes (meals, recipes, log, catalog,
// fridge key, cards, the menu and its two flags) over REST in one burst
// every three minutes, all day, by design (src/kitchen/db.js). Sentry calls
// that burst an "N+1 API Call" and reopened it each time it was closed;
// there is nothing to merge, so the kitchen sends no traces at all.
// Errors from the kitchen still reach Sentry: this is only tracing.

export const TRACE_RATE = 0.1;

export function isKitchen (name, hash) {
  return /^\/kitchen\b/.test(String(name || '')) || /^#\/kitchen\b/.test(String(hash || ''));
}

/** Sentry `tracesSampler`. `hash` is the page's location.hash at sampling time. */
export function traceSampler (context = {}, hash = typeof window !== 'undefined' ? window.location.hash : '') {
  return isKitchen(context.name, hash) ? 0 : TRACE_RATE;
}
