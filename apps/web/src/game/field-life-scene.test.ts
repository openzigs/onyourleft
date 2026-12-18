// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The field life a FRAME carries — #3286, read back off `sceneFrame`, the
 * path the renderer takes it by (`port.ts` §`SceneFrame.fieldLife`).
 *
 * The fixture is synthetic, written as arithmetic: 3 km of level road running
 * north, and beside it from 1 km —
 *
 * - **a meadow on the right** (`−x`), from 8 m out to 220 m, on to 2.6 km,
 *   with a wood mapped inside it and a mapped track across it;
 * - **arable farmland on the left**, from 8 m out to 220 m.
 *
 * No real place. ⚠️ The road's RIGHT is `−x` here: the route runs north
 * (`route-fixtures-testing.ts` §`northRoute`).
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature } from '@onyourleft/map-features';

import {
  FIELD_ANIMALS_MAX,
  FIELD_ANIMALS_NEAR_MAX,
  FIELD_LIFE_AHEAD_METRES,
  FIELD_BALES_MAX,
  FIELD_LIFE_BUILDING_CLEAR_METRES,
  FIELD_LIFE_CELL_METRES,
  FIELD_LIFE_EDGE_METRES,
  FIELD_LIFE_NEAR_METRES,
  FIELD_LIFE_ROAD_CLEAR_METRES,
  FIELD_LIFE_STREET_CLEAR_METRES,
  fieldLifeAt,
  type FieldLife,
} from './field-life';
import { fieldAnimalPlace } from './field-life-motion';
import {
  STREET_SUBURB_FROM,
  STREET_SUBURB_TO,
  UNZONED_SUBURB_FROM,
  UNZONED_SUBURB_ONE_SIDED,
  besideRoad,
  buildingBeside,
  farmRoadFixture,
  landBeside,
  rectangleBeside,
  ringBeside,
  streetBeside,
  streetSuburbFixture,
  unzonedSuburbFixture,
} from './footprint-fixtures-testing';
import { kindAt, landClassMask, type LandClassMask } from './land-class';
import { standingOnGround } from './landform';
import type { SceneFrame } from './port';
import { distanceToDrawnRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame, withStrideRise, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadPosition } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

const PROFILE = northRoute(3_000, () => 10);
const ORIGIN = corridorOrigin(PROFILE);

/** Where the fields run along the road, metres: the farmland to 1.6 km, the meadow on to 2.6 km. */
const FIELDS_FROM = 1_000;
const FIELDS_TO = 1_600;
const MEADOW_TO = 2_600;

/** The meadow's mapped edges, metres from the road's middle: its near edge inside the clearance. */
const NEAR_EDGE = 8;
const FAR_EDGE = 220;

/** The wood inside the meadow, along and across. */
const WOOD = { from: 1_250, to: 1_350, near: 40, far: 140 } as const;

/** The track across the meadow, along it at 1 150 m. */
const TRACK_ALONG = 1_150;

const MEADOW = landBeside(
  PROFILE,
  ORIGIN,
  'landuse',
  'meadow',
  FIELDS_FROM,
  MEADOW_TO,
  NEAR_EDGE,
  FAR_EDGE,
);

/** A corridor of `landUse`, with the track across the meadow. */
function corridorOf(landUse: readonly LandUseFeature[], tracks = true): WorldCorridor {
  return {
    routeId: 'field-life-fixture',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
    landUse,
    buildings: [],
    paths: [],
    streets: tracks
      ? [
          streetBeside(
            PROFILE,
            ORIGIN,
            [
              [TRACK_ALONG, 20],
              [TRACK_ALONG, 200],
            ],
            'track',
          ),
        ]
      : [],
  };
}

const FIELDS = corridorOf([
  MEADOW,
  landBeside(PROFILE, ORIGIN, 'landuse', 'wood', WOOD.from, WOOD.to, WOOD.near, WOOD.far),
  landBeside(PROFILE, ORIGIN, 'landuse', 'farmland', FIELDS_FROM, FIELDS_TO, -NEAR_EDGE, -FAR_EDGE),
]);
const FIELDS_LAND = landClassMask(FIELDS);

