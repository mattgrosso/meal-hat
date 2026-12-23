// A DINNER SOMEONE ASKED FOR (2026-12-23). Matt, for Natalie:
//
//   "Natalie would like to be able to suggest a type of recipe and then have
//    you find an actual recipe for it. So she'd like to be able to, for
//    instance, say, I want to make chili at some point. And then that should
//    get put into the mix. You should find a recipe and then suggest one and
//    we'll sort of put it into the system."
//
// A fifth kind of `pantry` job, `kind: 'wish'`. Two reads:
//
//   1. the search: Claude looks on the web for a real, published recipe that
//      suits this house (three people, Carrie's rule about meat, no cilantro,
//      a weeknight, Harris Teeter), and writes up the one it would pick.
//   2. the suggestion: that write-up and the cards in the house become the
//      record the app shows: the name, where it is from, what goes in, how
//      it is made in our own words, what the house already has and what
//      would need buying.
//
// Nothing here puts it on the menu. The person who asked says "Yes, put it
// in" (or "Find another"); a wanted dinner then rides along with every menu
// request (src/store/wishes.js wishLines; menu.js "DINNERS SOMEONE ASKED
// FOR") until it has been cooked.
//
// What is not taken on trust (`checkWish`): the link must be one of the pages
// the search actually returned, or it is dropped (the recipe is still shown,
// without a link). The method is retold, never copied.

const { HOUSEHOLD } = require('./menu.js');

const MODEL = 'claude-opus-5-5';
const MAX_CARDS = 400;
const short = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const isList = (value, max) => Array.isArray(value) && value.length <= max;
const clip = (value, max) => String(value || '').trim().slice(0, max);

const wishRequestError = (pantry) => {
  const bad = (error) => ({ status: 400, error });
  if (!short(pantry.said, 300)) return bad('Say what you would like to make first.');
  if (!isList(pantry.inventory || [], MAX_CARDS) || !(pantry.inventory || []).every((c) => c && short(c.id, 40) && short(c.title, 80))) return bad('inventory must be a short list of cards');
  if (!isList(pantry.meals || [], 80) || !(pantry.meals || []).every((m) => short(m, 80))) return bad('meals must be a short list of names');
  if (!isList(pantry.earlier || [], 12) || !(pantry.earlier || []).every((m) => short(m, 120))) return bad('earlier must be a short list of names');
  for (const field of ['declined', 'shopping']) {
    if (!isList(pantry[field] || [], 60) || !(pantry[field] || []).every((line) => short(line, 300))) return bad(`${field} must be a short list of short lines`);
  }
  if (pantry.who !== undefined && !short(pantry.who, 40)) return bad('who must be a short name');
  return null;
};

const section = (title, lines) => (lines && lines.length ? `\n${title}\n${lines.map((line) => `- ${line}`).join('\n')}\n` : '');

const buildSearchPrompt = ({ said, who, meals = [], declined = [], earlier = [], today }) => `Someone in a household has asked for a dinner, and you are finding a real recipe for it. Today is ${today || 'today'}.

THE HOUSEHOLD
${HOUSEHOLD}

WHAT WAS ASKED${who ? ` (by ${who})` : ''}
"${said}"
${section('DINNERS THEY ALREADY MAKE (their taste; the new one should sit comfortably beside these)', meals)}${section('DINNERS THEY PASSED ON OR DID NOT LIKE', declined)}${section('RECIPES ALREADY SUGGESTED FOR THIS REQUEST AND TURNED DOWN (find a genuinely different one)', earlier)}
Search the web for published recipes for what was asked, from sites with tested recipes and real ratings, and choose the ONE that suits this house best:
- If the request is loose ("chili"), pick the version this house would enjoy and can all eat. Carrie is vegetarian except for South Mountain Creamery meat, so prefer a vegetarian version, or one built on ground beef, chicken or sausage of the kind the creamery sells (which she eats), over one that needs supermarket meat.
- A weeknight is best (45 minutes or less of work; a long unattended simmer or oven time is fine if the hands-on part is short). Ordinary supermarket ingredients. Nothing that depends on cilantro.
- Well rated and from a source worth trusting, not a content farm.
- If what was asked is not food, or you cannot tell what dinner is meant, say so plainly and stop.

Then write up the one you chose, in your own words:
- its title, the site it is from, and its exact web address as it appeared in your search results
- one sentence on why this one for this house
- honest minutes: hands-on, and start to table
- every ingredient with its amount, scaled to feed these three with no planned leftovers (say if you scaled it)
- the method, retold plainly in your own words as numbered steps with times and temperatures (do not copy the page's wording)
- anything changed for this house (a swap for Carrie, cilantro left out)`;

