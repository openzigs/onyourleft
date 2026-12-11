// SPDX-License-Identifier: Apache-2.0

/**
 * **The line at its real length** — #3633, epic #3296, ADR 0101 D-3.2 and
 * D-3.3 (the amendment of 2026-12-09).
 *
 * An odometer is where a rider's front wheel is. Until #3633 the group ride's
 * rules spaced the line a wheel gap a rider: each bot held 0.65 m of odometer
 * behind the one ahead, so a line of eight was about 4.5 m long, where the
 * screen draws it a bicycle and a wheel gap a rider, about 17 m. Everything
 * the rider did relative to the line happened 3.7 times faster in the rules
 * than on the screen. The owner ruled on 2026-12-02 that the rules ride the
 * line at its real length, and on 2026-12-09 how.
 *
 * - **One spacing for the line**, {@link GROUP_LINE_SPACING_METRES}: a bike
 *   length and the bots' wheel gap. The bots start at it and hold it, the
 *   sweep sits one place ahead of the rider at it, and the drawing needs no
 *   shift.
 * - **Every distance between two riders of the line is open road**,
 *   {@link groupWheelGapM}: from the front wheel behind to the back wheel
 *   ahead, the odometer difference less a bike length. The bands of the
 *   rotation, the no-drop rule and the cues keep their numbers and read
 *   them so; so do the distances the rider is shown.
 * - **A place still counts front wheel to front wheel** (the owner's ruling
 *   of 2026-11-30): who is ahead of whom is the odometer's order.
 * - **The draft reads the open road** ({@link groupDraftFactors}), and a
 *   rider whose front wheel overlaps the wheel ahead has shelter that fades
 *   with the overlap, from all of it with the wheels just touching to none
 *   side by side (the owner's choice (b) of 2026-12-09).
 *
 * The lap race keeps its own gap and draft: nothing here is read there.
 *
 * Only `+ − × ÷`, comparisons, `Math.min` and `Math.max` (ADR 0067 D-5.2);
 * `spacing.test.ts` scans this file.
 */

import { BOT_TACTIC_WHEEL_GAP_METRES } from '../lap-race/tactics';

/**
 * A road bicycle and its rider, front wheel to back, metres: **1.75**, the
 * game's own (`apps/web` §`pack-layout.ts` `BIKE_LENGTH_METRES`, which a
 * test there holds equal to this).
 */
export const GROUP_BIKE_LENGTH_METRES = 1.75;

/**
 * How far apart two riders of a group ride's line are on the odometer when
 * the one behind holds the wheel, metres: a bike length and the bots' wheel
 * gap (`lap-race/tactics.ts` §`BOT_TACTIC_WHEEL_GAP_METRES`), **2.4**.
 */
export const GROUP_LINE_SPACING_METRES = GROUP_BIKE_LENGTH_METRES + BOT_TACTIC_WHEEL_GAP_METRES;

/**
 * The open road between the wheels, metres: from the front wheel of the
 * rider at `behindM` to the back wheel of the one at `aheadM`, both
 * odometers. Under zero where the front wheel overlaps the wheel ahead, and
 * a bike length under zero where the two are level.
 */
export function groupWheelGapM(aheadM: number, behindM: number): number {
  return aheadM - behindM - GROUP_BIKE_LENGTH_METRES;
}

/**
 * The nearest the draft reads a wheel, metres: **0.05**, the first gap of its
 * table and what it takes for level (`@onyourleft/physics` §`LEVEL_METRES`,
 * which this package cannot import; `packages/physics/src/group-ride.test.ts`
 * holds the two equal). A rider whose wheels just touch has the shelter of
 * this gap.
 */
export const GROUP_DRAFT_TOUCHING_METRES = 0.05;

/**
 * How much further back than {@link GROUP_DRAFT_TOUCHING_METRES} a rider at
 * or inside the touch is handed to the draft, metres: **a micrometre**. The
 * model takes the difference of two places, and in floating point that can
 * come out a hair under the table's first gap, which it reads as level and no
 * shelter at all: a step at the very touch the fade is there to smooth.
 */
const TOUCHING_MARGIN_METRES = 1e-6;

