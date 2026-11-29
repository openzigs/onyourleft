// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3502: the harness rides the session as the game does, and reads what is
 * drawn from the frame's own drawing. The scores of a whole ride are held by
 * `marks.*.test.ts`; this file holds what a ride is ridden on.
 */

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

  it('reads the place drawn from the drawing, where the bots are laid out a bike length apart ahead', () => {
    const ride = startRide({ rider: 'steady', course: FLAT });
    rideOn(ride, 1);
    const group = groupOf(ride.session);
    // On the rules' odometer the line is about 4 m; drawn, it is a bike length and the wheel gap a row.
    const drawn = [...group.drawn.values()].map((each) => each.alongM - ride.rider.distanceM);
    const road = ride.session.botIds.map(
      (id) => (ride.session.state.bots[id]?.distanceM ?? 0) - ride.rider.distanceM,
    );
    expect(Math.max(...drawn)).toBeGreaterThan(Math.max(...road) + 5);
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
