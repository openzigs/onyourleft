// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Traffic lights where the map has signals — #4365. Read from the placement
 * (`traffic-lights.ts`) and from the frame the scene hands the view
 * (`scene.ts` §`sceneFrame`), the path the drawing reads them by; and held to
 * scenery: nothing but the frame and the drawing imports the module.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { SignalFeature, StreetFeature } from '@onyourleft/map-features';

import { forbiddenInTheTree, plantedOver, seamViolations } from './cannot-reach-trainer-testing';
import {
  onSideRoad,
  SIDE_ROAD_STRUCTURE_MARGIN_METRES,
  UNCACHED_SIDE_ROAD_CLEARANCE,
} from './cross-streets';
import { FOOTPRINT_MAX_VERTICES, footprintPlans, mappedTown } from './footprint-buildings';
import {
  buildingBeside,
  cityStreetscapeFixture,
  rectangleBeside,
} from './footprint-fixtures-testing';
import { landClassMask, NO_LAND_CLASS } from './land-class';
import { mappedBuildingsOf, onDriveway } from './mapped-buildings';
import type { SceneFrame } from './port';
import { climbBendRoute } from './road-signs-fixtures-testing';
import { nearestOnDrawnRoad } from './road-grid';
import {
  circuitRoute,
  hillRoute,
  levelHairpinRoute,
  northRoute,
  OUT_AND_BACK_NORTH_METRES,
  outAndBackRoute,
  valleyRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame, type SceneInput } from './scene';
import { NO_MAPPED_TOWN } from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame, type CorridorOrigin } from './terrain';
import {
  nearestTrafficLights,
  NO_TRAFFIC_LIGHTS,
  routeTrafficLights,
  TRAFFIC_LIGHT_FOOTPRINT,
  TRAFFIC_LIGHT_LATERAL_METRES,
  TRAFFIC_LIGHT_MERGE_METRES,
  TRAFFIC_LIGHT_REACH_METRES,
  TRAFFIC_LIGHT_SETBACK_METRES,
  TRAFFIC_LIGHT_STANDING_GAP_METRES,
  TRAFFIC_LIGHTS_PER_FRAME,
  trafficLightsAt,
  trafficLightsClearOf,
  type SignalPost,
  type StandingBesideTheRoad,
} from './traffic-lights';
import { urbanClassMap } from './urban-class';
import { CHANNEL_BANK_METRES, inWater, waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

const SEED = 7;
const ROUTE = northRoute(3_000, () => 10);
const ORIGIN = corridorOrigin(ROUTE);

/** A signal on the drawn road `along` metres in, `across` metres to the rider's right of it. */
function signalAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
  across = 0,
): SignalFeature {
  const here = drawnRoadFrame(profile, origin, along);
  if (here === undefined) throw new Error(`no road at ${String(along)}`);
  return {
    kind: 'traffic_signals',
    x: here.x + here.normalX * across,
    z: here.z + here.normalZ * across,
  };
}

function corridorOf(
  origin: CorridorOrigin,
  signals: readonly SignalFeature[] | undefined,
  streets: readonly StreetFeature[] = [],
): WorldCorridor {
  return {
    routeId: 'traffic-lights-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_500 }],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
    ...(signals === undefined ? {} : { signals }),
  };
}

function lightsOn(
  profile: RouteProfile,
  origin: CorridorOrigin,
  signals: readonly SignalFeature[],
): readonly SignalPost[] {
  return trafficLightsAt(
    profile,
    origin,
    SEED,
    corridorOf(origin, signals),
    0,
    profile.totalDistance,
  );
}

/** Where on the drawn road a light stands beside, and on which side. */
function besideOf(profile: RouteProfile, origin: CorridorOrigin, light: SignalPost) {
  const beside = nearestOnDrawnRoad(profile, origin, light.x, light.z, 20);
  if (beside === undefined) throw new Error('a light far from the road');
  return beside;
}

function frameAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
  extra: Partial<Parameters<typeof sceneFrame>[0]> = {},
) {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    ...extra,
  });
}

