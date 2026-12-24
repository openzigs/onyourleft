// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Riding a saved workout, on the ride screen — #14's last piece.
 *
 * A panel of its own rather than a section of `TrainerPanel.tsx`, because the
 * two answer different questions. That one is the **manual** setpoint: a rider
 * choosing a number and this app writing it. This one hands the setpoint over
 * to a plan, and while it is running the rider is not choosing the number at
 * all — so a screen that mixed them would be offering two things that write to
 * the same control point without saying which is in charge.
 *
 * ## One press — #3616
 *
 * ⚠️ **This panel used to offer no *Ride* until control had been granted, and
 * a reviewer who remembers "Ask the trainer for control first" here is
 * reading the old file.** The owner's ruling of 2026-12-01: a workout's
 * *Ride* asks the trainer for control itself, as the trainer game's *Ride*
 * has since #503, and starts the recording if it is not running — one press
 * (`RideController.rideWorkout`). So the list is offered whenever the trainer
 * can be controlled and a threshold is set, with one kept sentence saying
 * what *Ride* does to the trainer ({@link WORKOUT_TRAINER_PROMISE}) — under
 * the list, where the measured fold has room for it — and the trainer card
 * above saying that a workout asks for control when *Ride* is pressed. Those
 * two are what make the press the rider's own request for resistance. While
 * the trainer is being asked the panel says so, and a second press is
 * ignored; a refusal is `TrainerPanel`'s *Refused* sentence, and nothing
 * starts.
 *
 * The rider may also choose where it starts (#3616): *Skip warm-up* when the
 * first step is one, and under *Start later in it*, a step or a time
 * (`workout/start-at.ts`). Every one of them is the same press.
 *
 * ## What it will not offer
 *
 * ⚠️ **No *Ride* without the rider's own threshold**, with one exception
 * since #3682. A workout's targets are shares of it, so a default would put a
 * made-up number on a trainer. The exception is a threshold test the address
 * offers with a starting point the rider was shown and chose (ADR 0048's
 * amendment of 2026-12-03, #3676 Q5): it alone gets a *Ride*, the number and
 * what it does stand above it, and it is never saved as their threshold.
 *
 * ## What is announced, and when — #394, #445
 *
 * ⚠️ **Through ONE region since #445, and this panel is where it lives**
 * (`RideAnnouncer.tsx`). A reviewer who remembers a `live` workout fault and
 * a `WorkoutAnnouncer` here writing the block change straight into its region
 * is reading the old file: those were two voices beside the announcer's
 * throttle, and the region also carries the trainer's *Control lost* and *Not
 * released* now, which `TrainerPanel` used to speak itself.
 *
 * ⚠️ **Why here and not in `RideView`**: the interval sound (#400) plays on
 * the sentence it belongs to, and the sounds are this panel's. And **why it
 * is rendered in every state, first, in a fragment**: *Control lost* can make
 * the trainer uncontrollable, which is the state this panel used to render
 * nothing in — and a region that unmounted or moved to a different parent in
 * that instant would forget what it had seen and say nothing. Being the first
 * child of a fragment is what keeps it the same element whichever branch
 * below it renders.
 *
 * The fault stays on the screen, as a plain `StatusMessage`, for a rider who
 * can see it; only its announcement moved. A library that could not be read
 * stays `live`: it is not something that happens while riding.
 *
 * ⚠️ **Nothing here pre-empts by politeness.** TalkBack treats every region
 * alike (assertive on one Android, polite on another — Roselli, 2026-01-14),
 * so ordering is decided before a sentence is written, not by the role it is
 * written into.
 *
 * ## The sounds — #400
 *
 * For a rider who turned them on (off by default): a tone tracking power
 * against the target the trainer ACKNOWLEDGED (`holdingWatts`, never a target
 * only asked for), and two short rising notes as a block changes — played ON
 * the change, with the *"Now: …"* sentence queued to the announcer in the same
 * event, so the sound is never the only thing offered. ⚠️ The sentence can
 * still be held or dropped by the announcer's order (a *"Control lost"* in the
 * same window outranks it); the sound is not, and the block stays on the panel
 * as *"Now: …"* for a rider who can see it (#448's review). The
 * audio context is resumed inside the rider's press on a workout's *Ride*
 * button and nowhere earlier; a dropped power reading, a paused workout and
 * the end of the workout all silence the tone. `game/audio-cues.ts` holds every
 * one of those rules; this panel only feeds it.
 *
 * #3664: and one short note at 3, 2 and 1 seconds before a block changes
 * (`workout/countdown.ts`), once each per boundary. ⚠️ **Played on the tick,
 * never scheduled ahead**: a note decided from the snapshot cannot outlive a
 * pause, an ended workout or a lost trainer, where three notes scheduled at
 * 3 s could not be taken back. A tick missed (a hidden page) is skipped, never
 * caught up on top of the next.
 *
 * ## Re-plans during the ride — #1244, ADR 0048 D-7
 *
 * Two things, and both are the rider's own decision:
 *
 * - **The per-ride switch**, in the chooser, off every time the chooser is
 *   shown (P7). Offered only where a re-plan could happen at all
 *   ({@link WorkoutPanelProps.replansAvailable}), with **the whole of
 *   #1245's disclosure** (`workout/replan-disclosure.ts` §`replanDisclosure`)
 *   written under it, there before it is switched on and never behind a
 *   disclosure widget: it is what leaves the device. The switch's label and
 *   every sentence are that module's, which the privacy policy is held to
 *   word for word, so the screen and the policy cannot say two things. Its
 *   last sentence, *"This is off. …"*, is shown only while the switch is off.
 *   ⚠️ #1329 (owner ruling, 2026-10-13): the switch and the disclosure's
 *   HEADLINE are ABOVE the list, so a rider sees what the switch sends before
 *   choosing a workout; the other eight sentences, in their order, are under
 *   the list, because nine sentences above it would push every *Ride* off the
 *   screen (#422; `rideview.browser.spec.ts` holds both on screen). No word
 *   of the approved wording changed by the move.
 * - ***Keep the plan***, while an accepted move waits for the next block: the
 *   sentence first, then the one 48 px control
 *   (`design/ride-time-controls.ts`). It is not offered at any other time,
 *   because there is nothing to keep the plan from.
 *
 * A move's sentence and the status lines are `workout/replan-text.ts`'s,
 * composed on this device; the control's name is `replan-disclosure.ts`'s.
 * `RideAnnouncer` says the sentence, and the one that says a pause or a lost
 * trainer discarded a waiting move; nothing here is `live` but the answer to
 * the rider's own press, *"The plan stays as it was."* (#445's rule).
 *
 * ## Colour carries nothing
 *
 * The status is a word and the block is a sentence, for `AnalysisView.tsx`'s
 * reason. A progress bar may sit beside them later; it may not replace them.
 */

import { useEffect, useMemo, useRef, useState, type JSX } from 'react';

import { lowerStartingPoint, RAMP_TEST, watts, type Seconds, type Watts } from '@onyourleft/domain';
import type { WorkoutRecord } from '@onyourleft/store';

import type { SideControlState } from '../camera/side-pairing-port';
import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import {
  deviceStorage,
  type AnnouncementPreference,
  type PreferenceStorage,
} from '../game/hud/announce-preference';
import { RideCues } from '../game/audio-cues';
import { readMusicAndMaster } from '../game/audio-mix';
import type { CueOutput } from '../game/audio-port';
import { readCuePreference, writeCuePreference, type CuePreference } from '../game/cue-preference';
import { SoundControls } from '../game/SoundControls';
import { sharedCueOutput } from '../game/web-audio';
import {
  EASED_DETAIL_SUMMARY,
  workoutRescueDetail,
  workoutRescueHeadline,
} from '../workout/rescue-text';
import { countdown, COUNTDOWN_NOTES } from '../workout/countdown';
import { ERG_IS_OFF, ERG_OFF_BUTTON, ERG_ON_BUTTON } from '../workout/erg-switch-text';
import { HOLD_LABEL, holdReading, holdSentence } from '../workout/hold-text';
import {
  RIDE_THE_RAMP_INSTEAD,
  startingPointSentence,
  testControl,
  TWENTY_MINUTE_NEEDS_FREE_RIDE,
} from '../workout/test-protocol-text';
import { TargetBand } from '../workout/TargetBand';
import { shownCue, TEST_CUES, testGuidance } from '../workout/test-guidance';
import { WorkoutNow } from '../workout/WorkoutNow';
import {
  REPLAN_KEEP_BUTTON,
  REPLAN_SWITCH_LABEL,
  replanDisclosure,
} from '../workout/replan-disclosure';
import {
  PLAN_KEPT,
  REPLAN_DISCARDED,
  REPLAN_LABEL,
  REPLAN_OFF_BUTTON,
  REPLAN_STARTS_AT_NEXT_BLOCK,
  REPLANS_OFF,
  REPLANS_ON_BADGE,
  RIDE_WITH_REPLANS,
} from '../workout/replan-text';
import { hrefForWorkouts } from '../workouts/built-in';
import { hrefForRidingBuiltIn } from '../workouts/built-in-ride';
import { selfPacedRideable } from '../workouts/find-threshold/recommend';
import { CAUTION, FIND_YOURS_BEFORE, STOP_LINE } from '../workouts/find-threshold/text';
import { FIND_THRESHOLD_ROUTE, hrefFor } from '../shell/routes';
import { clearChangedBySync } from '../workouts/changed-by-sync';
import { changedBySyncSentence, hardestTargetWatts } from '../workouts/changed-by-sync-sentence';
import { workoutRow } from '../workouts/library';
import {
  CHOSEN_NOT_READ,
  NOT_AMONG_SAVED,
  SAVED_NOT_READ,
  type RideOffer,
} from '../workouts/saved-ride';
import { markedVersionOf, useChangedBySync } from '../workouts/use-changed-by-sync';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { thresholdTestOf } from '../workouts/threshold-test-result';
import { formatDuration } from '../format';
import { skipWarmUpAt, startAtMinutes, startSteps } from '../workout/start-at';

import { END_RIDE_TEXT } from './EndRideQuestion';
import { FoldDock } from './FoldDock';
import { RideAnnouncer } from './RideAnnouncer';
import { testGuidanceInputOf } from './test-guidance-input';
import { VENDOR_ALSO_PRESENT, vendorAlsoPresent } from './TrainerPanel';
import { carryOnSentence } from '../workout/carry-on-text';
import { WORKOUT_LIST_LIMIT, type WorkoutPort } from '../workouts/store-port';

import type { RideWorkoutSnapshot, TrainerSnapshot, WorkoutChoices } from './controller';

/**
 * The one sentence with the workouts — #3616: what *Ride* does to the
 * trainer, as the game says its trainer will follow the hills
 * (`game/trainer-port.ts` §`trainerRoadPromise`). It is part of what makes
 * the press the rider's own request for resistance, so it is kept on the
 * screen; it stands under the list for the fold's sake (see the chooser).
 */
export const WORKOUT_TRAINER_PROMISE =
  'Your trainer will follow the workout’s power: Ride takes control of it, starts recording and sets every target.';

/**
 * {@link WORKOUT_TRAINER_PROMISE} under the ready-to-ride card — D4, #3836:
 * the press there is *Start*, so the sentence names it. ⚠️ Draft wording for
 * the owner.
 */
export const READY_TRAINER_PROMISE =
  'Your trainer will follow the workout’s power: Start takes control of it, starts recording and sets every target.';

/** The mark on a saved workout sent here by *Ride it* on Workouts — #3667. ⚠️ Draft wording. */
export const FROM_WORKOUTS = 'From Workouts: ';

/** Said while a *Ride* press waits for the trainer to grant control — #3616. */
export const ASKING_FOR_CONTROL = 'Asking the trainer for control…';

export interface WorkoutPanelProps {
  readonly trainer: TrainerSnapshot;
  readonly workout: RideWorkoutSnapshot | undefined;
  /** `undefined` where this browser has no local store. */
  readonly port?: WorkoutPort | undefined;
  /** The rider's threshold, or `undefined` when they have not set one. */
  readonly thresholdPower?: Watts | undefined;
  /**
   * A tailored built-in sent from the Workouts screen's *Ride it* — #2306:
   * a record held in memory and never saved, or the domain's refusal of the
   * choices its address carried. Offered FIRST among the workouts, with the
   * same *Ride* that goes to the same `onStart` as a saved one's, so it is
   * started through the one start path and behind the same guards: no *Ride*
   * without control or without the rider's own threshold.
   *
   * #3667: or a saved workout sent the same way (`workouts/saved-ride.ts`),
   * offered first and marked, and not listed a second time among the rest; or
   * the answer that it was not found, or not read.
   */
  readonly offered?: RideOffer | undefined;
  /**
   * Start `record`, with what the rider chose for it in the chooser — #1244:
   * whether re-plans are on for this ride, `{}` wherever the switch was not
   * offered, which is off; and #3616, where it starts (`startAt`), absent for
   * the beginning. #3616: the press, answered — `RideController.rideWorkout`,
   * which may first ask the trainer for control. The panel says it is asking
   * until the answer comes, and ignores another press meanwhile.
   */
  readonly onStart: (record: WorkoutRecord, choices: WorkoutChoices) => Promise<unknown> | void;
  readonly onEnd: () => void;
  /**
   * *Stop the test* in a threshold test's effort — #3677
   * (`RideController.finishTestEffort`). Absent, the control ends the
   * workout, as *End workout* does.
   */
  readonly onFinishTestEffort?: (() => void) | undefined;
  /**
   * Owner decision D1 (#3833): the workout's one end action, which ends it,
   * releases the trainer and saves the ride in one press
   * (`RideController.finishAndSave`) — {@link END_AND_SAVE} on an ordinary
   * workout, and {@link FINISH_AND_SAVE}, the screen's one primary, in a
   * threshold test's cool-down. With it, {@link onEnd} moves under *More*, on
   * the heading's line, as {@link KEEP_RIDING_WITHOUT}. Absent, the end
   * control is *End workout* ({@link onEnd}), as before D1.
   */
  readonly onEndAndSave?: (() => void) | undefined;
  /**
   * #1432: the ride's touch lock is on. A TAP on the end control then only
   * releases the trainer ({@link onEnd}); it never stops and saves the ride,
   * which the lock exists to prevent. A key press still saves. #4187: in a
   * test's cool-down there is nothing to release, so the lock stops a tap on
   * {@link FINISH_AND_SAVE} as it stops any other, and the cool-down running
   * out saves the ride.
   */
  readonly touchLocked?: boolean | undefined;
  /**
   * D1: *Discard ride* in a threshold test's cool-down — the one end that
   * asks twice: the press opens the ride's own discard question
   * (`EndRideQuestion`'s `discard` step), which deletes only on its second
   * press. Absent, not shown.
   */
  readonly onDiscard?: (() => void) | undefined;
  /**
   * D1: the ride's end question is open (`RideSnapshot.stopArmed`). Its
   * *Keep riding* is then the screen's one primary (#668), so
   * {@link FINISH_AND_SAVE} steps down beside it.
   */
  readonly endAsked?: boolean | undefined;
  /**
   * *Too hard already? Start again lower* — #3682: in the warm-up of a test
   * ridden from a starting point, end the workout (the one release) and offer
   * the same test at `lower` (`lowerStartingPoint`), with its own *Ride*.
   * Absent, the control is not shown. It never starts anything by itself.
   */
  readonly onStartAgainLower?: ((lower: Watts) => void) | undefined;
  /**
   * Whether a re-plan could happen for a workout started now — #1244: the
   * device is signed in to an instance and the rider has set their own two
   * thresholds. `false` or absent, the switch is not shown and every workout
   * starts with re-plans off.
   */
  readonly replansAvailable?: boolean | undefined;
  /** *Keep the plan* — #1244. Absent, the control is not shown. */
  readonly onKeepPlan?: (() => void) | undefined;
  /**
   * *Switch re-plans off* — #1244's review, ADR 0048 D-7: shown beside *End
   * workout* while a workout runs with re-plans on, so the policy's *"switch
   * it off and nothing more is sent"* names a control that exists while
   * something is being sent. Absent, the control is not shown.
   */
  readonly onReplansOff?: (() => void) | undefined;
  /**
   * The rider's ERG switch — #3619, `RideController.setWorkoutErg`. Shown on
   * the controls row while the snapshot offers it
   * (`RideWorkoutSnapshot.ergSwitch`); absent, never shown.
   */
  readonly onErgSwitch?: ((on: boolean) => void) | undefined;
  /**
   * The Ride screen is idle: no ride recording, paused or stopped — Owner
   * decision D4 (#3836). Then a workout ready to ride ({@link readyToRide}) is
   * drawn as the ready-to-ride card, whose *Start* is the screen's one
   * primary, and `RideView` puts *Start recording* under *More options*.
   * Absent or `false`, the offered workout is one row of the list, as before.
   */
  readonly idle?: boolean | undefined;
  /**
   * Whether a ride is in progress — #1244's review. The per-ride switch goes
   * back to off whenever this changes, so *"off at the start of every ride"*
   * holds for a rider who switched it on and started no workout.
   */
  readonly rideInProgress?: boolean | undefined;
  /**
   * Where the rider's announcement choice is read from (#397, #398) — this
   * DEVICE's storage unless a test hands in a double. The sound choice (#400)
   * is read from the same place.
   */
  readonly announcements?: PreferenceStorage | undefined;
  /**
   * The announcement choice the screen above already read, handed on to the
   * ride's one region — #740, @see RideAnnouncerProps.preference.
   */
  readonly announcementPreference?: AnnouncementPreference | undefined;
  /**
   * The rider's live power in watts, or `undefined` when the reading is not
   * live — a dropped meter, none paired. #400's tone reads it, and an
   * `undefined` here SILENCES the tone rather than sounding a floor.
   */
  readonly power?: number | undefined;
  /** Where the sounds go (#400); the platform's Web Audio unless a test hands in a double. */
  readonly sounds?: CueOutput | undefined;
  /** The announcer's clock, in seconds (#445); the wall clock unless a test hands one in. */
  readonly announcerClock?: (() => number) | undefined;
  /**
   * The paired side camera's state, for the ride's one region — #551. This
   * panel holds that region (`RideAnnouncer.tsx`), which is the only reason
   * a camera's state passes through a workout panel.
   */
  readonly sideCamera?: SideControlState | undefined;
  /**
   * #647: the ride may stop if the screen goes off
   * (`RideSnapshot.keepAliveFailed`), for the ride's one region — the same
   * reason {@link sideCamera} passes through this panel.
   */
  readonly keepAliveFailed?: boolean | undefined;
  /**
   * #1318: the lap taken by hand that ended last, for the ride's one region —
   * the same reason {@link sideCamera} passes through this panel.
   */
  readonly lap?: { readonly number: number; readonly sentence: string } | undefined;
}

/** D4 (#3836): the ready-to-ride card's one press. ⚠️ Draft wording for the owner. */
export const START = 'Start';

/**
 * The workout the Ride screen is loaded with — Owner decision D4 (#3836): the
 * one the address offers (#2306, #3667: *Ride it* on Workouts, or *Before you start*'s
 * link to a test), when it can be started from here — a trainer this app can
 * control, no workout already loaded, and a number to ride it against: the
 * rider's own threshold or (#3682) the test's starting point. `undefined`
 * otherwise, and then the screen is as it was before D4.
 *
 * ONE answer for both halves of D4, so they cannot disagree: `WorkoutPanel`
 * draws the card for it, and `RideView` moves *Start recording* under *More
 * options* for it. A card with no *Start recording* anywhere, or *Start
 * recording* tucked away with no card, is the failure this prevents.
 */
export function readyToRide(
  trainer: TrainerSnapshot,
  workout: RideWorkoutSnapshot | undefined,
  offered: RideOffer | undefined,
  thresholdPower: Watts | undefined,
): WorkoutRecord | undefined {
  if (!trainer.controllable || workout !== undefined || offered?.status !== 'offered') {
    return undefined;
  }
  return thresholdPower !== undefined || offered.startingPoint !== undefined
    ? offered.record
    : undefined;
}

/** D1 (#3833): an ordinary workout's one end action. */
export const END_AND_SAVE = 'End workout and save';

/** D1 (#3833): a threshold test's one end action, in its cool-down. */
export const FINISH_AND_SAVE = 'Finish and save ride';

/** D1 (#3833): under *More* — end the workout, and the ride records on. */
export const KEEP_RIDING_WITHOUT = 'Keep riding without the workout';

/** D1 (#3833): the disclosure *Keep riding without the workout* is under. */
export const MORE = 'More';

/**
 * On the closed *More* while the ride's sounds are on and muted — #4685 (DRAFT
 * wording, for the owner's approval). *Mute sounds*' own word for it.
 */
export const SOUNDS_MUTED = 'Sounds muted';

/** The label of the control that offers a test again at a lower starting point — #3682 (DRAFT). */
export const START_AGAIN_LOWER = 'Too hard already? Start again lower';

/**
 * Today's refusal, under a test offered from a starting point — #3682: every
 * other workout still needs the rider's own threshold.
 */
const NO_THRESHOLD_SENTENCE =
  'Every other workout needs your threshold power, set on the Analysis screen: its targets are a share of it.';

/** The id of a test's starting-point line, which describes its *Ride* — #3682. */
const STARTING_POINT_LINE_ID = 'oyl-starting-point-line';

/**
 * The id of a row's changed-by-sync line, which describes its *Ride*: one per
 * row, by the row's place in the list.
 */
/** One per workout: a workout is on the screen once, as a row or as the card. */
const changedBySyncLineId = (id: string): string =>
  `oyl-changed-by-sync-line-${encodeURIComponent(id)}`;

/** The id of the ready-to-ride card's workout line, which describes its *Start* — #3836. */
const READY_ROW_ID = 'oyl-ready-to-ride-row';

/** The ids of a test's caution and stop line on the ready-to-ride card — #3836. */
const READY_CAUTION_ID = 'oyl-ready-to-ride-caution';
const READY_STOP_LINE_ID = 'oyl-ready-to-ride-stop-line';

/** "or find it with a test": the built-in threshold tests, on the Workouts screen — #3682. */
const FIND_IT_WITH_A_TEST_HREF = hrefForWorkouts({ category: 'test' });

/** Every cue a test can show, to hold the cue line's height — #3685. */
const CUE_ROOM: readonly string[] = Object.values(TEST_CUES).map((each) => each.text);

/** The id of the line under a threshold test's control, which describes it — #3677. */
const TEST_CONTROL_LINE_ID = 'oyl-test-control-line';

/** The id the re-plan switch's `aria-describedby` names: the disclosure's headline. */
const REPLAN_DISCLOSURE_HEADLINE_ID = 'oyl-replan-disclosure-headline';

export function WorkoutPanel({
  trainer,
  workout,
  port,
  thresholdPower,
  offered,
  onStart,
  onEnd,
  touchLocked = false,
  onFinishTestEffort = onEnd,
  onEndAndSave,
  onDiscard,
  endAsked = false,
  onStartAgainLower,
  replansAvailable,
  onKeepPlan,
  onReplansOff,
  onErgSwitch,
  idle = false,
  rideInProgress,
  announcements,
  announcementPreference,
  power,
  sounds,
  announcerClock,
  sideCamera,
  keepAliveFailed,
  lap,
}: WorkoutPanelProps): JSX.Element {
  const [saved, setSaved] = useState<readonly WorkoutRecord[]>([]);
  const [loadFault, setLoadFault] = useState<string | undefined>(undefined);
  /** #3616: a *Ride* press waiting for the trainer to grant control. */
  const [asking, setAsking] = useState(false);
  /** #3616: a press being answered; another meanwhile is ignored. */
  const pressing = useRef(false);
  /** Whether this panel is still mounted when a press is answered. */
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  /**
   * The per-ride switch (#1244, ADR 0048 P7). ⚠️ Off whenever a workout is
   * loaded, so it is off again the next time the chooser is shown: a choice
   * made for one ride is not carried into the next.
   */
  const [replans, setReplans] = useState(false);
  const disclosure = replanDisclosure();
  const loaded = workout !== undefined;
  useEffect(() => {
    if (loaded) setReplans(false);
  }, [loaded]);
  // Off again whenever a ride starts or ends: a choice is for one ride.
  useEffect(() => {
    setReplans(false);
  }, [rideInProgress]);
  const storage = announcements ?? deviceStorage();
  /**
   * The saved workouts a sync changed since the rider last started them
   * (`workouts/changed-by-sync.ts`): each one's row, or the card, says so
   * with its hardest target in watts, above every start it offers. ⚠️ Read
   * for the sentence alone: what a press hands `onStart` is the record this
   * panel LISTED, marked or not — the one its sentence was worked out from.
   * The sentence is shown only on a record that IS the version marked
   * (`use-changed-by-sync.ts` §`markedVersionOf`).
   */
  const offeredSaved =
    offered?.status === 'offered' && offered.saved === true ? offered.record : undefined;
  const listed = useMemo(
    () => (offeredSaved === undefined ? saved : [...saved, offeredSaved]),
    [saved, offeredSaved],
  );
  const { marks, generation, refresh } = useChangedBySync(storage, listed);
  /**
   * The workout the last press was on and the version whose sentence that
   * press was described by, until a workout is loaded — ⚠️ `undefined` for a
   * press on a row that showed none. A mark never shown stays.
   */
  const pressedWorkout = useRef<{ id: string; version: number } | undefined>(undefined);
  // The mark goes once the workout the rider pressed is loaded — not on the
  // press, so a start the trainer refused leaves the sentence where it was —
  // and only if it still names the version shown: a workout replaced again
  // since, in this tab or another, keeps its mark.
  useEffect(() => {
    const pressed = pressedWorkout.current;
    if (!loaded || pressed === undefined) return;
    clearChangedBySync(storage, pressed.id, pressed.version);
    pressedWorkout.current = undefined;
    refresh();
  }, [loaded, storage, refresh]);
  const [sound, setSound] = useState<CuePreference>(() => readCuePreference(storage));
  /**
   * #4685: the header's *Mute all sound*, which silences the ride's sounds too.
   * Read again at each press that can find it changed: a ride route's one
   * control that writes it is the ride's own *Mute sounds*.
   */
  const [masterMuted, setMasterMuted] = useState(() => readMusicAndMaster(storage).masterMuted);
  /** This panel's sounds — made once, fed on every render. @see game/audio-cues.ts */
  const cuesRef = useRef<RideCues | undefined>(undefined);
  cuesRef.current ??= new RideCues(sounds ?? sharedCueOutput(), sound);
  const cues = cuesRef.current;

  // ⚠️ #400's review: the workout outlives this panel — `RideSession` is above
  // the router — so a rider who leaves the Ride screen mid-workout and comes
  // back mounts a FRESH `RideCues`, which used to stay silent for the rest of
  // the workout until they touched a sound control. `rejoin` carries on with a
  // context an earlier press left running, and resumes nothing: a mount is not
  // a gesture. Where the platform suspended the audio meanwhile, the tone stays
  // silent and *Mute sounds* and the volume — under the workout's *More* — are
  // the press that brings it back (validation 0003, I12). Before the tone
  // effect, so the first render after a return already sounds.
  useEffect(() => {
    cues.rejoin();
  }, [cues]);

  // The tone: power against the ACKNOWLEDGED target, while the workout runs.
  // Anything else — paused, finished, no workout, a dropped reading — is
  // silence, which `RideCues.tone` decides.
  const running = workout?.status === 'running';
  const holding = workout?.holdingWatts;
  useEffect(() => {
    cues.tone({ watts: power, target: running ? holding : undefined });
  }, [cues, power, running, holding]);
  // #3664: the countdown's note at 3, 2 and 1 s left, once each per
  // boundary — snapshots arrive several times a second. Only while the
  // workout runs AND this app holds the trainer: a pause, the end or a lost
  // trainer plays nothing more. A later second already played for this
  // boundary (resumed at "2" after "2" was heard) is not played again, and a
  // second skipped over is not played late.
  const counting = workout === undefined ? undefined : countdown(workout);
  const noteAt =
    counting !== undefined &&
    trainer.hasControl &&
    (COUNTDOWN_NOTES as readonly number[]).includes(counting.secondsLeft)
      ? counting
      : undefined;
  const noteBoundary = noteAt?.boundary;
  const noteSeconds = noteAt?.secondsLeft;
  const noteHeard = useRef<{ boundary: number; secondsLeft: number } | undefined>(undefined);
  useEffect(() => {
    if (noteBoundary === undefined || noteSeconds === undefined) return;
    const last = noteHeard.current;
    if (last !== undefined && last.boundary === noteBoundary && last.secondsLeft <= noteSeconds) {
      return;
    }
    noteHeard.current = { boundary: noteBoundary, secondsLeft: noteSeconds };
    cues.cue('countdown');
  }, [cues, noteBoundary, noteSeconds]);
  // ⚠️ Leaving the screen ends the sounds: a tone left playing after the panel
  // has gone is #372's shape — a trainer holding the last gradient — in a new
  // place. (The END of a workout needs no line of its own: the effect above
  // then has no running workout and silences the tone.)
  useEffect(() => () => cues.end(), [cues]);
  // #447: the END of a workout, seen from here, lets the platform stop running
  // the audio — `audio-port.ts` §`suspend` weighs it. Only on the transition
  // from a workout to none (or to finished), never on unmount: a rider who
  // leaves this screen mid-workout still has a workout running, and `rejoin`
  // relies on the context being awake when they come back. The game cannot be
  // riding meanwhile — it is another route, and this panel is mounted.
  const active = workout !== undefined && workout.status !== 'finished';
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) cues.release();
    wasActive.current = active;
    // A later workout in this mount hears its own countdown, even at a
    // boundary the last one also had. A pause keeps `active` true.
    if (!active) noteHeard.current = undefined;
  }, [cues, active]);

  /**
   * A workout's *Ride*, *Skip warm-up* or *Ride from …* — #3616: one press,
   * which asks the trainer for control when it is not held, starts the
   * recording and starts the workout (`RideController.rideWorkout`).
   */
  function ride(
    record: WorkoutRecord,
    choices: WorkoutChoices,
    shownVersion: number | undefined,
  ): void {
    if (pressing.current) {
      return;
    }
    pressing.current = true;
    pressedWorkout.current =
      shownVersion === undefined ? undefined : { id: record.id, version: shownVersion };
    // ⚠️ #400: inside the press and before anything else — the one place the
    // audio context may be resumed. The choice is re-read so one made on
    // Settings since this panel mounted is the one this workout sounds with.
    const choice = readCuePreference(storage);
    setSound(choice);
    setMasterMuted(readMusicAndMaster(storage).masterMuted);
    cues.set(choice);
    cues.begin();
    if (!trainer.hasControl) setAsking(true);
    const answered = (): void => {
      pressing.current = false;
      if (live.current) setAsking(false);
    };
    try {
      void Promise.resolve(onStart(record, choices)).then(answered, answered);
    } catch {
      answered();
    }
  }

  function changeSound(next: CuePreference): void {
    setSound(next);
    // *Mute sounds* clears the master before it calls this (#2219).
    setMasterMuted(readMusicAndMaster(storage).masterMuted);
    writeCuePreference(storage, next);
    cues.set(next);
    // Inside the press: resumes a context the platform suspended.
    cues.begin();
  }

  useEffect(() => {
    if (port === undefined) {
      return;
    }
    let live = true;
    void port.store
      .listWorkouts(port.athleteId, WORKOUT_LIST_LIMIT)
      .then((list) => {
        if (live) setSaved(list);
      })
      .catch(() => {
        if (live) {
          setLoadFault(SAVED_NOT_READ);
        }
      });
    return () => {
      live = false;
    };
    // `generation`: a workout a sync replaced is listed as it now is.
  }, [port, generation]);

  // #445: the ride's one region, in every state and always first. @see the
  // module note §"What is announced, and when".
  const region = (
    <RideAnnouncer
      trainer={trainer}
      workout={workout}
      sideCamera={sideCamera}
      keepAliveFailed={keepAliveFailed}
      lap={lap}
      storage={announcements}
      preference={announcementPreference}
      clock={announcerClock}
      // #400: the interval sound, on the block CHANGE — not on the sentence
      // winning the window, which could hold it 3 s or drop it (#448's
      // review). The "Now: …" sentence is queued in the same call, so the
      // sound is never offered alone. @see RideAnnouncerProps.onEvent
      onEvent={(kind) => {
        // #3669: "Workout complete." is of this kind too, and has no sound.
        if (kind === 'interval-now' && active) cues.cue('interval');
      }}
    />
  );
  return (
    <>
      {region}
      {trainer.controllable ? panelBody() : offeredAlone()}
    </>
  );

  /**
   * #2306: the built-in sent here, said in words where no *Ride* can be
   * offered for it — its name and length, so the rider sees what they chose
   * arrived — or why its choices were refused. Never a control.
   */
  function offeredLine(): JSX.Element | null {
    if (offered === undefined) return null;
    if (offered.status === 'missing') {
      return <StatusMessage tone="warning">{NOT_AMONG_SAVED}</StatusMessage>;
    }
    if (offered.status === 'unread') {
      // The Ride screen's read failed. The chooser reads the list too, and says
      // its own failure (`loadFault`); where that read did not fail, nothing
      // else says why the workout sent here is not offered (#4699).
      return loadFault === undefined ? (
        <StatusMessage tone="warning">{CHOSEN_NOT_READ}</StatusMessage>
      ) : null;
    }
    if (offered.status === 'refused') {
      return (
        <StatusMessage tone="warning">
          {offered.name} cannot be ridden as it was asked for. {offered.message}
        </StatusMessage>
      );
    }
    const row = workoutRow(offered.record);
    return (
      <p data-oyl-offered-workout="">
        {offered.saved === true ? FROM_WORKOUTS : 'From Workouts, not saved: '}
        {row.name} — {row.duration}, {row.shape}
      </p>
    );
  }

  /** With no trainer to control, the workout sent here and what it needs. */
  function offeredAlone(): JSX.Element | null {
    if (offered === undefined) return null;
    return (
      <section>
        <h3>Ride a workout</h3>
        {offered.status === 'unread' ? (
          // #4663: no chooser is drawn here, so nothing else would say it.
          <StatusMessage tone="warning">{SAVED_NOT_READ}</StatusMessage>
        ) : (
          offeredLine()
        )}
        {offered.status === 'offered' ? (
          <p>Pair a trainer that can be controlled to ride it.</p>
        ) : null}
      </section>
    );
  }

  function panelBody(): JSX.Element {
    return workout === undefined ? chooser() : riding(workout);
  }

  function riding(workout: RideWorkoutSnapshot): JSX.Element {
    const control =
      workout.test === undefined ? undefined : testControl(workout.test.kind, workout.test.stage);
    // D1, #3833: the one end action, wherever the control ends the workout —
    // never *Stop the test* in the effort (that ends the effort and keeps the
    // cool-down) or in the warm-up (nothing measured, and the ride goes on).
    const saves = onEndAndSave !== undefined && (control === undefined || control.does === 'end');
    const endAndSave = saves && workout.test?.stage !== 'warm-up' ? onEndAndSave : undefined;
    const coolDown = endAndSave !== undefined && workout.test?.stage === 'cool-down';
    // #3682: only in the warm-up of a test ridden from a starting point, and
    // only while a lower one exists (`lowerStartingPoint` returns the same
    // number at its floor).
    const lower =
      workout.against === 'starting-point' &&
      workout.test?.stage === 'warm-up' &&
      workout.thresholdWatts !== undefined &&
      onStartAgainLower !== undefined
        ? lowerStartingPoint(watts(workout.thresholdWatts))
        : undefined;
    const startLower =
      lower !== undefined && workout.thresholdWatts !== undefined && lower < workout.thresholdWatts
        ? lower
        : undefined;
    // #3685: a test's time left, pace guide and cues — `workout/test-guidance.ts`.
    const guidanceInput = testGuidanceInputOf(workout);
    const guidance = guidanceInput === undefined ? undefined : testGuidance(guidanceInput);
    const cue = guidanceInput === undefined ? undefined : shownCue(guidanceInput);
    return (
      <section>
        {/*
          D1, #3833: *More* on the heading's line, where every crowded scene
          has room across. In the trainer column under the controls row it
          pushed *Keep the plan* past #692's fold margin on the tablet in the
          shell; on the docked row it made the row tall enough at 200 % text
          that #3739's place, scrolled to, sat under the header; on the ride's
          own row it pushed a notice under the dock on a 4:3 tablet.
        */}
        <div className="oyl-workout-head">
          <h3>Workout: {workout.name}</h3>
          <WorkoutMore
            sounds={
              sound.enabled ? (
                <SoundControls preference={sound} onChange={changeSound} storage={storage} />
              ) : undefined
            }
            muted={sound.muted || masterMuted}
            note={vendorAlsoPresent(trainer) ? VENDOR_ALSO_PRESENT : undefined}
            onEnd={endAndSave === undefined ? undefined : onEnd}
          />
        </div>
        {/*
          ⚠️ #605: what to PRESS first, then what is WRONG, then what is merely
          read — where in the workout, what the trainer holds. Measured at
          1280×800 inside the Android shell with a workout eased: in the old
          order *End workout* was last, and cleared the fold by 5 px even with
          the Eased notice cut to one sentence and the ERG form gone, because
          three lines of reading (123 px) and the notice stood between the
          heading and the only control that ends what is holding a stalled
          rider. First, it also stays put when the rider opens *How the target
          comes back* under the notice, which a control after the notice would
          not. The owner's ruling on #605 is that the Eased sentence stays
          VISIBLE beside the ride controls, so it is the reading that moves, not
          the notice. `rideview.browser.spec.ts` §"#605" publishes the margin.
        */}
        {/*
          ⚠️ #1244's review: *Switch re-plans off* on the SAME row as *End
          workout*, and not under the plan-change notice. It is the control
          the privacy policy names for stopping what is being sent, so it is
          on the screen for as long as anything can be sent, where the other
          control that ends things is; and on a row of its own under *Keep
          the plan* it would have pushed that control down by 56 px.
          `rideview.browser.spec.ts` §"#1244" measures both.
        */}
        {/* #3739: kept on the screen at a phone's width and at 200 % text. */}
        <FoldDock>
          <div className="oyl-workout-controls">
            <Button
              // D1, #3833: the cool-down screen's one primary — unless the
              // ride's end question is open, whose *Keep riding* is.
              variant={coolDown && !endAsked ? 'primary' : 'secondary'}
              size="ride"
              type="button"
              // #3677: a threshold test's one control, in this place so #605's
              // order is kept. The SAME element whatever the stage says, so a
              // stage that changes its label never moves focus.
              onClick={(event) => {
                if (control?.does === 'finish-effort') {
                  onFinishTestEffort();
                } else if (endAndSave === undefined || (touchLocked && event.detail > 0)) {
                  // #1432: under the lock a tap releases the trainer only.
                  onEnd();
                } else {
                  endAndSave();
                }
              }}
              describedBy={control?.line === undefined ? undefined : TEST_CONTROL_LINE_ID}
              // #1432: releases the workout's ERG; never stopped by the touch lock.
              // Under the lock a tap does that and no more (see `touchLocked`).
              // ⚠️ #4187: except *Finish and save ride* in a test's cool-down,
              // a free ride with nothing left to release. A tap there that got
              // through would only drop the workout, and with it the cool-down
              // that saves the ride when it runs out, leaving a ride that
              // records on with no end. Locked, it is a control like any other:
              // the tap does nothing, the cool-down runs out and saves, and a
              // key press still saves at once.
              touchLockExempt={!coolDown}
            >
              {endAndSave === undefined
                ? (control?.label ?? 'End workout')
                : coolDown
                  ? FINISH_AND_SAVE
                  : END_AND_SAVE}
            </Button>
            {coolDown && onDiscard !== undefined && !endAsked ? (
              // D1: secondary, and it only asks — the question's second
              // *Discard ride* is the one that deletes.
              <Button variant="secondary" size="ride" type="button" onClick={onDiscard}>
                {END_RIDE_TEXT.discard}
              </Button>
            ) : null}
            {startLower === undefined ? null : (
              // #3682: a secondary control beside the test's own, in the
              // warm-up only. It ends the workout through the same release and
              // then offers the test lower; it never starts it.
              <Button
                variant="secondary"
                size="ride"
                type="button"
                onClick={() => {
                  onStartAgainLower?.(startLower);
                }}
              >
                {START_AGAIN_LOWER}
              </Button>
            )}
            {workout.replan === undefined ||
            workout.replan.off === true ||
            onReplansOff === undefined ? null : (
              <Button variant="secondary" size="ride" type="button" onClick={onReplansOff}>
                {REPLAN_OFF_BUTTON}
              </Button>
            )}
            {/*
              #3619: the ERG switch, on the row of the controls that change
              what the trainer is doing. Only where the trainer can ride a flat
              road; the name says what the press does.
            */}
            {workout.ergSwitch === undefined || onErgSwitch === undefined ? null : (
              <Button
                variant="secondary"
                size="ride"
                type="button"
                onClick={() => {
                  onErgSwitch(workout.ergSwitch === 'off');
                }}
              >
                {workout.ergSwitch === 'off' ? ERG_ON_BUTTON : ERG_OFF_BUTTON}
              </Button>
            )}
          </div>
        </FoldDock>
        {control?.line === undefined ? null : (
          // #3677: what the test's control does now, under it, and its
          // description. Kept: it says what pressing it does to the trainer.
          <p id={TEST_CONTROL_LINE_ID} data-oyl-kept-visible="" data-oyl-test-control-line="">
            {control.line}
          </p>
        )}
        {workout.ergSwitch !== 'off' ? null : (
          // The answer to the rider's own press, so it is `live` (#445).
          <StatusMessage tone="info" live>
            {ERG_IS_OFF}
          </StatusMessage>
        )}
        {workout.carryOn === undefined ? null : (
          // #2669: a trainer that dropped and is being got back, or is back.
          // Under *End workout*, which is how a rider who does not want to
          // carry on ends it. Not `live`: `RideAnnouncer` says it, once a stage.
          <StatusMessage
            tone={
              workout.carryOn === 'reconnecting' || workout.carryOn === 'refused'
                ? 'warning'
                : 'info'
            }
          >
            {carryOnSentence(workout.carryOn)}
          </StatusMessage>
        )}
        {workout.replan?.off !== true ? null : (
          // The answer to the rider's own press, so it is `live` (#445).
          // #1329: under the re-plan lines' own label, not the design
          // system's default "Note".
          <StatusMessage tone="info" label={REPLAN_LABEL} live>
            {REPLANS_OFF}
          </StatusMessage>
        )}
        {workout.replan?.waiting === undefined ? null : (
          // #1244: an accepted re-plan waiting for the next block. The
          // sentence, then the one control that drops it. Not `live`:
          // `RideAnnouncer` says it, once.
          <>
            <StatusMessage tone="info" label={REPLAN_LABEL}>
              {workout.replan.waiting.sentence} {REPLAN_STARTS_AT_NEXT_BLOCK}
            </StatusMessage>
            {onKeepPlan === undefined ? null : (
              <Button variant="secondary" size="ride" type="button" onClick={onKeepPlan}>
                {REPLAN_KEEP_BUTTON}
              </Button>
            )}
          </>
        )}
        {workout.replan?.discarded === undefined ? null : (
          // A pause or a lost trainer discarded the waiting move (D-8). One
          // sentence, in the snapshot in which the plan ahead and the graph
          // went back. Not `live`: `RideAnnouncer` says it, once.
          <StatusMessage tone="info" label={REPLAN_LABEL}>
            {REPLAN_DISCARDED}
          </StatusMessage>
        )}
        {workout.replan?.kept !== true ? null : (
          // The answer to the rider's own press, so it is `live` (#445).
          <StatusMessage tone="info" label={REPLAN_LABEL} live>
            {PLAN_KEPT}
          </StatusMessage>
        )}
        {workout.replan?.notice === undefined ? null : (
          // One short line, and never spoken: a failed request changes
          // nothing about the ride (ADR 0048 D-9).
          <StatusMessage tone="info">{workout.replan.notice}</StatusMessage>
        )}
        {/*
          #3832: no "the test is over, so the trainer has been released" here
          any more, and a reviewer who remembers it in the rescue notice's
          place (#3677) is reading the old file. It stood beside the trainer
          card's "Holding 50 W." and the two disagreed; the trainer card says
          it now, in its target sentence's place (`TrainerPanel.tsx`
          §`testOver`). `RideAnnouncer` still says it, once.
        */}
        {workout.rescue === undefined ? null : (
          // #585: the stall rescue's reason, which the workout path used to
          // compute and never show. Not `live`, for the fault's reason below:
          // `RideAnnouncer` speaks it when it appears or changes.
          //
          // ⚠️ #605: ONE sentence on the screen, the rescue's own reason, and
          // the way back and the way out behind a disclosure under it — the
          // owner's ruling. `rideview.browser.spec.ts` §"#605" measures it.
          <StatusMessage
            tone="warning"
            label="Eased"
            more={{
              summary: EASED_DETAIL_SUMMARY,
              detail: workoutRescueDetail(workout.rescue, 'ride-screen'),
            }}
          >
            {workoutRescueHeadline(workout.rescue)}
          </StatusMessage>
        )}
        {workout.hold === undefined ? null : (
          // #1240: the heart-rate hold — the range, the target, and one
          // sentence from `workout/hold-text.ts`, the one module for them.
          // Kept on the screen: it says what the trainer is being told and
          // why, which is trainer-control text (#666). Not `live`:
          // `RideAnnouncer` says it, at most once a minute.
          <StatusMessage tone="info" label={HOLD_LABEL} kept>
            {holdSentence(workout.hold)} {holdReading(workout.hold)}
          </StatusMessage>
        )}
        {workout.fault === undefined ? null : (
          // Not `live` since #445: `RideAnnouncer` speaks it, in order.
          <StatusMessage tone="warning">{workout.fault}</StatusMessage>
        )}
        {/*
          #3658: what is READ, as one card under everything above (#605's
          order): the target the trainer confirmed and the time left in the
          block as large readings, then "Now: …", the cadence cue, what the
          trainer holds, what comes next and the clock — every sentence this
          section said before, word for word (`workout/WorkoutNow.tsx`).
        */}
        <WorkoutNow
          workout={workout}
          hasControl={trainer.hasControl}
          // #3685: the 20-minute effort's pace guide takes the band's place,
          // and the card draws no Target reading beside it. #3766: the test's
          // time left is drawn in that slot, as the card's one clock.
          selfPaced={
            guidance?.pace === undefined || guidance.timeLeftSeconds === undefined
              ? undefined
              : { leftInTestSeconds: guidance.timeLeftSeconds }
          }
          // #3685: the test's cue and the ramp's step, in the card between the
          // protocol sentence and "Now: …".
          testGuidance={
            <>
              {guidanceInput === undefined ? null : (
                // #3685: the test's cue, directly under the protocol sentence, for
                // 10 s or until the next. Its height is RESERVED by construction:
                // every cue on the list is stacked, hidden, in the same grid cell
                // (`theme.css` §`.oyl-test-cue`), so the line is always as tall as
                // the tallest cue wraps to at this width and text size, and nothing
                // under it moves when a cue appears or clears. Plain text, not
                // `live`: `RideAnnouncer` offers the spoken ones to the screen's one
                // region (#445).
                <p className="oyl-test-cue" data-oyl-test-cue="">
                  <span data-oyl-test-cue-text="">{cue?.cue.text ?? ''}</span>
                  {CUE_ROOM.map((text) => (
                    <span key={text} className="oyl-test-cue__room" aria-hidden="true">
                      {text}
                    </span>
                  ))}
                </p>
              )}
              {guidanceInput?.rampStep === undefined ? null : (
                // #3685: the ramp's step, in words; the band says its time left.
                <p data-oyl-ramp-step="">Step {guidanceInput.rampStep.number}</p>
              )}
            </>
          }
        />
        {/*
          #1434: the block being ridden against the target the trainer
          confirmed — the band, the rider's 3 s power and the block's average,
          and in ERG who holds what. The time left is the card's reading since
          #3658. Read, so after every sentence above (#605's order). Draws
          nothing paused, in a free ride, a running heart-rate hold or with no
          confirmed target.
        */}
        {guidance?.pace === undefined ? (
          <TargetBand workout={workout} />
        ) : (
          // #3685: the 20-minute effort's pace guide, in the band's place.
          // Never "Target" and never "ERG": the trainer is sent no target.
          <TargetBand workout={workout} mode="pace-guide" pace={guidance.pace} />
        )}
        {/*
          #1307: the same workout as a picture is NOT drawn here. It is the
          Ride screen's own group, after this one (`views/RideView.tsx`), so a
          landscape tablet can put it under the readings, where there is room
          for it on screen, rather than at the foot of this narrow column.
        */}
      </section>
    );
  }

  function chooser(): JSX.Element {
    // #3667: a saved workout sent from Workouts is first and not listed twice.
    const chosen =
      offered?.status === 'offered' && offered.saved === true ? offered.record : undefined;
    const others = saved.filter((record) => record.id !== chosen?.id);
    // #2306: the one sent from Workouts first, then the saved ones. One list,
    // so one *Ride* and one `onStart` for both.
    const ridable = offered?.status === 'offered' ? [offered.record, ...others] : others;
    // #3682: a threshold test's starting point from the address. With one,
    // the offered test is ridden against it, and no re-plan is offered: a
    // starting point is an assumed threshold (ADR 0048 H1).
    const startingPoint = offered?.status === 'offered' ? offered.startingPoint : undefined;
    // #3616: no longer behind control — the press asks for it.
    const offerReplans =
      replansAvailable === true &&
      thresholdPower !== undefined &&
      startingPoint === undefined &&
      ridable.length > 0;
    // #1329: one answer for what the badge, every Ride button and the press
    // itself say, so a button can never read "with re-plans" and start
    // without them. Inside the list it is the same as the old
    // `replansAvailable === true && replans`: the list needs control, a
    // threshold and a workout to ride: a saved one, or (#2306) the built-in
    // sent here. The swap library is still the saved workouts only.
    const withReplans = offerReplans && replans;
    // D4, #3836: on the idle screen, the workout the address loaded is the
    // ready-to-ride card, and its *Start* the screen's one primary.
    const ready = idle ? readyToRide(trainer, workout, offered, thresholdPower) : undefined;
    /** The answer to the rider's own *Ride* while control is asked for. */
    const askingLine = (): JSX.Element | null =>
      asking ? (
        // The answer to the rider's own press, so it is `live` (#445).
        // Under the list too, so nothing moves under the finger that
        // has just pressed.
        <StatusMessage tone="info" live>
          {ASKING_FOR_CONTROL}
        </StatusMessage>
      ) : null;

    /**
     * One workout in the chooser: its row, its *Ride* and, for any workout but
     * a threshold test, the other places it may start (#3616, #3677).
     */
    function workoutItem(record: WorkoutRecord, asCard = false): JSX.Element {
      const row = workoutRow(record);
      const mark = record === chosen ? FROM_WORKOUTS : '';
      const test = thresholdTestOf(record.id);
      // #3682: the offered test, ridden from the address's starting point.
      const point =
        startingPoint !== undefined &&
        test !== undefined &&
        offered?.status === 'offered' &&
        record === offered.record
          ? { kind: test.kind, watts: startingPoint }
          : undefined;
      const fromStartingPoint = point !== undefined;
      const replanChoice: WorkoutChoices = fromStartingPoint
        ? { against: 'starting-point' }
        : withReplans
          ? { replans: true }
          : {};
      // A saved workout a sync changed since it was last started: the row
      // says so, with the hardest target it sets, before any press on it.
      const changedVersion =
        thresholdPower === undefined ? undefined : markedVersionOf(marks, record);
      const changedLine =
        thresholdPower === undefined || changedVersion === undefined
          ? undefined
          : changedBySyncSentence(
              // The number the trainer is sent: its own minimum, where that is higher.
              hardestTargetWatts(record.workout, thresholdPower, trainer.powerRange?.minimum),
            );
      const changedLineId = changedLine === undefined ? undefined : changedBySyncLineId(record.id);
      const rideFrom = (startAt: Seconds): void => {
        ride(record, { ...replanChoice, startAt }, changedVersion);
      };
      // #3677: a threshold test is ridden from its start or not at
      // all (`RideController.startWorkout` refuses any other), so
      // it is offered no other start: a control that would fail is
      // not offered (#48).
      const isTest = test !== undefined;
      // #3686: the 20-minute test's efforts are free rides, and a trainer that
      // cannot be released into one would hold a target through them. No
      // *Ride*, then: why, where it would be, and the ramp after it.
      if (test?.kind === 'twenty-minute' && !selfPacedRideable(trainer)) {
        const line = `${row.name} — ${row.duration}`;
        const notOffered = (
          <>
            <p data-oyl-kept-visible="" data-oyl-not-offered="">
              {TWENTY_MINUTE_NEEDS_FREE_RIDE}
            </p>
            <a href={hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, point?.watts)}>
              {RIDE_THE_RAMP_INSTEAD}
            </a>
          </>
        );
        return asCard ? (
          <div key={record.id} className="oyl-ready">
            <p className="oyl-ready__workout">{line}</p>
            {notOffered}
          </div>
        ) : (
          <li key={record.id}>
            {line} {notOffered}
          </li>
        );
      }
      const skip = isTest ? undefined : skipWarmUpAt(record.workout);
      if (asCard) {
        return (
          <ReadyCard
            key={record.id}
            line={`${mark}${row.name} — ${row.duration}${isTest ? '' : `, ${row.shape}`}`}
            startingPoint={
              point === undefined ? undefined : startingPointSentence(point.kind, point.watts)
            }
            changed={
              changedLine === undefined || changedLineId === undefined
                ? undefined
                : { id: changedLineId, line: changedLine }
            }
            test={isTest}
            withReplans={withReplans && !fromStartingPoint}
            onStart={() => {
              ride(record, replanChoice, changedVersion);
            }}
            later={
              <>
                {skip === undefined ? null : (
                  <Button
                    variant="secondary"
                    size="ride"
                    type="button"
                    describedBy={changedLineId}
                    onClick={() => {
                      rideFrom(skip);
                    }}
                  >
                    Skip warm-up
                    <span className="oyl-visually-hidden">: {row.name}</span>
                  </Button>
                )}
                {isTest ? null : (
                  <StartLater
                    record={record}
                    name={row.name}
                    onRide={rideFrom}
                    describedBy={changedLineId}
                  />
                )}
              </>
            }
          />
        );
      }
      return (
        <li key={record.id}>
          {/*
            #3682: a threshold test's row is its name and length, without
            the shape. The ramp's shape is all twenty-four steps, which
            pushed its *Ride* 245 px under the fold floor at 1280 × 800 in
            the Android shell (`ride-chooser.browser.spec.ts` §"#3682"), and
            the protocol sentence says what the test asks (#3681).
          */}
          {mark}
          {row.name} — {row.duration}
          {isTest ? '' : `, ${row.shape}`}{' '}
          {point !== undefined ? (
            // #3682: the number and what it does, above the test's *Ride*,
            // and its description. Kept: it says what the trainer is sent.
            <p id={STARTING_POINT_LINE_ID} data-oyl-kept-visible="" data-oyl-starting-point="">
              {startingPointSentence(point.kind, point.watts)}
            </p>
          ) : null}
          <RideDock
            primary={offered?.status === 'offered' && record === offered.record}
            note={
              changedLine === undefined || changedLineId === undefined ? undefined : (
                <ChangedBySyncLine id={changedLineId} line={changedLine} />
              )
            }
          >
            <Button
              variant="secondary"
              size="ride"
              type="button"
              describedBy={fromStartingPoint ? STARTING_POINT_LINE_ID : changedLineId}
              onClick={() => {
                ride(record, replanChoice, changedVersion);
              }}
            >
              {/*
              #1329, the owner's ruling of 2026-11-05: while the switch
              is on, every Ride reads "Ride, with re-plans". The badge
              is on the heading's row and scrolls away; this is on the
              control that is pressed.

              ⚠️ The workout's name stays in the button, off the screen
              only: the row above shows it, and twelve buttons with one
              name would be twelve identical stops for a screen-reader
              user. What is seen begins the name (WCAG 2.2 SC 2.5.3).
              The name is NOT kept on the screen: "Ride Sweet spot,
              three by twelve, with re-plans" wraps onto a second line
              in the trainer column and puts the first Ride under the
              fold floor in the Android shell.
            */}
              {withReplans && !fromStartingPoint ? (
                <>
                  {RIDE_WITH_REPLANS}
                  <span className="oyl-visually-hidden">: {row.name}</span>
                </>
              ) : (
                <>Ride {row.name}</>
              )}
            </Button>
          </RideDock>
          {skip === undefined ? null : (
            // #3616: the shortcut the ruling names, beside *Ride*.
            <>
              {' '}
              <Button
                variant="secondary"
                size="ride"
                type="button"
                describedBy={changedLineId}
                onClick={() => {
                  rideFrom(skip);
                }}
              >
                Skip warm-up
                <span className="oyl-visually-hidden">: {row.name}</span>
              </Button>
            </>
          )}
          {isTest ? null : (
            <StartLater
              record={record}
              name={row.name}
              onRide={rideFrom}
              describedBy={changedLineId}
            />
          )}
        </li>
      );
    }

    return (
      <section>
        {/*
          #1244, restored on #1332 (the owner's ruling of 2026-10-14): while
          the switch is on, two words say so HERE, on the heading's own line,
          at its end, so nothing under them moves when the switch is pressed.
          Nothing is shown while it is off, which is the default and sends
          nothing.

          ⚠️ BESIDE the heading, not inside it (#1244's fourth review): inside
          the `h3` the heading's name became "Ride a workout Re-plans on",
          and a heading is what a screen-reader user navigates by. It is a
          paragraph straight after the heading, so it is read next.
        */}
        <div className="oyl-workout-heading">
          <h3>Ride a workout</h3>
          {withReplans ? (
            <p className="oyl-workout-replans-on" data-oyl-replans-on="">
              {REPLANS_ON_BADGE}
            </p>
          ) : null}
        </div>
        {!offerReplans ? null : (
          // #1244: the per-ride switch, only where a workout can be started
          // and a re-plan could happen. #1329: ABOVE the list, with the
          // headline of #1245's disclosure; the rest of it is under the list.
          <div className="oyl-workout-replans">
            <label>
              <input
                type="checkbox"
                role="switch"
                checked={replans}
                aria-describedby={REPLAN_DISCLOSURE_HEADLINE_ID}
                onChange={(event) => {
                  setReplans(event.target.checked);
                }}
              />
              {REPLAN_SWITCH_LABEL}
            </label>
            {/*
              ⚠️ The switch is DESCRIBED by the headline alone, which says
              what switching it on does in one sentence. The paragraphs are
              ordinary text in reading order: nine sentences as one accessible
              description would be read out in one breath on every focus.
            */}
            <div data-oyl-replan-disclosure="headline">
              <p id={REPLAN_DISCLOSURE_HEADLINE_ID}>
                <strong>{disclosure.headline}</strong>
              </p>
            </div>
          </div>
        )}
        {loadFault === undefined ? null : (
          <StatusMessage tone="warning" live>
            {loadFault}
          </StatusMessage>
        )}
        {thresholdPower === undefined ? (
          // ⚠️ Refused rather than defaulted, for every workout but one. A
          // workout's targets are shares of threshold, so a substituted
          // threshold would put a made-up number on a trainer — and
          // `analysis/thresholds.ts` is the one place in this program that
          // supplies a default, deliberately.
          //
          // #3682, ADR 0048's amendment of 2026-12-03 (#3676 Q5): the ONE
          // exception is a threshold test the address offers with a starting
          // point the rider was shown and chose (`workouts/built-in-ride.ts`
          // §`startingPointIn`). It is listed alone, with the number and what
          // it does above its *Ride*; it is never saved as their threshold,
          // and no hold or re-plan runs against it. Every other workout stays
          // behind this sentence.
          <>
            {startingPoint !== undefined && offered?.status === 'offered' ? (
              // #3682: the one test, then what holds the rest back. The
              // sentence is UNDER the list, as the trainer promise is, for the
              // fold's sake: above it, the test's *Ride* ended under the fold
              // floor at 1280 × 800 in the Android shell
              // (`ride-chooser.browser.spec.ts` §"#3682").
              <>
                {ready === undefined ? (
                  <ul>{workoutItem(offered.record)}</ul>
                ) : (
                  workoutItem(ready, true)
                )}
                <p data-oyl-kept-visible="">
                  {ready === undefined ? WORKOUT_TRAINER_PROMISE : READY_TRAINER_PROMISE}
                </p>
                {askingLine()}
                <p data-oyl-kept-visible="">{NO_THRESHOLD_SENTENCE}</p>
              </>
            ) : (
              <>
                <p data-oyl-kept-visible="">
                  Set your threshold power on the Analysis screen first,{' '}
                  <a href={FIND_IT_WITH_A_TEST_HREF}>or find it with a test</a>. A workout&rsquo;s
                  targets are a share of it, so there is no number to send without one.
                </p>
                {/* #3683: the way to a threshold for a rider who does not know theirs. */}
                <p>
                  {FIND_YOURS_BEFORE}{' '}
                  <a href={hrefFor(FIND_THRESHOLD_ROUTE)}>{FIND_THRESHOLD_ROUTE.title}</a>
                </p>
                {offeredLine()}
              </>
            )}
          </>
        ) : ridable.length === 0 ? (
          <>
            {offeredLine()}
            <p>No workouts saved on this device yet. Build one on the Workouts screen.</p>
          </>
        ) : (
          <>
            {/* The list stands in for a refused address, so its words come first. */}
            {offered?.status === 'offered' ? null : offeredLine()}
            {ready === undefined ? (
              <ul>{ridable.map((record) => workoutItem(record))}</ul>
            ) : (
              // D4, #3836: the loaded workout as the card, then the saved ones
              // as rows, each with its own secondary *Ride*, as before.
              <>
                {workoutItem(ready, true)}
                {others.length === 0 ? null : (
                  <ul>{others.map((record) => workoutItem(record))}</ul>
                )}
              </>
            )}
            {/*
              #3616: trainer-control text, kept on the screen (the mark, not a
              wrapper, so the measured layout does not move): what a press
              above does to the trainer. ⚠️ UNDER the list, and that is
              measured, as #1329 put the re-plan disclosure's sentences under
              it: two lines above it put the first Ride under the fold floor
              in the Android shell (`rideview.browser.spec.ts` §"#1329"). The
              trainer card above the list already says that a workout asks
              for control when Ride is pressed (`TrainerPanel.tsx`
              §`controlSentence`), before the press.
            */}
            <p data-oyl-kept-visible="">
              {ready === undefined ? WORKOUT_TRAINER_PROMISE : READY_TRAINER_PROMISE}
            </p>
            {askingLine()}
          </>
        )}
        {!offerReplans ? null : (
          // #1244: the disclosure's remaining sentences, in their order, under
          // the list (#1329): the headline and the switch are above it.
          <div data-oyl-replan-disclosure="rest">
            {disclosure.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            <p>{disclosure.notNeeded}</p>
            {/* True only while it is off (`ReplanDisclosure.offUntilOn`). */}
            {replans ? null : <p>{disclosure.offUntilOn}</p>}
          </div>
        )}
      </section>
    );
  }
}

