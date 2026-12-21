// Asking the scan endpoint for a pantry judgement (aws-lambda/pantry.js): the
// shopping list's "do we have it", for now. Same job shape as a scan or an
// idea - submit, then poll - told apart by the `pantry` in the body.
import { awaitScan, ScanError, SCAN_URL } from './scan'

// A list judgement has taken about a minute. Four minutes of polling is
// plenty; nobody is waiting on it, the list is already on screen.
const PANTRY_MAX_POLLS = 80

/**
 * Ask the store (Harris Teeter, aws-lambda/kroger.js): answered at once, no
 * job. `store` is { match: [names], fresh: [product ids], search: term }.
 */
export const requestStore = async (store, { url = SCAN_URL, householdKey, idToken, fetchImpl = fetch } = {}) => {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${householdKey}`, 'X-Firebase-Token': idToken || '' },
    body: JSON.stringify({ store })
  })
  let body = {}
  try { body = await response.json() } catch { /* an error below */ }
  if (!response.ok) throw new ScanError(body.error || 'Could not reach the store.', { retryable: response.status >= 500 })
  return body
}

/**
 * The household's creamery order (aws-lambda/creameryRoute.js): answered at
 * once. `creamery` is { read: true } or { change: { date, add, remove } }.
 * → { linked, order, results?, error?, busy? }
 */
export const requestCreamery = async (creamery, { url = SCAN_URL, householdKey, idToken, fetchImpl = fetch } = {}) => {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${householdKey}`, 'X-Firebase-Token': idToken || '' },
    body: JSON.stringify({ creamery })
  })
  let body = {}
  try { body = await response.json() } catch { /* an error below */ }
  if (!response.ok) throw new ScanError(body.error || 'Could not reach the creamery.', { retryable: response.status >= 500 })
  return body
}

export const requestPantry = async (pantry, { url = SCAN_URL, householdKey, idToken, fetchImpl = fetch, ...rest } = {}) => {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${householdKey}`,
      // The key is checked by a read of the fridge, and that read needs a
      // session: see submitScan.
      'X-Firebase-Token': idToken || ''
    },
    body: JSON.stringify({ pantry })
  })
  let body = {}
  try { body = await response.json() } catch { /* no body is an error below */ }
  if (!response.ok) throw new ScanError(body.error || 'Could not ask.', { retryable: response.status >= 500 })
  if (!body.jobId) throw new ScanError('That did not start properly.')
  return awaitScan(body.jobId, { url, householdKey, idToken, fetchImpl, maxPolls: PANTRY_MAX_POLLS, ...rest })
}
