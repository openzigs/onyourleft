// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A {@link RideController} whose snapshot a test sets directly.
 *
 * ## Why a stub is the right double *here* and nowhere else
 *
 * `controller.test.ts` drives the real controller against the #44 simulator and
 * the real store, because that is where the behaviour lives. What the DOM tests
 * and the accessibility suite need is different: every branch of the screen,
 * including ones that take a dropped link or a full disk to reach, rendered on
 * demand. Reaching "the device is full" through a real store to assert that the
 * notice has an accessible name would be testing the store again and the notice
 * barely at all.
 *
 * So this stub carries **no logic**. It records the calls made on it and
 * returns the snapshot it was given. Anything asserted about what the
 * controller *does* belongs in `controller.test.ts`; anything asserted here is
 * about what the screen shows for a given state.
 *
 * ⚠️ Not exported from anywhere the app imports. It lives under `src/` because
 * the accessibility suite in `src/a11y/` needs it too, and a `__tests__`
 * directory would put it outside the tsconfig program that typechecks it.
 */

import { unixSeconds, type HeartRateHoldContext } from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';

import {
  RIDE_METRIC_IDS,
  type RideController,
  type RideSnapshot,
  type WorkoutChoices,
} from './controller';

/** Every call the screen made, in order, for a test to assert on. */
export interface RecordedCalls {
  readonly pair: string[];
  readonly unpair: string[];
  readonly setTargetPower: number[];
  /** The workouts the screen asked to ride, by name. */
  readonly startWorkout: string[];
  /** #1240: what each of those was started with — the threshold and the hold context. */
  readonly startWorkoutWith: {
    readonly thresholdPower: number;
    readonly heartRateHold: HeartRateHoldContext | undefined;
    /** #1244: what the rider chose for that workout — re-plans on or off. */
    readonly choices: WorkoutChoices | undefined;
  }[];
  /** #212's three, each recorded with the recording it was asked about. */
  readonly continueRecovered: string[];
  readonly saveRecovered: string[];
  readonly discardRecovered: string[];
  refreshRecoverable: number;
  /** Counts, because the interesting question is "how many times", not "with what". */
  start: number;
  pause: number;
  resume: number;
  armStop: number;
  cancelStop: number;
  /** #2349 — *Discard ride*, the first press and the confirmed one. */
  armDiscard: number;
  confirmDiscard: number;
  /** #1432 — the touch lock. */
  lockTouch: number;
  unlockTouch: number;
  confirmStop: number;
  /** #1042 — the latched outcomes the game handed over, in order. */
  readonly noteGameRideEnded: (string | undefined)[];
  /** #4317 — how many game rides the game said began. */
  noteGameRideBegan: number;
  /** #785 — a room ride asked for a recording, and the races noted. */
  recordForRoom: number;
  readonly noteRoomRace: unknown[];
  readonly noteLapRace: unknown[];
  /** #1318 — the ride screen's *Lap*. */
  markLap: number;
  /** #1042 — the result card's *Done*, and its one announcement. */
  dismissResult: number;
  noteResultAnnounced: number;
  /** #548 — the stopped screen's way back to a ride. */
  startNewRide: number;
  requestControl: number;
  clearTarget: number;
  endWorkout: number;
  /** D1, #3833 — *End workout and save* and *Finish and save ride*. */
  finishAndSave: number;
  /** #3619 — the ERG switch, each press as the state it asked for. */
  setWorkoutErg: boolean[];
  /** #3677 — *Stop the test* in a threshold test's effort. */
  finishTestEffort: number;
  /** #1244 — *Keep the plan*. */
  keepThePlan: number;
  /** #1244 — *Switch re-plans off*. */
  switchReplansOff: number;
  tick: number;
  /** Clocks started and not gone. */
  clocks: number;
}

export interface StubRideController {
  readonly controller: RideController;
  readonly calls: RecordedCalls;
  /** Replace the snapshot and notify every subscriber, as a real change does. */
  set(next: Partial<RideSnapshot>): void;
}

