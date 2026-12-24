// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Where a bridge's walls are open** — #4821: stretches of the road, on the
 * odometer, that carry no parapet on one side, because something joins the
 * road there. `parapet-mouths.ts` finds them; everything that stands a wall
 * along the ridden road (`waterways.ts` §`deckPieces`, `mapped-spans.ts`,
 * `overpasses.ts` §`underpassBoxes`) lays its boxes over what is left, and
 * `roadside-safety.ts` ends a guard rail at the same places.
 *
 * Arithmetic on intervals, and nothing else: it imports no other module, so
 * any of those can read it.
 */

/** A stretch of the road, `from` before `to`, as odometer readings. */
export interface WallStretch {
  readonly from: number;
  readonly to: number;
}

/** Which side of the road: 1 its right, −1 its left. */
export type WallSide = 1 | -1;

/** The open stretches each side: in order along the road, none touching the next. */
export interface WallGaps {
  readonly right: readonly WallStretch[];
  readonly left: readonly WallStretch[];
}

/** Every wall unbroken. */
export const NO_WALL_GAPS: WallGaps = Object.freeze({ right: [], left: [] });

/** `gaps`' stretches on `side`. */
export function gapsOn(gaps: WallGaps, side: WallSide): readonly WallStretch[] {
  return side === 1 ? gaps.right : gaps.left;
}

/** `stretches` in order along the road, those that meet or overlap as one. */
export function joined(stretches: readonly WallStretch[]): readonly WallStretch[] {
  if (stretches.length < 2) return stretches;
  const out: { from: number; to: number }[] = [];
  for (const { from, to } of [...stretches].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last !== undefined && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
}

/**
 * What of `from`–`to` is left outside `gaps`, in order; `gaps` as
 * {@link joined} hands them. One stretch, the whole, where none is in it.
 */
export function outside(
  gaps: readonly WallStretch[],
  from: number,
  to: number,
): readonly WallStretch[] {
  const left: WallStretch[] = [];
  let at = from;
  for (const gap of gaps) {
    if (gap.to <= at) continue;
    if (gap.from >= to) break;
    if (gap.from > at) left.push({ from: at, to: gap.from });
    at = gap.to;
  }
  if (at < to) left.push({ from: at, to });
  return left;
}