const WISH_SCHEMA = {
  type: 'object',
  properties: {
    understood: { type: 'boolean', description: 'false when the write-up says no recipe could be found or the request was not a dinner.' },
    reply: { type: 'string', description: 'When not understood: one plain sentence to the person who asked. Otherwise empty.' },
    name: { type: 'string', description: 'What the household would call the dinner, short: "Three-Bean Chili". Not the page\'s full headline.' },
    line: { type: 'string', description: 'One short sentence: what it is and why this one, the way you would tell a friend.' },
    minutes: { type: 'integer', description: 'Honest minutes from walking in to food on the table, waits included.' },
    handsOn: { type: 'integer', description: 'Minutes of actual work, at most `minutes`.' },
    sourceTitle: { type: 'string', description: 'The recipe\'s title as published.' },
    sourceSite: { type: 'string', description: 'The site or publication: "Budget Bytes".' },
    sourceUrl: { type: 'string', description: 'The recipe\'s web address exactly as in the write-up. Empty if none was given.' },
    ingredients: {
      type: 'array',
      description: 'Everything that goes in, for three people.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The food, as on a shopping list: "kidney beans", "yellow onion".' },
          amount: { type: 'string', description: 'The quantity only, as it reads before the name: "2 cans (15 oz each)", "1 tbsp", "1 large", "3". No preparation (chopped, drained) and no notes; those belong in "how".' },
          cardId: { type: 'string', description: 'If the house has this (or a sensible stand-in) on a card with enough of it: that card\'s id, the text inside the square brackets and nothing else. Empty when it must be bought or is an assumed basic.' },
          basic: { type: 'boolean', description: 'true for salt, pepper, water and ordinary dried spices, which are assumed.' }
        },
        required: ['name', 'amount', 'cardId', 'basic'],
        additionalProperties: false
      }
    },
    buy: {
      type: 'array',
      description: 'Only what the house does not have enough of for it.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The food, as it would be written on a shopping list.' },
          amount: { type: 'string', description: 'How much to buy: "2 cans", "1 lb".' },
          shop: { type: 'string', enum: ['store', 'creamery'], description: 'creamery only for fresh meat or fish, which they get from South Mountain Creamery; everything else store.' }
        },
        required: ['name', 'amount', 'shop'],
        additionalProperties: false
      }
    },
    how: { type: 'string', description: 'The method in our own words, as short numbered steps in one paragraph, with real times and temperatures (Fahrenheit). At most 1300 characters, ending on a finished sentence. Say skillet, pot, tray or dish, never the word "pan".' },
    forCarrie: { type: 'string', description: 'If it has meat that is not from the creamery: how her meat-free portion is made. Empty otherwise.' }
  },
  required: ['understood', 'reply', 'name', 'line', 'minutes', 'handsOn', 'sourceTitle', 'sourceSite', 'sourceUrl', 'ingredients', 'buy', 'how', 'forCarrie'],
  additionalProperties: false
};

const cardLine = (c) => `[${c.id}] ${c.title} (count ${Number(c.quantity) > 0 ? c.quantity : 1}${c.unit ? `; one package is ${c.unit}` : ''}${c.creamery ? '; from the creamery' : ''})`;

const buildSuggestPrompt = ({ said, who, inventory = [], shopping = [], found }) => `A household asked for a dinner${who ? ` (${who} asked)` : ''}: "${said}". A recipe was found for them. Turn the write-up below into the record their app shows, and work out what they already have for it.

THE HOUSEHOLD
${HOUSEHOLD}

THE RECIPE THAT WAS FOUND
${found}

WHAT IS IN THE HOUSE
One card per food; the count is packages (fractions are part-used). The id in square brackets is how you refer to a card.
${inventory.length ? inventory.map(cardLine).join('\n') : '(nothing on record)'}
${section('WHAT THEY HAVE SAID ABOUT THEIR SHOPPING (a food they get elsewhere is never in "buy")', shopping)}
- "ingredients": every ingredient for three people. Tie one to a card only when the card clearly has enough of that food or a stand-in a cook would accept (any onion for an onion, any pasta shape, shredded for block cheese). Salt, pepper, water and ordinary dried spices are basics.
- "buy": what is not covered by a card and is not a basic, as shopping-list items. Fresh meat or fish comes from the creamery.
- "how": retold in our own words, never the page's wording.
- If the write-up says nothing suitable was found or the request was not a dinner: understood false, and "reply" says so in one plain sentence.
- Plain words. No dashes as punctuation. Never cilantro. Never the word "pan" anywhere, amounts included (say skillet, pot, tray, dish or batch).`;

