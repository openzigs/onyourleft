// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4829: a free ride's distance, planned in the tile worker — read off the
 * replies the page is handed, on a ride of the real planner over a made-up
 * town (`testing/free-ride-town.ts`). How it is drawn is `skyline.test.ts`'
 * and `skyline-belt.test.ts`'.
 */

import { describe, expect, it } from 'vitest';

import type { FarTown } from '../far-town';
import { FOOTPRINT_MAX_GROUND_RANGE_METRES, type FootprintPlan } from '../footprint-buildings';
import { buildingBeside, rectangleBeside } from '../footprint-fixtures-testing';
import { REALISTIC_SKYLINE_TRIANGLES } from '../realistic-budget';
import { SKYLINE_FURTHEST_METRES, SKYLINE_ROLES } from '../skyline';
import { drawnRoadPosition } from '../terrain';
import { FreeRide } from '../testing/free-ride-town';
import { cityCentreFixture, skylineFixture } from '../testing/urban-fixtures';
import { FAR_ROOMS, FAR_STEP_BUILDINGS, FAR_STEP_GROUNDS, type FarStep } from './far-plans';

const city = skylineFixture();
const ALL = Number.POSITIVE_INFINITY;

const stepsOf = (ride: FreeRide): readonly FarStep[] =>
  ride.replies.flatMap((reply) => (reply.kind === 'far' ? [reply.step] : []));

function farOf(ride: FreeRide): FarTown {
  const far = ride.buildings?.far;
  if (far === undefined) throw new Error('a free ride with no distance');
  return far;
}

const trianglesOf = (far: FarTown): number =>
  far.triangles.subarray(0, far.count).reduce((sum, each) => sum + each, 0);

/** Rides `ride` from `from` to `to`, the worker keeping up. */
function rideOn(ride: FreeRide, from: number, to: number): FreeRide {
  for (let along = from; along <= to; along += 10) ride.rideTo(along, ALL);
  return ride;
}

describe('a free ride’s distance is planned a little at a time — #4829', () => {
  it('asks for one step at a time, names no place in the ask, and stops when there is no more', () => {
    const ride = new FreeRide(city);
    ride.rideTo(100, ALL);
    ride.rideTo(110, ALL);
    const asks = ride.asked.filter(({ kind }) => kind === 'far');
    const steps = stepsOf(ride);
    expect(steps.length).toBeGreaterThan(5);
    expect(asks).toHaveLength(steps.length);
    for (const ask of asks) expect(Object.keys(ask).sort()).toEqual(['id', 'kind']);
    // One in flight: the next is asked for on the last one's answer.
    const waiting = new FreeRide(city);
    for (let along = 100; waiting.buildings === undefined; along += 10) waiting.rideTo(along, 1);
    waiting.rideTo(200, 0);
    expect(waiting.asked.filter(({ kind }) => kind === 'far')).toHaveLength(1);
    // And every one but the last said there was more.
    expect(steps.map(({ more }) => more)).toEqual(steps.map((_, at) => at < steps.length - 1));
  });

  it('never plans more than a few in a step, and lets the rider’s own street go between two', () => {
    const ride = rideOn(new FreeRide(cityCentreFixture()), 0, 900);
    const steps = stepsOf(ride);
    for (const { buildings, grounds } of steps) {
      expect(buildings.length).toBeLessThanOrEqual(FAR_STEP_BUILDINGS);
      expect(grounds.length).toBeLessThanOrEqual(2 * FAR_STEP_GROUNDS);
    }
    expect(Math.max(...steps.map(({ buildings }) => buildings.length))).toBeGreaterThan(8);
    // Asked for while the distance still fills, the buildings round the rider are next but one.
    const filling = new FreeRide(city);
    filling.rideTo(100, 1);
    filling.rideTo(110, 2);
    const before = filling.replies.length;
    filling.rideTo(270, 3);
    expect(filling.replies.slice(before).map(({ kind }) => kind)).toContain('buildings');
  });

  it('plans a building once, whether it is met near or far', () => {
    const ride = rideOn(new FreeRide(city), 100, 2_100);
    const numbers = stepsOf(ride).flatMap(({ buildings }) => buildings.map(({ place }) => place));
    expect(numbers.length).toBeGreaterThan(100);
    expect(new Set(numbers).size).toBe(numbers.length);
    const where = new Map<string, number>();
    for (const reply of ride.replies) {
      const met =
        reply.kind === 'buildings'
          ? reply.plans.map(({ place, centroid }) => ({ place, ...centroid }))
          : reply.kind === 'far'
            ? reply.step.buildings
            : [];
      for (const { place, x, z } of met) {
        if (place === undefined) throw new Error('a building of this town with no number');
        const at = `${String(x)} ${String(z)}`;
        expect(where.get(at) ?? place).toBe(place);
        where.set(at, place);
      }
    }
    expect(new Set(where.values()).size).toBe(where.size);
  });

  it('is the walls and the roof the building has when the rider is beside it, and nothing else', () => {
    const ride = new FreeRide(city);
    ride.rideTo(100, ALL);
    ride.rideTo(110, ALL);
    const far = new Map(
      stepsOf(ride).flatMap(({ buildings }) => buildings.map((each) => [each.place, each])),
    );
    rideOn(ride, 120, 1_600);
    let same = 0;
    for (const plan of ride.buildings?.plans ?? []) {
      const seen = far.get(plan.place as number);
      if (seen === undefined) continue;
      same += 1;
      expect(Object.keys(seen.plan.triangles).sort()).toEqual([...SKYLINE_ROLES].sort());
      for (const role of SKYLINE_ROLES) {
        // Its place on the map and its colours: its height is the ground's (`stand`).
        expect(seen.plan.triangles[role]).toHaveLength(plan.triangles[role].length);
      }
      expect(seen.plan.surfaces).toEqual(plan.surfaces);
      expect(seen.plan.tint).toEqual(plan.tint);
      expect(seen.tallness).toBeGreaterThanOrEqual(1);
    }
    expect(same).toBeGreaterThan(30);
  });

  it('brings a tower mapped in parts whole, as one building as near as its foot', () => {
    const { profile, origin, corridor } = city;
    // Its two middles are in two squares of ground, which are planned a step each.
    const part = (along: number, long: number, height: number, from: number | null) => ({
      ...buildingBeside(profile, origin, [rectangleBeside(along, 30, long, 9)], height),
      kind: 'building_part' as const,
      minHeightMetres: from,
    });
    const tower = [part(1_148, 20, 20, null), part(1_153, 9, 60, 20)];
    const ride = new FreeRide({
      ...city,
      corridor: { ...corridor, buildings: [...corridor.buildings, ...tower] },
    });
    ride.rideTo(100, ALL);
    ride.rideTo(110, ALL);
    const at = drawnRoadPosition(profile, origin, 1_148);
    const parts = stepsOf(ride)
      .flatMap(({ buildings }) => buildings)
      .filter(({ z }) => Math.abs(z - at.z) < 12);
    expect(parts).toHaveLength(2);
    expect(parts[1]).toMatchObject({ x: parts[0]?.x, z: parts[0]?.z });
    expect(parts[1]?.tallness).toBe(parts[0]?.tallness);
    expect(parts[0]?.tallness).toBeGreaterThan(3);
    expect(parts[1]?.place).not.toBe(parts[0]?.place);
  });
});

