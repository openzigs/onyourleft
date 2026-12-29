// SPDX-License-Identifier: Apache-2.0

/**
 * The paint of the rider's own bicycle in the realistic world — #5046.
 *
 * ## A key, for `kit-colour.ts`' reasons
 *
 * What is stored is the **name** of one of the three paint schemes the road
 * bike ships with, never a colour or a file. What a scheme looks like is
 * `apps/web/src/game/`'s: `realistic-assets.ts` §`AERO_BIKE_SCHEMES` is held to
 * these keys by the typechecker, both ways.
 *
 * It is on the athlete row beside the kit colour, so it travels with the
 * account export and goes with an erase. Nothing sends it anywhere: a room's
 * other riders are not told it.
 *
 * ## An unrecognised value falls back rather than throwing
 *
 * A hand-edited row decides only what colour a bicycle is, so it reads as the
 * default and the athlete's row still decodes.
 */

/**
 * | Key | Paint |
 * |---|---|
 * | `green-white` | Deep green with white panels, gloss. **The default.** |
 * | `black-green` | Matt black carbon with bright green panels. |
 * | `white-green` | White with bright green panels, gloss. |
 */
export type BicyclePaint = 'green-white' | 'black-green' | 'white-green';

/** Every permitted value, the default first: the order Settings offers them in. */
export const BICYCLE_PAINTS: readonly BicyclePaint[] = [
  'green-white',
  'black-green',
  'white-green',
];

/** What a rider who has not chosen rides. */
export const DEFAULT_BICYCLE_PAINT: BicyclePaint = 'green-white';

/** The paint a stored value names, or {@link DEFAULT_BICYCLE_PAINT} for anything else. */
export function parseBicyclePaint(value: unknown): BicyclePaint {
  return BICYCLE_PAINTS.find((paint) => paint === value) ?? DEFAULT_BICYCLE_PAINT;
}
