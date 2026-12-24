// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4740: a wall, hedge or fence stands with both its ends in the ground. Each
 * is one level 8 m piece with its foot 0.4 m or more in the ground, and until
 * #4740 it stood at the ground under its middle: on anything steeper than one
 * in ten its downhill end left the ground, and a piece of drystone wall on a
 * hillside was a grey object in the air beside a house. Now the frame that
 * stands it lowers it until its foot meets the lower of the ground under its
 * two ends, and drops it where that is further than its limit
 * (`landform.ts` §`standingOnGround`, `settlements.ts` §`BOUNDARY_RUNS`).
 *
 * Every scene here is arithmetic: a road north over a 10 % hill, a 4 %
 * hairpin, and the fields the route's own hash lays beside them. No
 * OpenStreetMap data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { groundHeightReader, standingOnGround } from './landform';
import { hairpinRoute, hillRoute } from './route-fixtures-testing';
import type { ScatterItem, StructureKind } from './scatter';
import { sceneFrame } from './scene';
import {
  BOUNDARY_FOOT_METRES,
  BOUNDARY_KINDS,
  BOUNDARY_PIECE_METRES,
  BOUNDARY_RUNS,
  BOUNDARY_SINK_METRES,
} from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame } from './terrain';
import { RealisticStructureBelts, realisticStructureSurfaces, ScatterBelt } from './three-renderer';

function frameAt(profile: RouteProfile, along: number): ReturnType<typeof sceneFrame> {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
  });
}

/** Where a piece's end is in plan: `sign` −1 its back, +1 its front. Ahead is `(sin, cos)`. */
function endOf(item: ScatterItem, sign: number): readonly [number, number] {
  const run = (BOUNDARY_PIECE_METRES / 2) * item.scale * sign;
  return [item.x + Math.sin(item.rotation) * run, item.z + Math.cos(item.rotation) * run];
}

describe('a wall, hedge or fence stands with both its ends in the ground — #4740', () => {
  it.each([
    ['a 10 % hill', hillRoute(), 1_500],
    ['a 4 % hairpin of 40 m', hairpinRoute(40), 850],
  ] as const)(
    'lowers a piece onto the lower of the ground under its ends, and no further, on %s',
    (_name, profile, length) => {
      let pieces = 0;
      // The control: how many ends a piece stood on its middle would hold
      // clear of the ground, foot and all, and the furthest.
      let hung = 0;
      let highest = 0;
      for (let along = 0; along <= length; along += 50) {
        const frame = frameAt(profile, along);
        const ground = groundHeightReader(frame.terrain.mesh);
        for (const item of frame.scatter) {
          if (!BOUNDARY_KINDS.has(item.kind as StructureKind)) continue;
          pieces += 1;
          const foot = BOUNDARY_FOOT_METRES * item.scale;
          const middle = ground(item.x, item.z);
          let stands = middle;
          for (const sign of [-1, 1]) {
            const under = ground(...endOf(item, sign));
            // An end over no ground is no evidence either way.
            if (Number.isNaN(under)) continue;
            // Its foot is in the ground under this end.
            expect(item.y).toBeLessThanOrEqual(under + foot + 1e-6);
            stands = Math.min(stands, under + foot);
            const air = middle - foot - under;
            if (air > 0) hung += 1;
            highest = Math.max(highest, air);
          }
          // On the ground under its middle, or as far under it as its lower end asks: no further.
          expect(item.y).toBeCloseTo(stands, 6);
          // And none that would be lowered past its limit is drawn at all.
          expect(middle - item.y).toBeLessThanOrEqual(BOUNDARY_SINK_METRES * item.scale + 1e-6);
        }
      }
      expect(pieces).toBeGreaterThan(500);
      expect(hung).toBeGreaterThan(20);
      // More than a foot's depth again: plainly in the air.
      expect(highest).toBeGreaterThan(0.2);
    },
  );

  it.each([
    ['front', 0],
    ['back', Math.PI],
  ] as const)(
    'stands a piece whose %s end is past the ground’s edge by its middle and its other end',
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
      while (out < 600 && !Number.isNaN(ground(...endOf(at(), off)))) out += 1;
      const piece = at();
      const middle = ground(piece.x, piece.z);
      const inner = ground(...endOf(piece, -off));
      // The control: ground under its middle and its inner end, none under its outer.
      expect(Number.isNaN(ground(...endOf(piece, off)))).toBe(true);
      expect(Number.isNaN(middle)).toBe(false);
      expect(Number.isNaN(inner)).toBe(false);
      const [stood] = standingOnGround([piece], mesh, undefined, undefined, BOUNDARY_RUNS);
      expect(stood?.y).toBeCloseTo(Math.min(middle, inner + BOUNDARY_FOOT_METRES), 9);
      // And asked as a rock is, with no run, it stands on the ground under its middle.
      const [level] = standingOnGround([piece], mesh);
      expect(level?.y).toBeCloseTo(middle, 9);
    },
  );

  it('lowers a piece across a slope too steep for its foot, by its scale, and drops it past its limit', () => {
    const hill = hillRoute();
    const frame = frameAt(hill, 600);
    const mesh = frame.terrain.mesh;
    const ground = groundHeightReader(mesh);
    // Any piece of the frame, turned every way about where it stands, at two scales.
    let lowered = 0;
    let dropped = 0;
    for (const base of frame.scatter.slice(0, 400)) {
      for (const scale of [1, 1.5]) {
        for (let turn = 0; turn < 4; turn += 1) {
          const piece: ScatterItem = {
            kind: 'hedge',
            x: base.x,
            y: 0,
            z: base.z,
            rotation: (turn * Math.PI) / 4,
            scale,
            variant: 0,
          };
          const middle = ground(piece.x, piece.z);
          const ends = [-1, 1].map((sign) => ground(...endOf(piece, sign)));
          if (ends.some((under) => Number.isNaN(under))) continue;
          const foot = BOUNDARY_FOOT_METRES * scale;
          const expected = Math.min(middle, ...ends.map((under) => under + foot));
          const stood = standingOnGround([piece], mesh, undefined, undefined, BOUNDARY_RUNS);
          // Past its limit most of it would be under the ground: it is not drawn.
          if (middle - expected > BOUNDARY_SINK_METRES * scale) {
            expect(stood).toHaveLength(0);
            dropped += 1;
            continue;
          }
          expect(stood[0]?.y).toBeCloseTo(expected, 9);
          if (expected < middle - 0.05) lowered += 1;
        }
      }
    }
    expect(lowered).toBeGreaterThan(50);
    expect(dropped).toBeGreaterThan(5);
  });
});

