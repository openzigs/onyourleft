// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { EVENTS_NOW as NOW, upcomingEvent } from '../instance/events-testing';
import { eventLength, eventStage, stageLine } from './event-stage';

const START = NOW + 3_600;
const planned = (over = {}) => upcomingEvent({ startsAt: START, ...over });

describe('where a planned ride has got to', () => {
  it.each([
    ['an hour before', {}, START - 3_600, 'not-open', 'Join opens 30 minutes before.'],
    ['a second before Join opens', {}, START - 1_801, 'not-open', 'Join opens 30 minutes before.'],
    ['30 minutes before', {}, START - 1_800, 'open', 'Starts in 30 min'],
    ['a second before', {}, START - 1, 'open', 'Starts in 1 min'],
    ['at the start', {}, START, 'started', 'It has started. You can still join.'],
    [
      'a second before its end',
      {},
      START + 2_699,
      'started',
      'It has started. You can still join.',
    ],
    ['at its end', {}, START + 2_700, 'ended', 'This ride has ended.'],
    ['moved, as any other', { state: 'moved' }, START - 60, 'open', 'Starts in 1 min'],
    [
      'cancelled, whatever the time',
      { state: 'cancelled' },
      START,
      'cancelled',
      'This has been cancelled.',
    ],
    [
      'due, with no room on the server',
      { opening: 'waiting' },
      START + 60,
      'waiting-for-room',
      'Waiting for room on the server. This will start as soon as it can.',
    ],
    [
      'past its end, and never opened',
      { opening: 'could-not-start', state: 'over' },
      START + 9_000,
      'no-room',
      'There was no room on the server, so this did not start.',
    ],
    [
      'a ride of laps, which has no end by the clock',
      { laps: 5, minutes: null },
      START + 9_000,
      'started',
      'It has started. You can still join.',
    ],
  ] as const)('%s', (_when, over, now, stage, line) => {
    expect(eventStage(planned(over), now)).toBe(stage);
    expect(stageLine(planned(over), now, 'list')).toBe(line);
  });

  it('says on its own page when Join opens, and that a cancelled one will not start', () => {
    expect(stageLine(planned(), NOW, 'page')).toMatch(/^Join opens \d{1,2}:\d\d/);
    expect(stageLine(planned({ state: 'cancelled' }), NOW, 'page')).toBe(
      'This ride will not start.',
    );
  });

  it('tells its length in what it was planned in', () => {
    expect(eventLength(planned())).toBe('45 min');
    expect(eventLength(planned({ laps: 1, minutes: null }))).toBe('1 lap');
    expect(eventLength(planned({ laps: 5, minutes: null }))).toBe('5 laps');
  });
});
