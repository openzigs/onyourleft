// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The recorder: the recording engine (#45) wired to durable storage (#46).
 *
 * ## Why this file exists at all
 *
 * `@onyourleft/domain`'s session merges sensor feeds into a series and holds it
 * in memory. `@onyourleft/store` persists checkpoints. Neither knows about the
 * other, and neither should: the engine may name no platform API and the store
 * may not depend on a recording being in progress. This is the piece that
 * decides *when* to write, and "when" is the whole of #46's guarantee.
 *
 * ## The loss bound is a product promise, not an implementation detail
 *
 * **At most {@link MAX_DATA_LOSS_SECONDS} seconds of a ride can be lost to a
 * crash**, at the defaults below. That number is not measured, it is
 * constructed:
 *
 * | Contribution | Seconds | Why |
 * |---|---|---|
 * | flush interval | 5 | the longest a sealed sample can wait for the next flush |
 * | late tolerance | 2 | a slot stays open this long so a late notification can still land in it |
 * | the open slot | 1 | the second the grid is currently in has not finished |
 * | **total** | **8** | |
 *
 * With no server there is no backup, no re-upload and no support ticket: the
 * local copy is the only copy in existence (owner decision D6). So this belongs
 * in user-facing documentation, and `README.md` carries it.
 *
 * **The bound is about a crash, and a crash is not the only way to lose a
 * second.** A device clock corrected *backwards* mid-ride costs roughly the
 * seconds it rewinds: readings stamped with the corrected clock land behind
 * slots the engine has already sealed, and dropping them is what keeps the
 * series monotonic and duplicate-free. That is the trade, not an oversight —
 * but it is not silent either, and `README.md` says so too. The count is
 * `session.clockRegressions` and the samples it cost are `session.dropped.late`.
 *
 * Shortening the flush interval shortens the bound and costs an IndexedDB
 * transaction more often; five seconds is 2,880 transactions over four hours,
 * each writing about 85 packed bytes per channel. Lengthening it is a decision
 * about how much of somebody's ride to risk.
 *
 * ## Running out of quota is a state, not an exception
 *
 * A browser storage quota filling on a device holding a rider's whole history
 * is foreseeable. When a flush is refused for quota the recorder **keeps
 * recording**: the engine's series is intact in memory, everything already
 * flushed is intact on disk, and {@link Recorder.storageState} says what
 * happened so the UI can say so too. Throwing here would end the ride to report
 * that the ride might end.
 *
 * The two failure modes are treated differently on purpose. Quota is
 * **terminal** — retrying costs a flush window and fails identically — so the
 * recorder stops attempting. Any other write failure is **transient** — a
 * transaction aborted by a background tab, a momentary lock — so the flush
 * cursor stays where it was and the next tick tries the same window again.
 *
 * The terminal latch covers writes and **not** {@link Recorder.discard}: a
 * delete is the operation that frees the space the latch is reporting, and it
 * is the action the rider is being asked to take.
 */

import {
  createArrivalSmoother,
  createRecordingSession,
  restoreRecordingSession,
  seconds,
  unixSeconds,
  type AutoPausePolicy,
  type RecordingOutcome,
  type RecordingSession,
  type LapRaceModelRecord,
  type ReplanRecord,
  type Seconds,
  type UnixSeconds,
  type Watts,
} from '@onyourleft/domain';
import type { SensorMeasurement } from '@onyourleft/sensors';
import type {
  ActivityId,
  AthleteId,
  NewRecordingChunk,
  NewRecordingSession,
  RecordedCourseLap,
  RecordedWorkoutBlock,
  RecordingSessionId,
  RecordingSessionListing,
  RecordingStoredState,
  RecoveredRecording,
  RoomRaceFact,
  StreamChannelValue,
} from '@onyourleft/store';

import {
  DEFAULT_AUTO_PAUSE_AFTER_SECONDS,
  isMovingReading,
  presenceAwareMovement,
  type RiderPresence,
  readingFor,
  type RideReading,
} from './channels';

/** How often the recorder writes a checkpoint, in seconds. */
export const DEFAULT_FLUSH_INTERVAL_SECONDS = 5;

/** How long a slot stays open for a late notification, in seconds. */
export const DEFAULT_LATE_TOLERANCE_SECONDS = 2;

/**
 * The bound on how much of a ride a crash can take, for a given configuration.
 *
 * The flush interval and the late tolerance are both per-recorder options, so
 * the bound is a function of them and not a constant: a recorder built with
 * `flushIntervalSeconds: 30` risks 33 seconds, and a UI that quoted
 * {@link MAX_DATA_LOSS_SECONDS} at it would be quoting the wrong number at the
 * rider. See the table at the top of this file for where each term comes from.
 *
 * The `+ 1` is the open slot rather than the sample interval: the grid is 1 Hz
 * and `sampleInterval` is not an option a recorder built by this file varies.
 */
