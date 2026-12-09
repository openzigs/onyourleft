// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { rideName } from '../recording/finish';
import { unixSeconds } from '@onyourleft/domain';

import { rideTitle, titleSaysKind } from './ride-title';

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
