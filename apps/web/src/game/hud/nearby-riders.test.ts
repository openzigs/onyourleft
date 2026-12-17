// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2386 — the riders near you, as `nearby-riders.ts` puts them into words: who
 * is ahead and behind, the time gap with a race's standings' sign, the
 * distance in the rider's units, and a W/kg only where this device has one.
 */

import { describe, expect, it } from 'vitest';

import { BOT_MASS_KILOGRAMS } from '@onyourleft/domain';

import { NO_READING } from './fields';
import {
  NEARBY_EACH_SIDE,
  NEARBY_TEXT,
  nearbyDistanceText,
  nearbyRiders,
  pacerEntrant,
  type NearbyEntrant,
} from './nearby-riders';

const SELF = { distanceMetres: 1000, speedMetresPerSecond: 10, wattsPerKilogram: 3.04 };

function rider(key: string, distanceMetres: number, wattsPerKilogram?: number): NearbyEntrant {
  return { key, who: key, distanceMetres, wattsPerKilogram };
}

describe('the riders near you — #2386', () => {
  it('is no panel with nobody else on the road', () => {
    expect(nearbyRiders(SELF, [], 'metric')).toBeUndefined();
  });

  it('puts a rider ahead above the rider’s own line, with a minus gap, and one behind below with a plus', () => {
    const view = nearbyRiders(
      SELF,
      [rider('Behind', 920, 2.5), rider('Ahead', 1080, 3.2)],
      'metric',
    );
    expect(view?.lines.map((line) => line.who)).toEqual(['Ahead', NEARBY_TEXT.you, 'Behind']);
    expect(view?.ahead).toBe(1);
    expect(view?.behind).toBe(1);
    const [ahead, own, behind] = view?.lines ?? [];
    // 80 m at the rider's 10 m/s: 8 s.
    expect(ahead?.gap).toBe('−8 s');
    expect(ahead?.distance).toBe('80 m');
    expect(ahead?.figure).toBe('3.2 W/kg');
    expect(behind?.gap).toBe('+8 s');
    expect(behind?.distance).toBe('80 m');
    expect(behind?.figure).toBe('2.5 W/kg');
    expect(own).toMatchObject({ you: true, gap: '', distance: '', figure: '3.0 W/kg' });
  });

  it('lists only the riders just ahead and just behind, nearest first either side of the rider', () => {
    const others = [900, 950, 980, 1010, 1040, 1300].map((at) => rider(`at ${String(at)}`, at));
    const view = nearbyRiders(SELF, others, 'metric');
    expect(view?.lines.map((line) => line.who)).toEqual([
      'at 1040',
      'at 1010',
      NEARBY_TEXT.you,
      'at 980',
      'at 950',
    ]);
    expect(view?.ahead).toBe(NEARBY_EACH_SIDE);
    expect(view?.behind).toBe(NEARBY_EACH_SIDE);
  });

  it('counts a rider level with this one as behind', () => {
    const view = nearbyRiders(SELF, [rider('Level', 1000)], 'metric');
    expect(view?.lines.map((line) => line.who)).toEqual([NEARBY_TEXT.you, 'Level']);
    expect(view?.lines[1]?.gap).toBe('0 s');
  });

  it('writes a dash for the time gap at a standstill, and for a W/kg it does not have', () => {
    const view = nearbyRiders(
      { distanceMetres: 1000, speedMetresPerSecond: 0 },
      [rider('Ahead', 1100)],
      'metric',
    );
    expect(view?.lines[0]).toMatchObject({
      gap: NO_READING,
      figure: NO_READING,
      distance: '100 m',
    });
    expect(view?.lines[1]?.figure).toBe(NO_READING);
  });

  it('writes the distance in the rider’s units, and in km or miles from a kilometre', () => {
    expect(nearbyDistanceText(-80, 'imperial')).toBe('262 ft');
    expect(nearbyDistanceText(1500, 'metric')).toBe('1.5 km');
    expect(nearbyDistanceText(1609.344, 'imperial')).toBe('1.0 mi');
  });

  it('leaves out a rider with no odometer rather than placing them anywhere', () => {
    expect(nearbyRiders(SELF, [rider('Nowhere', Number.NaN)], 'metric')).toBeUndefined();
  });
});

describe('the pacer on the list — #2386', () => {
  it('is no rider with no pacer chosen', () => {
    expect(pacerEntrant(undefined)).toBeUndefined();
  });

  it('is the bot’s own odometer, and its power at the bot’s own mass, never the rider’s', () => {
    const entrant = pacerEntrant({ state: { distance: 1234 }, power: 225 });
    expect(entrant).toMatchObject({ who: NEARBY_TEXT.pacer, distanceMetres: 1234 });
    expect(entrant?.wattsPerKilogram).toBeCloseTo(225 / BOT_MASS_KILOGRAMS, 10);
  });
});