export function maxDataLossSeconds(
  options: Pick<RecorderOptions, 'flushIntervalSeconds' | 'lateToleranceSeconds'> = {},
): number {
  return (
    (options.flushIntervalSeconds ?? DEFAULT_FLUSH_INTERVAL_SECONDS) +
    (options.lateToleranceSeconds ?? DEFAULT_LATE_TOLERANCE_SECONDS) +
    1
  );
}

/**
 * The stated maximum data loss between checkpoints **at the defaults**, in
 * seconds. This is the number `README.md` gives as a product guarantee.
 *
 * `recorder.test.ts` asserts a crash never loses more.
 */
export const MAX_DATA_LOSS_SECONDS = maxDataLossSeconds();

/**
 * The part of `@onyourleft/store`'s `ActivityStore` a recorder needs.
 *
 * Narrowed to five methods rather than taking the class, so a test can hand it
 * the round-trip harness's store — which is how the crash cases in
 * `recorder.test.ts` read back on a connection this process never wrote
 * through.
 */
export interface RecordingCheckpointStore {
  putRecordingSession(record: NewRecordingSession): Promise<RecordingSessionId>;
  appendRecordingChunk(chunk: NewRecordingChunk): Promise<number>;
  readRecordingSessions(owner: AthleteId): Promise<RecordingSessionListing>;
  recoverRecording(
    owner: AthleteId,
    id: RecordingSessionId,
  ): Promise<RecoveredRecording | undefined>;
  deleteRecordingSession(owner: AthleteId, id: RecordingSessionId): Promise<boolean>;
}

/** Whether the last checkpoint reached the disk, and why not. */
export type RecorderStorageState =
  /** Everything sealed has been written. */
  | 'ok'
  /** The device is out of space. The ride continues in memory; nothing is discarded. */
  | 'quota-exceeded'
  /** A write failed for another reason. The same window is retried on the next tick. */
  | 'failed';

/** @see createRecorder */
export interface RecorderOptions {
  readonly store: RecordingCheckpointStore;
  readonly athleteId: AthleteId;
  /**
   * This recording's identity, generated by the caller.
   *
   * Supplied rather than generated here for the reason the engine gives, and
   * for one more: two tabs must not collide, and a caller that reaches for
   * `crypto.randomUUID()` is making that guarantee visibly.
   */
  readonly sessionId: RecordingSessionId;
  /** Defaults to `seconds(1)` — the 1 Hz grid FIT expects. */
  readonly sampleInterval?: Seconds;
  /** @see DEFAULT_FLUSH_INTERVAL_SECONDS */
  readonly flushIntervalSeconds?: number;
  /** @see DEFAULT_LATE_TOLERANCE_SECONDS */
  readonly lateToleranceSeconds?: number;
  /**
   * Auto-pause. Defaults to speed-or-cadence movement after
   * {@link DEFAULT_AUTO_PAUSE_AFTER_SECONDS}; pass `null` to disable it.
   */
  readonly autoPause?: AutoPausePolicy<StreamChannelValue> | null;
  /**
   * Whether anybody is on the bike, from the camera — #390.
   *
   * ⚠️ **Advisory to the default auto-pause and to nothing else.** It is folded
   * into the movement predicate by `channels.ts` §`presenceAwareMovement`, so
   * the engine's own auto-pause stays the one thing that pauses a ride. An
   * explicit {@link autoPause} is taken as given and this is not consulted, and
   * `null` disables auto-pause with it — a camera cannot pause a recording
   * that has no auto-pause at all. Omitted, the answer is always `unknown`,
   * which changes nothing.
   */
  readonly presence?: (() => RiderPresence) | undefined;
}

