// Talking to the scan endpoint, which is a JOB and not a request.
//
// Reading a dense photo takes 40-100+ seconds (Shelfie's measured numbers; the
// architecture is ported from there). POST returns a job id straight away and
// the result is collected by polling — see aws-lambda/perishable-vision.js.
//
// Auth is the household key (see lib/householdKey.js), sent as a bearer
// token. Everything here takes its dependencies as arguments so the whole
// thing is testable without a network.

export const SCAN_URL = 'https://ifnzds1okb.execute-api.us-east-1.amazonaws.com/scan'

export const POLL_EVERY_MS = 4000

// Comfortably past the slowest real scan plus a cold start. A job that hasn't
// finished by now isn't slow, it's broken, and saying so beats a spinner that
// never stops.
//
// COUNTED IN POLLS, NOT IN WALL CLOCK, and that distinction is the whole of
// Matt's "is it safe to leave the app?" (2026-09-20). Elapsed time was the
// obvious measure and it is wrong on a phone: lock the screen for five minutes
// and the very first check after unlocking fails a four-minute deadline,
// reporting a job that finished twenty seconds in as broken. A frozen tab
// isn't polling, so a frozen tab shouldn't be running down a clock.
//
// Twelve minutes since 2026-10-11, when the Lambda's answer budget doubled to
// let a long talk-through finish: a full one can take about five minutes, and
// the function itself may run fifteen. Four minutes would abandon a job that
// was about to succeed.
export const POLL_TIMEOUT_MS = 12 * 60 * 1000
export const MAX_POLLS = Math.ceil(POLL_TIMEOUT_MS / POLL_EVERY_MS)

export class ScanError extends Error {
  constructor (message, { retryable = false } = {}) {
    super(message)
    this.name = 'ScanError'
    this.retryable = retryable
  }
}

const readBody = async (response) => {
  try {
    return await response.json()
  } catch {
    return {}
  }
}

/**
 * Hand a photo over and get a job id back. Resolves in well under a second —
 * the reading hasn't started yet. knownFoods is the household's template
 * names, so the model answers in the household's own vocabulary.
 */
// `inventory` and `catalog`: the fridge's cards and the catalog's names, so
// the reader can say which card each receipt line tops up (2026-11-30).
export const submitScan = async (photo, { url = SCAN_URL, householdKey, idToken, knownFoods = [], inventory, catalog = [], fetchImpl = fetch } = {}) => {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${householdKey}`,
      // The endpoint verifies the key by READING the fridge, and that read now
      // needs a session — every path requires auth != null. Without this the
      // endpoint 401s on every scan no matter how good the key is. See the
      // verification block in aws-lambda/perishable-vision.js.
      'X-Firebase-Token': idToken || ''
    },
    body: JSON.stringify({ image: photo.image, mediaType: photo.mediaType, knownFoods, ...(inventory ? { inventory, catalog } : {}) })
  })

  const body = await readBody(response)
  if (!response.ok) {
    // 429 and 5xx are worth another go; a rejected photo is not.
    throw new ScanError(
      body.error || 'Could not start that scan.',
      { retryable: response.status === 429 || response.status >= 500 }
    )
  }
  if (!body.jobId) throw new ScanError('The scan did not start properly.')
  return body.jobId
}

/**
 * Wait for a job, reporting progress as it goes.
 *
 * A poll that fails is NOT fatal: phones lose signal. The work is happening
 * server-side regardless, so a failed poll is skipped and the next one tries
 * again — only the overall deadline ends it.
 */
export const awaitScan = async (jobId, {
  url = SCAN_URL,
  householdKey,
  idToken,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) }),
  now = () => Date.now(),
  every = POLL_EVERY_MS,
  maxPolls = MAX_POLLS,
  onTick = () => {}
} = {}) => {
  const startedAt = now()
  let polls = 0

  for (;;) {
    if (polls >= maxPolls) {
      throw new ScanError('That scan is taking longer than it should. Try again.')
    }
    await sleep(every)
    polls += 1
    onTick(now() - startedAt)

    let body
    try {
      const response = await fetchImpl(`${url}?job=${encodeURIComponent(jobId)}`, {
        // The poll is verified exactly like the submit, so it carries the same
        // pair. Omitting the token here would 401 every poll and strand a job
        // that had already been paid for.
        headers: {
          Authorization: `Bearer ${householdKey}`,
          'X-Firebase-Token': idToken || ''
        }
      })
      // A 404 means the job is genuinely gone — retrying can't bring it back.
      if (response.status === 404) throw new ScanError('That scan expired before it finished.')
      if (!response.ok) continue
      body = await readBody(response)
    } catch (error) {
      if (error instanceof ScanError) throw error
      continue // Lost signal. The server is still working.
    }

    if (body.status === 'done') return body
    if (body.status === 'failed') throw new ScanError(body.error || 'That scan failed.')
  }
}

/**
 * Submit and wait. The one call a screen makes per photo.
 */
export const scanPhoto = async (photo, options) =>
  awaitScan(await submitScan(photo, options), options)

/**
 * The spoken inventory: a few minutes of "what's in the fridge" as text.
 *
 * Same endpoint, same auth, same job pipeline — the endpoint tells the two
 * apart by whether a `transcript` came with the body. Reusing the job shape
 * for text is not ceremony: a five-minute ramble is a lot to read, and API
 * Gateway's integration timeout is a hard 30 seconds whatever the input is.
 */
// `lessons`: the household's recent corrections, as text — see talkRuns.js.
// Sent only when there are some, so a reader without the field still works.
// `inventory`: the whole fridge, card by card. With it the reader answers
// with a verdict for every card (store/fridge/talkPlan.js) and `catalog`,
// `skips` and `today` ride along; without it, it answers with a list of
// mentions as before (a correction's few words still go that way).
export const submitTranscript = async (transcript, { url = SCAN_URL, householdKey, idToken, knownFoods = [], lessons = [], cards = [], inventory, catalog = [], skips = [], today = '', fetchImpl = fetch } = {}) => {
  const body = inventory
    ? { transcript, inventory, catalog, ...(lessons.length ? { lessons } : {}), ...(skips.length ? { skips } : {}), today }
    : { transcript, knownFoods, ...(lessons.length ? { lessons } : {}), ...(cards.length ? { cards } : {}) }
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${householdKey}`,
      // The same pair the photo path needs, for the same reason — the key is
      // verified by a READ of the fridge, and that read requires a session.
      'X-Firebase-Token': idToken || ''
    },
    body: JSON.stringify(body)
  })

  const answer = await readBody(response)
  if (!response.ok) {
    throw new ScanError(
      answer.error || 'Could not send that.',
      { retryable: response.status === 429 || response.status >= 500 }
    )
  }
  if (!answer.jobId) throw new ScanError('That did not start properly.')
  return answer.jobId
}

export const readTranscript = async (transcript, options) =>
  awaitScan(await submitTranscript(transcript, options), options)
