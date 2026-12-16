// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4357, from the re-review of #4355: `landform.ts` §`groundEdgeHeightNear`
 * reads the drawn ground's edge for what is laid past it, and a `SUNK` row
 * (#1996) — another pass's row, collapsed to one point
 * `RETRACE_SINK_METRES` under its road so it draws nothing — is no edge of
 * the drawn ground. Read on an out-and-back (`route-fixtures-testing.ts`
 * §`outAndBackRoute`), where the return's rows are sunk under the outbound's
 * road: a point on that road is nearer the sunk rows' one point than any
 * drawn row's edge.
 */

import { describe, expect, it } from 'vitest';

import { NO_LAND_CLASS } from './land-class';
import { groundEdgeHeightNear, RETRACE_SINK_METRES, terrainCorridor } from './landform';
import { outAndBackRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin, roadCorridor } from './terrain';

const ROUTE = outAndBackRoute();
const ORIGIN = corridorOrigin(ROUTE);
const SEED = scatterSeed(ROUTE);

/** A sunk row: every vertex at one point. */
function isSunk(mesh: ReturnType<typeof terrainCorridor>, row: number): boolean {
  const perRow = mesh.vertices.length / 3 / mesh.rows;
  const first = row * perRow;
  const last = first + perRow - 1;
  return (
    mesh.vertices[first * 3] === mesh.vertices[last * 3] &&
    mesh.vertices[first * 3 + 2] === mesh.vertices[last * 3 + 2]
  );
}

/** The worst gap between a sunk row's road and the edge read beside it. */
function worstEdgeGap(mesh: ReturnType<typeof terrainCorridor>): { sunk: number; worst: number } {
  const perRow = mesh.vertices.length / 3 / mesh.rows;
  let sunk = 0;
  let worst = 0;
  for (let row = 0; row < mesh.rows; row += 1) {
    if (!isSunk(mesh, row)) continue;
    sunk += 1;
    const first = row * perRow;
    const x = mesh.vertices[first * 3] as number;
    const z = mesh.vertices[first * 3 + 2] as number;
    const road = (mesh.vertices[first * 3 + 1] as number) + RETRACE_SINK_METRES;
    const edge = groundEdgeHeightNear(mesh, x + 0.01, z + 0.01);
    worst = Math.max(worst, Math.abs(edge - road));
  }
  return { sunk, worst };
}

describe('the drawn ground’s edge is never a sunk row — #4357', () => {
  const turn = ROUTE.totalDistance / 2;
  const frame = (at: number) =>
    terrainCorridor(ROUTE, ORIGIN, roadCorridor(ROUTE, ORIGIN, at), SEED, NO_LAND_CLASS);

  it('reads a drawn row’s edge beside a sunk row’s point, not 200 m under the road', () => {
    // Near the turn, so the frame holds both passes and the return's rows are sunk.
    const { sunk, worst } = worstEdgeGap(frame(turn - 100));
    // Non-vacuity: the frame holds sunk rows.
    expect(sunk).toBeGreaterThan(5);
    // Within the verge's fall of the road, never the sunk point's 200 m under it.
    expect(worst).toBeLessThan(5);
  });

  it.each([
    ['last', turn - 200, (rows: number) => rows - 1],
    ['first', turn, () => 0],
  ])('trims a sunk %s row of the mesh, not only interior ones', (_end, at, endRow) => {
    const mesh = frame(at);
    // Non-vacuity: this frame's end row is sunk, which the interior frame never has.
    expect(isSunk(mesh, endRow(mesh.rows))).toBe(true);
    const { worst } = worstEdgeGap(mesh);
    expect(worst).toBeLessThan(5);
  });
});
