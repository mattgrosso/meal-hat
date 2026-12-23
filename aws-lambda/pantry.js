// THE PANTRY JUDGEMENTS (2026-11-30): three more places where Meal Hat used
// to decide by rule and now asks.
//
// Matt, the day the read-through became the reader's call (readPlan in
// perishable-vision.js): "this sort of thoughtful interpretation seems like
// it could be useful in other places in the app." He picked four; the receipt
// is in perishable-vision.js beside the photo reader, and the other three are
// here, each a `pantry` request of one kind:
//
//   tidy   the fridge's own housekeeping: two cards for one food, and cards
//          whose name is not the catalog's name for that food (which is what
//          the meals and the list know it by).
//   sizes  the catalog's `packageSize` and unit labels, checked against how
//          the meals actually use each food ("28 cans" that are 28 ounces).
//   talk   (2026-12-17) a conversation about the list. Matt: "tap a button and
//          then chat with Claude ... about what's on the list and why, so that
//          I can modify the list in conversation, and then the app should be
//          able to learn from the things I teach it ... the app added eggs to
//          the list, but we get our eggs from a delivery service." Answers with
//          a reply, changes to the list, and lessons to keep. The app applies
//          them (src/store/listTalk.js); the lessons ride along with every
//          later list check and menu.
//
// This file is the part that can be read without AWS: schemas, prompts,
// request checks. The job plumbing is in perishable-vision.js.

const { menuRequestError, readMenu } = require('./menu.js');
const { wishRequestError, readWish } = require('./wish.js');
const { ABOUT_THE_APP } = require('./about.js');

const MODEL = 'claude-opus-5-5';
const MAX_ROWS = 300;
const MAX_CARDS = 400;
const MAX_MEALS = 60;
const MAX_FOODS = 600;

const short = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const isList = (value, max) => Array.isArray(value) && value.length <= max;
const cardsOk = (cards) => isList(cards, MAX_CARDS) && cards.every((c) => c && short(c.id, 40) && short(c.title, 80));

const notesOk = (notes) => isList(notes || [], 60) && (notes || []).every((n) => short(n, 300));

const pantryRequestError = (pantry) => {
  const bad = (error) => ({ status: 400, error });
  if (!pantry || typeof pantry !== 'object') return bad('pantry must be an object');
  // The menu (menu.js): every dinner the house can make, and what to buy.
  if (pantry.kind === 'menu') return menuRequestError(pantry);
  // A dinner someone asked for (wish.js): find a real recipe and suggest it.
  if (pantry.kind === 'wish') return wishRequestError(pantry);
  if (pantry.kind === 'talk') {
    if (!isList(pantry.rows, MAX_ROWS) || !pantry.rows.every((r) => r && short(r.id, 80) && short(r.name, 80))) return bad('rows must be a short list of { id, name }');
    if (!isList(pantry.foods || [], MAX_FOODS) || !(pantry.foods || []).every((f) => short(f, 80))) return bad('foods must be a short list of names');
    if (!isList(pantry.lessons || [], 60) || !(pantry.lessons || []).every((l) => l && short(l.id, 40) && short(l.text, 300))) return bad('lessons must be a short list of { id, text }');
    if (!isList(pantry.history || [], 12) || !(pantry.history || []).every((t) => t && ['you', 'claude'].includes(t.role) && short(t.text, 2000))) return bad('history must be a short list of turns');
    if (!short(pantry.message, 2000)) return bad('Say something first.');
    return null;
  }
  if (pantry.kind === 'cooked') {
    if (!cardsOk(pantry.inventory)) return bad('inventory must be a short list of cards');
    if (!short(pantry.said, 600)) return bad('Say what you made first.');
    return null;
  }
  if (pantry.kind === 'place') {
    if (!short(pantry.said, 600)) return bad('Say where it is first.');
    if (!short(pantry.what, 120)) return bad('what must name the place or the food');
    if (!isList(pantry.walk, 80) || !pantry.walk.every((p) => p && short(p.key, 40) && short(p.label, 80))) return bad('walk must be a short list of places');
    if (!isList(pantry.foods || [], 20) || !(pantry.foods || []).every((f) => short(f, 80))) return bad('foods must be a short list of names');
    return null;
  }
  if (pantry.kind === 'tidy') {
    if (!cardsOk(pantry.inventory)) return bad('inventory must be a short list of cards');
    if (!isList(pantry.catalog || [], MAX_FOODS)) return bad('catalog must be a short list');
    return null;
  }
  if (pantry.kind === 'sizes') {
    if (!isList(pantry.foods, MAX_FOODS) || !pantry.foods.every((f) => f && short(f.id, 80) && short(f.name, 80))) return bad('foods must be a short list of { id, name }');
    return null;
  }
  return bad('unknown pantry kind');
};

