// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4740, #4774: a wall, hedge or fence follows the ground along its length.
 * Each is one 8 m piece built level. Until #4740 it stood at the ground under
 * its middle, so on a hillside its downhill end left the ground: a piece of
 * drystone wall was a grey object in the air beside a house. #4740 lowered it
 * onto its lower end and dropped it past a limit, so a wall stepped down a
 * hill and a piece was missing across a bank. Since #4774 the frame stands
 * it at the middle of the line between the ground under its two ends
 * (`landform.ts` §`standingOnGround`, §`runAlong`, `settlements.ts`
 * §`BOUNDARY_RUNS`), writes that line's slope beside it
 * (`port.ts` §`SceneFrame.scatterSlopes`), and the belt that draws it shears
 * it by that slope (`three-renderer.ts` §`ScatterBelt.update`).
 *
 * What is read back is what a consumer reads: `sceneFrame(...).scatter` and
 * its `scatterSlopes`, the lists the renderer draws from, and the belts' own
 * instance matrices, which are what the GPU is handed.
 *
 * Every scene here is arithmetic: a road north up a 25 % hillside, a 10 %
 * hill, a 4 % hairpin, a winding road, and the fields the route's own hash
 * lays beside them. No OpenStreetMap data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import { inParts } from '../testing/in-parts';

import { metres, type RouteProfile } from '@onyourleft/domain';

import {
  clearanceOf,
  groundOf,
  runEnd,
  runHalf,
  runOver,
  sheetsOver,
  type RunOnGround,
} from './boundary-runs-testing';
import { groundHeightReader, standingOnGround, type TerrainMesh } from './landform';
import {
  crossingRoute,
  hairpinRoute,
  hillRoute,
  northRoute,
  stadiumRoute,
  windingRoute,
} from './route-fixtures-testing';
import type { ScatterItem, StructureKind } from './scatter';
import { sceneFrame } from './scene';
import {
  BOUNDARY_FOOT_METRES,
  BOUNDARY_KINDS,
  BOUNDARY_PIECE_METRES,
  BOUNDARY_RUNS,
  BOUNDARY_STEEPEST,
} from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame } from './terrain';
import {
  RealisticStructureBelts,
  realisticStructureSurfaces,
  ScatterBelt,
  type ShearedScatter,
} from './three-renderer';

type Frame = ReturnType<typeof sceneFrame>;

function frameAt(profile: RouteProfile, along: number): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
  });
}

/** A made-up hillside: 300 m level, then a road that climbs 25 % for 600 m. */
function hillside(): RouteProfile {
  return northRoute(1_400, (along) => {
    if (along <= 300) return 0;
    if (along <= 900) return (along - 300) * 0.25;
    return 150;
  });
}

const BOUNDARIES = ['wall', 'hedge', 'fence'] as const;

function isBoundary(item: ScatterItem): boolean {
  return BOUNDARY_KINDS.has(item.kind as StructureKind);
}

/**
 * Six pieces of `kind` end to end up the hillside, `lateral` metres to the
 * right of the road, the first with its middle beside the road at 520 m.
 */
function runUpTheHill(
  profile: RouteProfile,
  kind: (typeof BOUNDARIES)[number],
  lateral: number,
  scale = 1,
): ScatterItem[] {
  const road = drawnRoadFrame(profile, corridorOrigin(profile), 520);
  if (road === undefined) throw new Error('no road');
  // Along the road: square to its normal.
  const rotation = Math.atan2(road.normalZ, -road.normalX);
  const step = BOUNDARY_PIECE_METRES * scale;
  return Array.from({ length: 6 }, (_, at) => ({
    kind,
    x: road.x + road.normalX * lateral + Math.sin(rotation) * step * at,
    y: 0,
    z: road.z + road.normalZ * lateral + Math.cos(rotation) * step * at,
    rotation,
    scale,
    variant: 0,
  }));
}

/**
 * `placed` stood on `mesh` as a frame stands its scenery, with the slope of
 * each piece kept beside it: what a belt is handed, as a frame is.
 */
function stand(placed: readonly ScatterItem[], mesh: TerrainMesh): Required<ShearedScatter> {
  const slopes = { values: new Float32Array(1) };
  const scatter = standingOnGround(placed, mesh, undefined, undefined, BOUNDARY_RUNS, slopes);
  return { scatter, scatterSlopes: slopes.values };
}

/** The height of each end of a piece as it is drawn: its point, and its slope either way. */
function drawnEnds(item: ScatterItem, slope: number): readonly [number, number] {
  return [item.y - slope * runHalf(item), item.y + slope * runHalf(item)];
}

