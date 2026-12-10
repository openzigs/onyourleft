// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The pack layout in single file — #3304, #3633: a group ride's line, each
 * racer drawn where it is on the road, with the one who has pulled off beside
 * it. `pack-layout.test.ts` holds a race's pack, which this flag must leave
 * exactly as it was; `group-ride/line-drawing.test.ts` reads the line through
 * a whole rotation.
 */

import { GROUP_LINE_SPACING_METRES } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import {
  BIKE_LENGTH_METRES,
  NO_PACK_LAYOUT,
  PACK_ABREAST_METRES,
  stepPackLayout,
  type PackLayout,
  type PackRacer,
} from './pack-layout';

const RIDER = 'rider';
const SPEED = 8;

const racer = (id: string, along: number, more: Partial<PackRacer> = {}): PackRacer => ({
  id,
  along,
  lateral: 0,
  speed: SPEED,
  ...more,
});

/** The layout a field goes straight to, in single file. */
const laid = (field: readonly PackRacer[], previous: PackLayout = NO_PACK_LAYOUT): PackLayout =>
  stepPackLayout(field, RIDER, previous, 0, undefined, true);

/** How far ahead of where it is on the road each bot is drawn, by id. */
const shiftsOf = (layout: PackLayout): Record<string, number> =>
  Object.fromEntries([...layout].map(([id, place]) => [id, place.shift]));

/** The line's spacing on held wheels, a bike length and a wheel gap (#3633): 2.4 m. */
const S = GROUP_LINE_SPACING_METRES;

/** A line on held wheels: two bots ahead of the rider and one behind. */
const HELD = [racer('a', 100 + 2 * S), racer('b', 100 + S), racer(RIDER, 100), racer('c', 100 - S)];

/** Every bot of `layout` drawn at its odometer: no shift, and none owed. */
const atTheirOdometers = (layout: PackLayout): void => {
  for (const [id, place] of layout) {
    expect(place.shift, id).toBe(0);
    expect(place.rowShift, id).toBe(0);
  }
};

describe('a line in single file', () => {
  it('is the game’s bike length, the length the rules space the line by less its wheel gap', () => {
    expect(BIKE_LENGTH_METRES).toBe(1.75);
    expect(S).toBeCloseTo(BIKE_LENGTH_METRES + 0.65, 12);
  });

  it('#3633: draws each racer where it is on the road, all in their own lane', () => {
    const layout = laid(HELD);
    atTheirOdometers(layout);
    for (const place of layout.values()) expect(place.lateral).toBe(0);
  });

  it('is a race’s pack, rows a bike length apart, without the flag', () => {
    const pack = shiftsOf(stepPackLayout(HELD, RIDER, NO_PACK_LAYOUT, 0));
    expect(pack['a']).not.toBe(0);
  });

  it('leaves a race’s layout as it was for a racer marked beside: only a line reads the mark', () => {
    const marked = HELD.map((each) => (each.id === 'a' ? { ...each, beside: true } : each));
    let plain: PackLayout = NO_PACK_LAYOUT;
    let withMark: PackLayout = NO_PACK_LAYOUT;
    for (let tick = 0; tick < 20; tick += 1) {
      plain = stepPackLayout(HELD, RIDER, plain, 0.05);
      withMark = stepPackLayout(marked, RIDER, withMark, 0.05);
    }
    expect([...withMark]).toStrictEqual([...plain]);
  });

  it('#3633: owes no bot a step as the rider rides up through the line: each stays at its odometer', () => {
    // The rider rolls up past `b` and level with `a`, a tick at a time: nothing is drawn
    // anywhere but where the rules have it, so nothing is drawn ahead that the rules have behind.
    let layout = laid(HELD);
    for (let along = 100; along <= 100 + 2 * S; along += 0.05) {
      const field = HELD.map((each) => (each.id === RIDER ? racer(RIDER, along) : each));
      layout = stepPackLayout(field, RIDER, layout, 0.05, undefined, true);
      atTheirOdometers(layout);
    }
  });

  it('lays a bot the rider overlaps a place beside them, and back in line once they are clear', () => {
    const before = laid(HELD);
    // The rider's front wheel half a bike length past `b`'s back wheel.
    const over = HELD.map((each) =>
      each.id === RIDER ? racer(RIDER, 100 + S - BIKE_LENGTH_METRES / 2) : each,
    );
    const beside = laid(over, before).get('b');
    expect(Math.abs(beside?.aim ?? 0)).toBe(PACK_ABREAST_METRES);
    expect(beside?.shift).toBe(0);
    expect(laid(HELD, before).get('b')?.aim).toBe(0);
  });

  it('lays a bot level with the rider a place beside them', () => {
    expect(Math.abs(laid([racer(RIDER, 100), racer('a', 100)]).get('a')?.aim ?? 0)).toBe(
      PACK_ABREAST_METRES,
    );
  });

  it('moves a bot of a line that is barely moving, where a race’s grid holds its places', () => {
    // The front pulls off while the line waits for its rider, at walking pace.
    const slow = HELD.map((each) => ({ ...each, speed: 1 }));
    const pulled = slow.map((each) =>
      each.id === 'a' ? { ...each, lateral: -1.75, beside: true } : each,
    );
    const line = stepPackLayout(pulled, RIDER, laid(slow), 0.5, undefined, true);
    expect(line.get('a')?.lateral).toBeLessThan(0);
    const grid = stepPackLayout(slow, RIDER, NO_PACK_LAYOUT, 0);
    expect(stepPackLayout(pulled, RIDER, grid, 0.5).get('a')?.lateral).toBe(grid.get('a')?.lateral);
  });
});

describe('a racer beside the line', () => {
  const beside = (along: number): PackRacer => racer('d', along, { lateral: -1.75, beside: true });

  it('is drawn where it is on the road, the line as it is without them', () => {
    for (const along of [100 + 2 * S + 5, 100 + S, 100.3, 100 - S - 5]) {
      const layout = laid([...HELD, beside(along)]);
      atTheirOdometers(layout);
      expect(shiftsOf(layout)).toStrictEqual({ ...shiftsOf(laid(HELD)), d: 0 });
    }
  });

  it('keeps the place across it was handed, level with the rider too', () => {
    expect(laid([...HELD, beside(100.3)]).get('d')?.lateral).toBe(-1.75);
    expect(laid([...HELD, beside(100)]).get('d')?.aim).toBe(-1.75);
  });

  it('when it is the rider, lays the line out at its odometers and never gives the rider a place', () => {
    const bots = [racer('a', 100 + 2 * S), racer('b', 100 + S), racer('c', 100)];
    for (const along of [100 + S, 100 + S / 2, 100 - 1]) {
      const layout = laid([...bots, racer(RIDER, along, { lateral: -1.75, beside: true })]);
      expect(layout.has(RIDER)).toBe(false);
      atTheirOdometers(layout);
    }
  });
});
