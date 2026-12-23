import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { LOOKING_MS, lookAgain, neverMind, newWish, recipeStanding, sayYes, wishLines, wishRequest, wishesMade, wishesToShow } from '@/store/wishes.js';
import { menuRequest } from '@/store/menu.js';

const require = createRequire(import.meta.url);
const { buildSearchPrompt, buildSuggestPrompt, checkWish, urlsFound, wishRequestError } = require('../../aws-lambda/wish.js');
const { buildMenuPrompt, menuRequestError } = require('../../aws-lambda/menu.js');
const { pantryRequestError } = require('../../aws-lambda/pantry.js');

// Matt, 2026-12-23, for Natalie: "say, I want to make chili at some point.
// And then that should get put into the mix. You should find a recipe and
// then suggest one and we'll sort of put it into the system."

const NOW = Date.UTC(2026, 11, 23, 23, 0);
const recipe = {
  name: 'Three-Bean Chili',
  line: 'A mild one-pot chili.',
  minutes: 45,
  handsOn: 15,
  source: { title: 'Weeknight Chili', site: 'A Test Kitchen', url: 'https://example.com/chili' },
  ingredients: [{ name: 'kidney beans', amount: '2 cans' }, { name: 'onion', amount: '1', cardId: 'onion', have: 'Yellow Onions' }, { name: 'chili powder', amount: '2 tsp', basic: true }],
  buy: [{ name: 'kidney beans', amount: '2 cans', shop: 'store' }],
  how: '1. Soften the onion. 2. Add the rest and simmer 25 minutes.',
  forCarrie: ''
};
const inventory = [{ id: 'onion', title: 'Yellow Onions', quantity: 2 }, { id: 'toms', title: 'Diced Tomatoes', quantity: 1 }];

describe('asking for a dinner', () => {
  it('a new ask starts out being looked for, under the name of who asked', () => {
    const wish = newWish({ said: '  chili   please ', who: 'Natalie', by: 'uid1', now: NOW, id: 'w1' });
    expect(wish).toEqual({ id: 'w1', said: 'chili please', who: 'Natalie', by: 'uid1', at: NOW, status: 'looking', lookingSince: NOW });
    expect(newWish({ said: '   ' })).toBeNull();
  });

  it('shows what is still open, newest first, and notices a search that never came back', () => {
    const wishes = {
      a: { id: 'a', said: 'chili', at: NOW - 5000, status: 'found', recipe },
      b: { id: 'b', said: 'soup', at: NOW - 1000, status: 'looking', lookingSince: NOW - 1000 },
      c: { id: 'c', said: 'pie', at: NOW - LOOKING_MS - 60000, status: 'looking', lookingSince: NOW - LOOKING_MS - 60000 },
      d: { id: 'd', said: 'stew', at: NOW, status: 'passed' },
      e: { id: 'e', said: 'tacos', at: NOW, status: 'made' }
    };
    const shown = wishesToShow(wishes, NOW);
    expect(shown.map((w) => w.id)).toEqual(['b', 'a', 'c']);
    expect(shown.find((w) => w.id === 'c').stuck).toBe(true);
    expect(shown.find((w) => w.id === 'b').stuck).toBe(false);
  });

  it('"Find another" remembers what was turned down so the same one does not come back', () => {
    const patch = lookAgain({ id: 'a', said: 'chili', status: 'found', recipe, earlier: ['An Older One'] }, NOW);
    expect(patch).toMatchObject({ status: 'looking', lookingSince: NOW, recipe: null, error: null });
    expect(patch.earlier).toEqual(['An Older One', 'Weeknight Chili']);
    expect(sayYes(NOW)).toEqual({ status: 'wanted', wantedAt: NOW });
    expect(neverMind(NOW).status).toBe('passed');
  });

  it('what is sent to the search: the ask, the house, their dinners by name', () => {
    const { pantry } = menuRequest({ timers: { onion: { title: 'Yellow Onions', quantity: 2 } }, meals: { m: { id: 'm', name: 'Pesto Pasta', ingredients: [] } } });
    const request = wishRequest({ id: 'a', said: 'chili', who: 'Natalie', earlier: ['Weeknight Chili'] }, pantry);
    expect(request).toMatchObject({ kind: 'wish', said: 'chili', who: 'Natalie', meals: ['Pesto Pasta'], earlier: ['Weeknight Chili'] });
    expect(request.inventory[0].title).toBe('Yellow Onions');
    expect(pantryRequestError(request)).toBeNull();
    expect(wishRequestError({ ...request, said: '' }).error).toMatch(/Say what/);
  });

  it('a wanted dinner is closed once the kitchen has logged it', () => {
    const wishes = { a: { id: 'a', said: 'chili', status: 'wanted', wantedAt: NOW, recipe }, b: { id: 'b', said: 'soup', status: 'found', recipe: { ...recipe, name: 'Soup' } } };
    expect(wishesMade(wishes, { x: { name: 'three-bean chili', date: '2026-12-26' } }, NOW)).toEqual([{ id: 'a', madeAt: NOW }]);
    expect(wishesMade(wishes, { x: { name: 'Three-Bean Chili', date: '2026-12-01' } }, NOW), 'cooked before they asked does not count').toEqual([]);
    expect(wishesMade(wishes, { x: { name: 'Soup', date: '2026-12-26' } }, NOW), 'only ones they said yes to').toEqual([]);
  });

  it('the suggestion reads as "already in the house" and "to buy"', () => {
    expect(recipeStanding(recipe)).toEqual({ have: ['Yellow Onions'], buy: ['kidney beans (2 cans)'] });
  });
});