/**
 * #3739: the offered workout's *Ride* — the one the rider chose on the
 * Workouts screen, a built-in or a threshold test — kept on the screen while
 * its row is under the fold (`FoldDock.tsx`). Every other row's *Ride* is one
 * of a list, none of them the screen's one press, and stays in its row.
 */
function RideDock({
  primary,
  note,
  children,
}: {
  readonly primary: boolean;
  /**
   * The sentence the start is described by ({@link ChangedBySyncLine}),
   * directly above it. ⚠️ INSIDE the dock: where the start is drawn at the
   * bottom of the screen, its sentence is drawn there with it, so a start is
   * never on the screen without it. One element either way.
   */
  readonly note?: JSX.Element | undefined;
  readonly children: JSX.Element;
}): JSX.Element {
  return primary ? (
    <FoldDock inline>
      {note}
      {children}
    </FoldDock>
  ) : (
    <>
      {note}
      {children}
    </>
  );
}

/**
 * The sentence of a saved workout a sync changed, above the start it
 * describes. Kept: it says what the trainer will be sent, as the starting
 * point's line does. A `span` drawn as a block (`theme.css`
 * §`.oyl-changed-by-sync`), because its place may be a dock's, which is one.
 */
function ChangedBySyncLine({
  id,
  line,
}: {
  readonly id: string;
  readonly line: string;
}): JSX.Element {
  return (
    <span
      id={id}
      className="oyl-changed-by-sync"
      data-oyl-kept-visible=""
      data-oyl-changed-by-sync=""
    >
      {line}
    </span>
  );
}