describe('a light where the map has a signal near the route — #4365', () => {
  it('stands one light before the signal, behind the kerb on the rider’s right, its lamps facing them', () => {
    const lights = lightsOn(ROUTE, ORIGIN, [signalAt(ROUTE, ORIGIN, 1_000)]);
    expect(lights).toHaveLength(1);
    const light = lights[0] as SignalPost;
    expect(light.along).toBeCloseTo(1_000 - TRAFFIC_LIGHT_SETBACK_METRES, 1);
    const beside = besideOf(ROUTE, ORIGIN, light);
    // Positive is the rider's right (`road-grid.ts` §`NearestOnRoad.lateral`).
    expect(beside.lateral).toBeCloseTo(TRAFFIC_LIGHT_LATERAL_METRES, 2);
    expect(beside.along).toBeCloseTo(light.along, 1);
    // The lamps face `(sin, cos)` of the yaw; the road runs `(normalZ, −normalX)`.
    const road = drawnRoadFrame(ROUTE, ORIGIN, light.along);
    if (road === undefined) throw new Error('no road');
    const facing =
      Math.sin(light.rotation) * road.normalZ + Math.cos(light.rotation) * -road.normalX;
    expect(facing).toBeCloseTo(-1, 6);
  });

  it('counts a signal mapped beside the road, and not one on a street a block away', () => {
    const near = TRAFFIC_LIGHT_REACH_METRES - 2;
    const far = TRAFFIC_LIGHT_REACH_METRES + 8;
    expect(lightsOn(ROUTE, ORIGIN, [signalAt(ROUTE, ORIGIN, 1_000, near)])).toHaveLength(1);
    expect(lightsOn(ROUTE, ORIGIN, [signalAt(ROUTE, ORIGIN, 1_000, -near)])).toHaveLength(1);
    // Both sides: the road grid's cells are wider than the reach, so it is the
    // measure, not the grid, that leaves out a street a block away.
    expect(lightsOn(ROUTE, ORIGIN, [signalAt(ROUTE, ORIGIN, 1_000, far)])).toHaveLength(0);
    expect(lightsOn(ROUTE, ORIGIN, [signalAt(ROUTE, ORIGIN, 1_000, -far)])).toHaveLength(0);
  });

  it('gives a junction mapped with a node on each approach one light, the first', () => {
    const junction = [
      signalAt(ROUTE, ORIGIN, 1_000 - 12),
      signalAt(ROUTE, ORIGIN, 1_000 + 12),
      signalAt(ROUTE, ORIGIN, 1_000, 10),
      signalAt(ROUTE, ORIGIN, 1_000, -10),
    ];
    const lights = lightsOn(ROUTE, ORIGIN, junction);
    expect(lights).toHaveLength(1);
    expect(lights[0]?.along).toBeCloseTo(1_000 - 12 - TRAFFIC_LIGHT_SETBACK_METRES, 1);
    // Control: two junctions further apart than the merge are two lights.
    const two = lightsOn(ROUTE, ORIGIN, [
      signalAt(ROUTE, ORIGIN, 1_000),
      signalAt(ROUTE, ORIGIN, 1_000 + TRAFFIC_LIGHT_MERGE_METRES + 5),
    ]);
    expect(two).toHaveLength(2);
  });

  it('gives each pass of an out-and-back its own light, each on that pass’s right', () => {
    const profile = outAndBackRoute();
    const origin = corridorOrigin(profile);
    const lights = lightsOn(profile, origin, [signalAt(profile, origin, 600)]);
    expect(lights).toHaveLength(2);
    const [out, back] = lights as [SignalPost, SignalPost];
    expect(out.along).toBeLessThan(OUT_AND_BACK_NORTH_METRES);
    expect(back.along).toBeGreaterThan(OUT_AND_BACK_NORTH_METRES);
    // Each on the right of the rider who rides at it: so on opposite sides of the line.
    for (const light of lights) {
      const road = drawnRoadFrame(profile, origin, light.along);
      if (road === undefined) throw new Error('no road');
      const across = (light.x - road.x) * road.normalX + (light.z - road.z) * road.normalZ;
      expect(across).toBeCloseTo(TRAFFIC_LIGHT_LATERAL_METRES, 1);
    }
    expect(Math.hypot(out.x - back.x, out.z - back.z)).toBeGreaterThan(
      2 * TRAFFIC_LIGHT_LATERAL_METRES - 1,
    );
  });

  it('stands none where its pole would be on another stretch of the road, as at a tight hairpin', () => {
    // Legs 6 m apart: a light on the inside of either stands on the other's carriageway.
    const tight = levelHairpinRoute(3, 500);
    const tightOrigin = corridorOrigin(tight);
    expect(lightsOn(tight, tightOrigin, [signalAt(tight, tightOrigin, 200)])).toHaveLength(0);
    // Control: legs 80 m apart, the same signal is one light.
    const wide = levelHairpinRoute(40, 500);
    const wideOrigin = corridorOrigin(wide);
    expect(lightsOn(wide, wideOrigin, [signalAt(wide, wideOrigin, 200)])).toHaveLength(1);
  });

  it('stands none before the start of a line, and carries a loop’s round every lap', () => {
    expect(lightsOn(ROUTE, ORIGIN, [signalAt(ROUTE, ORIGIN, 4)])).toHaveLength(0);
    const loop = circuitRoute(400);
    const origin = corridorOrigin(loop);
    const total = loop.totalDistance as number;
    const signals = [signalAt(loop, origin, 4)];
    // Just past the line, on a loop: its light is the lap's end, just before the line.
    expect(routeTrafficLights(loop, origin, signals)).toHaveLength(1);
    const twoLaps = trafficLightsAt(loop, origin, SEED, corridorOf(origin, signals), 0, 2 * total);
    expect(twoLaps).toHaveLength(2);
    expect((twoLaps[1] as SignalPost).along - (twoLaps[0] as SignalPost).along).toBeCloseTo(
      total,
      6,
    );
  });

  it('stands none in a stream’s channel, and one a channel away', () => {
    const valley = valleyRoute();
    const valleyOrigin = corridorOrigin(valley);
    const stream = waterways(valley, scatterSeed(valley), NO_LAND_CLASS).crossings[0];
    if (stream === undefined) throw new Error('the valley fixture has no stream');
    const at = (along: number) =>
      trafficLightsAt(
        valley,
        valleyOrigin,
        scatterSeed(valley),
        corridorOf(valleyOrigin, [signalAt(valley, valleyOrigin, along)]),
        0,
        valley.totalDistance,
      );
    // The signal's light stands on the stream's own distance: in its channel.
    const inChannel = stream.distance + TRAFFIC_LIGHT_SETBACK_METRES;
    expect(
      inWater(
        waterways(valley, scatterSeed(valley), NO_LAND_CLASS),
        valley,
        stream.distance,
        TRAFFIC_LIGHT_LATERAL_METRES,
      ),
    ).toBe(true);
    expect(at(inChannel)).toHaveLength(0);
    // Control: the same signal a channel and a bank further up the road is one light.
    expect(at(inChannel + CHANNEL_BANK_METRES + 20)).toHaveLength(1);
  });

  it('merges across a loop’s line, so two signals a few metres either side of it are one light', () => {
    const loop = circuitRoute(400);
    const origin = corridorOrigin(loop);
    const total = loop.totalDistance as number;
    // The lights stand 20 m (< the merge) apart, one just either side of the line.
    const apart = TRAFFIC_LIGHT_MERGE_METRES - 10;
    const signals = [
      signalAt(loop, origin, TRAFFIC_LIGHT_SETBACK_METRES + 5),
      signalAt(loop, origin, total - (apart - TRAFFIC_LIGHT_SETBACK_METRES - 5)),
    ];
    expect(routeTrafficLights(loop, origin, signals)).toHaveLength(1);
    // Control: more than the merge apart across the line, they are two.
    const far = [
      signalAt(loop, origin, TRAFFIC_LIGHT_SETBACK_METRES + 5),
      signalAt(loop, origin, total - (TRAFFIC_LIGHT_MERGE_METRES + 10)),
    ];
    expect(routeTrafficLights(loop, origin, far)).toHaveLength(2);
  });

  it('stands none where the corridor has no signal, or carries none at all', () => {
    expect(trafficLightsAt(ROUTE, ORIGIN, SEED, corridorOf(ORIGIN, undefined), 0, 3_000)).toBe(
      NO_TRAFFIC_LIGHTS,
    );
    expect(trafficLightsAt(ROUTE, ORIGIN, SEED, corridorOf(ORIGIN, []), 0, 3_000)).toBe(
      NO_TRAFFIC_LIGHTS,
    );
  });

  it('hands a frame at most its belt’s room, the nearest the rider', () => {
    const signals = Array.from({ length: TRAFFIC_LIGHTS_PER_FRAME + 6 }, (_, k) =>
      signalAt(ROUTE, ORIGIN, 200 + k * 50),
    );
    const all = lightsOn(ROUTE, ORIGIN, signals);
    expect(all).toHaveLength(TRAFFIC_LIGHTS_PER_FRAME + 6);
    const rider = 1_400;
    const kept = nearestTrafficLights(all, rider);
    expect(kept).toHaveLength(TRAFFIC_LIGHTS_PER_FRAME);
    const furthestKept = Math.max(...kept.map((light) => Math.abs(light.along - rider)));
    const dropped = all.filter((light) => !kept.includes(light));
    for (const light of dropped) {
      expect(Math.abs(light.along - rider)).toBeGreaterThanOrEqual(furthestKept);
    }
    // In order along the road.
    expect(kept.map((light) => light.along)).toStrictEqual(
      [...kept].map((light) => light.along).sort((a, b) => a - b),
    );
  });
});