/** A recording being written to disk as it happens. */
export interface Recorder {
  readonly sessionId: RecordingSessionId;
  /**
   * The engine. Read `state`, `elapsedTime`, `movingTime` and `series()` from
   * it — and `clockRegressions` and `dropped`, which are how a UI can tell a
   * rider that a corrected device clock cost them part of the ride. Exposed
   * through the session rather than mirrored here, so there is one count and
   * not two that can disagree.
   */
  readonly session: RecordingSession<StreamChannelValue>;
  readonly storageState: RecorderStorageState;
  /** What the last failed write threw, for a UI that wants to say more than "failed". */
  readonly storageError: Error | undefined;
  /** How many leading samples are on disk. The rest are only in memory. */
  readonly flushedThrough: number;
  /** How many chunks this recorder has written. Also the next `seq`. */
  readonly checkpoints: number;
  /** The grid spacing of the session's samples. */
  readonly sampleInterval: Seconds;
  /**
   * The laps of a course completed during this recording, in order — #1312,
   * `laps.ts`. A recorder rebuilt by {@link recoverRecorder} starts with the
   * ones its checkpoint held, and with the lap that was in progress when the
   * tab died as a part lap after them (#1322).
   */
  readonly courseLaps: readonly RecordedCourseLap[];
  /**
   * Keep a lap of a course that has just ended — #1312. It closes the lap in
   * progress ({@link noteOpenCourseLap}).
   *
   * ⚠️ **The header is written at once** (#1322), as a pause is, rather than
   * with the next flush: until #1322 a crash within one flush interval of the
   * line lost the lap. Only the HEADER — never a chunk — because this is
   * called from the game's frame and a second flush running beside a tick's
   * would append two chunks under one sequence number. The lap's own samples
   * still reach the disk with the next flush, as every sample does; a lap
   * that ends past the last recovered sample is one `laps.ts` already
   * handles. **Never throws**: a failure is a {@link storageState}, as for
   * every write here.
   */
  noteCourseLap(lap: RecordedCourseLap): void;
  /**
   * How far round the lap in progress the rider has got, as a part lap from
   * where it began to now — or `undefined` with no lap open — #1322.
   *
   * ⚠️ **Writes nothing itself**, and that is the bound it keeps: it goes out
   * in the header every {@link flush} rewrites, so a recording recovered after
   * the tab died saves the lap in progress as far as the last flush. A ride
   * ended normally never needs it: the game says how far round it got then.
   */
  noteOpenCourseLap(lap: RecordedCourseLap | undefined): void;
  /**
   * The lap in progress as {@link noteOpenCourseLap} last said it, or
   * `undefined` — #2076: the HUD's climb counts it, as the saved ride's part
   * lap will.
   */
  readonly openCourseLap: RecordedCourseLap | undefined;
  /**
   * The private races ridden during this recording, in the order they ended —
   * #785. A recorder rebuilt by {@link recoverRecorder} starts with the ones
   * its checkpoint held (#1360's review, B2).
   */
  readonly roomRaces: readonly RoomRaceFact[];
  /**
   * Keep a race that has just ended, beside any before it — #785.
   *
   * ⚠️ **Writes nothing itself**, for {@link noteCourseLap}'s reason: the
   * races go out in the header every {@link Recorder.flush} rewrites, so one
   * is on disk within one flush interval, and a race the store would not read
   * back is left out of that header rather than refusing it.
   */
  noteRoomRace(race: RoomRaceFact): void;
  /**
   * The races with AI bots ridden during this recording, in the order they
   * ended — #2710, ADR 0071 D-4.4.
   *
   * ⚠️ **Held in memory only, and never in the header**: a record holds the
   * rider's input at every race tick, 20 a second, and the header is rewritten
   * on every flush. So a ride recovered after the app closed before *Stop*
   * is saved without them, as every lap race was before #2710 (ADR 0060
   * D-12.2); the ride itself is not touched.
   */
  readonly lapRaces: readonly LapRaceModelRecord[];
  /** Keep a race with AI bots that has just ended, beside any before it — #2710. Writes nothing itself. */
  noteLapRace(race: LapRaceModelRecord): void;
  /**
   * The blocks of the workouts ridden during this recording, in order, the one
   * being ridden last and held as cut short — #1319, `workout-blocks.ts`. A
   * recorder rebuilt by {@link recoverRecorder} starts with the ones its
   * checkpoint held.
   */
  readonly workoutBlocks: readonly RecordedWorkoutBlock[];
  /**
   * Replace the recording's workout blocks with `blocks` — #1319.
   *
   * ⚠️ **Writes nothing itself**, for {@link noteRoomRace}'s reason: the
   * blocks go out in the header every {@link Recorder.flush} rewrites, so a
   * recording that dies is recovered with them as far as the last flush.
   */
  noteWorkoutBlocks(blocks: readonly RecordedWorkoutBlock[]): void;
  /**
   * The threshold power the recording's first workout was ridden against —
   * #3670, so the saved ride can draw each block's target against what was
   * ridden. `undefined` before a workout, and once two workouts of this
   * recording were ridden against two different thresholds (see
   * {@link noteWorkoutThreshold}). A recorder rebuilt by
   * {@link recoverRecorder} starts with the one its checkpoint held.
   */
  readonly workoutThreshold: Watts | undefined;
  /**
   * Keep the threshold a workout starting now is ridden against — #3670.
   * The first one is kept; a later workout at the same threshold changes
   * nothing. ⚠️ **A later one at a different threshold clears it for good**:
   * one number per ride cannot say which blocks were ridden against which,
   * and a ride with none draws no comparison rather than a false one.
   *
   * ⚠️ **Writes nothing itself**, for {@link noteWorkoutBlocks}' reason: it
   * goes out in the header every {@link Recorder.flush} rewrites.
   */
  noteWorkoutThreshold(threshold: Watts): void;
  /**
   * The re-plan decisions made during this recording, oldest first — #1328,
   * ADR 0048 P9. A recorder rebuilt by {@link recoverRecorder} starts with
   * the ones its checkpoint held.
   */
  readonly replans: readonly ReplanRecord[];
  /**
   * How many re-plan records this recording's checkpoint could not keep or
   * read back, as its store counted them — #1328. Absent when none was.
   */
  readonly replansDropped: number | undefined;
  /**
   * Replace the recording's re-plan decisions with `records` — #1328.
   *
   * ⚠️ **Writes nothing itself**, for {@link noteRoomRace}'s reason: they go
   * out in the header every {@link Recorder.flush} rewrites, so a recording
   * that dies is recovered with them as far as the last flush, and a record
   * the store would not read back is left out of that header, and counted,
   * rather than refusing it.
   */
  noteReplans(records: readonly ReplanRecord[]): void;
  /**
   * Whether some of this recording was ridden in the trainer game's open
   * world — #3088. A recorder rebuilt by {@link recoverRecorder} starts with
   * the mark its checkpoint held.
   */
  readonly openWorld: boolean;
  /**
   * Mark this recording as ridden in the open world — #3088: the saved ride
   * carries `RideFacts.openWorld` and is matched against no segment. Once
   * marked, it stays marked.
   *
   * ⚠️ **Writes the header at once**, as {@link noteCourseLap} does, rather
   * than waiting for the next {@link flush}: a flush writes its chunk before
   * its header, so a crash between the two would leave positions on disk under
   * a header without the mark, and the recovered ride would be matched.
   * **Never throws**: a failure is a {@link storageState}.
   */
  noteOpenWorld(): void;