/**
 * The ready-to-ride card — Owner decision D4 (#3836): the workout the Ride
 * screen is loaded with ({@link readyToRide}), on the idle screen, with ONE
 * big *Start*, the screen's one primary (#668). *Start* is the same press as
 * the row's *Ride* (#3616): it asks the trainer for control, starts the
 * recording and starts the workout (`RideController.rideWorkout`).
 *
 * ## Focus lands on *Start*
 *
 * A rider who followed a link here — *Before you start*'s *Go to the Ride
 * screen*, or *Ride it* on Workouts — pressed it to ride this, so focus moves
 * to *Start* when the card appears, as `Button`'s `focusOnMount` does for a
 * control that replaces the one pressed. ⚠️ Only while focus is where the
 * route change put it (`<main>`) or nowhere (`<body>`): a card that appears
 * once the rider's threshold has been read must not take focus from a control
 * the rider has moved to meanwhile. `preventScroll`, as the shell's own move
 * to `<main>` is (#4011): where *Start* is under the fold, `FoldDock` puts it
 * on the screen, and a scroll would move the page under the rider.
 *
 * ## A test keeps its caution
 *
 * For a threshold test, *Before you start*'s caution and stop line, word for
 * word as the owner approved them on #3676 (questions 1 and 2), come with it
 * here: they are what a rider reads before a maximal effort, and this card is
 * where the effort starts. Under *Start*, for #3682's fold reason (above it,
 * the test's press went under the fold floor at 1280 × 800), and *Start* is
 * described by them, so a screen reader hears them with it.
 */
