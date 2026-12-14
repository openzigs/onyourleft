// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The line behind `author-preset.ts` — #4335, ADR 0112 D-7.1: a preset's line
 * along the archive's street lines, from a start, through the stops an
 * author names, to an end (or back to the start, for a loop). Pure: it is
 * handed the circuits' street graph (`../circuits/loop.ts` §`buildGraph`) in
 * local metres and answers points in the same frame. It reads no file, makes
 * no request and knows no coordinate, and every error names a stop by its
 * place in the list, never where it is (ADR 0004 D).
 *
 * Each leg is the cheapest path by `loop.ts` §`shortestPath`, whose weights
 * already prefer a quiet street to a primary road and leave motorways out,
 * so an author steers a leg onto the famous road with a stop on it rather
 * than by naming the road: no OSM id or name ever enters the file (D-2.1).
 */

import { METRES_PER_DEGREE_LATITUDE, type TileId } from '@onyourleft/map-features';

import { shortestPath, type LocalPoint, type RoadGraph } from '../circuits/loop';

/** A line through the graph, its first node first and, for a loop, not repeated at the end. */
export interface DrawnLine {
  readonly nodes: readonly number[];
  /** Whether the edge from `nodes[i]` to `nodes[i + 1]` is a bridge; one fewer than `nodes` for an open line. */
  readonly bridge: readonly boolean[];
  readonly lengthMetres: number;
}

function gap(a: LocalPoint, b: LocalPoint): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * The street node nearest `point` within `within` metres, any node on a
 * street: a preset may start or end where its road does, at a summit or a
 * gate, which the circuits' `nearestNode` (a node a loop can turn at) skips.
 */
export function nearestStreetNode(
  graph: RoadGraph,
  point: LocalPoint,
  within: number,
): number | undefined {
  let best: number | undefined;
  let bestGap = within;
  graph.nodes.forEach((node, index) => {
    if ((graph.edges[index]?.length ?? 0) === 0) return;
    const between = gap(node, point);
    if (between < bestGap) {
      best = index;
      bestGap = between;
    }
  });
  return best;
}

/**
 * The line from `stops[0]` through each stop in turn to the last, and back
 * to the first when `loop`, each stop moved to its nearest street node within
 * `snapMetres`.
 *
 * @throws {Error} naming the stop by its number when no street is near it or
 * no street joins it to the one before.
 */
export function drawLine(
  graph: RoadGraph,
  stops: readonly LocalPoint[],
  loop: boolean,
  snapMetres: number,
): DrawnLine {
  if (stops.length < 2) throw new Error('stops: a line needs a start and an end');
  const snapped = stops.map((stop, at) => {
    const node = nearestStreetNode(graph, stop, snapMetres);
    if (node === undefined) {
      throw new Error(`stops: no street within ${String(snapMetres)} m of stop ${String(at + 1)}`);
    }
    return node;
  });
  if (loop) snapped.push(snapped[0] as number);
  const bridges = new Map<number, boolean>();
  for (const edges of graph.edges) for (const edge of edges) bridges.set(edge.id, edge.bridge);
  const nodes: number[] = [snapped[0] as number];
  const bridge: boolean[] = [];
  let lengthMetres = 0;
  for (let leg = 0; leg + 1 < snapped.length; leg += 1) {
    const from = snapped[leg] as number;
    const to = snapped[leg + 1] as number;
    if (from === to) continue;
    const path = shortestPath(graph, from, to);
    if (path === undefined) {
      throw new Error(
        `stops: no street joins stop ${String(leg + 1)} to stop ${String(((leg + 1) % stops.length) + 1)}`,
      );
    }
    path.nodes.slice(1).forEach((node, at) => {
      lengthMetres += gap(
        graph.nodes[path.nodes[at] as number] as LocalPoint,
        graph.nodes[node] as LocalPoint,
      );
      nodes.push(node);
    });
    for (const edge of path.edges) bridge.push(bridges.get(edge) === true);
  }
  if (loop) {
    // The start is not repeated: the loop's closing step is the last edge.
    nodes.pop();
  }
  return { nodes, bridge, lengthMetres };
}

/**
 * An open line's points with no gap over `maxStep` metres, its last point
 * kept; `bridge[i]` says whether point `i` is on a bridge. A loop uses the
 * circuits' `densify`, which closes the line on itself.
 */
export function densifyOpen(
  points: readonly LocalPoint[],
  bridge: readonly boolean[],
  maxStep: number,
): { readonly points: readonly LocalPoint[]; readonly bridge: readonly boolean[] } {
  const out: LocalPoint[] = [];
  const onBridge: boolean[] = [];
  for (let at = 0; at + 1 < points.length; at += 1) {
    const a = points[at] as LocalPoint;
    const b = points[at + 1] as LocalPoint;
    const isBridge = bridge[at] === true;
    // A vertex between two bridge edges is on the deck, not where it meets the ground.
    const joinsBridge = isBridge && bridge[at - 1] === true;
    const steps = Math.max(1, Math.ceil(gap(a, b) / maxStep));
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      onBridge.push(isBridge && (step > 0 || joinsBridge));
    }
  }
  const last = points.at(-1);
  if (last !== undefined) {
    out.push(last);
    onBridge.push(false);
  }
  return { points: out, bridge: onBridge };
}

/**
 * Stops every `every` metres along a line already drawn, its first and last
 * point included: what `--redraw` steers the new line through, so a redraw
 * after an archive refresh follows the same roads with no stop written down.
 */
export function stopsAlong<T extends { readonly latitude: number; readonly longitude: number }>(
  points: readonly T[],
  distances: readonly number[],
  every: number,
): readonly T[] {
  const stops: T[] = [];
  let next = 0;
  points.forEach((point, at) => {
    const along = distances[at] as number;
    if (along >= next || at === points.length - 1) {
      stops.push(point);
      next = along + every;
    }
  });
  return stops;
}

const TILES_AT_Z15 = 2 ** 15;

function column(longitude: number): number {
  return Math.floor(((longitude + 180) / 360) * TILES_AT_Z15);
}

function row(latitude: number): number {
  const radians = (latitude * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * TILES_AT_Z15);
}

/** The z15 tiles over the box round `stops`, widened by `margin` metres on every side. */
export function tilesRound(
  stops: readonly { readonly latitude: number; readonly longitude: number }[],
  margin: number,
): readonly TileId[] {
  const latitudes = stops.map((stop) => stop.latitude);
  const longitudes = stops.map((stop) => stop.longitude);
  const south = Math.min(...latitudes);
  const north = Math.max(...latitudes);
  const middle = (south + north) / 2;
  const dLat = margin / METRES_PER_DEGREE_LATITUDE;
  const dLon = margin / (METRES_PER_DEGREE_LATITUDE * Math.cos((middle * Math.PI) / 180));
  const tiles: TileId[] = [];
  for (
    let x = column(Math.min(...longitudes) - dLon);
    x <= column(Math.max(...longitudes) + dLon);
    x += 1
  ) {
    for (let y = row(north + dLat); y <= row(south - dLat); y += 1) {
      tiles.push({ z: 15, x, y });
    }
  }
  return tiles;
}