/** A snapshot of a screen with nothing paired and nothing recording. */
export function idleSnapshot(): RideSnapshot {
  return {
    phase: 'idle',
    stopArmed: false,
    discardArmed: false,
    touchLocked: false,
    startedAt: undefined,
    elapsedSeconds: 0,
    movingSeconds: 0,
    courseLapSeconds: undefined,
    courseLapAveragePower: undefined,
    manualLap: { available: false, last: undefined },
    sampleCount: 0,
    totals: undefined,
    metrics: RIDE_METRIC_IDS.map((id) => ({ id, state: { kind: 'unpaired' } })),
    sensors: [],
    workout: undefined,
    trainer: {
      paired: false,
      controllable: false,
      controlChoice: { kind: 'none' },
      canSetPower: false,
      canSimulate: false,
      powerRange: undefined,
      hasControl: false,
      target: { kind: 'none' },
      requested: undefined,
      lost: undefined,
      refusal: undefined,
      releaseFault: undefined,
      easedOffTo: undefined,
      ergRescue: undefined,
      ergHeld: undefined,
    },
    storage: 'ok',
    pairingError: undefined,
    saveState: 'unavailable',
    saveError: undefined,
    savedActivityId: undefined,
    savedRide: undefined,
    resultAnnounced: false,
    thresholdOffer: undefined,
    leftover: false,
    recoverable: [],
    unreadableRecordings: [],
    recordingSession: undefined,
    connectionsRemaining: 3,
    notificationNotice: undefined,
    keepAliveFailed: false,
    stopping: false,
  };
}

/** A screen mid-ride: a trainer in ERG, a strap, and every number live. */
export function ridingSnapshot(): RideSnapshot {
  const base = idleSnapshot();
  return {
    ...base,
    phase: 'recording',
    // #1318: a recording with no course under it offers *Lap*, as the real
    // controller's does.
    manualLap: { available: true, last: undefined },
    elapsedSeconds: 3_725,
    movingSeconds: 3_600,
    sampleCount: 3_725,
    metrics: [
      { id: 'power', state: { kind: 'live', value: 248, at: unixSeconds(1_800_000_000) } },
      { id: 'cadence', state: { kind: 'live', value: 91, at: unixSeconds(1_800_000_000) } },
      { id: 'heartRate', state: { kind: 'stale', silentForSeconds: 12 } },
      { id: 'speed', state: { kind: 'live', value: 9.4, at: unixSeconds(1_800_000_000) } },
    ],
    sensors: [
      {
        id: deviceId('kickr'),
        name: 'KICKR 1F2A',
        role: 'trainer',
        capabilities: ['power', 'cadence', 'speed'],
        state: 'connected',
      },
    ],
    trainer: {
      paired: true,
      controllable: true,
      controlChoice: { kind: 'none' },
      canSetPower: true,
      canSimulate: true,
      powerRange: {
        minimum: 0,
        maximum: 2000,
        increment: 5,
      } as RideSnapshot['trainer']['powerRange'],
      hasControl: true,
      target: { kind: 'confirmed', target: 250 } as RideSnapshot['trainer']['target'],
      requested: undefined,
      lost: undefined,
      refusal: undefined,
      releaseFault: undefined,
      easedOffTo: undefined,
      ergRescue: undefined,
      ergHeld: undefined,
    },
  };
}

