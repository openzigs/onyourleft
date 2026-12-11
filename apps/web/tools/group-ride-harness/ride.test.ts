// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3502: the harness rides the session as the game does, and reads what is
 * drawn from the frame's own drawing. The scores of a whole ride are held by
 * `marks.*.test.ts`; this file holds what a ride is ridden on.
 */

import { GROUP_LINE_SPACING_METRES } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { GROUP_RIDE_RIDER_ID } from '../../src/game/group-ride/ride-group';
import { SIMULATION_STEP_SECONDS } from '../../src/game/simulation';

import { HARNESS_COURSES } from './courses';
import {
  drawnPlaceOf,
  groupOf,
  HARNESS_BOTS,
  HARNESS_TICK_SECONDS,
  recordOf,
  rideOn,
  startRide,
} from './ride';

const FLAT = HARNESS_COURSES[0] as (typeof HARNESS_COURSES)[number];

describe('a harness ride', () => {
  it("is the game's: its tick, the owner's seven bots, and the line the session sets up", () => {
    expect(HARNESS_TICK_SECONDS).toBe(SIMULATION_STEP_SECONDS);
    expect(HARNESS_BOTS).toBe(7);
    const ride = startRide({ rider: 'steady', course: FLAT });
    expect(ride.session.botIds).toHaveLength(7);
    expect(recordOf(ride).lineOrder.at(-1)).toBe(GROUP_RIDE_RIDER_ID);
  });

  it('#3633: a steady 180 W rider takes at least as long to gain each place by the rules as on the screen', () => {
    const ride = startRide({ rider: 'effort-180', course: FLAT });
    // Each place up the line from last: the first tick the rules seat them there (the
    // rotation's order), and the first tick the drawing has them there.
    const byRules = new Map<number, number>();
    const byScreen = new Map<number, number>();
    for (
      let tick = 1;
      byRules.size < HARNESS_BOTS && tick * HARNESS_TICK_SECONDS < 600;
      tick += 1
    ) {
      rideOn(ride, tick * HARNESS_TICK_SECONDS);
      const group = groupOf(ride.session);
      const seat = ride.session.state.rotation.order.indexOf(GROUP_RIDE_RIDER_ID) + 1;
      for (let place = seat; seat > 0 && place <= HARNESS_BOTS; place += 1) {
        if (!byRules.has(place)) byRules.set(place, tick);
      }
      for (let place = drawnPlaceOf(group, ride.rider); place <= HARNESS_BOTS; place += 1) {
        if (!byScreen.has(place)) byScreen.set(place, tick);
      }
    }
    // They roll up through the whole line to the front.
    expect([...byRules.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const [place, tick] of byRules) {
      expect({ place, tick }).toEqual({
        place,
        tick: Math.max(tick, byScreen.get(place) ?? Number.POSITIVE_INFINITY),
      });
    }
  });

  it('reads the place drawn from the drawing, where the bots are drawn at their odometers', () => {
    const ride = startRide({ rider: 'steady', course: FLAT });
    rideOn(ride, 1);
    const group = groupOf(ride.session);
    // #3633: the rules' line is its real length, a bike and a wheel gap a rider, and the
    // drawing is the road. Until then the rules had about 4 m, and the drawing 17.
    const drawn = [...group.drawn.values()].map((each) => each.alongM - ride.rider.distanceM);
    const road = ride.session.botIds.map(
      (id) => (ride.session.state.bots[id]?.distanceM ?? 0) - ride.rider.distanceM,
    );
    expect(Math.max(...road)).toBeGreaterThan(6 * GROUP_LINE_SPACING_METRES);
    expect(Math.max(...drawn)).toBeCloseTo(Math.max(...road), 6);
    expect(drawnPlaceOf(group, ride.rider)).toBe(8);
    expect(recordOf(ride).windows[0]?.drawnPlace).toBe(8);
  });

  it('a ride carried on part by part is the ride ridden at once', () => {
    const whole = startRide({ rider: 'presses-holds', course: FLAT });
    rideOn(whole, 90);
    const parts = startRide({ rider: 'presses-holds', course: FLAT });
    rideOn(parts, 30);
    rideOn(parts, 60);
    rideOn(parts, 90);
    expect(recordOf(parts)).toEqual(recordOf(whole));
    expect(recordOf(parts).windows).toHaveLength(90);
  });
});