describe('a wall, hedge or fence follows a made-up 25 % hillside — #4774', () => {
  const profile = hillside();

  it.each(BOUNDARIES)(
    'stands every piece of a %s with each end on its ground, meeting the next, and none missing',
    (kind) => {
      const frame = frameAt(profile, 500);
      const mesh = frame.terrain.mesh;
      const ground = groundHeightReader(mesh);
      for (const scale of [1, 1.5]) {
        const placed = runUpTheHill(profile, kind, 14, scale);
        const { scatter: stood, scatterSlopes: slopes } = stand(placed, mesh);
        // No piece missing: #4740 left out every one of these.
        expect(stood).toHaveLength(placed.length);
        let previousFront: number | undefined;
        for (const [at, item] of stood.entries()) {
          const slope = slopes[at] as number;
          const [back, front] = drawnEnds(item, slope);
          const under = [ground(...runEnd(item, -1)), ground(...runEnd(item, 1))] as const;
          // The control: this is a hillside, and a level piece on its middle
          // would hold an end most of a metre clear of it.
          const middle = ground(item.x, item.z);
          expect(Math.abs(slope)).toBeGreaterThan(0.2);
          expect(middle - Math.min(...under)).toBeGreaterThan(0.75 * scale);
          // Neither end in the air, and neither buried: each on its ground.
          expect(back).toBeCloseTo(under[0], 5);
          expect(front).toBeCloseTo(under[1], 5);
          // No step between neighbours: its back end is where the last one's front is.
          if (previousFront !== undefined) expect(back).toBeCloseTo(previousFront, 5);
          previousFront = front;
        }
      }
    },
  );

  /*
   * The route's own hash lays no field up a 25 % road, so the frame's own
   * pieces are read on the 10 % hill, where the fields' ground beside the
   * road falls as steeply as 29 %: the piece #4740 found in the air stood here.
   */
  it('and every wall, hedge and fence a frame itself lays on a hill, in the list the renderer draws', () => {
    const hill = hillRoute();
    let pieces = 0;
    let onBoth = 0;
    let steep = 0;
    for (let along = 0; along <= 1_500; along += 50) {
      const frame = frameAt(hill, along);
      const mesh = frame.terrain.mesh;
      const ground = groundHeightReader(mesh);
      const slopes = frame.scatterSlopes;
      if (slopes === undefined) throw new Error('the frame carries no slopes');
      for (const [at, item] of frame.scatter.entries()) {
        const slope = slopes[at] as number;
        if (!isBoundary(item)) {
          // Nothing else is sheared.
          expect(slope).toBe(0);
          continue;
        }
        pieces += 1;
        const expected = runOver(ground, item) as RunOnGround;
        expect(item.y).toBeCloseTo(expected.y, 6);
        expect(slope).toBeCloseTo(expected.slope, 6);
        const ends = drawnEnds(item, slope);
        // No end in the air, whatever the rule made of the ground under it.
        expect(clearanceOf(ground, item, slope).ends).toBeLessThanOrEqual(1e-5);
        let both = true;
        for (const [end, sign] of [-1, 1].entries()) {
          const under = ground(...runEnd(item, sign));
          // An end over no ground, or over another sheet of it, is no evidence.
          if (expected.evidence[end] !== true) {
            both = false;
            continue;
          }
          if (Math.abs((ends[end] as number) - under) > 1e-5) both = false;
        }
        // Nor its middle: its foot reaches the ground there.
        expect(item.y - BOUNDARY_FOOT_METRES * item.scale).toBeLessThanOrEqual(
          ground(item.x, item.z) + 1e-5,
        );
        if (both) onBoth += 1;
        if (Math.abs(slope) > 0.15) steep += 1;
      }
    }
    expect(pieces).toBeGreaterThan(500);
    // Nearly every piece has both its ends exactly on its ground, and many are on a real slope.
    expect(onBoth / pieces).toBeGreaterThan(0.9);
    expect(steep).toBeGreaterThan(30);
  });
});

