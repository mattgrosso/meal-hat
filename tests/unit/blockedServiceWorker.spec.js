import { describe, it, expect } from 'vitest';
import { isBlockedRegistration } from '../../src/utils/blockedServiceWorker.js';

// A robot that blocks the service worker is not reported (registerServiceWorker.js).
describe('isBlockedRegistration', () => {
  it('recognises the crash a blocked registration causes', () => {
    expect(isBlockedRegistration(new TypeError("Cannot read properties of undefined (reading 'waiting')"))).toBe(true);
    expect(isBlockedRegistration(new TypeError("Cannot read properties of null (reading 'installing')"))).toBe(true);
    expect(isBlockedRegistration(new TypeError("undefined is not an object (evaluating 'registration.waiting')"))).toBe(true);
  });

  it('leaves every other registration failure to be reported', () => {
    expect(isBlockedRegistration(new TypeError('Failed to register a ServiceWorker: A bad HTTP response code (404)'))).toBe(false);
    expect(isBlockedRegistration(new Error("Cannot read properties of undefined (reading 'waiting')"))).toBe(false);
    expect(isBlockedRegistration(new TypeError("Cannot read properties of undefined (reading 'state')"))).toBe(false);
    expect(isBlockedRegistration(undefined)).toBe(false);
  });
});
