// THE MENU (2026-12-16). Matt, after a day of rebuilding the kitchen wall on
// top of the hat's fixed ingredient lists:
//
//   "it's not being very clever with the requirements. Pesto pasta in our
//    meals says that it need farfalle or rotini but that's not really a hard
//    requirement. Similarly, ham isn't a hard requirement for grilled cheese.
//    None of our recipes should be seen as locked. I want to hand total
//    control of our meals over to Claude and have you derive meals based on
//    what we have. The existing meals are a good starting point of what we
//    like and how we make them but they are not rigid, use some good sense."
//
//   "I want to tell Claude what we like to eat (the existing meals from the
//    hat). I want to keep Claude apprised of what we have in the kitchen ...
//    I want Claude to determine what meals we can make from the food we have.
//    I want Claude to add new meals to the rotation and tell me what to buy
//    when I go shopping. I want Claude to help Carrie cook the meals."
//
// So this is one read, asked after every fridge check and receipt: the house
// (every card, with its count), what they like (the hat's meals, as taste and
// method), what they have eaten lately and said about it. Back comes THE
// MENU: every dinner that can be made right now, each with what it takes out
// of which card and the steps the kitchen wall walks through, and what to
// buy. A fourth kind of `pantry` job (pantry.js dispatches here).
//
// What is not taken on trust (`checkMenu`): a dinner may only draw on cards
// that exist, for amounts above zero; one that does not is dropped, never
// repaired. How many dinners the house holds is then worked out by code from
// those amounts (src/store/menu.js), so it stays true as dinners are cooked
// without asking again.

const { creameryCatalog, creamerySection, creameryWeek, realOrder } = require('./creamery.js');

const MODEL = 'claude-opus-5-5';
const MAX_CARDS = 400;
const MAX_MEALS = 80;
const MAX_NOTES = 60;
const MAX_DINNERS = 14;

const short = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const isList = (value, max) => Array.isArray(value) && value.length <= max;

const menuRequestError = (pantry) => {
  const bad = (error) => ({ status: 400, error });
  if (!isList(pantry.inventory, MAX_CARDS) || !pantry.inventory.every((c) => c && short(c.id, 40) && short(c.title, 80))) return bad('inventory must be a short list of cards');
  if (pantry.inventory.length < 5) return bad('There is too little in the house to plan dinners from. Do a fridge check first.');
  if (!isList(pantry.meals || [], MAX_MEALS)) return bad('meals must be a short list');
  for (const field of ['recent', 'keepers', 'declined', 'missing', 'shopping', 'stocked', 'chosen', 'amounts', 'reviews']) {
    if (!isList(pantry[field] || [], MAX_NOTES) || !(pantry[field] || []).every((line) => short(line, 300))) return bad(`${field} must be a short list of short lines`);
  }
  // Dinners someone asked for and said yes to (wish.js): each a whole recipe on one line.
  if (!isList(pantry.asked || [], 8) || !(pantry.asked || []).every((line) => short(line, 2600))) return bad('asked must be a short list of recipes');
  if (pantry.household !== undefined && !short(pantry.household, 1500)) return bad('household must be a short description');
  return null;
};

