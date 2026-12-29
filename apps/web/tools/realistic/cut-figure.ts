// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A figure cut to a few hundred triangles without coming apart — #5034.
 *
 * meshoptimizer holds a picture's seams and a mesh's own borders, which is
 * right for a face at three metres and stops it short of a figure thirty
 * pixels high: these are made of dozens of open pieces, and told to go on
 * regardless it drops the smallest, which are the neck and the shins.
 *
 * So this cuts the skin with its places welded and no picture on it, an edge
 * at a time by Garland and Heckbert's quadrics ("Surface Simplification Using
 * Quadric Error Metrics", 1997), always onto a corner that is already there.
 * What is left of each triangle is still that triangle, so it knows which
 * piece of the picture it is of, and only a corner drawn over a seam needs a
 * new place in it.
 *
 * Pure: indices and arrays in, indices out.
 */

export interface FigureCut {
  /** Metres: three a place. */
  readonly places: ReadonlyArray<readonly [number, number, number]>;
  /** What moves each place: a share for every bone. */
  readonly shares: ReadonlyArray<readonly number[]>;
  /** Places, three a triangle. */
  readonly triangles: ReadonlyArray<readonly [number, number, number]>;
  /** Which piece of the picture each triangle is of. */
  readonly pieces: readonly number[];
  /** How much each triangle's shape counts: 1 for most. */
  readonly worth: readonly number[];
  /** How many triangles to leave. */
  readonly aim: number;
  /** How much the edge of a piece counts against the skin's own shape. */
  readonly seam: number;
}

/** One triangle that is left: which it was, and the places it has now. */
export interface FigureTriangle {
  readonly was: number;
  readonly places: readonly [number, number, number];
}

type Vector = readonly [number, number, number];

/** How far a triangle may turn in one step, the cosine: a figure folds before it turns over. */
const TURN_LEAST = 0.25;

/** How much moving a corner to one that other bones move counts, so a knee keeps its corners. */
const BONES_COUNT = 0.02;

const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The squared distance to a plane through `on`, `weight` times over, added to a quadric. */
function addPlane(into: Float64Array, normal: Vector, on: Vector, weight: number): void {
  const plane = [...normal, -dot(normal, on)];
  let at = 0;
  for (let row = 0; row < 4; row += 1) {
    for (let column = row; column < 4; column += 1) {
      into[at] = (into[at] as number) + weight * (plane[row] as number) * (plane[column] as number);
      at += 1;
    }
  }
}

function errorAt(q: Float64Array, other: Float64Array, [x, y, z]: Vector): number {
  const of = (at: number): number => (q[at] as number) + (other[at] as number);
  return (
    of(0) * x * x +
    2 * of(1) * x * y +
    2 * of(2) * x * z +
    2 * of(3) * x +
    of(4) * y * y +
    2 * of(5) * y * z +
    2 * of(6) * y +
    of(7) * z * z +
    2 * of(8) * z +
    of(9)
  );
}

interface Step {
  readonly cost: number;
  readonly from: number;
  readonly to: number;
  /** The two places' ages when it was weighed: a step is stale once either has changed. */
  readonly ages: number;
}

/** A heap of steps, the cheapest first; between two that cost the same, the lower place first. */
class Steps {
  readonly #heap: Step[] = [];

