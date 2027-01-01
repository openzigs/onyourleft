// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  type RouteProfile,
  routeProfile,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { billboardsAt } from './billboards';
import { courseDressingAt } from './course-dressing';
import {
  americanDivider,
  americanFields,
  inNorthAmerica,
  NEW_ENGLAND_FARMS_TOP_METRES,
  STONE_WALL_SHARE,
} from './field-boundaries';
import { type LandClass, type LandClassMask, NO_LAND_CLASS } from './land-class';
import { loadBuiltInPresets } from './presets/presets';
import { wallsClearOfRails } from './roadside-safety';
import type { ScatterItem, StructureKind } from './scatter';
import { sceneFrame } from './scene';
import { BOUNDARY_KINDS, roadsidePiece, structuresAt } from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, type RoadCorridor } from './terrain';

/** Connecticut, Tennessee, Arizona and the south of England. */
const CONNECTICUT = [41.8, -72.3] as const;
const TENNESSEE = [35.9, -87] as const;
const ARIZONA = [32.3, -110.7] as const;
const ENGLAND = [51.5, -0.12] as const;

/** Five kilometres due north from a place, `elevation` metres up. */
function roadAt(
  [latitude, longitude]: readonly [number, number],
  elevation: (along: number) => number,
): RouteProfile {
  return routeProfile(
    Array.from({ length: 501 }, (_, at) => ({
      position: geographicPosition(
        degreesLatitude(latitude + (at * 10) / 111_195),
        degreesLongitude(longitude),
      ),
      elevation: altitudeMetres(elevation(at * 10)),
    })),
    { loop: false },
  );
}

/** Every boundary that stands along it, on land that is all one class. */
function standing(profile: RouteProfile, land?: LandClass, every = false): readonly ScatterItem[] {
  const mask =
    land === undefined
      ? undefined
      : ({ ...NO_LAND_CLASS, classAt: () => land, covered: () => true } as LandClassMask);
  return structuresAt(
    profile,
    corridorOrigin(profile),
    7,
    0,
    5_000,
    { maxItems: 100_000, riderMetres: 0, ...(every ? { everyBoundary: true } : {}) },
    undefined,
    mask,
  ).filter(({ kind }) => BOUNDARY_KINDS.has(kind as StructureKind));
}

/** How many of each. */
function boundariesAlong(profile: RouteProfile, land?: LandClass): Partial<Record<string, number>> {
  const counts: Partial<Record<string, number>> = {};
  for (const { kind } of standing(profile, land)) counts[kind] = (counts[kind] ?? 0) + 1;
  return counts;
}

const flat = (): number => 60;
const climbing = (along: number): number => 60 + along * 0.05;

