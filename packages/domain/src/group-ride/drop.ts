// SPDX-License-Identifier: Apache-2.0

/**
 * **The kind of group ride** — #3420, epic #3296 Phase 2, ADR 0101.
 *
 * | Kind | The line |
 * |---|---|
 * | `no-drop` | waits, sweeps and regroups for the rider: `no-drop.ts` (#3301). **The default** (the owner's ruling 3 of 2026-11-26) |
 * | `drop` | holds its plan whatever the rider does: no wait, no sweep, no pace remembered, and every tick booked, so the group makes its stated average (ruling 1). A rider who leaves the draft gets **one warning**, a countdown of {@link GROUP_DROP_WARNING_MS}, and is then `dropped` |
 * | `soft-drop` | (#3421) the drop rules from a climb's start to its crest, where `climb-ahead.ts` §`lineClimbAheadM` is 0, and the no-drop rules everywhere else, the remembered pace included. Over the crest, with the rider behind or dropped, the line regroups as a no-drop line does, with no lower limit |
 *
 * A closed list: a kind from outside it, kept by another build or typed by
 * hand, is not guessed at. Where a kept value does not read, the ride is
 * `no-drop` (`apps/web` §`readGroupRideKept`), and a saved fact without a
 * kind was ridden `no-drop` (`@onyourleft/store` §`GroupRideFact.kind`).
 *
 * The warning, the `dropped` standing and the re-join are decided with the
 * rest of where the rider stands, in `no-drop.ts` §`stepNoDrop`, so a drop
 * ride and a no-drop ride measure the rider by the one rule.
 */

/** Every kind of group ride, the default first. */
export const GROUP_RIDE_KINDS = ['no-drop', 'drop', 'soft-drop'] as const;

/** One of {@link GROUP_RIDE_KINDS}. */
export type GroupRideKind = (typeof GROUP_RIDE_KINDS)[number];

/** The kind a ride is unless the rider chose another: **no-drop**. */
export const GROUP_RIDE_DEFAULT_KIND: GroupRideKind = 'no-drop';

/** Whether `value` is one of {@link GROUP_RIDE_KINDS}. */
export function isGroupRideKind(value: unknown): value is GroupRideKind {
  return GROUP_RIDE_KINDS.some((kind) => kind === value);
}

/**
 * How long a rider beyond the draft's reach is warned before they are
 * `dropped`, ms of ride time: **10 s** from the window they left it.
 * *Proposed*: a feel parameter for the harness (#3309) and the owner's ride.
 */
export const GROUP_DROP_WARNING_MS = 10_000;