describe('the belts draw the piece sheared along that line, uprights plumb — #4774', () => {
  const profile = hillside();

  /** Every instance a mesh list holds, as its matrix's sixteen numbers. */
  function instancesOf(
    meshes: readonly {
      readonly count: number;
      readonly instanceMatrix: { readonly array: ArrayLike<number> };
    }[],
  ): number[][] {
    return meshes.flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_, at) =>
        Array.from({ length: 16 }, (__, k) => mesh.instanceMatrix.array[at * 16 + k] as number),
      ),
    );
  }

  /** The item an instance was written from: the one standing where its matrix puts it. */
  function itemOf(matrix: readonly number[], items: readonly ScatterItem[]): ScatterItem {
    const found = items.find(
      (item) =>
        Math.abs(item.x - (matrix[12] as number)) < 1e-2 &&
        Math.abs(item.z - (matrix[14] as number)) < 1e-2,
    );
    if (found === undefined) throw new Error('an instance stands where no item does');
    return found;
  }

  /** A frame on the hillside, and three runs up it with a shed among them, stood on its ground. */
  function scene(scale = 1): {
    readonly frame: Frame;
    readonly stood: readonly ScatterItem[];
    readonly sheared: Required<ShearedScatter>;
    readonly ground: (x: number, z: number) => number;
  } {
    const frame = frameAt(profile, 500);
    const road = drawnRoadFrame(profile, corridorOrigin(profile), 540);
    if (road === undefined) throw new Error('no road');
    const shed: ScatterItem = {
      kind: 'shed',
      x: road.x + road.normalX * 40,
      y: 0,
      z: road.z + road.normalZ * 40,
      rotation: 0.4,
      scale: 1,
      variant: 0,
    };
    const placed = [
      ...runUpTheHill(profile, 'wall', 12, scale),
      shed,
      ...runUpTheHill(profile, 'hedge', 18, scale),
      ...runUpTheHill(profile, 'fence', 24, scale),
    ];
    const mesh = frame.terrain.mesh;
    const sheared = stand(placed, mesh);
    expect(sheared.scatter).toHaveLength(placed.length);
    return { frame, stood: sheared.scatter, sheared, ground: groundHeightReader(mesh) };
  }

  /** Holds every instance of `kind` in `instances` to the ground under its item's two ends. */
  function expectAlongTheGround(
    instances: readonly number[][],
    stood: readonly ScatterItem[],
    ground: (x: number, z: number) => number,
  ): void {
    for (const matrix of instances) {
      const item = itemOf(matrix, stood);
      // Where a metre of the shape's length goes: its third column.
      const along = Math.hypot(matrix[8] as number, matrix[10] as number);
      expect(along).toBeCloseTo(item.scale, 5);
      const slope = (matrix[9] as number) / along;
      const half = runHalf(item);
      // Each end of the shape's own ground line, drawn on the ground under it.
      expect((matrix[13] as number) - slope * half).toBeCloseTo(ground(...runEnd(item, -1)), 3);
      expect((matrix[13] as number) + slope * half).toBeCloseTo(ground(...runEnd(item, 1)), 3);
      // And its front is the way its yaw faces, not the other.
      expect((matrix[8] as number) / along).toBeCloseTo(Math.sin(item.rotation), 5);
      expect((matrix[10] as number) / along).toBeCloseTo(Math.cos(item.rotation), 5);
      // Uprights plumb: a metre of the shape's height goes straight up, and nowhere else.
      expect([matrix[4], matrix[5], matrix[6]]).toEqual([0, Math.fround(item.scale), 0]);
      // And it is no wider or narrower for it.
      expect(Math.hypot(matrix[0] as number, matrix[2] as number)).toBeCloseTo(item.scale, 5);
      expect(matrix[1]).toBe(0);
    }
  }

  it.each([1, 1.5])('the stylised belt, at scale %s', (scale) => {
    const { frame, stood, sheared, ground } = scene(scale);
    const belt = new ScatterBelt();
    belt.update(stood, frame.camera, sheared);
    for (const kind of BOUNDARIES) {
      const instances = instancesOf(belt.meshesOf(kind));
      expect(instances).toHaveLength(6);
      expectAlongTheGround(instances, stood, ground);
      // The control: the slope is a real one.
      for (const matrix of instances) expect(Math.abs(matrix[9] as number)).toBeGreaterThan(0.2);
    }
    // Nothing else is sheared: the shed among them stands level.
    const sheds = instancesOf(belt.meshesOf('shed'));
    expect(sheds).toHaveLength(1);
    expect(sheds[0]?.[9]).toBe(0);
    belt.dispose();
  });

  it.each([1, 1.5])('every surface’s belt of the realistic world, at scale %s', (scale) => {
    const { frame, stood, sheared, ground } = scene(scale);
    const belts = new RealisticStructureBelts(new Map());
    belts.update(stood, frame.camera, sheared);
    for (const kind of BOUNDARIES) {
      const surfaces = realisticStructureSurfaces(kind);
      expect(surfaces.length).toBeGreaterThan(0);
      for (const surface of surfaces) {
        const instances = instancesOf(belts.beltOf(surface)?.meshesOf(kind) ?? []);
        expect(instances).toHaveLength(6);
        expectAlongTheGround(instances, stood, ground);
      }
    }
    for (const surface of realisticStructureSurfaces('shed')) {
      const sheds = instancesOf(belts.beltOf(surface)?.meshesOf('shed') ?? []);
      expect(sheds).toHaveLength(1);
      expect(sheds[0]?.[9]).toBe(0);
    }
    belts.dispose();
  });

  it('draws them level for a caller with no frame to hand it', () => {
    const { frame, stood } = scene();
    const belt = new ScatterBelt();
    belt.update(stood, frame.camera);
    const belts = new RealisticStructureBelts(new Map());
    belts.update(stood, frame.camera);
    const level = [
      ...instancesOf(belt.meshesOf('wall')),
      ...realisticStructureSurfaces('wall').flatMap((surface) =>
        instancesOf(belts.beltOf(surface)?.meshesOf('wall') ?? []),
      ),
    ];
    expect(level.length).toBeGreaterThanOrEqual(12);
    for (const matrix of level) expect(matrix[9]).toBe(0);
    // And only a wall, hedge or fence is ever sheared, whatever numbers a
    // frame's storage holds for the rest: it is lent, and longer than its list.
    const every = { scatter: stood, scatterSlopes: new Float32Array(stood.length).fill(0.3) };
    belt.update(stood, frame.camera, every);
    belts.update(stood, frame.camera, every);
    expect(belt.shearedOf('wall')).toBe(6);
    expect(belts.shearedOf('wall')).toBe(6);
    expect(belt.shearedOf('shed')).toBe(0);
    expect(belts.shearedOf('shed')).toBe(0);
    expect(instancesOf(belt.meshesOf('shed'))).toHaveLength(1);
    belt.dispose();
    belts.dispose();
  });

  /*
   * A belt is handed the frame's items with some left out (the near plane's
   * cull, the village's models), in the frame's order; it finds each piece's
   * slope by the piece itself. Whatever the list's order, a piece is never
   * drawn along another's slope.
   */
  it('finds each piece’s own slope whatever is left out of its list, and in any order', () => {
    const { frame, stood, sheared, ground } = scene();
    const orders: (readonly ScatterItem[])[] = [
      stood.filter((_, at) => at % 2 === 0),
      stood.filter((_, at) => at % 3 !== 0),
      [...stood].reverse(),
      // The frame's own items after others that are none of its: marker posts are.
      [{ ...(stood[0] as ScatterItem), kind: 'post', x: 1, z: 1 }, ...stood],
    ];
    for (const items of orders) {
      const belt = new ScatterBelt();
      belt.update(items, frame.camera, sheared);
      let drawn = 0;
      for (const kind of BOUNDARIES) {
        const instances = instancesOf(belt.meshesOf(kind));
        drawn += instances.length;
        expectAlongTheGround(instances, stood, ground);
      }
      expect(drawn).toBe(items.filter(isBoundary).length);
      belt.dispose();
    }
    // A piece that is not the frame's own (a copy of one) has no slope there: level.
    const belt = new ScatterBelt();
    belt.update([{ ...(stood[2] as ScatterItem) }, stood[3] as ScatterItem], frame.camera, sheared);
    const walls = instancesOf(belt.meshesOf('wall'));
    expect(walls).toHaveLength(2);
    expect(walls.map((matrix) => matrix[9] === 0).sort()).toEqual([false, true]);
    belt.dispose();
  });

  /*
   * ⚠️ The slope is carried by no item: an eighth optional field on
   * `ScatterItem` is one more shape of object in a frame's scenery, and
   * `mapped-blobs.test.ts` §"allocates nothing" then goes red. And no ground
   * is asked for it by the renderer, where every height read is a number
   * allocated. It is a number beside the list, in storage every frame lends.
   */
  it('lends every frame the same storage for its slopes, and adds no field to an item', () => {
    const hill = hillRoute();
    const first = frameAt(hill, 1_250);
    const slopes = first.scatterSlopes;
    expect(slopes).toBeInstanceOf(Float32Array);
    expect(first.scatter.filter(isBoundary).length).toBeGreaterThan(20);
    expect((slopes as Float32Array).length).toBeGreaterThanOrEqual(first.scatter.length);
    for (const along of [1_251, 1_300, 200]) {
      const next = frameAt(hill, along);
      // Not an array a frame: the one array, written again.
      expect(next.scatterSlopes).toBe(slopes);
      // And an item is what it was: its place, its turn, its scale and its shape.
      for (const item of next.scatter) {
        if (!isBoundary(item)) continue;
        expect(Object.keys(item)).toEqual(['kind', 'x', 'y', 'z', 'rotation', 'scale', 'variant']);
      }
    }
    // Longer lists than any before are the one thing that grows it, by doubling.
    const mesh = frameAt(hill, 1_250).terrain.mesh;
    const lent = { values: new Float32Array(4) };
    const few = runUpTheHill(hill, 'wall', 14).slice(0, 3);
    standingOnGround(few, mesh, undefined, undefined, BOUNDARY_RUNS, lent);
    expect(lent.values).toHaveLength(4);
    standingOnGround([...few, ...few, ...few], mesh, undefined, undefined, BOUNDARY_RUNS, lent);
    expect(lent.values).toHaveLength(9);
    standingOnGround(
      [...few, ...few, ...few, few[0] as ScatterItem],
      mesh,
      undefined,
      undefined,
      BOUNDARY_RUNS,
      lent,
    );
    expect(lent.values).toHaveLength(18);
  });
});