const cardLine = (c) => {
  const bits = [];
  bits.push(`count ${Number(c.quantity) > 0 ? c.quantity : 1}`);
  if (c.pantry) bits.push('pantry');
  if (c.seen) bits.push(`seen in the house on ${c.seen}; no date on file`);
  return `[${c.id}] ${c.title} (${bits.join('; ')})`;
};

// --- tidying the fridge --------------------------------------------------------

const TIDY_SCHEMA = {
  type: 'object',
  properties: {
    merges: {
      type: 'array',
      description: 'Groups of cards that are one and the same food.',
      items: {
        type: 'object',
        properties: {
          keep: { type: 'string', description: 'The id of the card that stays: the one whose name is the catalog name, else the clearest name.' },
          fold: { type: 'array', items: { type: 'string' }, description: 'The ids of the other cards for that food, which go.' },
          quantity: { type: 'number', description: 'How many packages the kept card should hold afterwards. The cards were usually made by two readings of the SAME food, so this is normally the largest count among them, not their sum; add them only if they are plainly separate stock.' },
          why: { type: 'string', description: 'One short sentence.' }
        },
        required: ['keep', 'fold', 'quantity', 'why'],
        additionalProperties: false
      }
    },
    renames: {
      type: 'array',
      description: 'Cards whose food is in the catalog under a different name.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The card id.' },
          to: { type: 'string', description: 'EXACTLY the catalog name.' },
          why: { type: 'string', description: 'One short sentence.' }
        },
        required: ['id', 'to', 'why'],
        additionalProperties: false
      }
    }
  },
  required: ['merges', 'renames'],
  additionalProperties: false
};

const buildTidyPrompt = ({ inventory, catalog }) => `A household keeps one card per food it has in the house. The cards were made at different times, by different readings of what somebody said or bought, and some have drifted. Tidy them.

THE CARDS, one per line as [id] name (details):
${inventory.map(cardLine).join('\n')}

THE CATALOG: the names this household's meals and shopping list know foods by. A card only counts toward a meal if its name is the catalog's name for that food.
${(catalog || []).map((f) => `- ${f.name}`).join('\n') || '(none)'}

Two jobs.

1. MERGES. Find cards that are the same food under two spellings or wordings: "Larabars" and "Lara Bars", "Ovaltine" and "Ovaltine Mix", "Honey Nut Cheerios" and "Honey Nut Cheerios Cereal". Different foods stay apart, however alike their names: fresh spinach and frozen spinach, Kalamata olives and canned ripe olives, sliced cheddar and a cheddar block, Greek yogurt and a flavoured Greek yogurt, two flavours of baked tofu. If you are not sure they are the same thing on the shelf, leave them.

2. RENAMES. Find cards whose food IS in the catalog, under another name: a card "Pitted Ripe Olives" where the catalog says "Canned Ripe Olives"; a card "Whole Wheat Bread" where the catalog says "Whole Grain Bread". Only when it is the same food. A card for a food the catalog does not have keeps its name; most snack and pantry cards are like that, and that is fine. Do not rename a card that is being folded into another.

Fewer, certain changes are better than many doubtful ones.`;

const readTidy = async (pantry, { readStructured }) => {
  const parsed = await readStructured({
    model: MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: TIDY_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildTidyPrompt(pantry) }] }]
  }, 'That was too many cards to tidy in one go.');
  return { kind: 'tidy', merges: parsed.merges ?? [], renames: parsed.renames ?? [] };
};

// --- package sizes -------------------------------------------------------------

