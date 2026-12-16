// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A mapped pool on the drawn ground under its WHOLE footprint — #4357.
 *
 * `mapped-pools.ts` §`layOnDrawnGround` first read the drawn ground under the
 * points of a pool's outline alone. The ground is flat only between its own
 * vertices, so between two corners of a pool it rose and fell as it liked: a
 * skirt in the air along a side, ground through the water. These read the
 * pool back as a frame hands it to the renderer, against the ground that
 * frame draws.
 *
 * Every fixture is arithmetic beside a test road: no OpenStreetMap data and
 * nothing here is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

import { landBeside, rectangleBeside, ringBeside } from './footprint-fixtures-testing';
import { landClassMask, type LandClassMask } from './land-class';
import { groundHeightReader, type TerrainMesh } from './landform';
import {
  POOL_GROUND_HOLD_METRES,
  POOL_PROBE_SPACING_METRES,
  POOL_PROBES_MAX,
  POOL_REREAD_FRAMES,
  POOL_STAND_MAX_METRES,
  POOL_WATER_CLEAR_METRES,
  POOL_WATER_LIFT_METRES,
  poolProbes,
  poolsInView,
} from './mapped-pools';
import { northRoute, rollingRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, type CorridorOrigin } from './terrain';
import type { PoolSurface } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

function corridorOf(
  origin: CorridorOrigin,
  landUse: readonly LandUseFeature[],
  residential = false,
): WorldCorridor {
  const town: LandUseFeature = {
    layer: 'landuse',
    kind: 'residential',
    rings: [Float32Array.of(-9_000, -9_000, 9_000, -9_000, 9_000, 9_000, -9_000, 9_000)],
  };
  return {
    routeId: 'mapped-pools-footprint',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -9_000, maxX: 9_000, minZ: -9_000, maxZ: 9_000 }],
    landUse: residential ? [town, ...landUse] : landUse,
    buildings: [],
    paths: [],
    streets: [],
  };
}

function frameAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  corridor: WorldCorridor,
  land: LandClassMask,
  odometer: number,
): ReturnType<typeof sceneFrame> {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    worldCorridor: corridor,
    landClass: land,
  });
}

