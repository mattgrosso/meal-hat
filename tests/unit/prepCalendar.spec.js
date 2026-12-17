import { describe, it, expect } from 'vitest';
import { prepEventFor, googleCalendarLink } from '../../src/utils/prepCalendar.js';

const dinner = { name: 'Homemade Pizza', ahead: { minutes: 10, what: 'make the dough and leave it covered.', hoursBefore: 3, thenMinutes: 30 } };
const local = (h, m = 0) => new Date(2026, 11, 17, h, m);

describe('the prep as a calendar entry', () => {
  it('suggests an hour before it is due, for as long as it takes', () => {
    const event = prepEventFor(dinner, local(9));
    expect(event.title).toBe('Prep for Homemade Pizza');
    expect(event.notes).toBe('Make the dough and leave it covered. Done by 3 pm, and Homemade Pizza is a 30 minute dinner.');
    expect(new Date(event.start).getHours() * 60 + new Date(event.start).getMinutes()).toBe(13 * 60 + 50);
    expect(event.minutes).toBe(10);
  });
  it('never in the past, and not at all once it is too late', () => {
    const late = prepEventFor(dinner, local(14, 20));
    expect(new Date(late.start).getHours() * 60 + new Date(late.start).getMinutes()).toBe(14 * 60 + 45);
    expect(prepEventFor(dinner, local(14, 50))).toBeNull();
    expect(prepEventFor({ name: 'Hot Dogs' }, local(9))).toBeNull();
  });
  it('makes a Google Calendar link for anywhere outside the iOS app', () => {
    const link = googleCalendarLink({ title: 'Prep', notes: 'n', start: '2026-12-17T18:50:00Z', minutes: 10 });
    expect(link).toContain('action=TEMPLATE');
    expect(link).toContain('dates=20261217T185000Z%2F20261217T190000Z');
  });
});
