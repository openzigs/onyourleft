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
 * - **How it stands** is `landform.ts` §`footedOn`, by the lengths here
 *   (`settlements.ts` §`groundedFootprintOf`): its floor no more than
 *   {@link HOUSE_CUT_METRES} under the ground at its door end and no more
 *   than {@link HOUSE_CUT_BEHIND_METRES} under the ground behind it. A plot
 *   whose ground falls further behind it than its footing reaches, or rises
 *   so far behind it that its door end would stand more than
 *   {@link HOUSE_DOOR_FOOTING_METRES} up, is planned as its kind — the 9 m
 *   procedural house, which has a foundation of its own (`settlements.ts`
 *   §`modelStands`). A plot along a way out of an open-world junction is asked
 *   again on the ground of the road being ridden, and is that house or empty
 *   where it does not hold (§`plotOnRoad`, #4810). A plot along a route is
 *   empty where the ground drawn there from further back would bury the house
 *   or leave a corner over air (`settled-ground.ts` §`houseStandsOn`).
 * - **When it moves**: along a route it has one height for a pass of the road
 *   (`settled-ground.ts`, #4810), held in view on nine roads by
 *   `house-steps.test.ts`. In the open world it stands on each frame's ground,
 *   within its footing's reach of the lowest and its uphill side cut in deeper
 *   where it must be, and moves a little with it (`landform.ts` §`footedOn`).
 * - **What it costs** is two triangles an edge, in the model's own mesh and
 *   material: no draw call, and priced with the model in the structure term
 *   (`three-renderer.ts` §`VillageHouseBelt`).
 *
 * Pure, and names no rendering library. No coordinate is formatted into any
 * string here.
 */

import { FOUNDATION_METRES } from './buildings';

/**
 * How far below its floor a house model's footing reaches, in metres: **2**.
 * A daylight basement's height under the low end of a house 10 m tall and
 * 20 m long; the tallest that does not read as a tower under it, and it is
 * under the BACK of a house whose ground falls away from the road, the end a
 * rider does not see first. *This repository's choice.*
 */
export const HOUSE_FOOTING_METRES = 2;

/**
 * How far above a house model's base the ground may stand at its door end,
 * in metres: **0.3**, a doorstep. More would bury the foot of a shop's door,
 * which is at `y = 0`, and the lower steps of a house's.
 */
export const HOUSE_CUT_METRES = 0.3;

/**
 * How far above a HOUSE's base the ground may stand behind it, in metres:
 * **0.9**. Every residential model stands on a raised base: its porch deck,
 * the level of its ground floor, is 1.0 m over `y = 0` (held over the
 * shipped models by `house-footing.test.ts`), its door at the head of its
 * steps and its windows above that. So a house whose plot rises behind it is
 * cut into the rise as far as just under its floor, and its door stays near
 * the ground in front of it. A shop's floor is at `y = 0`: it has
 * {@link HOUSE_CUT_METRES} all round.
 */
export const HOUSE_CUT_BEHIND_METRES = 0.9;

/**
 * The most footing a house model's DOOR END may be planned on, in metres:
 * **0.6**, three more steps than the model has. Above that the steps end in
 * the air against a blank wall, at the end of the house a rider sees first:
 * a plot that would need more is planned as its kind (`settlements.ts`
 * §`modelStands`). *This repository's choice.*
 *
 * ⚠️ **It is the smaller house's foundation, and may be no more — #4810.** A
 * plot planned with a model is stood by the model's rule whichever of the two
 * is drawn, and the smaller one is what is drawn in the stylised world and
 * wherever the structure term has no room. Its front is the model's front, so
 * a model's door end further up than that foundation would stand the smaller
 * house's own front corners over air.
 */
export const HOUSE_DOOR_FOOTING_METRES = FOUNDATION_METRES;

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