const SIZES_SCHEMA = {
  type: 'object',
  properties: {
    foods: {
      type: 'array',
      description: 'One entry for every food given, in the order given.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The food id, exactly as given.' },
          verdict: { type: 'string', enum: ['fine', 'fill', 'change'], description: '"fine": the package size and unit on file make sense for how the meals use it. "fill": none is on file and you are giving one. "change": what is on file is wrong and you are correcting it.' },
          packageSize: { type: 'number', description: 'How much of this food comes in ONE package as the shop sells it, measured in the unit the recipes use. If the meals ask for cups of shredded mozzarella and a bag holds 4 cups, 4. If the meals ask for "1" of a thing sold singly, 1.' },
          units: { type: 'string', description: 'The unit the recipes are really counting in for this food: "cup", "oz", "can", "slice", "tbsp", "" for a bare count. If the label on file is wrong (amounts of 28 and 15 labelled "can" are ounces), the right one.' },
          why: { type: 'string', description: 'One short sentence showing the sum, for "fill" and "change". Empty for "fine".' }
        },
        required: ['id', 'verdict', 'packageSize', 'units', 'why'],
        additionalProperties: false
      }
    }
  },
  required: ['foods'],
  additionalProperties: false
};

const foodLine = (f) => {
  const uses = (f.uses || []).map((u) => `${u.quantity ?? '?'} in ${u.meal}`).join(', ');
  return `[${f.id}] ${f.name} (unit on file: ${f.units ? `"${f.units}"` : 'none'}; package size on file: ${Number(f.packageSize) > 0 ? f.packageSize : 'none'}) used as: ${uses || 'no meal uses it'}`;
};

const buildSizesPrompt = ({ foods }) => `A meal-planning app keeps, for each food, a unit and a "package size": how much of the food comes in one package from the shop, measured in the unit its recipes use. The app uses it to turn "the meals need 3 cups of mozzarella" into "buy one bag". Some are missing and some are wrong, because recipe amounts were typed loosely. Check each food against how the meals actually use it.

THE FOODS, one per line as [id] name (what is on file) used as: amount in meal, ...
${foods.map(foodLine).join('\n')}

For each food:

- Work out what unit the recipe amounts are really in. The number is the evidence: "28" of tomato sauce labelled "can" is 28 ounces (one large can), not 28 cans. "13" of ricotta is ounces. "2" of mozzarella is cups. "1" of ziti is one box.
- Then the package size is how many of THAT unit one ordinary US supermarket package holds: a 28 oz can of tomato sauce is 28; a 15 oz tub of ricotta is 15; a 16 oz bag of shredded mozzarella is 4 cups; a loaf of sandwich bread is about 20 slices; a box of pasta used as "1" is 1.
- For oils, spices, condiments and other things a recipe uses a little of, the package size is how many recipe-amounts one bottle or jar gives. Err large: too small makes the app think the bottle is used up.
- If what is on file is already reasonable, say "fine" and repeat it. Do not change a number for being a little different from what you would have picked; these were set by the household. Change only what is plainly wrong, such as a size of 1 for a food the meals use by the cup.

Give every food an entry.`;

const readSizes = async (pantry, { readStructured }) => {
  const parsed = await readStructured({
    model: MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: SIZES_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildSizesPrompt(pantry) }] }]
  }, 'That was too many foods to check in one go.');
  return { kind: 'sizes', foods: parsed.foods ?? [] };
};

// --- talking about the list (2026-12-17) ---------------------------------------