/**
 * The same road through a town and a wood: no meadow, grassland or farmland,
 * and no open ground either side within any frame's reach (#4366).
 */
const NO_FIELDS = corridorOf(
  [
    landBeside(PROFILE, ORIGIN, 'landuse', 'residential', 500, 2_100, 8, 300),
    landBeside(PROFILE, ORIGIN, 'landuse', 'wood', 500, 2_100, -8, -300),
  ],
  false,
);

/** Each corridor's mask, built once. */
const MASKS = new WeakMap<WorldCorridor, LandClassMask>([[FIELDS, FIELDS_LAND]]);
function maskOf(corridor: WorldCorridor): LandClassMask {
  let mask = MASKS.get(corridor);
  if (mask === undefined) {
    mask = landClassMask(corridor);
    MASKS.set(corridor, mask);
  }
  return mask;
}

/** A frame of a ride `distance` in, over `corridor`, saying whatever `more` says. */
function frameAt(
  distance: number,
  corridor: WorldCorridor | null = FIELDS,
  more: Partial<SceneInput> = {},
): SceneFrame {
  const start = atStartLine(PROFILE);
  return sceneFrame({
    profile: PROFILE,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    ...(corridor === null
      ? {}
      : {
          worldCorridor: corridor,
          landClass: maskOf(corridor),
        }),
    ...more,
  });
}

/**
 * Every piece any frame along the fields carries, each once, riding three
 * cells at a time: a frame plans 200 m round the road ahead, so no field is
 * passed unasked.
 */
function piecesAlong(
  corridor: WorldCorridor = FIELDS,
  from = 900,
  to = 2_700,
): readonly FieldLife[] {
  const seen = new Map<string, FieldLife>();
  for (let distance = from; distance <= to; distance += 3 * FIELD_LIFE_CELL_METRES) {
    for (const piece of frameAt(distance, corridor).fieldLife?.pieces ?? []) {
      seen.set(`${piece.kind},${String(piece.x)},${String(piece.z)}`, piece);
    }
  }
  return [...seen.values()];
}

const ALONG = piecesAlong();
const BALES = ALONG.filter((piece) => piece.kind === 'bale');

/**
 * Whether `inside` holds at `(x, z)` and at the four points
 * {@link FIELD_LIFE_EDGE_METRES} from it along each axis.
 */
function wellInside(inside: (x: number, z: number) => boolean, x: number, z: number): boolean {
  return [
    [0, 0],
    [FIELD_LIFE_EDGE_METRES, 0],
    [-FIELD_LIFE_EDGE_METRES, 0],
    [0, FIELD_LIFE_EDGE_METRES],
    [0, -FIELD_LIFE_EDGE_METRES],
  ].every(([dx, dz]) => inside(x + (dx as number), z + (dz as number)));
}

/** Whether `corridor`'s mask reads `other` at `(x, z)`: open ground no land use maps (#4366). */
function openGround(corridor: WorldCorridor): (x: number, z: number) => boolean {
  const mask = maskOf(corridor);
  return (x, z) => mask.classAt(x, z) === 'other';
}

/**
 * The animals of the mapped fields: those inside the meadow's or the
 * farmland's polygon. Since #4366 the rest graze the open ground round them.
 */
const ANIMALS = ALONG.filter(
  (piece) =>
    piece.kind !== 'bale' &&
    (kindAt(FIELDS, piece.x, piece.z) === 'meadow' ||
      kindAt(FIELDS, piece.x, piece.z) === 'farmland'),
);
const ON_OPEN_GROUND = ALONG.filter((piece) => piece.kind !== 'bale' && !ANIMALS.includes(piece));

/** Where `along` the road and `lateral` across it is, in the corridor's metres. */
function at(along: number, lateral = 0): { readonly x: number; readonly z: number } {
  const [x, z] = besideRoad(PROFILE, ORIGIN, along, lateral);
  return { x, z };
}

