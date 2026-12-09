// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the rider can tell the group, as the HUD reads it** — #3307, epic
 * #3296, ADR 0101 D-3.7 and D-6.5: the pull-off press and the sit-in choice,
 * the side a rider pulls off to, and the lane key that asks for it.
 *
 * Apart from `ride-group.ts`, which holds what a press does to the session,
 * so the HUD takes this and brings none of the group's rules, physics or
 * store with it. It imports `lanes.ts` and the pad layout's name from
 * `gamepad-port.ts`, each of which imports nothing.
 *
 * ## The pull's length (#3631, the owner's request of 2026-12-02)
 *
 * *"Should be able to dynamically set pull length while riding."* The rider
 * makes their pull **shorter** or **longer** in steps of
 * {@link GROUP_PULL_SECONDS_STEP}, from {@link GROUP_PULL_SECONDS_LEAST} to
 * {@link GROUP_PULL_SECONDS_MOST}: two buttons on the HUD
 * (`hud/GroupRideControls.tsx`) and a pad's buttons
 * ({@link readPullLengthPads}), each one press a step. It takes effect on the
 * pull running, if they are on the front, and on every pull after
 * (`@onyourleft/domain` §`RotationView.riderPullMs`). No bot's pull changes.
 *
 * ## The group's target: slower and faster (#3424)
 *
 * Two buttons on the HUD, each a step of the group's target average, the
 * new number being the average for the rest of the ride. No key and no pad
 * button: the lane keys are steering's and the pull-off's (the owner's
 * acceptance of #3424's question 3, 2026-11-28).
 *
 * ## The three inputs are one press
 *
 * The lane key toward {@link GROUP_RIDE_PULL_OFF_SIDE}, the HUD's *Pull off*
 * button and a gamepad's button all call {@link GroupRideRiderInput.pullOff}
 * (`hud/GroupRideControls.tsx`). `GameView` hands the HUD one on a group ride
 * and no other: the press goes to `ride-group.ts` §`pressGroupPullOff`, which
 * takes it only while the rider is on the front.
 *
 * ## Neither can reach the trainer
 *
 * A press is an input to the rotation and to a drawing. Nothing here, and
 * nothing it is handed to, imports a trainer, a port or a transport
 * (ADR 0101 D-6.5, in the manner of ADR 0088 D-5);
 * `group-ride-cannot-reach-trainer.test.tsx` presses both through a ride and
 * holds every write to the unpressed ride's.
 */

import { FORWARDED_MAPPING, type PadSnapshot } from '../gamepad-port';
import { steerIntentOfKey, type SteerIntent, type SteerKeyEvent } from '../lanes';

/** The shortest pull the rider can choose, seconds: **10**. */
export const GROUP_PULL_SECONDS_LEAST = 10;

/** The longest, seconds: **2 min**. */
export const GROUP_PULL_SECONDS_MOST = 120;

/** One press changes it by this, seconds: **10**. */
export const GROUP_PULL_SECONDS_STEP = 10;

/** The two things a press can ask of the pull's length. */
export const GROUP_PULL_CHANGES = ['shorter', 'longer'] as const;

/** One of {@link GROUP_PULL_CHANGES}. */
export type GroupPullChange = (typeof GROUP_PULL_CHANGES)[number];

/**
 * The pull length one press on from `seconds`: the next multiple of
 * {@link GROUP_PULL_SECONDS_STEP} that way, held to the range. So the first
 * ride's 15 s (`choice.ts` §`GROUP_WALKTHROUGH_RIDER_PULL_MS`) goes to 10 or
 * to 20, and at either end a press gives the length it was handed.
 */
export function pullSecondsAfter(seconds: number, change: GroupPullChange): number {
  const next =
    change === 'shorter'
      ? (Math.ceil(seconds / GROUP_PULL_SECONDS_STEP) - 1) * GROUP_PULL_SECONDS_STEP
      : (Math.floor(seconds / GROUP_PULL_SECONDS_STEP) + 1) * GROUP_PULL_SECONDS_STEP;
  return Math.min(GROUP_PULL_SECONDS_MOST, Math.max(GROUP_PULL_SECONDS_LEAST, next));
}

/**
 * The two things a press can ask of the group's target average (#3424): a
 * step slower or a step faster, 1 km/h or 1 mph (`ride-group.ts`
 * §`pressGroupTarget`).
 */
export const GROUP_TARGET_CHANGES = ['slower', 'faster'] as const;

/** One of {@link GROUP_TARGET_CHANGES}. */
export type GroupTargetChange = (typeof GROUP_TARGET_CHANGES)[number];

/**
 * Why the last step of the target was refused (#3424): the group is at its
 * fastest, or its slowest, on the road left.
 */
export type GroupTargetLimit = 'fastest' | 'slowest';

/**
 * The side the rider pulls off to: **their left**, one fixed side for the
 * whole of Phase 1 (ADR 0101 D-3.7, Q6), so the lane key is `lanes.ts`
 * §`STEER_KEYS`' **A**. Proposed in #3307's pull request, for the owner.
 */
export const GROUP_RIDE_PULL_OFF_SIDE: SteerIntent = 'lane-left';

/** A group ride's two inputs and what the HUD shows of them, as the ride stands on this frame. */
export interface GroupRideRiderInput {
  /** The rider is on the front, where a pull-off press is taken. */
  readonly onFront: boolean;
  /**
   * The rider has ridden off the front of the line (#3493, role
   * `off-the-front`): the button says they are ahead of the group, not on
   * their turn. Absent, they have not.
   */
  readonly ahead?: boolean;
  /** The rider has chosen to sit in. */
  readonly sittingIn: boolean;
  /** The rider pressed pull off: a key, the HUD's button or a gamepad. */
  readonly pullOff: () => void;
  /** The rider chose to sit in, or to take their turns again. */
  readonly sitIn: (sittingIn: boolean) => void;
  /** How long the rider's pull is now, seconds (#3631). */
  readonly pullSeconds: number;
  /** The rider asked for a shorter or a longer pull: a tap, a key on a focused button, or a pad's button. */
  readonly pullLength: (change: GroupPullChange) => void;
  /** The rider asked for the group's target a step slower or faster (#3424): a tap, or a key on a focused button. */
  readonly changeTarget: (change: GroupTargetChange) => void;
  /** The last step was refused, and why (#3424); absent, it was not. */
  readonly targetLimit?: GroupTargetLimit | undefined;
}

/**
 * Whether a key asks to pull off: the lane key toward
 * {@link GROUP_RIDE_PULL_OFF_SIDE}, under `lanes.ts`' discipline for every
 * ride-time key, so never from a form field, never a shortcut, and **never a
 * held key's repeats**.
 */
export function asksToPullOff(event: SteerKeyEvent): boolean {
  return steerIntentOfKey(event) === GROUP_RIDE_PULL_OFF_SIDE;
}

/**
 * A standard-mapping pad's buttons for the pull's length (#3631): the D-pad's
 * **up** (12) and the right shoulder (5) for longer, its **down** (13) and
 * the left shoulder (4) for shorter. None is read by anything else on a group
 * ride: the D-pad's left and right are the lanes' (`delivery/gamepad-input.ts`),
 * and the face buttons pull off (`hud/GroupRideControls.tsx`
 * §`pullOffPadPorts`). ⚠️ Proposed in #3631's pull request, for the owner.
 */
export const PULL_LENGTH_PAD_BUTTONS: Readonly<Record<number, GroupPullChange>> = Object.freeze({
  4: 'shorter',
  5: 'longer',
  12: 'longer',
  13: 'shorter',
});

/**
 * The Android shell's numbered buttons (1-based) for it: **5** shorter and
 * **6** longer, a generic pad's two shoulders, since the shell forwards no
 * D-pad. 2, 3 and 4 pull off. ⚠️ Proposed, for the owner.
 */
export const PULL_LENGTH_NUMBERED_BUTTONS: Readonly<Record<number, GroupPullChange>> =
  Object.freeze({ 5: 'shorter', 6: 'longer' });

/** The pull-length buttons held on each pad slot, as the last poll saw them. */
export interface PullLengthPadState {
  readonly held: readonly (ReadonlySet<number> | undefined)[];
}

export const NO_PULL_LENGTH_PADS_HELD: PullLengthPadState = Object.freeze({
  held: Object.freeze([]),
});

const STANDARD_PULL = new Map(
  Object.entries(PULL_LENGTH_PAD_BUTTONS).map(([at, change]) => [Number(at), change] as const),
);
// The shell forwards numbered button N as pad button N - 1 (`gamepad-port.ts`).
const FORWARDED_PULL = new Map(
  Object.entries(PULL_LENGTH_NUMBERED_BUTTONS).map(
    ([at, change]) => [Number(at) - 1, change] as const,
  ),
);
const UNMAPPED_PULL = new Map<number, GroupPullChange>();

/**
 * One poll of every pad: a change for each pull-length button that went down
 * since the last, and nothing for one still held, so a button held for a
 * second of frames is one step. A pad whose layout nobody here knows asks
 * nothing.
 */
export function readPullLengthPads(
  state: PullLengthPadState,
  pads: readonly (PadSnapshot | null)[],
): { readonly state: PullLengthPadState; readonly changes: readonly GroupPullChange[] } {
  const held: (ReadonlySet<number> | undefined)[] = [];
  const changes: GroupPullChange[] = [];
  pads.forEach((pad, slot) => {
    if (pad === null || pad.connected !== true) {
      held[slot] = undefined;
      return;
    }
    const layout =
      pad.mapping === 'standard'
        ? STANDARD_PULL
        : pad.mapping === FORWARDED_MAPPING
          ? FORWARDED_PULL
          : UNMAPPED_PULL;
    const before = state.held[slot];
    const now = new Set<number>();
    for (const [button, change] of layout) {
      if (pad.buttons[button]?.pressed !== true) continue;
      now.add(button);
      if (before?.has(button) !== true) changes.push(change);
    }
    held[slot] = now;
  });
  return { state: { held }, changes };
}