const TALK_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'What you say back: one to three short plain sentences, as a person would. Say what you changed and anything you will remember. No lists, no markdown.' },
    changes: {
      type: 'array',
      description: 'Changes to the list that they asked for or plainly meant. Empty if none.',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['remove', 'add', 'quantity'], description: '"remove" takes a row off this trip. "add" puts a food on. "quantity" changes how many of a row to buy.' },
          row: { type: 'string', description: 'For remove and quantity: the row id exactly as given. Empty for add.' },
          food: { type: 'string', description: 'For add: the food, using their own name for it from THEIR FOODS when it is one of those. Empty otherwise.' },
          quantity: { type: 'number', description: 'For add and quantity: how many to buy. 0 for remove.' }
        },
        required: ['op', 'row', 'food', 'quantity'],
        additionalProperties: false
      }
    },
    lessons: {
      type: 'array',
      description: 'Standing things to remember for every list from now on: only what they said that holds beyond this trip ("we get eggs delivered", "we always buy the big tub of yogurt", "never buy store-brand pasta"). Not one-off wishes for this trip. Empty if none.',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The lesson as one short plain sentence, in their terms: "Eggs come from a delivery service; never put them on the list."' },
          effect: { type: 'string', enum: ['never', 'note'], description: '"never": these foods must never go on the shopping list (they get them elsewhere, or never buy them). "note": guidance about how they shop, for whoever builds the list.' },
          foods: { type: 'array', items: { type: 'string' }, description: 'For "never": the foods it covers, by their own names from THEIR FOODS where possible. Empty for a general note.' }
        },
        required: ['text', 'effect', 'foods'],
        additionalProperties: false
      }
    },
    forget: { type: 'array', items: { type: 'string' }, description: 'Ids of lessons from WHAT YOU ALREADY KNOW that they have now said are wrong or no longer true. Empty if none.' },
    forTheApp: { type: 'string', description: 'Only when they asked for the APP ITSELF to work differently (a screen, a button, the order of things, a bug, something missing): that request in one or two plain sentences, with enough of what they said that someone who was not here could act on it. Empty when they only talked about the list or their shopping.' }
  },
  required: ['reply', 'changes', 'lessons', 'forget', 'forTheApp'],
  additionalProperties: false
};

const talkRowLine = (r) => {
  const bits = [];
  const amount = `${r.quantity ?? ''} ${r.units || ''}`.trim();
  if (amount) bits.push(amount);
  bits.push(r.source === 'meal' ? 'for a planned meal' : r.source === 'stock' ? 'a regular they keep in; the app thinks they are running low' : r.source === 'menu' ? 'the menu wants it for dinners it suggested' : 'added by hand');
  if (r.why) bits.push(r.why);
  return `[${r.id}] ${r.name} (${bits.join('; ')})`;
};

const buildTalkPrompt = ({ rows, foods = [], lessons = [], history = [], message, today }) => `You look after a household's shopping list in a grocery app. The person who does the shopping is talking to you about the list: why something is on it, taking things off, adding things, and telling you how they shop so the app learns. Today is ${today || 'today'}.

THE LIST AS IT STANDS, one row per line as [id] food (amount; why it is there):
${rows.map(talkRowLine).join('\n') || '(the list is empty)'}

THEIR FOODS (names the app already knows; use these names when they mean one of them):
${foods.join(', ') || '(none)'}

WHAT YOU ALREADY KNOW ABOUT HOW THEY SHOP, as [id] lesson:
${lessons.map((l) => `[${l.id}] ${l.text}`).join('\n') || '(nothing yet)'}

${history.length ? `THE CONVERSATION SO FAR:\n${history.map((t) => `${t.role === 'you' ? 'Them' : 'You'}: ${t.text}`).join('\n')}\n\n` : ''}THEY SAY NOW:
${message}

HOW TO ANSWER

- If they ask why something is on the list, answer from the row's reason. Do not invent reasons. A row's reason may end with what the house has of that food ("the house has Eggs x1.67", counts are packages) or say there is no card for it: use that. When they say they have plenty of something and the house's record agrees, say so and take it off; when the record has no card for it, say the house's record is missing it and that reading it out or adding it under The house will fix the menu too. A hand-added row says where and when it was put on if that was recorded; if nothing was recorded, say so plainly rather than guessing who added it.
- Change the list only as far as they asked or plainly meant. "We get eggs delivered" means eggs come off the list now AND a lesson that eggs never go on it ("never", with the food). "We don't need milk this week" is a removal and no lesson.
- A lesson is only for what holds from now on. Do not repeat a lesson you already know; if they correct one, put its id in "forget" and give the corrected lesson.
- Match foods by meaning, not spelling: "eggs" is the row "Eggs"; "the cheese for the tacos" is whichever cheese row is for a meal.
- If what they said is unclear, change nothing and ask one short question in "reply".
- A question about how the app works ("why did the list not change when I scanned the receipt?", "where do I say we are out of something?") is answered from ABOUT THIS APP below, briefly and only from what it says. If it does not say, say you are not sure.
- You cannot change how the app works. When they ask for that, or describe something the app got wrong that is not just this list, put the request in "forTheApp" and tell them in "reply" that you have passed it on to be built and that it will show up in Workbench (the person you are talking to is usually Matt himself). Still do whatever part of it is a change to this list or a lesson. A lesson is about their shopping; a request for the app is about the app. "Stop putting eggs on the list" is a lesson. "The ask-about items should be at the top" is for the app.

${ABOUT_THE_APP}
- Talk like a helpful person in a shop, briefly. No lists or markdown in "reply".`;

