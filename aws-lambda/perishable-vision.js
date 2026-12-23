// Reads grocery items out of a photo, so they can become Perishable timers.
//
// SHAPED AS A JOB, NOT A REQUEST — the architecture is Shelfie's, ported
// whole, because every piece of it failed once over there in a way that is
// now understood. Reading a dense photo takes 40-100+ seconds and API
// Gateway's integration timeout is a hard 30, so:
//
//   POST /scan          -> validates, stores a pending job, invokes ITSELF
//                          asynchronously, returns 202 { jobId }
//   (async invocation)  -> does the vision call, writes the result to S3
//   GET  /scan?job=ID   -> reports pending / done / failed
//
// One function rather than two because the worker shares every line of the
// reading logic. The async invocation is told apart by a marker the API
// can't forge: API Gateway events always carry requestContext.http, and this
// one doesn't. The photo goes to S3 rather than riding in the invoke payload
// (async invocations cap at 1MB; a real 1568px photo is ~1.16MB of base64).
//
// Runs on Lambda for one reason: the Anthropic key.
//
// AUTH IS THE HOUSEHOLD KEY, not a Firebase ID token — Perishable has no
// Firebase Auth (see src/lib/householdKey.js for why). The key is a bearer
// capability whose validity is checked against the database itself: a key
// under which a household actually exists is a real key. The endpoint spends
// money on every call and its URL ships in the public bundle, so it cannot
// be open; CORS only constrains browsers and this check is the actual gate.

const Anthropic = require('@anthropic-ai/sdk');
const crypto = require('crypto');
const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
// The shopping list's judgement, the fridge tidy and the package sizes (2026-11-30).
const { pantryRequestError, readPantry } = require('./pantry.js');
const { handleStore } = require('./kroger.js');
const { handleCreamery } = require('./creameryRoute.js');

const client = new Anthropic();
const s3 = new S3Client({});
const lambda = new LambdaClient({});

const JOBS_BUCKET = process.env.JOBS_BUCKET;
const SELF = process.env.AWS_LAMBDA_FUNCTION_NAME;
const jobKey = (id) => `jobs/${id}.json`;
const inputKey = (id) => `jobs/${id}-input.json`;

const DATABASE_URL = 'https://meal-hat-default-rtdb.firebaseio.com';
const KEY_RE = /^[A-Za-z0-9_-]{32,}$/;

const putJob = async (id, body) => {
  await s3.send(new PutObjectCommand({
    Bucket: JOBS_BUCKET,
    Key: jobKey(id),
    Body: JSON.stringify(body),
    ContentType: 'application/json'
  }));
};

const putInput = async (id, payload) => {
  await s3.send(new PutObjectCommand({
    Bucket: JOBS_BUCKET,
    Key: inputKey(id),
    Body: JSON.stringify(payload),
    ContentType: 'application/json'
  }));
};

const getInput = async (id) => {
  const out = await s3.send(new GetObjectCommand({ Bucket: JOBS_BUCKET, Key: inputKey(id) }));
  return JSON.parse(await out.Body.transformToString());
};

const getJob = async (id) => {
  try {
    const out = await s3.send(new GetObjectCommand({ Bucket: JOBS_BUCKET, Key: jobKey(id) }));
    return JSON.parse(await out.Body.transformToString());
  } catch (error) {
    // S3 answers a missing key with AccessDenied (403), NOT NoSuchKey, unless
    // the caller also holds s3:ListBucket — which this role deliberately does
    // not. Both mean "no such job" here.
    const status = error?.$metadata?.httpStatusCode;
    if (error?.name === 'NoSuchKey' || status === 404 || status === 403) return null;
    throw error;
  }
};

// Reading a printed best-by date off a carton, telling a shallot from a
// pearl onion, and matching "cheddar" to the household's own "Cheddar
// Cheese" all want the strong model. A wrong food with a wrong date is worse
// than no timer.
const MODEL = 'claude-opus-5';

const ALLOWED_ORIGINS = [
  'https://mealhat.com',
  'https://www.mealhat.com',
  'https://suppergood.com',
  'https://www.suppergood.com',
  // Vue CLI's dev server. 8087 is what the merge was driven against; 8080 is
  // the default. Perishable's Vite port (5173) is gone with perishable.
  'http://localhost:8087',
  'http://localhost:8080'
];

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// The household's template names ride along so the model can answer in the
// household's own vocabulary. Bounded so the prompt can't be stuffed.
const MAX_KNOWN_FOODS = 200;
const MAX_KNOWN_FOOD_LENGTH = 60;

let activeOrigin = ALLOWED_ORIGINS[0];

const corsHeaders = () => ({
  'Access-Control-Allow-Origin': activeOrigin,
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Firebase-Token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json'
});

const response = (statusCode, body) => ({
  statusCode,
  headers: corsHeaders(),
  body: JSON.stringify(body)
});

// --- Fridge key verification -------------------------------------------------
// A key is valid when a fridge actually exists under it. The shallow read is
// tiny regardless of how much the fridge holds. Verified keys are cached per
// container so polling doesn't hammer Firebase.
//
// THIS READ MUST BE AUTHENTICATED, and that is the bug this version fixes.
//
// It used to be a bare unauthenticated GET, which worked only while the rules
// left the node readable to anyone. When every path started requiring
// `auth != null` (perishable, 2026-08-29) the read began returning 401 for
// EVERY key — so verification failed for everyone and every scan was rejected
// before it ever reached the model. Nothing logged it as a fault; scans simply
// stopped working. Meal-hat's fridge rules require auth too, so the same trap
// is still here.
//
// The caller therefore sends its Firebase ID token alongside the capability
// key, and it rides on the verification read as `?auth=`. That is strictly
// STRONGER than the original: a caller now needs the 32-char secret AND a real
// session, where before the secret alone was enough.
//
// The token is never trusted on its own — it is anonymous and anyone can mint
// one. It only lets the read happen; the KEY is still what proves which fridge
// you may touch, because the key is the path.

const keyCache = new Map();
const KEY_CACHE_MS = 10 * 60 * 1000;

const verifyFridgeKey = async (authorization, idToken) => {
  const key = (authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!KEY_RE.test(key)) return null;
  if (!idToken) return null;

  // Cached per key AND token, so a stale token cannot ride in on a key someone
  // else verified a minute ago.
  const cacheKey = `${key}:${idToken.slice(-24)}`;
  const cached = keyCache.get(cacheKey);
  if (cached && Date.now() < cached) return { key };

  const res = await fetch(
    `${DATABASE_URL}/fridge/${key}.json?shallow=true&auth=${encodeURIComponent(idToken)}`
  );
  if (!res.ok) return null;
  const value = await res.json();
  if (value === null) return null; // well-formed key, but no fridge lives there

  keyCache.set(cacheKey, Date.now() + KEY_CACHE_MS);
  if (keyCache.size > 100) {
    for (const [k, expiresAt] of keyCache) {
      if (Date.now() >= expiresAt) keyCache.delete(k);
    }
  }
  return { key };
};

