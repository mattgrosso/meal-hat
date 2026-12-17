// The prep for a dinner as a calendar entry (Matt, 2026-12-17: "a 1-tap that
// could add it to her calendar for that day"). Pure. The iOS app opens
// Apple's add-event sheet with it (houseShell.js addToNativeCalendar);
// anywhere else it becomes a Google Calendar "add event" link. The push
// Lambda builds the same entry for the notification's button
// (aws-lambda/push/plan.mjs), counted from 6 pm in the household's time.

const DINNER_AT = 18 * 60;

const at = (now, minuteOfDay) => {
  const d = new Date(now);
  d.setHours(0, minuteOfDay, 0, 0);
  return d;
};

/**
 * { title, notes, start (ISO), minutes } for today, suggested an hour before
 * the work is due and never in the past; null when the dinner has no early
 * work or it is too late today to do it.
 */
export function prepEventFor (dinner, now = new Date()) {
  const ahead = dinner?.ahead;
  if (!ahead) return null;
  const deadline = DINNER_AT - Math.max(60, Math.round(Number(ahead.hoursBefore || 0) * 60));
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const soonest = Math.ceil((nowMinute + 15) / 15) * 15;
  const start = Math.max(soonest, deadline - 60 - ahead.minutes);
  if (start + ahead.minutes > deadline) return null;
  const what = String(ahead.what || '').replace(/[.\s]+$/, '');
  const by = `${((Math.floor(deadline / 60) + 11) % 12) + 1}${deadline % 60 ? `:${String(deadline % 60).padStart(2, '0')}` : ''} ${deadline < 720 ? 'am' : 'pm'}`;
  return {
    title: `Prep for ${dinner.name}`,
    notes: `${what.charAt(0).toUpperCase()}${what.slice(1)}. Done by ${by}, and ${dinner.name} is a ${ahead.thenMinutes} minute dinner.`,
    start: at(now, start).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    minutes: ahead.minutes
  };
}

const gcal = (iso) => iso.replace(/[-:]/g, '');

export function googleCalendarLink (event) {
  const end = new Date(Date.parse(event.start) + event.minutes * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const q = new URLSearchParams({ action: 'TEMPLATE', text: event.title, details: event.notes, dates: `${gcal(event.start)}/${gcal(end)}` });
  return `https://calendar.google.com/calendar/render?${q}`;
}