const MENU_SCHEMA = {
  type: 'object',
  properties: {
    note: { type: 'string', description: 'Two or three plain sentences to the person who shops: what the house can do right now and what is running thin.' },
    dinners: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'What they would call it. A standby keeps its own name.' },
          kind: { type: 'string', enum: ['standby', 'twist', 'new'], description: 'standby: one of their meals as they make it (with sensible swaps). twist: one of their meals with a real change or a side added. new: not one of theirs.' },
          basedOn: { type: 'string', description: 'The name of the meal of theirs it comes from, exactly as given. Empty for a new one.' },
          minutes: { type: 'integer', description: 'Honest minutes from walking in to food on the table, waits included.' },
          line: { type: 'string', description: 'One short sentence: what it is, and for a twist or a swap, what is different tonight.' },
          uses: {
            type: 'array',
            description: 'Every food from the house this dinner takes, each tied to its card.',
            items: {
              type: 'object',
              properties: {
                cardId: { type: 'string', description: 'The id in square brackets of the card it comes from.' },
                amount: { type: 'string', description: 'How much, as a cook would say it: "1 lb", "2 cups shredded", "half the bag".' },
                packages: { type: 'number', description: 'That amount as a fraction of ONE package on the card: 1 for a whole box, 0.5 for half a bag, 2 for two packs. Must not exceed the card\'s count.' }
              },
              required: ['cardId', 'amount', 'packages'],
              additionalProperties: false
            }
          },
          basics: { type: 'array', items: { type: 'string' }, description: 'Assumed basics it uses that are not cards: salt, pepper, water, dried spices.' },
          forCarrie: { type: 'string', description: 'If the dinner has meat that is NOT from the creamery: how her meat-free portion is made. Empty otherwise, including when its only meat is from the creamery.' },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'At most 34 characters, readable from across a kitchen: "Boil the water".' },
                text: { type: 'string', description: 'One or two plain sentences, at most 240 characters: exactly what to do, with heat and what to look for.' },
                timerLabel: { type: 'string', description: 'If this step ends by starting a clock: what is timed, one to three words ("Pasta", "Oven"). Empty otherwise.' },
                timerMinutes: { type: 'number', description: 'Minutes on that clock, or 0 for none.' }
              },
              required: ['title', 'text', 'timerLabel', 'timerMinutes'],
              additionalProperties: false
            }
          },
          finish: { type: 'string', description: 'One line for the table: how to serve it.' },
          ahead: {
            type: 'object',
            description: 'Work that can be done earlier in the day so that dinner itself is quick. minutes 0 when there is none.',
            properties: {
              minutes: { type: 'integer', description: 'Hands-on minutes of the early work, at most 15. 0 for none.' },
              what: { type: 'string', description: 'What to do, as a short instruction: "Put the tofu in the marinade and the fridge." Empty for none.' },
              hoursBefore: { type: 'number', description: 'How many hours before dinner it must be done at the latest (marinate 4 hours: 4). 1 if it only needs doing before she starts.' },
              thenMinutes: { type: 'integer', description: 'Honest minutes at dinner time once the early work is done.' }
            },
            required: ['minutes', 'what', 'hoursBefore', 'thenMinutes'],
            additionalProperties: false
          }
        },
        required: ['name', 'kind', 'basedOn', 'minutes', 'line', 'uses', 'basics', 'forCarrie', 'steps', 'finish', 'ahead'],
        additionalProperties: false
      }
    },
    buy: {
      type: 'array',
      description: 'What to buy at the next shop, most useful first.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The food, as it would be written on a shopping list.' },
          amount: { type: 'string', description: 'How much to buy: "1 lb", "2 cans", "1 bunch".' },
          why: { type: 'string', description: 'A few words: which dinners it brings back or makes possible, or "out of it".' },
          shop: { type: 'string', enum: ['store', 'creamery'], description: 'store: Harris Teeter. creamery: South Mountain Creamery, only for something on its list, named exactly as it is there.' }
        },
        required: ['name', 'amount', 'why', 'shop'],
        additionalProperties: false
      }
    },
    tryNext: {
      type: 'array',
      description: 'Something new: one or two dinners for them to TRY this week that the house cannot make yet, with only what must be bought for each.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'What it is called.' },
          line: { type: 'string', description: 'One short sentence on what it is, plainly, the way you would tell a friend.' },
          minutes: { type: 'integer', description: 'Honest minutes from walking in to food on the table.' },
          buy: {
            type: 'array',
            description: 'Only the foods the house does not already have for it: at most 5.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'The food, as it would be written on a shopping list.' },
                amount: { type: 'string', description: 'How much to buy: "1 lb", "1 can", "1 bunch".' },
                shop: { type: 'string', enum: ['store', 'creamery'], description: 'store: Harris Teeter. creamery: South Mountain Creamery, only for something on its list, named exactly as it is there.' }
              },
              required: ['name', 'amount', 'shop'],
              additionalProperties: false
            }
          }
        },
        required: ['name', 'line', 'minutes', 'buy'],
        additionalProperties: false
      }
    }
  },
  required: ['note', 'dinners', 'buy', 'tryNext'],
  additionalProperties: false
};