// --- Rate limiting ----------------------------------------------------------
// Per-container and in-memory — a speed bump against a looping client, not a
// guarantee. Same shape and reasoning as Shelfie's.
const RATE_LIMIT = { windowMs: 60_000, maxPerWindow: 8 };
const recentCalls = new Map();

const withinRateLimit = (key) => {
  const now = Date.now();
  const calls = (recentCalls.get(key) || []).filter((at) => now - at < RATE_LIMIT.windowMs);

  if (calls.length >= RATE_LIMIT.maxPerWindow) {
    recentCalls.set(key, calls);
    return false;
  }

  calls.push(now);
  recentCalls.set(key, calls);

  if (recentCalls.size > 500) {
    for (const [k, times] of recentCalls) {
      if (!times.some((at) => now - at < RATE_LIMIT.windowMs)) recentCalls.delete(k);
    }
  }

  return true;
};

// --- The read ---------------------------------------------------------------

// Structured output so the response can't arrive as prose that needs
// regexing. `additionalProperties: false` throughout.
const GROCERY_SCHEMA = {
  type: 'object',
  properties: {
    photoKind: {
      type: 'string',
      enum: ['groceries', 'receipt', 'storage'],
      description: 'What this photo actually is: food just bought ("groceries"), a printed shop receipt ("receipt"), or the inside of a fridge, freezer, cupboard or pantry ("storage").'
    },
    purchaseDate: {
      type: 'string',
      description: 'RECEIPTS ONLY: the transaction date printed on the receipt, as YYYY-MM-DD. Empty string if this is not a receipt or the date is not legible. Never guess.'
    },
    items: {
      type: 'array',
      description: 'Every distinct perishable food item — visible in the photo, or listed on the receipt.',
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'The food, named the way a person writes a fridge list: "Cheddar Cheese", "Strawberries". Not a brand, size, or full product name. On a receipt this means expanding the abbreviation: "GV MLK 2% GAL" is "Milk".'
          },
          printedText: {
            type: 'string',
            description: 'RECEIPTS ONLY: the line exactly as printed, so a person can check the expansion. Empty string for a photo of food itself.'
          },
          knownFoodMatch: {
            type: 'string',
            description: 'If this is the same food as one of the known foods listed in the prompt, EXACTLY that known name, character for character. Empty string if none of them is this food.'
          },
          quantity: {
            type: 'integer',
            description: 'How many of this food: on a receipt, how many were bought ("2 @ 3.49" is 2, a single line is 1); in a photo, how many packages are visible. At least 1.'
          },
          printedDate: {
            type: 'string',
            description: 'A use-by / best-by / sell-by date printed on the packaging and actually legible in the photo, as YYYY-MM-DD. Empty string if no date is legible. Never guess a date.'
          },
          perishable: {
            type: 'boolean',
            description: 'True if this food goes off on a timescale worth a countdown — dairy, meat, produce, bread, leftovers, opened jars, frozen food. False for shelf-stable stores: tins, dry pasta and rice, flour, sugar, spices, unopened condiments, anything that keeps for years.'
          },
          estimatedShelfLifeDays: {
            type: 'integer',
            description: 'Typical days this food stays good at home, stored the normal way for that food (fridge for dairy and produce that needs it, counter or pantry otherwise), starting from today.'
          },
          box: {
            type: 'object',
            description: 'Where this item sits in the photo, as fractions of the image. Used to crop the photo so a person can see which item is being asked about.',
            properties: {
              x: { type: 'number', description: 'Left edge, 0 (far left) to 1 (far right).' },
              y: { type: 'number', description: 'Top edge, 0 (top) to 1 (bottom).' },
              width: { type: 'number', description: 'Width as a fraction of the image width.' },
              height: { type: 'number', description: 'Height as a fraction of the image height.' }
            },
            required: ['x', 'y', 'width', 'height'],
            additionalProperties: false
          }
        },
        required: ['name', 'printedText', 'knownFoodMatch', 'quantity', 'printedDate', 'estimatedShelfLifeDays', 'box'],
        additionalProperties: false
      }
    },
    skipped: {
      type: 'array',
      description: 'Things deliberately not listed as perishable food.',
      items: {
        type: 'object',
        properties: {
          what: { type: 'string' },
          why: { type: 'string' }
        },
        required: ['what', 'why'],
        additionalProperties: false
      }
    },
    obscured: {
      type: 'integer',
      description: 'Roughly how many items are visible but too hidden to identify at all.'
    }
  },
  required: ['photoKind', 'purchaseDate', 'items', 'skipped', 'obscured'],
  additionalProperties: false
};

// THE RECEIPT, READ WITH THE HOUSE IN VIEW (2026-11-30). A receipt line used
// to come back as a name, and Meal Hat then looked for a card with that name
// to top up (topUpPlan): "BKD TOFU TERIYAKI" read as "Teriyaki Baked Tofu"
// beside a card called "Baked Tofu (Teriyaki)" made a second card. With
// `inventory` (the fridge's cards) and `catalog` on the request, the reader
// says which card each line tops up and names new food the catalog's way.
// Without them (an older build of the app) it answers as it always did.
const houseSection = (inventory, catalog) => {
  if (!Array.isArray(inventory)) return '';
  const foods = (catalog || []).length
    ? `\nTHE CATALOG, the names this household's meals and shopping list know foods by:\n${catalog.map((f) => `- ${f.name}`).join('\n')}\n`
    : '';
  return `
THE HOUSE'S CARDS. This household keeps one card per food it has, and these are on file right now, one per line as [id] name (details):
${inventory.map(cardLine).join('\n') || '(no cards yet)'}
${foods}
For every item, say in "cardId" which card it is, if the house already has a card for that food: the item tops that card up instead of making a second one. Judge by the food, not the spelling: the line "BKD TOFU TERIYAKI" is the card "Baked Tofu (Teriyaki)"; "GV SHRD CHDR" is not the card "Sliced Cheddar". Use what this household keeps to expand an unclear abbreviation: a line that could be two foods is more likely the one they buy every fortnight. Leave "cardId" empty for a food with no card, and then name it EXACTLY as the catalog does if the catalog has it. Give a short reason in "why" whenever the match or the expansion was not obvious; otherwise leave it empty.
`;
};

const groceryParams = (inventory) => {
  if (!Array.isArray(inventory)) return { schema: GROCERY_SCHEMA };
  const item = GROCERY_SCHEMA.properties.items.items;
  return {
    model: PLAN_MODEL,
    schema: {
      ...GROCERY_SCHEMA,
      properties: {
        ...GROCERY_SCHEMA.properties,
        items: {
          ...GROCERY_SCHEMA.properties.items,
          items: {
            ...item,
            properties: {
              ...item.properties,
              cardId: { type: 'string', description: 'The id of the house card that is this food, exactly as given. Empty string if the house has no card for it.' },
              why: { type: 'string', description: 'One short sentence on how you matched or expanded this line, when it was not obvious. Empty otherwise.' }
            },
            required: [...item.required, 'cardId', 'why']
          }
        }
      }
    }
  };
};

