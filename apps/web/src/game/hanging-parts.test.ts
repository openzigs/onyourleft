// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4861: no piece of a mapped building hangs in the air, from the ride's own
 * planner to what each of the two belts draws of it. Every building here is
 * made up, beside a fixture's road.
 */

import type { BuildingFeature } from '@onyourleft/map-features';
import { describe, expect, it } from 'vitest';

import {
  FOOTPRINT_VERTEX_FLOATS,
  footprintPlans,
  footprintPlansSteps,
  type FootprintPlan,
} from './footprint-buildings';
import {
  besideRoad,
  buildingBeside,
  footprintFixture,
  rectangleBeside,
} from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { mappedBuildingsOf, MappedSelection, selectMappedBuildings } from './mapped-buildings';
import { MAPPED_BUILDING_DRAW_CALLS, REALISTIC_SKYLINE_TRIANGLES } from './realistic-budget';
import { skylineCover, SkylineShapes } from './skyline';
import { drawnRoadPosition } from './terrain';

const fixture = footprintFixture();
const { profile, origin } = fixture;
const land = landClassMask(fixture.corridor);

/** A building, or a part of one from `from` up, centred at `along` and `lateral`. */
function block(
  [along, lateral]: readonly [number, number],
  [long, deep]: readonly [number, number],
  height: number | null,
  from?: number,
): BuildingFeature {
  return buildingBeside(
    profile,
    origin,
    [rectangleBeside(along, lateral, long, deep)],
    height,
    from === undefined ? undefined : { minHeightMetres: from },
  );
}
const partOf = (building: BuildingFeature): BuildingFeature => ({
  ...building,
  kind: 'building_part',
});

const planned = (...buildings: readonly BuildingFeature[]): ReturnType<typeof footprintPlans> =>
  footprintPlans({ ...fixture.corridor, buildings }, land, profile, origin);

/** How high each vertex of a plan's walls is, read off what the GPU is handed. */
const wallHeights = ({ triangles }: FootprintPlan): Float32Array =>
  triangles.wall.filter((_, at) => at % FOOTPRINT_VERTEX_FLOATS === 1);
const footOf = (plan: FootprintPlan): number => Math.min(...wallHeights(plan));
const topOf = (plan: FootprintPlan): number => Math.max(...wallHeights(plan));

// On the 8 % climb: a shaft 60 m long has 4.8 m of ground under it, and a crown 8 m long 0.6.
const ON_THE_CLIMB = [2_000, 40] as const;
// Level ground.
const ON_THE_LEVEL = [1_250, 130] as const;