function ReadyCard({
  line,
  startingPoint,
  changed,
  test,
  withReplans,
  onStart,
  later,
}: {
  /** The workout's name and length, and its shape for any workout but a test. */
  readonly line: string;
  /** #3682: the starting point the test is ridden from, in a sentence. */
  readonly startingPoint: string | undefined;
  /** The sentence of a saved workout a sync changed, and the id its starts are described by. */
  readonly changed: { readonly id: string; readonly line: string } | undefined;
  /** A threshold test, which carries its caution. */
  readonly test: boolean;
  /**
   * #1329: the switch is on and this press starts with re-plans, so the button
   * says so, as every *Ride* does. ⚠️ Draft wording for the owner. The
   * workout's name is the card's own line, which describes the button.
   */
  readonly withReplans: boolean;
  readonly onStart: () => void;
  /** *Skip warm-up* and *Start later in it*, where the workout offers them. */
  readonly later: JSX.Element;
}): JSX.Element {
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused.tagName === 'MAIN') {
      start.current?.focus({ preventScroll: true });
    }
  }, []);
  const describedBy = [
    READY_ROW_ID,
    ...(startingPoint === undefined ? [] : [STARTING_POINT_LINE_ID]),
    ...(changed === undefined ? [] : [changed.id]),
    ...(test ? [READY_CAUTION_ID, READY_STOP_LINE_ID] : []),
  ].join(' ');
  return (
    <div className="oyl-ready" data-oyl-ready-to-ride="">
      <p id={READY_ROW_ID} className="oyl-ready__workout">
        {line}
      </p>
      {startingPoint === undefined ? null : (
        // #3682: the number and what it does. Kept: it says what the trainer is sent.
        <p id={STARTING_POINT_LINE_ID} data-oyl-kept-visible="" data-oyl-starting-point="">
          {startingPoint}
        </p>
      )}
      <RideDock
        primary
        note={
          changed === undefined ? undefined : (
            <ChangedBySyncLine id={changed.id} line={changed.line} />
          )
        }
      >
        <Button
          ref={start}
          size="ride"
          type="button"
          className="oyl-ready__start"
          describedBy={describedBy}
          onClick={onStart}
        >
          {withReplans ? RIDE_WITH_REPLANS : START}
        </Button>
      </RideDock>
      {later}
      {test ? (
        <>
          <p id={READY_CAUTION_ID} data-oyl-kept-visible="" data-oyl-ready-caution="">
            {CAUTION}
          </p>
          <p id={READY_STOP_LINE_ID} data-oyl-kept-visible="" data-oyl-ready-stop-line="">
            {STOP_LINE}
          </p>
        </>
      ) : null}
    </div>
  );
}

