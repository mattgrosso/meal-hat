// When two food names mean the same food.
//
// Names are the join between the fridge cards, the catalog and the shopping
// list, and they used to be compared nearly exactly (lowercase, one trailing
// s). 2026-11-15 broke that: a receipt had made cards called "Baked Tofu
// (Teriyaki)" and "Sliced Swiss Cheese", and the read-through heard
// "Teriyaki Baked Tofu" and "Swiss Cheese". Same food, different words, so
// Meal Hat added a second card for each AND counted the first ones as gone.
// Matt: "I need there to be some level of interpretation that like teriyaki
// baked tofu is the same as teriyaki tofu."
//
// So a name becomes its set of words: order, brackets and punctuation stop
// mattering, every word is singular, and a few words that describe how a food
// is cut or cooked (not which food it is) are dropped. Still never fuzzy:
// "Teriyaki Tofu" and "Sriracha Tofu" stay two foods, and so do "Cheese" and
// "Swiss Cheese".

// Words that say how a food was prepared or which part of the plant, not
// what it is. Kept short on purpose: "frozen", "whole", "smoked" and the like
// change the food (or its shelf life) and are NOT here.
const DESCRIPTORS = new Set([
  'sliced', 'baked', 'fresh', 'organic', 'shredded', 'grated', 'chopped',
  'diced', 'heart', 'a', 'an', 'the', 'of', 'and'
])

const singular = (word) =>
  word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word

/** A food name -> the key two names must share to be one food. */
export const foodKey = (name) => {
  const words = String(name || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular)
  const kept = words.filter((word) => !DESCRIPTORS.has(word))
  return [...new Set(kept.length ? kept : words)].sort().join(' ')
}

export const sameFood = (a, b) => {
  const key = foodKey(a)
  return key !== '' && key === foodKey(b)
}
