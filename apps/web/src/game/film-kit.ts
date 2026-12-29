// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the film's rider wears and rides — #4971: a darker green jersey, a white
 * helmet with a green band round its lower edge, and a green bicycle. Colours
 * alone, over the app's own models and maps; the cuffs of the jersey are white
 * in those already. The film's alone: a ride draws the rider in the kit they
 * chose, on the scheme a ride loads. Read by `three-renderer.ts` in the capture build,
 * for a shot with a camera of its own, and by nothing else.
 *
 * Pure: no three, no DOM.
 */

/** Packed sRGB. The bicycle's is the lighter of the two, being gloss paint and half in shade. */
export const FILM_KIT = {
  jersey: 0x14502a,
  bicycle: 0x1d6b38,
  helmetBand: 0x14502a,
} as const;

/** A helmet's shell is its one white part; what hangs from it or is cut into it is darker. */
const SHELL_LEAST = 0.8;

/** Two corners nearer than this are one, metres: each facet of the shell has its own. */
const SAME_CORNER_METRES = 1e-4;

/**
 * The vertices of a rider's helmet that its band is painted on: the lowest ring
 * of facets of its shell, all the way round. A facet of that ring has an edge
 * no other facet shares, which is the helmet's rim; every edge above it is
 * shared, a vent's with its own walls. ⚠️ It counts on no two facets sharing a
 * vertex, as `process_rider.py` §`add_quad` writes them: painting one then
 * reaches no other.
 *
 * @param positions three numbers a vertex
 * @param colours the vertices' own colours, linear, three numbers each
 * @param index three vertices a triangle
 */
export function helmetBand(
  positions: ArrayLike<number>,
  colours: ArrayLike<number>,
  index: ArrayLike<number>,
): ReadonlySet<number> {
  const corner = (vertex: number): string =>
    [0, 1, 2]
      .map((axis) => Math.round((positions[vertex * 3 + axis] as number) / SAME_CORNER_METRES))
      .join();
  const shell = (vertex: number): boolean =>
    [0, 1, 2].every((channel) => (colours[vertex * 3 + channel] as number) > SHELL_LEAST);
  const triangles = Array.from({ length: index.length / 3 }, (_, at) =>
    [0, 1, 2].map((each) => index[at * 3 + each] as number),
  );
  /** A triangle's three edges, each named by its two corners, whichever way it runs. */
  const edgesOf = (triangle: readonly number[]): string[] =>
    [0, 1, 2]
      .map((at) => [corner(triangle[at] as number), corner(triangle[(at + 1) % 3] as number)])
      .map((ends) => ends.sort().join('|'));
  const shared = new Map<string, number>();
  for (const edge of triangles.flatMap(edgesOf)) shared.set(edge, (shared.get(edge) ?? 0) + 1);
  const rim = new Set(
    triangles
      .filter(
        (triangle) =>
          triangle.every(shell) && edgesOf(triangle).some((edge) => shared.get(edge) === 1),
      )
      .flat(),
  );
  // And the other half of each facet, which has the rim's edge in its first half only.
  return new Set(triangles.filter((triangle) => triangle.some((vertex) => rim.has(vertex))).flat());
}
