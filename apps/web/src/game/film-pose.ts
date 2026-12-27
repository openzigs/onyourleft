// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the film's rider holds her head and her face — #4962: up, looking along
 * the road, and smiling. The film's alone: a ride draws nobody's face from the
 * front, and what it draws from behind has the head where `bicycle.ts`
 * §`RIDER_STANCES` puts it for that. Read by `three-renderer.ts` in the
 * capture build, for a shot with a camera of its own, and by nothing else.
 *
 * Pure: no three, no DOM.
 */

/**
 * How far the head is turned up from where the ride holds it, radians, half of
 * it at the neck: from the road in front of the wheel to the road ahead.
 */
export const FILM_GAZE_RADIANS = (-26 * Math.PI) / 180;

/** Three numbers of the rider model's own rest frame, metres: `x` to a side, `y` up, `z` the way she faces. */
export type FacePoint = readonly [x: number, y: number, z: number];

/** Something of the face moved by `by`, most at `at` and hardly at all twice `reach` from it. */
interface FaceMove {
  readonly at: FacePoint;
  readonly by: FacePoint;
  readonly reach: number;
}

/**
 * Where the corner of the woman rider's mouth is in `rider_female.glb`, on the
 * side `x` is positive: {@link filmSmile} is of that face and no other.
 */
export const FILM_MOUTH_CORNER: FacePoint = [0.0214, 0.6058, 0.1319];

/** A closed smile, one side of it: the corner of the mouth drawn out and up, and the cheek raised over it. */
const SMILE: readonly FaceMove[] = [
  { at: FILM_MOUTH_CORNER, by: [0.0045, 0.0065, -0.0035], reach: 0.0085 },
  { at: [0.033, 0.628, 0.124], by: [0.0015, 0.003, 0.0035], reach: 0.013 },
];

/**
 * A point of the rider's face and the way it faces, smiling. Both sides alike;
 * a point nowhere near the mouth is handed back as it is.
 */
export function filmSmile(
  point: FacePoint,
  normal: FacePoint,
): { readonly point: FacePoint; readonly normal: FacePoint } {
  const moved = [...point] as [number, number, number];
  const turned = [...normal] as [number, number, number];
  for (const side of [1, -1]) {
    for (const { at, by, reach } of SMILE) {
      const from = [point[0] - side * at[0], point[1] - at[1], point[2] - at[2]] as const;
      const push = [side * by[0], by[1], by[2]] as const;
      const apart = (from[0] ** 2 + from[1] ** 2 + from[2] ** 2) / reach ** 2;
      if (apart > 9) continue;
      const share = Math.exp(-apart / 2);
      // The surface leans where the push falls away across it.
      const along = push[0] * normal[0] + push[1] * normal[1] + push[2] * normal[2];
      for (const axis of [0, 1, 2] as const) {
        moved[axis] += share * push[axis];
        turned[axis] += (share * along * from[axis]) / reach ** 2;
      }
    }
  }
  const length = Math.hypot(...turned) || 1;
  return { point: moved, normal: [turned[0] / length, turned[1] / length, turned[2] / length] };
}