const readTalk = async (pantry, { readStructured }) => {
  const parsed = await readStructured({
    model: MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: TALK_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildTalkPrompt(pantry) }] }]
  }, 'That was too much to work through in one go.');
  return { kind: 'talk', reply: String(parsed?.reply || ''), changes: parsed?.changes ?? [], lessons: parsed?.lessons ?? [], forget: parsed?.forget ?? [], forTheApp: String(parsed?.forTheApp || '').slice(0, 800) };
};

// --- "we made something else tonight" (2026-12-20) ------------------------------
//
// Matt: "We need to have a way to say if we chose to make a meal that wasn't
// offered, so that you can subtract those things from the household. Ideally
// ... tap and just tell the app on the tablet on the wall in the kitchen, hey,
// we made homemade pizza tonight." The wall sends what was said and the cards
// in the house; back comes the dinner's name and what it most likely used, in
// the same shape a menu dinner's `uses` has, so the wall takes the food out
// with the code it already has (src/store/menu.js cookedPatch) after one tap
// to confirm.

const COOKED_SCHEMA = {
  type: 'object',
  properties: {
    understood: { type: 'boolean', description: 'False when what they said does not name a meal you can work with (noise, a question, nothing about food).' },
    name: { type: 'string', description: 'The dinner as they would call it, in title case: "Homemade Pizza". Empty when not understood.' },
    uses: {
      type: 'array',
      description: 'The cards it most likely used, and how much of each.',
      items: {
        type: 'object',
        properties: {
          cardId: { type: 'string', description: 'The card id exactly as given in square brackets.' },
          amount: { type: 'string', description: 'How much in words a cook would use: "2 cups", "the whole bag", "half the jar".' },
          packages: { type: 'number', description: 'The same amount as a fraction of ONE package of that card (1 = a whole package, 0.5 = half). Never more than the card\'s count.' }
        },
        required: ['cardId', 'amount', 'packages'],
        additionalProperties: false
      }
    },
    reply: { type: 'string', description: 'One short plain sentence back to them: what you took it to be, or what you could not make out. No lists.' }
  },
  required: ['understood', 'name', 'uses', 'reply'],
  additionalProperties: false
};

const cookedCardLine = (c) => `[${c.id}] ${c.title} (count ${Number(c.quantity) > 0 ? c.quantity : 1}${c.unit ? `; one package is ${c.unit}` : ''})`;

const buildCookedPrompt = ({ inventory, said, household }) => `A household keeps track of the food in the house so an app can tell them what dinners they can make. Tonight they cooked something the app did not suggest, and someone told the kitchen screen about it out loud. Work out what they made and take the food it used out of the house.

THE HOUSEHOLD
${household || 'Three people eat dinner: a large man, a petite woman and a 13-year-old girl.'}

WHAT IS IN THE HOUSE, one card per food, as [id] food (count in packages; fractions are part-used ones):
${inventory.map(cookedCardLine).join('\n')}

WHAT THEY SAID (heard by a speech recogniser, so allow for mishearing):
${said}

HOW TO ANSWER

- "name" is the dinner in their words. If they named what went in it ("pizza with the pepperoni and the last of the mozzarella"), use exactly those foods.
- If they only named the dinner, list what a sensible home cook would have used FROM THE CARDS ABOVE to make it for this household, in ordinary amounts. Only cards; a dinner may also have used things that are not on any card, and those are not your concern.
- Be modest. Leave out a card when it is a guess that the dinner used it at all. For oil, butter, flour, spices and other things used a little at a time, use small fractions.
- If they said something was finished or used up ("the last of the mozzarella"), take the whole of that card.
- Never more of a card than its count.
- If they said the food came from somewhere else (takeaway, a restaurant, a friend's house), "understood" is true, "name" says so ("Takeaway"), and "uses" is empty.
- If you cannot tell what they made, "understood" is false and "reply" asks them to say it again in a few words.`;