/** How far `point` is from the segment from `a` to `b`, metres. */
function offSegment(
  point: { readonly x: number; readonly z: number },
  a: { readonly x: number; readonly z: number },
  b: { readonly x: number; readonly z: number },
): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = dx * dx + dz * dz;
  const t =
    length === 0
      ? 0
      : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length));
  return Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t));
}

/** Whether `(x, z)` is inside the meadow's mapped polygon, by its own ring. */
function insideMeadow(x: number, z: number): boolean {
  return kindAt(corridorOf([MEADOW], false), x, z) === 'meadow';
}

/** Whether `(x, z)` is inside the farmland's mapped polygon, by its own ring. */
function insideFarmland(x: number, z: number): boolean {
  return kindAt(corridorOf([FIELDS.landUse[2] as LandUseFeature], false), x, z) === 'farmland';
}

describe('#3286 field life, read back off the frame', () => {
  it('grazes cows and sheep well inside the mapped fields, or on open ground round them, and none near the road', () => {
    // Every animal the fixture carries is one or the other, each well inside it.
    for (const animal of ON_OPEN_GROUND) {
      expect(wellInside(openGround(FIELDS), animal.x, animal.z)).toBe(true);
      expect(distanceToDrawnRoad(PROFILE, ORIGIN, animal.x, animal.z, 500)).toBeGreaterThanOrEqual(
        FIELD_LIFE_ROAD_CLEAR_METRES,
      );
    }
    // Non-vacuity: a field of herds, both animals, in every pose.
    expect(ANIMALS.length).toBeGreaterThan(20);
    expect(new Set(ANIMALS.map((piece) => piece.kind))).toStrictEqual(new Set(['cow', 'sheep']));
    // Since #3384's ruling of 2026-11-28 two poses: none lies down.
    expect(new Set(ANIMALS.map((piece) => piece.pose))).toStrictEqual(
      new Set(['grazing', 'head-up']),
    );
    for (const animal of ANIMALS) {
      // Inside the field's boundary, never on its edge's hedge.
      const field = insideMeadow(animal.x, animal.z) ? insideMeadow : insideFarmland;
      expect(
        wellInside(field, animal.x, animal.z),
        `${String(animal.x)}, ${String(animal.z)}`,
      ).toBe(true);
      expect(distanceToDrawnRoad(PROFILE, ORIGIN, animal.x, animal.z, 500)).toBeGreaterThanOrEqual(
        FIELD_LIFE_ROAD_CLEAR_METRES,
      );
    }
    // The meadow's own near edge is inside the clearance, so it is the rule
    // and not the polygon that keeps them off the verge.
    expect(NEAR_EDGE).toBeLessThan(FIELD_LIFE_ROAD_CLEAR_METRES);
    expect(
      Math.min(
        ...ANIMALS.map((animal) => distanceToDrawnRoad(PROFILE, ORIGIN, animal.x, animal.z, 500)),
      ),
    ).toBeLessThan(FIELD_LIFE_ROAD_CLEAR_METRES + 10);
  });

  it('keeps them out of the wood mapped in the meadow and off the track across it', () => {
    const wood = corridorOf([MEADOW, FIELDS.landUse[1] as LandUseFeature], false);
    const track = at(TRACK_ALONG).z;
    const [from, to] = [at(TRACK_ALONG, 20), at(TRACK_ALONG, 200)];
    for (const animal of [...ANIMALS, ...ON_OPEN_GROUND]) {
      expect(kindAt(wood, animal.x, animal.z)).not.toBe('wood');
      expect(offSegment(animal, from, to)).toBeGreaterThanOrEqual(FIELD_LIFE_STREET_CLEAR_METRES);
    }
    // Non-vacuity: the meadow round the wood and the track has herds in it.
    expect(ANIMALS.some((animal) => Math.abs(animal.z - track) < 40)).toBe(true);
    const [woodFrom, woodTo] = [at(WOOD.from).z, at(WOOD.to).z].sort((a, b) => a - b) as [
      number,
      number,
    ];
    expect(ANIMALS.some((animal) => animal.z > woodFrom - 30 && animal.z < woodTo + 30)).toBe(true);
  });

  it('lays the bales on the farmland, and since #4366 grazes herds there too', () => {
    expect(BALES.length).toBeGreaterThan(4);
    for (const bale of BALES) {
      expect(bale.pose).toBe('lying');
      expect(wellInside(insideFarmland, bale.x, bale.z)).toBe(true);
      expect(distanceToDrawnRoad(PROFILE, ORIGIN, bale.x, bale.z, 500)).toBeGreaterThanOrEqual(
        FIELD_LIFE_ROAD_CLEAR_METRES,
      );
    }
    expect(ANIMALS.some((animal) => insideFarmland(animal.x, animal.z))).toBe(true);
  });

  it('yields none on a corridor of a town and a wood, and none with no corridor', () => {
    for (const distance of [1_000, 1_200, 1_400, 1_600]) {
      expect(frameAt(distance, NO_FIELDS).fieldLife?.pieces).toHaveLength(0);
    }
    expect(frameAt(1_200, NO_FIELDS).fieldLife?.pieces).toHaveLength(0);
    expect(frameAt(1_200, null).fieldLife).toBeUndefined();
    // The realistic page's lever off.
    expect(frameAt(1_200, FIELDS, { fieldLifeOff: true }).fieldLife).toBeUndefined();
    expect(frameAt(1_200).fieldLife?.pieces.length).toBeGreaterThan(0);
  });

  it('holds a frame to its caps, the nearest animals to the rider at their near level', () => {
    let seenNear = false;
    for (let distance = 1_000; distance <= 2_600; distance += 50) {
      const pieces = frameAt(distance).fieldLife?.pieces ?? [];
      const animals = pieces.filter((piece) => piece.kind !== 'bale');
      expect(animals.length).toBeLessThanOrEqual(FIELD_ANIMALS_MAX);
      expect(pieces.length - animals.length).toBeLessThanOrEqual(FIELD_BALES_MAX);
      const near = animals.filter((piece) => piece.level === 'near');
      expect(near.length).toBeLessThanOrEqual(FIELD_ANIMALS_NEAR_MAX);
      // The rider is on the road's middle.
      const rider = at(distance);
      const off = (piece: FieldLife): number => Math.hypot(piece.x - rider.x, piece.z - rider.z);
      for (const each of near) expect(off(each)).toBeLessThanOrEqual(FIELD_LIFE_NEAR_METRES + 1);
      // Exactly the nearest within the band, up to the cap.
      const within = animals.filter((piece) => off(piece) <= FIELD_LIFE_NEAR_METRES).length;
      expect(near).toHaveLength(Math.min(within, FIELD_ANIMALS_NEAR_MAX));
      const farthestNear = Math.max(...near.map(off));
      const nearestFar = Math.min(...animals.filter((piece) => piece.level === 'far').map(off));
      if (near.length > 0) expect(farthestNear).toBeLessThanOrEqual(nearestFar);
      if (near.length > 0) seenNear = true;
    }
    // Non-vacuity: somewhere along the meadow an animal is near.
    expect(seenNear).toBe(true);
  });

  it('stands every piece on the frame’s own drawn ground', () => {
    let stood = 0;
    for (let distance = 1_000; distance <= 1_600; distance += 100) {
      const frame = frameAt(distance);
      const pieces = frame.fieldLife?.pieces ?? [];
      const grounded = standingOnGround(
        pieces.map((piece) => ({ ...piece, y: Number.NaN })),
        frame.terrain.mesh,
      );
      expect(grounded).toHaveLength(pieces.length);
      grounded.forEach((ground, index) => {
        expect(Math.abs(ground.y - (pieces[index] as FieldLife).y)).toBeLessThan(0.5);
        stood += 1;
      });
    }
    expect(stood).toBeGreaterThan(20);
  });

  it('stands a piece in the same place on every ask, and hands the same answer within a cell', () => {
    const first = frameAt(1_200).fieldLife;
    // Past the cache: another road object, the same numbers.
    const again = sceneFrame({
      profile: northRoute(3_000, () => 10),
      origin: ORIGIN,
      state: {
        ...atStartLine(PROFILE),
        ride: { ...atStartLine(PROFILE).ride, distance: metres(1_200) },
      },
      worldCorridor: FIELDS,
      landClass: FIELDS_LAND,
    }).fieldLife;
    expect(
      again?.pieces.map(({ x, z, kind, pose, heading }) => [x, z, kind, pose, heading]),
    ).toStrictEqual(
      first?.pieces.map(({ x, z, kind, pose, heading }) => [x, z, kind, pose, heading]),
    );
    // Two frames a metre apart in the one cell: the same object, so the belt rebuilds nothing.
    const cellStart =
      Math.ceil((1_240 + 40) / FIELD_LIFE_CELL_METRES) * FIELD_LIFE_CELL_METRES - 40;
    expect(frameAt(cellStart + 1).fieldLife).toBe(frameAt(cellStart + 2).fieldLife);
  });
});