/** Every page address the search actually returned (web_search_tool_result blocks), for checking the link. */
const urlsFound = (content = []) => {
  const urls = new Set();
  for (const block of content) {
    if (block?.type !== 'web_search_tool_result' || !Array.isArray(block.content)) continue;
    for (const hit of block.content) if (hit?.url) urls.add(String(hit.url));
  }
  return urls;
};
const sameAddress = (a, b) => {
  const tidy = (u) => String(u).trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();
  return tidy(a) === tidy(b);
};

/** The suggestion as it will be kept. A link the search never returned is dropped; the recipe stays. */
const checkWish = (parsed, { inventory = [], urls = new Set() } = {}) => {
  if (!parsed?.understood || !clip(parsed?.name, 80)) return { understood: false, reply: clip(parsed?.reply, 300) || 'I could not find a recipe for that. Try saying it another way.' };
  const cards = new Map(inventory.map((card) => [card.id, card.title]));
  // The id may come back as it was shown, in its square brackets.
  const idOf = (value) => String(value || '').trim().replace(/^\[|\]$/g, '');
  const ingredients = (Array.isArray(parsed.ingredients) ? parsed.ingredients : [])
    .map((i) => {
      const out = { name: clip(i?.name, 80), amount: clip(i?.amount, 60) };
      if (cards.has(idOf(i?.cardId))) { out.cardId = idOf(i.cardId); out.have = cards.get(out.cardId); }
      if (i?.basic) out.basic = true;
      return out;
    })
    .filter((i) => i.name)
    .slice(0, 30);
  const buy = (Array.isArray(parsed.buy) ? parsed.buy : [])
    .map((b) => ({ name: clip(b?.name, 80), amount: clip(b?.amount, 40), shop: b?.shop === 'creamery' ? 'creamery' : 'store' }))
    .filter((b) => b.name)
    .slice(0, 20);
  const minutes = Math.round(Number(parsed.minutes));
  const handsOn = Math.round(Number(parsed.handsOn));
  const given = clip(parsed.sourceUrl, 400);
  const url = /^https?:\/\//i.test(given) ? [...urls].find((u) => sameAddress(u, given)) || '' : '';
  const how = clip(parsed.how, 1600);
  if (!ingredients.length || !how) return { understood: false, reply: 'A recipe came back without its ingredients or method. Ask again.' };
  const recipe = {
    name: clip(parsed.name, 80),
    line: clip(parsed.line, 240),
    minutes: minutes >= 3 && minutes <= 600 ? minutes : null,
    handsOn: handsOn >= 1 && handsOn <= (minutes || 600) ? handsOn : null,
    source: { title: clip(parsed.sourceTitle, 140), site: clip(parsed.sourceSite, 60), ...(url ? { url } : {}) },
    ingredients,
    buy,
    how,
    forCarrie: clip(parsed.forCarrie, 240)
  };
  return { understood: true, recipe };
};

// The search read: Claude's own web search, a handful of lookups. A long
// search can stop for breath (`pause_turn`); it is sent straight back to carry on.
const SEARCH_TOOL = { type: 'web_search_20260209', name: 'web_search', max_uses: 5 };
const search = async (client, prompt) => {
  const messages = [{ role: 'user', content: prompt }];
  const urls = new Set();
  let text = '';
  for (let turn = 0; turn < 4; turn++) {
    const message = await client.messages.stream({ model: MODEL, max_tokens: 6000, tools: [SEARCH_TOOL], messages }).finalMessage();
    console.log('usage', JSON.stringify({ wish: 'search', input: message?.usage?.input_tokens, output: message?.usage?.output_tokens, searches: message?.usage?.server_tool_use?.web_search_requests }));
    for (const url of urlsFound(message.content)) urls.add(url);
    text = (message.content || []).filter((block) => block.type === 'text').map((block) => block.text).join('');
    if (message.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: message.content });
  }
  return { text, urls };
};

const readWish = async (pantry, { readStructured, client }) => {
  const today = pantry.today || new Date().toISOString().slice(0, 10);
  const { text, urls } = await search(client, buildSearchPrompt({ ...pantry, today }));
  if (!text.trim()) return { kind: 'wish', understood: false, reply: 'The search came back empty. Ask again in a minute.' };
  const parsed = await readStructured({
    model: MODEL,
    max_tokens: 8000,
    output_config: { format: { type: 'json_schema', schema: WISH_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildSuggestPrompt({ ...pantry, found: text.slice(0, 12000) }) }] }]
  }, 'That recipe was too long to write up. Ask again.');
  return { kind: 'wish', ...checkWish(parsed, { inventory: pantry.inventory || [], urls }) };
};

module.exports = { WISH_SCHEMA, SEARCH_TOOL, buildSearchPrompt, buildSuggestPrompt, checkWish, urlsFound, wishRequestError, readWish };