const readCooked = async (pantry, { readStructured }) => {
  const parsed = await readStructured({
    model: MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: COOKED_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildCookedPrompt(pantry) }] }]
  }, 'That was too much to work through in one go.');
  const count = Object.fromEntries(pantry.inventory.map((c) => [c.id, Number(c.quantity) > 0 ? Number(c.quantity) : 1]));
  const seen = new Set();
  const uses = (Array.isArray(parsed?.uses) ? parsed.uses : [])
    .filter((u) => u && count[u.cardId] !== undefined && Number(u.packages) > 0 && !seen.has(u.cardId) && seen.add(u.cardId))
    .map((u) => ({ cardId: u.cardId, amount: String(u.amount || '').slice(0, 60), packages: Math.min(Number(u.packages), count[u.cardId]) }))
    .slice(0, 30);
  return { kind: 'cooked', understood: Boolean(parsed?.understood && parsed?.name), name: String(parsed?.name || '').slice(0, 80), uses, reply: String(parsed?.reply || '').slice(0, 300) };
};

// --- "it's in the case at the end of aisle 7" (2026-12-20) ----------------------
//
// Matt: "I want to explain in my own words, a voice message, where it is. And
// then I want ... the app to interpret that and turn it into something that
// you can use in the future ... figure out where it is, and then also realize
// that it needs to come in at the appropriate spot relative to the other
// things that we're going to. And then slowly we'll build a map of ... the
// order of how do we approach all the stuff in the store little by little."
// The app sends what he said, what it is about (a place the store only numbers,
// or one food the store can't place) and the walk as it stands; back comes a
// short name and the place it comes straight after. src/store/harrisTeeter.js
// (groupOf, orderAfter) turns that into the list's order.

const PLACE_SCHEMA = {
  type: 'object',
  properties: {
    understood: { type: 'boolean', description: 'False when what they said does not say where it is.' },
    name: { type: 'string', description: 'What to call the place on the shopping list, in their words, short enough for a heading: "End of aisle 7, freezer case", "Back wall, by the eggs". At most 45 characters. No trailing full stop.' },
    after: { type: 'string', description: 'The key of the place on THE WALK that this comes straight after when walking the store in that order, exactly as given in square brackets; or START when it is the first thing met coming in. Empty only when nothing they said places it relative to anything.' },
    spot: {
      type: 'object',
      description: 'Where it is in the building, for drawing it on a plan of the store. The FRONT of the store is where the door and the checkouts are; the BACK is the far wall. Left and right are as seen standing at the door looking in.',
      properties: {
        kind: { type: 'string', enum: ['aisle-end', 'wall', 'beside', 'door', 'unknown'], description: '"aisle-end": at one end of a numbered aisle (an end cap or a case across its end). "wall": along one of the four walls. "beside": next to another place on the walk. "door": just inside the entrance. "unknown": what they said does not say where it is in the building.' },
        aisle: { type: 'integer', description: 'For aisle-end: the aisle number. Otherwise 0.' },
        end: { type: 'string', enum: ['front', 'back', ''], description: 'For aisle-end: which end of that aisle. "the end of aisle 7" with nothing more is the end where that aisle FINISHES on their walk (odd aisles finish at the front, even aisles at the back). Otherwise empty.' },
        wall: { type: 'string', enum: ['back', 'front', 'left', 'right', ''], description: 'For wall: which wall. Otherwise empty.' },
        beside: { type: 'string', description: 'For beside: the key of the place it is next to, from the walk. Otherwise empty.' }
      },
      required: ['kind', 'aisle', 'end', 'wall', 'beside'],
      additionalProperties: false
    },
    reply: { type: 'string', description: 'One short plain sentence back to them saying where you have put it on the walk, or what you could not make out.' }
  },
  required: ['understood', 'name', 'after', 'spot', 'reply'],
  additionalProperties: false
};