describe('#4388 what a frame hands the view to move its animals by', () => {
  it('gives every animal a hash of its own, and stands the end of each stride on the frame’s drawn ground', () => {
    let strides = 0;
    let sloped = 0;
    const beats = new Map<string, number>();
    for (let distance = 1_700; distance <= 2_500; distance += 100) {
      const frame = frameAt(distance);
      const animals = (frame.fieldLife?.pieces ?? []).filter((piece) => piece.kind !== 'bale');
      for (const animal of animals) {
        expect(animal.beat).toBeTypeOf('number');
        beats.set(`${String(animal.x)},${String(animal.z)}`, animal.beat as number);
      }
      const striding = animals.filter((animal) => (animal.stride ?? 0) > 0);
      // Where each stride ends, stood on this frame's ground as the pieces themselves are.
      const ends = standingOnGround(
        striding.map((animal) => ({
          ...fieldAnimalPlace(animal, { ahead: animal.stride as number, rise: 0, turn: 0 }),
          y: Number.NaN,
        })),
        frame.terrain.mesh,
      );
      expect(ends).toHaveLength(striding.length);
      striding.forEach((animal, index) => {
        expect(animal.rise).toBeTypeOf('number');
        expect(animal.y + (animal.rise as number)).toBeCloseTo((ends[index] as { y: number }).y, 9);
        strides += 1;
        if (Math.abs(animal.rise as number) > 1e-3) sloped += 1;
      });
      // An animal with no stride has no rise to step up.
      for (const animal of animals) {
        if ((animal.stride ?? 0) === 0) expect(animal.rise).toBeUndefined();
      }
    }
    // Non-vacuity: strides were granted, some of them on ground that is not level.
    expect(strides).toBeGreaterThan(20);
    expect(sloped).toBeGreaterThan(0);
    // One hash an animal: no two of them share one.
    expect(new Set(beats.values()).size).toBe(beats.size);
    expect(beats.size).toBeGreaterThan(20);
  });

  it('draws no animal whose stride would end where the frame draws no ground (#4413: not even standing)', () => {
    const frame = frameAt(1_700);
    const mesh = frame.terrain.mesh;
    const drawn = (x: number, z: number): boolean =>
      standingOnGround([{ x, y: 0, z }], mesh).length === 1;
    const animal = (frame.fieldLife?.pieces ?? []).find((piece) => (piece.stride ?? 0) > 0);
    if (animal === undefined) throw new Error('the fixture grants no stride at 1 700 m');
    // Out along x from a real animal to the last half metre this frame draws.
    let edge = animal.x;
    while (drawn(edge + 0.5, animal.z)) {
      edge += 0.5;
      if (edge > animal.x + 5_000) throw new Error('the frame’s ground has no edge');
    }
    // Facing out over it: a metre on is past the edge.
    const onTheEdge = { ...animal, x: edge, heading: Math.PI / 2, stride: 1 };
    expect(drawn(onTheEdge.x, onTheEdge.z)).toBe(true);
    expect(drawn(onTheEdge.x + 1, onTheEdge.z)).toBe(false);
    const kept = withStrideRise([onTheEdge, animal], mesh);
    // #4413: not kept with its stride dropped, which a re-plan on other ground could grant back.
    expect(kept).toHaveLength(1);
    // The control: the animal the frame itself placed keeps its stride and its rise.
    const [granted] = kept;
    expect(granted?.beat).toBe(animal.beat);
    expect(granted?.stride).toBe(animal.stride);
    expect(granted?.rise).toBe(animal.rise);
  });
});