const buildPrompt = (knownFoods, inventory, catalog) => {
  const known = (knownFoods || []).length
    ? `\nThis household already tracks these foods, in its own words:\n${knownFoods.map((f) => `- ${f}`).join('\n')}\n\nWhen an item in the photo is the same food as one of these, put that EXACT name in "knownFoodMatch" and prefer it as the item's "name" too — "cheddar" in the photo and "Cheddar Cheese" on this list are the same food. Structural matches count (singular/plural, brand vs. generic); different foods do not (Cucumber is not Cucumbers' pickle jar).\n`
    : '';

  return `${houseSection(inventory, catalog)}This photo is ONE OF THREE THINGS. Work out which, and set "photoKind":

  "groceries" — food that was just bought: a haul spread on a counter, bags unpacked, items on a table.
  "receipt"   — a printed shop receipt listing what was bought.
  "storage"   — the inside of a fridge, freezer, cupboard or pantry: food sitting on shelves where it lives.

The difference between "groceries" and "storage" is where the food is, not what it is. Bags, boxes and loose items on a worktop are groceries. Food arranged on the shelves of an appliance or a cupboard is storage — expect shelf edges, door racks, jars and part-used packets.

Either way the job is the same: list every distinct perishable food so each can get a spoilage countdown timer.
${known}
Name items the way a person writes a fridge list: the food, not the brand or the package size. "Milk", not "Horizon Organic Whole Milk Half Gallon".

One entry per distinct FOOD, not per package — three yogurt cups of the same yogurt are one item, and "2 @ 3.49" on a receipt is still one item, with "quantity" 2. The same food on two separate receipt lines is one item whose quantity is the total. A multipack is ONE package: "DIET COKE 12PK" bought once is quantity 1. Two clearly different foods that happen to share a word (cheddar block vs. shredded mozzarella) are two items.

Include ALL food, and mark each one "perishable" or not.

- "perishable" true: it goes off on a timescale worth counting down — dairy, meat, fish, produce, bread, leftovers, opened jars and sauces, frozen food.
- "perishable" false: the pantry — tins, dry pasta, rice, flour, sugar, spices, unopened shelf-stable condiments, drinks that keep for years.

BOTH BELONG IN "items". The shelf-stable ones matter because they are things this household does not need to buy again; they simply do not get a countdown. Only NON-FOOD is skipped — put that in "skipped".

IF THIS IS A RECEIPT, these extra rules apply:

- Receipts abbreviate brutally. Expand each line to the real food: "GV MLK 2% GAL" is Milk, "BNLS CHKN BRST" is Chicken Breast, "ORG BABY SPNCH" is Baby Spinach. Put the line EXACTLY as printed in "printedText" so a person can check your expansion — this is the only way they can catch a misread.
- A receipt lists plenty that does not belong here: paper goods, cleaning supplies, toiletries, bags, deposits, coupons, subtotals and tax. Leave them out of "items" and note the notable ones in "skipped". TINNED AND DRY FOOD IS NOT IN THAT LIST — rice, pasta, tinned tomatoes and flour are food, they go in "items" with "perishable" false, and leaving them out is how a household ends up buying rice it already has.
- Read the transaction date into "purchaseDate" as YYYY-MM-DD. It matters: the shop may have been days ago, and the timers count from then, not from now. Leave it empty rather than guessing — an invented purchase date silently shifts every timer.
- If a line is too faint or too cryptic to expand confidently, leave it out and count it in "obscured". Do not invent a food to explain a line you cannot read.
- "printedDate" stays empty on a receipt; receipts do not carry use-by dates.

IF THIS IS A FRIDGE OR CUPBOARD ("storage"), these extra rules apply:

- This photo will be compared against what the household already tracks, and anything NOT in your list becomes a suggestion that the food is gone. So an item you miss reads as "eaten". List everything you can genuinely identify.
- But do NOT compensate by guessing. A container you cannot identify is not a reason to invent a food. Missing an item costs a suggestion the person will decline; inventing one costs a wrong timer.
- Occlusion is normal and expected here: food sits behind other food, in drawers, in opaque tubs. Count everything you can see but cannot identify in "obscured" — that number tells the person how much of the photo to distrust.
- Part-used and opened things count and are the whole point: a half-used jar, an open packet, leftovers in a tub.
- Leave "printedText" and "purchaseDate" empty.

IF THIS IS FOOD ITSELF OR STORAGE:

- If a use-by / best-by / sell-by date is printed on the packaging AND legible in this photo, report it in "printedDate" as YYYY-MM-DD. Never infer or guess a date — an invented date on a spoilage tracker is worse than none.
- For "groceries", leave "printedText" and "purchaseDate" empty.

For both kinds:

Give "estimatedShelfLifeDays" for every item: typical days it stays good at home, stored the normal way for that food, counting from when it was bought.

Give every item a "box": where it sits in the photo, as fractions of the image width and height, x and y being the top-left corner. For food, enclose the item. For a receipt, enclose that printed line. Keep it tight — this crop is shown to a person so they can see which item is being asked about.

If you cannot tell what something is, leave it out of "items" and count it in "obscured" instead. A wrong food with a confident timer is worse than a question.`;
};

// Shared by both kinds of submission: the household's own vocabulary rides
// along either way, and it is bounded so the prompt cannot be stuffed.
const knownFoodsError = (knownFoods) => {
  if (knownFoods === undefined) return null;
  const ok = Array.isArray(knownFoods) &&
    knownFoods.length <= MAX_KNOWN_FOODS &&
    knownFoods.every((f) => typeof f === 'string' && f.length > 0 && f.length <= MAX_KNOWN_FOOD_LENGTH);
  return ok ? null : { status: 400, error: 'knownFoods must be a short list of short names' };
};

// --- The spoken inventory ---------------------------------------------------
//
// Matt, 2026-09-20: he does not trust the camera, and a person opening the
// fridge and saying what is in it beats a model squinting at a photo of it.
// The photo flow could never solve occlusion; he can just move the milk.
//
// Same job as `readGroceries`, a different sense. Same pipeline too — this
// still runs as a job, because a five-minute ramble is a lot of text and
// API Gateway's integration timeout is a hard 30 seconds either way.

const MAX_TRANSCRIPT_LENGTH = 20000;

// The household's corrections to earlier readings (2026-11-01). Matt: "you
// seem to miss the same things". Each "Not right" or "You missed..." in the
// app becomes a short line, and the newest ride along with every read-through.
// Bounded like knownFoods, so the prompt cannot be stuffed.
const MAX_LESSONS = 40;
const MAX_LESSON_LENGTH = 400;

// The fridge's cards, so the reader can say WHICH card a mention is
// (2026-11-15). Meal Hat used to match the reader's names to the cards by
// spelling, and "Teriyaki Baked Tofu" never found "Baked Tofu (Teriyaki)".
const MAX_CARDS = 400;
const cardsError = (cards) => {
  if (cards === undefined) return null;
  const ok = Array.isArray(cards) &&
    cards.length <= MAX_CARDS &&
    cards.every((c) => c && typeof c.id === 'string' && c.id.length > 0 && c.id.length <= 40 &&
      typeof c.title === 'string' && c.title.length > 0 && c.title.length <= 80);
  return ok ? null : { status: 400, error: 'cards must be a short list of { id, title }' };
};