describe('where the ground under a piece is not one slope — #4774', () => {
  it.each([
    ['front', 0],
    ['back', Math.PI],
  ] as const)(
    'runs a piece whose %s end is past the ground’s edge straight through its middle from its other end',
    (_name, turn) => {
      const hill = hillRoute();
      const mesh = frameAt(hill, 600).terrain.mesh;
      const ground = groundHeightReader(mesh);
      const road = drawnRoadFrame(hill, corridorOrigin(hill), 700);
      if (road === undefined) throw new Error('no road');
      // Square to the road: facing away from it, or turned about to face it.
      const rotation = Math.atan2(road.normalX, road.normalZ) + turn;
      const off = turn === 0 ? 1 : -1;
      let out = 300;
      const at = (): ScatterItem => ({
        kind: 'wall',
        x: road.x + road.normalX * out,
        y: 0,
        z: road.z + road.normalZ * out,
        rotation,
        scale: 1,
        variant: 0,
      });
      // Out to where its outer end is past the ground's last column.
      while (out < 600 && !Number.isNaN(ground(...runEnd(at(), off)))) out += 1;
      const piece = at();
      const middle = ground(piece.x, piece.z);
      const inner = ground(...runEnd(piece, -off));
      // The control: ground under its middle and its inner end, none under its outer.
      expect(Number.isNaN(ground(...runEnd(piece, off)))).toBe(true);
      expect(Number.isNaN(middle)).toBe(false);
      expect(Math.abs(inner - middle)).toBeGreaterThan(0.01);
      const { scatter: stood, scatterSlopes } = stand([piece], mesh);
      // On the ground under its middle, its inner end on its own ground.
      expect(stood[0]?.y).toBeCloseTo(middle, 9);
      expect((scatterSlopes[0] as number) * off).toBeCloseTo((middle - inner) / runHalf(piece), 6);
      // And asked as a rock is, with no run, it stands on the ground under its middle.
      const [level] = standingOnGround([piece], mesh);
      expect(level?.y).toBeCloseTo(middle, 9);
    },
  );

  it.each([
    ['a 10 % hill', hillRoute(), [600, 1_000], undefined],
    ['a 4 % hairpin of 40 m', hairpinRoute(40), [300, 420], { above: 0, hung: 50 }],
    ['a winding road', windingRoute(1_500), [420, 470], { above: 5, hung: 1 }],
  ] as const)(
    'stands a piece turned every way on %s as the rule says, and leaves out only one with an end in the air',
    (_name, profile, alongs, bend) => {
      // Each of the rule's cases, counted: the controls below say which a scene must hold.
      const seen = {
        plain: 0,
        oneEnd: 0,
        neither: 0,
        dipped: 0,
        halfWay: 0,
        otherSheet: 0,
        hung: 0,
      };
      let pieces = 0;
      for (const along of alongs) {
        const frame = frameAt(profile, along);
        const mesh = frame.terrain.mesh;
        const ground = groundHeightReader(mesh);
        const own = (piece: ScatterItem) =>
          groundOf({ corridor: frame.corridor, mesh }, { ...piece, y: ground(piece.x, piece.z) });
        const turned: ScatterItem[] = [];
        for (const base of frame.scatter.slice(0, 300)) {
          for (const scale of [1, 1.5]) {
            for (let turn = 0; turn < 4; turn += 1) {
              turned.push({
                kind: BOUNDARIES[turn % 3] as (typeof BOUNDARIES)[number],
                x: base.x,
                // As a planner hands it on: at the height of the ground there.
                y: ground(base.x, base.z),
                z: base.z,
                rotation: (turn * Math.PI) / 4,
                scale,
                variant: 0,
              });
            }
          }
        }
        const { scatter: stood, scatterSlopes: slopes } = stand(turned, mesh);
        // None left out for its slope: every piece with ground under its middle
        // is there, but one an end of which would hang over another sheet.
        const staying = turned.filter((piece) => runOver(own(piece), piece)?.hangs === false);
        seen.hung += turned.length - staying.length;
        expect(stood).toHaveLength(staying.length);
        for (const [at, item] of stood.entries()) {
          const piece = staying[at] as ScatterItem;
          expect([item.x, item.z, item.kind]).toEqual([piece.x, piece.z, piece.kind]);
          const expected = runOver(own(piece), piece) as RunOnGround;
          expect(clearanceOf(own(piece), item, slopes[at] as number).ends).toBeLessThanOrEqual(
            BOUNDARY_FOOT_METRES * item.scale + 1e-5,
          );
          expect(item.y).toBeCloseTo(expected.y, 6);
          expect(slopes[at]).toBeCloseTo(expected.slope, 6);
          // It follows nothing steeper than it says, whatever is under its ends.
          expect(Math.abs(slopes[at] as number)).toBeLessThanOrEqual(BOUNDARY_STEEPEST + 1e-6);
          pieces += 1;
          if (expected.dippedHalfWay) seen.halfWay += 1;
          const known = expected.evidence.filter(Boolean).length;
          if (expected.dipped) seen.dipped += 1;
          else if (known === 2) seen.plain += 1;
          else if (known === 1) seen.oneEnd += 1;
          else seen.neither += 1;
          const under = [-1, 1].map((sign) => ground(...runEnd(piece, sign)));
          if (
            under.some(
              (end) =>
                Math.abs(end - ground(piece.x, piece.z)) > BOUNDARY_STEEPEST * runHalf(piece),
            )
          ) {
            seen.otherSheet += 1;
          }
        }
      }
      expect(pieces).toBeGreaterThan(2_000);
      expect(seen.plain).toBeGreaterThan(1_500);
      if (bend !== undefined) {
        // At a bend: an end under another leg's sheet, which stays, or over
        // one, which is left out; an end with no evidence; a dip.
        expect(seen.otherSheet).toBeGreaterThanOrEqual(bend.above);
        expect(seen.hung).toBeGreaterThanOrEqual(bend.hung);
        expect(seen.oneEnd).toBeGreaterThan(5);
        expect(seen.dipped).toBeGreaterThan(5);
        expect(seen.halfWay).toBeGreaterThan(5);
      } else {
        // And on a plain hill, where a wall was missing until #4774, none is.
        expect(seen.hung).toBe(0);
      }
    },
  );

  /*
   * #4774's review: an end over another leg's sheet BELOW the piece was drawn
   * straight on through the middle, up to 17.5 m in the air on the hairpin and
   * 9.8 m on the winding road, and every test here agreed with it, being the
   * rule written again. So this asks the ground alone, of what a frame lays.
   */
  it.each([
    ['a 10 % hill', 0, 1_500, hillRoute(), 25, 0.3],
    // In halves, for time (#5173).
    ['a 4 % hairpin of 40 m', 0, 423, hairpinRoute(40), 3, 2],
    ['a 4 % hairpin of 40 m', 426, 850, hairpinRoute(40), 3, 2],
    ['a winding road', 0, 750, windingRoute(1_500), 10, 2],
    ['a winding road', 760, 1_500, windingRoute(1_500), 10, 2],
  ] as const)(
    'leaves no end of a piece a frame lays in the air on %s, from %i m to %i m',
    (_name, from, to, profile, step, deepest) => {
      let pieces = 0;
      let clearBetween = 0;
      for (let along = from; along <= to; along += step) {
        const frame = frameAt(profile, along);
        const slopes = frame.scatterSlopes as ArrayLike<number>;
        const drawn = groundHeightReader(frame.terrain.mesh);
        for (const [at, item] of frame.scatter.entries()) {
          if (!isBoundary(item)) continue;
          pieces += 1;
          const ground = groundOf({ corridor: frame.corridor, mesh: frame.terrain.mesh }, item);
          const foot = BOUNDARY_FOOT_METRES * item.scale;
          const { ends, buried } = clearanceOf(ground, item, slopes[at] as number);
          const { between } = clearanceOf(drawn, item, slopes[at] as number);
          const where = `${item.kind} at ${String(along)} m`;
          expect(ends, where).toBeLessThanOrEqual(foot + 1e-5);
          // Nor is it in the ground: its middle no deeper than this.
          expect(buried, where).toBeLessThanOrEqual(deepest);
          if (between > 2 * foot) clearBetween += 1;
        }
      }
      expect(pieces).toBeGreaterThan(1_000);
      // ⚠️ What is left: a sliver of a lower sheet between a piece's ends,
      // which no reading of five heights sees. Held to one piece in 1 000.
      expect(clearBetween / pieces).toBeLessThan(1 / 1_000);
    },
  );

  /*
   * #4810: roads no number here was chosen on, and the ground asked as it is
   * drawn: the highest triangle over a point, and not which sheet of it the
   * rule would call the piece's own ({@link groundOf} is that rule's).
   */
  it.each(
    (
      [
        ['a hairpin of 12 m to the left', hairpinRoute(12, 'left')],
        ['a hairpin of 12 m to the right', hairpinRoute(12, 'right')],
        ['a loop of two 30 m bends', stadiumRoute(30)],
        ['a road that crosses itself', crossingRoute()],
      ] as const
    ).flatMap(([name, profile]) => {
      // In halves, for time (#5173), each on the one 3 m grid.
      const half = 3 * Math.round(profile.totalDistance / 6);
      return [
        [name, 'the first', profile, 0, half] as const,
        [name, 'the second', profile, half, profile.totalDistance as number] as const,
      ];
    }),
  )(
    'nor any point of one ahead of the rider over the drawn ground on %s, %s half',
    (_name, _half, profile, from, to) => {
      let pieces = 0;
      let clear = 0;
      for (let along = from; along < to; along += 3) {
        const { scatter, scatterSlopes, camera, terrain } = frameAt(profile, along);
        const drawn = groundHeightReader(terrain.mesh);
        for (const [at, item] of scatter.entries()) {
          if (!isBoundary(item)) continue;
          const ahead =
            (item.x - camera.x) * camera.headingX + (item.z - camera.z) * camera.headingZ;
          if (ahead < -BOUNDARY_PIECE_METRES) continue;
          pieces += 1;
          const foot = BOUNDARY_FOOT_METRES * item.scale;
          const { ends, between } = clearanceOf(drawn, item, scatterSlopes?.[at] as number);
          expect(ends, `${item.kind} at ${String(along)} m`).toBeLessThanOrEqual(foot + 1e-4);
          if (between > 2 * foot) clear += 1;
        }
      }
      expect(pieces).toBeGreaterThan(5_000);
      expect(clear / pieces).toBeLessThan(1 / 1_000);
    },
  );

  // #4882: only the line beside a piece excuses its end. That line runs on
  // across the hairpin's other leg, and a piece there is behind it by more.
  it('leaves out a wall over the edge of a sheet, however it lies to the line the ground starts on', () => {
    const frame = frameAt(hairpinRoute(40), 340);
    const mesh = frame.terrain.mesh;
    const ground = groundHeightReader(mesh);
    const [first] = frame.corridor.centre;
    if (first === undefined) throw new Error('no road');
    const walls: ScatterItem[] = [];
    for (let east = -160; east <= 160; east += 4) {
      for (let north = -160; north <= 160; north += 8) {
        const [x, z] = [first.x + east, first.z + north];
        const y = ground(x, z);
        if (Number.isNaN(y)) continue;
        walls.push({ kind: 'wall', x, y, z, rotation: 0, scale: 1, variant: 0 });
      }
    }
    const { scatter: stood, scatterSlopes: slopes } = stand(walls, mesh);
    expect(stood.length).toBeGreaterThan(1_000);
    expect(walls.length - stood.length).toBeGreaterThan(20);
    for (const [at, wall] of stood.entries()) {
      const planned = { ...wall, y: ground(wall.x, wall.z) };
      const own = groundOf({ corridor: frame.corridor, mesh }, planned);
      expect(clearanceOf(own, wall, slopes[at] as number).ends).toBeLessThanOrEqual(
        BOUNDARY_FOOT_METRES + 1e-5,
      );
    }
  });

  // #4882: the limits on which of two legs' ground is a wall's own, by the height it was planned at.
  describe('stands a wall on the lower of two sheets only down to where it stops following ground', () => {
    const reach = BOUNDARY_STEEPEST * (BOUNDARY_PIECE_METRES / 2);
    interface Site {
      readonly x: number;
      readonly z: number;
      readonly lower: number;
      readonly upper: number;
    }
    /** The place in halves, west to east, for time (#5173): each looked over by its own case. */
    const HALVES = [
      ['the west', -120, 0],
      ['the east', 8, 120],
    ] as const;
    let drawn: ReturnType<typeof frameAt> | undefined;
    const found = new Map<number, readonly Site[]>();
    /** Every place with a lower and a higher sheet, more than 6 m apart, under the middle and both ends alike. */
    const sitesIn = (from: number, to: number): readonly Site[] => {
      const already = found.get(from);
      if (already !== undefined) return already;
      const frame = (drawn ??= frameAt(hairpinRoute(40), 340));
      const mesh = frame.terrain.mesh;
      const [first] = frame.corridor.centre;
      if (first === undefined) throw new Error('no road');
      const sites: Site[] = [];
      for (let east = from; east <= to; east += 8) {
        for (let north = -20; north <= 220; north += 8) {
          const [x, z] = [first.x + east, first.z + north];
          const [low, high] = [Math.min, Math.max].map((of) =>
            [z, z - 4, z + 4].map((at) => of(...sheetsOver(mesh, x, at))),
          ) as [number[], number[]];
          const [lower, upper] = [low[0] as number, high[0] as number];
          const level = (sheet: number[], under: number) =>
            sheet.every((height) => Math.abs(height - under) < 1.5);
          if (!(upper - lower > 6) || !level(low, lower) || !level(high, upper)) continue;
          sites.push({ x, z, lower, upper });
        }
      }
      found.set(from, sites);
      return sites;
    };
    const twoSheets = (): { readonly mesh: TerrainMesh; readonly sites: readonly Site[] } => {
      const sites = HALVES.flatMap(([, from, to]) => sitesIn(from, to));
      if (drawn === undefined) throw new Error('no frame');
      return { mesh: drawn.terrain.mesh, sites };
    };

    it.each(HALVES)('some of them in %s', (_name, from, to) => {
      expect(sitesIn(from, to).length).toBeGreaterThan(0);
    });

    it('of which there are many places', () => {
      expect(twoSheets().sites.length).toBeGreaterThan(50);
    });

    // A case a height, for time (#5173).
    it.each([
      // Its own may lie this far under the height it was planned at, and no further.
      ['reach less a hand over the lower', 'lower', reach - 0.1],
      ['reach and a hand over the lower', 'upper', reach + 0.1],
      // And with both over that height it is the lower, however near or far.
      ['0.9 m under the lower', 'lower', -0.9],
      ['1.1 m under the lower', 'lower', -1.1],
      ['20 m under the lower', 'lower', -20],
    ] as const)('planned %s, on the %s', (_name, sheet, over) => {
      const { mesh, sites } = twoSheets();
      for (const site of sites) {
        const planned = site.lower + over;
        const wall = { kind: 'wall', x: site.x, y: planned, z: site.z } as const;
        const { scatter } = stand([{ ...wall, rotation: 0, scale: 1, variant: 0 }], mesh);
        const stood = scatter[0]?.y ?? Number.NaN;
        expect(Math.abs(stood - site[sheet]), `planned at ${String(planned)}`).toBeLessThan(2);
      }
    });
  });

  it('and with three sheets over that height, on the lowest of them', () => {
    const { corridor, terrain } = frameAt(windingRoute(1_500, 80, 200), 300);
    const [first] = corridor.centre;
    if (first === undefined) throw new Error('no road');
    const [x, z] = [first.x - 8, first.z + 44];
    const sheets = [...sheetsOver(terrain.mesh, x, z)].sort((a, b) => a - b);
    const [lowest, middle, highest] = sheets as [number, number, number];
    // The control: three of them, and well apart.
    expect(sheets).toHaveLength(3);
    expect(middle - lowest).toBeGreaterThan(30);
    expect(highest - middle).toBeGreaterThan(2);
    const wall = { kind: 'wall', x, z, rotation: 0, scale: 1, variant: 0 } as const;
    const { scatter } = stand([{ ...wall, y: lowest - 1.1 }], terrain.mesh);
    expect(scatter[0]?.y).toBeGreaterThan(lowest - 2);
    expect(scatter[0]?.y).toBeLessThan(lowest + 2);
  });

  it('lowers the higher end into a dip deeper than its foot, then the two together', () => {
    // Heights under the back, the middle and the front of a piece 8 m long, by hand.
    // Half way to an end the ground is half way there, unless it is given.
    const over = (
      back: number,
      middle: number,
      front: number,
      halfBack = (back + middle) / 2,
      halfFront = (front + middle) / 2,
    ): RunOnGround =>
      runOver((_x, z) => [back, halfBack, middle, halfFront, front][z / 2 + 2] as number, {
        x: 0,
        z: 0,
        rotation: 0,
        scale: 1,
      }) as RunOnGround;
    // A slope: each end on its ground.
    expect(over(-1, 0, 1)).toMatchObject({ y: 0, slope: 0.25, back: -1, front: 1 });
    // A brink: both ends on their ground, its middle in the bank.
    expect(over(0, 0, -1.5)).toMatchObject({ y: -0.75, back: 0, front: -1.5 });
    // A step up under one end: that end lowered, the other where it was.
    const stepped = over(-1, 0, 3);
    expect(stepped.back).toBe(-1);
    expect(stepped.y).toBeCloseTo(BOUNDARY_FOOT_METRES, 12);
    // A dip between two ends as high: both lowered, level.
    const dip = over(1, 0, 1);
    expect(dip.slope).toBeCloseTo(0, 12);
    expect(dip.y).toBeCloseTo(BOUNDARY_FOOT_METRES, 12);
    // An end over another sheet: no evidence, straight through the middle.
    expect(over(-1, 0, 9)).toMatchObject({
      y: 0,
      back: -1,
      front: 1,
      evidence: [true, false],
      hangs: false,
    });
    // And over one below it: the end would hang, so the piece is left out.
    expect(over(-1, 0, -9)).toMatchObject({ evidence: [true, false], hangs: true });
    // Over no ground there is nothing for it to hang above.
    expect(over(-1, 0, Number.NaN)).toMatchObject({ front: 1, hangs: false });
    // #4810: a fold half way to its back: that end down until the foot is in it.
    const fold = over(0, 0, 0, -1);
    expect(fold.front).toBe(0);
    expect((3 * fold.back + fold.front) / 4).toBeCloseTo(-1 + BOUNDARY_FOOT_METRES, 12);
    expect(fold).toMatchObject({ dippedHalfWay: true, hangs: false });
    // And further down than the ground it follows there it is another leg's: left as it was.
    expect(over(0, 0, 0, -2.1)).toMatchObject({ y: 0, slope: 0, dippedHalfWay: false });
  });
});