describe('a building mapped in parts, as a ride plans it — #4861', () => {
  const shaft = partOf(block(ON_THE_CLIMB, [60, 15], 40));

  it('has no crown in the sky where the ground is too steep for its shaft', () => {
    const { plans, verdicts } = planned(shaft, block(ON_THE_CLIMB, [8, 8], 45, 40));
    expect(verdicts).toMatchObject({ 'too-steep': 1, 'in-the-air': 1, kept: 0 });
    expect(plans).toHaveLength(0);
  });

  it('has none on the one narrow piece of the shaft that the ground has room for', () => {
    const [along, lateral] = ON_THE_CLIMB;
    const lift = partOf(block([along - 5, lateral], [4, 4], 45));
    const crown = block(ON_THE_CLIMB, [14, 8], 45, 40);
    const { verdicts } = planned(shaft, lift, crown);
    expect(verdicts).toMatchObject({ 'too-steep': 1, 'in-the-air': 1, kept: 1 });
    // Control: it is there where the map has nothing else under it.
    expect(planned(lift, crown).verdicts.kept).toBe(2);
  });

  it('keeps the crown where its shaft stands', () => {
    const under = partOf(block(ON_THE_LEVEL, [20, 20], 40));
    const { plans, verdicts } = planned(under, block(ON_THE_LEVEL, [8, 8], 45, 40));
    expect(verdicts).toMatchObject({ kept: 2, 'in-the-air': 0 });
    const [tower, crown] = plans as [FootprintPlan, FootprintPlan];
    expect(crown.base - crown.ground).toBeCloseTo(40, 6);
    expect(footOf(crown)).toBeLessThanOrEqual(topOf(tower));
    expect(crown.on).toBe(tower.own);
    expect(tower.own).toBeDefined();
  });

  it('stands a tower on the ground where only its low podium was dropped, and its crown on it', () => {
    const podium = partOf(block(ON_THE_CLIMB, [60, 15], 7));
    const tower = block(ON_THE_CLIMB, [8, 8], 60, 7);
    const crown = block(ON_THE_CLIMB, [5, 5], 63, 60);
    const { plans, verdicts } = planned(podium, tower, crown);
    expect(verdicts).toMatchObject({ 'too-steep': 1, kept: 2, 'in-the-air': 0 });
    const [stood, top] = plans as [FootprintPlan, FootprintPlan];
    // As any building on the ground is: a plinth into it, and as tall as the map says.
    expect(stood.triangles.plinth.length).toBeGreaterThan(0);
    expect(stood.on).toBeUndefined();
    expect(footOf(stood)).toBeLessThan(stood.ground + 3);
    expect(topOf(stood) - stood.ground).toBeGreaterThan(60);
    expect(top.base - top.ground).toBeCloseTo(60, 6);
    expect(footOf(top)).toBeLessThanOrEqual(topOf(stood));
  });

  it('brings a tower down onto the lower building the map draws under it', () => {
    const { plans } = planned(
      block(ON_THE_LEVEL, [30, 30], 12),
      block(ON_THE_LEVEL, [14, 14], 90, 40),
    );
    const [low, tower] = plans as [FootprintPlan, FootprintPlan];
    expect(tower.on).toBe(low.own);
    expect(footOf(tower)).toBeCloseTo(topOf(low), 3);
    expect(topOf(tower) - tower.ground).toBeCloseTo(90, 3);
    // Its windows are of the wall it has now.
    expect(tower.storeys).toBeGreaterThan(20);
  });

  it('leaves a real overhang as it is mapped, over what stands under it and beside it', () => {
    const [along, lateral] = ON_THE_LEVEL;
    const core = partOf(block(ON_THE_LEVEL, [20, 20], 30));
    const upper = block([along + 2, lateral], [24, 20], 40, 30);
    // Beside the core from 6 m up, with nothing mapped under it.
    const beside = block([along - 12, lateral], [4, 20], 30, 6);
    const { plans, verdicts } = planned(core, upper, beside);
    expect(verdicts.kept).toBe(3);
    expect(plans.map((plan) => Math.round(plan.base - plan.ground))).toEqual([0, 30, 6]);
  });

  it('brings both halves of a tower down where the map has nothing under either — #4871', () => {
    const [along, lateral] = ON_THE_LEVEL;
    const { plans } = planned(
      block([along - 5, lateral], [10, 20], 60, 15),
      block([along + 5, lateral], [10, 20], 60, 15),
    );
    expect(plans).toHaveLength(2);
    for (const plan of plans) expect(footOf(plan)).toBeLessThan(plan.ground + 3);
  });

  it('measures one of many it brings down in a step — #4871', () => {
    const [along, lateral] = ON_THE_LEVEL;
    let reads = 0;
    const buildings = Array.from({ length: 40 }, (_, at): BuildingFeature => {
      const place = [along - 100 + (at % 10) * 20, lateral + Math.floor(at / 10) * 20] as const;
      return {
        ...block(place, [8, 8], 60, 15),
        get heightMetres() {
          reads += 1;
          return 60;
        },
      };
    });
    let longest = 0;
    const steps = footprintPlansSteps({ ...fixture.corridor, buildings }, land, profile, origin);
    for (let done = false; !done;) {
      const before = reads;
      done = steps.next().done === true;
      longest = Math.max(longest, reads - before);
    }
    expect(reads).toBeGreaterThanOrEqual(80);
    expect(longest).toBeLessThan(10);
  });

  it('stands a part on a `min_height` of nought where it always did', () => {
    const [plan] = planned(
      block(ON_THE_LEVEL, [14, 14], 20, 0),
      partOf(block(ON_THE_LEVEL, [8, 8], 12)),
    ).plans;
    expect(plan?.base).toBe(plan?.ground);
    expect(plan?.on).toBeUndefined();
  });
});

/**
 * A street of buildings in parts: a low, wide shaft, a tier over one end of it
 * and a crown on that, each part's middle well away from the others'.
 */
const street = (() => {
  const buildings: BuildingFeature[] = [];
  for (let along = 860; along <= 1_230; along += 45) {
    for (const lateral of [70, 110, 150]) {
      buildings.push(
        block([along + 14, lateral + 8], [5, 5], 48, 42),
        block([along + 11, lateral + 5], [14, 14], 42, 12),
        partOf(block([along, lateral], [36, 26], 12)),
      );
    }
  }
  return mappedBuildingsOf(planned(...buildings).plans);
})();
const RAISED = street.plans.flatMap((plan, index) => (plan.on === undefined ? [] : [index]));
/** The plan each raised one stands on. */
const holders = new Map(street.plans.map(({ own }, index) => [own, index]));
const under = (index: number): number => holders.get(street.plans[index]?.on) ?? -1;