const HOUSEHOLD = `Three people eat dinner: Matt, a large 43-year-old man; Carrie, a petite 43-year-old woman; and Natalie, a 13-year-old girl. All three eat ordinary amounts. Size every dinner for the three of them, a satisfying plate each with no planned leftovers: a large man eats noticeably more than the other two. Matt plans, shops and keeps this record of the kitchen. Carrie cooks, and most nights she has 15 to 30 minutes. Carrie is vegetarian with one exception: she eats meat and fish from South Mountain Creamery, their farm delivery. A dinner whose only meat is a card marked "from the creamery" is hers too, with nothing extra. Any other meat (hot dogs, pepperoni, supermarket chicken) needs a meat-free portion made beside it (they keep veggie patties, veggie dogs and the like for this). Carrie and Natalie both hate cilantro: never put it in a dinner, a garnish or anything to buy, and choose dishes that do not depend on it. They eat simply and like what they like; they also want more variety than they have been getting, and Matt has asked you to widen what they eat: he will buy what you suggest for something new. Matt shops at Harris Teeter (a full-size Kroger-group supermarket in Washington, DC, with an international aisle, a deli, a bakery and its own HT Traders line); everything to buy there must be something a store like that keeps on the shelf, not a specialty-shop or online-only ingredient. Fresh meat and fish come from the creamery instead, because then Carrie eats it too.`;

const cardLine = (c) => {
  const bits = [`count ${Number(c.quantity) > 0 ? c.quantity : 1}`];
  if (c.unit) bits.push(`one package is ${c.unit}`);
  if (c.creamery) bits.push('from the creamery');
  if (c.pantry) bits.push('keeps for months');
  if (!c.pantry && Number.isFinite(Number(c.days)) && Number(c.days) >= 0) bits.push(Number(c.days) < 1 ? 'came into the house today' : `in the house ${Math.round(Number(c.days))} ${Math.round(Number(c.days)) === 1 ? 'day' : 'days'}`);
  return `[${c.id}] ${c.title} (${bits.join('; ')})`;
};