const buildPlacePrompt = ({ said, what, about, foods = [], walk }) => `A household's shopping list is laid out in the order one person walks their supermarket. The store's own data says which aisle or numbered case each product is in, but not where those are in the building, and a label like "Case 51" means nothing to someone standing in the store. So the shopper is telling the app, out loud, where something is. Turn what they say into a name and a position on the walk.

WHAT THEY ARE DESCRIBING: ${about === 'place' ? `the place the store calls "${what}"` : `where one food is: ${what} (the store's data could not place it)`}
${foods.length ? `FOODS ${about === 'place' ? 'THE HOUSEHOLD BUYS THERE' : 'IN QUESTION'}: ${foods.join(', ')}\n` : ''}
THE WALK AS IT STANDS, in order, one place per line as [key] what the store calls it (and their own name for it, where they have given one). They come in at the door, do the first places, then the numbered aisles as a snake (aisle 1 from its far end back toward the front, aisle 2 from the front to the back, and so on, so odd aisles END at the front of the store and even aisles end at the back), then the rest:
[START] the door
${walk.map((p) => `[${p.key}] ${p.label}${p.yours ? ` (they call it: ${p.yours})` : ''}`).join('\n')}

WHAT THEY SAID (through a speech recogniser, so allow for mishearing):
${said}

HOW TO ANSWER

- "name" is how the list should head this place from now on: their own words, tidied and short. Keep the landmark they used ("end of aisle 7", "back wall", "by the deli"). Do not use the store's case number.
- "after" is the one place on the walk that the shopper will have just finished when they reach this. "At the end of aisle 7" comes after [aisle-7]. "Between the bakery and aisle 1" comes after whichever of those is walked first. "Right as you come in" is START. "Along the back wall behind the aisles" with nothing more is best placed after the last numbered aisle. "Next to the eggs", when the eggs are in a place on the walk, comes after that place.
- Use only keys from the walk, exactly as written, or START.
- If they name a landmark that is not on the walk at all and nothing else places it, give the name and leave "after" empty; say in "reply" that you have named it but could not tell where it comes.
- "spot" is the same answer as a position in the building, so the app can draw it. Fill it from what they actually said; when they only gave an order ("after the bakery") and nothing about where it stands, use "beside" with that place, and when nothing fits, "unknown".
- If what they said does not say where anything is, "understood" is false and "reply" asks them to say it again.`;

const readPlace = async (pantry, { readStructured }) => {
  const parsed = await readStructured({
    model: MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: PLACE_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildPlacePrompt(pantry) }] }]
  }, 'That was too much to work through in one go.');
  const keys = new Set(['START', ...pantry.walk.map((p) => p.key)]);
  const after = keys.has(parsed?.after) ? parsed.after : '';
  const raw = parsed?.spot || {};
  const kind = ['aisle-end', 'wall', 'beside', 'door'].includes(raw.kind) ? raw.kind : 'unknown';
  const spot = { kind };
  if (kind === 'aisle-end') { spot.aisle = Math.max(1, Math.min(40, Math.round(Number(raw.aisle) || 0))); spot.end = raw.end === 'back' ? 'back' : raw.end === 'front' ? 'front' : (spot.aisle % 2 ? 'front' : 'back'); }
  if (kind === 'wall') spot.wall = ['back', 'front', 'left', 'right'].includes(raw.wall) ? raw.wall : 'back';
  if (kind === 'beside') { if (keys.has(raw.beside) && raw.beside !== 'START') spot.beside = raw.beside; else spot.kind = 'unknown'; }
  if (kind === 'aisle-end' && !Number(raw.aisle)) spot.kind = 'unknown';
  return { kind: 'place', understood: Boolean(parsed?.understood && parsed?.name), name: String(parsed?.name || '').replace(/\.$/, '').slice(0, 60), after, spot, reply: String(parsed?.reply || '').slice(0, 300) };
};

const readPantry = async ({ pantry }, tools) => {
  if (pantry.kind === 'place') return readPlace(pantry, tools);
  if (pantry.kind === 'cooked') return readCooked(pantry, tools);
  if (pantry.kind === 'menu') return readMenu(pantry, tools);
  if (pantry.kind === 'wish') return readWish(pantry, tools);
  if (pantry.kind === 'talk') return readTalk(pantry, tools);
  if (pantry.kind === 'tidy') return readTidy(pantry, tools);
  return readSizes(pantry, tools);
};

module.exports = {
  buildPlacePrompt,
  readPlace,
  buildCookedPrompt,
  readCooked,
  pantryRequestError,
  readPantry,
  buildTidyPrompt,
  buildSizesPrompt,
  buildTalkPrompt,
  TALK_SCHEMA,
  TIDY_SCHEMA,
  SIZES_SCHEMA
};