describe('nothing comes and goes, and nothing moves that its ground did not — #4774', () => {
  /*
   * #4740's limit left a piece out where the ground under an end fell past
   * it, and that ground drifts a little between frames as the rows of the
   * drawn ground move with the rider: at bends a piece close ahead came and
   * went. Now nothing is left out for a slope, and where a piece stands is
   * continuous in the five heights it reads. Until #4882 one still came and
   * went with another leg's sheet, as that came over it, or past the line this
   * frame's ground starts on, and left it; now it stands on its own ground
   * (`landform.ts` §`ownGround`, §`endGround`). Nor is one gone for want of
   * ground under its middle: until #4789 the ground inside a bend opened for
   * some metres of riding where the dense rows end.
   */
  function* metreByMetre(profile: RouteProfile, from: number, to: number) {
    interface Seen {
      /** Under its back, its middle, its front, and half way to each. */
      readonly under: readonly number[];
      readonly ends: readonly [number, number];
      readonly evidence: readonly boolean[];
    }
    // A frame does not say the height a piece was planned at, only where it
    // stands, which with a dip under it can be nearer another leg's sheet than
    // its own. So where the sheet by that is not the one it stands on, it is
    // asked for by a height that is only each one's: a hair under a metre below,
    // or under half a one where ground was sunk (`landform.ts` §`OWN_BY_SUNKEN_METRES`).
    const groundUnder = (item: ScatterItem, frame: Frame) => {
      const drawn = { corridor: frame.corridor, mesh: frame.terrain.mesh };
      const off = (ground: ReturnType<typeof groundOf>): number =>
        Math.abs((runOver(ground, item) as RunOnGround).y - item.y);
      const nearest = groundOf(drawn, item);
      if (off(nearest) < 1e-5) return nearest;
      return sheetsOver(drawn.mesh, item.x, item.z)
        .map((height) =>
          groundOf(drawn, { ...item, y: height - (drawn.mesh.sunken ? 0.499 : 0.999) }),
        )
        .reduce((best, next) => (off(next) < off(best) ? next : best), nearest);
    };
    const underOf = (item: ScatterItem, ground: ReturnType<typeof groundOf>): Seen['under'] => {
      return [
        ground(...runEnd(item, -1)),
        ground(item.x, item.z),
        ...[1, -0.5, 0.5].map((sign) => ground(...runEnd(item, sign))),
      ];
    };
    let before = new Map<string, Seen>();
    const last = new Map<string, number>();
    let pairs = 0;
    let moved = 0;
    let furthest = 0;
    let evidenceChanged = 0;
    for (let along = from; along <= to; along += 1) {
      if (along > from && (along - from) % PART_METRES === 0) yield;
      const frame = frameAt(profile, along);
      const slopes = frame.scatterSlopes as ArrayLike<number>;
      const now = new Map<string, Seen>();
      for (const [at, item] of frame.scatter.entries()) {
        if (!isBoundary(item)) continue;
        const key = `${item.kind}:${item.x.toFixed(3)}:${item.z.toFixed(3)}`;
        const ground = groundUnder(item, frame);
        const expected = runOver(ground, item) as RunOnGround;
        // It is on the ground it is read against, whichever leg's that is.
        expect(item.y).toBeCloseTo(expected.y, 4);
        const here: Seen = {
          under: underOf(item, ground),
          ends: drawnEnds(item, slopes[at] as number),
          evidence: [...expected.evidence, ...expected.halfWay],
        };
        now.set(key, here);
        const was = before.get(key);
        if (was === undefined) continue;
        if (here.evidence.some((known, k) => known !== was.evidence[k])) {
          evidenceChanged += 1;
          continue;
        }
        pairs += 1;
        // How far the ground it reads moved: an end over none reads as not moving.
        const moves = here.under.map((height, k) => {
          const change = Math.abs(height - (was.under[k] as number));
          return Number.isNaN(change) ? 0 : change;
        });
        const [back, middle, front, halfBack, halfFront] = moves as [
          number,
          number,
          number,
          number,
          number,
        ];
        // An end is four thirds as far from its middle as where the line meets a dip half way there.
        const allowed = back + 2 * middle + front + (4 / 3) * (halfBack + halfFront);
        const jump = Math.max(
          Math.abs(here.ends[0] - was.ends[0]),
          Math.abs(here.ends[1] - was.ends[1]),
        );
        // No end moves further than the ground under the piece did.
        expect(jump).toBeLessThanOrEqual(allowed + 1e-4);
        if (jump > 0.25) moved += 1;
        furthest = Math.max(furthest, jump);
      }
      // And none is there, gone and there again.
      for (const key of now.keys()) {
        const was = last.get(key);
        last.set(key, along);
        expect(was === undefined || was === along - 1, `${key} at ${String(along)} m`).toBe(true);
      }
      before = now;
    }
    return { pairs, moved, furthest, evidenceChanged };
  }

  /** How much of a ride one case rides, in metres, for time (#5173): each frame is held to the last. */
  const PART_METRES = 50;
  const rides = (
    [
      ['a 4 % hairpin of 40 m', hairpinRoute(40), 250, 400, 0.5],
      // #4789: it stepped 0.84 m here until the ground stopped opening, and 0.31 m since.
      ['a winding road', windingRoute(1_500), 380, 530, 0.25],
    ] as const
  ).map(([name, profile, from, to, steps]) => {
    const walk = inParts(() => metreByMetre(profile, from, to));
    return [name, walk, (to - from) / PART_METRES, steps] as const;
  });

  // Each ride's cases together, so no other ride's frames come between its own.
  describe.each(rides)('frame by frame, a metre at a time, on %s', (_name, walk, parts, steps) => {
    it.each(Array.from({ length: parts - 1 }, (_, part) => part + 1))('part %i', (part) => {
      walk.to(part);
    });

    it('to its end', () => {
      const { pairs, moved, furthest, evidenceChanged } = walk.end();
      expect(pairs).toBeGreaterThan(10_000);
      // The control: this is a place where the drawn ground itself steps
      // between frames, a sheet of another leg's coming over a piece's end, so
      // pieces do move here, with it, and an end's evidence does come and go.
      expect(moved).toBeGreaterThan(0);
      expect(furthest).toBeGreaterThan(steps);
      expect(evidenceChanged).toBeGreaterThan(0);
    });
  });
});

describe('which structures follow the ground along their length — #4740, #4774', () => {
  const of = (kind: ScatterItem['kind'], scale: number): number | undefined =>
    BOUNDARY_RUNS.halfOf({ kind, x: 0, y: 0, z: 0, rotation: 0, scale, variant: 0 });

  it('is a wall, a hedge and a fence, each half its piece at its scale, and nothing else', () => {
    for (const kind of BOUNDARIES) {
      expect(of(kind, 1)).toBe(BOUNDARY_PIECE_METRES / 2);
      expect(of(kind, 1.5)).toBe((BOUNDARY_PIECE_METRES / 2) * 1.5);
    }
    for (const kind of ['building', 'shed', 'signpost', 'rock', 'tree-conifer'] as const) {
      expect(of(kind, 1)).toBeUndefined();
    }
    // The foot at a piece's own scale: of a piece 4 m either side of its middle.
    expect(BOUNDARY_RUNS.footPerMetre * (BOUNDARY_PIECE_METRES / 2)).toBeCloseTo(
      BOUNDARY_FOOT_METRES,
      12,
    );
    expect(BOUNDARY_RUNS.steepest).toBe(BOUNDARY_STEEPEST);
  });
});