describe('the frame carries the lights to the drawing — #4365', () => {
  const SIGNAL_ALONG = 1_000;
  const LIGHT_ALONG = SIGNAL_ALONG - TRAFFIC_LIGHT_SETBACK_METRES;

  /** A minor street leaving the route to the right at `along`. */
  function rightTurn(along: number): StreetFeature {
    const here = drawnRoadFrame(ROUTE, ORIGIN, along);
    if (here === undefined) throw new Error(`no road at ${String(along)}`);
    return {
      kind: 'minor_road',
      kindDetail: 'residential',
      grade: 'ground',
      line: Float32Array.from([
        here.x,
        here.z,
        here.x + here.normalX * 120,
        here.z + here.normalZ * 120,
      ]),
    };
  }

  it('hands the view the light in reach, and none on a ride with no map', () => {
    const corridor = corridorOf(ORIGIN, [signalAt(ROUTE, ORIGIN, SIGNAL_ALONG)]);
    const frame = frameAt(ROUTE, ORIGIN, LIGHT_ALONG - 60, { worldCorridor: corridor });
    expect(frame.signalPosts).toHaveLength(1);
    expect(frame.signalPosts?.[0]?.along).toBeCloseTo(LIGHT_ALONG, 1);
    expect(frameAt(ROUTE, ORIGIN, LIGHT_ALONG - 60).signalPosts).toBeUndefined();
    // Far up the road, out of the frame's reach, there is none.
    const beyond = frameAt(ROUTE, ORIGIN, 2_800, { worldCorridor: corridor });
    expect(beyond.signalPosts).toHaveLength(0);
  });

  it('drops the light that stands on a mapped building’s driveway, and keeps the rest', () => {
    const profile = ROUTE;
    const buildings = Array.from({ length: 10 }, (_, k) =>
      buildingBeside(profile, ORIGIN, [rectangleBeside(1_000 + k * 30, 14, 13, 8)], 6),
    );
    const corridor: WorldCorridor = { ...corridorOf(ORIGIN, []), buildings };
    const mapped = mappedBuildingsOf(
      footprintPlans(corridor, landClassMask(corridor), profile, ORIGIN).plans,
    );
    // A light every metre along the street, on the signals' own line.
    const posts: SignalPost[] = [];
    for (let along = 1_000; along < 1_300; along += 1) {
      const road = drawnRoadFrame(profile, ORIGIN, along);
      if (road === undefined) throw new Error('no road');
      posts.push({
        along,
        x: road.x + road.normalX * TRAFFIC_LIGHT_LATERAL_METRES,
        z: road.z + road.normalZ * TRAFFIC_LIGHT_LATERAL_METRES,
        y: 0,
        rotation: Math.atan2(-road.normalZ, road.normalX),
      });
    }
    const onOne = posts.filter((post) =>
      onDriveway(mapped, post, TRAFFIC_LIGHT_FOOTPRINT, SIDE_ROAD_STRUCTURE_MARGIN_METRES),
    );
    // Non-vacuity: some stand on a driveway and some do not.
    expect(onOne.length).toBeGreaterThan(0);
    expect(onOne.length).toBeLessThan(posts.length);
    const kept = trafficLightsClearOf([...posts], [], UNCACHED_SIDE_ROAD_CLEARANCE, mapped);
    expect(kept).toStrictEqual(posts.filter((post) => !onOne.includes(post)));
    // No buildings, none dropped.
    expect(trafficLightsClearOf(posts, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined)).toBe(posts);
  });

  it('drops the light a side road leaves from, and keeps it where none does', () => {
    const signal = signalAt(ROUTE, ORIGIN, SIGNAL_ALONG);
    const clear = frameAt(ROUTE, ORIGIN, LIGHT_ALONG - 40, {
      worldCorridor: corridorOf(ORIGIN, [signal], [rightTurn(SIGNAL_ALONG + 40)]),
    });
    expect(clear.signalPosts).toHaveLength(1);
    const blocked = frameAt(ROUTE, ORIGIN, LIGHT_ALONG - 40, {
      worldCorridor: corridorOf(ORIGIN, [signal], [rightTurn(LIGHT_ALONG)]),
    });
    expect(blocked.sideRoads.some((road) => road.junction.source === 'mapped')).toBe(true);
    expect(blocked.signalPosts).toHaveLength(0);
    // And every light a frame does carry is off every side road in it.
    for (const light of clear.signalPosts ?? []) {
      expect(
        onSideRoad(
          clear.sideRoads,
          light,
          TRAFFIC_LIGHT_FOOTPRINT,
          SIDE_ROAD_STRUCTURE_MARGIN_METRES,
        ),
      ).toBe(false);
    }
  });
});

