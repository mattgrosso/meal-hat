import { describe, it, expect, vi } from 'vitest';

vi.mock('@/firebase', () => ({ auth: { currentUser: null }, authReady: Promise.resolve(), useEmulators: false }));
const { readCatalog } = await import('@/kitchen/data.js');

// The wall re-read the 90 KB catalog every minute (2026-12-23): 130 MB a day.
describe("the kitchen's kept copy of the grocery catalog", () => {
  it('asks once, then answers from its copy for ten minutes', async () => {
    const get = vi.fn(async () => ({ milk: { name: 'Milk' } }));
    const first = await readCatalog('hat-a', { now: 1_000_000, get });
    const again = await readCatalog('hat-a', { now: 1_000_000 + 9 * 60 * 1000, get });
    expect(again).toBe(first);
    expect(get).toHaveBeenCalledTimes(1);
    await readCatalog('hat-a', { now: 1_000_000 + 11 * 60 * 1000, get });
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('asks again at once when told the copy is missing something', async () => {
    const get = vi.fn(async () => ({ eggs: { name: 'Eggs' } }));
    await readCatalog('hat-b', { now: 5_000_000, get });
    await readCatalog('hat-b', { now: 5_000_001, get, maxAgeMs: 0 });
    expect(get).toHaveBeenCalledTimes(2);
  });
  it("never hands one household another's copy, and keeps the old copy if a read comes back empty", async () => {
    const get = vi.fn(async (path) => (path.startsWith('hat-c') ? { tea: { name: 'Tea' } } : null));
    await readCatalog('hat-c', { now: 9_000_000, get });
    expect(await readCatalog('hat-d', { now: 9_000_001, get })).toBe(null);
    expect(await readCatalog('hat-c', { now: 9_000_002, get })).toEqual({ tea: { name: 'Tea' } });
    expect(get).toHaveBeenCalledTimes(2);
  });
});