describe('where the drawn ground is read under a pool — #4357', () => {
  const outline = Float32Array.of(0, 0, 10, 0, 10, 5, 0, 5);
  const coping = Float32Array.of(-0.4, -0.4, 10.4, -0.4, 10.4, 5.4, -0.4, 5.4);
  const probes = poolProbes(outline, coping);
  const pairs = Array.from({ length: probes.length / 2 }, (_, at): readonly [number, number] => [
    probes[at * 2] as number,
    probes[at * 2 + 1] as number,
  ]);

  it('at its outline’s points first, then its coping’s outer edge’s', () => {
    expect(Array.from(probes.subarray(0, 8))).toEqual(Array.from(outline));
    expect(Array.from(probes.subarray(8, 16))).toEqual(Array.from(coping));
  });

  it('along the coping’s outer edge, no further apart than the spacing', () => {
    // Each side of the outer edge, walked: the next reading is never past a spacing on.
    for (const [x, z, dx, dz, length] of [
      [-0.4, -0.4, 1, 0, 10.8],
      [10.4, -0.4, 0, 1, 5.8],
      [-0.4, 5.4, 1, 0, 10.8],
      [-0.4, -0.4, 0, 1, 5.8],
    ] as const) {
      const along = pairs
        .filter(([px, pz]) => Math.abs((px - x) * dz - (pz - z) * dx) < 1e-4)
        .map(([px, pz]) => (px - x) * dx + (pz - z) * dz)
        .sort((a, b) => a - b);
      expect(along[0]).toBeCloseTo(0, 4);
      expect(along[along.length - 1]).toBeCloseTo(length, 4);
      for (let at = 1; at < along.length; at += 1) {
        expect((along[at] as number) - (along[at - 1] as number)).toBeLessThanOrEqual(
          POOL_PROBE_SPACING_METRES + 1e-4,
        );
      }
    }
  });

  it('and across its water, every part of it within a spacing of a reading', () => {
    for (let x = 0.25; x < 10; x += 0.5) {
      for (let z = 0.25; z < 5; z += 0.5) {
        const nearest = Math.min(...pairs.map(([px, pz]) => Math.hypot(px - x, pz - z)));
        expect(nearest).toBeLessThanOrEqual(POOL_PROBE_SPACING_METRES);
      }
    }
    // The control: with the outline and the coping alone, the middle is 2.5 m from any.
    expect(
      Math.min(...pairs.slice(0, 8).map(([px, pz]) => Math.hypot(px - 5, pz - 2.5))),
    ).toBeGreaterThan(POOL_PROBE_SPACING_METRES);
  });

  it('reads no point of an L-shaped pool’s water outside it', () => {
    // 12 m by 12 m with its far quarter cut away.
    const bent = Float32Array.of(0, 0, 12, 0, 12, 6, 6, 6, 6, 12, 0, 12);
    const all = poolProbes(bent, bent);
    let inside = 0;
    for (let at = 24; at < all.length; at += 2) {
      const x = all[at] as number;
      const z = all[at + 1] as number;
      // On the outline itself, or in the L: never in the quarter cut away.
      expect(x > 6 + 1e-4 && z > 6 + 1e-4).toBe(false);
      if (x > 0 && x < 12 && z > 0 && z < 12 && x !== 6 && z !== 6) inside += 1;
    }
    expect(inside).toBeGreaterThan(20);
  });

  it('a wide pool an eighth of its span apart, and no pool at more than POOL_PROBES_MAX', () => {
    // 48 m square: 6 m apart, so 8 by 8 across its water and 7 more a side.
    const wide = poolProbes(
      Float32Array.of(0, 0, 48, 0, 48, 48, 0, 48),
      Float32Array.of(0, 0, 48, 0, 48, 48, 0, 48),
    );
    expect(wide.length / 2).toBe(4 + 4 + 64 + 4 * 7);
    // A saw of 64 points, 60 m long with 25 m teeth: 1.6 km of edge.
    const saw: number[] = [];
    for (let tooth = 0; tooth < 32; tooth += 1) saw.push(tooth * 1.9, 0, tooth * 1.9 + 0.9, 25);
    const sawn = poolProbes(Float32Array.from(saw), Float32Array.from(saw));
    expect(sawn.length / 2).toBe(POOL_PROBES_MAX);
  });
});