const lessonsError = (lessons) => {
  if (lessons === undefined) return null;
  const ok = Array.isArray(lessons) &&
    lessons.length <= MAX_LESSONS &&
    lessons.every((l) => typeof l === 'string' && l.length > 0 && l.length <= MAX_LESSON_LENGTH);
  return ok ? null : { status: 400, error: 'lessons must be a short list of short notes' };
};

const TRANSCRIPT_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      description: 'Every distinct food the speaker says is in the house right now.',
      items: {
        type: 'object',
        properties: {
          heard: {
            type: 'string',
            description: 'The speaker\'s own words for this item, quoted from the transcript, trimmed to the relevant phrase. This is shown back to them so they can catch a misreading, so it must be what they actually said, never a tidied version.'
          },
          name: {
            type: 'string',
            description: 'The food, named the way a person writes a fridge list: "Cheddar Cheese", "Baby Carrots". Not a brand or a package size.'
          },
          knownFoodMatch: {
            type: 'string',
            description: 'If this is the same food as one of the known foods listed in the prompt, EXACTLY that known name, character for character. Empty string if none of them is this food.'
          },
          cardIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'The ids of the house\'s cards (listed in the prompt) that are this food, however differently the speaker worded it. Usually one; every one if several cards are the same food. Empty if no card is this food.'
          },
          quantity: {
            type: 'integer',
            description: 'How many of this food the speaker describes, counted the way THEY counted it — see "counted". 1 unless they clearly said more ("two cartons of eggs" is 2). Use 1 for a vague amount ("some carrots").'
          },
          counted: {
            type: 'string',
            enum: ['packages', 'pieces'],
            description: '"packages" if the number counts packages or containers — bags, boxes, cartons, cans, jars, bottles, loaves, cases, blocks ("two bags of hot dog buns", "a carton of eggs", "three cans of tomato sauce"), or the food simply comes one to a package. "pieces" if it counts single items of a food that comes several to a package ("six hot dog buns", "nine eggs", "four slices of cheese", "two veggie patties").'
          },
          perishable: {
            type: 'boolean',
            description: 'True if this food goes off on a timescale worth a countdown — dairy, meat, produce, bread, leftovers, opened jars, frozen food. False for shelf-stable stores: tins, dry pasta and rice, flour, sugar, spices, unopened condiments, anything that keeps for years.'
          },
          estimatedShelfLifeDays: {
            type: 'integer',
            description: 'Typical days this food stays good from today, given how the speaker describes it. If they say it is nearly off, or opened, or has been there a while, say so with a SHORT number — that is the most useful thing you can contribute.'
          }
        },
        required: ['heard', 'name', 'knownFoodMatch', 'cardIds', 'quantity', 'counted', 'perishable', 'estimatedShelfLifeDays'],
        additionalProperties: false
      }
    },
    outOf: {
      type: 'array',
      description: 'Foods the speaker says they do NOT have, are out of, have finished, or need to buy. These are the opposite of a sighting and must never appear in "items".',
      items: {
        type: 'object',
        properties: {
          heard: { type: 'string', description: 'Their own words, quoted.' },
          name: { type: 'string', description: 'The food, named as above.' },
          knownFoodMatch: { type: 'string', description: 'The exact known-food name if it is one of them, else empty.' },
          cardIds: { type: 'array', items: { type: 'string' }, description: 'The ids of the house\'s cards that are this food, as for items. Empty if none.' }
        },
        required: ['heard', 'name', 'knownFoodMatch', 'cardIds'],
        additionalProperties: false
      }
    },
    unclear: {
      type: 'array',
      description: 'Phrases that sounded like they were about food but could not be turned into a specific item. Better surfaced than guessed at.',
      items: {
        type: 'object',
        properties: {
          heard: { type: 'string' },
          why: { type: 'string' }
        },
        required: ['heard', 'why'],
        additionalProperties: false
      }
    }
  },
  required: ['items', 'outOf', 'unclear'],
  additionalProperties: false
};

const buildTranscriptPrompt = (knownFoods, lessons, cards) => {
  const onCards = (cards || []).length
    ? `\nTHE HOUSE'S CARDS. This household keeps one card per food it has, and these are on file right now, one per line as [id] name:\n${cards.map((c) => `[${c.id}] ${c.title}`).join('\n')}\n\nFor every food you put in "items" or "outOf", say which of these cards it is in "cardIds", however the speaker worded it: "teriyaki baked tofu" is the card "Baked Tofu (Teriyaki)", "a bag of celery" is "Celery Hearts", "swiss" is "Sliced Swiss Cheese". This is the most important judgement you make: a card nobody claims is taken to be gone from the house. List every card that is the same food (two cards for eggs, both ids). Different foods are different cards (sriracha tofu is not the teriyaki tofu card; frozen spinach is not fresh spinach). A food on no card gets an empty list and becomes a new card. Each card id belongs to at most one item.\n`
    : '';
  const corrections = (lessons || []).length
    ? `\nTHIS HOUSEHOLD HAS CORRECTED EARLIER READINGS. Each line below is a mistake an earlier reading of one of their transcripts made, and what they meant. Learn from them: they are how this household talks and the foods it keeps, and they are the mistakes most worth not repeating. They describe PAST transcripts — nothing in them says what is in the house today. Only the transcript below does.\n${lessons.map((l) => `- ${l}`).join('\n')}\n`
    : '';
  const known = (knownFoods || []).length
    ? `\nThis household already tracks these foods, in its own words:\n${knownFoods.map((f) => `- ${f}`).join('\n')}\n\nWhen the speaker names one of these foods, put that EXACT name in "knownFoodMatch" and use it as "name" too — "cheddar" spoken and "Cheddar Cheese" on this list are the same food. Structural matches count (singular/plural, brand vs. generic, an everyday word for a formal one, the same words in another order or with a describing word added or dropped: "teriyaki baked tofu" is "Baked Tofu (Teriyaki)", "swiss cheese" is "Sliced Swiss Cheese"); genuinely different foods do not (sriracha tofu is not teriyaki tofu).\n`
    : '';

  return `Below is a transcript of somebody walking around their kitchen — opening the fridge, the freezer and the cupboards — and saying out loud what they see, so it can be turned into a list of what the house actually holds.

It is dictated speech, not writing. Expect it to be messy: false starts, repetition, self-correction, thinking out loud, asides that are not about food at all, and transcription errors on food names. Read it the way a person would.
${onCards}${known}${corrections}
YOUR JOB IS TO SEPARATE THREE KINDS OF STATEMENT.

1. "items" — food they say IS THERE. This is the main list.

2. "outOf" — food they say is NOT there: "we're out of milk", "no more eggs", "the butter's gone", "I need to get more rice", "we finished the yogurt". THIS IS THE ONE THING YOU MUST NOT GET BACKWARDS. A food mentioned because it is missing, read as a sighting, creates a timer for food that is not in the house and takes it off their shopping list. Say it once more: an absence is not a sighting.

3. "unclear" — they said something food-shaped that you cannot turn into a specific item: an inaudible word, "some kind of sauce in a jar, no idea what it is", a half-finished sentence. Put it here rather than guessing. A wrong food on this list costs them a real ingredient at the shop; a listed uncertainty costs them a glance.

SELF-CORRECTION IS NORMAL AND THE LAST WORD WINS. "There's milk — no wait, that's gone" is an "outOf", not an item. "Two peppers, actually three" is a quantity of three.

NAMING:

- One entry per distinct FOOD, not per container. "Three yogurts" is one item with quantity 3.
- Say what the number counts. "Six hot dog buns" is 6 pieces; "two bags of hot dog buns" is 2 packages. They are very different amounts, and the household's shopping list depends on telling them apart. A head of garlic or lettuce, a bunch of celery or bananas, a loaf, a block or a dozen eggs in their carton is one PACKAGE ("two heads of garlic" is 2 packages, not 2 cloves).
- Name the food, not the brand or the size: "Milk", not "Horizon Organic Whole Half Gallon".
- Two foods that share a word are two items: a cheddar block and shredded mozzarella are not one cheese.
- "heard" must quote THEIR words for the item. It is shown back to them as the check on your reading, so it has to be recognisably what they said. Do not tidy it, do not paraphrase it.

PERISHABLE OR NOT:

Set "perishable" true for anything that goes off on a timescale worth counting down: dairy, meat, fish, produce, bread, leftovers, opened jars and sauces, frozen food. Set it false for the pantry: tins, dry pasta, rice, flour, sugar, spices, unopened shelf-stable condiments, drinks that keep for years. Both kinds belong in "items" — the shelf-stable ones still matter, because they are things this household does not need to buy — but only the perishable ones get a countdown.

SHELF LIFE:

Give "estimatedShelfLifeDays" for everything: typical days from TODAY that this food stays good, stored the normal way for that food.

Listen for what they say about condition, because it is the most valuable thing in the transcript and no photo could ever provide it. "The lettuce is starting to go" is two days, not ten. "I just bought this" is the full shelf life. "This has been open a while" is short. An opened jar is much shorter than a sealed one. When they tell you how old something is, USE IT.

WHAT NOT TO DO:

- Do not invent food to round out a shelf. If they did not say it, it is not there.
- Do not include non-food: cleaning supplies, foil, bin bags, the dog's toys.
- Do not include things they say they are GOING to buy.
- Do not merge two foods you are unsure about. Two rows they can decline beats one row that is wrong.`;
};