/**
 * How far a stepped-out animal may move at a re-plan, metres: **0.15** — the
 * drawn ground under it moves a few centimetres between two frames' meshes
 * (`terrain.ts` lays its rows from the rider's place), and a quarter of a
 * sheep's 0.6 m stride is far less than a stride granted or dropped moves it.
 */
const REPLAN_MOVES_AT_MOST_METRES = 0.15;

describe('#4413 a re-plan does not move a stepped-out animal', () => {
  /** The cell `scene.ts` §`fieldLife` plans about, a ride `distance` in: a new one is a re-plan. */
  const cellOf = (distance: number): string => {
    const about = drawnRoadPosition(PROFILE, ORIGIN, distance + FIELD_LIFE_AHEAD_METRES);
    return `${String(Math.floor(about.x / FIELD_LIFE_CELL_METRES))},${String(Math.floor(about.z / FIELD_LIFE_CELL_METRES))}`;
  };

  it('keeps each animal’s stride across every re-plan, its far end where the ground under it moved', () => {
    /** Where an animal stands at the far end of its step, as `field-life-motion.ts` moves it. */
    const farEnd = (animal: FieldLife): { x: number; y: number; z: number } =>
      fieldAnimalPlace(animal, { ahead: animal.stride ?? 0, rise: animal.rise ?? 0, turn: 0 });
    let replans = 0;
    let stepped = 0;
    let worst = 0;
    for (let distance = 901; distance <= 2_700; distance += 1) {
      if (cellOf(distance) === cellOf(distance - 1)) continue;
      // The last frame of one plan and the first of the next.
      const before = frameAt(distance - 1).fieldLife;
      const after = frameAt(distance).fieldLife;
      expect(after).not.toBe(before);
      replans += 1;
      const was = new Map(
        (before?.pieces ?? [])
          .filter((piece) => piece.kind !== 'bale')
          .map((piece) => [piece.beat, piece]),
      );
      for (const animal of after?.pieces ?? []) {
        const earlier = animal.kind === 'bale' ? undefined : was.get(animal.beat);
        if (earlier === undefined) continue;
        expect(animal.stride, 'its stride, granted or not, on both plans').toBe(earlier.stride);
        if ((animal.stride ?? 0) <= 0) continue;
        stepped += 1;
        const [a, b] = [farEnd(earlier), farEnd(animal)];
        worst = Math.max(worst, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
      }
    }
    expect(worst).toBeLessThan(REPLAN_MOVES_AT_MOST_METRES);
    // Non-vacuity: every cell along the fields re-planned, under many animals granted a stride.
    expect(replans).toBeGreaterThan(100);
    expect(stepped).toBeGreaterThan(1_000);
  });

  it('takes an animal off for its stride’s end only behind the rider, never in front', () => {
    // The review of #4413: what the rule costs, held. Each plan is made again
    // here as `scene.ts` §`fieldLife` makes it, and stood on the frame's
    // ground; what `withStrideRise` then leaves out is what the rule took off.
    // On this road every one is where the drawn ground is let go behind the
    // rider — 60 m back, the road north — and none where the camera looks.
    const seed = scatterSeed(PROFILE);
    let replans = 0;
    let taken = 0;
    for (let distance = 901; distance <= 2_700; distance += 1) {
      if (cellOf(distance) === cellOf(distance - 1)) continue;
      // The first frame of a plan: it is made on this frame's ground.
      const frame = frameAt(distance);
      replans += 1;
      const about = drawnRoadPosition(PROFILE, ORIGIN, distance + FIELD_LIFE_AHEAD_METRES);
      const rider = drawnRoadPosition(PROFILE, ORIGIN, distance);
      const planned = fieldLifeAt(
        {
          seed,
          landUse: FIELDS.landUse,
          land: FIELDS_LAND,
          buildings: FIELDS.buildings,
          streets: FIELDS.streets,
          paths: FIELDS.paths,
          road: (x, z, reach) => distanceToDrawnRoad(PROFILE, ORIGIN, x, z, reach),
        },
        about.x,
        about.z,
        rider.x,
        rider.z,
      );
      const stood = standingOnGround(planned.pieces, frame.terrain.mesh);
      const kept = withStrideRise(stood, frame.terrain.mesh);
      // This is the frame's own plan: the same animals, in the same order.
      expect(kept.map((piece) => piece.beat)).toStrictEqual(
        (frame.fieldLife?.pieces ?? []).map((piece) => piece.beat),
      );
      const drawn = new Set(kept.map((piece) => piece.beat));
      for (const piece of stood) {
        if (drawn.has(piece.beat)) continue;
        expect(piece.z - rider.z).toBeLessThan(-40);
        taken += 1;
      }
    }
    // Non-vacuity: every cell re-planned, and the rule took some animals off.
    expect(replans).toBeGreaterThan(100);
    expect(taken).toBeGreaterThan(0);
  });
});

describe('#4366 herds on a corridor with no land use, read back off the frame', () => {
  /** A farmstead beside the farm road: a house and its barns, 60 m to 110 m out at 1 300 m. */
  const FARMSTEAD = [
    rectangleBeside(1_300, 60, 12, 10),
    rectangleBeside(1_330, 75, 24, 14),
    rectangleBeside(1_300, 100, 18, 12),
  ].map((ring) => buildingBeside(PROFILE, ORIGIN, [ring], 6));
  const FARM_ROAD: WorldCorridor = {
    ...farmRoadFixture().corridor,
    buildings: FARMSTEAD,
  };
  const RURAL = piecesAlong(FARM_ROAD);
  const RURAL_LAND = maskOf(FARM_ROAD);

  /** How far `(x, z)` is from the box of the nearest of `buildings`. */
  const offBuildings = (buildings: readonly BuildingFeature[], x: number, z: number): number =>
    Math.min(
      ...buildings.map(({ rings }) => {
        const ring = rings[0] as Float32Array;
        const xs = ring.filter((_, index) => index % 2 === 0);
        const zs = ring.filter((_, index) => index % 2 === 1);
        const ox = Math.max(Math.min(...xs) - x, 0, x - Math.max(...xs));
        const oz = Math.max(Math.min(...zs) - z, 0, z - Math.max(...zs));
        return Math.hypot(ox, oz);
      }),
    );

  it('grazes herds on the open ground the mask reads there, and lays no bale', () => {
    expect(FARM_ROAD.landUse).toHaveLength(0);
    expect(RURAL.length).toBeGreaterThan(20);
    expect(new Set(RURAL.map((piece) => piece.kind))).toStrictEqual(new Set(['cow', 'sheep']));
  });

  it('stands no member on a road, a verge, a mapped street, water, a wood or a building', () => {
    const open = (x: number, z: number): boolean => RURAL_LAND.classAt(x, z) === 'other';
    for (const animal of RURAL) {
      expect(wellInside(open, animal.x, animal.z)).toBe(true);
      expect(distanceToDrawnRoad(PROFILE, ORIGIN, animal.x, animal.z, 500)).toBeGreaterThanOrEqual(
        FIELD_LIFE_ROAD_CLEAR_METRES,
      );
      for (const street of FARM_ROAD.streets) {
        const line = street.line;
        for (let at = 0; at + 3 < line.length; at += 2) {
          expect(
            offSegment(
              animal,
              { x: line[at] as number, z: line[at + 1] as number },
              { x: line[at + 2] as number, z: line[at + 3] as number },
            ),
          ).toBeGreaterThanOrEqual(FIELD_LIFE_STREET_CLEAR_METRES);
        }
      }
      expect(offBuildings(FARMSTEAD, animal.x, animal.z)).toBeGreaterThanOrEqual(
        FIELD_LIFE_BUILDING_CLEAR_METRES,
      );
    }
    // Non-vacuity: a farmstead's few footprints leave its fields grazed.
    expect(RURAL.some((animal) => offBuildings(FARMSTEAD, animal.x, animal.z) < 60)).toBe(true);
  });

  it('grazes none in a gridded suburb with no land use, which the mask infers built-up', () => {
    const { corridor } = streetSuburbFixture();
    const pieces = piecesAlong(corridor, 800, 2_700);
    const [from, to] = [at(STREET_SUBURB_FROM).z, at(STREET_SUBURB_TO).z];
    for (const piece of pieces) expect(piece.z < from || piece.z > to).toBe(true);
    // Non-vacuity: the open ground past the suburb's ends is grazed.
    expect(pieces.length).toBeGreaterThan(0);
  });

  it('grazes none in a gridded suburb under a polygon of a kind the mask reads as `other`', () => {
    // A `stadium` either side: the mask reads `other` in it and infers no
    // built-up land under it (`land-class.ts` §`CODE_MAPPED_OTHER`).
    const { corridor } = streetSuburbFixture('residential', 'ground', (profile, origin) => [
      landBeside(profile, origin, 'landuse', 'stadium', 900, 2_540, 8, 400),
      landBeside(profile, origin, 'landuse', 'stadium', 900, 2_540, -8, -400),
    ]);
    expect(maskOf(corridor).classAt(at(1_400, 120).x, at(1_400, 120).z)).toBe('other');
    const pieces = piecesAlong(corridor, 800, 2_700);
    const [from, to] = [at(STREET_SUBURB_FROM).z, at(STREET_SUBURB_TO).z];
    for (const piece of pieces) expect(piece.z < from || piece.z > to).toBe(true);
    // Non-vacuity: the open ground past the suburb's ends is grazed.
    expect(pieces.length).toBeGreaterThan(0);
  });

  it('grazes none in a suburb mapped as footprints alone, which the mask reads as `other`', () => {
    const { corridor } = unzonedSuburbFixture();
    // The ground between and behind the houses is open to the mask (#2655).
    expect(maskOf(corridor).classAt(at(1_400, 120).x, at(1_400, 120).z)).toBe('other');
    const pieces = piecesAlong(corridor, 800, 2_700);
    const [from, to] = [at(UNZONED_SUBURB_FROM).z, at(UNZONED_SUBURB_ONE_SIDED).z];
    for (const piece of pieces) expect(piece.z < from || piece.z > to).toBe(true);
    // Non-vacuity: the fields across the road from its one-sided end, and past it, are grazed.
    expect(pieces.length).toBeGreaterThan(0);
  });
});

// Keeps the fixture's helpers honest: the meadow's ring is the rectangle it says.
describe('the fixture', () => {
  it('maps the meadow where it says', () => {
    expect(MEADOW.rings[0]).toStrictEqual(
      ringBeside(PROFILE, ORIGIN, [
        [FIELDS_FROM, NEAR_EDGE],
        [MEADOW_TO, NEAR_EDGE],
        [MEADOW_TO, FAR_EDGE],
        [FIELDS_FROM, FAR_EDGE],
      ]),
    );
    expect(insideMeadow(at(1_200, 30).x, at(1_200, 30).z)).toBe(true);
    expect(insideMeadow(at(1_200, -30).x, at(1_200, -30).z)).toBe(false);
  });
});
