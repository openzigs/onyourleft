// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The foot and shaft of the realistic world's lamp post, turned — #4876.
 *
 * The lamp is Poly Haven's `street_lamp_01`, cut from 30 610 triangles to 223
 * (`tools/realistic/sources.ts` §`ROADSIDE_MODEL_SOURCES`). The cut spent them
 * on the lantern, which is most of its shape from the road, and what it left
 * of the foot was a lump: five corners at the ground, three at the waist and
 * four at the collar, each ring twisted against the next. A lamp stands two
 * metres from the road's edge, and a rider passes it at arm's length.
 *
 * So everything of the model under its shaft's top is made again, as a turner
 * would: rings about the lamp's own axis, at the heights and the radii the
 * scan has there ({@link LAMP_FOOT_RINGS}), and a round shaft out of them.
 * ⚠️ **In the triangles it takes out, 52 for 52**, so the lamp is
 * under every count it was.
 *
 * Pure, and names no rendering library.
 */

/** A model as `realistic-assets.ts` hands it over: three vertices a triangle. */
interface Turned {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly colour: Float32Array;
  readonly triangles: number;
}

/** The height the shaft ends at, under the lamp's first collar, in metres; a little over the scan's own ring there. */
export const LAMP_SHAFT_TOP_METRES = 2.47;

/**
 * The foot's rings, as height and radius in metres: read off the scan's own
 * vertices, whose rings stand at 0, 0.17, 0.33 and 0.72 m. The last closes to
 * a point inside the shaft.
 */
export const LAMP_FOOT_RINGS: readonly (readonly [number, number])[] = [
  [0, 0.178],
  [0.16, 0.142],
  [0.33, 0.096],
  [0.72, 0.128],
  [0.85, 0],
];

/** How many sides the foot has, and the shaft. */
const FOOT_SIDES = 6;
const SHAFT_SIDES = 5;

/** The shaft, as height and radius at its foot, inside the foot's last ring, and at its top. */
const SHAFT_RINGS: readonly (readonly [number, number])[] = [
  [0.76, 0.054],
  [LAMP_SHAFT_TOP_METRES - 0.01, 0.045],
];

/** `rings` of `sides` as triangles facing out, each corner's normal the turned surface's own. */
function turned(
  rings: readonly (readonly [number, number])[],
  sides: number,
  position: number[],
  normal: number[],
): void {
  const corner = (ring: number, side: number): void => {
    const [y, radius] = rings[ring] as readonly [number, number];
    const angle = ((side + 0.5) / sides) * Math.PI * 2;
    const [x, z] = [Math.sin(angle), Math.cos(angle)];
    // The profile's slope here, over the rings either side of it.
    const [belowY, belowRadius] = rings[Math.max(0, ring - 1)] as readonly [number, number];
    const [aboveY, aboveRadius] = rings[Math.min(rings.length - 1, ring + 1)] as readonly [
      number,
      number,
    ];
    const up = belowRadius - aboveRadius;
    const out = aboveY - belowY;
    const length = Math.hypot(up, out);
    position.push(x * radius, y, z * radius);
    normal.push((x * out) / length, up / length, (z * out) / length);
  };
  for (let ring = 0; ring + 1 < rings.length; ring += 1) {
    for (let side = 0; side < sides; side += 1) {
      corner(ring, side);
      corner(ring, side + 1);
      corner(ring + 1, side + 1);
      // A ring closed to a point has one triangle a side.
      if ((rings[ring + 1] as readonly [number, number])[1] === 0) continue;
      corner(ring, side);
      corner(ring + 1, side + 1);
      corner(ring + 1, side);
    }
  }
}

/** `lamp` with everything under {@link LAMP_SHAFT_TOP_METRES} turned, in the colour of what it replaces. */
export function lampWithTurnedFoot(lamp: Turned): Turned {
  const position: number[] = [];
  const normal: number[] = [];
  const colour: number[] = [];
  const painted = [0, 0, 0];
  let taken = 0;
  for (let at = 0; at < lamp.position.length; at += 9) {
    const under = [1, 4, 7].every((y) => (lamp.position[at + y] as number) < LAMP_SHAFT_TOP_METRES);
    for (let k = 0; k < 9; k += 1) {
      if (under) painted[k % 3] = (painted[k % 3] as number) + (lamp.colour[at + k] as number);
      else {
        position.push(lamp.position[at + k] as number);
        normal.push(lamp.normal[at + k] as number);
        colour.push(lamp.colour[at + k] as number);
      }
    }
    if (under) taken += 3;
  }
  // A model with no foot under that height is not this lamp: it is left alone.
  if (taken === 0) return lamp;
  turned(LAMP_FOOT_RINGS, FOOT_SIDES, position, normal);
  turned(SHAFT_RINGS, SHAFT_SIDES, position, normal);
  while (colour.length < position.length) colour.push(...painted.map((sum) => sum / taken));
  return {
    position: Float32Array.from(position),
    normal: Float32Array.from(normal),
    colour: Float32Array.from(colour),
    triangles: position.length / 9,
  };
}