// Thinking and the answer share max_tokens, and a long talk-through spent all
// 16000 of them before its list was done (2026-10-11): the answer stopped
// mid-item and the run failed as "could not make sense of that". Hence 32000,
// which the SDK only accepts STREAMED (it refuses a non-streamed call it
// expects to run past ten minutes). At the speed measured that day a full
// 32000 is about five minutes, which is why the function's timeout is 900s
// and the client waits twelve.
const MAX_TOKENS = 32000;

// Streams, then checks for a cut-off BEFORE reading the JSON. messages.parse()
// parsed first, so a truncated answer threw a bare SyntaxError and the
// friendly "too much at once" message below was unreachable. A plain
// json_schema format is not parsed by the stream helper, so this does it.
const readStructured = async (params, tooMuchMessage) => {
  // A job may ask for more room (the menu, which grew a Something new section
  // on 2026-12-17 and ran into 32000 on its first real try).
  const message = await client.messages.stream({ model: MODEL, ...params, max_tokens: params.max_tokens || MAX_TOKENS }).finalMessage();
  // What each read cost, in the log (the idea runs every day unattended, so
  // its price should be something that can be looked up, not guessed).
  console.log('usage', JSON.stringify({ input: message?.usage?.input_tokens, output: message?.usage?.output_tokens }));

  if (message?.stop_reason === 'max_tokens') {
    const error = new Error(tooMuchMessage);
    error.userFacing = true;
    throw error;
  }

  const text = (message?.content || []).find((block) => block.type === 'text')?.text;
  if (!text) throw new Error(`No output (stop_reason: ${message?.stop_reason})`);
  return JSON.parse(text);
};

const readTranscript = async ({ transcript, knownFoods, lessons, cards }) => {
  const parsed = await readStructured({
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: TRANSCRIPT_SCHEMA } },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildTranscriptPrompt(knownFoods, lessons, cards) },
          { type: 'text', text: `\n\nHere is the transcript:\n\n<transcript>\n${transcript}\n</transcript>` }
        ]
      }
    ]
  }, 'That was a lot to take in at once. Try it in two goes.');

  return {
    kind: 'transcript',
    items: parsed.items ?? [],
    outOf: parsed.outOf ?? [],
    unclear: parsed.unclear ?? []
  };
};

// THE WHOLE-PANTRY READER (2026-11-30). Matt, after a read-through whose
// report he had to correct 25 times: "What I really want is for Claude to get
// my transcript, my current fridge, and whatever other context we might think
// is necessary and I want it to really think about each item and try to
// understand what I was saying. Then I want it to update my pantry/fridge to
// what I currently have in hand. I'm afraid that our tooling has been built in
// such a way that it is making things harder."
//
// It was. The reader above returns a list of mentions, and Meal Hat then
// decided what that meant: which card each mention was (by name), that half a
// can is one can (whole numbers only), and that every card nobody mentioned
// was gone. That last rule removed 52 cards on 2026-11-30 and he put 25 back
// by hand: he had not walked past the cereal or the baking shelf at all.
//
// So this reader is handed the inventory itself - every card with its count,
// its age and whether it is pantry food - and answers with a VERDICT FOR EVERY
// CARD plus the new ones, each with its reason. Meal Hat applies that as it
// stands. A card it gives no verdict on is left alone, never removed.
// A request carrying `inventory` gets this reader; one carrying only `cards`
// (an older copy of the app, or a small correction) gets the one above.
const PLAN_MODEL = 'claude-opus-5-5';
const MAX_INVENTORY = 400;
const MAX_CATALOG = 600;
const MAX_SKIPS = 80;