const mealLine = (m) => {
  const foods = (m.ingredients || []).map((i) => `${i.quantity ?? ''} ${i.units || ''} ${i.name}`.replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
  const bits = [foods || 'no ingredients recorded'];
  if (m.how) bits.push(`how they make it: ${String(m.how).slice(0, 400)}`);
  if (m.minutes) bits.push(`about ${m.minutes} minutes`);
  if (m.lastHad) bits.push(`last had ${m.lastHad}`);
  return `- ${m.name}: ${bits.join('; ')}`;
};

const section = (title, lines) => (lines && lines.length ? `\n${title}\n${lines.map((line) => `- ${line}`).join('\n')}\n` : '');

const buildMenuPrompt = ({ inventory, meals = [], recent = [], keepers = [], declined = [], missing = [], shopping = [], stocked = [], chosen = [], amounts = [], reviews = [], asked = [], household, today, creamery = '' }) => `You plan dinner for a household. They have handed you the whole job: you decide what they can cook from what is in the house, you bring in new dinners, you say what to buy. Today is ${today || 'today'}.

THE HOUSEHOLD
${household || HOUSEHOLD}

WHAT IS IN THE HOUSE
Every food they have, one card each. This list is the truth: it was read out by someone standing in the kitchen. The count is packages (fractions are part-used ones). The id in square brackets is how you refer to a card.
${inventory.map(cardLine).join('\n')}

${creamery}
Also assume: salt, pepper, water, and an ordinary rack of dried spices. NOTHING ELSE is assumed. Oil, butter, flour, sugar, milk, eggs, garlic, onions: if a dinner needs one, it must be a card above.

WHAT THEY LIKE, AND HOW THEY MAKE IT
Their own meals. Read these as taste and method, not as fixed recipes: the ingredient lists are what they usually buy for it, and almost none of it is a hard requirement. Pesto pasta works with any pasta shape in the house. Grilled cheese does not need the ham. A salad can lose a topping. What makes a meal THAT meal (the hot dogs in hot dogs, the cheese in shells and cheese) is required; the rest is whatever sensible thing the house has.
${meals.length ? meals.map(mealLine).join('\n') : '- (none recorded)'}
${section('WHAT THEY HAVE EATEN LATELY (most recent first; do not lead with the same dinners again)', recent)}${section('NEW DINNERS THEY TRIED AND WANT AGAIN', keepers)}${section('DINNERS THEY PASSED ON OR DID NOT LIKE (learn from it; do not offer the disliked ones)', declined)}${section('TIMES THE COOK FOUND A FOOD WAS NOT ACTUALLY THERE', missing)}${section('WHAT THEY HAVE TOLD YOU ABOUT THEIR SHOPPING (standing rules for "buy"; a food they get elsewhere never goes in it)', shopping)}${section('FOODS THEY KEEP IN THE HOUSE (not only for dinner: breakfast, lunches, snacks, basics)', stocked)}${section('HOW MUCH THERE WAS: what the cook said after recent dinners, with what the dinner drew on. Size the same or similar dinners up or down to match; the most recent say counts most', amounts)}${section('WHAT THEY SAID AFTER DINNER: each person\'s "did you like it?" and any note for next time. Act on the notes when you write that dinner or one like it again (a change they asked for goes into its steps); lead less with dinners they did not like', reviews)}${section('SOMETHING NEW YOU ALREADY CHOSE FOR THEM TO TRY (they may have shopped for these; see "Something new" below)', chosen)}${section('DINNERS SOMEONE IN THE HOUSE ASKED FOR (a recipe was found and they said yes; see "Asked for" below)', asked)}
WRITE THE MENU

Dinners: every dinner they could honestly cook tonight from the cards above, up to ${MAX_DINNERS}, best first.
- Start with their own meals: every one the house can make, adapted with good sense where it is missing something inessential. Say what you swapped in "line".
- Then make it more interesting, because they asked for variety: a twist on one of theirs (a side added from what is in the house, a different vegetable, a different finish), and two or three NEW dinners in the same spirit as what they like: simple, familiar ingredients, nothing fussy. A new dinner should be something a person who likes their meals would be glad to see.
- Cover the clock: Carrie usually has 15 to 30 minutes, so most dinners should fit in 30 and several in 20. Include one or two longer ones only if the house suits them. Be honest about minutes; oven time counts.
- MEAT FIRST. Fresh meat and fish are the food in this house that goes bad soonest and costs the most to waste, and the household has asked you to be aggressive about using them up. Find every card that is raw meat, poultry or fish (not cured or tinned, and not one whose name says frozen). Each of those cards must have at least two dinners on the menu, one of them 30 minutes or less, and those dinners go at the TOP of the list, ahead of everything except a dinner someone asked for. Order them by which meat is most urgent: the card that has been in the house longest first ("in the house N days"), and at the same age fish and ground meat before poultry, poultry before whole cuts of beef or pork. Fresh meat is at its limit around three days in the house, fish and ground meat around two, so a card at or past that leads the whole menu. When you can, give a meat dinner the whole package so no raw part is left over; if a part would be left, offer a second dinner that finishes it. Start each meat dinner's "line" by saying which meat it uses up and that it should be cooked soon.
- If a dinner cannot be made without a food that is not in the house, leave it out. Do not offer a dinner that is missing the thing that makes it what it is.

For each dinner:
- "uses": every card it draws on and how much, as a fraction of one package of that card, enough for the three of them (see THE HOUSEHOLD and HOW MUCH THERE WAS). Never more than the card's count. Two dinners may draw on the same card; the app works out how many can be made together.
- "steps": 4 to 9 steps for someone who knows how to cook and is reading from across the kitchen. Put waits first (water on, oven on) and use the waiting time. A step with a timer ENDS at the moment the clock starts ("Drop the pasta in and stir once."), because the screen starts the timer when she taps that the step is done; what to do meanwhile goes in the next steps. Real times and temperatures (Fahrenheit).
- If it has meat that is not from the creamery, "forCarrie" says how her portion is made, and the steps keep it apart (its own skillet or tray). Creamery meat needs neither.
- "ahead": the longer dinners are the ones they never get to, so help with those. When a dinner runs past about 35 minutes, or has a wait in it (marinating, thawing, soaking, a dough rising, a slow oven), and up to 15 minutes of work earlier in the day would leave a dinner that takes 30 minutes or less, say what that work is, how many hours before dinner it must be done by, and the minutes left at dinner. Make sure two or three such dinners are on the menu when the house allows. For every other dinner, minutes 0 and empty text. When a dinner has ahead work, its FIRST step is that work, titled starting "Ahead:", so the cook can tap past it if it is done.
- Plain words. Say skillet, tray or dish, never the word "pan". No dashes as punctuation. No brand names beyond what is on a card.

Buy: what Matt should get at the next shop, up to 24 items, most useful first. Think of the next week of dinners: what would bring back the meals of theirs the house cannot make right now and what the dinners above will use up. Then the foods they keep in (FOODS THEY KEEP IN THE HOUSE, when that list is given): any of those with no card above, or whose card is nearly finished, belongs here too, and its "why" says it is one they keep in. Ordinary supermarket food, or the creamery's. Do not list anything the house has plenty of. Before you list a food, find its card: a card's count is in packages (1.67 of eggs is a carton and two thirds, not two eggs), and a food with a whole package or more on its card goes on the list only when the dinners above will use more than is there, in which case its "why" says how much there is and how much they need. Shredded, sliced and block forms of one cheese stand in for each other unless a dinner truly needs the form. What "Something new" needs goes there, not here.
- "shop" says where: "store" for Harris Teeter; "creamery" only for something on the creamery's list above, named exactly as it is there. Fresh meat and fish: the creamery, so Carrie eats it. Remember the creamery's order arrives on its day, not before.

Asked for (only when DINNERS SOMEONE IN THE HOUSE ASKED FOR is given): these matter more than anything you would choose yourself, because a person in the house asked for them by name.
- If the cards above can make one now, it goes in "dinners" near the top, under EXACTLY the name given, kind "new", following the recipe's ingredients and method (sized as given; a sensible stand-in from the house is fine), and its "line" says who asked for it.
- If they cannot, everything it still lacks goes in "buy", ahead of the variety buys, each "why" naming the dinner and who asked ("for the chili Natalie asked for"). It does not go in "tryNext".
- Mention in the note which asked-for dinners are ready and which are waiting on the shop.

Something new ("tryNext"): this is how they widen what they eat, and Matt buys what you put here without second-guessing it, so choose well. One or two dinners they have never had, that the house cannot make yet, each needing at most five foods bought.
- Something genuinely different from their usual run (another cuisine, a new way with vegetables, a dish they would not think of), but simple: weeknight cooking, 40 minutes or less, ordinary supermarket food.
- Vegetarian at heart, or built on creamery meat or fish (which Carrie eats), or with Carrie's portion easy to make beside it. Never cilantro. Nothing they passed on or did not like.
- "buy" lists only what the house lacks for it; count on the cards above for the rest.
- If a dinner under SOMETHING NEW YOU ALREADY CHOSE is now possible from the cards above, it has been shopped for: put it in "dinners" as a "new" dinner under the same name (and not in "tryNext"). If it is still not possible, offer it again in "tryNext" under the same name, unless they passed on it.
- Not a dinner already in "dinners".

Note: two or three plain sentences to Matt about where the kitchen stands. If there is fresh meat or fish in the house, the first sentence names it and says which to cook first and by about when.`;

const clip = (value, max) => String(value || '').trim().slice(0, max);

/**
 * The early work, kept only when it is real: a few hands-on minutes, a
 * deadline within the day, and a dinner that is quicker for it.
 */
const aheadOf = (ahead, minutes) => {
  const work = Math.round(Number(ahead?.minutes));
  const then = Math.round(Number(ahead?.thenMinutes));
  const hours = Number(ahead?.hoursBefore);
  const what = clip(ahead?.what, 200);
  if (!what || !(work >= 2 && work <= 20) || !(then >= 5 && then < minutes) || !(hours >= 0.5 && hours <= 10)) return {};
  return { ahead: { minutes: work, what, hoursBefore: Math.round(hours * 2) / 2, thenMinutes: then } };
};

/**
 * The menu as it will be kept: every dinner whose `uses` all name real cards
 * for real amounts. A dinner that does not is dropped and counted, never
 * repaired; steps and text are trimmed to what the wall can show.
 */
const checkMenu = (parsed, inventory = [], creamery = []) => {
  // A creamery buy must be on its list; otherwise it's a Harris Teeter one.
  const byName = new Map(creamery.map((item) => [item.name.toLowerCase(), item]));
  const where = (item) => {
    const hit = item?.shop === 'creamery' ? byName.get(clip(item?.name, 80).toLowerCase()) : null;
    return hit ? { shop: 'creamery', creameryId: hit.id } : { shop: 'store' };
  };
  const cards = new Map(inventory.map((card) => [card.id, Number(card.quantity) > 0 ? Number(card.quantity) : 1]));
  // The card's name rides on each use: a card used up is deleted, and without
  // this the menu could only say a dinner "needs 1 lb" of something.
  const titles = new Map(inventory.map((card) => [card.id, clip(card.title, 80)]));
  const dropped = [];
  const seen = new Set();
  const dinners = [];
  for (const dinner of Array.isArray(parsed?.dinners) ? parsed.dinners : []) {
    const name = clip(dinner?.name, 80);
    const steps = (Array.isArray(dinner?.steps) ? dinner.steps : [])
      .map((step) => {
        const minutes = Number(step?.timerMinutes);
        const out = { title: clip(step?.title, 40), text: clip(step?.text, 300) };
        if (minutes > 0 && minutes <= 120 && clip(step?.timerLabel, 30)) out.timer = { label: clip(step.timerLabel, 30), minutes };
        return out;
      })
      .filter((step) => step.title && step.text);
    const uses = [];
    let bad = '';
    for (const use of Array.isArray(dinner?.uses) ? dinner.uses : []) {
      const have = cards.get(use?.cardId);
      const packages = Number(use?.packages);
      if (have === undefined) { bad = `names a card that does not exist (${use?.cardId})`; break; }
      if (!(packages > 0)) { bad = 'takes nothing from a card it lists'; break; }
      // A little over the count is rounding ("the whole bag" of 0.9); more is a dinner the house cannot make.
      if (packages > have * 1.15 + 0.05) { bad = `wants more of a card than there is (${use.cardId})`; break; }
      uses.push({ cardId: use.cardId, title: titles.get(use.cardId) || '', amount: clip(use.amount, 60), packages: Math.min(packages, have) });
    }
    const minutes = Math.round(Number(dinner?.minutes));
    if (!bad && !name) bad = 'has no name';
    if (!bad && seen.has(name.toLowerCase())) bad = 'is on the menu twice';
    if (!bad && !uses.length) bad = 'uses nothing from the house';
    if (!bad && steps.length < 2) bad = 'has no steps';
    if (!bad && !(minutes >= 3 && minutes <= 240)) bad = 'has no honest time';
    if (bad) { dropped.push(`${name || 'A dinner'} ${bad}`); continue; }
    seen.add(name.toLowerCase());
    dinners.push({
      id: `d${dinners.length + 1}`,
      name,
      kind: ['standby', 'twist', 'new'].includes(dinner.kind) ? dinner.kind : 'new',
      basedOn: clip(dinner.basedOn, 80),
      minutes,
      line: clip(dinner.line, 240),
      uses,
      basics: (Array.isArray(dinner.basics) ? dinner.basics : []).map((b) => clip(b, 40)).filter(Boolean).slice(0, 12),
      forCarrie: clip(dinner.forCarrie, 240),
      steps: steps.slice(0, 12),
      finish: clip(dinner.finish, 200),
      ...aheadOf(dinner.ahead, minutes)
    });
    if (dinners.length >= MAX_DINNERS) break;
  }
  const buy = (Array.isArray(parsed?.buy) ? parsed.buy : [])
    .map((item) => ({ name: clip(item?.name, 80), amount: clip(item?.amount, 40), why: clip(item?.why, 160), ...where(item) }))
    .filter((item) => item.name)
    .slice(0, 24);
  const taken = new Set(dinners.map((d) => d.name.toLowerCase()));
  const tryNext = (Array.isArray(parsed?.tryNext) ? parsed.tryNext : [])
    .map((t) => ({
      name: clip(t?.name, 80),
      line: clip(t?.line, 240),
      minutes: Math.round(Number(t?.minutes)) || null,
      buy: (Array.isArray(t?.buy) ? t.buy : []).map((b) => ({ name: clip(b?.name, 80), amount: clip(b?.amount, 40), ...where(b) })).filter((b) => b.name).slice(0, 6)
    }))
    .filter((t) => t.name && t.buy.length && !taken.has(t.name.toLowerCase()))
    .slice(0, 2);
  return { menu: { note: clip(parsed?.note, 600), dinners, buy, tryNext }, dropped };
};

const NO_MENU = 'No dinners came together from what is in the house.';
// 14 dinners with their steps, the buy list and Something new, plus adaptive
// thinking, passed 32000 tokens on 2026-12-17. 48000 is about seven and a half
// minutes: inside the function's 900 s and the twelve the app waits.
const MENU_MAX_TOKENS = 48000;
const readMenu = async (pantry, { readStructured }) => {
  // The creamery is an extra; a menu still comes without it.
  let creamery = [];
  try { creamery = await creameryCatalog(); } catch (error) { console.log('menu: creamery catalog unavailable -', error.message); }
  const today = pantry.today || new Date().toISOString().slice(0, 10);
  // The real order, when the app has it (it replaces the Monday guess).
  const real = realOrder(pantry.creameryOrder, today);
  const parsed = await readStructured({
    model: MODEL,
    max_tokens: MENU_MAX_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: MENU_SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'text', text: buildMenuPrompt({ ...pantry, creamery: creamerySection(creamery, today, real) }) }] }]
  }, 'The menu was too long to write in one go.');
  const { menu, dropped } = checkMenu(parsed, pantry.inventory, creamery);
  if (creamery.length) menu.creamery = real ? { orderBy: real.orderBy, arrives: real.arrives } : creameryWeek(today);
  if (dropped.length) console.log('menu: dropped', dropped.length, '-', dropped.join(' | '));
  if (!menu.dinners.length && !menu.buy.length) {
    const error = new Error(NO_MENU);
    error.userFacing = true;
    throw error;
  }
  return { kind: 'menu', menu, dropped: dropped.length };
};

module.exports = { HOUSEHOLD, MENU_SCHEMA, MAX_DINNERS, NO_MENU, buildMenuPrompt, checkMenu, menuRequestError, readMenu };