/**
 * Every rider's draft multiplier in a group ride's line, in the order given,
 * from their odometers, through **one call** of `draftFactors`: the shared
 * draft model, which reads a gap between two riders as the open road between
 * them (`physics` §`fieldDraftFactors`, ADR 0038 D-3.6).
 *
 * The model is handed each rider at the open road's own place: the line from
 * its front back, each gap to the one ahead {@link groupWheelGapM}, and never
 * nearer than {@link GROUP_DRAFT_TOUCHING_METRES}, so a rider at or inside a
 * wheel's touch is in its chain at the table's nearest gap. The shared model,
 * a room's draft and `physicsVersion` are not changed (the owner's ruling of
 * 2026-12-09, item 3).
 *
 * Then **an overlapping wheel** (the owner's choice (b) of 2026-12-09): a
 * rider whose front wheel is alongside the rider ahead of them, the odometer
 * difference `d` under a bike length, is beside that rider and not behind
 * them. Their shelter **fades with the overlap**, in a straight line: all of
 * that wheel's shelter with the wheels touching, none of it level. And beside
 * that rider, they are as far behind the wheel ahead of both as that rider
 * is, less the overlap: that rider's own shelter, fading in the same way the
 * other way round, all of it level and none with the wheels touching. A
 * rider beside another has the better of the two:
 *
 *     overlap s = (bike length − d) / bike length, 0 to 1
 *     k = min(touching + (1 − touching) · s, ahead + (1 − ahead) · (1 − s))
 *
 * where `touching` is the model's multiplier for them on that wheel at the
 * touch and `ahead` is the multiplier of the rider they overlap. So:
 *
 * - on the front of the line, half a wheel past the front rider, there is no
 *   wheel ahead of both and the second term is about 1: the shelter goes in
 *   proportion to the overlap, and half-wheeling buys nothing;
 * - in the line, moving up past a rider costs up to about half the shelter
 *   at half a wheel, and is back to the wheel's own once they are clear;
 * - **nothing jumps**: at the touch the first term is the wheel's own, and
 *   level with a rider the second is that rider's, which is what each of the
 *   two has the moment the other is a hair ahead. So the draft, and the
 *   *Draft* the rider is shown, never steps as one rider comes past another,
 *   whichever of the two is moving.
 *
 * **A rider aside**, `asideIndex` (the rotation's `aside`), is beside the
 * line and not in it: they **stay in its draft** (the owner's ruling of
 * 2026-12-09, item 7) and take nobody's. Between two riders of the line, they
 * have the shelter of the two in proportion to where their front wheel is
 * between those riders' front wheels: beside the front, the front's; level
 * with the second rider, the second's. Nobody of the line is behind them or
 * overlaps them, so passing beside a rider changes that rider's shelter not
 * at all. Behind the line's last front wheel they are on its back, latching,
 * and read as any rider behind it is.
 *
 * Who is ahead of whom is the odometer's order, ties broken by the order
 * given.
 */
export function groupDraftFactors(
  draftFactors: (distancesMetres: readonly number[]) => readonly number[],
  distancesMetres: readonly number[],
  asideIndex: number | null = null,
): readonly number[] {
  const count = distancesMetres.length;
  const aside = asideIndex === null ? undefined : distancesMetres[asideIndex];
  const byRoad = distancesMetres
    .map((distanceM, index) => ({ distanceM, index }))
    .filter((rider) => rider.index !== asideIndex)
    .sort((a, b) => b.distanceM - a.distanceM || a.index - b.index);
  // Aside, and with no rider of the line behind them: off its back, on its last wheel.
  const last = byRoad[byRoad.length - 1];
  const offTheBack = aside !== undefined && last !== undefined && aside < last.distanceM;
  if (offTheBack) byRoad.push({ distanceM: aside, index: asideIndex as number });
  const placed: number[] = new Array<number>(count).fill(0);
  let place = 0;
  byRoad.forEach((rider, at) => {
    if (at > 0) {
      const ahead = byRoad[at - 1] as { readonly distanceM: number };
      place -= Math.max(
        GROUP_DRAFT_TOUCHING_METRES + TOUCHING_MARGIN_METRES,
        groupWheelGapM(ahead.distanceM, rider.distanceM),
      );
    } else {
      place = rider.distanceM;
    }
    placed[rider.index] = place;
  });
  // Beside the line: handed to the model level with the rider of the line
  // whose front wheel is nearest behind theirs, where it changes nobody's.
  let beside: { readonly ahead: number; readonly behind: number; readonly share: number } | null =
    null;
  if (aside !== undefined && !offTheBack) {
    const behindAt = byRoad.findIndex((rider) => rider.distanceM <= aside);
    const behind = byRoad[behindAt] as { readonly distanceM: number; readonly index: number };
    const ahead = byRoad[Math.max(0, behindAt - 1)] as typeof behind;
    const apart = ahead.distanceM - behind.distanceM;
    beside = {
      ahead: ahead.index,
      behind: behind.index,
      share: apart > 0 ? (ahead.distanceM - aside) / apart : 0,
    };
    placed[asideIndex as number] = placed[behind.index] as number;
  }
  const touching = draftFactors(placed);
  const factors: number[] = [...touching];
  // Front to back, so the rider overlapped has its own answer already.
  byRoad.forEach((rider, at) => {
    if (at === 0) return;
    const ahead = byRoad[at - 1] as { readonly distanceM: number; readonly index: number };
    // How far short of the wheel's touch the front wheel is, as a share of a bike length.
    const overlap = Math.min(
      1,
      Math.max(0, -groupWheelGapM(ahead.distanceM, rider.distanceM) / GROUP_BIKE_LENGTH_METRES),
    );
    if (overlap === 0) return;
    const onTheWheel = touching[rider.index] as number;
    const level = factors[ahead.index] as number;
    factors[rider.index] = Math.min(
      onTheWheel + (1 - onTheWheel) * overlap,
      level + (1 - level) * (1 - overlap),
    );
  });
  if (beside !== null) {
    // The shelter of the two riders of the line they are between, in
    // proportion to where they are between their front wheels.
    const ahead = factors[beside.ahead] as number;
    const behind = factors[beside.behind] as number;
    factors[asideIndex as number] = ahead + (behind - ahead) * beside.share;
  }
  return factors;
}
