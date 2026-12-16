// THE PANTRY JUDGEMENTS (2026-11-30): three more places where Meal Hat used
// to decide by rule and now asks.
//
// Matt, the day the read-through became the reader's call (readPlan in
// perishable-vision.js): "this sort of thoughtful interpretation seems like
// it could be useful in other places in the app." He picked four; the receipt
// is in perishable-vision.js beside the photo reader, and the other three are
// here, each a `pantry` request of one kind:
//
//   list   the shopping list's "do we already have this?". Was: an exact
//          name match between a list row and a fridge card, then package
//          arithmetic through `packageSize`. Now the week's meals, the rows
//          and the whole fridge are read together and each row gets a
//          verdict, how much to buy and a reason.
//   tidy   the fridge's own housekeeping: two cards for one food, and cards
//          whose name is not the catalog's name for that food (which is what
//          the meals and the list know it by).
//   sizes  the catalog's `packageSize` and unit labels, checked against how
//          the meals actually use each food ("28 cans" that are 28 ounces).
//
// This file is the part that can be read without AWS: schemas, prompts,
// request checks. The job plumbing is in perishable-vision.js.

const { menuRequestError, readMenu } = require('./menu.js');

const MODEL = 'claude-opus-5-5';
const MAX_ROWS = 300;
const MAX_CARDS = 400;
const MAX_MEALS = 60;
const MAX_FOODS = 600;

const short = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const isList = (value, max) => Array.isArray(value) && value.length <= max;
const cardsOk = (cards) => isList(cards, MAX_CARDS) && cards.every((c) => c && short(c.id, 40) && short(c.title, 80));

const pantryRequestError = (pantry) => {
  const bad = (error) => ({ status: 400, error });
  if (!pantry || typeof pantry !== 'object') return bad('pantry must be an object');
  // The menu (menu.js): every dinner the house can make, and what to buy.
  if (pantry.kind === 'menu') return menuRequestError(pantry);
  if (pantry.kind === 'list') {
    if (!isList(pantry.rows, MAX_ROWS) || !pantry.rows.every((r) => r && short(r.id, 80) && short(r.name, 80))) return bad('rows must be a short list of { id, name }');
    if (!cardsOk(pantry.inventory || [])) return bad('inventory must be a short list of cards');
    if (!isList(pantry.meals || [], MAX_MEALS)) return bad('meals must be a short list');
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
  else if (Number.isFinite(c.daysLeft)) bits.push(c.daysLeft < 0 ? `${-c.daysLeft} days past its date` : `${c.daysLeft} days left`);
  if (c.seen) bits.push(`seen in the house on ${c.seen}; no date on file`);
  return `[${c.id}] ${c.title} (${bits.join('; ')})`;
};

// --- the shopping list ---------------------------------------------------------

const LIST_SCHEMA = {
  type: 'object',
  properties: {
    rows: {
      type: 'array',
      description: 'One entry for EVERY row of the list, in the order given.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The row id, exactly as given.' },
          verdict: {
            type: 'string',
            enum: ['have', 'short', 'need'],
            description: '"have": the house already holds enough for what this row is for; nothing to buy. "short": the house holds some, not enough. "need": the house holds none that can be counted on.'
          },
          buy: { type: 'number', description: 'Whole packages to buy, as the shop sells it. 0 for "have". At least 1 otherwise.' },
          buyUnit: { type: 'string', description: 'The word for one of those packages, singular: "can", "bag", "block", "bottle", "loaf", "package". Empty for "have".' },
          cardIds: { type: 'array', items: { type: 'string' }, description: 'The ids of the fridge cards that are this food. Empty if none.' },
          why: { type: 'string', description: 'One short plain sentence to the shopper giving the sum: what the meals need, what is in the house. "Tacos need one can of refried beans; you have half a can." Required for "have" and "short"; for "need", empty unless something is worth saying (the card is past its date, a near miss you did not count).' }
        },
        required: ['id', 'verdict', 'buy', 'buyUnit', 'cardIds', 'why'],
        additionalProperties: false
      }
    }
  },
  required: ['rows'],
  additionalProperties: false
};