export function stubRideController(
  initial: RideSnapshot = idleSnapshot(),
  /** #1244: whether the stub says re-plans can be offered. Off, as with no instance. */
  replansAvailable = false,
): StubRideController {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const calls: RecordedCalls = {
    pair: [],
    unpair: [],
    setTargetPower: [],
    startWorkout: [],
    startWorkoutWith: [],
    continueRecovered: [],
    saveRecovered: [],
    discardRecovered: [],
    refreshRecoverable: 0,
    start: 0,
    pause: 0,
    resume: 0,
    armStop: 0,
    cancelStop: 0,
    armDiscard: 0,
    confirmDiscard: 0,
    lockTouch: 0,
    unlockTouch: 0,
    confirmStop: 0,
    noteGameRideEnded: [],
    noteGameRideBegan: 0,
    recordForRoom: 0,
    noteRoomRace: [],
    noteLapRace: [],
    markLap: 0,
    dismissResult: 0,
    noteResultAnnounced: 0,
    startNewRide: 0,
    requestControl: 0,
    clearTarget: 0,
    endWorkout: 0,
    finishAndSave: 0,
    setWorkoutErg: [],
    finishTestEffort: 0,
    keepThePlan: 0,
    switchReplansOff: 0,
    tick: 0,
    clocks: 0,
  };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const controller: RideController = {
    getSnapshot: () => snapshot,
    // #2077: a stub records nothing, so it has no time in any zone.
    powerZoneTime: () => undefined,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    pair: async (role, chooser) => {
      // #3604: `role:list` for the Devices screen's *Can't find …?*.
      calls.pair.push(chooser === undefined ? role : `${role}:${chooser}`);
      return Promise.resolve();
    },
    unpair: async (id) => {
      calls.unpair.push(id);
      return Promise.resolve();
    },
    // #2669: a stub remembers nothing, so there is nothing to reconnect.
    restoreRemembered: async () => Promise.resolve(),
    refreshRecoverable: () => {
      calls.refreshRecoverable += 1;
      return Promise.resolve();
    },
    continueRecovered: (id) => {
      calls.continueRecovered.push(id);
      return Promise.resolve(true);
    },
    saveRecovered: (id) => {
      calls.saveRecovered.push(id);
      return Promise.resolve('saved' as const);
    },
    discardRecovered: (id) => {
      calls.discardRecovered.push(id);
      return Promise.resolve(true);
    },
    start: async () => {
      calls.start += 1;
      return Promise.resolve();
    },
    pause: async () => {
      calls.pause += 1;
      return Promise.resolve();
    },
    resume: async () => {
      calls.resume += 1;
      return Promise.resolve();
    },
    // #3621: a stub pauses nothing, so no pause is the rider's.
    pausedByRider: () => false,
    armStop: () => {
      calls.armStop += 1;
    },
    cancelStop: () => {
      calls.cancelStop += 1;
    },
    armDiscard: () => {
      calls.armDiscard += 1;
    },
    confirmDiscard: async () => {
      calls.confirmDiscard += 1;
      return Promise.resolve(true);
    },
    lockTouch: () => {
      calls.lockTouch += 1;
    },
    unlockTouch: () => {
      calls.unlockTouch += 1;
    },
    noteSoloDraft: () => undefined,
    notePacerDecision: () => undefined,
    notePosition: () => undefined,
    noteGameRideEnded: (outcome) => {
      calls.noteGameRideEnded.push(outcome);
    },
    noteGameRideBegan: () => {
      calls.noteGameRideBegan += 1;
    },
    recordForRoom: () => {
      calls.recordForRoom += 1;
      return Promise.resolve(false);
    },
    // #3088: not counted, so the call record a snapshot holds does not move.
    noteOpenWorld: () => undefined,
    noteGroupRide: () => undefined,
    noteRoute: () => undefined,
    noteRoomDraftStrength: () => undefined,
    noteLapRace: (race) => {
      calls.noteLapRace.push(race);
    },
    noteRoomRace: (race) => {
      calls.noteRoomRace.push(race);
    },
    // #1312: the stub records nothing, so a line crossed over it ends no lap.
    noteCourseLine: () => undefined,
    // #1042: these two DO move the stub's snapshot, because what a test reads
    // is whether a screen mounted again sees what the first one recorded —
    // which is the whole of #1049's review finding. The rules around them
    // (cleared on a new ride, refused with no saved ride) are the real
    // controller's, and `controller.test.ts` §"#1042" drives those.
    markLap: () => {
      calls.markLap += 1;
      return snapshot.manualLap.available;
    },
    dismissResult: () => {
      calls.dismissResult += 1;
      snapshot = { ...snapshot, savedRide: undefined };
      notify();
    },
    noteResultAnnounced: () => {
      calls.noteResultAnnounced += 1;
      snapshot = { ...snapshot, resultAnnounced: true };
      notify();
    },
    noteThresholdOfferAnswered: (activityId) => {
      const open = snapshot.thresholdOffer;
      if (open?.activityId !== activityId) return;
      snapshot = { ...snapshot, thresholdOffer: { ...open, answered: true } };
      notify();
    },
    confirmStop: async () => {
      calls.confirmStop += 1;
      return Promise.resolve();
    },
    // ⚠️ Answers `true` unconditionally, for `startWorkout`'s reason below: the
    // refusal is the real controller's rule (`canStartNewRide`), and
    // `controller.test.ts` drives it there.
    startNewRide: async () => {
      calls.startNewRide += 1;
      return Promise.resolve(true);
    },
    requestTrainerControl: async () => {
      calls.requestControl += 1;
      return Promise.resolve();
    },
    setTargetPower: async (target) => {
      calls.setTargetPower.push(target);
      return Promise.resolve();
    },
    clearTargetPower: async () => {
      calls.clearTarget += 1;
      return Promise.resolve();
    },
    /**
     * ⚠️ **Always `undefined`, and a test that needs a gradient written drives
     * `game/gradient.ts` against its own double instead** (#362). A stub that
     * handed out a control object here would be a second implementation of the
     * rule `gameTrainerFrom` exists to enforce — the one that decides whether a
     * machine may be written to at all — and `RideView` has no gradient
     * control, so nothing on the screen this stub is for reads it.
     */
    simulationControl: () => undefined,
    startWorkout: (record, thresholdPower, heartRateHold, choices) => {
      calls.startWorkout.push(record.name);
      calls.startWorkoutWith.push({ thresholdPower, heartRateHold, choices });
      // ⚠️ Answers `true` unconditionally, and a test that needs the refusal
      // path drives the real controller instead. A stub that guessed at the
      // control state would be a second implementation of the rule
      // `startWorkout` exists to enforce.
      return true;
    },
    // #3616: the rider's press. Recorded as the start it ends in, with what
    // it was started with; asking for control and starting the recording are
    // the real controller's, and `controller.test.ts` §"#3616" drives them.
    rideWorkout: async (record, thresholdPower, heartRateHold, choices) =>
      Promise.resolve(controller.startWorkout(record, thresholdPower, heartRateHold, choices)),
    endWorkout: () => {
      calls.endWorkout += 1;
    },
    // D1, #3833: recorded; `threshold-end.store.test.tsx` drives the real one.
    finishAndSave: async () => {
      calls.finishAndSave += 1;
      return Promise.resolve();
    },
    // #3619: recorded, and refused like the real one where the stub's
    // snapshot offers no switch; `controller.test.ts` §"#3619" drives the real one.
    setWorkoutErg: (on) => {
      calls.setWorkoutErg.push(on);
      return on || snapshot.workout?.ergSwitch !== undefined;
    },
    finishTestEffort: () => {
      calls.finishTestEffort += 1;
    },
    // #1244: what the stub was told a screen may offer; `controller.test.ts`
    // §"#1244" drives the real controller's.
    replansAvailable: () => replansAvailable,
    keepThePlan: () => {
      calls.keepThePlan += 1;
    },
    switchReplansOff: () => {
      calls.switchReplansOff += 1;
    },
    // #782: the Ride screen holds no room; `controller.test.ts` §"#782" drives the real one.
    keepAliveForRoom: () => () => undefined,
    tick: async () => {
      calls.tick += 1;
      return Promise.resolve();
    },
    tickNow: async () => {
      calls.tick += 1;
      return Promise.resolve();
    },
    clockStarted: () => {
      calls.clocks += 1;
      return () => {
        calls.clocks -= 1;
      };
    },
    dispose: () => {
      listeners.clear();
    },
  };

  return {
    controller,
    calls,
    set(next) {
      snapshot = { ...snapshot, ...next };
      notify();
    },
  };
}
