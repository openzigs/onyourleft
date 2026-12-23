// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A rider's own draft strength, on the ride** — #4591, the owner's ruling of
 * 2026-12-20: in a group ride *"each rider has their own draft slider,
 * 0–100 %, that they may move at any time during the ride. It scales only
 * their own draft benefit."*
 *
 * One slider and the figure it stands at. `GameView` offers it only where
 * `RoomConnection.draftStrength()` says the strength is the rider's to move:
 * a group ride in a room that drafts, joined. Never in a race, whose strength
 * is the room's and fixed, and never with drafting off (#787 stays the
 * switch).
 *
 * ## What it changes
 *
 * The share of the draft this rider takes, and nothing else: the room works
 * the draft out (ADR 0038 D-4) from the strength this rider last stated, and
 * the device predicts with the same figure until the room corrects it. ⚠️ It
 * reaches no trainer write: drafting changes the rider's speed in the room,
 * as it did before, and what the trainer is sent does not read it.
 *
 * ## Operable without a pointer
 *
 * A native range input, so the arrow keys move it a step, Page Up and Page
 * Down further, Home and End to its ends, and a screen reader says its name,
 * its value as a percentage (`aria-valuetext`) and that it is a slider. The
 * figure beside it is the same value in text, so the strength is never said
 * by the thumb's place alone (WCAG 2.2 SC 1.4.1).
 *
 * ## Why it keeps its own figure
 *
 * `GameView` draws the HUD from the ride's frame, a few times a second. A
 * controlled input that waited for the next frame would be put back to its
 * old value in the middle of a drag, so the figure the rider is moving is
 * held here and handed up on every change; a strength that changes under it
 * (a room joined again) replaces it.
 */

import { useId, useState, type JSX } from 'react';

import { HIDES_ATTRIBUTE } from './controls-reveal';

/** How far one arrow key moves the slider, in percent. */
export const DRAFT_STRENGTH_STEP = 5;

/**
 * Every rider-facing word of the control. Approved by the owner, 2026-12-20
 * (#4601). The room panel's slider says the same words (#4602,
 * `rooms/RoomPanel.tsx`): the strength set before the ride is this one.
 */
export const DRAFT_STRENGTH_TEXT = {
  /** The slider's visible label and its accessible name. */
  label: 'Draft strength',
  /** What the slider is, for a screen reader: read with its name. */
  describes: 'How much of the draft you take. It changes your ride only.',
  /** The value in words: the figure beside the slider, and what a screen reader says. */
  value: (percent: number): string => `${String(percent)} %`,
} as const;

export interface DraftStrengthControlProps {
  /** The strength in force, in whole percent, 0 to 100. */
  readonly percent: number;
  /** The rider moved it. Called on every change, with a whole percent. */
  readonly onChange: (percent: number) => void;
}

export function DraftStrengthControl({
  percent,
  onChange,
}: DraftStrengthControlProps): JSX.Element {
  // The figure being moved, and the strength it was last taken from: when the
  // strength in force changes under the control, that replaces it.
  const [held, setHeld] = useState({ from: percent, shown: percent });
  const shown = held.from === percent ? held.shown : percent;
  const describesId = useId();
  return (
    <div className="oyl-hud__draft-strength" {...{ [HIDES_ATTRIBUTE]: '' }}>
      <label className="oyl-hud__draft-strength-slider">
        <span className="oyl-hud__draft-strength-label">{DRAFT_STRENGTH_TEXT.label}</span>{' '}
        <input
          type="range"
          min={0}
          max={100}
          step={DRAFT_STRENGTH_STEP}
          value={shown}
          aria-valuetext={DRAFT_STRENGTH_TEXT.value(shown)}
          aria-describedby={describesId}
          onChange={(event) => {
            const next = Number(event.currentTarget.value);
            if (!Number.isInteger(next) || next < 0 || next > 100) return;
            setHeld({ from: percent, shown: next });
            onChange(next);
          }}
        />
      </label>{' '}
      {/* Not a live region: the slider says its own value as it moves. */}
      <span className="oyl-hud__draft-strength-value" aria-hidden="true">
        {DRAFT_STRENGTH_TEXT.value(shown)}
      </span>
      <span id={describesId} className="oyl-visually-hidden">
        {DRAFT_STRENGTH_TEXT.describes}
      </span>
    </div>
  );
}
