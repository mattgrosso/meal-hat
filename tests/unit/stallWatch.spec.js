import { describe, it, expect, vi, afterEach } from 'vitest';
import { startStallWatch, stallWatchWhileSignedIn } from '../../src/utils/stallWatch.js';

const fakeStore = () => ({ subscribeAction: () => () => {}, subscribe: () => () => {} });
const fakeRouter = () => ({ afterEach: () => () => {}, currentRoute: { value: { path: '/likes' } } });

describe('stallWatch', () => {
  const handlers = {};
  globalThis.window = globalThis.window || globalThis;
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (name, fn) => { handlers[name] = fn; },
    removeEventListener: (name) => { delete handlers[name]; }
  };
  const cameForward = () => handlers.visibilitychange && handlers.visibilitychange();

  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('reports a long gap while the page is in front, with the screen', () => {
    vi.useFakeTimers();
    let now = 10000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stop = startStallWatch(fakeStore(), fakeRouter());
    now += 250; vi.advanceTimersByTime(250);
    expect(error).not.toHaveBeenCalled();
    now += 6000; vi.advanceTimersByTime(250);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toBe('Page stalled 6.0s on /likes');
    expect(error.mock.calls[0][1].route).toBe('/likes');
    stop();
  });

  it('says nothing for a gap that began before the page came forward', () => {
    vi.useFakeTimers();
    let now = 10000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stop = startStallWatch(fakeStore(), fakeRouter());
    now += 30000;
    cameForward(); // it just came forward
    vi.advanceTimersByTime(250);
    expect(error).not.toHaveBeenCalled();
    stop();
  });

  it('never starts on a signed-out page, and starts once someone signs in', () => {
    vi.useFakeTimers();
    let now = 10000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const state = { userEmail: '' };
    let watcher = null;
    const store = {
      ...fakeStore(),
      watch: (getter, cb, opts) => {
        watcher = () => cb(getter(state));
        if (opts && opts.immediate) watcher();
        return () => { watcher = null; };
      }
    };
    const stop = stallWatchWhileSignedIn(store, fakeRouter());
    now += 6000; vi.advanceTimersByTime(250);
    expect(error).not.toHaveBeenCalled();
    state.userEmail = 'someone@example.com'; watcher();
    now += 250; vi.advanceTimersByTime(250);
    now += 6000; vi.advanceTimersByTime(250);
    expect(error).toHaveBeenCalledTimes(1);
    state.userEmail = ''; watcher();
    now += 6000; vi.advanceTimersByTime(250);
    expect(error).toHaveBeenCalledTimes(1);
    stop();
  });
});