describe('which structures are kept in the ground at both ends — #4740', () => {
  const of = (kind: ScatterItem['kind'], scale: number): number | undefined =>
    BOUNDARY_RUNS.halfOf({ kind, x: 0, y: 0, z: 0, rotation: 0, scale, variant: 0 });

  it('is a wall, a hedge and a fence, each half its piece at its scale, and nothing else', () => {
    for (const kind of ['wall', 'hedge', 'fence'] as const) {
      expect(of(kind, 1)).toBe(BOUNDARY_PIECE_METRES / 2);
      expect(of(kind, 1.5)).toBe((BOUNDARY_PIECE_METRES / 2) * 1.5);
    }
    for (const kind of ['building', 'shed', 'signpost', 'rock', 'tree-conifer'] as const) {
      expect(of(kind, 1)).toBeUndefined();
    }
    // The foot and the limit at a piece's own scale: of a piece 4 m either side of its middle.
    expect(BOUNDARY_RUNS.footPerMetre * (BOUNDARY_PIECE_METRES / 2)).toBeCloseTo(
      BOUNDARY_FOOT_METRES,
      12,
    );
    expect(BOUNDARY_RUNS.sinkPerMetre * (BOUNDARY_PIECE_METRES / 2)).toBeCloseTo(
      BOUNDARY_SINK_METRES,
      12,
    );
  });

  it.each(['wall', 'hedge', 'fence'] as const)(
    'and every %s either world draws is set deeper into the ground than that, at both ends',
    (kind) => {
      const belts = new RealisticStructureBelts(new Map());
      const stylised = new ScatterBelt();
      const meshes = [
        ...realisticStructureSurfaces(kind).flatMap(
          (surface) => belts.beltOf(surface)?.meshesOf(kind) ?? [],
        ),
        ...stylised.meshesOf(kind),
      ];
      expect(meshes.length).toBeGreaterThanOrEqual(2);
      for (const mesh of meshes) {
        const position = mesh.geometry.getAttribute('position');
        const lowest = [Infinity, Infinity];
        for (let vertex = 0; vertex < position.count; vertex += 1) {
          const z = position.getZ(vertex);
          // Within a quarter of its length of an end: a fence's end post is 0.1 m in from it.
          if (Math.abs(z) < BOUNDARY_PIECE_METRES / 4) continue;
          const end = z < 0 ? 0 : 1;
          lowest[end] = Math.min(lowest[end] as number, position.getY(vertex));
        }
        for (const foot of lowest)
          expect(foot).toBeLessThanOrEqual(-BOUNDARY_FOOT_METRES - 0.1 + 1e-6);
      }
      belts.dispose();
      stylised.dispose();
    },
  );
});
