// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { rideName } from '../recording/finish';
import { unixSeconds } from '@onyourleft/domain';

import { rideChoiceLabels, rideTitle, titleSaysKind } from './ride-title';

describe('rideTitle — #4009', () => {
  it('shows the name a ride is saved with as the kind of ride and the day', () => {
    expect(rideTitle({ name: 'Ride 2026-12-08', hasPosition: false }, 2026)).toBe(
      'Indoor ride · 8 Dec',
    );
    expect(rideTitle({ name: 'Ride 2026-07-21', hasPosition: true }, 2026)).toBe(
      'Outdoor ride · 21 Jul',
    );
  });

  it('says the year only when it is not this one', () => {
    expect(rideTitle({ name: 'Ride 2025-01-03', hasPosition: false }, 2026)).toBe(
      'Indoor ride · 3 Jan 2025',
    );
  });

  it('reads the name the recorder actually saves', () => {
    // 2026-12-08T09:00:00Z, ridden in London.
    const saved = rideName(unixSeconds(1_796_720_400), 'Europe/London');
    expect(saved).toBe('Ride 2026-12-08');
    expect(rideTitle({ name: saved, hasPosition: false }, 2026)).toBe('Indoor ride · 8 Dec');
  });

  it('says the kind only for a title it made', () => {
    expect(titleSaysKind({ name: 'Ride 2026-12-08', hasPosition: false })).toBe(true);
    expect(titleSaysKind({ name: 'Ride 2026-13-08', hasPosition: false })).toBe(false);
    expect(titleSaysKind({ name: 'Tuesday morning', hasPosition: false })).toBe(false);
  });

  it('leaves every other name as it is', () => {
    for (const name of [
      'Sweet spot 3×10',
      'Tuesday morning',
      'Ride 2026-12-08 with friends',
      'Ride 2026-13-08',
      'Ride 2026-12-00',
      'ride 2026-12-08',
    ]) {
      expect(rideTitle({ name, hasPosition: false }, 2026)).toBe(name);
    }
  });
});

describe('rideChoiceLabels — #4010', () => {
  const at = (iso: string): number => Date.parse(iso) / 1000;
  const london = 'Europe/London';

  it('is the title alone for a saved ride on a day of its own', () => {
    expect(
      rideChoiceLabels(
        [
          {
            name: 'Ride 2026-12-08',
            hasPosition: false,
            startedAt: at('2026-12-08T09:53:00Z'),
            startedAtTimeZone: london,
          },
        ],
        2026,
      ),
    ).toEqual(['Indoor ride · 8 Dec']);
  });

  it('adds the time, in the ride’s own zone, to each of two that would read the same', () => {
    expect(
      rideChoiceLabels(
        [
          {
            name: 'Ride 2026-07-08',
            hasPosition: false,
            startedAt: at('2026-07-08T08:53:00Z'),
            startedAtTimeZone: london,
          },
          {
            name: 'Ride 2026-07-08',
            hasPosition: false,
            startedAt: at('2026-07-08T17:05:00Z'),
            startedAtTimeZone: london,
          },
          {
            name: 'Ride 2026-07-08',
            hasPosition: true,
            startedAt: at('2026-07-08T12:00:00Z'),
            startedAtTimeZone: london,
          },
        ],
        2026,
      ),
    ).toEqual(['Indoor ride · 8 Jul, 09:53', 'Indoor ride · 8 Jul, 18:05', 'Outdoor ride · 8 Jul']);
  });

  it('puts the day after a name of the ride’s own, with the year only when it is not this one', () => {
    expect(
      rideChoiceLabels(
        [
          {
            name: 'Sweet spot',
            hasPosition: false,
            startedAt: at('2026-12-08T09:00:00Z'),
            startedAtTimeZone: london,
          },
          {
            name: 'Club run',
            hasPosition: true,
            startedAt: at('2025-03-02T09:00:00Z'),
            startedAtTimeZone: 'Not/AZone',
          },
        ],
        2026,
      ),
    ).toEqual(['Sweet spot · 8 Dec', 'Club run · 2 Mar 2025']);
  });
});