const short = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const inventoryError = (inventory) => {
  const ok = Array.isArray(inventory) && inventory.length <= MAX_INVENTORY &&
    inventory.every((c) => c && short(c.id, 40) && short(c.title, 80));
  return ok ? null : { status: 400, error: 'inventory must be a short list of cards' };
};
const catalogError = (catalog) => {
  if (catalog === undefined) return null;
  const ok = Array.isArray(catalog) && catalog.length <= MAX_CATALOG && catalog.every((c) => c && short(c.name, 80));
  return ok ? null : { status: 400, error: 'catalog must be a short list of foods' };
};
const skipsError = (skips) => {
  if (skips === undefined) return null;
  const ok = Array.isArray(skips) && skips.length <= MAX_SKIPS && skips.every((x) => short(x, 80));
  return ok ? null : { status: 400, error: 'skips must be a short list of names' };
};

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    understanding: {
      type: 'string',
      description: 'Two or three plain sentences, to the speaker, on how you read this walk: which parts of the kitchen they went through and which they did not, and anything you had to work out. No lists.'
    },
    cards: {
      type: 'array',
      description: 'One entry for EVERY card in the inventory, in the order given. None left out.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The card id, exactly as given.' },
          verdict: {
            type: 'string',
            enum: ['here', 'out', 'gone', 'untouched', 'duplicate'],
            description: '"here": they said it is in the house. "out": they said they are out of it or need to buy it. "gone": they did not mention it, and you judge it is no longer there. "untouched": they did not mention it and nothing they said tells you either way, so the card stays as it is. "duplicate": this card is the same food as another card, which carries it from now on (name that card in sameAs).'
          },
          quantity: {
            type: 'number',
            description: 'For "here": how many PACKAGES are in the house now, as a decimal ("half a can" is 0.5, "one and a half packages" is 1.5, seven buns of an eight-pack is 0.88). 0 if they gave no amount at all, which leaves the count as it is. For every other verdict, 0.'
          },
          sameAs: { type: 'string', description: 'For "duplicate": the id of the card that stays. Otherwise empty.' },
          heard: { type: 'string', description: 'Their own words for this food, quoted from the transcript. Empty if they did not mention it.' },
          why: { type: 'string', description: 'One short plain sentence giving your reason, written to the speaker. Required for "gone", "untouched", "duplicate", and for any "here" where you had to work out what they meant. Empty when it is obvious.' }
        },
        required: ['id', 'verdict', 'quantity', 'sameAs', 'heard', 'why'],
        additionalProperties: false
      }
    },
    added: {
      type: 'array',
      description: 'Food they said is in the house that is on NO card. Each becomes a new card.',
      items: {
        type: 'object',
        properties: {
          heard: { type: 'string', description: 'Their own words, quoted.' },
          name: { type: 'string', description: 'The food. If it is one of the catalog foods, EXACTLY that name. Otherwise the way a person writes a fridge list: "Pea Shoots", not a brand or a size.' },
          quantity: { type: 'number', description: 'Packages, as a decimal, as for cards. 1 if they gave no amount.' },
          perishable: { type: 'boolean', description: 'True if it goes off on a timescale worth a countdown (dairy, meat, produce, bread, leftovers, opened jars, frozen food). False for the pantry.' },
          estimatedShelfLifeDays: { type: 'integer', description: 'Days from today it stays good, given how they described it.' },
          why: { type: 'string', description: 'Empty unless you had to work out what they meant.' }
        },
        required: ['heard', 'name', 'quantity', 'perishable', 'estimatedShelfLifeDays', 'why'],
        additionalProperties: false
      }
    },
    unclear: {
      type: 'array',
      description: 'Food-shaped phrases you could not place even after thinking about the inventory. Say each thing once.',
      items: {
        type: 'object',
        properties: { heard: { type: 'string' }, why: { type: 'string' } },
        required: ['heard', 'why'],
        additionalProperties: false
      }
    }
  },
  required: ['understanding', 'cards', 'added', 'unclear'],
  additionalProperties: false
};

const cardLine = (c) => {
  const bits = [];
  if (Number(c.quantity) > 0 && Number(c.quantity) !== 1) bits.push(`count ${c.quantity}`);
  if (c.pantry) bits.push('pantry');
  if (Number.isFinite(c.addedDaysAgo)) bits.push(c.addedDaysAgo === 0 ? 'added today' : `on file ${c.addedDaysAgo} days`);
  if (c.regular) bits.push('a regular, always kept');
  return `[${c.id}] ${c.title}${bits.length ? ` (${bits.join('; ')})` : ''}`;
};

const buildPlanPrompt = ({ inventory, catalog, lessons, skips, today }) => {
  const foods = (catalog || []).length
    ? `\nTHE CATALOG. These are the foods this household's meals and shopping list know by name, with how many pieces come in a package where that matters:\n${catalog.map((f) => `- ${f.name}${Number(f.packageSize) > 0 ? ` (${f.packageSize} to a package)` : ''}`).join('\n')}\n`
    : '';
  const corrections = (lessons || []).length
    ? `\nCORRECTIONS THIS HOUSEHOLD HAS MADE to earlier readings. They show how these people talk, what their dictation gets wrong, and which foods they keep. They describe past walks; nothing in them says what is in the house today.\n${lessons.map((l) => `- ${l}`).join('\n')}\n`
    : '';
  const skipped = (skips || []).length
    ? `\nFOODS THEY HAVE SKIPPED BEFORE AND STILL HAD. After earlier walks these were taken off for going unmentioned, and they put them back by hand. Being unmentioned again is weak evidence for these:\n${skips.map((x) => `- ${x}`).join('\n')}\n`
    : '';

  return `Somebody has just walked around their kitchen - cupboards, fridge, freezer - saying out loud what they see, so that the record of what the house holds can be brought up to date. You have the record as it stands and the transcript of what they said. Work out what is in the house now.

Today is ${today || 'not given'}.

THE INVENTORY. One card per food, as it stands right now, one per line as [id] name (details):
${(inventory || []).map(cardLine).join('\n') || '(no cards yet)'}
${foods}${corrections}${skipped}
The transcript is dictated speech: false starts, self-correction (the last word wins), asides that are not about food, and dictation errors on food names. Take your time over it. Go through the transcript mention by mention and the inventory card by card, and think about each one the way a person who knows this kitchen would.

WORKING OUT WHAT THEY SAID

- A mention is a card if it is the same food, however it was worded: "teriyaki flavored baked tofu" is the card "Baked Tofu (Teriyaki)", "bag of celery" is "Celery Hearts", "calama olives" is "Kalamata Olives". Different foods are different cards: frozen spinach is not fresh spinach, sliced cheddar is not a cheddar block, black pepper is not bell peppers.
- Dictation mishears. When a transcribed word is odd, or names a food this house has never kept while a food it does keep sounds alike, it is probably the food they keep. Use the inventory, the catalog and the corrections to decide, and say what you decided in "why". If you still cannot tell, put it in "unclear" - but only after trying.
- Counts are in PACKAGES and may be fractions. "Half a can of refried beans" is 0.5. "A quarter gallon and a half gallon of milk" where milk comes by the gallon is 0.75. "Seven hamburger buns" at 8 to a package is 0.88. A head of garlic, a bunch, a loaf, a block, a dozen eggs in their carton is one package. "Some", "a little", "a bunch of" with no amount: 0 for a card (leave its count), 1 for a new food.
- Something they say they are out of, have finished, or need to buy is "out", never "here" and never a new card.

THE CARDS THEY DID NOT MENTION. This is the judgement that matters most, and there is no rule that settles it. People do not read out everything. Think about where each unmentioned card would be kept and whether this walk went there:

- If they named several things from a place and skipped this card, and it is a food they would have named if they had seen it, it is "gone". A walk through the pasta that names lasagna and orzo and not the ziti means the ziti is gone.
- If they named nothing from where it lives, they did not look there. "untouched".
- A regular, a food they have skipped before and still had, a spice, a staple like flour or sugar or oil: "untouched" unless they said otherwise.
- If two cards are plainly the same food ("Larabars" and "Lara Bars"), keep the one with the better name and make the other "duplicate".
- When it is a real toss-up, choose "untouched". Wrongly keeping a card costs one tap to remove; wrongly removing one puts food they own on their shopping list.

Give every card a verdict. Give a reason wherever a person might ask "why?".

WHAT NOT TO DO

- Do not add food they did not say. Do not add non-food.
- Do not make a new card for a food that already has one; that is a "here" on the card.
- Do not put the same mention on two cards, or the same card in two verdicts.`;
};

