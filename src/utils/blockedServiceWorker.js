// True when register-service-worker crashed because the browser handed back
// no registration at all: it reads `registration.waiting` straight off what
// `navigator.serviceWorker.register()` resolved with. A real browser always
// resolves with a registration or rejects; only an automated one that blocks
// service workers (Playwright: "Service Worker registration blocked by
// Playwright") resolves with nothing. isTestBrowser() keeps Sentry out of
// robots that admit to it; 2026-12-17 one hid `navigator.webdriver` and the
// crash reached Sentry again. So this one shape is logged as a warning,
// which Sentry does not capture, and every other registration failure stays
// a console.error and is still reported.
export function isBlockedRegistration (error) {
  if (!(error instanceof TypeError)) return false;
  return /of (undefined|null) \(reading '(waiting|installing)'\)|(undefined|null) is not an object \(evaluating '[^']*\.(waiting|installing)'\)/.test(error.message || '');
}
