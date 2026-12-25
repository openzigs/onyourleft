// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4740: the end of a junction's arm that runs out past the edge of the
 * ground a frame draws. Its vertices with no ground under them take the
 * ground of a vertex beside them (`nearby-streets.ts` §`carryAlong`), and
 * until #4740 "beside" was counted along the mesh's list of vertices: the
 * last vertex of the arm's ribbon is listed next to the first foot of its
 * skirt, which is 60 m behind it at the mouth. On a hillside that stood one
 * corner of the track's end metres over the rest of it — a pale sail, seen
 * from the road.
 *
 * The scene is arithmetic: a level road north that bends 120° to the right,
 * and a farm track crossing it where the bend begins, 250 m out either side.
 * The ground's rows fan round the bend, so its edge crosses the end of the
 * track's arm on the outside of the bend as the rider nears. No OpenStreetMap
 * data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';

import type { SideRoad } from './cross-streets';
import { ringBeside } from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { groundHeightsUnder, type TerrainMesh } from './landform';
import { NEARBY_STREET_GROUND_HOLD_METRES } from './nearby-streets';
import { cornerRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

const CORNER = cornerRoute(60, 120);
const ORIGIN = corridorOrigin(CORNER);
/** Where the track crosses the road, metres along it: where the bend begins. */
const TRACK_AT = 400;

const FARM: WorldCorridor = {
  routeId: 'arm-end',
  origin: ORIGIN,
  covered: () => true,
  coveredBoxes: [{ minX: -2_000, maxX: 2_000, minZ: -2_000, maxZ: 2_000 }],
  landUse: [],
  buildings: [],
  paths: [250, -250].map((out) => ({
    kind: 'path',
    kindDetail: 'track',
    line: ringBeside(CORNER, ORIGIN, [
      [TRACK_AT, 0],
      [TRACK_AT, out],
    ]),
  })),
  streets: [],
};
const LAND = landClassMask(FARM);

function frameAt(along: number): ReturnType<typeof sceneFrame> {
  const start = atStartLine(CORNER);
  return sceneFrame({
    profile: CORNER,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    worldCorridor: FARM,
    landClass: LAND,
  });
}

/** The drawn ground under every vertex of `road`, `NaN` where there is none. */
function groundUnder(road: SideRoad, ground: TerrainMesh): Float64Array {
  const p = road.mesh.positions;
  const points = new Float64Array((p.length / 3) * 2);
  for (let vertex = 0; vertex < p.length / 3; vertex += 1) {
    points[vertex * 2] = p[vertex * 3] as number;
    points[vertex * 2 + 1] = p[vertex * 3 + 2] as number;
  }
  return groundHeightsUnder(ground, points, new Float64Array(p.length / 3));
}

/** How far apart two vertices of `road` are in plan, metres. */
function apart(road: SideRoad, a: number, b: number): number {
  const p = road.mesh.positions;
  return Math.hypot(
    (p[a * 3] as number) - (p[b * 3] as number),
    (p[a * 3 + 2] as number) - (p[b * 3 + 2] as number),
  );
}

/** A vertex's neighbours: the vertices of its road within this of it in plan, metres. */
const BESIDE_METRES = 5;

describe('the end of an arm past the ground’s edge — #4740', () => {
  it('stands every vertex with no ground under it on the ground beside it, not the mouth’s', () => {
    // How many vertices the old rule would have stood somewhere else: the
    // control, so a scene the ground covers whole is a red test, not a green one.
    let strays = 0;
    let carried = 0;
    // A frame every metre, on past the bend: the control's vertices are in the
    // two frames 60 m and 61 m past where it begins. Until #4789 a hole the
    // drawn ground had inside the bend, far ahead, put some in the frames
    // before it too, and the sweep stopped there.
    for (let along = TRACK_AT - 100; along <= TRACK_AT + 70; along += 1) {
      const frame = frameAt(along);
      for (const road of frame.sideRoads) {
        const laid = road.laid;
        if (road.junction.source !== 'unpaved' || laid?.shares === undefined) continue;
        const under = groundUnder(road, frame.terrain.mesh);
        const count = laid.lifts.length;
        const grounded: number[] = [];
        for (let vertex = 0; vertex < count; vertex += 1) {
          if (!Number.isNaN(under[vertex])) grounded.push(vertex);
        }
        for (let vertex = 0; vertex < count; vertex += 1) {
          // All of the drawn ground's height, so its own height says which ground it took.
          if (!Number.isNaN(under[vertex]) || laid.shares[vertex] !== 1) continue;
          const beside = grounded.filter((other) => apart(road, vertex, other) <= BESIDE_METRES);
          if (beside.length === 0) continue;
          carried += 1;
          const grounds = beside.map((other) => under[other] as number);
          const stands =
            (road.mesh.positions[vertex * 3 + 1] as number) - (laid.lifts[vertex] as number);
          const slack = NEARBY_STREET_GROUND_HOLD_METRES + 0.01;
          expect(stands).toBeGreaterThanOrEqual(Math.min(...grounds) - slack);
          expect(stands).toBeLessThanOrEqual(Math.max(...grounds) + slack);
          // The control. The vertex listed after it that has ground: far off
          // in plan, and on ground metres from the ground beside this one.
          const next = grounded.find((other) => other > vertex);
          if (
            next !== undefined &&
            apart(road, vertex, next) > 30 &&
            Math.abs((under[next] as number) - (grounds[0] as number)) > 3
          ) {
            strays += 1;
          }
        }
      }
    }
    expect(carried).toBeGreaterThan(10);
    expect(strays).toBeGreaterThan(0);
  });
});