const rowLine = (r) => {
  const amount = `${r.quantity ?? ''} ${r.units || ''}`.trim();
  const bits = [amount ? `asks for ${amount}` : 'no amount given'];
  if (Number(r.packageSize) > 0) bits.push(`one package is ${r.packageSize} ${r.units || 'of that'}`);
  bits.push(r.source === 'meal' ? 'for the meals below' : r.source === 'stock' ? 'a regular they keep in' : 'added by hand');
  return `[${r.id}] ${r.name} (${bits.join('; ')})`;
};

const mealLine = (m) => `${m.date} ${m.name}: ${(m.ingredients || []).map((i) => `${i.quantity ?? ''} ${i.units || ''} ${i.name}`.replace(/\s+/g, ' ').trim()).join(', ') || '(no ingredients listed)'}`;

const buildListPrompt = ({ rows, meals, inventory, today }) => `A household plans its dinners a week or two ahead and keeps a record of the food in the house. You have the shopping list as it stands, the meals it was built from, and the record of what is in the house. For every row of the list, work out whether they need to buy it.

Today is ${today || 'not given'}.

THE LIST, one row per line as [id] food (details):
${rows.map(rowLine).join('\n')}

THE MEALS COMING UP, with what each uses (amounts are in the recipe's own units, which are loose: "1 can", "2 cups", sometimes a bare number):
${(meals || []).map(mealLine).join('\n') || '(none scheduled)'}

WHAT IS IN THE HOUSE, one card per food as [id] name (details). Counts are in packages and may be fractions: 0.5 is half a package.
${(inventory || []).map(cardLine).join('\n') || '(nothing on record)'}

HOW TO JUDGE A ROW

- Find the food in the house yourself. Names will not match exactly: the list says "Mozzarella", a card says "Mozzarella Pearls" (a different food) and another says "Mozzarella" (the same). "Cheddar Cheese" on the list and "Sliced Cheddar" in the house are different forms; think about whether the meal could use it, and if you count it, say so. Two cards can be the same food; add them up.
- Work in the food's real amounts. A meal that needs 3 cups of shredded mozzarella against one 2-cup bag is short by a bag. A meal that needs one can against half a can is short by one can. Use the package size when the row gives one; when it does not, use what you know about how the food is sold.
- Add up every meal that uses the food. The row's own amount is that total.
- A card past its date does not count. A card within its date counts in full. Pantry cards count.
- A card marked "seen in the house" was looked at on that day and found to be there, but has no real date on file. Judge it by what the food is and when it was seen: a can, a jar, a frozen bag, crackers, a block of hard cheese seen this week are fine for weeks; fresh produce, opened dips and leftovers seen a week ago are not to be counted on.
- Food that will have gone off before the meal that needs it does not count for that meal. Say so.
- A row added by hand is something they asked for outright. Say "have" only if the house plainly holds plenty of exactly that; otherwise "need".
- A regular they keep in: "have" if the house holds a comfortable amount, otherwise "need".
- "buy" is whole packages. Never less than the meals are short by.
- When you cannot tell, the row stays on the list: "need". A meal short of an ingredient is the failure to avoid; one extra item is not.

Give every row a verdict.`;

const readList = async (pantry, { readStructured }) => {
  const parsed = await readStructured({
    model: MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: LIST_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildListPrompt(pantry) }] }]
  }, 'That list was too long to work through in one go.');
  return { kind: 'list', rows: parsed.rows ?? [] };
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

const readPantry = async ({ pantry }, tools) => {
  if (pantry.kind === 'menu') return readMenu(pantry, tools);
  if (pantry.kind === 'list') return readList(pantry, tools);
  if (pantry.kind === 'tidy') return readTidy(pantry, tools);
  return readSizes(pantry, tools);
};

module.exports = {
  pantryRequestError,
  readPantry,
  buildListPrompt,
  buildTidyPrompt,
  buildSizesPrompt,
  LIST_SCHEMA,
  TIDY_SCHEMA,
  SIZES_SCHEMA
};
