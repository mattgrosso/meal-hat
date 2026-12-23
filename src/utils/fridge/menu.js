// Asking for the menu from the phone (the kitchen wall has its own copy of
// this in ~/code/enjoy-cooking/src/kitchen/menu.js; the sums both use are
// store/menu.js). One asker at a time: a marker in the fridge says someone
// is already on it.
import { get, ref, set } from 'firebase/database'
import { db } from '@/firebase'
import { requestPantry } from './pantry'
import { hasSettled, jobIsLive, menuIsStale, menuRequest, storedMenu } from '@/store/menu.js'
import { wishLines } from '@/store/wishes.js'

const device = `phone-${Math.random().toString(16).slice(2, 8)}`
const read = async (path) => (await get(ref(db, path))).val()

/** The menu, the "house changed" flag, the asker's marker and the fridge's cards. */
export async function readMenu (fridgeKey) {
  const [menu, wanted, job, timers] = await Promise.all([
    read(`fridge/${fridgeKey}/menu`), read(`fridge/${fridgeKey}/menuWanted`), read(`fridge/${fridgeKey}/menuJob`), read(`fridge/${fridgeKey}/timers`)
  ])
  return { menu: menu && Array.isArray(menu.dinners) ? menu : null, wanted: Number(wanted) || 0, job, timers: timers || {} }
}

/**
 * Rewrite the menu if the house has changed since it was written, has stopped
 * changing, and nobody else is asking. Resolves to the new menu or null.
 * `force` asks regardless (the "work it out again" link).
 */
export async function ensureMenu ({ hat, fridgeKey, idToken, meals, catalog, state, force = false }) {
  const { menu, wanted, job, timers } = state || await readMenu(fridgeKey)
  if (jobIsLive(job)) return null
  if (!force && (!wanted || !menuIsStale(menu, wanted) || !hasSettled(wanted))) return null
  const stamp = force ? Date.now() : wanted
  await set(ref(db, `fridge/${fridgeKey}/menuJob`), { startedAt: Date.now(), by: device })
  try {
    const kitchen = (await read(`${hat}/cooking/kitchen`).catch(() => null)) || {}
    const recipes = (await read(`${hat}/cooking/dinners`).catch(() => null)) || {}
    const lessons = (await read(`${hat}/list-lessons`).catch(() => null)) || {}
    const creameryOrder = await read(`fridge/${fridgeKey}/creameryOrder`).catch(() => null)
    // Dinners someone asked for and said yes to (store/wishes.js).
    const wishes = await read(`fridge/${fridgeKey}/wishes`).catch(() => null)
    const request = menuRequest({ timers, catalog, meals, recipes, log: kitchen.log, tried: kitchen.tried, passes: kitchen.passes, missing: kitchen.missing, lessons, chosen: menu?.tryNext, turnedDown: kitchen.turnedDown, creameryOrder, asked: wishLines(wishes) })
    // The server stores the finished menu itself (aws-lambda/perishable-vision.js
    // storeMenu), so a phone that is locked or reloaded while it waits (about
    // four minutes) loses nothing. Matt, 2026-12-17: "The work it out again
    // button isn't doing anything": the menu had been written and lost.
    const result = await requestPantry({ ...request.pantry, store: { wanted: stamp, force } }, { householdKey: fridgeKey, idToken, maxPolls: 180 })
    if (!result?.menu) throw new Error('the menu came back empty')
    // Stored by the server: read that copy back, never write a second one
    // (its own stamps decide whether the menu is current).
    if (result.stored) return (await readMenu(fridgeKey)).menu
    const stored = storedMenu(result, { wanted: stamp })
    await set(ref(db, `fridge/${fridgeKey}/menu`), stored)
    if (force) await set(ref(db, `fridge/${fridgeKey}/menuWanted`), stamp)
    return stored
  } finally {
    await set(ref(db, `fridge/${fridgeKey}/menuJob`), null).catch(() => {})
  }
}
