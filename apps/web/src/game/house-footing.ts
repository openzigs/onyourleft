// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The footing a village's house model stands on where its plot slopes —
 * #4775.
 *
 * A house model stands on `y = 0` and has nothing under it
 * (`house-models.ts`). It is 18 m to 24 m long, so on a plot whose ground
 * falls one in ten its far corner hung 2 m and more over air. A real house on
 * a sloping plot has a level floor, its uphill side cut a little into the
 * ground and its downhill side on a footing that reaches the ground. This is
 * that footing: every edge of the model that lies on `y = 0` under a wall —
 * the house's own outline, its porch's and its steps' — carried straight
 * down {@link HOUSE_FOOTING_METRES}, in the wall's own texture at its foot.
 *
 * - **How it stands** is `landform.ts` §`footedOn`, by the two lengths here
 *   (`settlements.ts` §`groundedFootprintOf`): its floor no more than
 *   {@link HOUSE_CUT_METRES} under the highest ground at a corner. A plot
 *   whose ground falls further than the two hold is planned as its kind —
 *   the 9 m procedural house, which has a foundation of its own
 *   (`settlements.ts` §`modelStands`) — and where a frame draws other ground
 *   than a plot was planned on, the floor stays within the footing's reach
 *   of the lowest ground and the uphill side is cut in deeper.
 * - **What it costs** is two triangles an edge, in the model's own mesh and
 *   material: no draw call, and priced with the model in the structure term
 *   (`three-renderer.ts` §`VillageHouseBelt`).
 *
 * Pure, and names no rendering library. No coordinate is formatted into any
 * string here.
 */

/**
 * How far below its floor a house model's footing reaches, in metres: **2**.
 * A daylight basement's height under the low end of a house 10 m tall and
 * 20 m long; the tallest that does not read as a tower under it. *This
 * repository's choice*, with {@link HOUSE_CUT_METRES}: between them a model
 * stands on ground that falls 2.3 m under it, which is 100 of the 113 plots
 * measured on the five made-up routes of #4775.
 */
export const HOUSE_FOOTING_METRES = 2;

/**
 * How far above its floor the ground may stand at a house model's uphill
 * corner, in metres: **0.3**, a doorstep. More would bury the foot of a door
 * or a ground-floor window on the models whose ground floor is at `y = 0`.
 */
export const HOUSE_CUT_METRES = 0.3;

/** How near `y = 0` a vertex is on the ground the model stands on, in metres. */
const ON_THE_GROUND_METRES = 0.02;

/** How near upright a triangle's normal is level with the ground: a wall's, not a floor's. */
const WALL_NORMAL_UP = 0.5;

/** A model's triangles, not indexed: `three-renderer.ts` §`HouseGeometry`'s shape. */
export interface FootedGeometry {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly uv: Float32Array;
  readonly triangles: number;
}

/**
 * `model` with its footing after it: the model's own triangles first,
 * unchanged, then two for every edge that lies on the ground under a wall,
 * `depth` metres straight down, facing the way that wall faces, in its
 * normal and in the texture at the edge's two ends. A model with no such
 * edge is returned as it is.
 */
export function withHouseFooting(
  model: FootedGeometry,
  depth: number = HOUSE_FOOTING_METRES,
): FootedGeometry {
  const { position, normal, uv } = model;
  // Each edge: the two vertices on the ground, in the triangle's own order.
  const edges: number[] = [];
  for (let triangle = 0; triangle < model.triangles; triangle += 1) {
    const first = triangle * 3;
    const up =
      ((normal[first * 3 + 1] as number) +
        (normal[first * 3 + 4] as number) +
        (normal[first * 3 + 7] as number)) /
      3;
    if (Math.abs(up) > WALL_NORMAL_UP) continue;
    const low = [0, 1, 2].filter(
      (corner) => Math.abs(position[(first + corner) * 3 + 1] as number) <= ON_THE_GROUND_METRES,
    );
    // One edge on the ground and the third corner above it: a wall's foot.
    if (low.length !== 2) continue;
    const [a, b] = low as [number, number];
    // In the triangle's winding: 0→1, 1→2 or 2→0.
    if (a === 0 && b === 2) edges.push(first + 2, first);
    else edges.push(first + a, first + b);
  }
  if (edges.length === 0 || !(depth > 0)) return model;
  const added = edges.length; // two triangles an edge, an edge two numbers
  const triangles = model.triangles + added;
  const outPosition = new Float32Array(triangles * 9);
  const outNormal = new Float32Array(triangles * 9);
  const outUv = new Float32Array(triangles * 6);
  outPosition.set(position.subarray(0, model.triangles * 9));
  outNormal.set(normal.subarray(0, model.triangles * 9));
  outUv.set(uv.subarray(0, model.triangles * 6));
  let to = model.triangles * 3;
  const put = (from: number, drop: number): void => {
    outPosition[to * 3] = position[from * 3] as number;
    outPosition[to * 3 + 1] = (position[from * 3 + 1] as number) - drop;
    outPosition[to * 3 + 2] = position[from * 3 + 2] as number;
    // Level, as a wall's is: whatever lean the model's own normal has.
    const nx = normal[from * 3] as number;
    const nz = normal[from * 3 + 2] as number;
    const length = Math.hypot(nx, nz) || 1;
    outNormal[to * 3] = nx / length;
    outNormal[to * 3 + 1] = 0;
    outNormal[to * 3 + 2] = nz / length;
    outUv[to * 2] = uv[from * 2] as number;
    outUv[to * 2 + 1] = uv[from * 2 + 1] as number;
    to += 1;
  };
  for (let edge = 0; edge < edges.length; edge += 2) {
    const p = edges[edge] as number;
    const q = edges[edge + 1] as number;
    // The wall's own winding, carried below its foot.
    put(q, 0);
    put(p, 0);
    put(p, depth);
    put(q, 0);
    put(p, depth);
    put(q, depth);
  }
  return { position: outPosition, normal: outNormal, uv: outUv, triangles };
}
