// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest';

import { eventDay, eventTime, minutesUntil } from './event-time';

const at = (iso: string): number => Date.parse(iso) / 1000;

describe('which day a ride is', () => {
  const now = at('2026-12-30T12:00:00Z');
  it.each([
    ['2026-12-30T16:59:00Z', 'Today', 'Wednesday 30 December'],
    ['2026-12-30T17:00:00Z', 'Tonight', 'Wednesday 30 December'],
    ['2026-12-31T00:05:00Z', 'Tomorrow', 'Thursday 31 December'],
    ['2026-12-31T19:00:00Z', 'Tomorrow', 'Thursday 31 December'],
    ['2027-01-01T07:00:00Z', 'Friday', '1 January'],
    // Still on the road from the evening before.
    ['2026-12-29T23:30:00Z', 'Tuesday', '29 December'],
  ])('%s', (start, day, date) => {
    expect(eventDay(at(start), now, 'UTC')).toEqual({ day, date });
  });

  it('is the rider’s own day, in the rider’s own zone', () => {
    const start = at('2026-12-31T02:00:00Z');
    expect(eventDay(start, now, 'UTC').day).toBe('Tomorrow');
    expect(eventDay(start, now, 'America/New_York').day).toBe('Tonight');
    expect(eventDay(start, at('2026-12-30T22:00:00Z'), 'Asia/Tokyo').day).toBe('Today');
  });
});

describe('the nights the clocks change', () => {
  it.each([
    // 29 March 2026 is 23 hours long in London, and 25 October 25.
    ['spring, 23 hours', '2026-03-28T23:30:00Z', '2026-03-29T22:30:00Z', '23:30'],
    ['autumn, 25 hours', '2026-10-24T22:30:00Z', '2026-10-25T23:30:00Z', '23:30'],
  ])('tomorrow is still tomorrow: %s', (_which, now, start, time) => {
    expect(eventDay(at(start), at(now), 'Europe/London').day).toBe('Tomorrow');
    expect(eventTime(at(start), 'Europe/London')).toMatch(
      time === '23:30' ? /23:30|11:30/ : new RegExp(time),
    );
  });

  it('is not tomorrow a day early, 24 hours after a short day’s midnight', () => {
    // 00:30 on the 28th to 00:30 on the 30th is 47 hours, and two days.
    expect(
      eventDay(at('2026-03-29T23:30:00Z'), at('2026-03-28T00:30:00Z'), 'Europe/London'),
    ).toEqual({ day: 'Monday', date: '30 March' });
  });

  it('counts the minutes that pass, not the ones on the clock', () => {
    // 00:45 to 02:15 on the clock, across the hour that does not exist.
    expect(minutesUntil(at('2026-03-29T01:15:00Z'), at('2026-03-29T00:45:00Z'))).toBe(30);
  });
});

describe('the time of day', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('is in the rider’s own clock style', () => {
    const RealFormat = Intl.DateTimeFormat;
    const asked: unknown[] = [];
    const inStyle = (locale: string): string => {
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
        asked.push(locales);
        return new RealFormat(locales ?? locale, options);
      });
      return eventTime(at('2026-12-30T19:00:00Z'), 'UTC');
    };
    expect(inStyle('en-GB')).toBe('19:00');
    expect(inStyle('en-US')).toMatch(/^7:00\sPM$/);
    expect(new Set(asked)).toEqual(new Set([undefined]));
  });
});

describe('how long there is to wait', () => {
  it('is whole minutes, never rounded to none', () => {
    expect([1, 59, 60, 61, 1080].map((seconds) => minutesUntil(1000 + seconds, 1000))).toEqual([
      1, 1, 1, 2, 18,
    ]);
  });
});
