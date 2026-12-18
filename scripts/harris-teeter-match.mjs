#!/usr/bin/env node
//
// Match every food in the house's catalog to a product at the Harris Teeter
// (aws-lambda/kroger.js, the same code the app's lookups run on the server)
// and print the table. --apply writes each match onto its food as `ht`.
// A food already matched BY HAND (`ht.chosen`) is left alone.
//
// TERMS are search words for foods whose own names search badly; they were
// picked by reading the first full table (2026-12-17). CHOSEN pins a product
// by id where no search ranks the right one first.
//
//   set -a; . ~/.config/kroger/keys.env; set +a
//   npx vite-node scripts/harris-teeter-match.mjs [--apply] [--only "Name"]
import { createRequire } from 'node:module';
import { dbGet, dbUpdate, HAT } from './lib/lambda-job.mjs';

const require = createRequire(import.meta.url);
const kroger = require('../aws-lambda/kroger.js');

export const TERMS = {
  'Annie’s shells and cheese': 'annies shells white cheddar',
  'Asparagus': 'fresh asparagus',
  'Avocado': 'fresh ripe avocado',
  'Baby Carrots': 'fresh baby carrots',
  'Baby spinach': 'fresh baby spinach',
  'Baby Zucchini': 'fresh zucchini',
  'Banana': 'fresh bananas',
  'Basil': 'fresh basil',
  'Beef patties': 'ground beef patties',
  'Beef Stir Fry': 'beef stir fry',
  'Blue Cheese': 'blue cheese crumbles',
  'Broccoli': 'fresh broccoli crowns',
  'Bullion': 'chicken bouillon',
  'Cauliflower': 'fresh cauliflower',
  'Celery': 'fresh celery',
  'Cheezits': 'cheez it original',
  'Cherries': 'fresh cherries',
  'Chickpeas': 'garbanzo beans',
  'Chips': 'potato chips',
  'Cookies': 'chocolate chip cookies',
  'Corn on the cob': 'fresh corn on the cob',
  'Cucumber': 'fresh cucumber',
  'Diced Celery': 'fresh celery',
  'Egg Salad': 'egg salad',
  'Frozen Dinners': 'frozen dinner',
  'Garlic': 'fresh garlic',
  'Grapes': 'red seedless grapes',
  'Green Beans': 'fresh green beans',
  'Ham': 'sliced ham deli',
  'Hamburgers': 'ground beef patties',
  'Ice Cream': 'vanilla ice cream',
  'Hummus Snack Packs': 'sabra hummus singles',
  'Italian sausage and veggie sausage': 'italian sausage',
  'Lemon': 'fresh lemon',
  'Lettuce': 'romaine hearts',
  'Lettuce (not iceberg)': 'romaine hearts',
  'Mango Flavored Milk': 'mango milk',
  'Meatless Breakfast Sausage Patties': 'morningstar sausage patties',
  'Meatless Mandarin Orange Chicken Morsels': 'gardein mandarin orange',
  'Melon': 'cantaloupe',
  'Mild curry paste': 'curry paste',
  'Onions': 'yellow onions',
  'Paw paw': 'fresh fruit',
  'Pea Shoots': 'microgreens',
  'Peaches': 'fresh peaches',
  'Peaches, cherries, or berries (whatever looks/smells good)': 'fresh blueberries',
  'Pepper': 'ground black pepper',
  'Peppers': 'bell peppers',
  'Plums': 'fresh plums',
  'Potatoes': 'russet potatoes',
  'Premade Fried Rice': 'frozen fried rice',
  'Premade tomato sauce': 'marinara pasta sauce',
  'Salad Dressing': 'italian dressing',
  'Sausage': 'italian sausage links',
  'Sausage Pasta': 'italian sausage links',
  'Shallot': 'fresh shallots',
  'Sriracha Baked Tofu': 'baked tofu',
  'Strawberries': 'fresh strawberries',
  'Sugar Snap Peas': 'fresh sugar snap peas',
  'Sushi': 'california roll',
  'Tomato': 'fresh tomatoes',
  'Tortellini': 'refrigerated cheese tortellini',
  'Cheese tortellini': 'refrigerated cheese tortellini',
  'Triscuts': 'triscuit original',
  'Toaster Waffles': 'eggo homestyle waffles',
  'Vegetable Bites': 'veggie tots',
  'Watermelon': 'fresh watermelon',
  'Cocktail Cherries': 'luxardo cherries'
};

export const CHOSEN = {};

const apply = process.argv.includes('--apply');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const catalog = (await dbGet(`/${HAT}/grocery-catalog`)) || {};
const foods = Object.values(catalog)
  .filter((f) => f?.id && f.name && !f.fridgeOnly && !f.ht?.chosen)
  .filter((f) => !only || f.name === only)
  .sort((a, b) => a.name.localeCompare(b.name));

const writes = {};
const now = Date.now();
for (const food of foods) {
  const { best } = (await kroger.match([{ name: food.name, term: TERMS[food.name] }]))[food.name];
  const where = best ? (best.aisle ? `${best.aisle.number}${best.aisle.label ? ` ${best.aisle.label}` : ''}` : `[${(best.categories || []).filter((c) => !/organic|international/i.test(c))[0] || '?'}]`) : '';
  console.log(`${food.name.slice(0, 34).padEnd(34)} → ${best ? `${best.name.slice(0, 52).padEnd(52)} ${best.size.slice(0, 14).padEnd(14)} ${where.padEnd(14)} $${best.price}${best.promo ? ` (sale $${best.promo})` : ''}` : 'not found'}`);
  writes[`${food.id}/ht`] = best ? { ...best, at: now } : { missing: true, at: now };
}
if (apply) {
  await dbUpdate(`/${HAT}/grocery-catalog`, writes);
  console.log(`\nwrote ${Object.keys(writes).length} matches`);
}