  /** Starts recording and writes the header, so a crash one second in is recoverable. */
  start(at: UnixSeconds): Promise<void>;
  /** Merges one sensor measurement. Never throws; never writes. */
  observe(measurement: SensorMeasurement): RecordingOutcome;
  /** Merges one reading directly — for sources that are not BLE sensors (#50's GPS). */
  observeReading(reading: RideReading): RecordingOutcome;
  /** Advances the clock, runs auto-pause, and checkpoints if one is due. */
  tick(now: UnixSeconds): Promise<void>;
  pause(at: UnixSeconds): Promise<void>;
  resume(at: UnixSeconds): Promise<void>;
  /** Stops recording and checkpoints everything, including the final open slot. */
  stop(at: UnixSeconds): Promise<void>;
  /**
   * Writes every sealed sample not yet on disk.
   *
   * **Never throws.** A failure sets {@link Recorder.storageState} and leaves
   * the cursor where it was. @returns how many samples were written.
   */
  flush(): Promise<number>;
  /**
   * Removes this recording's checkpoint. What "discard the recovered ride" calls.
   *
   * **Runs even when {@link Recorder.storageState} is `quota-exceeded`.** The
   * terminal latch is right for a write and wrong for the one operation that
   * *frees* space, which is what a rider who has just been told the device is
   * full is being asked to do.
   *
   * @returns whether the recording is gone from disk — `true` also when there
   * was nothing there to remove. A `false` leaves the reason in
   * {@link Recorder.storageError}, because the caller needs to be able to say
   * "that did not work" rather than showing a list the row is still in.
   */
  discard(): Promise<boolean>;
  /**
   * Record that this recording became an activity, before the checkpoint goes.
   *
   * ⚠️ **This is what stops a rider being offered their own saved ride back to
   * be saved again.** A finished recording still on disk has two causes — the
   * save failed, or the save worked and the *discard* did not — and from the
   * header alone they are identical. `recovery.ts` offers the first one "save",
   * which for the second writes a duplicate ride under a fresh activity id with
   * nothing deduplicating it. Found by review on the #212 work.
   *
   * **Never throws**, like every other write here: a failure sets
   * {@link Recorder.storageState} and answers `false`. The caller then knows
   * the link is not on disk and can say so rather than discarding anyway and
   * leaving no trace of either.
   */
  markSaved(activity: ActivityId): Promise<boolean>;
}

