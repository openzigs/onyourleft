// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The live ride screen ([#49](https://github.com/openzigs/onyourleft/issues/49)).
 *
 * A projection of {@link RideSnapshot} onto markup, and nothing else: the state
 * machine is `ride/controller.ts` and the reasons it is not in here are at the
 * top of that file.
 *
 * ## Pairing is on Devices, and this screen says what is connected (#659)
 *
 * ⚠️ **The pairing buttons used to be here**, and a reviewer who remembers
 * them is reading the old file. The owner ruled (2026-09-27) that pairing
 * lives on the Devices screen, because Home and the More tab both sent a new
 * rider there and it had no control. The block moved to
 * `ride/SensorPairing.tsx` §`PairingPanel`, unchanged in what it drives: the
 * same controller, the same `pair(role)`, one gesture per device. This screen
 * renders §`ConnectedSensors` — each device and its state in words, and a link
 * to Devices. There is no quick-pair button here, on purpose: the controller is
 * above the router, so Devices and back is one tap with the connection intact,
 * and a second set of pairing buttons is a second pairing surface.
 *
 * ## The clock and the unload guard are **not** here
 *
 * They are mounted by `AppShell` from `ride/RideSession.tsx`, above the router.
 * A recording belongs to the app rather than to the page being looked at, and a
 * hook owned by this component stops the moment an athlete taps Activities —
 * which stops the recorder checkpointing and lets the tab close without asking.
 * Do not move them back down here.
 *
 * ## Nothing here is disabled to say "not now"
 *
 * `design/Button.tsx` records the rule: a disabled control leaves the tab order,
 * so a keyboard user never reaches it and never hears why. Every control on
 * this screen is either rendered and operable, or not rendered with a
 * `StatusMessage` in its place.
 *
 * ## Stop takes two presses and that is the point
 *
 * #49: *"Stop is confirmed before it destroys a session; a test asserts a single
 * click cannot discard a ride."* The first press opens the end-of-ride
 * question (#2349, `ride/EndRideQuestion.tsx`): *Keep riding*, *Save ride* or
 * *Discard ride*, and a discard is asked once more. The controller refuses
 * `confirmStop` unless the question was opened and `confirmDiscard` unless the
 * discard was asked, so the guarantee does not rest on this component
 * rendering the buttons in the right order.
 *
 * ## While a workout runs, only the workout — Owner decision D4 (#3837)
 *
 * With a workout loaded and not finished, *Lap*, *Zoom* and the Sensors
 * group are not drawn, and `TrainerPanel` draws no ERG form (it has not since
 * #605: the workout owns the target). Each comes back when the workout ends,
 * or the rider chooses *Keep riding without the workout* (#3833). *Pause* and
 * *Stop* are never among them: they are how a rider takes the load off.
 * A safety notice ({@link WORKOUT_CONTROL_TEXT}) stands for as long as the
 * workout runs with the trainer in its control ({@link workoutInControl}),
 * said once by the ride's one region as it takes the trainer. The rides
 * still on this device (#212) are one line, and offered only while no ride
 * is in progress.
 *
 * ## A workout ends in one press — Owner decision D1 (#3833)
 *
 * With a workout loaded, `WorkoutPanel`'s *End workout and save* (and a
 * threshold test's *Finish and save ride*) ends the workout, releases the
 * trainer and saves the ride in one press (`RideController.finishAndSave`):
 * a save loses nothing, so it does not ask. *Discard* is still the one end
 * that asks twice. A test's cool-down is one screen: *Stop* is not shown there
 * and *Resume* steps down, so *Finish and save ride* is its one primary.
 */

import { useEffect, useId, useMemo, useRef, useState, type JSX, type RefObject } from 'react';

import type { Watts } from '@onyourleft/domain';

import { Button, ButtonLink } from '../design/Button';
import { ConfirmDialog } from '../design/ConfirmDialog';
import { SensorGlyph } from '../design/illustration';
import { Reading } from '../design/Reading';
import { formatDuration, formatTimeOfDay } from '../format';
import { useTimeOfDay } from '../design/time-of-day';
import { deviceStorage, readAnnouncementPreference } from '../game/hud/announce-preference';
import { StatusMessage } from '../design/StatusMessage';
import { useTouchLock } from '../design/touch-lock';
import { TouchLockButton } from '../design/TouchLockButton';
import { MetricGrid } from '../ride/MetricGrid';
import { isReadable } from '../ride/metrics';
import { readRideReadings, shownReadings, writeRideReadings } from '../ride/reading-choice';
import { TrainerPanel } from '../ride/TrainerPanel';
import { readyToRide, WorkoutPanel } from '../ride/WorkoutPanel';
import type { WorkoutPort } from '../workouts/store-port';
import type { AnalysisPort } from '../analysis/store-port';
import { useOwnThresholds } from '../analysis/own-thresholds';
import { LOCAL_ATHLETE } from '../local-athlete';
import {
  builtInRideFromQuery,
  offeredWorkout,
  rideFromAppStartingPoint,
  startingPointBy,
  THRESHOLD_UNREADABLE,
} from '../workouts/built-in-ride';
import {
  NOT_AMONG_SAVED,
  SAVED_NOT_READ,
  savedRideFromQuery,
  useSavedRide,
} from '../workouts/saved-ride';
import type { RecoverableRide } from '../recording/recovery';
import type { RecordingSessionId } from '@onyourleft/store';
import {
  canStartNewRide,
  KEEP_SCREEN_ON_LABEL,
  rideInProgress,
  RIDE_MAY_STOP_WITH_SCREEN_OFF,
  type OpenThresholdOffer,
  type RideController,
  type RideSnapshot,
} from '../ride/controller';
import { ConnectedSensors } from '../ride/SensorPairing';
import { EndRideQuestion } from '../ride/EndRideQuestion';
import { useRideBack } from '../shell/ride-back';
import { WorkoutGraph } from '../workout/WorkoutGraph';
import { RideResultCard } from '../ride/RideResultCard';
import type { SendRidePort } from '../send-ride/send-ride-port';
import { ThresholdOffer } from '../ride/ThresholdOffer';
import { rideResultOf, type SavedRide } from '../ride/ride-result';
import { useRideScreenLock, useRideSnapshot } from '../ride/useRideController';
import type { ScreenLockSource } from '../game/hud/wake-lock';
import { SideCameraOnRide } from '../ride/SideCameraOnRide';
import { useSideCamera } from '../ride/useSideCamera';
import { manualLapSummary } from '../ride/manual-lap-text';
import { useUnits } from '../units/context';
import { formatDistance, measurementText } from '../units/format';
import type { SidePairingPort } from '../camera/side-pairing-port';
import { RIDE_CHOICES, RideChoiceCard } from '../home/ride-choices';
import {
  WORKOUT_CONTROL_LABEL,
  WORKOUT_CONTROL_TEXT,
  workoutInControl,
} from '../workout/workout-control-text';
import { hrefFor, routeById } from '../shell/routes';

export interface RideViewProps {
  /**
   * The controller, built by whoever owns the transport and the store.
   *
   * `undefined` when this browser cannot pair at all — Safari, Firefox, plain
   * HTTP. The screen then explains rather than rendering controls that cannot
   * work, which is #48's first criterion applied to this route.
   */
  readonly controller: RideController | undefined;
  /**
   * The saved-workout library (#14), or `undefined` where this browser has no
   * local store.
   *
   * Optional like every other port in this shell, and for the same reason: the
   * accessibility suite renders every route with none of them.
   */
  readonly workouts?: WorkoutPort | undefined;
  /**
   * Where the rider's threshold power is read from (#14).
   *
   * ⚠️ **The analysis port, deliberately, and not a widened workout one.**
   * `analysis/store-port.ts` says `getAthlete` is *"here and nowhere else in
   * `apps/web`"*, and a `WorkoutStore` that grew an athlete read to serve this
   * screen would be the second place — reachable from the screen that writes
   * targets to a trainer, which is the last one that should be able to read an
   * athlete row.
   *
   * ⚠️ And a threshold that is absent stays absent. A workout's targets are
   * shares of it, so a substituted default would put a made-up number on a
   * trainer; `analysis/thresholds.ts` is the single place in this program that
   * supplies one, and this is not it.
   */
  readonly analysis?: AnalysisPort | undefined;
  /**
   * The tablet's side-camera pairing — #551. Its state is on this screen as
   * one line, its link going is said once, and it can be stopped from here.
   * `undefined` where there is no WebRTC, which is also no pairing.
   *
   * ⚠️ **Optional, so a shell that stops passing it is green in
   * `check:wiring`** (§Limits' third entry).
   * `ride/side-camera-ride-screen.a11y.test.tsx` drives it through the real
   * shell, which is what pins `AppShell`'s half.
   */
  readonly sidePairing?: SidePairingPort | undefined;
  /**
   * The address's query — #2306: a tailored built-in to ride, put there by
   * *Ride it* on the Workouts screen (`workouts/built-in-ride.ts`). Offered
   * beside the saved workouts, never saved. #3667: or a saved workout's id
   * (`workouts/saved-ride.ts`), found in the rider's own list.
   */
  readonly query?: string | undefined;
  /**
   * Where the screen lock comes from — #3830: held from Start until the ride
   * is saved or discarded, or the rider leaves this screen. The source
   * `main.tsx` builds for the app, the one the game is given; `undefined` in
   * the accessibility suite, where the screen simply may dim.
   */
  readonly screenLock?: ScreenLockSource | undefined;
  /** *Send to Strava* on the card a saved ride shows (#5064). */
  readonly sendRide?: SendRidePort | undefined;
}

export function RideView({
  controller,
  workouts,
  analysis,
  sidePairing,
  query,
  screenLock,
  sendRide,
}: RideViewProps): JSX.Element {
  if (controller === undefined) {
    return (
      <>
        <StatusMessage tone="danger" label="Not available">
          This browser cannot pair Bluetooth sensors, so a ride cannot be recorded here.
        </StatusMessage>
        <p>
          <a href={hrefFor(routeById('devices'))}>What this browser can do</a>
        </p>
      </>
    );
  }
  return (
    <LiveRide
      controller={controller}
      workouts={workouts}
      analysis={analysis}
      sidePairing={sidePairing}
      query={query}
      screenLock={screenLock}
      sendRide={sendRide}
    />
  );
}

/**
 * The saved ride last ridden on a Ride screen opened for a workout, per
 * controller, or `'recording'` while one is — #3626's review. Module-level
 * because the screen unmounts on *Open this ride* and the controller is above
 * the router: Back to the same address must find its own ride's card.
 * Forgotten when a ride is recorded on the Ride screen with no workout in
 * its address.
 */
const riddenForWorkout = new WeakMap<RideController, string>();

/** #1433: the Ride screen's zoom. ⚠️ Draft wording for the owner. */
export const RIDE_ZOOM_LABEL = 'Zoom';

/**
 * D4, #3836: the disclosure *Start recording* is under while a workout is
 * loaded. ⚠️ Draft wording for the owner.
 */
export const MORE_OPTIONS = 'More options';

function LiveRide({
  controller,
  workouts,
  analysis,
  sidePairing,
  query,
  screenLock,
  sendRide,
}: {
  readonly controller: RideController;
  readonly workouts: WorkoutPort | undefined;
  readonly analysis: AnalysisPort | undefined;
  readonly sidePairing: SidePairingPort | undefined;
  readonly query: string | undefined;
  readonly screenLock: ScreenLockSource | undefined;
  readonly sendRide: SendRidePort | undefined;
}): JSX.Element {
  const snapshot = useRideSnapshot(controller);
  // #3830: the screen stays on for the ride, paused included, and through its
  // save or discard (`stopping`); a stopped or idle screen holds nothing.
  useRideScreenLock(screenLock, rideInProgress(snapshot.phase) || snapshot.stopping);
  // #2307: read again once the rider accepts a test's estimate.
  const [thresholdVersion, setThresholdVersion] = useState(0);
  const own = useOwnThresholds(analysis, thresholdVersion);
  const thresholdPower = own.power;
  /*
   * #2306: the tailored built-in the address asks for, made again here from
   * the template and the rider's choices — with the rider's own threshold
   * heart rate, as the tailor pane made it — as a record held in memory. It
   * is offered beside the saved workouts and started through the same
   * `onStart` below; nothing writes it to the workouts store.
   */
  const ride = useMemo(() => builtInRideFromQuery(query), [query]);
  // #3746: whether the app chose the address's starting point, read from the
  // history entry it made — never from the address, which any link can hold.
  // The entry is marked before its `hashchange` reaches the router, so it is
  // read here with the query it came with.
  const startingPointFrom = useMemo(
    () => (ride === undefined ? 'link' : startingPointBy(ride, globalThis.history.state)),
    [ride],
  );
  // #3667: or the saved workout the address names. Never both: one key, two prefixes.
  const savedId = useMemo(() => savedRideFromQuery(query), [query]);
  const savedOffer = useSavedRide(workouts, savedId);
  const builtInOffer = useMemo(
    () =>
      ride === undefined
        ? undefined
        : // #3714, the owner's ruling of 2026-12-04: a link's starting point
          // is checked against the rider's own threshold, so until that has
          // been read the address offers nothing and refuses nothing. Before
          // the read, `thresholdPower` is `undefined` and the 200 W ceiling
          // for a rider with none would let a 150 W rider be offered 190 W.
          ride.from !== undefined && !own.read
          ? undefined
          : offeredWorkout(
              ride,
              workouts?.athleteId ?? analysis?.athleteId ?? LOCAL_ATHLETE,
              own.heartRate,
              Date.now() / 1000,
              // #3682: the ceiling on a link's starting point is the rider's own.
              // #3746: and a threshold that could not be read refuses one.
              own.failed ? THRESHOLD_UNREADABLE : thresholdPower,
              startingPointFrom,
            ),
    [
      ride,
      workouts,
      analysis,
      own.heartRate,
      own.read,
      own.failed,
      thresholdPower,
      startingPointFrom,
    ],
  );
  const offered = builtInOffer ?? savedOffer;
  /** What the address asks for, built-in or saved, or `undefined` for none. */
  const asked = ride ?? savedId;
  /** The address's answer, or `undefined` while it is read. */
  const answer = offered?.status;
  /*
   * The owner's tablet check of 2026-12-02: *"When going into a workout not
   * sure why I see my previous ride."* Opening the Ride screen with a workout
   * in its address puts a stopped ride away, as *Start a new ride* does, so
   * the screen is about the workout — its steps, where it starts, the
   * trainer — and not the last ride's banner and result card. The ride is
   * saved already; nothing is written to the trainer (`startNewRide`).
   *
   * ⚠️ `startNewRide` refuses all but a stopped ride `canStartNewRide`
   * allows: a ride in progress is left alone, and a save that failed or is
   * still going stays on the screen, because there the recorder is the only
   * copy.
   *
   * ⚠️ Only for a workout that IS offered (#4663). An address that names no
   * saved workout, or asks a built-in for what it cannot be, leaves the card
   * alone: there is no workout for the screen to be about, and the ride just
   * saved would go for a warning. So this waits for the address's answer, and
   * takes the FIRST one ({@link putAwayFor}): a threshold set from the card's own
   * offer can turn a refused built-in into an offered one, and must not take
   * the card from under the rider.
   *
   * It runs each time the screen mounts with a workout in its address, and
   * two saved rides are left where they are, because neither is "the previous
   * ride" (#3626's review and the owner's ruling of 2026-12-02):
   * - **one ridden on a screen opened for a workout** ({@link riddenForWorkout}):
   *   *Open this ride* and then Back comes to the same address, and the card
   *   of the workout just ridden there stays;
   * - **one whose threshold estimate is not answered yet**
   *   (`RideSnapshot.thresholdOffer`): the card and its offer stay until the
   *   rider answers it or presses *Done*.
   */
  useEffect(() => {
    if (rideInProgress(snapshot.phase)) {
      if (asked === undefined) riddenForWorkout.delete(controller);
      // ⚠️ Only while the workout is offered (#4663), and never unmarked by a
      // later answer: a sync can take the workout away during its own ride.
      else if (answer === 'offered') riddenForWorkout.set(controller, 'recording');
    } else if (snapshot.savedRide !== undefined) {
      if (riddenForWorkout.get(controller) === 'recording') {
        riddenForWorkout.set(controller, snapshot.savedRide.activityId);
      }
    } else if (!snapshot.stopping) {
      // #3626's re-review: idle, or stopped with nothing saved (discarded,
      // empty, failed). A mark left here would be handed to the next ride
      // saved anywhere — a game ride, say — and keep ITS card on opening.
      riddenForWorkout.delete(controller);
    }
  }, [controller, asked, answer, snapshot.phase, snapshot.savedRide, snapshot.stopping]);
  const putAwayFor = useRef<typeof asked>(undefined);
  useEffect(() => {
    if (asked === undefined) putAwayFor.current = undefined;
    if (asked === undefined || answer === undefined || putAwayFor.current === asked) return;
    putAwayFor.current = asked;
    if (answer !== 'offered') return;
    const now = controller.getSnapshot();
    const saved = now.savedRide?.activityId;
    if (
      saved !== undefined &&
      (riddenForWorkout.get(controller) === saved ||
        (now.thresholdOffer?.activityId === saved && !now.thresholdOffer.answered))
    ) {
      return;
    }
    void controller.startNewRide();
  }, [controller, asked, answer]);
  /*
   * The owner's ruling of 2026-12-02 on #3626: a workout's *Ride* pressed
   * over a saved ride whose threshold estimate is unanswered starts a new
   * recording, and the offer comes with it — drawn beside the new ride,
   * after its readings, until it is answered. Answered HERE, its answer stays
   * on this screen; answered under the card before the press, or on a screen
   * since left, it is not drawn again. *Not now* (#3626's re-review) counts
   * as an answer and takes the section away at once: it outlives every new
   * ride otherwise, and the card's *Done* has gone with the card.
   */
  const [offerAnsweredHere, setOfferAnsweredHere] = useState<string | undefined>(undefined);
  const carriedOffer = snapshot.thresholdOffer;
  const offerBeside =
    carriedOffer !== undefined &&
    carriedOffer.activityId !== snapshot.savedRide?.activityId &&
    (!carriedOffer.answered || offerAnsweredHere === carriedOffer.activityId)
      ? carriedOffer
      : undefined;
  /** Where *Not now* hands focus, in reading order (#3626's re-review). */
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  const trainerHeading = useRef<HTMLHeadingElement>(null);
  /** The saved ride whose card is up, for its own offer's answer. */
  const cardRide = snapshot.savedRide;
  const sideCamera = useSideCamera(sidePairing);
  // D4, #3837: a workout loaded and not finished — the screen is the
  // workout's, so Lap, Zoom, Sensors and manual ERG are put away, and the
  // safety notice stands. The graph below stays past it, until the workout is
  // unloaded (#3669).
  const workoutRuns = snapshot.workout !== undefined && snapshot.workout.status !== 'finished';
  // The owner's ruling of 2026-12-15: the notice only while the workout HAS
  // the trainer — hidden while control is lost or the link is being got back
  // (#2669), so it never claims a control the workout does not have.
  const noticeStands = workoutInControl(snapshot.trainer, snapshot.workout);
  // #655: which of two voices answers a held *Set* — the ERG form's, or the
  // ride's one region. ⚠️ Read ONCE, here, and the same object handed to
  // both (#740): until then `RideAnnouncer` read it again for itself, and the
  // two agreed only because both read this device's storage in one mount pass.
  const [announcements] = useState(() => readAnnouncementPreference(deviceStorage()));
  // #1433: which readings, in which order, and whether the zoom is on — the
  // rider's choice on Settings, read once here; the zoom is pressed here.
  const [readings, setReadings] = useState(() => readRideReadings(deviceStorage()));
  const units = useUnits();
  // #1318: the lap taken by hand that ended last, while the ride it was taken
  // on is in progress — shown below, and said once by the ride's one region.
  const lastLap = rideInProgress(snapshot.phase) ? snapshot.manualLap.last : undefined;
  const lapSummary =
    lastLap === undefined ? undefined : manualLapSummary(lastLap.number, lastLap.lap, units);
  // #1432: the touch lock covers the whole screen — all three groups — and
  // only while a ride is in progress; `design/touch-lock.ts` says what it
  // stops and what it never does. The state is the controller's, above the
  // router, so it is still on when the rider comes back to this screen.
  const screen = useRef<HTMLDivElement>(null);
  const touchLocked = snapshot.touchLocked && rideInProgress(snapshot.phase);
  useTouchLock(screen, touchLocked);
  const touchLockHelp = useId();
  // #1433: the zoom — the rider's top two readings, larger, or every reading
  // they chose. Only where there are readings to zoom; `RideControls` places
  // it beside *Start recording* and beside Pause and Stop, and not on a
  // stopped ride, whose screen is its result rather than live numbers. Kept
  // on the device for the next ride, like the choice it zooms; a device that
  // will not keep it still zooms this screen.
  // D4, #3837: not while a workout runs.
  const zoom =
    snapshot.sensors.length === 0 || workoutRuns ? undefined : (
      <Button
        variant="toggle"
        pressed={readings.zoomed}
        size="ride"
        className="oyl-ride__zoom"
        onClick={() => {
          const next = { ...readings, zoomed: !readings.zoomed };
          setReadings(next);
          writeRideReadings(deviceStorage(), next);
        }}
      >
        {RIDE_ZOOM_LABEL}
      </Button>
    );

  // D4, #3836: a workout loaded on the idle screen — its card's *Start* is the
  // screen's one primary, and *Start recording* goes under *More options*.
  // The one answer `WorkoutPanel` draws the card from (`readyToRide`).
  const workoutReady =
    snapshot.phase === 'idle' &&
    readyToRide(snapshot.trainer, snapshot.workout, offered, thresholdPower) !== undefined;

  /*
   * #4663: why the address's saved workout is not here, FIRST in the Live
   * group. In the trainer group it began at y 830 on a phone with nothing
   * paired, under the tab bar, so a rider who pressed *Ride it* was told
   * nothing. Only with no ride in progress, so it never sits above *Pause* and
   * *Stop* (#692); mid-ride `WorkoutPanel` says it. A list that could not be
   * read is said here only where the panel draws no chooser, which says it.
   */
  const notHere = rideInProgress(snapshot.phase)
    ? undefined
    : offered?.status === 'missing'
      ? NOT_AMONG_SAVED
      : offered?.status === 'unread' && !snapshot.trainer.controllable
        ? SAVED_NOT_READ
        : undefined;

  // ⚠️ On mount, because #212's whole point is that a rider who lost a tab is
  // *told* — the recording was always on the device and nothing looked for it.
  useEffect(() => {
    void controller.refreshRecoverable();
  }, [controller]);

  return (
    // ⚠️ **Three groups, laid out by `theme.css` §`.oyl-ride` — #422.** This was
    // one flat column under a prose reading measure, and on the owner's tablet
    // in landscape it was cut off at the ride controls: `WorkoutPanel` was
    // below the fold, so structured workouts were invisible. A rider who set
    // out to test whether ERG releases cleanly (#372) started a plain recording
    // instead, and the wire showed Request Control, 103 seconds of nothing, and
    // Stop. The groups are what let a wide screen put the trainer BESIDE the
    // live metrics instead of under them; `browser/rideview.browser.spec.ts`
    // measures that every control in all three is on screen with no scrolling.
    //
    // The ORDER in the document is unchanged — live, trainer, sensors — so a
    // screen reader and the tab key meet everything in the order they did.
    //
    // #4589: `data-oyl-workout` while a workout is loaded, FINISHED or not, so
    // that the tablet layout it brings (`theme.css` §"A WORKOUT ON A LANDSCAPE
    // TABLET") goes on a rider's press and never by itself when the last block
    // runs out: *Pause* and *Stop* would jump under a rider's hand.
    <div
      className="oyl-ride"
      ref={screen}
      data-oyl-workout={snapshot.workout === undefined ? undefined : ''}
    >
      <div className="oyl-ride__group oyl-ride__group--live">
        <div className="oyl-ride__heading">
          <h2>Live</h2>
          {snapshot.keepAliveFailed && rideInProgress(snapshot.phase) ? (
            // #647: the platform would not keep this ride alive, so it may be
            // stopped with the screen off. BESIDE the heading rather than under
            // Pause / Stop — #693's review measured the notice there ending
            // 15.7 px above the fold on the owner's tablet in the shell and
            // 3.7 px at 1024×720, and above them it put Pause under the fold;
            // `theme.css` §`.oyl-ride__heading` has the table. Never put away:
            // it is a safety sentence (the owner's ruling on #654's
            // re-review), so it is the whole message and there is no
            // disclosure. Not `live`: the ride's one region says it
            // (`RideAnnouncer.tsx`). Gone the moment a later ask succeeds.
            <StatusMessage tone="warning" label={KEEP_SCREEN_ON_LABEL} kept>
              {RIDE_MAY_STOP_WITH_SCREEN_OFF}
            </StatusMessage>
          ) : null}
          {noticeStands ? (
            // D4, #3837: the safety notice, for as long as the workout runs —
            // its cool-down and a test's effort included. BESIDE the heading,
            // as #647's is, and one line there: under Pause / Stop it put the
            // running workout's graph 57 px under the fold on the landscape
            // tablet in the shell (`rideview.browser.spec.ts` §"#1307"). It
            // comes and goes with the workout, as Pause and Stop's own row
            // does when a workout is started from the idle screen. Kept: a
            // safety sentence is never tucked (#666). Not `live`: the ride's
            // one region says it, once, as the workout starts
            // (`RideAnnouncer.tsx`, `workout-control`).
            <StatusMessage tone="info" label={WORKOUT_CONTROL_LABEL} kept>
              <span data-oyl-workout-control="">{WORKOUT_CONTROL_TEXT}</span>
            </StatusMessage>
          ) : null}
        </div>
        {notHere === undefined ? null : <StatusMessage tone="warning">{notHere}</StatusMessage>}
        {/*
          ⚠️ **The controls come FIRST — before the metrics since #692, and
          before the clock since #436's review.** A reviewer who remembers
          *Pause* / *Stop* under the four metric cards is reading the old file.

          The rule is one sentence: nothing whose height changes during a ride
          sits above a ride control in its column. The clock is one line on a
          wide column and two on a narrow one (#436). A standing notice is
          three to five lines: #526's *No notification* stood ABOVE *Pause* and
          put it 77.9 px under the fold on the owner's tablet in the Android
          shell; #551's side camera and a storage notice stood after the clock,
          where *Stop side camera* and *Device full* themselves ran 150 px and
          164 px under that fold, and upright each came off the workout's
          *Ride*. Now the metric cards are what a notice moves — readings, not
          controls. With any one notice they are still on the screen in the
          pinned Chromium (2.1 px above that fold at the least, on a Mac, and
          −22.7 px on the CI runner's fonts until #671's header — +1.3 px
          since; #740 holds their FIRST row to the 50 px floor); with
          every notice this screen can stand at once they are not, and neither
          is the last notice. `rideview.browser.spec.ts` §"#692" publishes both,
          and `theme.css` §`.oyl-ride` has the table.

          The side camera comes straight after the controls because it is one:
          *Stop side camera*. The notices come after it, then the numbers.
          Nothing focusable changed its order relative to anything else
          focusable, so the tab order is what it was; a screen reader now meets
          Pause / Stop before the numbers, as it met the keep-the-screen-on
          notice before them since #647.
        */}
        <RideControls
          // #2307: a threshold test's estimate, under the result card.
          thresholdOffer={
            cardRide?.thresholdTest === undefined ? undefined : (
              <ThresholdOffer
                key={cardRide.activityId}
                offer={cardRide.thresholdTest}
                current={thresholdPower}
                analysis={analysis}
                onAccepted={() => {
                  setThresholdVersion((version) => version + 1);
                }}
                onAnswered={() => {
                  controller.noteThresholdOfferAnswered(cardRide.activityId);
                }}
              />
            )
          }
          // D3, #3835: a test with no estimate brings the screen's one primary;
          // D2, #3834: so does an estimate, until it is answered.
          offerLeads={offerLeads(cardRide, snapshot.thresholdOffer, analysis)}
          sendRide={sendRide}
          controller={controller}
          snapshot={snapshot}
          zoom={zoom}
          touchLockHelp={touchLocked ? touchLockHelp : undefined}
          workoutReady={workoutReady}
          workoutRuns={workoutRuns}
        />
        <SideCameraOnRide state={sideCamera.state} onStop={sideCamera.stop} />

        {touchLocked ? (
          // #1432: AFTER every ride control, for #692's rule — nothing whose
          // height changes during a ride sits above one. Not `live`: the
          // control's own `aria-pressed` is what a screen reader hears change,
          // and this is the sentence it is described by.
          <StatusMessage tone="info" label={TOUCH_LOCK_ON_LABEL} id={touchLockHelp}>
            {TOUCH_LOCK_ON_TEXT}
          </StatusMessage>
        ) : null}
        {snapshot.notificationNotice !== undefined && rideInProgress(snapshot.phase) ? (
          // #526: set once, on the ride where the rider refused the permission,
          // and it stands for the rest of that ride. ⚠️ AFTER every ride
          // control since #692 — the side camera's *Stop side camera* too —
          // and a reviewer who remembers it above *Pause*, inside
          // `RideControls`, is reading the old file: there, on the owner's
          // tablet in the Android shell, its 156 px put *Pause* / *Stop*
          // 77.9 px UNDER the fold — the controls that end a recording, off
          // the screen, on the one platform that shows this sentence.
          // `rideInProgress` is the branch of `RideControls` it rendered in.
          <StatusMessage tone="info" label="No notification" live kept>
            {snapshot.notificationNotice}
          </StatusMessage>
        ) : null}
        <StorageNotice snapshot={snapshot} />
        {lapSummary === undefined || lastLap === undefined ? null : (
          // #1318: the lap just taken, until the next — AFTER every ride
          // control, for #692's rule (nothing whose height changes during a
          // ride sits above one). Said by the ride's one region with
          // announcements on; with them off this notice is itself the status
          // message, so the lap is said once either way (#1312's rule for the
          // HUD). Keyed on the lap, so each is a new message.
          <StatusMessage
            key={lastLap.number}
            tone="info"
            label={lapSummary.label}
            live={!announcements.enabled}
          >
            {lapSummary.text}
          </StatusMessage>
        )}
        {snapshot.sensors.length === 0 ? (
          <NoSensorsBanner />
        ) : (
          <MetricGrid
            metrics={shownReadings(snapshot.metrics, readings)}
            zoomed={readings.zoomed}
          />
        )}
        <RideClock snapshot={snapshot} />
        {offerBeside === undefined ? null : (
          <ThresholdOffer
            key={offerBeside.activityId}
            offer={offerBeside.offer}
            current={thresholdPower}
            analysis={analysis}
            onAccepted={() => {
              setThresholdVersion((version) => version + 1);
            }}
            onAnswered={() => {
              setOfferAnsweredHere(offerBeside.activityId);
              controller.noteThresholdOfferAnswered(offerBeside.activityId);
            }}
            // D2, #3834: beside a new ride *Stop* is the primary, so Set is not.
            primary={false}
            onNotNow={() => {
              // #3626's re-review, WCAG 2.2 SC 2.4.3: the section goes with
              // focus in it, so focus moves first to the next heading in
              // reading order that is not a control — the recovery offer's,
              // where it is on the screen, else the trainer group's. Never
              // Pause or Stop: a press landing there ends or pauses a ride.
              (recoveryHeading.current ?? trainerHeading.current)?.focus();
              controller.noteThresholdOfferAnswered(offerBeside.activityId);
            }}
          />
        )}
        {rideInProgress(snapshot.phase) ? null : (
          // D4, #3837: never mid-ride. A ride left on this device is offered
          // before a ride and after one, never over the one being ridden.
          <RecoveryOffer controller={controller} snapshot={snapshot} headingRef={recoveryHeading} />
        )}
      </div>

      <div className="oyl-ride__group oyl-ride__group--trainer">
        {/* Focusable by script only (#3626): where *Not now* hands focus. */}
        <h2 ref={trainerHeading} tabIndex={-1}>
          Trainer
        </h2>
        <TrainerPanel
          trainer={snapshot.trainer}
          onRequestControl={() => {
            void controller.requestTrainerControl();
          }}
          onSetTargetPower={(target: Watts) => {
            void controller.setTargetPower(target);
          }}
          onClearTarget={() => {
            void controller.clearTargetPower();
          }}
          // #605: while a workout is loaded it owns the target, finished or not
          // — `controller.ts` §`setTargetPower` refuses on exactly this.
          workoutOwnsTarget={snapshot.workout !== undefined}
          // #655: which voice answers a held *Set* — the form's, or the
          // ride's one region. Read where `RideAnnouncer` reads it.
          announcementsOn={announcements.enabled}
          // #3832: a test's release, said in the target sentence's place —
          // the screen's one sentence about the trainer after the effort.
          testOver={snapshot.workout?.test?.over}
          // #3968: a free stretch's confirmed flat road, said as one rather
          // than as "may still be holding N W".
          flatRoad={snapshot.workout?.flatRoad === true}
        />
        <WorkoutPanel
          trainer={snapshot.trainer}
          workout={snapshot.workout}
          // #400: the live power, or nothing — a stale or unpaired meter is
          // `undefined`, which silences the tone rather than sounding a floor.
          power={livePower(snapshot)}
          port={workouts}
          thresholdPower={thresholdPower}
          // #2306: a tailored built-in from the Workouts screen, or its refusal.
          // #4663: or `undefined` where the Live group has said why it is not here.
          offered={notHere === undefined ? offered : undefined}
          // #551: the ride's one region says the side camera's link going.
          sideCamera={sideCamera.state}
          // #647: …and, once, that the ride may stop if the screen goes off.
          keepAliveFailed={snapshot.keepAliveFailed}
          // #740: the choice read above, so the region and the ERG form agree.
          announcementPreference={announcements}
          // #1244: re-plans are offered only where one could happen — an
          // instance signed in to, and the rider's OWN two thresholds (H1).
          replansAvailable={
            controller.replansAvailable() &&
            thresholdPower !== undefined &&
            own.heartRate !== undefined
          }
          onKeepPlan={() => {
            controller.keepThePlan();
          }}
          // #1318: the lap taken by hand that ended last, for the ride's one region.
          lap={
            lastLap === undefined || lapSummary === undefined
              ? undefined
              : { number: lastLap.number, sentence: lapSummary.sentence }
          }
          // #1244's review: the mid-workout off control, and the switch going
          // back to off whenever a ride starts or ends.
          onReplansOff={() => {
            controller.switchReplansOff();
          }}
          // #3619: the rider's ERG switch, while the workout offers it.
          onErgSwitch={(on) => {
            controller.setWorkoutErg(on);
          }}
          rideInProgress={rideInProgress(snapshot.phase)}
          // D4, #3836: the idle screen draws a loaded workout as its card.
          idle={snapshot.phase === 'idle'}
          onStart={async (record, choices) => {
            // #3682: a threshold test the address offers with a starting point
            // is ridden against it — the one number the rider was shown and
            // chose — and every other workout against their own threshold.
            const fromStartingPoint =
              choices.against === 'starting-point' &&
              offered?.status === 'offered' &&
              record === offered.record;
            const against = fromStartingPoint ? offered.startingPoint : thresholdPower;
            // ⚠️ Guarded rather than defaulted. The panel does not render a Start
            // control without a number to ride against, so this is unreachable
            // through the UI — and a `?? watts(0)` here would make every target
            // in the workout zero watts, which is a silent wrong number reaching
            // a trainer rather than a refusal a rider can see.
            if (against === undefined) {
              return;
            }
            // #3616: the rider's ONE press — asks the trainer for control when
            // it is not held, starts the recording, then the workout.
            // #1240: a heart-rate hold runs only on the rider's OWN two
            // thresholds (ADR 0048 H1). Without their own threshold heart
            // rate there is no context, and every hold block rides steady.
            await controller.rideWorkout(
              record,
              against,
              // #3682: no hold runs against a starting point (ADR 0048 H1).
              own.heartRate === undefined || fromStartingPoint
                ? undefined
                : {
                    thresholdHeartRate: own.heartRate,
                    assumed: { power: false, heartRate: false },
                  },
              // #1244: the per-ride switch, off unless the rider turned it on.
              // #3682: a starting point says so, and takes no re-plan.
              fromStartingPoint
                ? { ...choices, replans: false, against: 'starting-point' }
                : choices,
            );
          }}
          // D1, #3833: *Keep riding without the workout*, under More.
          onEnd={() => {
            controller.endWorkout();
          }}
          // D1, #3833: the one end action — *End workout and save*, and a
          // test's *Finish and save ride*. A save that fails says so on the
          // stopped screen (`saveState`), as *Save ride*'s does.
          onEndAndSave={() => {
            controller.finishAndSave().catch(() => undefined);
          }}
          // D1: *Discard ride* on a test's cool-down screen opens the ride's
          // own discard question, whose second press is the one that deletes.
          onDiscard={() => {
            controller.armStop();
            controller.armDiscard();
          }}
          endAsked={snapshot.stopArmed}
          touchLocked={touchLocked}
          // #3677: *Stop the test* in a threshold test's effort.
          onFinishTestEffort={() => {
            controller.finishTestEffort();
          }}
          // #3682: end the workout, then offer the same test lower. The
          // address is the state (`workouts/built-in-ride.ts`), so the offer
          // is a new address; nothing is started. #3746: the app's own
          // starting point, which the link ceiling does not hold back.
          onStartAgainLower={
            ride === undefined
              ? undefined
              : (lower) => {
                  controller.endWorkout();
                  rideFromAppStartingPoint(ride.template, ride.draft, lower);
                }
          }
        />
      </div>

      {/*
        #1307: the running workout as a picture — the plan, where the rider is
        in it, and the last few minutes. A group of its own, AFTER the trainer
        group in the document: every control and every sentence of the workout
        comes first (#605's order: press, wrong, read), and the picture is
        read after the sentences it repeats. It holds no control, so it adds
        nothing to the tab order.

        ⚠️ Where it is DRAWN is `theme.css` §"THE WORKOUT'S GRAPH ON THE RIDE
        SCREEN": on a landscape tablet under the readings on the left, where
        it is on screen without scrolling (the owner's ruling on #1307 — at
        the foot of the trainer column a notice pushed it under the fold);
        upright, under the trainer group in its column. Shown while a workout
        is loaded; ridden to its end it stays, as the whole plan ridden (#3669).
      */}
      {snapshot.workout !== undefined ? (
        <div className="oyl-ride__group oyl-ride__group--graph">
          <WorkoutGraph workout={snapshot.workout} />
        </div>
      ) : null}

      {workoutRuns ? null : (
        // D4, #3837: put away while a workout runs; back when it ends.
        <div className="oyl-ride__group oyl-ride__group--sensors">
          <h2>Sensors</h2>
          <ConnectedSensors snapshot={snapshot} />
        </div>
      )}

      {snapshot.sensors.length === 0 && snapshot.phase === 'idle' ? <OtherRides /> : null}
    </div>
  );
}

/**
 * The rides this device is still holding — #212.
 *
 * ⚠️ **Renders nothing when there is nothing**, which is the normal case and
 * the reason this is a section rather than a permanent panel: a heading that
 * says "no interrupted rides" on every visit trains a rider to stop reading the
 * one place that will ever matter to them.
 *
 * The two kinds are offered different controls — `recording/recovery.ts` says
 * why a ride the rider already stopped is not offered "continue".
 */
/**
 * What one leftover recording is, in a sentence.
 *
 * ⚠️ **The third case is the one review found missing.** A finished ride whose
 * checkpoint survived because the *delete* failed is already in the athlete's
 * activities; calling it "could not be saved" and offering Save writes a
 * duplicate. It is offered discard alone, and the wording says the ride is
 * safe so a rider is not talked into rescuing something that needs no rescue.
 */
function offerText(ride: RecoverableRide): string {
  const pauses = ride.damaged.includes('pauses') && !ride.alreadySaved ? ` ${PAUSES_LOST}` : '';
  return `${kindText(ride)}${pauses}`;
}

/**
 * #1325: said before the rider saves a ride whose pause list did not read,
 * because the save counts every pause it had as riding.
 */
const PAUSES_LOST =
  'Its pauses could not be read, so saving it counts them as riding: its moving time will be its elapsed time.';

function kindText(ride: RecoverableRide): string {
  if (ride.damaged.includes('state') && !ride.alreadySaved) {
    // #1325: read as stopped, so not "finished" — nothing says it was.
    return `A ride, up to ${ride.spanned} long, that cannot be continued: whether it was finished could not be read.`;
  }
  if (ride.kind === 'interrupted') {
    return `An interrupted ride, up to ${ride.spanned} long.`;
  }
  if (ride.kind === 'already-saved') {
    return `A finished ride, up to ${ride.spanned} long. It is already in your activities — this is the working copy, and discarding it changes nothing about the ride.`;
  }
  return `A finished ride, up to ${ride.spanned} long, that could not be saved.`;
}

/** The ids a recovered ride's controls are described by — #1419. */
function rideDescription(describedBy: string, index: number): string {
  return `${describedBy}-ride-${String(index)} ${describedBy}-ride-${String(index)}-of`;
}

/** What a Discard press is about to throw away — #1431. */
interface Discarding {
  readonly id: RecordingSessionId;
  /** `ride`: kept in Recently deleted. `copy`: the ride is in the library. `unreadable`: gone for good. */
  readonly kind: 'ride' | 'copy' | 'unreadable';
}

/** What each discard does, said inside its confirmation — #1431. */
export const DISCARD_EXPLAINED: Readonly<Record<Discarding['kind'], string>> = {
  ride: 'It moves to Recently deleted, at the foot of your Activities, where you can bring it back for 30 days. After that it is removed from this device for good.',
  copy: 'The ride is already in your activities and stays there. Only this working copy is removed.',
  unreadable:
    'It cannot be read, so it cannot be kept anywhere: discarding it removes it from this device for good.',
};

/** Said inside the confirmation when a discard did not go through — #1431. */
export const DISCARD_FAILED_TEXT =
  'It could not be discarded, and it is still on this device. Try again, or keep it.';

function RecoveryOffer({
  controller,
  snapshot,
  headingRef,
}: {
  readonly controller: RideController;
  readonly snapshot: RideSnapshot;
  /** #3626: the heading, for *Not now* above it to hand focus to. */
  readonly headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
}): JSX.Element | null {
  // #1419: every row's controls share one accessible name ("Discard this
  // ride"), so each is DESCRIBED by its own row — its sentence, and where it
  // stands in its list — and a screen reader can tell them apart. The visible
  // text is unchanged; the position is the hidden half.
  const describedBy = useId();
  const headingId = useId();
  /**
   * The discard a press asked about, while its confirmation is open — #1431:
   * Discard is small and confirmed, and Save is the easy target.
   */
  const [discarding, setDiscarding] = useState<Discarding | undefined>(undefined);
  /** Set when a discard went through, so focus does not go back to a row that is gone. */
  const discarded = useRef(false);
  const confirmation = (
    <ConfirmDialog
      open={discarding !== undefined}
      onOpenChange={(open) => {
        if (!open) setDiscarding(undefined);
      }}
      title={discarding?.kind === 'unreadable' ? 'Discard this recording?' : 'Discard this ride?'}
      confirmLabel={
        discarding?.kind === 'unreadable' ? 'Discard the recording' : 'Discard the ride'
      }
      cancelLabel={discarding?.kind === 'unreadable' ? 'Keep the recording' : 'Keep the ride'}
      onConfirm={async () => {
        if (discarding === undefined) return;
        const gone = await controller.discardRecovered(discarding.id);
        if (!gone) throw new Error('not discarded');
        discarded.current = true;
      }}
      failureText={DISCARD_FAILED_TEXT}
      onClosed={() => {
        if (!discarded.current) return false;
        discarded.current = false;
        const heading = document.getElementById(headingId);
        heading?.focus();
        return heading !== null;
      }}
    >
      <p>{discarding === undefined ? '' : DISCARD_EXPLAINED[discarding.kind]}</p>
    </ConfirmDialog>
  );
  if (snapshot.recoverable.length === 0 && snapshot.unreadableRecordings.length === 0) {
    // The dialog outlives the last row, so a discard that emptied the list can close.
    return confirmation;
  }
  const rides = snapshot.recoverable.length;
  const unreadable = snapshot.unreadableRecordings.length;
  return (
    <section>
      {/* D4, #3837: the notice is one line, its heading; each ride says what it is. */}
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>
        Rides still on this device
      </h3>
      <ul>
        {snapshot.recoverable.map((ride, index) => (
          <li key={ride.id}>
            <p id={`${describedBy}-ride-${String(index)}`}>{offerText(ride)}</p>
            <span id={`${describedBy}-ride-${String(index)}-of`} hidden>
              {`Ride ${String(index + 1)} of ${String(rides)}.`}
            </span>
            {ride.canContinue ? (
              <Button
                variant="secondary"
                describedBy={rideDescription(describedBy, index)}
                onClick={() => {
                  void controller.continueRecovered(ride.id);
                }}
              >
                Continue this ride
              </Button>
            ) : null}
            {ride.alreadySaved ? null : (
              <Button
                variant="secondary"
                describedBy={rideDescription(describedBy, index)}
                onClick={() => {
                  void controller.saveRecovered(ride.id);
                }}
              >
                Save this ride
              </Button>
            )}
            {/* #1431: tertiary and confirmed — the easy target is Save. */}
            <Button
              variant="tertiary"
              describedBy={rideDescription(describedBy, index)}
              onClick={() => {
                setDiscarding({ id: ride.id, kind: ride.alreadySaved ? 'copy' : 'ride' });
              }}
            >
              Discard this ride
            </Button>
          </li>
        ))}
        {/* #1325: on the device and in no other list, so said, and discardable. */}
        {snapshot.unreadableRecordings.map((id, index) => (
          <li key={`unreadable-${typeof id}-${String(id)}`}>
            <p id={`${describedBy}-unreadable-${String(index)}`}>
              A recording that cannot be read, so it cannot be continued or saved.
            </p>
            <span id={`${describedBy}-unreadable-${String(index)}-of`} hidden>
              {`Recording ${String(index + 1)} of ${String(unreadable)}.`}
            </span>
            <Button
              variant="tertiary"
              describedBy={`${describedBy}-unreadable-${String(index)} ${describedBy}-unreadable-${String(index)}-of`}
              onClick={() => {
                setDiscarding({ id, kind: 'unreadable' });
              }}
            >
              Discard this recording
            </Button>
          </li>
        ))}
      </ul>
      {confirmation}
    </section>
  );
}

/**
 * Whether the result card's threshold offer holds the screen's one primary,
 * so the card's *Done* steps down (#668): a test with no estimate, whose way
 * on leads (D3, #3835), and an estimate not yet answered, whose *Set my
 * threshold to N W* leads (D2, #3834). Once it is answered, or where this
 * browser has no store to write it to, *Set* is not drawn and *Done* leads.
 */
function offerLeads(
  card: SavedRide | undefined,
  offer: OpenThresholdOffer | undefined,
  analysis: AnalysisPort | undefined,
): boolean {
  const test = card?.thresholdTest;
  if (card === undefined || test === undefined) return false;
  if (test.estimate.kind === 'refused') return true;
  return analysis !== undefined && offer?.activityId === card.activityId && !offer.answered;
}

/** #1432: what the ride screen says while its touch lock is on. ⚠️ Draft wording for the owner. */
export const TOUCH_LOCK_ON_LABEL = 'Locked';
export const TOUCH_LOCK_ON_TEXT =
  'Taps on this screen do nothing. Hold Lock for a second to unlock. End ERG still works, and End workout and save releases the trainer without saving the ride until you unlock.';

function RideControls({
  controller,
  snapshot,
  zoom,
  touchLockHelp,
  thresholdOffer,
  offerLeads = false,
  sendRide,
  workoutReady = false,
  workoutRuns = false,
}: {
  readonly controller: RideController;
  readonly snapshot: RideSnapshot;
  /**
   * D4, #3836: a workout is loaded and ready to ride, so its card's *Start*
   * is the screen's one primary and *Start recording* is under
   * {@link MORE_OPTIONS}.
   */
  readonly workoutReady?: boolean | undefined;
  /** D4, #3837: a workout runs, so *Lap* is put away. Pause and Stop are not. */
  readonly workoutRuns?: boolean | undefined;
  /**
   * #2307: a threshold test's estimate and its two answers, drawn under the
   * result card, which it belongs to and goes with.
   */
  readonly thresholdOffer?: JSX.Element | undefined;
  /**
   * D3, #3835: the offer is a test that made no estimate, whose way on is the
   * screen's one primary, so the card's *Done* is drawn secondary (#668).
   */
  readonly offerLeads?: boolean | undefined;
  /** *Send to Strava* on the saved ride's card (#5064). */
  readonly sendRide?: SendRidePort | undefined;
  /**
   * #1433: the zoom, set at the END of the row the ride's own controls stand
   * in — beside them where the row has room, which on a landscape tablet it
   * has, so it costs the screen no height there, and on a line of its own
   * under them on a phone. ⚠️ A SIBLING of `.oyl-ride__actions`, not in it:
   * that row is Lap, Pause and Stop and nothing else (#1430).
   */
  readonly zoom: JSX.Element | undefined;
  /** #1432: the id of the sentence that describes the touch lock while it is on. */
  readonly touchLockHelp: string | undefined;
}): JSX.Element {
  // #548, WCAG 2.2 SC 2.4.3: pressing *Start a new ride* unmounts it, and
  // without somewhere to go focus falls to `<body>` — a keyboard or TalkBack
  // rider loses their place on the screen they are about to ride from. It is
  // handed to *Start recording*, the control that replaces it, once the idle
  // screen has actually rendered, whichever of the render and the controller's
  // answer lands first.
  const startRecording = useRef<HTMLButtonElement>(null);
  const focusStartWhenIdle = useRef(false);
  // #1042: the control the result card's *Done* hands focus to. Whether the
  // card is put away, and whether it has spoken, are the CONTROLLER's — it is
  // above the router and this screen is not (#1049's review).
  const startNewRide = useRef<HTMLButtonElement>(null);
  // A press the controller refused. Unreachable from the button while the rule
  // it renders under is the controller's own, and said anyway: a control that
  // does nothing when pressed reads as a broken one.
  const [newRideRefused, setNewRideRefused] = useState(false);
  // A refusal describes the moment it happened; once the ride's state moves
  // on (the save lands, a new ride starts) it is stale and must not sit beside
  // "Saved" (#565's second review).
  useEffect(() => {
    setNewRideRefused(false);
  }, [snapshot.phase, snapshot.saveState, snapshot.stopping]);
  useEffect(() => {
    if (snapshot.phase === 'idle' && focusStartWhenIdle.current) {
      focusStartWhenIdle.current = false;
      startRecording.current?.focus();
    }
  }, [snapshot.phase]);
  // #1430, WCAG 2.2 SC 2.4.3: *Stop* and the question replace each other,
  // so each press unmounts the control it was made on. Focus goes to the
  // control that replaced it: *Keep riding* after *Stop* — the answer that
  // does NOT end the ride, so a key held down or pressed twice cannot carry a
  // keyboard rider through the question (`EndRideQuestion`'s `focusOnOpen`) —
  // and *Stop* again after *Keep riding*. Only after a press on this screen: a
  // screen mounted with the question already open leaves focus where it is.
  const stopButton = useRef<HTMLButtonElement>(null);
  const focusAfterStopChange = useRef(false);
  const [askedHere, setAskedHere] = useState(false);
  useEffect(() => {
    if (!focusAfterStopChange.current) {
      return;
    }
    focusAfterStopChange.current = false;
    if (!snapshot.stopArmed) {
      stopButton.current?.focus();
    }
  }, [snapshot.stopArmed]);
  const keepRiding = (): void => {
    focusAfterStopChange.current = true;
    setAskedHere(false);
    controller.cancelStop();
  };
  // #2349: Android's back, on this screen while a ride is on, is the
  // question's own key — it opens it, and is Keep riding once it is open.
  // D1, #3833: a threshold test's cool-down is one screen whose one primary
  // is the workout panel's *Finish and save ride*, with *Discard ride* beside
  // it. *Stop* would be a third way to end it, so it is not shown, and a
  // paused rider's *Resume* steps down. Android's back still asks (below).
  const coolDownScreen = snapshot.workout?.test?.stage === 'cool-down';
  useRideBack(rideInProgress(snapshot.phase), () => {
    if (snapshot.stopArmed) {
      keepRiding();
    } else {
      setAskedHere(true);
      controller.armStop();
    }
  });

  if (snapshot.phase === 'idle') {
    const startRecordingButton = (
      <Button
        ref={startRecording}
        // D4, #3836: under *More options* it is not the screen's primary.
        variant={workoutReady ? 'secondary' : 'primary'}
        size="ride"
        onClick={() => {
          void controller.start();
        }}
      >
        Start recording
      </Button>
    );
    return (
      <>
        <div className="oyl-ride__action-row">
          {workoutReady ? (
            <StartRecordingUnderMore>{startRecordingButton}</StartRecordingUnderMore>
          ) : (
            startRecordingButton
          )}
          {zoom}
        </div>
        {/* #1012: with nothing paired, the "No sensors" sentence that stood
            here is the banner where the readings go — one banner rather than
            this notice and four tiles each saying "no sensor paired". */}
      </>
    );
  }

  if (snapshot.phase === 'stopped') {
    // #1042: the result card, for a ride that is stopped and SAVED and only
    // then (`ride-result.ts` §`rideResultOf`), until the rider presses *Done*.
    // There is no ride control on this branch for it to cover, and its height
    // changes nothing during a ride (#692): it exists only once one is over.
    // *Done* clears the controller's `savedRide`, so a screen mounted later
    // does not bring the card back.
    const result = rideResultOf(snapshot);
    // #548: until this existed a stopped ride was a dead end. `RideSession` is
    // mounted above the router for the app's lifetime, so neither navigating
    // away nor anything else reset the controller, and in the Android shell a
    // rider had to kill the app to record a second ride. Offered after the
    // notice, and only where `canStartNewRide` says the stopped ride is safe to
    // put away — never while it exists only in this tab, so the warnings above
    // are never followed by a control that would discard what they protect.
    return (
      <>
        <StoppedNotice snapshot={snapshot} cardShown={result !== undefined} />
        {result === undefined ? null : (
          <RideResultCard
            key={result.activityId}
            result={result}
            // One voice for the save: with a working copy left behind, the
            // warning above carries it (`StoppedNotice`), and a card mounted
            // again for a ride already announced stays quiet.
            announce={!snapshot.resultAnnounced && !snapshot.leftover}
            onAnnounced={() => {
              controller.noteResultAnnounced();
            }}
            doneSecondary={offerLeads}
            sendRide={sendRide}
            onDone={() => {
              controller.dismissResult();
              // The card goes; focus goes to the control it stood above,
              // rather than falling to `<body>` (WCAG 2.2 SC 2.4.3, #548's
              // reason). Always rendered while a card is: `rideResultOf`
              // requires what `canStartNewRide` requires.
              startNewRide.current?.focus();
            }}
          />
        )}
        {result === undefined ? null : thresholdOffer}
        {canStartNewRide(snapshot) ? (
          <Button
            ref={startNewRide}
            // #668: one primary per view — *Done* while the card is up.
            variant={result === undefined ? 'primary' : 'secondary'}
            onClick={() => {
              setNewRideRefused(false);
              focusStartWhenIdle.current = true;
              void controller.startNewRide().then((started) => {
                if (!started) {
                  focusStartWhenIdle.current = false;
                  setNewRideRefused(true);
                }
              });
            }}
          >
            Start a new ride
          </Button>
        ) : null}
        {newRideRefused ? (
          <StatusMessage tone="warning" label="Not started" live>
            A new ride could not be started yet, because the ride that stopped is not finished
            saving. It is still on this screen; try again once it says it is saved.
          </StatusMessage>
        ) : null}
      </>
    );
  }

  return (
    <>
      {/*
        #669: the ride-time controls side by side are a ROW with a gap, so two
        of them are never closer than 8 px (Android's 8 dp between targets).
        Until then Pause and Stop — and Yes, stop the ride and Keep riding —
        were inline buttons with nothing between their boxes: 0 px, measured
        by `browser/ride-targets.browser.spec.ts`. A wrapper rather than a
        margin, so a row that wraps on a narrow phone keeps the gap between
        its lines too. The document order is unchanged.
      */}
      <div className="oyl-ride__action-row">
        <div className="oyl-ride__actions">
          {/*
          #1318: *Lap*, on a ride with no course under it (with one, the laps
          are the course's: the owner's ruling). In the same row as Pause and
          Stop and at the same size, so it is a 48 px target 8 px from its
          neighbour (#669). Not while a stop is armed: the row is then the
          confirmation's.

          ⚠️ FIRST in the row, with Pause / Resume between it and Stop —
          #1430. Lap is the control pressed most often mid-ride, and until
          #1430 it stood between Pause and Stop, so a lap tap that landed a
          few millimetres right was on Stop. A tap that misses Lap now lands
          on Pause, which a press of Resume undoes; and Stop itself only asks.
          `browser/rideview.browser.spec.ts` §"#1430" measures that the two
          are never neighbours at any width this screen is laid out at.
        */}
          {snapshot.manualLap.available && !snapshot.stopArmed && !workoutRuns ? (
            <Button
              variant="secondary"
              size="ride"
              onClick={() => {
                controller.markLap();
              }}
            >
              Lap
            </Button>
          ) : null}
          {snapshot.phase === 'recording' ? (
            <Button
              variant="secondary"
              size="ride"
              onClick={() => {
                void controller.pause();
              }}
            >
              Pause
            </Button>
          ) : (
            // #668: the ride screen's one primary is the step that moves the
            // ride on. While a stop is armed that is the confirmation, so a
            // paused rider's Resume steps down beside it rather than being a
            // second heaviest control.
            <Button
              variant={snapshot.stopArmed || coolDownScreen ? 'secondary' : 'primary'}
              size="ride"
              onClick={() => {
                void controller.resume();
              }}
            >
              Resume
            </Button>
          )}
          {snapshot.stopArmed || coolDownScreen ? null : (
            <Button
              variant="secondary"
              size="ride"
              ref={stopButton}
              onClick={() => {
                setAskedHere(true);
                controller.armStop();
              }}
            >
              Stop
            </Button>
          )}
        </div>
        {zoom}
        {/*
          #1432: the touch lock, LAST in the row and, like the zoom, a sibling
          of `.oyl-ride__actions` rather than in it (that row is Lap, Pause and
          Stop, #1430). Its neighbour is the zoom, so a tap that misses it
          changes how the readings are shown and nothing else. Here while a
          ride is in progress, the confirmation included: a rider in the rain
          may want it on before answering that with a key.
        */}
        <TouchLockButton
          locked={snapshot.touchLocked}
          onLock={() => {
            controller.lockTouch();
          }}
          onUnlock={() => {
            controller.unlockTouch();
          }}
          describedBy={touchLockHelp}
        />
      </div>

      {snapshot.stopArmed ? (
        // #2349: the one end-of-ride question, the game's too. Keep riding
        // (and Escape, and back) closes it and changes nothing else.
        <EndRideQuestion
          className="oyl-end-ride oyl-end-ride--ride-screen"
          step={snapshot.discardArmed ? 'discard' : 'ask'}
          // `recording/finish.ts`: a recording with no samples is no ride.
          canSave={snapshot.sampleCount > 0}
          focusOnOpen={askedHere}
          surface="ride-screen"
          onSave={() => {
            void controller.confirmStop();
          }}
          onDiscard={() => {
            controller.armDiscard();
          }}
          onConfirmDiscard={() => {
            // #2349's review: a discard that throws has failed closed, and the
            // controller says so (`discarded`, with `leftover`): the screen
            // shows "Not deleted" from the snapshot, so nothing is left here.
            controller.confirmDiscard().catch(() => undefined);
          }}
          onKeepRiding={keepRiding}
        />
      ) : null}
    </>
  );
}

/**
 * *More options*, with *Start recording* under it — Owner decision D4
 * (#3836): while a workout is loaded, a ride with no workout is the less
 * likely press, so it is one press further away and the workout's *Start* is
 * the screen's one primary.
 *
 * ⚠️ **A plain `<details>`, not `design/AdvancedOptions.tsx`**, though #3836
 * names that one. AdvancedOptions keeps its children mounted while closed and
 * remembers on the device that it was left open: closed, *Start recording*
 * would still be in the document, and `rideview.browser.spec.ts` counts every
 * control in the Live group as a ride control that must be on screen; and a
 * rider who opened it once would find *Start recording* drawn beside *Start*
 * on every workout after. So it is rendered only while open, and starts
 * closed each time, as `WorkoutPanel.tsx` §`WorkoutMore` is.
 */
function StartRecordingUnderMore({ children }: { readonly children: JSX.Element }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="oyl-details"
      data-oyl-ride-more-options=""
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{MORE_OPTIONS}</summary>
      {open ? children : null}
    </details>
  );
}

/** #2349: what a discarded ride's screen says. ⚠️ Draft wording for the owner. */
export const DISCARDED_TEXT = {
  gone: 'The ride is stopped and discarded. It was deleted from this device, and nothing was saved.',
  leftover:
    'The ride is stopped and was not saved, but it could not be deleted from this device. It is still here, and will be offered back so it can be discarded again.',
} as const;

/** What a stopped ride ends on — where it got to, and whether the tab is safe to close. */
function StoppedNotice({
  snapshot,
  cardShown,
}: {
  readonly snapshot: RideSnapshot;
  /**
   * #1042: the result card is up, and its region is the one voice for the
   * save — so the success sentence below is shown and not ALSO announced.
   * The sentence itself is unchanged. ⚠️ Not the leftover warning: with a
   * working copy left behind, the WARNING is the voice (it says the save and
   * the one thing a rider would misread) and the card stays quiet.
   */
  readonly cardShown: boolean;
}): JSX.Element {
  // ⚠️ Only when the last checkpoint landed. The final flush happens inside
  // `confirmStop`, and it can be refused — a full device, an aborted
  // transaction — which leaves the last seconds of the ride in this tab and
  // nowhere else. Gated on the phase alone, this claimed "every second of it
  // is saved … Closing the tab is safe now" directly above `StorageNotice`
  // saying the device had no room left. The rider believes the reassuring one
  // and closes the tab.
  if (snapshot.saveState === 'discarded') {
    // #2349: the rider answered Discard ride twice. FIRST, before the storage
    // check below: a discarded ride's last seconds are not being kept, and a
    // delete that failed is what sets `storage` here, so that warning would
    // tell the rider to keep a tab open for a ride they asked to delete. ⚠️ A delete that did not
    // go through is said, never hidden: the ride is still on this device and
    // is offered back, which a rider who was told "deleted" would not expect.
    return snapshot.leftover ? (
      <StatusMessage tone="warning" label="Not deleted" live>
        {DISCARDED_TEXT.leftover}
      </StatusMessage>
    ) : (
      <StatusMessage tone="info" label="Discarded" live>
        {DISCARDED_TEXT.gone}
      </StatusMessage>
    );
  }
  if (snapshot.storage !== 'ok') {
    return (
      <StatusMessage tone="warning" label="Stopped" live>
        The ride is stopped, but the last checkpoint did not save, so its final seconds are only in
        this tab. Do not close it yet.
      </StatusMessage>
    );
  }
  // ⚠️ This block used to say "every second of it is saved on this device"
  // and nothing else, with a comment attributing the missing half to #51.
  // That attribution was wrong — #51 is file import and export — and the
  // effect was that a rider was told their ride was safe while it existed
  // only as a *checkpoint*: absent from their activities, and offered back on
  // next open as an interrupted ride. `recording/finish.ts` is the step that
  // was missing; these branches are what the rider is now told about it.
  //
  // #565's review: the phase says `stopped` before the trainer is released,
  // the final checkpoint flushed and the save begun, and all that time
  // `saveState` can still say the PREVIOUS ride's `unavailable` — whose
  // sentence below is "Closing the tab is safe now". Not yet it is not.
  if (snapshot.stopping) {
    return (
      <StatusMessage tone="info" label="Stopping" live>
        The ride is stopped. Letting the trainer go and writing its last seconds to this device… Do
        not close the tab yet.
      </StatusMessage>
    );
  }
  if (snapshot.saveState === 'saving') {
    return (
      <StatusMessage tone="info" label="Stopped" live>
        The ride is stopped and every second of it is on this device. Adding it to your activities…
      </StatusMessage>
    );
  }
  if (snapshot.saveState === 'failed') {
    // The ride is NOT lost, and saying so first is the point: the checkpoint
    // is deliberately left in place when a save fails, so the recovery path
    // still has it. A message that led with the failure would read as a lost
    // ride.
    return (
      <StatusMessage tone="warning" label="Stopped" live>
        The ride is stopped and every second of it is on this device, but it could not be added to
        your activities{snapshot.saveError === undefined ? '' : `: ${snapshot.saveError}`}. It is
        still here and will be offered back next time you open On Your Left.
      </StatusMessage>
    );
  }
  if (snapshot.saveState === 'empty') {
    return (
      <StatusMessage tone="info" label="Stopped" live>
        Nothing was recorded, so there is no ride to save. Pair a sensor, then start a new ride to
        record one.
      </StatusMessage>
    );
  }
  if (snapshot.saveState === 'saved') {
    // ⚠️ The leftover case is still a SUCCESS: the ride is in the athlete's
    // activities and that is the sentence that matters. What it adds is the
    // one thing a rider would otherwise misread — the working copy will be
    // offered back on the next visit, and it is a copy rather than a rescue.
    return snapshot.leftover ? (
      <StatusMessage tone="warning" label="Saved, with a working copy left behind" live>
        The ride is stopped and saved to your activities. The working copy on this device could not
        be removed, so it will be offered back next time — discarding it changes nothing about the
        saved ride.
      </StatusMessage>
    ) : (
      // Nor once the card has spoken for this ride (#1049's review): put away
      // with *Done*, or the screen mounted again, the save is not said twice.
      <StatusMessage tone="success" label="Saved" live={!cardShown && !snapshot.resultAnnounced}>
        The ride is stopped and saved to your activities. Closing the tab is safe now.
      </StatusMessage>
    );
  }
  // `unavailable` — this build has no activity store, which is the
  // accessibility suite's case. The old wording, which is still true: the
  // recording is on the device, and nothing claims more than that.
  return (
    <StatusMessage tone="success" label="Saved" live>
      The ride is stopped, and every second of it is saved on this device. Closing the tab is safe
      now.
    </StatusMessage>
  );
}

function StorageNotice({ snapshot }: { readonly snapshot: RideSnapshot }): JSX.Element | null {
  if (snapshot.storage === 'ok') {
    return null;
  }
  if (snapshot.storage === 'quota-exceeded') {
    return (
      <StatusMessage tone="danger" label="Device full" live>
        This device has no room left, so the ride is no longer being saved as it goes. The part
        already saved is safe and the rest is still in this tab — free some space, and do not close
        it.
      </StatusMessage>
    );
  }
  return (
    <StatusMessage tone="warning" label="Save failed" live>
      The last checkpoint did not save. The ride is still being recorded and the next checkpoint
      will try again.
    </StatusMessage>
  );
}

/**
 * What the Live group shows where the readings go, while nothing is paired —
 * #1012 (epic #935 Phase 2, the owner's review of 2026-10-02).
 *
 * ⚠️ **One banner, not four tiles.** Before it the screen said "no sensor
 * paired" four times — once per reading — and, before a ride, a "No sensors"
 * notice under *Start recording* as well. That notice's sentence is this
 * banner's, word for word, and its link is the banner's one control: a
 * `ButtonLink` to Devices, where pairing is (#659). Secondary, because
 * *Start recording* (or *Resume*) is the screen's one primary (#668), and a
 * 44 px target rather than 48: it is not pressed to move a ride on, so it is
 * not in `design/ride-time-controls.ts`.
 *
 * It stands exactly where the readings would — after every ride control and
 * every standing notice (#692) — and it is shown on `snapshot.sensors` being
 * empty rather than on every metric reading `unpaired`: a device that is
 * paired and still connecting leaves every channel `unpaired` too, and that
 * rider has paired something. Once a sensor is paired the four readings
 * come back, each saying in its own words what it has.
 *
 * The drawing is decoration (`aria-hidden`, epic #935 principle 1); the words
 * say everything.
 */
function NoSensorsBanner(): JSX.Element {
  return (
    <div className="oyl-sensor-banner" data-oyl-sensor-banner="">
      <span className="oyl-sensor-banner__art" aria-hidden="true">
        <SensorGlyph className="oyl-sensor-banner__glyph" kind="power" />
      </span>
      <p className="oyl-sensor-banner__sentence">
        <strong>No sensors:</strong> A ride with no sensors records elapsed time and nothing else.
      </p>
      {/* #1021: named for what it pairs. "Pair" alone, beside the sentence
          rather than inside it, was announced as "Pair, link" in a link list
          or on Tab (WCAG 2.4.4). #1442: and the screen's ONE way to Devices
          while nothing is paired — the Trainer card and the Sensors group no
          longer carry their own — so it names the trainer too. */}
      <ButtonLink href={hrefFor(routeById('devices'))} variant="secondary">
        Pair a trainer or a sensor
      </ButtonLink>
    </div>
  );
}

/**
 * The ride's clock — #1029. Elapsed and moving time as two big readings
 * (`design/Reading.tsx`), and the time of day (#2072) and the seconds
 * recorded beside them in small type.
 *
 * ⚠️ **It used to be one body-sized line**, "0:00 elapsed · 0:00 moving · 0
 * seconds recorded", and a reviewer who remembers that sentence is reading
 * the old file. With no sensor paired these two are the only numbers a ride
 * records, so they are drawn as numbers. Each is a term and its reading in a
 * `dl`, so a screen reader reads "Elapsed 0:00" rather than a run of digits.
 *
 * Still AFTER every ride control and every standing notice (#692): its height
 * changes with the window, and nothing that does sits above a control. The
 * size is `theme.css` §`.oyl-ride__clock`: a menu fact's `xxl` where the Live
 * group is narrow, and the live readings' metric size where it is a landscape
 * tablet's two columns, because `1:02:05` at the metric size does not fit
 * half of a phone.
 */
function RideClock({ snapshot }: { readonly snapshot: RideSnapshot }): JSX.Element {
  const timeOfDay = useTimeOfDay();
  const units = useUnits();
  return (
    <dl className="oyl-ride__clock">
      <div className="oyl-ride__time">
        <dt>Elapsed</dt>
        <dd>
          <Reading value={formatDuration(snapshot.elapsedSeconds)} />
        </dd>
      </div>
      <div className="oyl-ride__time">
        <dt>Moving</dt>
        <dd>
          <Reading value={formatDuration(snapshot.movingSeconds)} />
        </dd>
      </div>
      {/*
        #2072: the time of day, as the ride HUD says it (`fields.ts`
        §`clockReading`) — the device's clock, never the ride's. In small
        type, as the seconds recorded are: on a landscape tablet it is a
        column of its own beside them and costs the Live group no height.
      */}
      {/*
        #2076: how far the ride has gone — the recorder's figure
        (`RideSnapshot.totals`, `recording/totals.ts` §`rideDistance`), the one
        the saved ride states. In the clock row rather than as a fifth card in
        the metric grid: on a landscape tablet a fifth card is a second row of
        the grid, and that row put a running workout's graph under the fold
        (`rideview.browser.spec.ts` §"#1307"). Here it is a column of its own
        beside the two times, as the time of day is, and costs the Live group
        no height. Not drawn with nothing recorded.
      */}
      {snapshot.totals === undefined ? null : (
        <div className="oyl-ride__time oyl-ride__time--small oyl-ride__time--distance">
          <dt>Distance</dt>
          <dd>{measurementText(formatDistance(snapshot.totals.distance, units))}</dd>
        </div>
      )}
      <div className="oyl-ride__time oyl-ride__time--small">
        <dt>Clock</dt>
        <dd>{formatTimeOfDay(timeOfDay)}</dd>
      </div>
      <div className="oyl-ride__time oyl-ride__time--small oyl-ride__time--recorded">
        <dt>Recorded</dt>
        <dd>{snapshot.sampleCount} seconds</dd>
      </div>
    </dl>
  );
}

/**
 * The other ways to ride, while nothing is paired and no ride has started —
 * #1029. On the owner's tablet in landscape the screen with no sensors used
 * the top third of the display and left the rest empty; this puts Home's
 * *Ride a route* and *Workout* cards there (`home/ride-choices.tsx`, the same
 * words and pictures), under the Live and Sensors groups. *Free ride* is not
 * offered: it is this screen.
 *
 * ⚠️ **Last in the document**, so the tab order is live, trainer, sensors,
 * then these, and nothing in it is above a ride control in any layout. Gone
 * the moment a sensor is paired or a ride starts: a rider recording a ride is
 * not offered a way to leave it.
 */
function OtherRides(): JSX.Element {
  return (
    <div className="oyl-ride__group oyl-ride__group--other">
      <h2>Other ways to ride</h2>
      <ul className="oyl-home__rides">
        {RIDE_CHOICES.filter((choice) => choice.to !== 'ride').map((choice) => (
          <RideChoiceCard key={choice.id} choice={choice} idPrefix="oyl-ride-other" />
        ))}
      </ul>
    </div>
  );
}

/**
 * The power a rider is producing right now, or `undefined` — #400.
 *
 * ⚠️ `undefined` for a stale reading as well as a missing one, on
 * `ride/metrics.ts`'s own rule: a stale state carries no value at all, because
 * the last number a sensor sent is not what the rider is doing now.
 */
function livePower(snapshot: RideSnapshot): number | undefined {
  const state = snapshot.metrics.find((metric) => metric.id === 'power')?.state;
  return state !== undefined && isReadable(state) ? state.value : undefined;
}
