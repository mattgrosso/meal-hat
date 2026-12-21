import { describe, it, expect, beforeEach } from 'vitest';
import { lockScroll, unlockScroll, scrollLocked } from '@/utils/scrollLock.js';

function fakePage (y = 300) {
  const attrs = {};
  const body = {
    style: {},
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = v; body.style = {}; },
    removeAttribute: (k) => { delete attrs[k]; body.style = {}; }
  };
  const win = { scrollY: y, scrolledTo: null, scrollTo (x, top) { this.scrolledTo = top; } };
  return { doc: { body }, win };
}

describe('scrollLock', () => {
  let page;
  beforeEach(() => { page = fakePage(); });

  it('pins the page where it was and puts the scroll back on release', () => {
    lockScroll('a', page.doc, page.win);
    expect(page.doc.body.style.position).toBe('fixed');
    expect(page.doc.body.style.top).toBe('-300px');
    expect(scrollLocked()).toBe(true);
    unlockScroll('a', page.doc, page.win);
    expect(page.doc.body.style.position).toBeUndefined();
    expect(page.win.scrolledTo).toBe(300);
    expect(scrollLocked()).toBe(false);
  });

  it('stays locked until the last sheet closes', () => {
    lockScroll('sheet', page.doc, page.win);
    lockScroll('bug', page.doc, page.win);
    unlockScroll('bug', page.doc, page.win);
    expect(page.doc.body.style.position).toBe('fixed');
    unlockScroll('sheet', page.doc, page.win);
    expect(scrollLocked()).toBe(false);
  });

  it('ignores a release it never locked', () => {
    unlockScroll('never', page.doc, page.win);
    expect(page.win.scrolledTo).toBe(null);
  });
});