describe('a building mapped in parts, near to — #4861', () => {
  it('is made of parts that stand on each other', () => {
    expect(street.plans).toHaveLength(81);
    expect(RAISED).toHaveLength(54);
    for (const index of RAISED) expect(under(index)).toBeGreaterThanOrEqual(0);
  });

  it('never has a part drawn without the one it stands on, wherever the frame’s room ends', () => {
    let short = 0;
    for (const along of [500, 640, 780, 990]) {
      const { x, z } = drawnRoadPosition(profile, origin, along);
      for (let room = 0; room <= 6_000; room += 37) {
        for (const slots of [2, MAPPED_BUILDING_DRAW_CALLS]) {
          const drawn = new MappedSelection();
          selectMappedBuildings(street, x, z, room, drawn, slots);
          const whole = new Set(drawn.plans.subarray(0, drawn.count));
          const hanging = RAISED.filter((index) => whole.has(index) && !whole.has(under(index)));
          expect(hanging, `${String(along)} m, ${String(room)} triangles`).toEqual([]);
          if (whole.size > 0 && RAISED.some((index) => !whole.has(index))) short += 1;
        }
      }
    }
    expect(short).toBeGreaterThan(100);
  });

  it('is drawn to its crown where there is room', () => {
    const { x, z } = drawnRoadPosition(profile, origin, 900);
    const drawn = new MappedSelection();
    selectMappedBuildings(street, x, z, 1e6, drawn);
    // 36 at the most: twelve whole buildings of three.
    expect(drawn.count).toBe(36);
    const whole = drawn.plans.subarray(0, drawn.count);
    expect(whole.filter((index) => (street.on[index] as number) < 0)).toHaveLength(12);
  });

  it('takes no raised part ahead as a landmark, which would lose it', () => {
    const civic = mappedBuildingsOf(
      street.plans.map((plan) => (plan.on === undefined ? plan : { ...plan, family: 'civic' })),
    );
    const { x, z } = drawnRoadPosition(profile, origin, 900);
    const drawn = (of: typeof street): number[] => {
      const selection = new MappedSelection();
      selectMappedBuildings(of, x, z, 1e6, selection);
      return [...selection.plans.subarray(0, selection.count)];
    };
    expect(drawn(civic)).toEqual(drawn(street));
  });

  it('loses the parts over a plan that a caller leaves out', () => {
    const shaft = street.foot[RAISED[0] as number] as number;
    const without = mappedBuildingsOf(street.plans.filter((_, index) => index !== shaft));
    expect(without.plans).toHaveLength(street.plans.length - 3);
    expect(without.plans.every(({ on }) => on === undefined || on >= 0)).toBe(true);
    // And the same list back where nothing hangs.
    expect(mappedBuildingsOf(street.plans).plans).toBe(street.plans);
  });
});

describe('a building mapped in parts, far off and as it changes over — #4861', () => {
  it('never shows a part more than what it stands on, all the way in', () => {
    const byWall = new Map(
      street.plans.map((plan, index) => [
        plan.triangles.wall.slice(0, 3).map(Math.fround).join(),
        index,
      ]),
    );
    const shapes = new SkylineShapes(() => [1, 1, 1]);
    let whole: ReadonlySet<number> = new Set();
    /** The first vertex of each plan the distance is drawn of, by the plan. */
    const drawnAt = new Map<number, number>();
    const choose = (x: number, z: number): void => {
      shapes.choose(street, whole, x, z, REALISTIC_SKYLINE_TRIANGLES);
      drawnAt.clear();
      for (let vertex = 0; vertex < shapes.vertices; vertex += 1) {
        const plan = byWall.get(shapes.position.slice(vertex * 3, vertex * 3 + 3).join());
        if (plan !== undefined && !drawnAt.has(plan)) drawnAt.set(plan, vertex);
      }
    };
    let shown = 0;
    let changing = 0;
    const hanging: string[] = [];
    // Up to the street from further than any of it is drawn, and into it.
    for (let away = 1_900; away > -60; away -= 1) {
      const [x, z] = besideRoad(profile, origin, 1_050, -away);
      // As the belt does, chosen again every hundred metres, in less room than the street takes.
      if (away % 100 === 0) {
        const drawn = new MappedSelection();
        selectMappedBuildings(street, x, z, 1_500, drawn);
        whole = new Set(drawn.plans.subarray(0, drawn.count));
        choose(x, z);
      } else if (shapes.due(street, x, z)) {
        choose(x, z);
      }
      shapes.ride(x, z);
      const coverOf = (plan: number): number => {
        const vertex = drawnAt.get(plan);
        if (vertex === undefined) return 0;
        const [atX = 0, , atZ = 0, tallness = 0] = shapes.place.subarray(
          vertex * 4,
          vertex * 4 + 4,
        );
        return skylineCover(
          Math.hypot(atX - x, atZ - z),
          Math.abs(tallness),
          shapes.reach,
          shapes.furthest,
          tallness < 0,
          shapes.ridden - (shapes.seed[vertex * 2 + 1] as number),
        );
      };
      for (const index of RAISED) {
        const cover = coverOf(index);
        const holder = under(index);
        if (cover > 0) shown += 1;
        if (cover > 0 && cover < 1) changing += 1;
        // The one under it is there whole, or in the distance at least as much as this one is.
        const stands = whole.has(holder) ? 1 : coverOf(holder);
        const needs = whole.has(index) ? 1 : cover;
        if (stands < needs - 1e-6) hanging.push(`plan ${String(index)} at ${String(away)} m`);
      }
    }
    expect(hanging).toEqual([]);
    expect(shown).toBeGreaterThan(10_000);
    expect(changing).toBeGreaterThan(1_000);
  });
});