describe('what divides the fields, by where they are — #5242', () => {
  it('fences them in North America, with a third walled in New England', () => {
    const tennessee = boundariesAlong(roadAt(TENNESSEE, flat));
    expect(Object.keys(tennessee)).toEqual(['fence']);
    expect(tennessee['fence']).toBeGreaterThan(200);
    const connecticut = boundariesAlong(roadAt(CONNECTICUT, flat));
    expect(Object.keys(connecticut).sort()).toEqual(['fence', 'wall']);
    expect(americanDivider(...CONNECTICUT, STONE_WALL_SHARE - 0.01)).toBe('wall');
    expect(americanDivider(...CONNECTICUT, STONE_WALL_SHARE)).toBe('fence');
  });

  it('leaves open a mountain road, and New England’s high ground, where no map says there are fields', () => {
    for (const place of [ARIZONA, TENNESSEE, CONNECTICUT]) {
      expect(boundariesAlong(roadAt(place, climbing))).toEqual({});
    }
    const high = (): number => NEW_ENGLAND_FARMS_TOP_METRES + 20;
    expect(boundariesAlong(roadAt(CONNECTICUT, high))).toEqual({});
    // And the level places of a climb: one in two fields is flat, and the rest at 12 %.
    const steps = (along: number): number => {
      const [span, past] = [Math.floor(along / 400), along % 400];
      return 60 + span * 24 + Math.max(0, past - 200) * 0.12;
    };
    expect(boundariesAlong(roadAt(TENNESSEE, steps))).toEqual({});
    // High plains are farmed.
    expect(boundariesAlong(roadAt(TENNESSEE, high))['fence']).toBeGreaterThan(200);
    expect(americanFields(...CONNECTICUT, NEW_ENGLAND_FARMS_TOP_METRES, false)).toBe(true);
  });

  it('bounds a field the map marks wherever it is, and never with a hedge there', () => {
    for (const elevation of [flat, climbing]) {
      const counts = boundariesAlong(roadAt(ARIZONA, elevation), 'farmland');
      expect(Object.keys(counts)).toEqual(['fence']);
      expect(counts['fence']).toBeGreaterThan(500);
    }
    expect(boundariesAlong(roadAt(CONNECTICUT, flat), 'farmland')['wall']).toBeGreaterThan(50);
  });

  it('still leaves a mapped field’s verge open in places, and its gate low', () => {
    const pieces = Array.from({ length: 600 }, (_, at) =>
      roadsidePiece(7, Math.floor(at / 12), 1, at % 12, 12, 8, 5, 'fence'),
    );
    expect(pieces.filter((piece) => piece === undefined).length).toBeGreaterThan(30);
    for (const piece of pieces) expect(piece?.kind ?? 'fence').toBe('fence');
    expect(new Set(pieces.map((piece) => piece?.scale)).size).toBe(3);
  });

  it('leaves the walls and hedges of the rest of the world as they were', () => {
    expect(Object.keys(boundariesAlong(roadAt(ENGLAND, climbing)))).toEqual(['wall']);
    expect(Object.keys(boundariesAlong(roadAt(ENGLAND, flat))).sort()).toEqual(['fence', 'hedge']);
    for (const [latitude, longitude] of [ENGLAND, [64, -21], [-34, 150], [43, 142], [-33, -70]] as [
      number,
      number,
    ][]) {
      expect(inNorthAmerica(latitude, longitude)).toBe(false);
    }
    for (const place of [ARIZONA, TENNESSEE, CONNECTICUT, [47, -53.5], [61, -150]] as const) {
      expect(inNorthAmerica(...(place as readonly [number, number]))).toBe(true);
    }
  });

  it('tells what keeps clear of a boundary of every one that is drawn, and of those that were', () => {
    const at = ({ x, z }: ScatterItem): string => `${x.toFixed(3)} ${z.toFixed(3)}`;
    for (const place of [ARIZONA, CONNECTICUT, ENGLAND]) {
      for (const [elevation, land] of [
        [flat, undefined],
        [climbing, undefined],
        [flat, 'farmland'],
      ] as const) {
        const road = roadAt(place, elevation);
        const every = new Set(standing(road, land, true).map(at));
        expect(every.size).toBeGreaterThan(200);
        for (const item of standing(road, land)) expect(every.has(at(item))).toBe(true);
      }
    }
  });

  it('draws no hedge beside a built-in route, and a wall only beside the one in New England', async () => {
    for (const { route } of await loadBuiltInPresets()) {
      const { profile } = route;
      const kinds = new Set(
        structuresAt(profile, corridorOrigin(profile), 7, 0, profile.totalDistance, {
          maxItems: 2_000,
          riderMetres: 0,
        }).map(({ kind }) => kind),
      );
      expect(kinds.has('hedge'), route.id).toBe(false);
      expect(kinds.has('wall'), route.id).toBe(route.id === 'preset:kancamagus-highway');
    }
  });

  it('leaves the boards and the course dressing where they stood', async () => {
    const all = await loadBuiltInPresets();
    const { profile } = all.find(({ route }) => route.id === 'preset:natchez-trace-parkway')
      ?.route as { profile: RouteProfile };
    const over = [profile, corridorOrigin(profile), 7, 0, profile.totalDistance] as const;
    // Counted before #5242. Clear of what is drawn alone they are 24 and 527.
    expect(billboardsAt(...over)).toHaveLength(21);
    expect(courseDressingAt(...over)).toHaveLength(511);
  });

  it('draws no wall behind a guard rail on the one built-in route that has both', async () => {
    const all = await loadBuiltInPresets();
    const { profile } = all.find(({ route }) => route.id === 'preset:kancamagus-highway')
      ?.route as {
      profile: RouteProfile;
    };
    const start = atStartLine(profile);
    const { guardRails = [], scatter } = sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state: { ...start, ride: { ...start.ride, distance: metres(1_700) } },
    });
    const walls = scatter.filter(({ kind }) => kind === 'wall');
    expect(walls.length).toBeGreaterThan(10);
    expect(guardRails.length).toBeGreaterThan(20);
    for (const wall of walls) {
      for (const rail of guardRails) {
        expect(Math.hypot(rail.x - wall.x, rail.z - wall.z)).toBeGreaterThan(3);
      }
    }
  });

  it('moves no road: one road in two countries is the same, and what bounds its fields is not', () => {
    const frames = [TENNESSEE, [35.9, 10] as const].map((place) => {
      const profile = roadAt(place, flat);
      const start = atStartLine(profile);
      const { corridor, markers, scatter } = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      });
      return {
        elevations: [...profile.elevations],
        road: [...corridor.vertices],
        rider: markers.map(({ y }) => y),
        kinds: new Set(scatter.map(({ kind }) => kind)),
      };
    });
    const [here, there] = frames as [(typeof frames)[number], (typeof frames)[number]];
    expect(here.kinds.has('hedge')).toBe(false);
    expect(there.kinds.has('hedge')).toBe(true);
    expect(here.elevations).toEqual(there.elevations);
    expect(here.rider).toEqual(there.rider);
    expect(here.road).toHaveLength(there.road.length);
    here.road.forEach((each, at) => expect(each).toBeCloseTo(there.road[at] as number, 2));
  });
});

describe('a wall and a guard rail — #5242', () => {
  /** A road due north, a metre a row, its first column at `-x`: side 1. */
  const centre = Array.from({ length: 101 }, (_, along) => ({ x: 0, y: 0, z: along, along }));
  const corridor = {
    centre,
    vertices: Float32Array.from(
      centre.flatMap(({ z }) => [-3.5, -1.5, 0, 0, 1.5, 3.5].flatMap((x) => [x, 0, z])),
    ),
  } as unknown as RoadCorridor;
  const wall = (x: number, z: number, kind = 'wall'): ScatterItem =>
    ({ kind, x, y: 0, z, rotation: 0, scale: 1, variant: 0 }) as ScatterItem;
  const railedAt = (along: number, side: 1 | -1): boolean =>
    side === 1 && along >= 40 && along < 60;

  it('do not stand side by side, and nothing else is taken', () => {
    const items = [
      wall(-5.6, 50),
      wall(5.6, 50),
      wall(-5.6, 20),
      wall(-13.6, 50),
      wall(-5.6, 50, 'hedge'),
    ];
    expect(wallsClearOfRails(items, corridor, { rails: [{} as never], railedAt })).toEqual(
      items.slice(1),
    );
    // A frame with no rail is the very list.
    expect(wallsClearOfRails(items, corridor, { rails: [], railedAt })).toBe(items);
  });
});
