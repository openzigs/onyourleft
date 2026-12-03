// SPDX-License-Identifier: Apache-2.0

/**
 * **How far off the rider's turn on the front is** — #3655, epic #3296,
 * ADR 0101 (the amendment of 2026-12-03).
 *
 * The owner's ride of 2026-12-03: *"I can see where I am but I don't know when
 * I should be moving up."* In a rotating line the rider holds the wheel ahead
 * and the line moves up under them each time the front pulls off, so their
 * turn comes after every pull still ahead of them. {@link riderTurnAhead}
 * counts those pulls and adds their lengths up:
 *
 * - **the pull running**, what is left of it: a bot's ends at
 *   `RotationPull.endsAtMs`, and one that is overdue (held by a bend or a
 *   climb, or by a line that waits) has nothing left, **never less**;
 * - **every pull after it**, as planned: `rotation.ts` §`botPullPlannedMs`,
 *   the bot's strength and what is left of its reserve now, without the seeded
 *   variation it is drawn with when it reaches the front (±10 %);
 * - **a bot that is tired already has none**: exhausted, or under
 *   {@link ROTATION_TIRED_WBAL_SHARE} of its W′, it comes round in the first
 *   window it could (`rotation.ts` §`tired`), so its pull, running or to
 *   come, counts for nothing here.
 *
 * So it is an estimate, for a reading that says "about": a tired bot pulls off
 * early and the answer falls by what was left of its pull, in the window the
 * rotation decides it.
 *
 * `null` where the rider has no turn coming to count down to: a line with no
 * rider, a rider who **sits in** (the bot behind pulls through in their
 * place), one **on the front** (their turn is now: the pull's own countdown is
 * the reading), and one off the line's order who has not pulled off. A rider
 * who has pulled off is going to the back, and every member of the order is
 * ahead of them.
 *
 * Read, never written: nothing here decides anything, and no state is kept,
 * so a ride is the same ride with and without it. Time is the caller's
 * `atMs`; with the clock stopped the answer does not move.
 *
 * Only `+ − × ÷`, `min` and `max` (ADR 0067 D-5.2).
 */

import type { BotEnergy } from '../lap-race/wbal';
import { botPullPlannedMs, ROTATION_TIRED_WBAL_SHARE, type RotationState } from './rotation';

/** What {@link riderTurnAhead} reads beside the rotation. */
export interface TurnAheadView {
  /** Ride time now, ms. */
  readonly atMs: number;
  /** Whether the rider has chosen to sit in. */
  readonly sittingIn: boolean;
  /** Every bot's reserve now, by id; a bot with none here is taken at a full one. */
  readonly energy?: Readonly<Record<string, BotEnergy>>;
}

/** The pulls between the rider and the front. */
export interface TurnAhead {
  /** How many members pull before the rider does: 1 when the rider is next. */
  readonly riders: number;
  /** About how long until the rider's turn, ms: 0 or more. */
  readonly ms: number;
}

/** The members who pull before the rider, and about how long they take. @see the module note */
export function riderTurnAhead(state: RotationState, view: TurnAheadView): TurnAhead | null {
  const rider = state.line.find((member) => member.kind === 'rider')?.id;
  if (rider === undefined || view.sittingIn) return null;
  const seat = state.order.indexOf(rider);
  const ahead = seat >= 0 ? state.order.slice(0, seat) : state.aside === rider ? state.order : [];
  if (ahead.length === 0) return null;
  const { pull } = state;
  let ms = 0;
  ahead.forEach((id, at) => {
    const member = state.line.find((each) => each.id === id);
    const energy = view.energy?.[id];
    // Tired already, as the rotation reads it: it pulls off in its first window.
    if (
      member?.kind === 'bot' &&
      energy !== undefined &&
      (energy.exhausted ||
        energy.wbalJoules < ROTATION_TIRED_WBAL_SHARE * member.capacity.wPrimeJoules)
    ) {
      return;
    }
    ms +=
      at === 0 && pull !== null && pull.by === id
        ? Math.max(0, pull.endsAtMs - view.atMs)
        : botPullPlannedMs(state.line, id, energy);
  });
  return { riders: ahead.length, ms };
}
