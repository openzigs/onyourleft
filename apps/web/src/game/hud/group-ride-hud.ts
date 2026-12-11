// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A group ride on the HUD — #3305 (epic #3296,
 * [ADR 0101](../../../../../docs/adr/0101-the-ai-group-ride.md) D-2.7, D-3.6
 * and D-5): the **role strip**, the **cue line** and the cue's sentence for
 * the announcer. `hud/lap-race-hud.ts` is the pattern.
 *
 * `fields.ts` reads {@link groupRideReadings} into the HUD's fields and
 * `HudCore.tsx` classes them; `GameView` supplies `HudInput.groupRide` on a
 * ride with a group (`group-ride/ride-group.ts` §`groupRideStrip`), so every
 * other ride's HUD is unchanged.
 *
 * ## The role strip: two fields
 *
 * *In line* — the rider's place in the line and the line's size, and under
 * it **the pull's countdown while the rider is on the front and at no other
 * time** (D-3.6), or else the gap to the wheel ahead. **Where the rules have
 * the rider in another seat than the place shown, the seat is under it in
 * their place**: *Your place 4 of 8* (#3622, the owner's ruling of
 * 2026-12-01). **On a wheel with a turn on the front coming, it is how far
 * off that turn is**: *Front in 2 riders · ~50 s*, and *You're next · ~20 s*
 * with one rider ahead (#3655, the owner's ride of 2026-12-03:
 * {@link GroupRideHud.frontIn}), in place of a gap the rider is holding;
 * a gap past the wheel's band is still the gap. *Group* — the group's
 * speed now, and under it the average the rider chose for the ride (D-2.7:
 * two speeds, because the group rides faster than the average on the flat
 * and slower on a climb). Two fields, in a lap race's two places and under
 * its class, because a phone's secondary tier has height for two rows and a
 * race's two were measured to fit there (`theme.css` §"A LAP RACE ON THE
 * HUD"); a ride runs one mode, so the two never meet. On a phone the ghost's
 * gap and the wind give way to them, as they do to a race's.
 *
 * **On a drop ride** (#3420): while the rider's warning runs, the countdown to
 * being dropped is under the place, in the pull's countdown's place; once
 * they are dropped the field is *Dropped*, with **the gap to the group** in
 * place of a place in the line, until they are back on its last wheel.
 * While warned and behind every rider of the group the field is *Off the
 * back*, with how far behind its last wheel they are, never the seat in the
 * line they are losing (combo-1128c: "In line 5 of 6" for a rider last and
 * 30 m off the back). In Quiet (#3422) these two win over the role's or the
 * cue's label, the more urgent state; the drop kinds' Quiet words are *Close
 * up* and *Dropped*.
 *
 * **Off the front** (#3493, the owner's ruling of 2026-11-29): a rider who
 * rides past the whole line gives up their seat (role `off-the-front`), so
 * the place field says *Ahead* in place of a seat that is not where they are
 * drawn, at every coaching level, and the cue line holds
 * {@link GROUP_RIDE_AHEAD_SENTENCE} until they are back in the line.
 *
 * **While the line is held for the rider** (#3421), waiting or regrouping, the
 * *Group* field reads *Waiting for you* in place of the group's speed and the
 * average chosen: a held line may stand at 0, and "0 mph" beside a cue that
 * said the group was "easing" read as a ride that had broken (combo-1128c).
 * **Only for a wait the rider is told of** (#3593, the owner's ruling of
 * 2026-12-01; `@onyourleft/domain` §`noDropWaitTold`): past 15 m, a rider who
 * has stopped, or a regroup. The soft ease for a gap that keeps opening inside
 * 15 m shows nothing here and says no cue, and nor does a line setting off.
 * **And only while the line is waiting for the rider**, off the wheel behind
 * it or stopped (#3632, the owner's ride of 2026-12-02: *Waiting for you* at
 * "In line 6 of 8", a gap of two feet; `@onyourleft/domain`
 * §`noDropWaitingForRider`). A rider on the wheel of a line that is still
 * held for them reads the group's speed, with *Riding at your pace* under it
 * in place of the average chosen: the group is with them, and slows if they do.
 *
 * ⚠️ **With no power reading both values are a dash, never a zero** (the
 * epic's safety rule 11, ADR 0101 D-6.11): the cues have stopped and the line
 * is waiting, so a place, a gap or a speed here would be a figure about a
 * rider the ride cannot read. The average under *Group* stays: it is the
 * rider's own choice, not a reading.
 *
 * ## The quiet mark (#3446, D-5.6)
 *
 * The same correction said twice in a row comes back as a quiet mark
 * (`@onyourleft/domain` §`stepCues`), and it is drawn **on the strip**: for
 * {@link GROUP_RIDE_MARK_SHOWN_SECONDS} of the group's clock the *Group*
 * field's detail is the mark's few words ({@link GROUP_RIDE_MARK_TEXT}) in
 * place of the average chosen, and the field takes the dashed outline
 * (`HudReading.alert`), a shape and never a tint alone. It is not a cue: no
 * sentence on the cue line, no sound, and nothing for `announce.ts`, whose
 * live region never reads a field of the strip. With no power reading no
 * mark is drawn, and none while the place field says *Ahead* (#3493, role
 * `off-the-front`): `past-front` is that same fact, and the strip says it once.
 *
 * ⚠️ **The countdown is on the strip only.** The HUD's fields are not a live
 * region, no reading here is in `announce.ts` §`ANNOUNCEABLE_READINGS`, and
 * {@link groupRideCueEvent} is handed a cue and nothing else, so a second
 * ticking down never reaches a screen reader (D-5.3).
 *
 * ## The cue line: one sentence per kind
 *
 * {@link GROUP_RIDE_CUE_TEXT} has exactly one sentence for every kind
 * `@onyourleft/domain` §`CUE_KINDS` can select: the record's type makes a
 * kind without one a type error, and `group-ride-hud.test.ts` walks the list.
 * The line is shown for {@link GROUP_RIDE_CUE_SHOWN_SECONDS} of the group's
 * own clock and then gone; a newer cue replaces it at once. It is drawn as
 * the AI pacer's line is (ADR 0072 D-4, `theme.css` §`.oyl-hud__pacer-say`):
 * a labelled notice, larger than the others.
 *
 * ⚠️ **Every sentence is the build's draft, for the owner's approval** (ADR
 * 0101 D-5.2, Q16). They are the ADR's drafts word for word. None urges more
 * effort, none carries a number, none names a place, and none makes a claim
 * about the rider's body; `group-ride-hud.test.ts` screens every one.
 *
 * ## The announcer
 *
 * A cue is offered to `announce.ts` **once**, on the frame it is selected,
 * as `group-ride-cue`: one rank, below every safety and workout sentence.
 * Not owed: a cue a higher sentence took the window from is dropped, never
 * queued (D-5.5), and it is still on the HUD line. A line of the first-ride
 * walkthrough (#3425) is offered the same way, once, at the same rank.
 *
 * ## Coaching levels (#3422, ADR 0101 D-5.7)
 *
 * `learn` and `remind` draw as above; which cues they select is the domain's
 * (`@onyourleft/domain` §`CUE_LEVEL_KINDS`). **`quiet` draws no cue line**,
 * and so that a sound is never the only carrier (D-5.3) the strip's place
 * field is labelled with the rider's role ({@link GROUP_RIDE_ROLE_TEXT}), or
 * with the cue's word for its shown time ({@link GROUP_RIDE_QUIET_CUE_TEXT}):
 * the label changes on the frame the cue is selected. Every cue is still
 * offered to the announcer, once.
 *
 * Pure: no clock, no state.
 */

import {
  CUE_GAP_METRES,
  metresPerSecond,
  type CueCorrectionKind,
  type CueKind,
  type CueLevel,
  type RiderRole,
} from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import { formatSmallDistance, formatSpeed, smallDistanceUnit } from '../../units/format';
import type { WalkthroughStep } from '../group-ride/walkthrough';

import type { AnnouncementEvent } from './announce';
import { NO_READING, type HudReading } from './fields';

/**
 * The one sentence each cue kind shows and says. ⚠️ For the owner's approval:
 * ADR 0101 D-5.2's drafts, unchanged.
 */
export const GROUP_RIDE_CUE_TEXT: Readonly<Record<CueKind, string>> = {
  // Said about ten seconds before the rider's turn since #3655; the sentence is the draft's.
  'next-up': 'You are next on the front.',
  'your-pull': "Your pull. Hold the group's speed, no faster.",
  'pull-off': 'Pull off now.',
  // #3499: when the next rider comes past one who overstayed. Not an ADR 0101 D-5.2 draft: this build's.
  'coming-through': 'The next rider is coming through. Drop in behind them.',
  ease: 'Ease a little and let the line pass.',
  'last-wheel': 'The last wheel is coming. Slot in behind it.',
  'back-in-line': 'Back in the line. Recover.',
  // #3622: a rider who has pulled off is still beside the rider, or, with the rider on the
  // front, still ahead of them: so it names neither side. A draft for the owner's approval.
  'hold-place': 'Hold your place: the rider who pulled off is dropping back.',
  // #3655: the line has moved up under the rider, who is now third: said for that one change
  // (`@onyourleft/domain` §`CUE_LINE_UP_SEAT`), so the place is the sentence's own and in a
  // word, as no cue carries a digit. A draft for the owner's approval; the issue's was
  // "Line moving up: you're 4th."
  'line-up': 'Line moving up: you are third.',
  climb: 'Climb ahead. The group holds a steady effort and the speed will drop.',
  // #3421, combo-1128c: "easing" read as broken beside a group standing at
  // 0 mph over the top. A draft for the owner's approval.
  regroup: 'The group is waiting for you.',
  // #3420, drafts for the owner's approval (ADR 0101 Q16): neither urges more effort.
  'drop-warning': 'You have left the draft. Close the gap smoothly to stay with the group.',
  dropped: 'The group has ridden on. Ride your own pace, and rejoin its last wheel.',
  'close-gap': 'A gap has opened. Close it smoothly.',
  surging: "You are above the group's speed. Ease back to it.",
  'past-front': 'You are past the front. Ease and drop back into the line.',
  'eased-too-much': 'You have drifted past the last wheel. Come back to it smoothly.',
  // #3622, the owner's ruling of 2026-12-01: where to be, when it is not where the rider is.
  // Drafts for the owner's approval; the seat itself is on the strip, since no cue carries a number.
  'move-up': 'Your place is further up the line. Move up to it smoothly.',
  'drop-back': 'Your place is further back in the line. Ease back into it.',
  'shorter-pull': 'Next time, try a shorter pull.',
  // #3422: said once, when learn fades to remind. Not an ADR 0101 D-5.2 draft: this build's.
  'coaching-fades': 'You have the rotation now. Fewer cues from here.',
};

/** A line of the first-ride walkthrough (#3425): one of its steps, or the sentence that ends it when the rider sits in. */
export type WalkthroughLine = WalkthroughStep | 'sat-in';

/**
 * The one sentence for each step of the first-ride walkthrough (#3425,
 * `group-ride/walkthrough.ts`), each said **before** the change it names and
 * held on the cue line until the next replaces it; and the one sentence that
 * ends it when the rider sits in. ⚠️ Drafts for the owner's approval (ADR 0101
 * Q16): none urges more effort, none carries a number, and none corrects.
 */
export const GROUP_RIDE_WALKTHROUGH_TEXT: Readonly<Record<WalkthroughLine, string>> = {
  'hold-wheel': 'Hold the wheel in front of you: stay close behind it, at its speed.',
  'turn-coming': 'Your turn on the front is coming. Stay on the wheel as the line moves up.',
  'on-front': "Next you are on the front. Hold the group's speed there, no faster.",
  'pull-off': 'Pull off now: press pull off and move to the side.',
  ease: 'Ease a little and let the line pass you.',
  'last-wheel': 'The last wheel is coming. Slot in behind it as it passes.',
  done: 'You did it: one whole turn of the line. Now the group rides at your speed.',
  'sat-in': 'You are sitting in, so the walkthrough has ended. The group shelters you.',
};

/** The cue line's label, as the pacer's line has *Your pacer*. ⚠️ For the owner's approval. */
export const GROUP_RIDE_CUE_LABEL = 'Group ride';

/**
 * A group ride standing still under a pause the rider made themselves and
 * only a resume ends (#3621, the owner's ruling of 2026-12-03): a ride begun
 * over a recording paused on the Ride screen. The notice's leading words, its
 * sentence, and the control that resumes the recording. Never said for the
 * recorder's automatic pause, which pedalling ends, nor while the HUD's own
 * *Pause* holds the ride, whose *Resume* is in view.
 * ⚠️ Draft wording awaiting the owner's approval.
 */
export const GROUP_RIDE_PAUSED_TEXT = {
  label: 'Ride paused',
  sentence: 'Resume it to set off.',
  resume: 'Resume ride',
} as const;

/**
 * How long a cue stays on the HUD line, seconds of the group's clock: **8**,
 * the AI pacer's line's time (`@onyourleft/domain` §`MODEL_PACER_SAY_SHOWN_S`).
 * A feel parameter for the owner's ride.
 */
export const GROUP_RIDE_CUE_SHOWN_SECONDS = 8;

/**
 * The few words a quiet mark draws on the strip, for each correction (#3446).
 * ⚠️ For the owner's approval: drafts, the cue's own sentence cut short. None
 * asks for more effort or carries a number, and none is longer than the
 * widest the average chosen they stand in for has been drawn at (19).
 */
export const GROUP_RIDE_MARK_TEXT: Readonly<Record<CueCorrectionKind, string>> = {
  'close-gap': 'Gap to the wheel',
  surging: 'Above group speed',
  'past-front': 'Past the front',
  'eased-too-much': 'Past the last wheel',
  // #3622: where to be, said once for a seat and marked after.
  'move-up': 'Place further up',
  'drop-back': 'Place further back',
  'shorter-pull': 'Try a shorter pull',
};

/** How long a quiet mark stays on the strip, seconds of the group's clock: the cue line's **8**. */
export const GROUP_RIDE_MARK_SHOWN_SECONDS = GROUP_RIDE_CUE_SHOWN_SECONDS;

/** A count of seconds to the nearest five, for a reading that says "about" (#3655). */
function aboutSeconds(seconds: number): number {
  return Math.round(Math.max(0, seconds) / 5) * 5;
}

/**
 * How far off the rider's turn is, as the strip draws it and as a screen
 * reader hears it (#3655). The time is to the nearest five seconds, and to
 * the nearest minute from two minutes: an estimate is not counted down a
 * second at a time. With under three seconds left there is no time to say,
 * and it never reads nought or less.
 */
function turnText(
  riders: number,
  seconds: number,
): { readonly drawn: string; readonly said: string } {
  const who = riders === 1 ? "You're next" : `Front in ${String(riders)} riders`;
  const about = aboutSeconds(seconds);
  if (about === 0) return { drawn: who, said: who };
  if (about < 120) {
    return {
      drawn: `${who} · ~${String(about)} s`,
      said: `${who}, about ${String(about)} seconds`,
    };
  }
  const minutes = Math.round(about / 60);
  return {
    drawn: `${who} · ~${String(minutes)} min`,
    said: `${who}, about ${String(minutes)} minutes`,
  };
}

/** The strip's words. ⚠️ For the owner's approval. */
export const GROUP_RIDE_TEXT = {
  line: 'In line',
  group: 'Group',
  pull: (seconds: number): string => `Pull ${String(seconds)} s`,
  gap: (distance: string): string => `Gap ${distance}`,
  target: (speed: string): string => `Target average ${speed}`,
  // #3420: a drop ride.
  warning: (seconds: number): string => `Dropped in ${String(seconds)} s`,
  dropped: 'Dropped',
  offTheBack: 'Off the back',
  behind: 'behind the group',
  // #3622: the rider's seat in the line, where it is not the place shown.
  seat: (seat: number, of: number): string => `Your place ${String(seat)} of ${String(of)}`,
  // #3632: the line held for a rider who is on its wheel, under its speed.
  atYourPace: 'Riding at your pace',
  // #3655: how far off the rider's turn on the front is, drawn and said.
  frontIn: (riders: number, seconds: number): string => turnText(riders, seconds).drawn,
  frontInSaid: (riders: number, seconds: number): string => turnText(riders, seconds).said,
  // #3421: the line held for the rider, in place of its speed.
  waiting: 'Waiting',
  forYou: 'for you',
} as const;

/**
 * In Quiet, the strip's place field is labelled with the rider's role
 * (#3422): the carrier of the role changes Quiet's sounds mark, so a sound is
 * never the only one (ADR 0101 D-5.3). ⚠️ For the owner's approval.
 */
export const GROUP_RIDE_ROLE_TEXT: Readonly<Record<RiderRole, string>> = {
  'on-front': 'Pulling',
  'second-wheel': 'Next up',
  'in-line': 'In line',
  'last-wheel': 'Last wheel',
  'drifting-back': 'Easing back',
  latching: 'Latching',
  gapped: 'Gapped',
  'off-the-back': 'Behind',
  'off-the-front': 'Ahead',
  'sitting-in': 'Sitting in',
  // #3420: a drop ride's own role; the strip's Dropped field shows it first.
  dropped: 'Dropped',
};

/**
 * In Quiet, the label for as long as the cue line would have shown the cue
 * (#3422): each kind Quiet selects has a word here, so the strip changes on
 * the frame the cue is selected even when the role does not (a `pull-off`
 * ask, a `last-wheel`, a `regroup`). `group-ride-hud.test.tsx` holds it to
 * `@onyourleft/domain` §`CUE_LEVEL_KINDS`. ⚠️ For the owner's approval.
 */
export const GROUP_RIDE_QUIET_CUE_TEXT: Readonly<Partial<Record<CueKind, string>>> = {
  'your-pull': 'Your pull',
  'pull-off': 'Pull off',
  'coming-through': 'Coming through',
  'last-wheel': 'Slot in',
  regroup: 'Regrouping',
  // #3420: a drop ride's two kinds, which every level says.
  'drop-warning': 'Close up',
  dropped: 'Dropped',
};

/**
 * What the cue line says for as long as the rider is off the front of the
 * line (#3493, the owner's ruling of 2026-11-29: keep the rule, explain it).
 * Riding past the whole line gives up the rider's seat (`@onyourleft/domain`
 * §`no-drop.ts`, role `off-the-front`); this says so, and how to get back.
 * Held on the line while the role lasts, **at every coaching level, Quiet
 * included**, and gone when the rider is back in the line
 * ({@link groupRideCueShowing}). ⚠️ The owner's words, for approval in the
 * pull request.
 */
export const GROUP_RIDE_AHEAD_SENTENCE = 'Ahead of the group: ease back in.';

/**
 * What the announcer is offered when the rider changes their pull's length
 * (#3631): *Pull length 40 seconds.*, at the cue's rank and through its one
 * region, so it waits for the announcer's window as a cue does, the newest
 * length in place of an older one, and gives way to a cue selected after it.
 * It is the rider's own choice read back to them, not a cue: it is not on
 * the cue line, and has no sound. ⚠️ A draft for the owner's approval.
 */
export function groupRidePullLengthEvent(seconds: number): AnnouncementEvent {
  return { kind: 'group-ride-cue', text: `Pull length ${String(seconds)} seconds.` };
}

/** The key of the strip's place field. */
export const GROUP_RIDE_LINE_KEY = 'group-ride-line';

/** The key of the strip's speed field. */
export const GROUP_RIDE_SPEED_KEY = 'group-ride-speed';

/** Whether a reading is one of a group ride's. */
export function isGroupRideReading(reading: HudReading): boolean {
  return reading.key.startsWith('group-ride-');
}

/**
 * A group ride as the HUD reads it. Numbers and nothing else: **nothing here
 * could carry a coordinate or a place** (ADR 0004 D), as `LapRaceHud` cannot.
 */
export interface GroupRideHud {
  /** The rider's place in the line, 1 on the front; the back while they drift back to it. */
  readonly place: number;
  /** How many are in the line, the rider included. */
  readonly of: number;
  /** Odometer metres to the wheel ahead; `undefined` on the front, or level with or past that wheel. */
  readonly gapMetres: number | undefined;
  /** Whole seconds left of the rider's pull; `undefined` unless they are on the front. */
  readonly pullLeftSeconds: number | undefined;
  /** The group's speed now, m/s: with the rider on the front, the speed the line is asked to ride, never their own (#3543). */
  readonly groupSpeed: number;
  /** The average the rider chose for the ride, m/s. */
  readonly targetSpeed: number;
  /** Whether the rider's power reading is live. Without one the strip's values are dashes. */
  readonly live: boolean;
  /** Whole seconds left of a drop ride's warning, while it runs (#3420); absent otherwise. */
  readonly warningLeftSeconds?: number | undefined;
  /** Odometer metres to the group's last wheel while the rider is dropped (#3420); absent otherwise. */
  readonly droppedMetres?: number | undefined;
  /**
   * Odometer metres to the group's last wheel while a drop ride's warning runs
   * and the rider is behind every rider of the group (#3420); absent otherwise.
   */
  readonly offBackMetres?: number | undefined;
  /**
   * Whether the line is held for the rider, waiting or regrouping (#3421), in
   * a way they are told of (#3593: never a soft wait or a set-off): the
   * *Group* field says so in place of a speed that may be 0. Absent, it is not.
   */
  readonly waiting?: boolean | undefined;
  /**
   * Whether the line is held for the rider in a way they are told of and the
   * rider is with it, on a wheel or on its front (#3632): the *Group* field
   * shows its speed, and under it *Riding at your pace* in place of the
   * average chosen. Never with {@link waiting}. Absent, it is not.
   */
  readonly pacing?: boolean | undefined;
  /**
   * Whether the rider has ridden off the front of the line (#3493, role
   * `off-the-front`): they have given up their seat, so the place field says
   * *Ahead* in place of a seat that is not where they are drawn. Absent, they
   * have not.
   */
  readonly ahead?: boolean | undefined;
  /**
   * The rider's seat in the line as the rules have it, 1 on the front, **only
   * where it is not {@link place}** (#3622, the owner's ruling of 2026-12-01:
   * "if I am supposed to be in a different position than I am, it should
   * say"): under the place the strip reads *Your place 4 of 8*. For a rider
   * who has pulled off it is the back of the line. Absent where the two
   * agree, and for a rider off the line.
   */
  readonly seat?: number | undefined;
  /**
   * How far off the rider's turn on the front is (#3655, the owner's ride of
   * 2026-12-03: "I don't know when I should be moving up"): how many riders
   * pull before them, and about how many seconds that takes
   * (`@onyourleft/domain` §`riderTurnAhead`). Under the place the strip reads
   * *Front in 2 riders · ~50 s*, or *You're next · ~20 s*. Absent while the
   * rider pulls, sits in, is off the line, or the line is held for them.
   */
  readonly frontIn?: { readonly riders: number; readonly seconds: number } | undefined;
  /**
   * In Quiet with a live reading (#3422): the rider's role, and the kind of
   * the cue for its shown time, which label the place field in place of *In
   * line*. Absent at every other level, whose strip is as it was.
   */
  readonly quiet?: { readonly role: RiderRole; readonly cue: CueKind | undefined } | undefined;
  /** The quiet mark showing now (#3446), or `undefined`. @see groupRideMarkShowing */
  readonly mark?: CueCorrectionKind | undefined;
}

/**
 * The place field's label: *In line*, or in Quiet the cue's word or the
 * role's. Ahead (#3493) it is *In line* where Quiet would name the role, as
 * the value already does: never "Ahead Ahead".
 */
function lineLabel(quiet: GroupRideHud['quiet'], ahead: boolean): string {
  if (quiet === undefined) return GROUP_RIDE_TEXT.line;
  const cued = quiet.cue === undefined ? undefined : GROUP_RIDE_QUIET_CUE_TEXT[quiet.cue];
  return cued ?? (ahead ? GROUP_RIDE_TEXT.line : GROUP_RIDE_ROLE_TEXT[quiet.role]);
}

/** The gap to the wheel ahead: tenths of a metre, or whole feet. */
function gapText(gapMetres: number, units: UnitSystem): string {
  if (units === 'metric') return `${gapMetres.toFixed(1)} ${smallDistanceUnit(units)}`;
  const feet = formatSmallDistance(gapMetres, units);
  return `${feet.value} ${feet.unit}`;
}

/** The strip's two fields, after every other; none on a ride with no group. @see the module note */
export function groupRideReadings(
  hud: GroupRideHud | undefined,
  units: UnitSystem,
): readonly HudReading[] {
  if (hud === undefined) return [];
  // #3622: where the rider's seat is not the place shown, the seat, in place
  // of the pull's countdown or the gap: where to be comes first. A drop
  // ride's countdown is never given up for it.
  const front =
    hud.warningLeftSeconds !== undefined ||
    hud.seat !== undefined ||
    hud.pullLeftSeconds !== undefined ||
    // #3655: a gap past the wheel's band is the rider's first business, and stays the reading.
    (hud.gapMetres !== undefined && hud.gapMetres > CUE_GAP_METRES)
      ? undefined
      : hud.frontIn;
  const under =
    hud.warningLeftSeconds !== undefined && hud.pullLeftSeconds === undefined
      ? GROUP_RIDE_TEXT.warning(hud.warningLeftSeconds)
      : hud.seat !== undefined
        ? GROUP_RIDE_TEXT.seat(hud.seat, hud.of)
        : hud.pullLeftSeconds !== undefined
          ? GROUP_RIDE_TEXT.pull(hud.pullLeftSeconds)
          : front !== undefined
            ? GROUP_RIDE_TEXT.frontIn(front.riders, front.seconds)
            : hud.gapMetres !== undefined && hud.gapMetres > 0
              ? GROUP_RIDE_TEXT.gap(gapText(hud.gapMetres, units))
              : undefined;
  // #3655: heard in words where it is drawn in symbols. Only on the place field itself.
  const underSaid =
    front === undefined
      ? {}
      : { detailSaid: GROUP_RIDE_TEXT.frontInSaid(front.riders, front.seconds) };
  const speed = formatSpeed(metresPerSecond(Math.max(0, hud.groupSpeed)), units, 0);
  const target = formatSpeed(metresPerSecond(Math.max(0, hud.targetSpeed)), units, 0);
  // #3446: the quiet mark, none while the strip already says *Ahead* (#3493): one fact, one place.
  const mark = hud.live && hud.ahead !== true ? hud.mark : undefined;
  // #3420: dropped, the gap to the group in place of a place in the line.
  const behind =
    hud.droppedMetres === undefined
      ? undefined
      : formatSmallDistance(Math.max(0, hud.droppedMetres), units);
  // And warned, behind the last wheel: how far, in place of the seat being lost.
  const offBack =
    behind !== undefined || hud.pullLeftSeconds !== undefined || hud.offBackMetres === undefined
      ? undefined
      : formatSmallDistance(Math.max(0, hud.offBackMetres), units);
  return [
    offBack !== undefined
      ? {
          key: GROUP_RIDE_LINE_KEY,
          label: GROUP_RIDE_TEXT.offTheBack,
          value: hud.live ? offBack.value : NO_READING,
          unit: offBack.unit,
          stale: !hud.live,
          ...(hud.live && under !== undefined ? { detail: under } : {}),
        }
      : behind === undefined && hud.live && hud.ahead === true
        ? {
            // #3493: off the front, *Ahead* in place of the seat given up, at every level.
            key: GROUP_RIDE_LINE_KEY,
            label: lineLabel(hud.quiet, true),
            value: GROUP_RIDE_ROLE_TEXT['off-the-front'],
            unit: '',
            word: true,
            stale: false,
          }
        : behind === undefined
          ? {
              key: GROUP_RIDE_LINE_KEY,
              // Quiet labels the line's place; Off the back and Dropped above win (#3422 with #3420).
              label: lineLabel(hud.live ? hud.quiet : undefined, false),
              value: hud.live ? String(hud.place) : NO_READING,
              unit: `of ${String(hud.of)}`,
              stale: !hud.live,
              ...(hud.live && under !== undefined ? { detail: under, ...underSaid } : {}),
            }
          : {
              key: GROUP_RIDE_LINE_KEY,
              label: GROUP_RIDE_TEXT.dropped,
              value: hud.live ? behind.value : NO_READING,
              unit: behind.unit,
              stale: !hud.live,
              detail: GROUP_RIDE_TEXT.behind,
            },
    {
      key: GROUP_RIDE_SPEED_KEY,
      label: GROUP_RIDE_TEXT.group,
      ...(hud.live && hud.waiting === true
        ? // #3421: held for the rider, "Waiting for you", never "0 mph".
          { value: GROUP_RIDE_TEXT.waiting, unit: '', word: true, detail: GROUP_RIDE_TEXT.forYou }
        : {
            value: hud.live ? speed.value : NO_READING,
            unit: speed.unit,
            // #3446: a quiet mark, in place of the average, with the dashed outline.
            // #3632: or, held for a rider who is on the wheel, that it rides at their pace.
            detail:
              mark !== undefined
                ? GROUP_RIDE_MARK_TEXT[mark]
                : hud.live && hud.pacing === true
                  ? GROUP_RIDE_TEXT.atYourPace
                  : GROUP_RIDE_TEXT.target(target.value),
            ...(mark === undefined ? {} : { alert: true }),
          }),
      stale: !hud.live,
    },
  ];
}

/**
 * The cue last selected: its kind and when, on the group's clock. Each
 * selection is an object of its own, so a caller tells a new cue from the one
 * it has seen by identity, the same kind selected again included.
 */
export interface GroupRideCueShown {
  readonly kind: CueKind;
  /** When it was selected, seconds of the group's clock. */
  readonly atSeconds: number;
}

/**
 * A line of the first-ride walkthrough on the cue line (#3425). A step is
 * `held`: on the line until the next replaces it, because it explains what
 * comes next and the rider has until then to read it. The sentence that ends
 * the walkthrough is not: it is shown for {@link GROUP_RIDE_CUE_SHOWN_SECONDS},
 * as a cue is. An object of its own each time, as a cue is.
 */
export interface GroupRideWalkthroughShown {
  readonly walkthrough: WalkthroughLine;
  /** When it was put on the line, seconds of the group's clock. */
  readonly atSeconds: number;
  readonly held: boolean;
}

/** What is on the cue line: a cue, or a line of the walkthrough. */
export type GroupRideLineShown = GroupRideCueShown | GroupRideWalkthroughShown;

/** The sentence of whatever is on the line. */
function lineText(line: GroupRideLineShown): string {
  return 'walkthrough' in line
    ? GROUP_RIDE_WALKTHROUGH_TEXT[line.walkthrough]
    : GROUP_RIDE_CUE_TEXT[line.kind];
}

/**
 * The cue to keep after a window's answer: the one just selected, or
 * `previous` itself where the window selected none.
 */
export function groupRideCueSelected(
  previous: GroupRideCueShown | undefined,
  selected: { readonly kind: CueKind } | null,
  atSeconds: number,
): GroupRideCueShown | undefined {
  return selected === null ? previous : { kind: selected.kind, atSeconds };
}

/**
 * The sentence on the cue line at `nowSeconds` of the group's clock: the last
 * cue's, for {@link GROUP_RIDE_CUE_SHOWN_SECONDS} from when it was selected,
 * and `undefined` before any and after that. A held walkthrough step is shown
 * for as long as it is the line's (#3425). **In Quiet there is no cue line**
 * (#3422): the strip carries the cue ({@link GroupRideHud.quiet}), and the
 * announcer is still offered it ({@link groupRideCueEvent}).
 *
 * **Off the front** (`role` `off-the-front`, #3493) the line holds
 * {@link GROUP_RIDE_AHEAD_SENTENCE} for as long as the role lasts, at every
 * level, Quiet included, over any cue or walkthrough step: it is the one
 * thing true of the rider then. It goes on the frame they are back in the line.
 */
export function groupRideCueShowing(
  cue: GroupRideLineShown | undefined,
  nowSeconds: number,
  level: CueLevel = 'learn',
  role?: RiderRole,
): string | undefined {
  if (role === 'off-the-front') return GROUP_RIDE_AHEAD_SENTENCE;
  if (cue === undefined || level === 'quiet') return undefined;
  if ('walkthrough' in cue && cue.held) return lineText(cue);
  return nowSeconds - cue.atSeconds < GROUP_RIDE_CUE_SHOWN_SECONDS ? lineText(cue) : undefined;
}

/** The quiet mark last kept: its correction and when, on the group's clock (#3446). */
export interface GroupRideMarkShown {
  readonly kind: CueCorrectionKind;
  /** When it was kept, seconds of the group's clock. */
  readonly atSeconds: number;
}

/** The mark to keep after a window's answer: the one just kept, or `previous` where there was none. */
export function groupRideMarkSelected(
  previous: GroupRideMarkShown | undefined,
  selected: CueCorrectionKind | null,
  atSeconds: number,
): GroupRideMarkShown | undefined {
  return selected === null ? previous : { kind: selected, atSeconds };
}

/**
 * The mark on the strip at `nowSeconds` of the group's clock: the last one's
 * kind for {@link GROUP_RIDE_MARK_SHOWN_SECONDS} from when it was kept, and
 * `undefined` before any and after that.
 */
export function groupRideMarkShowing(
  mark: GroupRideMarkShown | undefined,
  nowSeconds: number,
): CueCorrectionKind | undefined {
  if (mark === undefined) return undefined;
  return nowSeconds - mark.atSeconds < GROUP_RIDE_MARK_SHOWN_SECONDS ? mark.kind : undefined;
}

/**
 * What to offer `announce.ts` for the cue: its sentence, **once**, on the
 * first call that sees it, and nothing on every call after. `offered` is the
 * cue last offered, `undefined` before any; the answer's is what the caller
 * keeps.
 */
export function groupRideCueEvent(
  cue: GroupRideLineShown | undefined,
  offered: GroupRideLineShown | undefined,
): {
  readonly event: AnnouncementEvent | undefined;
  readonly offered: GroupRideLineShown | undefined;
} {
  if (cue === undefined || cue === offered) return { event: undefined, offered };
  return { event: { kind: 'group-ride-cue', text: lineText(cue) }, offered: cue };
}