  static #before(a: Step, b: Step): boolean {
    if (a.cost !== b.cost) return a.cost < b.cost;
    return a.from !== b.from ? a.from < b.from : a.to < b.to;
  }

  push(step: Step): void {
    const heap = this.#heap;
    let at = heap.length;
    heap.push(step);
    while (at > 0) {
      const above = (at - 1) >> 1;
      if (!Steps.#before(step, heap[above] as Step)) break;
      heap[at] = heap[above] as Step;
      at = above;
    }
    heap[at] = step;
  }

  pop(): Step | undefined {
    const heap = this.#heap;
    const first = heap[0];
    const last = heap.pop();
    if (first === undefined || last === undefined || heap.length === 0) return first;
    let at = 0;
    for (;;) {
      let under = at * 2 + 1;
      if (under >= heap.length) break;
      if (under + 1 < heap.length && Steps.#before(heap[under + 1] as Step, heap[under] as Step))
        under += 1;
      if (!Steps.#before(heap[under] as Step, last)) break;
      heap[at] = heap[under] as Step;
      at = under;
    }
    heap[at] = last;
    return first;
  }
}

/** `figure` in about `aim` triangles: never more, unless no step is left that does not turn one over. */
export function cutFigure(figure: FigureCut): readonly FigureTriangle[] {
  const { places, shares, pieces, worth, aim, seam } = figure;
  const placeOf = (at: number): Vector => places[at] as Vector;
  const triangles = figure.triangles.map((each) => [...each] as [number, number, number]);
  const alive = triangles.map(([a, b, c]) => a !== b && b !== c && c !== a);
  let left = alive.filter(Boolean).length;
  const around = places.map(() => new Set<number>());
  const quadrics = places.map(() => new Float64Array(10));
  const ages = places.map(() => 0);
  const wayOf = ([a, b, c]: readonly [number, number, number]): Vector =>
    cross(minus(placeOf(b), placeOf(a)), minus(placeOf(c), placeOf(a)));

  // --- each place's quadric: the planes round it, and the edges of the pieces.
  const edges = new Map<string, { a: number; b: number; of: number[] }>();
  triangles.forEach((three, at) => {
    if (alive[at] !== true) return;
    const way = wayOf(three);
    const twice = Math.hypot(...way);
    three.forEach((place, k) => {
      (around[place] as Set<number>).add(at);
      const next = three[(k + 1) % 3] as number;
      const key =
        place < next ? `${String(place)} ${String(next)}` : `${String(next)} ${String(place)}`;
      const edge = edges.get(key) ?? { a: place, b: next, of: [] };
      edge.of.push(at);
      edges.set(key, edge);
      if (twice > 0) {
        const normal = way.map((value) => value / twice) as unknown as Vector;
        addPlane(
          quadrics[place] as Float64Array,
          normal,
          placeOf(place),
          (twice / 6) * (worth[at] as number),
        );
      }
    });
  });
  for (const { a, b, of } of edges.values()) {
    if (of.length === 2 && pieces[of[0] as number] === pieces[of[1] as number]) continue;
    const along = minus(placeOf(b), placeOf(a));
    for (const at of of) {
      const across = cross(along, wayOf(triangles[at] as [number, number, number]));
      const length = Math.hypot(...across);
      if (length === 0) continue;
      const normal = across.map((value) => value / length) as unknown as Vector;
      const weight = seam * dot(along, along) * (worth[at] as number);
      addPlane(quadrics[a] as Float64Array, normal, placeOf(a), weight);
      addPlane(quadrics[b] as Float64Array, normal, placeOf(a), weight);
    }
  }

  // --- the steps.
  const steps = new Steps();
  const weigh = (from: number, to: number): void => {
    const apart = minus(placeOf(from), placeOf(to));
    const far = dot(apart, apart);
    const others = shares[to] as readonly number[];
    const unlike = (shares[from] as readonly number[]).reduce(
      (sum, value, bone) => sum + Math.abs(value - (others[bone] as number)),
      0,
    );
    steps.push({
      cost:
        Math.max(
          0,
          errorAt(quadrics[from] as Float64Array, quadrics[to] as Float64Array, placeOf(to)),
        ) +
        BONES_COUNT * unlike * far * far +
        1e-9 * far,
      from,
      to,
      ages: (ages[from] as number) + (ages[to] as number),
    });
  };
  for (const { a, b } of edges.values()) {
    weigh(a, b);
    weigh(b, a);
  }
  const turnsOver = (from: number, to: number): boolean => {
    for (const at of around[from] as Set<number>) {
      const three = triangles[at] as [number, number, number];
      if (three.includes(to)) continue;
      const was = wayOf(three);
      const now = wayOf(three.map((place) => (place === from ? to : place)) as typeof three);
      if (dot(was, now) < TURN_LEAST * Math.hypot(...was) * Math.hypot(...now)) return true;
    }
    return false;
  };
  while (left > aim) {
    const step = steps.pop();
    if (step === undefined) break;
    const { from, to } = step;
    if (step.ages !== (ages[from] as number) + (ages[to] as number)) continue;
    if (turnsOver(from, to)) continue;
    const near = around[to] as Set<number>;
    for (const at of around[from] as Set<number>) {
      const three = triangles[at] as [number, number, number];
      if (three.includes(to)) {
        for (const place of three) (around[place] as Set<number>).delete(at);
        alive[at] = false;
        left -= 1;
      } else {
        three[three.indexOf(from)] = to;
        near.add(at);
      }
    }
    (around[from] as Set<number>).clear();
    const [into, old] = [quadrics[to] as Float64Array, quadrics[from] as Float64Array];
    into.forEach((value, at) => {
      into[at] = value + (old[at] as number);
    });
    ages[from] = Number.NaN;
    ages[to] = (ages[to] as number) + 1;
    const beside = new Set<number>();
    for (const at of near)
      for (const place of triangles[at] as readonly number[]) beside.add(place);
    beside.delete(to);
    for (const place of beside) {
      weigh(place, to);
      weigh(to, place);
    }
  }
  return triangles.flatMap((three, was) => (alive[was] === true ? [{ was, places: three }] : []));
}