/** Starts a new recording. Nothing is written until `start`. */
export function createRecorder(options: RecorderOptions): Recorder {
  const interval = options.sampleInterval ?? seconds(1);
  const session = createRecordingSession<StreamChannelValue>({
    id: options.sessionId,
    sampleInterval: interval,
    lateToleranceSeconds: options.lateToleranceSeconds ?? DEFAULT_LATE_TOLERANCE_SECONDS,
    ...autoPauseOption(options),
  });
  return recorderOver(
    options,
    session,
    { flushedThrough: 0, checkpoints: 0, headerWritten: false },
    interval,
    [],
    [],
    [],
    { records: [], dropped: undefined },
    false,
  );
}

/** What {@link recoverRecorder} found, and the recorder that continues it. */
export interface RecoveredRecorder {
  readonly recorder: Recorder;
  /** What came off disk, so a caller can show the rider what is being offered. */
  readonly recovered: RecoveredRecording;
}

/**
 * Every recording on this device that could be continued or discarded, and
 * every one whose header will not read (#1325) — which can only be discarded,
 * and is reported rather than hiding the others.
 */
export async function listRecoverableRecordings(
  store: RecordingCheckpointStore,
  athleteId: AthleteId,
): Promise<RecordingSessionListing> {
  return store.readRecordingSessions(athleteId);
}

/**
 * Rebuilds a recorder from what survived a crash, ready to continue.
 *
 * The recorder comes back **paused**, with the interruption recorded as an
 * automatic pause: the rider was not pedalling while the tab was dead, so that
 * time is not moving time. `resume(now)` continues into the slots after the
 * gap, and the gap stays a gap.
 *
 * Appending continues at `recovered.chunks`, which is the sequence number the
 * prefix ended at. Any chunk rows beyond a hole are left where they are and are
 * overwritten as the recording passes them; they cannot be read in the
 * meantime, because the store's recovery stops at the hole.
 *
 * @returns `undefined` if this athlete has no such recording.
 */
export async function recoverRecorder(
  options: Omit<RecorderOptions, 'sampleInterval'>,
): Promise<RecoveredRecorder | undefined> {
  const recovered = await options.store.recoverRecording(options.athleteId, options.sessionId);
  if (recovered === undefined) {
    return undefined;
  }
  const session = restoreRecordingSession<StreamChannelValue>(
    {
      lateToleranceSeconds: options.lateToleranceSeconds ?? DEFAULT_LATE_TOLERANCE_SECONDS,
      ...autoPauseOption(options),
    },
    {
      id: recovered.id,
      startedAt: recovered.startedAt,
      sampleInterval: recovered.sampleInterval,
      sampleCount: recovered.sampleCount,
      channels: recovered.channels,
      pauses: recovered.pauses,
    },
  );
  const recorder = recorderOver(
    options,
    session,
    { flushedThrough: recovered.sampleCount, checkpoints: recovered.chunks, headerWritten: true },
    recovered.sampleInterval,
    // #1312: or the next header this recorder writes would take them off disk.
    // #1322: and the lap in progress when the tab died, CLOSED here as a part
    // lap — the game ride that was riding it went with the tab, as a game ride
    // that ends part-way round closes one. A continued ride starts a new game
    // ride from the line, so its next lap is numbered after this one.
    recovered.openCourseLap === undefined
      ? recovered.courseLaps
      : [...recovered.courseLaps, { ...recovered.openCourseLap, partial: true }],
    // #785, for the same reason.
    recovered.roomRaces,
    // #1319, for the same reason. The block being ridden when the tab died
    // is already held as cut short.
    recovered.workoutBlocks ?? [],
    // #1328, for the same reason.
    { records: recovered.replans ?? [], dropped: recovered.replansDropped },
    // #3088, for the same reason: or the recovered ride would be matched.
    recovered.openWorld === true,
  );
  // #3670, for #1312's reason: or the next header would take it off disk.
  if (recovered.workoutThreshold !== undefined) {
    recorder.noteWorkoutThreshold(recovered.workoutThreshold);
  }
  return { recorder, recovered };
}

function autoPauseOption(options: Pick<RecorderOptions, 'autoPause' | 'presence'>): {
  autoPause?: AutoPausePolicy<StreamChannelValue>;
} {
  if (options.autoPause === null) {
    return {};
  }
  return {
    autoPause: options.autoPause ?? {
      after: seconds(DEFAULT_AUTO_PAUSE_AFTER_SECONDS),
      isMoving:
        options.presence === undefined ? isMovingReading : presenceAwareMovement(options.presence),
    },
  };
}