/** The *Start at* choice that means "a time into it" rather than a step. */
/**
 * *More*, on the running workout's heading line (`theme.css`
 * §`.oyl-workout-head`): the one place in the trainer column with room across
 * in every scene the fold specs measure. Why not elsewhere is said where it
 * is drawn. Under it, in order:
 *
 * - The sounds' mute and volume, for a rider who turned sounds on (#400), and
 *   the sentence about the manufacturer's control point (#370). ⚠️ **Here since
 *   #4589**, and a reviewer who remembers each standing in the column is
 *   reading the old file: with a workout running the two were up to 150 px
 *   between the rider and the target card, on a landscape tablet that could
 *   not show that card whole. One press shows them, and WCAG 2.2 SC 1.4.2 asks
 *   for a way to stop the sound on the page, which this is. While they are
 *   muted, here or by the header's *Mute all sound*, the closed line says so
 *   (#4685): a silent workout otherwise has nothing on the screen to say why.
 *   Closed only: open, *Mute sounds* shows it, and a line that grew under the
 *   press would move the button. ⚠️ A ride volume of 0 is silent too and is
 *   NOT said here: the line says a mute, and the slider at 0 is under *More*.
 * - *Keep riding without the workout* — Owner decision D1 (#3833): the workout
 *   ends, the trainer is released, and the ride records on, as *End workout*
 *   did before D1. Last, so that opening *More* never puts it where a rider
 *   muting a sound is about to press.
 *
 * ⚠️ **Rendered only while open**, for {@link StartLater}'s reason: a closed
 * `<details>` still has its controls in the document, and
 * `rideview.browser.spec.ts` counts every control in a group as a ride control
 * that must be on screen.
 */
