// Asking the wall something while cooking, out loud or typed (Matt,
// 2026-12-16: "have a kitchen friend who is helping her all along the way",
// and equally "the app needs to be able to function ... without relying on
// the voice chat": so this is a button, never a requirement).
//
// A few things said out loud are orders, not questions, and are obeyed on
// the spot with no round trip: next, back, repeat, start the timer, stop.
import { isStopPhrase } from './voice.js';
import { authToken, dbPost } from './db.js';

const tidy = (text) => String(text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(ok|okay|alright|hey|and|so|um|uh) /, '').replace(/ (please|now|thanks|thank you)$/, '');

const ORDERS = [
  ['next', /^(next|next step|next one|go on|continue|keep going|done|that's done|all done|i'm done|go to the next step|what's next)$/],
  ['back', /^(back|go back|back a step|go back a step|previous|previous step|last step)$/],
  ['repeat', /^(repeat|repeat that|say that again|say it again|read it again|read that again|read the step|read it|what's the step|what is the step|what do i do|what am i doing)$/],
  ['timer', /^(start|set|begin) (the |a |that )?timer$/]
];

/** 'stop' | 'next' | 'back' | 'repeat' | 'timer' for an order, or null for a question. */
export function voiceOrder (said) {
  // Orders first: at the stove "done" means this step is, not the conversation.
  const text = tidy(said);
  for (const [order, pattern] of ORDERS) if (pattern.test(text)) return order;
  return isStopPhrase(said) ? 'stop' : null;
}

const minutesWord = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? 'under a minute' : m === 1 ? '1 min' : `${m} min`; };

/**
 * The timers on the screen, in words, for the helper. Starting a step's timer
 * moves the screen on, so a timer that has just gone off belongs to the step
 * before the one showing: without this, "the timer went off, now what?"
 * reached the helper with no timer in sight (report, 2026-12-21).
 */
export function timersForAsk (timers, now = Date.now()) {
  return (timers || []).filter((timer) => timer && !timer.dismissed).map((timer) => {
    const forStep = Number.isInteger(timer.stepIndex) ? `, for step ${timer.stepIndex + 1}` : '';
    const state = now >= timer.endsAt
      ? `finished ${minutesWord(now - timer.endsAt)} ago and is ringing until dismissed`
      : `running, ${minutesWord(timer.endsAt - now)} left`;
    return `${timer.label || 'Timer'}${forStep}: ${state}`;
  });
}

/** What the kitchen helper is told about the dinner (the /ask route's lesson shape). */
export function askContext (dinner, phase, stepIndex, timers = [], now = Date.now()) {
  const gather = dinner.gather || [];
  return {
    lessonTitle: dinner.name,
    dish: dinner.name,
    side: '',
    steps: (dinner.steps || []).map((step) => `${step.title}. ${step.text}${step.how ? ` ${step.how}` : ''}${step.timer ? ` (Timer: ${step.timer.minutes} minutes.)` : ''}`),
    mise: [],
    ingredients: gather.filter((item) => item.from !== 'tools').map((item) => `${item.item}${item.amount ? `, ${item.amount}` : ''}`),
    equipment: gather.filter((item) => item.from === 'tools').map((item) => item.item),
    phase: phase === 'gather' ? 'before' : 'cooking',
    stepIndex: phase === 'steps' ? stepIndex : 0,
    timers: timersForAsk(timers, now)
  };
}

/** A step as it is read aloud. */
export const stepAloud = (dinner, index) => {
  const step = dinner.steps[index];
  return step ? `Step ${index + 1}. ${step.title}. ${step.text}` : '';
};

// The cooking course's helper (Lambda enjoy-cooking-api, the /ask route): it
// takes a Meal Hat sign-in and answers a question about the dinner on screen.
const ASK_URL = 'https://hkhr8jjmwl.execute-api.us-east-1.amazonaws.com/ask';

/**
 * A request to change the app, said to the cook screen's helper (it hands it
 * back as `forTheApp`): filed where the app's bug reports go, so it reaches
 * Workbench like one typed into the bug button. The wall's own account may
 * write a report; nobody but the worker can read them.
 */
export async function passOnAppRequest ({ request, said, dinner }) {
  const text = `From the kitchen's "Ask": ${String(request).slice(0, 800)}\n\nWhat was said: "${String(said).slice(0, 1500)}"`;
  await dbPost('bugReports', {
    createdAt: { '.sv': 'timestamp' },
    transcript: text.slice(0, 4900),
    reporterEmail: null,
    url: typeof window !== 'undefined' ? window.location.href : '',
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    appState: JSON.stringify({ route: '/kitchen', version: process.env.VUE_APP_VERSION || null, from: 'kitchen-ask', dinner: dinner || null })
  });
}

export async function askDinner ({ context, question, history = [], voice = false }) {
  const token = await authToken();
  if (!token) throw new Error('Sign in first.');
  const response = await fetch(ASK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...context, question, history, voice, app: 'suppergood' }) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `The helper answered ${response.status}`);
  return data;
}