interface RecorderCursor {
  flushedThrough: number;
  checkpoints: number;
  headerWritten: boolean;
}

/**
 * One closure holding the flush policy. Everything the interface exposes is a
 * view of the three `let` bindings and the cursor below.
 */
function recorderOver(
  options: Pick<RecorderOptions, 'store' | 'athleteId' | 'sessionId' | 'flushIntervalSeconds'>,
  session: RecordingSession<StreamChannelValue>,
  cursor: RecorderCursor,
  sampleInterval: Seconds,
  lapsSoFar: readonly RecordedCourseLap[],
  racesSoFar: readonly RoomRaceFact[],
  blocksSoFar: readonly RecordedWorkoutBlock[],
  replansSoFar: { readonly records: readonly ReplanRecord[]; readonly dropped: number | undefined },
  openWorldSoFar: boolean,
): Recorder {
  const { store, athleteId, sessionId } = options;
  /** @see Recorder.courseLaps */
  let courseLaps = lapsSoFar;
  /** @see Recorder.noteOpenCourseLap */
  let openCourseLap: RecordedCourseLap | undefined;
  /** @see Recorder.roomRaces */
  let roomRaces = racesSoFar;
  /** @see Recorder.lapRaces */
  let lapRaces: readonly LapRaceModelRecord[] = [];
  /** @see Recorder.workoutBlocks */
  let workoutBlocks = blocksSoFar;
  /** @see Recorder.workoutThreshold; `'mixed'` once two workouts disagreed. */
  let workoutThreshold: Watts | 'mixed' | undefined;
  /** @see Recorder.replans */
  let replans = replansSoFar.records;
  /** @see Recorder.openWorld */
  let openWorld = openWorldSoFar;
  const flushInterval = options.flushIntervalSeconds ?? DEFAULT_FLUSH_INTERVAL_SECONDS;

  let storageState: RecorderStorageState = 'ok';
  let storageError: Error | undefined;
  /** Set by {@link Recorder.markSaved}, and written into every later header. */
  let savedAs: ActivityId | undefined;
  let lastFlushAt: number | undefined;
  /**
   * #4129: each measurement is placed on its own sensor's clock before it is
   * merged, not at the instant this app received it. Delivery that is late and
   * then bunched put two notifications in one second and left the next one
   * empty, about one second in four, which no ramp test survives. One clock per
   * capability of each device, because each is its own stream of
   * notifications; `arrival-smoother.ts` says why that matters.
   */
  const arrivals = createArrivalSmoother();

  /** The header, rewritten on every checkpoint because state and pauses move. */
  function header(startedAt: UnixSeconds, at: UnixSeconds): NewRecordingSession {
    const series = session.series();
    return {
      id: sessionId,
      athleteId,
      startedAt,
      sampleInterval: series.sampleInterval,
      state: storedState(),
      // ⚠️ Never earlier than the last lap's end (#1312). The store reads a
      // lap that ends after its header was written as a lap outside its
      // recording, and drops the list. A recorder rebuilt from a checkpoint
      // restarts its clock at its last RECOVERED slot, which is a second or
      // two before a lap that ended inside the late tolerance — so until its
      // clock moves on, `at` is earlier than a lap it already holds.
      // #1319: nor than the block being ridden has been run on to, for the
      // same reason — a list with a block past its header is dropped whole.
      updatedAt: unixSeconds(Math.max(at, courseLaps.at(-1)?.to.at ?? at, lastBlockEnd())),
      pauses: series.pauses,
      ...(savedAs === undefined ? {} : { savedAs }),
      ...(courseLaps.length === 0 ? {} : { courseLaps }),
      ...(openCourseLap === undefined ? {} : { openCourseLap }),
      ...(roomRaces.length === 0 ? {} : { roomRaces }),
      ...(workoutBlocks.length === 0 ? {} : { workoutBlocks }),
      ...(workoutThreshold === undefined || workoutThreshold === 'mixed'
        ? {}
        : { workoutThreshold }),
      ...(replans.length === 0 ? {} : { replans }),
      // A count the checkpoint carried when this recorder was rebuilt from it:
      // written on, so a second recovery says the record has a gap.
      ...(replansSoFar.dropped === undefined ? {} : { replansDropped: replansSoFar.dropped }),
      ...(openWorld ? { openWorld: true } : {}),
    };
  }

  /** The latest instant any workout block has been run on to, or nought with none. */
  function lastBlockEnd(): number {
    let latest = 0;
    for (const block of workoutBlocks) {
      if (block.outcome !== 'skipped') latest = Math.max(latest, block.to.at);
    }
    return latest;
  }

  function storedState(): RecordingStoredState {
    // `idle` never reaches disk. `start` writes its header *after* the
    // transition, and `flush` returns before writing anything while the session
    // has not started, so the fallback below is what makes this a total
    // function rather than a state anything can produce.
    return session.state === 'idle' ? 'recording' : session.state;
  }

  /**
   * Runs a write, and turns a failure into a *state* rather than an exception.
   *
   * @returns whether the write landed.
   */
  async function attempt(write: () => Promise<unknown>): Promise<boolean> {
    if (storageState === 'quota-exceeded') {
      // Terminal. Retrying costs a flush window and fails identically, and the
      // ride is still whole in memory.
      return false;
    }
    try {
      await write();
      storageState = 'ok';
      storageError = undefined;
      return true;
    } catch (error: unknown) {
      storageError = error instanceof Error ? error : new Error(String(error));
      storageState = isQuotaExceeded(error) ? 'quota-exceeded' : 'failed';
      return false;
    }
  }

  /**
   * Removes this recording, and deliberately **not** through {@link attempt}.
   *
   * A delete is not a write: it is the operation that frees the space the quota
   * latch is reporting, so latching it off is latching off the remedy. It is
   * also the only path that removes a stored GPS trace, and a discard that
   * silently did nothing would leave one on the device after the rider asked
   * for it to go.
   *
   * A success does not clear `storageState`: the device may still be full, and
   * one row deleted does not prove the next chunk fits. What it clears is the
   * recording.
   *
   * @returns whether the delete ran without error.
   */
  async function attemptDelete(): Promise<boolean> {
    try {
      await store.deleteRecordingSession(athleteId, sessionId);
      return true;
    } catch (error: unknown) {
      storageError = error instanceof Error ? error : new Error(String(error));
      storageState = isQuotaExceeded(error) ? 'quota-exceeded' : 'failed';
      return false;
    }
  }

  const recorder: Recorder = {
    sessionId,
    session,
    get storageState() {
      return storageState;
    },
    get storageError() {
      return storageError;
    },
    get flushedThrough() {
      return cursor.flushedThrough;
    },
    get checkpoints() {
      return cursor.checkpoints;
    },
    sampleInterval,
    get courseLaps() {
      return courseLaps;
    },
    noteCourseLap(lap: RecordedCourseLap): void {
      courseLaps = [...courseLaps, lap];
      openCourseLap = undefined;
      const startedAt = session.startedAt;
      if (startedAt === undefined || !cursor.headerWritten) {
        // No header on disk yet: the next flush writes one, laps and all.
        return;
      }
      void attempt(async () => store.putRecordingSession(header(startedAt, session.timeline)));
    },
    get openCourseLap() {
      return openCourseLap;
    },
    noteOpenCourseLap(lap: RecordedCourseLap | undefined): void {
      openCourseLap = lap;
    },
    get roomRaces() {
      return roomRaces;
    },
    noteRoomRace(race: RoomRaceFact): void {
      roomRaces = [...roomRaces, race];
    },
    get lapRaces() {
      return lapRaces;
    },
    noteLapRace(race: LapRaceModelRecord): void {
      lapRaces = [...lapRaces, race];
    },
    get workoutBlocks() {
      return workoutBlocks;
    },
    noteWorkoutBlocks(blocks: readonly RecordedWorkoutBlock[]): void {
      workoutBlocks = blocks;
    },
    get workoutThreshold() {
      return workoutThreshold === 'mixed' ? undefined : workoutThreshold;
    },
    noteWorkoutThreshold(threshold: Watts): void {
      if (workoutThreshold === undefined) workoutThreshold = threshold;
      else if (workoutThreshold !== threshold) workoutThreshold = 'mixed';
    },
    get replans() {
      return replans;
    },
    get replansDropped() {
      return replansSoFar.dropped;
    },
    noteReplans(records: readonly ReplanRecord[]): void {
      replans = records;
    },
    get openWorld() {
      return openWorld;
    },
    noteOpenWorld(): void {
      if (openWorld) return;
      openWorld = true;
      const startedAt = session.startedAt;
      if (startedAt === undefined || !cursor.headerWritten) {
        // No header on disk yet: the next flush writes one, mark and all.
        return;
      }
      void attempt(async () => store.putRecordingSession(header(startedAt, session.timeline)));
    },

    async start(at: UnixSeconds): Promise<void> {
      session.start(at);
      lastFlushAt = at;
      // The header goes down before a single sample does, so a crash one second
      // into a ride leaves something `listRecordingSessions` can offer back
      // rather than orphaned chunks nothing points at.
      cursor.headerWritten = await attempt(async () => store.putRecordingSession(header(at, at)));
    },

    observe(measurement: SensorMeasurement): RecordingOutcome {
      const { device, capability } = measurement;
      const at = arrivals.place(`${device.transport}/${device.id}/${capability}`, measurement.at);
      return session.observe({ ...readingFor(measurement), at });
    },

    observeReading(reading: RideReading): RecordingOutcome {
      return session.observe(reading);
    },

    async tick(now: UnixSeconds): Promise<void> {
      session.advanceTo(now);
      lastFlushAt ??= now;
      if (now - lastFlushAt >= flushInterval) {
        lastFlushAt = now;
        await recorder.flush();
      }
    },

    async pause(at: UnixSeconds): Promise<void> {
      session.pause(at);
      // Checkpointed immediately: a pause changes the header, and a crash
      // during a pause must not come back as moving time.
      await recorder.flush();
    },

    async resume(at: UnixSeconds): Promise<void> {
      session.resume(at);
      lastFlushAt = at;
      await recorder.flush();
    },

    async stop(at: UnixSeconds): Promise<void> {
      session.stop(at);
      await recorder.flush();
    },

    async flush(): Promise<number> {
      const startedAt = session.startedAt;
      if (startedAt === undefined) {
        // Nothing has been recorded, so there is nothing to checkpoint and no
        // header worth writing: a row claiming a recording that never started
        // would be offered back to the rider as a ride to recover.
        return 0;
      }
      const from = cursor.flushedThrough;
      // Once stopped there is nothing left that can change, so the final open
      // slot is written too. Before then, only the sealed prefix is.
      const to = session.state === 'stopped' ? session.sampleCount : session.sealedCount;

      if (!cursor.headerWritten) {
        cursor.headerWritten = await attempt(async () =>
          store.putRecordingSession(header(startedAt, session.timeline)),
        );
        if (!cursor.headerWritten) {
          return 0;
        }
      }

      if (to > from) {
        const slice = session.slice(from, to);
        const chunk: NewRecordingChunk = {
          sessionId,
          athleteId,
          seq: cursor.checkpoints,
          fromIndex: slice.fromIndex,
          sampleCount: slice.sampleCount,
          // `RecordedChannels<StreamChannelValue>` *is* `StreamChannels`, with
          // no cast: the engine was instantiated at the store's own channel map
          // precisely so that this is an assignment and not a conversion. A
          // conversion here would be a fifth place for a sample to be lost
          // between the two, and the linter proves there is none by rejecting
          // the assertion that used to be here as unnecessary.
          channels: slice.channels,
        };
        const written = await attempt(async () => store.appendRecordingChunk(chunk));
        if (!written) {
          // The cursor does not move. A transient failure retries this same
          // window on the next tick; a quota failure never tries again, and the
          // samples stay in memory where the rider can still finish the ride.
          return 0;
        }
        cursor.checkpoints += 1;
        cursor.flushedThrough = to;
      }

      // The header last, and only once the chunk it accounts for is down. A
      // header claiming a state its chunks do not support is the half-written
      // shape this ordering exists to avoid.
      await attempt(async () => store.putRecordingSession(header(startedAt, session.timeline)));
      return to - from;
    },

    async discard(): Promise<boolean> {
      return attemptDelete();
    },

    async markSaved(activity: ActivityId): Promise<boolean> {
      savedAs = activity;
      const startedAt = session.startedAt;
      if (startedAt === undefined) {
        // Nothing was ever written, so there is no header to stamp — and an
        // empty recording is discarded rather than saved anyway.
        return false;
      }
      return attempt(async () => store.putRecordingSession(header(startedAt, session.timeline)));
    },
  };

  return recorder;
}

/**
 * Whether a rejection is the browser saying the device is full.
 *
 * `DOMException` with `name === 'QuotaExceededError'` is what IndexedDB raises,
 * and Dexie wraps it in its own error while preserving the name. Matched on
 * `name` rather than with `instanceof DOMException` for that reason, and
 * because `DOMException` is not constructible in every environment this code is
 * tested in.
 */
function isQuotaExceeded(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const named = error as { name?: unknown; inner?: unknown };
  if (named.name === 'QuotaExceededError') {
    return true;
  }
  // Dexie hangs the originating error on `inner` rather than on `cause`.
  return typeof named.inner === 'object' && named.inner !== null
    ? (named.inner as { name?: unknown }).name === 'QuotaExceededError'
    : false;
}