describe('a light stands clear of what else is beside the road — #4369’s review', () => {
  const LIGHT: SignalPost = { x: 0, y: 0, z: 0, rotation: 0, along: 100 };
  const at = (x: number, z: number) => ({ x, y: 0, z, rotation: 0 });

  /** Each kind, once where it crowds the light and once just clear of it. */
  const cases: readonly {
    name: string;
    crowds: StandingBesideTheRoad;
    clear: StandingBesideTheRoad;
  }[] = [
    {
      // A plate 1.2 m wide, square to the road: its edge, not its post, is 0.6 m off.
      name: 'a road sign',
      crowds: { signs: [{ ...at(1.2, 0), kind: 'climb', face: 'right', along: 100, side: 1 }] },
      clear: { signs: [{ ...at(2, 0), kind: 'climb', face: 'right', along: 100, side: 1 }] },
    },
    {
      name: 'a bollard on a village pavement',
      crowds: { streets: [{ furniture: [{ ...at(0.5, 0), kind: 'bollard' }] }] },
      clear: { streets: [{ furniture: [{ ...at(1.5, 0), kind: 'bollard' }] }] },
    },
    {
      name: 'a marker post',
      crowds: { markerPosts: [{ ...at(0, 0.5), kind: 'post' }] },
      clear: { markerPosts: [{ ...at(0, 1.5), kind: 'post' }] },
    },
    {
      name: 'a scenery tree',
      crowds: { scatter: [{ ...at(-0.5, 0.5), kind: 'deciduous' }] },
      clear: { scatter: [{ ...at(-1.5, 0), kind: 'deciduous' }] },
    },
    {
      // An 8 m rail piece whose middle is 4 m off: its end passes half a metre from the pole.
      name: 'a guard rail',
      crowds: { guardRails: [{ ...rail(4, 0.5) }] },
      clear: { guardRails: [{ ...rail(4, 1.2) }] },
    },
    {
      // A rail 0.6 m wide: its face, not its line, 0.9 m from the pole, then 1.1 m.
      name: 'a wide guard rail',
      crowds: { guardRails: [{ ...rail(4, 1.2), width: 0.6 }] },
      clear: { guardRails: [{ ...rail(4, 1.4), width: 0.6 }] },
    },
    {
      // An 8 m piece running square to the road, its middle 4.5 m off: its end
      // is 0.5 m from the pole, then 1.2 m, while its middle is never within reach.
      name: 'the end of a fence that runs up to the light',
      crowds: { scatter: [{ ...at(0, 4.5), kind: 'fence', scale: 1, variant: 0 }] },
      clear: { scatter: [{ ...at(0, 5.2), kind: 'fence', scale: 1, variant: 0 }] },
    },
    {
      // A house 9 m square: its wall 0.5 m from the pole, then 1.2 m.
      name: 'the wall of a scenery house',
      crowds: { scatter: [{ ...at(0, 5), kind: 'building', scale: 1, variant: 0 }] },
      clear: { scatter: [{ ...at(0, 5.7), kind: 'building', scale: 1, variant: 0 }] },
    },
    {
      // Nose along +z: its back bumper 0.75 m from the pole, then 1.25 m.
      name: 'a parked car',
      crowds: { parkedCars: [{ x: 0, y: 0, z: 3, heading: 0 }] },
      clear: { parkedCars: [{ x: 0, y: 0, z: 3.5, heading: 0 }] },
    },
    {
      // The same car turned across: its side is 2 m from the pole.
      name: 'a parked car turned across the light',
      crowds: { parkedCars: [{ x: 0, y: 0, z: 1.9, heading: Math.PI / 2 }] },
      clear: { parkedCars: [{ x: 0, y: 0, z: 3, heading: Math.PI / 2 }] },
    },
  ] as unknown as readonly {
    name: string;
    crowds: StandingBesideTheRoad;
    clear: StandingBesideTheRoad;
  }[];

  function rail(x: number, z: number) {
    return { x, y: 0, z, axisX: 1, axisY: 0, axisZ: 0, length: 8, width: 0.1, height: 0.3 };
  }

  it.each(cases)('drops the light inside $name, and keeps it a step away', ({ crowds, clear }) => {
    const lights = [LIGHT];
    expect(
      trafficLightsClearOf(lights, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, crowds),
    ).toEqual([]);
    expect(trafficLightsClearOf(lights, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, clear)).toBe(
      lights,
    );
  });

  describe('on a road at 45°, a fence turned by its rotation — #4379', () => {
    // Every case above runs along an axis, where a footprint turned one way
    // and the other are the same shape. Here the road heads along (sin, cos)
    // of 45°, and a fence's 8 m runs along (sin, cos) of its own rotation, as
    // `settlements.ts` stands its pieces: square to this road is a rotation
    // of 135°, along it 45°. Turned the wrong way, each fence lies where the
    // other does.
    const DIAGONAL: SignalPost = { ...LIGHT, rotation: Math.PI / 4 };
    /** Square to the road, to its right: `metres` out along (sin, cos) of 135°. */
    const out = (metres: number) => ({ x: metres * Math.SQRT1_2, z: -metres * Math.SQRT1_2 });
    const fence = (metres: number, rotation: number): StandingBesideTheRoad =>
      ({
        scatter: [{ ...out(metres), y: 0, rotation, kind: 'fence', scale: 1, variant: 0 }],
      }) as unknown as StandingBesideTheRoad;
    const SQUARE = (3 * Math.PI) / 4;
    const ALONG = Math.PI / 4;
    const kept = (beside: StandingBesideTheRoad): boolean =>
      trafficLightsClearOf([DIAGONAL], [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, beside)
        .length === 1;

    it('drops the light at the end of a fence square to the road, and keeps it a step away', () => {
      // Its middle 4.5 m out: its end 0.5 m from the pole, then 1.2 m.
      expect(kept(fence(4.5, SQUARE))).toBe(false);
      expect(kept(fence(5.2, SQUARE))).toBe(true);
    });

    it('keeps the light beside a fence along the road, and drops it a step closer', () => {
      // Its line 2 m from the pole, 1.9 m from its face; then 0.9 m.
      expect(kept(fence(2, ALONG))).toBe(true);
      expect(kept(fence(1, ALONG))).toBe(false);
    });
  });

  it('holds the pole a metre from anything', () => {
    expect(TRAFFIC_LIGHT_STANDING_GAP_METRES).toBe(1);
  });

  it('given the rider, keeps the nearest clear lights a frame carries, as capping the whole answer would', () => {
    const signals = Array.from({ length: TRAFFIC_LIGHTS_PER_FRAME + 8 }, (_, k) =>
      signalAt(ROUTE, ORIGIN, 200 + k * 50),
    );
    const all = lightsOn(ROUTE, ORIGIN, signals);
    expect(all).toHaveLength(TRAFFIC_LIGHTS_PER_FRAME + 8);
    const rider = 1_000;
    // A marker post on every fourth light's pole: more lights left clear than a frame carries.
    const beside: StandingBesideTheRoad = {
      markerPosts: all
        .filter((_, k) => k % 4 === 0)
        .map((light) => ({ ...light, kind: 'post', scale: 1, variant: 0 })),
    };
    const whole = nearestTrafficLights(
      trafficLightsClearOf(all, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, beside),
      rider,
    );
    // Non-vacuity: the cap bites, and posts stand among the lights it keeps.
    expect(whole).toHaveLength(TRAFFIC_LIGHTS_PER_FRAME);
    const nearestSixteen = nearestTrafficLights(all, rider);
    expect(nearestSixteen.some((light) => !whole.includes(light))).toBe(true);
    expect(
      trafficLightsClearOf(all, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, beside, rider),
    ).toStrictEqual(whole);
    // At or under the cap, the same as without the rider.
    const few = all.slice(0, TRAFFIC_LIGHTS_PER_FRAME);
    expect(
      trafficLightsClearOf(few, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, beside, rider),
    ).toStrictEqual(trafficLightsClearOf(few, [], UNCACHED_SIDE_ROAD_CLEARANCE, undefined, beside));
  });

  it('drops, in a frame, the light that would stand at a marker post, and keeps one between posts', () => {
    const probe = frameAt(ROUTE, ORIGIN, 900, { worldCorridor: corridorOf(ORIGIN, []) });
    // A post on the rider's right, well inside the frame's road.
    const post = (probe.markerPosts ?? [])
      .map((item) => ({ item, beside: nearestOnDrawnRoad(ROUTE, ORIGIN, item.x, item.z, 20) }))
      .find(
        ({ beside }) =>
          beside !== undefined && beside.lateral > 0 && beside.along > 950 && beside.along < 1_100,
      );
    if (post?.beside === undefined) throw new Error('no marker post on the right ahead');
    const lightAlong = post.beside.along;
    const crowded = frameAt(ROUTE, ORIGIN, 900, {
      worldCorridor: corridorOf(ORIGIN, [
        signalAt(ROUTE, ORIGIN, lightAlong + TRAFFIC_LIGHT_SETBACK_METRES),
      ]),
    });
    // Non-vacuity: the post is still drawn in the frame that carries the signal.
    expect(crowded.markerPosts).toContainEqual(post.item);
    expect(crowded.signalPosts).toHaveLength(0);
    const between = frameAt(ROUTE, ORIGIN, 900, {
      worldCorridor: corridorOf(ORIGIN, [
        signalAt(ROUTE, ORIGIN, lightAlong + 12 + TRAFFIC_LIGHT_SETBACK_METRES),
      ]),
    });
    expect(between.signalPosts).toHaveLength(1);
    for (const light of between.signalPosts ?? []) {
      for (const item of between.markerPosts ?? []) {
        expect(Math.hypot(light.x - item.x, light.z - item.z)).toBeGreaterThanOrEqual(
          TRAFFIC_LIGHT_STANDING_GAP_METRES,
        );
      }
    }
  });
});

describe('a frame hands the lights everything else it stands beside the road — #4369’s review', () => {
  type Kind = keyof StandingBesideTheRoad;
  const KINDS: readonly Kind[] = [
    'signs',
    'streets',
    'markerPosts',
    'guardRails',
    'parkedCars',
    'scatter',
  ];

  /** Each kind as the frame hands it the view: what the lights must stand clear of. */
  function besideOf(frame: SceneFrame, kind: Kind): StandingBesideTheRoad {
    switch (kind) {
      case 'signs':
        return { signs: frame.signs };
      case 'streets':
        return { streets: frame.streets };
      case 'markerPosts':
        return { markerPosts: frame.markerPosts };
      case 'guardRails':
        return { guardRails: frame.guardRails };
      case 'parkedCars':
        return { parkedCars: frame.parkedCars?.cars };
      case 'scatter':
        return { scatter: frame.scatter };
    }
  }

  /** Every kind of thing `frame` draws that `light` would stand inside. */
  function crowdedBy(frame: SceneFrame, light: SignalPost): Kind[] {
    return KINDS.filter(
      (kind) =>
        trafficLightsClearOf(
          [light],
          [],
          UNCACHED_SIDE_ROAD_CLEARANCE,
          undefined,
          besideOf(frame, kind),
        ).length === 0,
    );
  }

  /** A ride a frame is taken on: its route, its map less signals, and the rider's place. */
  interface Ride {
    readonly profile: RouteProfile;
    readonly origin: CorridorOrigin;
    readonly corridor: WorldCorridor;
    readonly input: Partial<SceneInput>;
    readonly rider: number;
  }

  function frameOn(ride: Ride, signalAlongs: readonly number[]): SceneFrame {
    const start = atStartLine(ride.profile);
    return sceneFrame({
      profile: ride.profile,
      origin: ride.origin,
      state: { ...start, ride: { ...start.ride, distance: metres(ride.rider) } },
      ...ride.input,
      worldCorridor: {
        ...ride.corridor,
        signals: signalAlongs.map((along) => signalAt(ride.profile, ride.origin, along)),
      },
    });
  }

  /** Where a light stands, `along` the road: behind the kerb on the rider's right. */
  function lightAt(ride: Ride, along: number): SignalPost {
    const road = drawnRoadFrame(ride.profile, ride.origin, along);
    if (road === undefined) throw new Error('no road');
    return {
      along,
      x: road.x + road.normalX * TRAFFIC_LIGHT_LATERAL_METRES,
      z: road.z + road.normalZ * TRAFFIC_LIGHT_LATERAL_METRES,
      y: 0,
      rotation: Math.atan2(-road.normalZ, road.normalX),
    };
  }

  /** Whether `light` stands off every side road and driveway `frame` has. */
  function offTheirSurfaces(ride: Ride, frame: SceneFrame, light: SignalPost): boolean {
    return (
      trafficLightsClearOf(
        [light],
        frame.sideRoads,
        UNCACHED_SIDE_ROAD_CLEARANCE,
        ride.input.mappedBuildings,
      ).length === 1
    );
  }

  /**
   * The first place in the frame's road ahead where a light would stand inside
   * something of `kind` alone, and the first after it where it would stand
   * clear of everything: the probe frame, with no signal, says.
   */
  function placesFor(ride: Ride, kind: Kind): { crowded: number; clear: number } {
    const probe = frameOn(ride, []);
    const ends = probe.corridor.centre;
    const to = Math.min(ride.rider + 250, (ends[ends.length - 1] as { along: number }).along - 20);
    let crowded: number | undefined;
    for (let along = ride.rider + 15; along < to; along += 1) {
      const light = lightAt(ride, along);
      if (!offTheirSurfaces(ride, probe, light)) continue;
      const kinds = crowdedBy(probe, light);
      if (crowded === undefined) {
        if (kinds.length === 1 && kinds[0] === kind) crowded = along;
      } else if (kinds.length === 0 && along - crowded >= 3) {
        return { crowded, clear: along };
      }
    }
    throw new Error(
      `no light inside ${kind} alone, and then clear, ahead of ${String(ride.rider)} m`,
    );
  }

  function pressed(fixture: {
    readonly profile: RouteProfile;
    readonly origin: CorridorOrigin;
    readonly corridor: WorldCorridor;
  }): Omit<Ride, 'rider'> {
    const land = landClassMask(fixture.corridor);
    const urban = urbanClassMap(fixture.corridor, land, fixture.profile);
    const { plans } = footprintPlans(
      fixture.corridor,
      land,
      fixture.profile,
      fixture.origin,
      FOOTPRINT_MAX_VERTICES,
      urban,
    );
    return {
      ...fixture,
      input: {
        landClass: land,
        mappedBuildings: mappedBuildingsOf(plans),
        mappedTown: mappedTown(fixture.corridor, plans, urban),
        parkedCars: true,
      },
    };
  }

  function plainRide(profile: RouteProfile, rider: number): Ride {
    const origin = corridorOrigin(profile);
    return { profile, origin, corridor: corridorOf(origin, []), input: {}, rider };
  }

  /**
   * A chain-link piece running square to the road at 1 020 m, as a mapped
   * ground's side fence runs up to the verge: its middle 8.2 m out, its end
   * 4.2 m out, where `settlements.ts` §`structuresAt` keeps it. Nothing the
   * fixtures' scenery places stands nearer the road than 4.85 m, so nothing
   * else of it ever comes within a metre of a light 3.85 m out.
   */
  function fencedRide(): Ride {
    const ride = plainRide(ROUTE, 900);
    const road = drawnRoadFrame(ROUTE, ORIGIN, 1_020);
    if (road === undefined) throw new Error('no road');
    const out = 8.2;
    const fence = {
      kind: 'fence' as const,
      x: road.x + road.normalX * out,
      y: 0,
      z: road.z + road.normalZ * out,
      // Its length along its own +z, `(sin, cos)` of its yaw: square to the road.
      rotation: Math.atan2(road.normalX, road.normalZ),
      scale: 1,
      variant: 0,
    };
    return {
      ...ride,
      input: {
        mappedTown: { ...NO_MAPPED_TOWN, chainLinkAt: () => [{ item: fence, along: 1_020 }] },
      },
    };
  }

  const rides: readonly (readonly [Kind, string, () => Ride])[] = [
    ['signs', 'a road sign before a climb’s bend', () => plainRide(climbBendRoute(), 300)],
    [
      'streets',
      'a city centre’s street furniture',
      () => ({ ...pressed(cityStreetscapeFixture()), rider: 1_798 }),
    ],
    ['guardRails', 'a guard rail up a climb', () => plainRide(hillRoute(), 600)],
    ['scatter', 'a fence’s end, by its footprint and not its middle', fencedRide],
  ];

  it.each(rides)(
    'drops, in a frame, the light that would stand inside %s (%s), and keeps one clear of it',
    (kind, _, rideOf) => {
      const ride = rideOf();
      const { crowded, clear } = placesFor(ride, kind);
      const inside = frameOn(ride, [crowded + TRAFFIC_LIGHT_SETBACK_METRES]);
      const unfiltered = trafficLightsAt(
        ride.profile,
        ride.origin,
        scatterSeed(ride.profile),
        {
          ...ride.corridor,
          signals: [signalAt(ride.profile, ride.origin, crowded + TRAFFIC_LIGHT_SETBACK_METRES)],
        },
        0,
        ride.profile.totalDistance,
        ride.input.landClass ?? NO_LAND_CLASS,
      );
      // Non-vacuity: the light was built, and what it stands inside is drawn in
      // the very frame that drops it, and is of this kind alone.
      expect(unfiltered).toHaveLength(1);
      const light = unfiltered[0] as SignalPost;
      expect(light.along).toBeCloseTo(crowded, 0);
      expect(crowdedBy(inside, light)).toStrictEqual([kind]);
      expect(offTheirSurfaces(ride, inside, light)).toBe(true);
      expect(inside.signalPosts).toStrictEqual([]);
      // The control, a few metres on: built, and kept.
      const beyond = frameOn(ride, [clear + TRAFFIC_LIGHT_SETBACK_METRES]);
      expect(beyond.signalPosts).toHaveLength(1);
      expect(crowdedBy(beyond, beyond.signalPosts?.[0] as SignalPost)).toStrictEqual([]);
    },
  );
});

/** The module, by its repository path, as `cannot-reach-trainer-testing.ts` reads one. */
const TRAFFIC_LIGHTS_MODULE = 'apps/web/src/game/traffic-lights.ts';

/**
 * Every way a module's text names the traffic-lights module, each `true` when
 * it is a type alone (erased): an `import` or `export … from` of any shape — a
 * named list, a namespace, a default — and a dynamic `import()`.
 */
function importsOfTrafficLights(text: string): boolean[] {
  const specifier = String.raw`'(?:[^'\n]*/)?traffic-lights(?:\.[jt]s)?'`;
  const statics = text.matchAll(
    new RegExp(String.raw`\b(?:import|export)(\s+type)?\s[^;'"]*?\bfrom\s+${specifier}`, 'g'),
  );
  const sideEffects = text.matchAll(new RegExp(String.raw`\bimport\s+${specifier}`, 'g'));
  const dynamics = text.matchAll(new RegExp(String.raw`\bimport\(\s*${specifier}\s*\)`, 'g'));
  return [
    ...[...statics].map((match) => match[1] !== undefined),
    ...[...sideEffects].map(() => false),
    ...[...dynamics].map(() => false),
  ];
}

describe('traffic lights are scenery only — #4365', () => {
  it('has no static import chain to a trainer module', () => {
    expect(seamViolations([TRAFFIC_LIGHTS_MODULE], forbiddenInTheTree())).toEqual([]);
    // The control: a planted import of the gradient writer is caught.
    const planted = plantedOver({
      [TRAFFIC_LIGHTS_MODULE]:
        "import { createGradientSession } from './gradient';\nvoid createGradientSession;\n",
    });
    expect(seamViolations([TRAFFIC_LIGHTS_MODULE], forbiddenInTheTree(), planted)).not.toEqual([]);
  });

  it('finds every shape of import of the module, and no other module', () => {
    expect(importsOfTrafficLights("import { trafficLightsAt } from './traffic-lights';")).toEqual([
      false,
    ]);
    expect(importsOfTrafficLights("import type { SignalPost } from './traffic-lights';")).toEqual([
      true,
    ]);
    expect(importsOfTrafficLights("import * as lights from './traffic-lights';")).toEqual([false]);
    expect(
      importsOfTrafficLights("import {\n  trafficLightsAt,\n} from '../game/traffic-lights';"),
    ).toEqual([false]);
    expect(importsOfTrafficLights("export { trafficLightsAt } from './traffic-lights';")).toEqual([
      false,
    ]);
    expect(importsOfTrafficLights("export * from './traffic-lights.js';")).toEqual([false]);
    expect(importsOfTrafficLights("export type { SignalPost } from './traffic-lights';")).toEqual([
      true,
    ]);
    expect(importsOfTrafficLights("const l = await import('./traffic-lights');")).toEqual([false]);
    expect(importsOfTrafficLights("import './traffic-lights';")).toEqual([false]);
    // Not another module whose name starts the same.
    expect(importsOfTrafficLights("import { a } from './traffic-lights-belt';")).toEqual([]);
    expect(importsOfTrafficLights("import { a } from './no-traffic-lights';")).toEqual([]);
  });

  it('is read by the frame and the drawing alone: no simulation, trainer, score or announcer code imports it', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const importers: { path: string; typeOnly: boolean }[] = [];
    const walk = (directory: string, prefix: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = `${directory}/${entry.name}`;
        if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`);
        else if (/\.tsx?$/.test(entry.name) && !/(\.test|-testing)\.tsx?$/.test(entry.name)) {
          const imports = importsOfTrafficLights(readFileSync(path, 'utf8'));
          if (imports.length > 0) {
            importers.push({
              path: `${prefix}${entry.name}`,
              typeOnly: imports.every((typeOnly) => typeOnly),
            });
          }
        }
      }
    };
    walk(src, '');
    expect(importers.sort((a, b) => a.path.localeCompare(b.path))).toStrictEqual([
      // The frame's contract names the type alone, which is erased.
      { path: 'game/port.ts', typeOnly: true },
      { path: 'game/scene.ts', typeOnly: false },
      { path: 'game/three-renderer.ts', typeOnly: false },
    ]);
  });
});
