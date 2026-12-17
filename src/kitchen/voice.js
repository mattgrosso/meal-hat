// Two helpers for talking at the stove, from the cooking course
// (~/code/enjoy-cooking/src/utils/voice.js, where they are tested).

const STOP = /^(?:(?:ok(?:ay)?|alright|all right)\s+)?(?:stop(?: listening| talking)?|thanks?|thank you(?: so much)?|that'?s (?:all|it|everything)|never ?mind|good ?bye|bye|i'?m (?:good|done|all set)|done|all done|we'?re done)(?:\s+(?:claude|for now))?$/;

/** Is this transcript a request to end the conversation? */
export function isStopPhrase (text) {
  const said = String(text || '').toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return Boolean(said) && STOP.test(said);
}

/** An answer as it should be said: no markdown, no bullets, symbols spelled out. */
export function speakable (text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`#]/g, '')
    .replace(/(\d)\s*°\s*F\b/g, '$1 degrees Fahrenheit')
    .replace(/(\d)\s*°\s*C\b/g, '$1 degrees Celsius')
    .replace(/°/g, ' degrees')
    .replace(/(\d)\s*[–-]\s*(\d)/g, '$1 to $2')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
