import { describe, it, expect, vi, beforeEach } from 'vitest';

// The red "1" on the icon: every notice sets it, and opening the app must
// take it off (Matt, 2026-12-19). utils/push.js clearBadge.
vi.mock('../../src/utils/houseShell.js', () => ({
  isNativeShell: () => false,
  nativeDevice: () => null,
  nativePushAvailable: () => false,
  requestNativePush: vi.fn(),
  setNativeBadge: vi.fn(() => true),
  clearNativeNotifications: vi.fn(() => true)
}));

const shell = await import('../../src/utils/houseShell.js');
const { clearBadge } = await import('../../src/utils/push.js');

describe('clearBadge', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('in the iOS app, zeroes the icon and takes delivered notices down', async () => {
    await clearBadge({ inShell: true, nav: {}, win: {} });
    expect(shell.setNativeBadge).toHaveBeenCalledWith(0);
    expect(shell.clearNativeNotifications).toHaveBeenCalled();
  });

  it('on a Home Screen copy, clears the badge and closes what is showing', async () => {
    const close = vi.fn();
    const nav = {
      clearAppBadge: vi.fn(() => Promise.resolve()),
      serviceWorker: { getRegistration: () => Promise.resolve({ getNotifications: () => Promise.resolve([{ close }, { close }]) }) }
    };
    await clearBadge({ inShell: false, nav, win: { Notification: { permission: 'granted' } } });
    expect(nav.clearAppBadge).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(2);
    expect(shell.setNativeBadge).not.toHaveBeenCalled();
  });

  it('never throws where nothing is supported', async () => {
    await expect(clearBadge({ inShell: false, nav: {}, win: {} })).resolves.toBeUndefined();
    const nav = { clearAppBadge: () => { throw new Error('no'); } };
    await expect(clearBadge({ inShell: false, nav, win: {} })).resolves.toBeUndefined();
  });
});
