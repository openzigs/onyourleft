// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { REALISTIC_FLOOR, REALISTIC_LADDER, type QualitySettings } from '../../src/game/quality';
import { STRUCTURE_KINDS, type SceneryKind } from '../../src/game/scatter';
import { corridorOrigin } from '../../src/game/terrain';
import { rideFrame } from './frame';
import { VILLAGE_HOLD_METRES, realisticRoute, villageRoute } from '../../src/demo/synthetic-road';

const profile = realisticRoute();
const origin = corridorOrigin(profile);
const structures = new Set<SceneryKind>(STRUCTURE_KINDS);

/** How many scenery items and how many structures one frame of the ride carries. */
function carried(
  rung: Pick<QualitySettings, 'scatterItems' | 'structureItems' | 'people'>,
  distance: number,
): { readonly scenery: number; readonly structures: number } {
  const frame = rideFrame({ profile, origin, distance, elapsed: 10, rung });
  const built = frame.scatter.filter((item) => structures.has(item.kind)).length;
  return { scenery: frame.scatter.length - built, structures: built };
}

describe('the realistic page’s frames carry the rung’s scenery budget, as GameView’s do — #478', () => {
  // Distances where the route passes woodland and the farmstead, so that the
  // top rung actually carries more than a reduced one allows.
  const along = [900, 2_550, 3_200];

  it('carries no more than a small rung allows, scenery and structures each', () => {
    for (const distance of along) {
      const frame = carried({ scatterItems: 5, structureItems: 2, people: 0 }, distance);
      expect(frame.scenery, `${String(distance)} m`).toBeLessThanOrEqual(5);
      expect(frame.structures, `${String(distance)} m`).toBeLessThanOrEqual(2);
    }
  });

  it('carries less on the realistic floor than on the top — the soak’s ladder', () => {
    const top = REALISTIC_LADDER[0] as QualitySettings;
    const reduced = REALISTIC_FLOOR;
    let topTotal = 0;
    let reducedTotal = 0;
    for (const distance of along) {
      const atTop = carried(top, distance);
      const atReduced = carried(reduced, distance);
      expect(atReduced.scenery).toBeLessThanOrEqual(reduced.scatterItems);
      expect(atReduced.structures).toBeLessThanOrEqual(reduced.structureItems);
      topTotal += atTop.scenery + atTop.structures;
      reducedTotal += atReduced.scenery + atReduced.structures;
    }
    // The control: the route is dense enough that the top rung carries more, so
    // the bound above is the budget and not an empty valley.
    expect(topTotal).toBeGreaterThan(reducedTotal);
  });
});

describe('the realistic page’s `-settlement-clearing` lever leaves the settlements’ ground wooded — #1534', () => {
  it('draws what a ride draws without it, and only adds scenery with it', () => {
    const top = REALISTIC_LADDER[0] as QualitySettings;
    let added = 0;
    for (let distance = 0; distance < profile.totalDistance; distance += 150) {
      const key = (item: { kind: string; x: number; z: number }): string =>
        `${item.kind} ${String(item.x)} ${String(item.z)}`;
      const ride = rideFrame({ profile, origin, distance, elapsed: 10, rung: top });
      const lever = rideFrame({
        profile,
        origin,
        distance,
        elapsed: 10,
        rung: top,
        settlementsWooded: true,
      });
      const wooded = new Set(lever.scatter.map(key));
      // Everything a ride draws, the lever draws too: it only puts back.
      for (const item of ride.scatter) expect(wooded.has(key(item)), key(item)).toBe(true);
      added += lever.scatter.length - ride.scatter.length;
    }
    // The control: the page's route has settlements with ground to clear.
    expect(added).toBeGreaterThan(0);
  });
});

describe('the realistic page’s `-walked-ground` lever stands every tree where its placer stood it — #4631', () => {
  it('draws what a ride draws without it, and only puts back what the rule left out', () => {
    const top = REALISTIC_LADDER[0] as QualitySettings;
    const village = villageRoute();
    const villageOrigin = corridorOrigin(village);
    let putBack = 0;
    for (let distance = 0; distance < village.totalDistance; distance += 150) {
      const key = (item: { kind: string; x: number; z: number }): string =>
        `${item.kind} ${String(item.x)} ${String(item.z)}`;
      // On the wooded ground of `route=village`, where a tree stands close
      // behind a pavement: the scenery the rule has something to say about.
      const wooded = {
        profile: village,
        origin: villageOrigin,
        distance,
        elapsed: 10,
        rung: top,
        settlementsWooded: true,
      };
      const ride = rideFrame(wooded);
      const lever = rideFrame({ ...wooded, walkedGroundOff: true });
      const drawn = new Set(lever.scatter.map(key));
      for (const item of ride.scatter) expect(drawn.has(key(item)), key(item)).toBe(true);
      putBack += lever.scatter.length - ride.scatter.length;
    }
    // The control: the page's route has a tree in leaf over a pavement to leave out.
    expect(putBack).toBeGreaterThan(0);
  });
});

describe('the realistic page’s `-people` lever places nobody — #1541', () => {
  it('puts people on the village road’s pavements at the top rung, and none with the lever', () => {
    const village = villageRoute();
    const villageOrigin = corridorOrigin(village);
    const top = REALISTIC_LADDER[0] as QualitySettings;
    const count = (peopleOff: boolean): number => {
      let total = 0;
      for (let elapsed = 0; elapsed < 60; elapsed += 10) {
        const frame = rideFrame({
          profile: village,
          origin: villageOrigin,
          distance: VILLAGE_HOLD_METRES,
          elapsed,
          rung: top,
          peopleOff,
        });
        total += (frame.people?.near.length ?? 0) + (frame.people?.far.length ?? 0);
      }
      return total;
    };
    // The control: the page's village hold has people to place.
    expect(count(false)).toBeGreaterThan(0);
    expect(count(true)).toBe(0);
  });
});
