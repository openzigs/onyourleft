// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The HUD's group-ride controls — #3307, epic #3296, ADR 0101 D-3.7: the
 * **pull-off** press and the **sit-in** choice.
 *
 * ## Pull off: one button, one key
 *
 * A ride-time button, and the page's pull-off key while it is mounted: the
 * lane key toward the pull-off side (`group-ride/rider-input.ts`
 * §`asksToPullOff`: **A**), from a keyboard or from a Bluetooth remote the
 * system pairs as one. Either calls the ride's
 * {@link GroupRideRiderInput.pullOff}; a pad's button reaches the same press
 * through `GamepadIntents.tsx` and {@link pullOffPadPorts}. The button says
 * which side, because the side is fixed and stated on the ride (D-3.7).
 *
 * ## Unavailable off the front
 *
 * A press is taken only while the rider is on the front, and there the button
 * is lit: a 4 px edge in the HUD's ink (#3371, `theme.css`
 * §`.oyl-hud__pull-off`). Anywhere else the button is `aria-disabled`, drawn
 * in the HUD's muted ink with a dashed edge, and described by
 * {@link PULL_OFF_NOT_ON_FRONT_SENTENCE}, a sentence off the screen, or
 * {@link PULL_OFF_AHEAD_SENTENCE} while the rider is ahead of the line
 * (#3493); a press
 * then asks nothing. `aria-disabled` and not `disabled`, for
 * `ItemControl.tsx`'s reason: it stays in the tab order and says why. The key
 * and a pad are not gated here: the ride refuses a press off the front
 * (`group-ride/ride-group.ts` §`pressGroupPullOff`), and a key pressed as the
 * rider reaches the front reaches a ride the HUD has not drawn yet.
 *
 * ## Sit in: a toggle
 *
 * The design system's toggle (`aria-pressed`, and a fill a sighted rider
 * sees), at the ride-time size. On, the rider is never given the front; off,
 * they take their turn as it comes round. Available at any time in the ride.
 *
 * ## The pull's length: shorter and longer (#3631)
 *
 * Two buttons either side of the length now, *Pull length 30 s*, a group
 * named {@link PULL_LENGTH_LABEL}: {@link PULL_SHORTER_LABEL} and
 * {@link PULL_LONGER_LABEL}, a step of 10 s a press from 10 s to 2 min
 * (`group-ride/rider-input.ts`). Real buttons at the ride-time size, so a
 * key reaches each through the tab order; a pad's buttons reach the same
 * press through `GamepadIntents.tsx`. At either end of the range that
 * button is `aria-disabled`, for the pull-off's reason, and a press asks
 * nothing. Available at any time in the ride: on the front it moves the pull
 * running, and the strip's countdown with it. The new length is said through
 * the HUD's one live region by `GameView` (`group-ride-hud.ts`
 * §`groupRidePullLengthEvent`); nothing here is live. That sentence gives way
 * to a cue, so each button is also **described by the length**
 * (`aria-describedby`): focus on either reads it.
 *
 * ## The group's target: slower and faster (#3424)
 *
 * Two buttons under the pull's length, {@link GROUP_TARGET_SLOWER_LABEL} and
 * {@link GROUP_TARGET_FASTER_LABEL}, at the ride-time size: each press a step
 * of the group's target average, 1 km/h or 1 mph, the new number the average
 * for the rest of the ride (`group-ride/ride-group.ts` §`pressGroupTarget`).
 * The HUD's *Group* field shows it under the group's speed now. **A held
 * key is one step.** A step the group cannot make on the road left is
 * refused, and {@link GROUP_TARGET_LIMIT_SENTENCE} says so in the panel as
 * plain text (never a live region, #445) and describes the refused button,
 * until the next press. Never drawn on a phone, for the pull length's
 * reason (`theme.css` §"#3424"). No key and no pad button (the owner's
 * acceptance of #3424's question 3).
 *
 * ## The touch lock stays whole
 *
 * Rendered inside the HUD's locked region and **none of it carries
 * `TOUCH_LOCK_EXEMPT`**: while the lock is on a tap on either is refused like
 * a tap on *Pause*, and the key or a gamepad still pulls off, because the
 * lock stops neither. So while it is on the control says so, in words: plain
 * text in the panel, never a live region (#445).
 *
 * ## Neither can reach the trainer
 *
 * This file imports no trainer, port or transport, and hands the press to a
 * function of the ride's (ADR 0101 D-6.5).
 *
 * Mounted only on a ride that hands the HUD a group ride's input: `GameView`
 * does, on a group ride (`group-ride/group-ride-wiring.test.tsx`).
 */

import { useEffect, useRef, type JSX } from 'react';

import { Button, RIDE_SIZE_CLASS } from '../../design/Button';
import {
  asksToPullOff,
  GROUP_RIDE_PULL_OFF_SIDE,
  pullSecondsAfter,
  type GroupPullChange,
  type GroupRideRiderInput,
  type GroupTargetChange,
  type GroupTargetLimit,
} from '../group-ride/rider-input';
import type { ItemInputPort } from '../lap-race/item-input-port';
import type { SteerInputPort } from '../steer-port';
import { HIDES_ATTRIBUTE } from './controls-reveal';
import { CONTROL_MINIMUM_PIXELS } from './HudCore';

/**
 * What the pull-off button says, and so its accessible name: the press and
 * the side. New rider-facing wording, for the owner's approval in #3307's
 * pull request.
 */
export const PULL_OFF_BUTTON_LABEL = 'Pull off left';

/**
 * Why the button is unavailable, for a screen reader. New rider-facing
 * wording, for the owner's approval in #3307's pull request.
 */
export const PULL_OFF_NOT_ON_FRONT_SENTENCE = 'You are not on the front.';

/**
 * Why the button is unavailable while the rider is off the front of the line
 * (#3493): ahead of every rider of it, with their seat given up, so it is
 * nobody's turn they could end. The owner's words of 2026-11-29, for approval
 * in #3493's pull request.
 */
export const PULL_OFF_AHEAD_SENTENCE = 'You are ahead of the group, not on your turn.';

/**
 * What the control says while the touch lock is on. New rider-facing
 * wording, for the owner's approval in #3307's pull request.
 */
export const PULL_OFF_BY_KEY_SENTENCE =
  'Screen locked: pull off with the A key, a remote or a gamepad.';

/**
 * What the sit-in toggle says, and so its accessible name. New rider-facing
 * wording, for the owner's approval in #3307's pull request.
 */
export const SIT_IN_BUTTON_LABEL = 'Sit in';

/** The name of the pull-length group, and the words before the length it shows. ⚠️ For the owner's approval (#3631). */
export const PULL_LENGTH_LABEL = 'Pull length';

/** The accessible name of the button that shortens the pull; it draws a minus sign. ⚠️ For the owner's approval. */
export const PULL_SHORTER_LABEL = 'Shorter pull';

/** The accessible name of the button that lengthens it; it draws a plus sign. ⚠️ For the owner's approval. */
export const PULL_LONGER_LABEL = 'Longer pull';

/**
 * The names of the two buttons that change the group's target average a step
 * (#3424). The owner approved them on PR #3468 (2026-12-01).
 */
export const GROUP_TARGET_SLOWER_LABEL = 'Slower';
export const GROUP_TARGET_FASTER_LABEL = 'Faster';

/**
 * What the control says when a step is refused (#3424): the group cannot
 * average more, or less, on the road left. Plain text in the panel, and the
 * refused button's description. Approved by the owner on PR #3468.
 */
export const GROUP_TARGET_LIMIT_SENTENCE: Readonly<Record<GroupTargetLimit, string>> = {
  fastest: 'The group is at its fastest: it cannot average more on the road ahead.',
  slowest: 'The group is at its slowest: it cannot average less on the road ahead.',
};

/** The id of the refusal's sentence, which the refused button names. One HUD per page. */
const TARGET_LIMIT_ID = 'oyl-hud-group-target-limit';

/** The length as the control shows it: *30 s*. */
export function pullLengthText(seconds: number): string {
  return `${String(seconds)} s`;
}

/**
 * The id of the length the control shows: each of its two buttons is described
 * by it, so a screen reader that lands on *Longer pull* hears the length now,
 * whether or not the announcer's sentence had its frame (the review of PR
 * 3696). One HUD per page.
 */
const PULL_LENGTH_VALUE_ID = 'oyl-hud-pull-length-value';

/** The id the button's `aria-describedby` names while the lock is on. One HUD per page. */
const NOTE_ID = 'oyl-hud-pull-off-note';

/** The id it names while the rider is not on the front. One HUD per page. */
const NOT_ON_FRONT_ID = 'oyl-hud-pull-off-off-front';

/**
 * A group ride's press as the ports a gamepad reaches (`GamepadIntents.tsx`):
 * a lane change toward the pull-off side, and every button a lap race reads
 * as "use the item", pull off. A lane change the other way asks nothing.
 */
export function pullOffPadPorts(input: Pick<GroupRideRiderInput, 'pullOff'>): {
  readonly steering: SteerInputPort;
  readonly items: ItemInputPort;
} {
  return {
    steering: {
      steer: (intent) => {
        if (intent === GROUP_RIDE_PULL_OFF_SIDE) input.pullOff();
      },
    },
    items: { useItem: input.pullOff },
  };
}

export interface GroupRideControlsProps {
  readonly input: GroupRideRiderInput;
  /** The HUD's touch lock is on. */
  readonly touchLocked: boolean;
}

/** @see the module header */
export function GroupRideControls(props: GroupRideControlsProps): JSX.Element {
  const { input } = props;
  // Through a ref: the ride hands a new input on every frame, and the key's
  // listener is added once.
  const pullOff = useRef(input.pullOff);
  useEffect(() => {
    pullOff.current = input.pullOff;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!asksToPullOff(event)) return;
      // The key is the pull-off's now, so no later handler takes it too.
      event.preventDefault();
      pullOff.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const describedBy =
    [input.onFront ? undefined : NOT_ON_FRONT_ID, props.touchLocked ? NOTE_ID : undefined]
      .filter((id) => id !== undefined)
      .join(' ') || undefined;

  return (
    // #2600: both hide with Pause and End ride until touched (`controls-reveal.ts`);
    // `HudCore.tsx` §`controlsHeld` holds them drawn while the rider is on the front.
    <div className="oyl-hud__item" {...{ [HIDES_ATTRIBUTE]: '' }}>
      <button
        type="button"
        className={`oyl-hud__control oyl-hud__pull-off ${RIDE_SIZE_CLASS}`}
        onClick={() => {
          // `aria-disabled` stops no click: the refusal is here.
          if (!input.onFront) return;
          input.pullOff();
        }}
        aria-disabled={input.onFront ? undefined : true}
        aria-describedby={describedBy}
        style={{ minWidth: CONTROL_MINIMUM_PIXELS, minHeight: CONTROL_MINIMUM_PIXELS }}
      >
        {PULL_OFF_BUTTON_LABEL}
      </button>
      {input.onFront ? null : (
        <p id={NOT_ON_FRONT_ID} className="oyl-visually-hidden">
          {input.ahead === true ? PULL_OFF_AHEAD_SENTENCE : PULL_OFF_NOT_ON_FRONT_SENTENCE}
        </p>
      )}
      {props.touchLocked ? (
        <p id={NOTE_ID} className="oyl-hud__item-note">
          {PULL_OFF_BY_KEY_SENTENCE}
        </p>
      ) : null}
      <Button
        variant="toggle"
        size="ride"
        pressed={input.sittingIn}
        onClick={() => {
          input.sitIn(!input.sittingIn);
        }}
      >
        {SIT_IN_BUTTON_LABEL}
      </Button>
      {/* #3631: the pull's length, a step shorter or longer. */}
      <div className="oyl-hud__pull-length" role="group" aria-label={PULL_LENGTH_LABEL}>
        <PullStep input={input} change="shorter" />
        <p className="oyl-hud__pull-length-now">
          <span className="oyl-hud__pull-length-label">{PULL_LENGTH_LABEL}</span>{' '}
          <span id={PULL_LENGTH_VALUE_ID} className="oyl-hud__pull-length-value">
            {pullLengthText(input.pullSeconds)}
          </span>
        </p>
        <PullStep input={input} change="longer" />
      </div>
      {/* #3424: the group's target average, a step slower or faster. */}
      <div className="oyl-hud__group-target">
        <TargetStep input={input} change="slower" />
        <TargetStep input={input} change="faster" />
      </div>
      {input.targetLimit === undefined ? null : (
        <p id={TARGET_LIMIT_ID} className="oyl-hud__item-note">
          {GROUP_TARGET_LIMIT_SENTENCE[input.targetLimit]}
        </p>
      )}
    </div>
  );
}

/**
 * One of the target's two buttons (#3424). **A held key is one step**: the
 * click a browser makes for each repeat of a held Enter is stopped at its
 * keydown, while every press of a pointer, a switch or a key let go and
 * pressed again is a step. The button the last refusal was of is described
 * by its sentence.
 */
function TargetStep(props: {
  readonly input: GroupRideRiderInput;
  readonly change: GroupTargetChange;
}): JSX.Element {
  const { input, change } = props;
  const refused =
    input.targetLimit === (change === 'faster' ? 'fastest' : 'slowest')
      ? TARGET_LIMIT_ID
      : undefined;
  return (
    <button
      type="button"
      className={`oyl-button oyl-button--secondary oyl-hud__control oyl-hud__target-step ${RIDE_SIZE_CLASS}`}
      aria-describedby={refused}
      onKeyDown={(event) => {
        // A held key's repeats make no click, so no step (`lanes.ts`' rule for ride-time keys).
        if (event.repeat) event.preventDefault();
      }}
      onClick={() => {
        input.changeTarget(change);
      }}
    >
      {change === 'faster' ? GROUP_TARGET_FASTER_LABEL : GROUP_TARGET_SLOWER_LABEL}
    </button>
  );
}

/** One of the pull length's two buttons: unavailable, and saying so, at its end of the range. */
function PullStep(props: {
  readonly input: GroupRideRiderInput;
  readonly change: GroupPullChange;
}): JSX.Element {
  const { input, change } = props;
  const atEnd = pullSecondsAfter(input.pullSeconds, change) === input.pullSeconds;
  return (
    <button
      type="button"
      className={`oyl-button oyl-button--secondary oyl-hud__control oyl-hud__pull-step ${RIDE_SIZE_CLASS}`}
      aria-label={change === 'shorter' ? PULL_SHORTER_LABEL : PULL_LONGER_LABEL}
      aria-disabled={atEnd ? true : undefined}
      aria-describedby={PULL_LENGTH_VALUE_ID}
      onClick={() => {
        // `aria-disabled` stops no click: the refusal is here.
        if (atEnd) return;
        input.pullLength(change);
      }}
    >
      <span aria-hidden="true">{change === 'shorter' ? '−' : '+'}</span>
    </button>
  );
}