function WorkoutMore({
  sounds,
  muted,
  note,
  onEnd,
}: {
  /** The sound controls, or `undefined` with the ride's sounds off. */
  readonly sounds: JSX.Element | undefined;
  /** Whether those sounds are muted, by the ride's own mute or the master. */
  readonly muted: boolean;
  readonly note: string | undefined;
  /** *Keep riding without the workout*, where that is offered. */
  readonly onEnd: (() => void) | undefined;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (sounds === undefined && note === undefined && onEnd === undefined) return null;
  return (
    <details
      className="oyl-details"
      data-oyl-workout-more=""
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>
        {MORE}
        {muted && sounds !== undefined && !open ? ` · ${SOUNDS_MUTED}` : null}
      </summary>
      {open ? (
        <>
          {sounds}
          {note === undefined ? null : <p className="oyl-muted">{note}</p>}
          {onEnd === undefined ? null : (
            <Button variant="secondary" size="ride" type="button" onClick={onEnd}>
              {KEEP_RIDING_WITHOUT}
            </Button>
          )}
        </>
      ) : null}
    </details>
  );
}

const TIME = 'time';

/**
 * *Start later in it* — #3616: a step of the workout, or a time into it, and
 * the one press that rides from there. Closed until the rider opens it, so a
 * workout ridden from its beginning costs one line here and nothing more.
 *
 * ⚠️ **What is inside is rendered only while it is open.** A closed
 * `<details>` still has its controls in the document, and
 * `rideview.browser.spec.ts` counts every control in the trainer group as a
 * ride control that must be on screen: two hidden ones under the fold failed
 * it. Open, they are where the rider just looked.
 *
 * ⚠️ **No *Ride from …* for a time that is not in the workout** — a sentence
 * saying what may be typed instead, which is `TrainerPanel.tsx`'s rule about
 * disabled buttons.
 */
function StartLater({
  record,
  name,
  onRide,
  describedBy,
}: {
  readonly record: WorkoutRecord;
  readonly name: string;
  readonly onRide: (startAt: Seconds) => void;
  /** The row's changed-by-sync line, where it shows one. */
  readonly describedBy?: string | undefined;
}): JSX.Element {
  const steps = startSteps(record.workout);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string>(steps[0] === undefined ? TIME : String(steps[0].at));
  const [minutes, setMinutes] = useState('');
  const stepAt = steps.find((step) => String(step.at) === choice)?.at;
  const at = choice === TIME ? startAtMinutes(minutes, record.workout) : stepAt;
  const lastMinute = Math.ceil(workoutRow(record).totalSeconds / 60) - 1;
  return (
    <details
      className="oyl-details oyl-workout-start-at"
      data-oyl-start-at=""
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>
        Start later in it<span className="oyl-visually-hidden">: {name}</span>
      </summary>
      {open ? (
        <StartLaterChoice
          steps={steps}
          choice={choice}
          onChoice={setChoice}
          minutes={minutes}
          onMinutes={setMinutes}
          at={at}
          lastMinute={lastMinute}
          name={name}
          onRide={onRide}
          describedBy={describedBy}
        />
      ) : null}
    </details>
  );
}

/** What *Start later in it* holds, open. @see StartLater */
function StartLaterChoice({
  steps,
  choice,
  onChoice,
  minutes,
  onMinutes,
  at,
  lastMinute,
  name,
  onRide,
  describedBy,
}: {
  readonly describedBy: string | undefined;
  readonly steps: ReturnType<typeof startSteps>;
  readonly choice: string;
  readonly onChoice: (choice: string) => void;
  readonly minutes: string;
  readonly onMinutes: (minutes: string) => void;
  readonly at: Seconds | undefined;
  readonly lastMinute: number;
  readonly name: string;
  readonly onRide: (startAt: Seconds) => void;
}): JSX.Element {
  return (
    <>
      <label>
        Start at{' '}
        <select
          className="oyl-input"
          value={choice}
          onChange={(event) => {
            onChoice(event.target.value);
          }}
        >
          {steps.map((step) => (
            <option key={step.number} value={String(step.at)}>
              {step.text}
            </option>
          ))}
          <option value={TIME}>A time into it</option>
        </select>
      </label>
      {choice !== TIME ? null : (
        <label>
          Minutes in{' '}
          <input
            className="oyl-input"
            type="number"
            inputMode="numeric"
            min={0}
            max={lastMinute}
            step={1}
            value={minutes}
            onChange={(event) => {
              onMinutes(event.target.value);
            }}
          />
        </label>
      )}
      {at === undefined ? (
        <p>Type whole minutes, from 0 to {String(lastMinute)}.</p>
      ) : (
        <Button
          variant="secondary"
          size="ride"
          type="button"
          describedBy={describedBy}
          onClick={() => {
            onRide(at);
          }}
        >
          Ride from {formatDuration(at)}
          <span className="oyl-visually-hidden">: {name}</span>
        </Button>
      )}
    </>
  );
}
