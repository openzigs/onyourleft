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

describe('the drawn ground’s edge is never a sunk row — #4357', () => {
  it('reads a drawn row’s edge beside a sunk row’s point, not 200 m under the road', () => {
    // Near the turn, so the frame holds both passes and the return's rows are sunk.
    const turn = ROUTE.totalDistance / 2;
    const corridor = roadCorridor(ROUTE, ORIGIN, turn - 100);
    const mesh = terrainCorridor(ROUTE, ORIGIN, corridor, SEED, NO_LAND_CLASS);
    const perRow = mesh.vertices.length / 3 / mesh.rows;
    let sunk = 0;
    let worst = 0;
    for (let row = 0; row < mesh.rows; row += 1) {
      const first = row * perRow;
      const last = first + perRow - 1;
      const x = mesh.vertices[first * 3] as number;
      const z = mesh.vertices[first * 3 + 2] as number;
      // A sunk row: every vertex at one point.
      if (x !== mesh.vertices[last * 3] || z !== mesh.vertices[last * 3 + 2]) continue;
      sunk += 1;
      const road = (mesh.vertices[first * 3 + 1] as number) + RETRACE_SINK_METRES;
      const edge = groundEdgeHeightNear(mesh, x + 0.01, z + 0.01);
      worst = Math.max(worst, Math.abs(edge - road));
    }
    // Non-vacuity: the frame holds sunk rows.
    expect(sunk).toBeGreaterThan(5);
    // Within the verge's fall of the road, never the sunk point's 200 m under it.
    expect(worst).toBeLessThan(5);
  });
});