describe('what a free ride’s distance holds — #4829', () => {
  it('holds a dense city to a few times what is ever drawn of it, wherever the rider is', () => {
    const centre = cityCentreFixture();
    const { buildings } = centre.corridor;
    // As thick again as the thickest fixture there is.
    const thick = buildings.map((each) => ({
      ...each,
      heightMetres: (each.heightMetres ?? 20) + 3,
    }));
    const ride = new FreeRide({
      ...centre,
      corridor: { ...centre.corridor, buildings: [...buildings, ...thick] },
    });
    const planned = FAR_ROOMS * REALISTIC_SKYLINE_TRIANGLES;
    ride.rideTo(0, ALL);
    ride.rideTo(10, ALL);
    // How many triangles each will be is told off its outline, and some are dropped.
    expect(trianglesOf(farOf(ride))).toBeGreaterThan(0.5 * planned);
    expect(trianglesOf(farOf(ride))).toBeLessThan(1.2 * planned);
    let most = 0;
    for (const along of [700, 1_400, 2_100]) {
      ride.rideTo(along, ALL);
      most = Math.max(most, trianglesOf(farOf(ride)));
    }
    // And what is let go is what falls behind twice that.
    expect(most).toBeGreaterThan(1.5 * planned);
    expect(most).toBeLessThan(1.9 * planned);
  });

  it('lets a town go that is too far behind to be seen, and finds it again', () => {
    const ride = rideOn(new FreeRide(city), 100, 300);
    const held = farOf(ride).count;
    expect(held).toBeGreaterThan(100);
    // Along the same road and off the end of it, where nothing of the town is.
    const away = new FreeRide(skylineFixture());
    rideOn(away, 100, 300);
    const behind = drawnRoadPosition(city.profile, city.origin, 100);
    const { profile } = city;
    const ask = (z: number): void => {
      away.planner.planBuildings({ profile, x: behind.x, z });
      away.answer(ALL);
    };
    ask(behind.z - 3_000);
    const last = stepsOf(away).at(-1);
    expect(last?.more).toBe(false);
    expect(farOf(away).count).toBe(0);
    ask(behind.z);
    expect(farOf(away).count).toBeGreaterThan(100);
  });

  it('reaches as far as a tower is drawn, and not past it', () => {
    const ride = new FreeRide(city);
    ride.rideTo(100, ALL);
    ride.rideTo(110, ALL);
    const eye = drawnRoadPosition(city.profile, city.origin, 110);
    const far = farOf(ride);
    const away = Array.from({ length: far.count }, (_, at) =>
      Math.hypot((far.x[at] as number) - eye.x, (far.z[at] as number) - eye.z),
    );
    // What may be drawn before the buildings are asked for again, and no more.
    expect(Math.max(...away)).toBeGreaterThan(SKYLINE_FURTHEST_METRES);
    expect(Math.max(...away)).toBeLessThan(SKYLINE_FURTHEST_METRES + 210);
  });

  it('goes on as more of the map is held, and asks nothing of what is not', () => {
    // At 70° a block is 836 m: the next one but one is not held.
    const north = skylineFixture(70);
    const ride = new FreeRide(north);
    ride.rideTo(0, ALL);
    ride.rideTo(10, ALL);
    const furthest = (): number => {
      const far = farOf(ride);
      return Math.max(...far.z.subarray(0, far.count));
    };
    const first = furthest();
    expect(first).toBeLessThan(SKYLINE_FURTHEST_METRES);
    rideOn(ride, 20, 1_500);
    expect(furthest()).toBeGreaterThan(first + 200);
    // The last row of the town, in a block that was not held at the start.
    expect(furthest()).toBeGreaterThan(2_400);
  });

  it('reads no ground again while the road is the same one, whose copy comes with each ask', () => {
    const ride = new FreeRide(cityCentreFixture());
    ride.rideTo(0, ALL);
    ride.rideTo(10, ALL);
    expect(farOf(ride).count).toBeGreaterThan(4 * FAR_STEP_GROUNDS);
    const before = stepsOf(ride).length;
    ride.rideTo(170, ALL);
    // With no ground to read, no step is without a building but the last.
    expect(ride.replies.at(-1)?.kind).toBe('far');
    const since = stepsOf(ride).slice(before);
    expect(since.filter(({ buildings }) => buildings.length === 0).length).toBeLessThanOrEqual(1);
  });

  it('moves what it planned to the ground of a new view, as if planned on that one', () => {
    const climb = (along: number): number => 10 + 40 * Math.sin(along / 400);
    const ridden = rideOn(new FreeRide(city, { climb }), 100, 600);
    const fresh = new FreeRide(city, { climb });
    fresh.rideTo(600, ALL);
    fresh.rideTo(610, ALL);
    const stands = (ride: FreeRide): Map<string, number> => {
      const far = farOf(ride);
      return new Map(
        Array.from({ length: far.count }, (_, at) => [
          `${String(far.x[at])} ${String(far.z[at])}`,
          far.ground[at] as number,
        ]),
      );
    };
    expect(stepsOf(ridden).some(({ grounds }) => grounds.length > 0)).toBe(true);
    const now = stands(ridden);
    const apart = [...stands(fresh)].flatMap(([place, ground]) => {
      const moved = now.get(place);
      return moved === undefined ? [] : [Math.abs(moved - ground)];
    });
    expect(apart.length).toBeGreaterThan(100);
    // It is moved by its middle and planned by its lowest corner, which on a
    // slope are a house's fall apart at the most.
    expect(Math.max(...apart)).toBeLessThan(FOOTPRINT_MAX_GROUND_RANGE_METRES);
    expect(apart.filter((each) => each < 0.5).length).toBeGreaterThan(0.8 * apart.length);
  });

  it('stands on the ground the ride draws, from before any building is near', () => {
    // The first is the lone farm, which is near.
    const town = { ...city.corridor, buildings: city.corridor.buildings.slice(1) };
    const stands = (seed: number): number[] => {
      const ride = new FreeRide({ ...city, corridor: town }, { seed });
      ride.rideTo(100, ALL);
      ride.rideTo(110, ALL);
      expect(ride.buildings?.plans).toEqual([]);
      const far = farOf(ride);
      return [...far.ground.subarray(0, far.count)];
    };
    // The hills are the ride's own, so another ride's town stands elsewhere.
    expect(stands(7)).toEqual(stands(7));
    expect(stands(8)).not.toEqual(stands(7));
  });

  it('stands every building where the plan of it beside the rider stands, over hills', () => {
    const climb = (along: number): number => 10 + 40 * Math.sin(along / 400);
    const ride = rideOn(new FreeRide(city, { climb }), 100, 1_700);
    const far = farOf(ride);
    const plans: readonly FootprintPlan[] = ride.buildings?.plans ?? [];
    expect(plans.length).toBeGreaterThan(50);
    for (const plan of plans) {
      const at = far.at(plan.place);
      if (at === undefined) throw new Error('planned near, and not in the distance');
      expect(far.ground[at]).toBe(plan.ground);
    }
  });
});