describe('the menu hears about dinners they said yes to', () => {
  const wishes = { a: { id: 'a', said: 'chili', who: 'Natalie', status: 'wanted', wantedAt: NOW, recipe }, b: { id: 'b', said: 'soup', status: 'found', recipe } };

  it('one whole line per wanted dinner: who asked, what goes in, how', () => {
    const lines = wishLines(wishes);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Three-Bean Chili (Natalie asked for "chili" on 2026-12-23)');
    expect(lines[0]).toContain('takes 2 cans kidney beans, 1 onion, 2 tsp chili powder');
    expect(lines[0]).toContain('how: 1. Soften the onion.');
  });

  it('rides along in the menu request and is told to the menu as asked for', () => {
    const { pantry } = menuRequest({ timers: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((id) => [id, { title: `Food ${id}` }])), asked: wishLines(wishes) });
    expect(pantry.asked).toHaveLength(1);
    expect(menuRequestError(pantry)).toBeNull();
    const prompt = buildMenuPrompt(pantry);
    expect(prompt).toContain('DINNERS SOMEONE IN THE HOUSE ASKED FOR');
    expect(prompt).toContain('Three-Bean Chili (Natalie asked for "chili"');
    expect(prompt).toContain('under EXACTLY the name given');
    expect(menuRequest({ timers: {} }).pantry.asked, 'nothing asked for, nothing sent').toBeUndefined();
    expect(buildMenuPrompt({ inventory: pantry.inventory }), 'no section when nothing was asked for').not.toContain('a recipe was found and they said yes');
  });
});

describe('what the server keeps of a found recipe', () => {
  const parsed = {
    understood: true,
    reply: '',
    name: 'Three-Bean Chili',
    line: 'Mild.',
    minutes: 45,
    handsOn: 15,
    sourceTitle: 'Weeknight Chili',
    sourceSite: 'A Test Kitchen',
    sourceUrl: 'https://www.example.com/chili/?utm=x',
    ingredients: [{ name: 'onion', amount: '1', cardId: '[onion]', basic: false }, { name: 'ghost pepper', amount: '1', cardId: 'not-a-card', basic: false }, { name: 'salt', amount: 'to taste', cardId: '', basic: true }],
    buy: [{ name: 'ghost pepper', amount: '1', shop: 'store' }, { name: 'ground beef', amount: '1 lb', shop: 'creamery' }],
    how: '1. Cook it.',
    forCarrie: ''
  };

  it('ties an ingredient to a card only when that card exists, brackets or not', () => {
    const { understood, recipe: kept } = checkWish(parsed, { inventory, urls: new Set(['https://example.com/chili']) });
    expect(understood).toBe(true);
    expect(kept.ingredients[0]).toEqual({ name: 'onion', amount: '1', cardId: 'onion', have: 'Yellow Onions' });
    expect(kept.ingredients[1]).toEqual({ name: 'ghost pepper', amount: '1' });
    expect(kept.ingredients[2].basic).toBe(true);
    expect(kept.buy.map((b) => b.shop)).toEqual(['store', 'creamery']);
  });

  it('keeps the link only when the search really returned that page', () => {
    expect(checkWish(parsed, { inventory, urls: new Set(['https://example.com/chili']) }).recipe.source.url).toBe('https://example.com/chili');
    const none = checkWish(parsed, { inventory, urls: new Set(['https://example.com/other']) }).recipe;
    expect(none.source.url, 'an address the search never saw is dropped').toBeUndefined();
    expect(none.source.site, 'the recipe is still shown, with where it is from').toBe('A Test Kitchen');
  });

  it('says so plainly when nothing was found, or the recipe came back hollow', () => {
    expect(checkWish({ understood: false, reply: 'That is not a dinner.' }).reply).toBe('That is not a dinner.');
    expect(checkWish({ ...parsed, how: '' }, { inventory }).understood).toBe(false);
    expect(checkWish({ ...parsed, ingredients: [] }, { inventory }).understood).toBe(false);
  });

  it('collects the addresses from the search results only', () => {
    const urls = urlsFound([{ type: 'text', text: 'see https://nope.example' }, { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://a.example/x' }, { type: 'web_search_result', url: 'https://b.example/y' }] }, { type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error' } }]);
    expect([...urls]).toEqual(['https://a.example/x', 'https://b.example/y']);
  });

  it('the search is told the house rules and what was already turned down', () => {
    const search = buildSearchPrompt({ said: 'chili', who: 'Natalie', meals: ['Pesto Pasta'], earlier: ['Weeknight Chili'], today: '2026-12-23' });
    expect(search).toContain('"chili"');
    expect(search).toContain('by Natalie');
    expect(search).toContain('Carrie is vegetarian');
    expect(search).toContain('cilantro');
    expect(search).toContain('- Weeknight Chili');
    expect(search).toContain('do not copy the page');
    const suggest = buildSuggestPrompt({ said: 'chili', inventory, found: 'THE WRITE-UP' });
    expect(suggest).toContain('[onion] Yellow Onions (count 2)');
    expect(suggest).toContain('THE WRITE-UP');
  });
});