describe('a pool laid on rolling ground, no close pass — #4357', () => {
  const profile = rollingRoute();
  const origin = corridorOrigin(profile);
  const pools: LandUseFeature[] = [];
  for (let along = 30; along < profile.totalDistance - 30; along += 40) {
    for (const side of [1, -1]) {
      pools.push({
        layer: 'water',
        kind: 'swimming_pool',
        rings: [ringBeside(profile, origin, rectangleBeside(along, side * 26, 12, 6))],
      });
    }
  }
  const corridor = corridorOf(origin, pools);
  const land = landClassMask(corridor);

  it('reaches the ground with its skirt along every side, and keeps the ground under its water', () => {
    // Read under the outline's points alone: a skirt 1.33 m off the ground,
    // the ground 0.88 m over the coping and 0.21 m through the water.
    let seen = 0;
    for (let at = 20; at < profile.totalDistance - 20; at += 60) {
      const frame = frameAt(profile, origin, corridor, land, at);
      const ground = groundHeightReader(frame.terrain.mesh);
      const drawn = poolsInView(
        // Its own corridor a frame: each pool laid by this frame, none kept.
        { ...corridor },
        profile,
        origin,
        scatterSeed(profile),
        land,
        frame.camera.x,
        frame.camera.z,
        frame.terrain.mesh,
      );
      for (const pool of drawn) {
        const points = pool.ring.length / 2;
        for (let point = 0; point < points; point += 1) {
          const next = (point + 1) % points;
          // Along the coping's outer edge, where the skirt stands, each quarter of a side.
          for (const share of [0, 0.25, 0.5, 0.75]) {
            const under = ground(
              (pool.outer[point * 2] as number) * (1 - share) +
                (pool.outer[next * 2] as number) * share,
              (pool.outer[point * 2 + 1] as number) * (1 - share) +
                (pool.outer[next * 2 + 1] as number) * share,
            );
            expect(pool.foot).toBeLessThan(under);
            expect(pool.edge).toBeGreaterThan(under);
          }
        }
        // Across the water: each of its triangles, a sixth of a side apart.
        for (let at3 = 0; at3 < pool.indices.length; at3 += 3) {
          const [a, b, c] = [0, 1, 2].map((corner) => pool.indices[at3 + corner] as number) as [
            number,
            number,
            number,
          ];
          for (let u = 0; u <= 6; u += 1) {
            for (let v = 0; v <= 6 - u; v += 1) {
              const w = 6 - u - v;
              const under = ground(
                ((pool.ring[a * 2] as number) * u +
                  (pool.ring[b * 2] as number) * v +
                  (pool.ring[c * 2] as number) * w) /
                  6,
                ((pool.ring[a * 2 + 1] as number) * u +
                  (pool.ring[b * 2 + 1] as number) * v +
                  (pool.ring[c * 2 + 1] as number) * w) /
                  6,
              );
              expect(pool.water).toBeGreaterThan(under);
            }
          }
        }
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(150);
  });
});

describe('a pool kept, laid again, or not drawn as the ground under it moves — #4357', () => {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  // 25 m along the road by 12 m across it, 28 to 40 m out on its right.
  const feature = landBeside(profile, origin, 'water', 'swimming_pool', 1_200, 1_225, 28, 40);
  const land = landClassMask(corridorOf(origin, [feature], true));
  const seed = scatterSeed(profile);

  /** A frame's ground with the pool 20 m ahead, copied out of its lent storage. */
  function groundOf(): { readonly mesh: TerrainMesh; readonly x: number; readonly z: number } {
    const frame = frameAt(profile, origin, corridorOf(origin, [feature], true), land, 1_192);
    return {
      mesh: { ...frame.terrain.mesh, vertices: Float32Array.from(frame.terrain.mesh.vertices) },
      x: frame.camera.x,
      z: frame.camera.z,
    };
  }

  /**
   * `mesh` again, a ground of its own, with every vertex within 8 m of the
   * pool's middle moved by `move`: the ground under the middle of its long
   * sides and its water, 12.5 m from its corners, which stay where they were.
   */
  function movedUnder(
    mesh: TerrainMesh,
    pool: PoolSurface,
    move: (height: number) => number,
  ): TerrainMesh {
    const vertices = Float32Array.from(mesh.vertices);
    let moved = 0;
    for (let vertex = 0; vertex < vertices.length / 3; vertex += 1) {
      const dx = (vertices[vertex * 3] as number) - pool.centreX;
      const dz = (vertices[vertex * 3 + 2] as number) - pool.centreZ;
      if (Math.hypot(dx, dz) > 8) continue;
      vertices[vertex * 3 + 1] = move(vertices[vertex * 3 + 1] as number);
      moved += 1;
    }
    expect(moved).toBeGreaterThan(5);
    return { ...mesh, vertices };
  }

  /** A corridor of its own, and so pools nothing has laid yet; and how to ask it for the one pool. */
  function asker(at: { readonly x: number; readonly z: number }) {
    const corridor = corridorOf(origin, [feature], true);
    return (mesh: TerrainMesh): PoolSurface | undefined =>
      poolsInView(corridor, profile, origin, seed, land, at.x, at.z, mesh)[0];
  }

  /** The highest and lowest of `mesh` under the pool's footprint. */
  function under(mesh: TerrainMesh, pool: PoolSurface): { high: number; low: number } {
    const ground = groundHeightReader(mesh);
    const probes = poolProbes(pool.ring, pool.outer);
    let high = Number.NEGATIVE_INFINITY;
    let low = Number.POSITIVE_INFINITY;
    for (let at = 0; at < probes.length; at += 2) {
      const height = ground(probes[at] as number, probes[at + 1] as number);
      high = Math.max(high, height);
      low = Math.min(low, height);
    }
    return { high, low };
  }

  it('lays its skirt under ground that falls away between its corners', () => {
    const { mesh, x, z } = groundOf();
    const first = asker({ x, z })(mesh) as PoolSurface;
    expect(first).toBeDefined();
    const fallen = movedUnder(mesh, first, (height) => height - 1);
    const laid = asker({ x, z })(fallen) as PoolSurface;
    expect(laid).toBeDefined();
    const ground = under(fallen, laid);
    // The ground under its corners has not moved, so nor has its water …
    expect(laid.water).toBeCloseTo(first.water, 4);
    // … and its skirt has gone down after the ground between them.
    expect(ground.low).toBeLessThan(under(mesh, first).low - 0.9);
    expect(laid.foot).toBeLessThan(ground.low);
    expect(groundHeightReader(fallen)(laid.centreX, laid.centreZ)).toBeLessThan(laid.water - 0.9);
  });

  it('lifts its water over ground that rises between its corners', () => {
    const { mesh, x, z } = groundOf();
    const first = asker({ x, z })(mesh) as PoolSurface;
    const risen = movedUnder(mesh, first, (height) => height + 0.5);
    const laid = asker({ x, z })(risen) as PoolSurface;
    expect(laid.water - under(risen, laid).high).toBeCloseTo(POOL_WATER_LIFT_METRES, 4);
    expect(laid.water).toBeGreaterThan(first.water + 0.4);
  });

  it('draws no pool whose coping would stand more than a storey over the ground', () => {
    const { mesh, x, z } = groundOf();
    const first = asker({ x, z })(mesh) as PoolSurface;
    const stood = first.edge - under(mesh, first).low;
    expect(stood).toBeLessThan(POOL_STAND_MAX_METRES);
    // The ground between its corners falls until it stands 0.2 m too high.
    const fall = POOL_STAND_MAX_METRES - stood + 0.2;
    const deep = movedUnder(mesh, first, () => first.edge - stood - fall);
    expect(first.edge - under(deep, first).low).toBeGreaterThan(POOL_STAND_MAX_METRES);
    expect(asker({ x, z })(deep)).toBeUndefined();
    // The control: 0.4 m less of a fall, and it is drawn, on that ground.
    const shallow = movedUnder(mesh, first, () => first.edge - stood - fall + 0.4);
    const laid = asker({ x, z })(shallow) as PoolSurface;
    expect(laid).toBeDefined();
    expect(laid.edge - under(shallow, laid).low).toBeLessThanOrEqual(POOL_STAND_MAX_METRES);
    expect(laid.edge - under(shallow, laid).low).toBeGreaterThan(POOL_STAND_MAX_METRES - 0.3);
  });

  it('keeps a pool it has drawn while it stands within the hold of too high', () => {
    const { mesh, x, z } = groundOf();
    const first = asker({ x, z })(mesh) as PoolSurface;
    const stood = first.edge - under(mesh, first).low;
    const fallenTo = (over: number): TerrainMesh =>
      movedUnder(mesh, first, () => first.edge - stood - (POOL_STAND_MAX_METRES - stood + over));
    // Drawn 0.02 m under the most it may stand; then the ground falls 0.04 m more.
    const ask = asker({ x, z });
    expect(ask(fallenTo(-0.02))).toBeDefined();
    const past = fallenTo(0.02);
    for (let frame = 0; frame < POOL_REREAD_FRAMES * 2; frame += 1) {
      expect(ask(past)).toBeDefined();
    }
    // The control: a pool first seen on that ground is not drawn …
    expect(asker({ x, z })(past)).toBeUndefined();
    // … and the kept one goes once the ground is past the hold as well.
    const gone = fallenTo(POOL_GROUND_HOLD_METRES + 0.02);
    const answers = Array.from({ length: POOL_REREAD_FRAMES }, () => ask(gone));
    expect(answers[answers.length - 1]).toBeUndefined();
    expect(answers.filter((each) => each === undefined).length).toBeGreaterThan(0);
  });

  it('holds a kept pool to the limit too, by the surface it hands back', () => {
    const { mesh, x, z } = groundOf();
    const first = asker({ x, z })(mesh) as PoolSurface;
    const stood = first.edge - under(mesh, first).low;
    const fallenTo = (over: number): TerrainMesh =>
      movedUnder(mesh, first, () => first.edge - stood - (POOL_STAND_MAX_METRES - stood + over));
    const ask = asker({ x, z });
    expect(ask(fallenTo(-0.02))).toBeDefined();
    // Laid again 0.04 m past the limit, inside the hold, on its turn.
    const past = fallenTo(0.04);
    let laid: PoolSurface | undefined;
    for (let frame = 0; frame < POOL_REREAD_FRAMES; frame += 1) laid = ask(past);
    expect((laid as PoolSurface).edge - under(past, first).low).toBeCloseTo(
      POOL_STAND_MAX_METRES + 0.04,
      3,
    );
    // Then all the ground sinks 0.04 m: laid afresh it stands as it did, and
    // the surface it has, 0.04 m higher, would stand 0.08 m past the limit.
    const sunk: TerrainMesh = {
      ...past,
      vertices: past.vertices.map((value, at) => (at % 3 === 1 ? value - 0.04 : value)),
    };
    const kept = ask(sunk) as PoolSurface;
    expect(kept).toBeDefined();
    expect(kept.edge - under(sunk, first).low).toBeLessThanOrEqual(
      POOL_STAND_MAX_METRES + POOL_GROUND_HOLD_METRES + 1e-4,
    );
  });

  it('draws no pool, on any frame, whose corners are on the ground and whose middle is off it', () => {
    const { mesh, x, z } = groundOf();
    const ask = asker({ x, z });
    const first = ask(mesh) as PoolSurface;
    expect(first).toBeDefined();
    // No ground under the middle of its sides and its water; its corners keep theirs.
    const holed = movedUnder(mesh, first, () => Number.NaN);
    const reader = groundHeightReader(holed);
    expect(Number.isNaN(reader(first.centreX, first.centreZ))).toBe(true);
    for (let point = 0; point < first.ring.length / 2; point += 1) {
      const corner = reader(first.ring[point * 2] as number, first.ring[point * 2 + 1] as number);
      expect(Number.isNaN(corner)).toBe(false);
    }
    // Its outline's ground has not moved, so the hole is found on its turn,
    // within POOL_REREAD_FRAMES …
    let kept = 0;
    while (kept < POOL_REREAD_FRAMES && ask(holed) !== undefined) kept += 1;
    expect(kept).toBeLessThan(POOL_REREAD_FRAMES);
    // … and from then on the pool it had drawn is never handed back between
    // its turns: before, seven frames in every eight.
    for (let frame = 0; frame < POOL_REREAD_FRAMES * 2; frame += 1) {
      expect(ask(holed)).toBeUndefined();
    }
    // The control: the ground back under it, and it is drawn again at once.
    expect(ask(mesh)).toBeDefined();
  });

  it('reads a pool’s whole footprint again once its outline is back on the ground', () => {
    const { mesh, x, z } = groundOf();
    const ask = asker({ x, z });
    const first = ask(mesh) as PoolSurface;
    // No ground anywhere, so none under its outline: not drawn.
    const none: TerrainMesh = { ...mesh, rows: 1 };
    expect(ask(none)).toBeUndefined();
    // Its outline back on the same ground, its middle still off it: the
    // frame after is not its turn, and must not hand back what it once drew.
    const holed = movedUnder(mesh, first, () => Number.NaN);
    expect(ask(holed)).toBeUndefined();
  });

  it('takes a pool that comes back onto the ground as one first seen, with no hold on the limit', () => {
    const { mesh, x, z } = groundOf();
    const first = asker({ x, z })(mesh) as PoolSurface;
    const stood = first.edge - under(mesh, first).low;
    const fallenTo = (over: number): TerrainMesh =>
      movedUnder(mesh, first, () => first.edge - stood - (POOL_STAND_MAX_METRES - stood + over));
    const ask = asker({ x, z });
    expect(ask(fallenTo(-0.02))).toBeDefined();
    // Off the ground altogether, then back on ground it stands 0.02 m too high over.
    expect(ask({ ...mesh, rows: 1 })).toBeUndefined();
    expect(ask(fallenTo(0.02))).toBeUndefined();
  });

  it('reads the whole footprint again only on its turn while its outline’s ground holds', () => {
    const { mesh, x, z } = groundOf();
    const ask = asker({ x, z });
    const first = ask(mesh) as PoolSurface;
    const fallen = movedUnder(mesh, first, (height) => height - 1);
    // Its corners' ground has not moved: the surface it was laid as, for the
    // frames until its turn …
    for (let frame = 1; frame < POOL_REREAD_FRAMES; frame += 1) {
      expect(ask(fallen)).toBe(first);
    }
    // … and on its turn its skirt goes down to the ground that fell.
    const again = ask(fallen) as PoolSurface;
    expect(again).not.toBe(first);
    expect(again.foot).toBeLessThan(under(fallen, again).low);
    expect(first.foot).toBeGreaterThan(under(fallen, again).low);
  });

  it('gives each pool a frame of its own to be read again on', () => {
    // A second pool 40 m on: the two are read again on different frames, so
    // no frame reads every pool's whole footprint.
    const second = landBeside(profile, origin, 'water', 'swimming_pool', 1_240, 1_265, 28, 40);
    const corridor = corridorOf(origin, [feature, second], true);
    const frame = frameAt(profile, origin, corridor, land, 1_192);
    const mesh: TerrainMesh = {
      ...frame.terrain.mesh,
      vertices: Float32Array.from(frame.terrain.mesh.vertices),
    };
    const ask = (ground: TerrainMesh): readonly PoolSurface[] =>
      poolsInView(corridor, profile, origin, seed, land, frame.camera.x, frame.camera.z, ground);
    const [near, far] = ask(mesh) as [PoolSurface, PoolSurface];
    expect(far).toBeDefined();
    const fallen = movedUnder(
      movedUnder(mesh, near, (height) => height - 1),
      far,
      (height) => height - 1,
    );
    const changed: number[] = [];
    for (let frames = 1; frames <= POOL_REREAD_FRAMES; frames += 1) {
      const [nearNow, farNow] = ask(fallen) as [PoolSurface, PoolSurface];
      if (nearNow !== near && changed[0] === undefined) changed[0] = frames;
      if (farNow !== far && changed[1] === undefined) changed[1] = frames;
    }
    expect(changed).toHaveLength(2);
    expect(changed[0]).not.toBe(changed[1]);
  });

  it('lays a kept pool again before its water is within a centimetre of the ground', () => {
    const { mesh, x, z } = groundOf();
    const ask = asker({ x, z });
    const first = ask(mesh) as PoolSurface;
    const high = under(mesh, first).high;
    // The ground between its corners rises to 0.04 m over what it was laid
    // on: inside the hold, and 0.01 m over its water.
    const risen = movedUnder(mesh, first, () => high + 0.04);
    expect(under(risen, first).high).toBeCloseTo(high + 0.04, 3);
    let last: PoolSurface | undefined;
    for (let frame = 0; frame < POOL_REREAD_FRAMES; frame += 1) last = ask(risen);
    expect((last as PoolSurface).water - under(risen, first).high).toBeGreaterThanOrEqual(
      POOL_WATER_CLEAR_METRES,
    );
    // The control: a rise of 5 mm is held, the same surface through its turn.
    const steady = asker({ x, z });
    const kept = steady(mesh) as PoolSurface;
    const nudged = movedUnder(mesh, kept, (height) => height + 0.005);
    for (let frame = 0; frame < POOL_REREAD_FRAMES * 2; frame += 1) {
      expect(steady(nudged)).toBe(kept);
    }
  });
});