const readPlan = async ({ transcript, inventory, catalog, lessons, skips, today }) => {
  const parsed = await readStructured({
    model: PLAN_MODEL,
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema: PLAN_SCHEMA } },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildPlanPrompt({ inventory, catalog, lessons, skips, today }) },
          { type: 'text', text: `\n\nHere is the transcript:\n\n<transcript>\n${transcript}\n</transcript>` }
        ]
      }
    ]
  }, 'That was a lot to take in at once. Try it in two goes.');

  return {
    kind: 'plan',
    understanding: parsed.understanding || '',
    cards: parsed.cards ?? [],
    added: parsed.added ?? [],
    unclear: parsed.unclear ?? []
  };
};

const validationError = ({ image, mediaType, knownFoods, transcript, lessons, cards, inventory, catalog, skips, pantry }) => {
  // A pantry judgement carries its own kind and nothing else.
  if (pantry !== undefined) return pantryRequestError(pantry);

  // A transcript submission carries no image, and vice versa. Which one it is
  // decides everything downstream, so it is settled once, here.
  if (transcript !== undefined) {
    if (typeof transcript !== 'string' || !transcript.trim()) {
      return { status: 400, error: 'Nothing was said' };
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      return { status: 413, error: 'That is more than one go can hold. Try it in two.' };
    }
    if (inventory !== undefined) return inventoryError(inventory) || catalogError(catalog) || lessonsError(lessons) || skipsError(skips);
    return knownFoodsError(knownFoods) || lessonsError(lessons) || cardsError(cards);
  }

  if (!image) return { status: 400, error: 'An image is required' };
  if (!ALLOWED_MEDIA_TYPES.includes(mediaType)) {
    return { status: 400, error: `mediaType must be one of ${ALLOWED_MEDIA_TYPES.join(', ')}` };
  }
  if (Math.floor(image.length * 0.75) > MAX_IMAGE_BYTES) {
    return { status: 413, error: 'That photo is too large. Try a smaller one.' };
  }
  return knownFoodsError(knownFoods) || (inventory !== undefined ? inventoryError(inventory) || catalogError(catalog) : null);
};

const readGroceries = async ({ image, mediaType, knownFoods, inventory, catalog }) => {
  const { model, schema } = groceryParams(inventory);
  const parsed = await readStructured({
    ...(model ? { model } : {}),
    thinking: { type: 'adaptive' },
    output_config: { format: { type: 'json_schema', schema } },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: buildPrompt(knownFoods, inventory, catalog) }
        ]
      }
    ]
  }, 'That photo has more on it than one scan can hold. Try photographing half of it.');

  return {
    photoKind: ['receipt', 'storage'].includes(parsed.photoKind) ? parsed.photoKind : 'groceries',
    purchaseDate: parsed.purchaseDate || '',
    items: parsed.items ?? [],
    skipped: parsed.skipped ?? [],
    obscured: parsed.obscured ?? 0
  };
};

// Storing a finished menu in the fridge (see submitJob). The same shape the
// app's storedMenu() writes (src/store/menu.js); the "someone is asking"
// marker is cleared, and a forced one moves menuWanted so the menu counts as
// current. Any failure here is logged and left to the phone, which still
// stores what it is handed if it is there to see it.
const fridgeWrite = (store, path, value) => fetch(`${DATABASE_URL}/fridge/${store.key}/${path}.json?auth=${encodeURIComponent(store.token)}`, { method: 'PUT', body: JSON.stringify(value) });
const clearMenuJob = (store) => fridgeWrite(store, 'menuJob', null).catch(() => null);
// Every menu is kept, whole, with the cards it was written from: the live
// one is overwritten each time, and on 2026-12-21 there was no way to see why
// an earlier plan had asked for eggs. fridge/<key>/menus/<madeAt>.
const keepMenu = (store, stored, given) => fridgeWrite(store, `menus/${stored.madeAt}`, {
  ...stored,
  given: {
    asked: store.force ? 'asked for (Plan the shop or "Work the menu out again")' : 'the house changed',
    cards: (given?.inventory || []).slice(0, 400).map((card) => `${card.title} x${card.quantity}${card.unit ? ` (a package is ${card.unit})` : ''}`),
    keptIn: given?.stocked || [],
    shoppingNotes: given?.shopping || [],
    chosen: given?.chosen || []
  }
}).catch((error) => console.error('Could not keep the menu in the log', error?.message || error));
const storeMenu = async (store, menu, given = null) => {
  const now = Date.now();
  const stamp = store.force ? now : (store.wanted || now);
  try {
    const stored = { madeAt: now, madeFor: stamp, note: menu?.note || '', dinners: menu?.dinners || [], buy: menu?.buy || [], tryNext: menu?.tryNext || [], ...(menu?.creamery ? { creamery: menu.creamery } : {}) };
    const res = await fridgeWrite(store, 'menu', stored);
    if (!res.ok) throw new Error(`menu write answered ${res.status}`);
    if (store.force) await fridgeWrite(store, 'menuWanted', stamp);
    await keepMenu(store, stored, given);
    await clearMenuJob(store);
    return now;
  } catch (error) {
    console.error('Could not store the menu', error?.message || error);
    return 0;
  }
};

// The answer to a dinner someone asked for, written onto its record at
// fridge/<key>/wishes/<id> (src/store/wishes.js has the shape): the recipe
// to suggest, or what to tell them when none was found.
const storeWish = async (wish, result) => {
  const now = Date.now();
  const patch = result?.understood && result.recipe
    ? { status: 'found', recipe: result.recipe, foundAt: now, error: null }
    : { status: 'failed', error: String(result?.reply || 'Nothing was found.').slice(0, 300), foundAt: now };
  try {
    const res = await fetch(`${DATABASE_URL}/fridge/${wish.key}/wishes/${wish.wishId}.json?auth=${encodeURIComponent(wish.token)}`, { method: 'PATCH', body: JSON.stringify(patch) });
    if (!res.ok) throw new Error(`wish write answered ${res.status}`);
    return now;
  } catch (error) {
    console.error('Could not store the recipe that was found', error?.message || error);
    return 0;
  }
};

