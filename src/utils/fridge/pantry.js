// Asking the scan endpoint for a pantry judgement (aws-lambda/pantry.js): the
// shopping list's "do we have it", for now. Same job shape as a scan or an
// idea - submit, then poll - told apart by the `pantry` in the body.
import { awaitScan, ScanError, SCAN_URL } from './scan'

// A list judgement has taken about a minute. Four minutes of polling is
// plenty; nobody is waiting on it, the list is already on screen.
const PANTRY_MAX_POLLS = 80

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
