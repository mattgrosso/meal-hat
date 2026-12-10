// The iOS shell (ios/) is only Matt's. Everyone else must see no difference.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isNativeShell, markNativeShell, nativePushAvailable } from '../../src/utils/houseShell.js';
import { emailHash, handBackUrl, isOwner } from '../../src/utils/shellHandoff.js';

const read = (f) => readFileSync(resolve(process.cwd(), f), 'utf8');
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';

describe('the shell changes nothing for anyone else', () => {
  it('every shell style starts with html.native-shell', () => {
    const selectors = read('src/assets/scss/shell.css').replace(/\/\*[\s\S]*?\*\//g, '').split('}').flatMap((r) => r.split('{')[0].split(',')).map((s) => s.trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(10);
    for (const s of selectors) expect(s).toMatch(/^html\.native-shell/);
  });
  it('an ordinary browser is not the shell, and the module does nothing there', () => {
    expect(isNativeShell(SAFARI)).toBe(false);
    expect(isNativeShell(`${SAFARI} HouseShell/1`)).toBe(true);
    const added = [];
    expect(markNativeShell({ classList: { add: (c) => added.push(c) } })).toBe(false);
    expect(added).toEqual([]);
    expect(nativePushAvailable()).toBe(false);
  });
  it('the column is mounted only in the shell', () => {
    expect(read('src/App.vue')).toMatch(/<ShellColumn v-if="inShell && /);
  });
});

describe('the sign-in hand-off', () => {
  it('hands tokens back only for the owner', async () => {
    expect(await isOwner('someone@example.com')).toBe(false);
    expect(await isOwner('')).toBe(false);
    expect(await isOwner('A@B.co ', [await emailHash('a@b.co')])).toBe(true);
  });
  it('goes back to the shell through its own scheme', () => {
    expect(handBackUrl({ idToken: 'a b', accessToken: 'c' })).toBe('mealhat://auth#idToken=a+b&accessToken=c');
  });
});