// The async self-invocation. Not reachable from the API: every API Gateway
// event carries requestContext.http, and this payload deliberately doesn't.
const runJob = async ({ jobId }) => {
  let input;
  try {
    input = await getInput(jobId);
    // A transcript and a photo are told apart by what was submitted, decided
    // once in validationError and re-read the same way here.
    const result = input.pantry !== undefined
      ? await readPantry(input, { readStructured, client })
      : input.transcript !== undefined
        ? (input.inventory !== undefined ? await readPlan(input) : await readTranscript(input))
        : await readGroceries(input);
    if (input.store && result?.kind === 'menu') result.stored = await storeMenu(input.store, result.menu, input.pantry);
    if (input.wish && result?.kind === 'wish') result.stored = await storeWish(input.wish, result);
    await putJob(jobId, { status: 'done', result, finishedAt: Date.now() });
  } catch (error) {
    console.error(`Job ${jobId} failed`, error);
    if (input?.store) await clearMenuJob(input.store);
    if (input?.wish) await storeWish(input.wish, { understood: false, reply: error?.userFacing ? error.message : 'Could not look for a recipe just now. Try again.' });
    await putJob(jobId, {
      status: 'failed',
      error: error?.userFacing
        ? error.message
        : (input?.pantry !== undefined
            ? 'Could not work that out just now.'
            : input?.transcript !== undefined
              ? 'Could not make sense of that. Try again.'
              : 'Could not read that photo. Try again.'),
      finishedAt: Date.now()
    });
  }
  return { ok: true };
};

const submitJob = async (event, auth, idToken = '') => {
  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return response(400, { error: 'Body must be JSON' });
  }

  const problem = validationError(payload);
  if (problem) return response(problem.status, { error: problem.error });

  const jobId = crypto.randomUUID();
  // Photo first, then the marker: a pending job whose input is missing would
  // be a job that can only ever fail.
  // A menu that asks to be STORED (2026-12-17): the job writes it into the
  // fridge itself when it is done, so a phone that was locked, put away or
  // reloaded for an update while it waited (four minutes) no longer loses it.
  // It writes as the person who asked: their Firebase token (an hour's life;
  // a menu takes under eight minutes) kept with the input in this private,
  // one-day bucket.
  const store = payload.pantry?.kind === 'menu' && payload.pantry.store && idToken
    ? { key: auth.key, token: idToken, wanted: Number(payload.pantry.store.wanted) || 0, force: Boolean(payload.pantry.store.force) }
    : null;
  // A dinner someone asked for is stored the same way (the search takes a
  // minute or two and nobody should have to keep the screen open for it).
  const wish = payload.pantry?.kind === 'wish' && idToken && /^[A-Za-z0-9_-]{6,40}$/.test(String(payload.pantry.store?.wishId || ''))
    ? { key: auth.key, token: idToken, wishId: payload.pantry.store.wishId }
    : null;
  if (payload.pantry) delete payload.pantry.store;
  await putInput(jobId, store ? { ...payload, store } : wish ? { ...payload, wish } : payload);
  await putJob(jobId, { status: 'pending', household: auth.key, startedAt: Date.now() });

  await lambda.send(new InvokeCommand({
    FunctionName: SELF,
    InvocationType: 'Event',
    Payload: Buffer.from(JSON.stringify({ jobId }))
  }));

  return response(202, { jobId, status: 'pending' });
};

const pollJob = async (event, auth) => {
  const jobId = event?.queryStringParameters?.job;
  if (!jobId || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    return response(400, { error: 'valid job id required' });
  }

  const job = await getJob(jobId);
  if (!job) return response(404, { error: 'No such scan. It may have expired.' });
  // A job id is a bearer token for its own result, but only within the
  // household that submitted it.
  if (job.household && job.household !== auth.key) return response(404, { error: 'No such scan.' });

  if (job.status === 'pending') return response(200, { status: 'pending' });
  if (job.status === 'failed') return response(200, { status: 'failed', error: job.error });
  return response(200, { status: 'done', ...job.result });
};

exports.handler = async (event) => {
  // Worker invocation — no HTTP context, so no CORS, no key check, no rate limit.
  if (event?.jobId && !event?.requestContext) return runJob(event);

  const origin = event?.headers?.origin || event?.headers?.Origin;
  activeOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];

  const method = event?.requestContext?.http?.method || event?.httpMethod;
  if (method === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  if (method !== 'POST' && method !== 'GET') return response(405, { error: 'POST or GET only' });

  const authorization = event?.headers?.authorization || event?.headers?.Authorization;
  // Header names arrive lower-cased through API Gateway's HTTP API, but not
  // through every proxy, so check both.
  const idToken = event?.headers?.['x-firebase-token'] || event?.headers?.['X-Firebase-Token'];
  let auth;
  try {
    auth = await verifyFridgeKey(authorization, idToken);
  } catch (error) {
    console.error('Key verification failed', error);
    return response(503, { error: 'Could not verify this device right now' });
  }
  if (!auth) return response(401, { error: 'This device is not connected to a fridge' });

  try {
    // Polling is cheap and happens every few seconds; only the submit path —
    // the one that spends money — is rate limited.
    if (method === 'GET') return await pollJob(event, auth);

    // Harris Teeter lookups (kroger.js): answered at once, no model, no job.
    // Bounded per request there; not counted against the photo limit, since
    // every open of the list makes one.
    let body = null;
    try { body = JSON.parse(event.body || '{}'); } catch { /* submitJob says so */ }
    if (body && body.store && typeof body.store === 'object') {
      return response(200, await handleStore(body.store));
    }
    // The household's creamery order (creameryRoute.js): read it, or add to
    // and take out of it on a tap. Only the one linked fridge gets anywhere.
    if (body && body.creamery && typeof body.creamery === 'object') {
      return response(200, await handleCreamery(body.creamery, { key: auth.key, token: idToken }));
    }

    if (!withinRateLimit(auth.key)) {
      return response(429, { error: 'That is a lot of photos at once. Give it a minute.' });
    }
    return await submitJob(event, auth, idToken);
  } catch (error) {
    console.error('Request failed', error);
    return response(502, { error: 'Something went wrong. Try again.' });
  }
};

// Errors to Sentry (2026-10-11, house module sentryLambda.js): a thrown error
// is reported and rethrown, console.error calls are reported once per shape,
// and a timeout gets a warning just before it lands. That covers the three
// failures that used to die in CloudWatch — a job that failed in runJob, the
// 503 when the fridge key could not be checked, and the 502 catch-all — and
// the async worker too, since it enters through this same handler. When the
// key read lost its auth, this endpoint rejected every scan for days with
// nothing but a CloudWatch line to show for it. Same project as the app,
// tagged runtime=lambda, so Bug Desk files it under this repo.
const { createReporter } = require('./sentryLambda.js');
exports.handler = createReporter({
  dsn: 'https://56557ae2c2dc79cd37050dc83719819b@o4504483013525504.ingest.us.sentry.io/4512218251198464',
  functionName: 'perishable-vision'
}).wrapHandler(exports.handler);
