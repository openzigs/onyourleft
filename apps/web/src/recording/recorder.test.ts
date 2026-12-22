// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #46's acceptance criteria, against the real IndexedDB store.
 *
 * ## Every criterion here is a round trip that discards the recorder first
 *
 * #46 names the trap by name: *"the natural test appends samples, then asserts
 * against the recorder's in-memory buffer. That test passes whether or not a
 * single byte reached durable storage."* So no assertion below reads a
 * **sample** out of `recorder.session`. The recorder object is **dropped**,
 * every connection is closed, and what is asserted is what a fresh handle can
 * produce — which is what a rider gets back after a crash.
 *
 * The exception, and it is not the trap: a handful of cases read the recorder's
 * own **counters** — `storageState`, `clockRegressions`, `dropped` — because
 * there the counter *is* the subject, and each of those cases still reads the
 * ride itself back off disk.
 *
 * `@onyourleft/store/testing`'s harness supplies that guarantee mechanically:
 * its `read` discards every open handle before it opens another, so there is no
 * code these tests could write that reads through the connection that wrote.
 */

import {
  beatsPerMinute,
  metres,
  metresPerSecond,
  revolutionsPerMinute,
  seconds,
  unixSeconds,
  watts,
  type BeatsPerMinute,
  type MetresPerSecond,
  type ReplanRecord,
  type UnixSeconds,
  type Watts,
} from '@onyourleft/domain';
import {
  decodeFitActivity,
  encodeFitActivity,
  FILE_TYPE_ACTIVITY,
  type FitRecord,
} from '@onyourleft/fit';
import { deviceId, WEB_BLUETOOTH, type SensorMeasurement } from '@onyourleft/sensors';
import {
  activityId,
  athleteId,
  recordingSessionId,
  type RecordedCourseLap,
  type RecordedWorkoutBlock,
  type RecordingSessionId,
} from '@onyourleft/store';
import {
  assertRecordingRecovers,
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RideReading, RiderPresence } from './channels';
import { rideToSave, saveFinishedRide } from './finish';
import {
  createRecorder,
  listRecoverableRecordings,
  MAX_DATA_LOSS_SECONDS,
  maxDataLossSeconds,
  recoverRecorder,
  type Recorder,
  type RecordingCheckpointStore,
} from './recorder';

const T0 = 1_700_000_000;

let harness: StoreHarness;
let sessionCounter = 0;

beforeEach(async () => {
  sessionCounter = 0;
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

function nextSessionId(): RecordingSessionId {
  sessionCounter += 1;
  return recordingSessionId(`ride-${String(sessionCounter)}`);
}

/**
 * A checkpoint store that routes every call through the harness.
 *
 * Deliberately holds no handle of its own: it asks the harness for one on every
 * call, so `harness.discard()` — the closest a test gets to killing the tab —
 * really does take the recorder's connection with it.
 */
function harnessStore(): RecordingCheckpointStore {
  return {
    putRecordingSession: async (record) =>
      harness.write(async (store) => store.putRecordingSession(record)),
    appendRecordingChunk: async (chunk) =>
      harness.write(async (store) => store.appendRecordingChunk(chunk)),
    readRecordingSessions: async (owner) =>
      harness.write(async (store) => store.readRecordingSessions(owner)),
    recoverRecording: async (owner, id) =>
      harness.write(async (store) => store.recoverRecording(owner, id)),
    deleteRecordingSession: async (owner, id) =>
      harness.write(async (store) => store.deleteRecordingSession(owner, id)),
  };
}

function at(offset: number): UnixSeconds {
  return unixSeconds(T0 + offset);
}

function powerReading(offset: number, value: number): RideReading {
  return { channel: 'power', value: watts(value), at: at(offset) };
}

function speedReading(offset: number, value: number): RideReading {
  return { channel: 'speed', value: metresPerSecond(value), at: at(offset) };
}

/**
 * The speed `ride` feeds every second.
 *
 * It is fed so that every case here has a movement signal that does not depend
 * on the power it records: since #4101 power above nought is movement too, and
 * a case that feeds 0 W or nothing must not make auto-pause silently the
 * subject. Auto-pause has its own cases below.
 */
const RIDING_SPEED = metresPerSecond(9);

function newRecorder(overrides: Partial<Parameters<typeof createRecorder>[0]> = {}): Recorder {
  return createRecorder({
    store: harnessStore(),
    athleteId: ATHLETE_A,
    sessionId: nextSessionId(),
    sampleInterval: seconds(1),
    ...overrides,
  });
}

/**
 * Rides `duration` seconds, feeding power every second and a movement signal
 * with it, with an optional heart-rate dropout.
 *
 * @returns the samples that were *offered*, so a test can compare what survived
 * against what was ridden rather than against what the recorder says it holds.
 */
async function ride(
  recorder: Recorder,
  duration: number,
  options: { readonly dropoutFrom?: number; readonly dropoutCount?: number } = {},
): Promise<{
  power: Watts[];
  heartRate: (BeatsPerMinute | undefined)[];
  speed: MetresPerSecond[];
}> {
  const power: Watts[] = [];
  const heartRate: (BeatsPerMinute | undefined)[] = [];
  const speed: MetresPerSecond[] = [];
  const dropoutFrom = options.dropoutFrom ?? -1;
  const dropoutCount = options.dropoutCount ?? 0;

  await recorder.start(at(0));
  for (let t = 0; t < duration; t += 1) {
    const watt = watts(offeredWatt(t));
    recorder.observeReading({ channel: 'power', value: watt, at: at(t) });
    recorder.observeReading(speedReading(t, 9));
    power[t] = watt;
    speed[t] = RIDING_SPEED;
    const dropped = t >= dropoutFrom && t < dropoutFrom + dropoutCount;
    if (!dropped) {
      const beats = beatsPerMinute(140 + (t % 20));
      recorder.observeReading({ channel: 'heartRate', value: beats, at: at(t) });
      heartRate[t] = beats;
    } else {
      heartRate[t] = undefined;
    }
    await recorder.tick(at(t));
  }
  return { power, heartRate, speed };
}

describe('a whole ride survives the tab being killed', () => {
  it('reinstantiates a 60-minute ride from local storage alone, in order and with gaps intact', async () => {
    const recorder = newRecorder();
    const offered = await ride(recorder, 3_600, { dropoutFrom: 600, dropoutCount: 30 });
    await recorder.stop(at(3_599));

    const sessionId = recorder.sessionId;
    const connectionsBefore = harness.connectionsOpened;

    // Everything in memory is gone from here on. `assertRecordingRecovers`
    // closes every connection before it reads, so nothing below can be served
    // by the handle that wrote.
    const recovered = await assertRecordingRecovers(harness, ATHLETE_A, sessionId, {
      sampleCount: 3_600,
      channels: { power: offered.power, heartRate: offered.heartRate, speed: offered.speed },
    });

    expect(harness.connectionsOpened).toBeGreaterThan(connectionsBefore);
    expect(recovered.startedAt).toBe(at(0));
    expect(recovered.state).toBe('stopped');
    expect(recovered.chunksAfterGap).toBe(0);
    // The thirty-second dropout came back as absence, not as thirty seconds at
    // 0 bpm. A recovery that filled its gaps would read as a complete ride.
    expect(recovered.channels.heartRate?.slice(600, 630)).toEqual(
      new Array<undefined>(30).fill(undefined),
    );
    expect(recovered.channels.heartRate?.[599]).toBe(159);
    expect(recovered.channels.heartRate?.[630]).toBe(150);
  });

  it('offers the interrupted ride back through the recovery list', async () => {
    const recorder = newRecorder();
    await ride(recorder, 60);

    await harness.discard();
    const listed = await listRecoverableRecordings(harnessStore(), ATHLETE_A);
    expect(listed.sessions.map((row) => row.id)).toEqual([recorder.sessionId]);
    expect(listed.sessions[0]?.state).toBe('recording');
    expect(listed.unreadable).toEqual([]);
  });
});

describe('gap versus zero, from the recorder to the bytes of a FIT file', () => {
  it('keeps a dropout absent and a coasting zero a zero, through storage and #31’s encoder', async () => {
    // #45's first acceptance criterion asks for the distinction to survive
    // "both in the in-memory series and in the FIT file written by #31", and
    // #31 landed in #136 — so this is the whole span: recorder → IndexedDB →
    // a fresh connection → `encodeFitActivity` → bytes → `decodeFitActivity`.
    //
    // The one thing this test must not do is read `recorder.session`: the
    // series it encodes comes back off disk on a connection this process never
    // wrote through.
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 120; t += 1) {
      // The rider coasts from t=30 to t=59: **zero power is a reading**.
      recorder.observeReading(powerReading(t, t >= 30 && t < 60 ? 0 : 220));
      recorder.observeReading(speedReading(t, 9));
      // The strap drops over exactly the same window: **no heart rate is an
      // absence**. Same slots, opposite meanings — that is the whole criterion.
      if (t < 30 || t >= 60) {
        recorder.observeReading({ channel: 'heartRate', value: beatsPerMinute(150), at: at(t) });
      }
      await recorder.tick(at(t));
    }
    await recorder.stop(at(119));
    const sessionId = recorder.sessionId;

    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, sessionId),
    );
    const power = recovered?.channels.power ?? [];
    const heartRate = recovered?.channels.heartRate ?? [];

    // Off disk first, because a file encoded from a series that had already
    // lost the distinction would still pass every assertion below.
    expect(recovered?.sampleCount).toBe(120);
    expect(power[45]).toBe(0);
    expect(heartRate[45]).toBeUndefined();

    // The one mapping this criterion needs: an absent sample writes no field,
    // and a zero writes a zero. `undefined` is what the encoder is told to omit
    // and there is no sentinel anywhere in between.
    const records: FitRecord[] = [];
    for (let index = 0; index < (recovered?.sampleCount ?? 0); index += 1) {
      records.push({
        timestamp: { kind: 'instant', instant: at(index) },
        position: undefined,
        altitude: undefined,
        distance: undefined,
        speed: undefined,
        heartRate: heartRate[index],
        cadence: undefined,
        power: power[index],
        temperature: undefined,
        developerFields: [],
      });
    }

    // A `file_id`, because a ride exported without one is a file no strict
    // reader will take: the encoder reports `missing-file-id` and the empty
    // fault list asserted below is what would have hidden it.
    const encoded = encodeFitActivity({
      fileId: {
        type: FILE_TYPE_ACTIVITY,
        manufacturer: 255,
        product: 1,
        serialNumber: 1,
        timeCreated: { kind: 'instant', instant: at(0) },
      },
      records,
    });
    const decoded = decodeFitActivity(encoded.bytes);
    expect(encoded.faults).toEqual([]);
    expect(decoded.faults).toEqual([]);
    expect(decoded.activity.records).toHaveLength(120);

    for (let index = 30; index < 60; index += 1) {
      const record = decoded.activity.records[index];
      // In the file itself: heart rate is *absent*, not zero and not
      // interpolated, over exactly the seconds power is a genuine zero.
      expect(record?.heartRate).toBeUndefined();
      expect(record?.power).toBe(0);
    }
    expect(decoded.activity.records[29]?.heartRate).toBe(150);
    expect(decoded.activity.records[60]?.heartRate).toBe(150);
    expect(decoded.activity.records[29]?.power).toBe(220);
    // Thirty absent heart-rate seconds in the file, and not one more; and no
    // power sample was lost to the encoder at all.
    expect(
      decoded.activity.records.filter((record) => record.heartRate === undefined),
    ).toHaveLength(30);
    expect(decoded.activity.records.filter((record) => record.power === undefined)).toHaveLength(0);
  });
});

describe('the data-loss bound between checkpoints', () => {
  it('never holds more than the stated bound in memory alone', async () => {
    const recorder = newRecorder();
    await recorder.start(at(0));

    let worst = 0;
    for (let t = 0; t < 300; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
      // Everything the tab holds that the disk does not. If the tab died right
      // now, this is exactly what the rider would lose.
      worst = Math.max(worst, recorder.session.sampleCount - recorder.flushedThrough);
    }

    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThanOrEqual(MAX_DATA_LOSS_SECONDS);
  });

  it('loses no more than the bound when the tab really dies, measured against disk', async () => {
    const recorder = newRecorder();
    const offered = await ride(recorder, 304);
    const sessionId = recorder.sessionId;
    const heldInMemory = recorder.session.sampleCount - recorder.flushedThrough;

    // The tab dies here: no `stop`, no final flush.
    await harness.discard();

    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, sessionId),
    );
    const lost = offered.power.length - (recovered?.sampleCount ?? 0);

    expect(lost).toBeLessThanOrEqual(MAX_DATA_LOSS_SECONDS);
    // The recorder's own accounting agrees with the disk, which is what makes
    // `flushedThrough` safe for a UI to show.
    expect(recovered?.sampleCount).toBe(recorder.flushedThrough);
    expect(lost).toBe(heldInMemory);
    // What did survive is the ride, not a plausible-looking prefix.
    expect(recovered?.channels.power?.slice(0, 10)).toEqual(offered.power.slice(0, 10));
  });
});

describe('the data-loss bound for a recorder that is not at the defaults', () => {
  it('is the bound this recorder was built with, which the constant would understate', async () => {
    // Both terms of the bound are per-recorder options, so a recorder that
    // checkpoints every thirty seconds risks thirty-three and not eight. The
    // interesting assertion is the last one: at this configuration the constant
    // is *wrong*, so a UI quoting it would be telling the rider a number the
    // recorder does not honour.
    const flushIntervalSeconds = 30;
    const bound = maxDataLossSeconds({ flushIntervalSeconds });
    const recorder = newRecorder({ flushIntervalSeconds });
    // Long enough to have checkpointed ten times, and stopping just short of
    // the eleventh — which is where the loss is at its worst.
    const offered = await ride(recorder, 329);
    const sessionId = recorder.sessionId;

    // The tab dies here: no `stop`, no final flush.
    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, sessionId),
    );
    const lost = offered.power.length - (recovered?.sampleCount ?? 0);

    expect(lost).toBeLessThanOrEqual(bound);
    expect(lost).toBeGreaterThan(MAX_DATA_LOSS_SECONDS);
    expect(bound).toBe(33);
    expect(maxDataLossSeconds()).toBe(MAX_DATA_LOSS_SECONDS);
  });
});

describe('a device clock corrected backwards mid-ride', () => {
  it('costs the rewound seconds, and counts them where a UI can read them', async () => {
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 120; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }

    // NTP pulls the clock back sixty seconds. The ride carries on, ticking and
    // notifying with the corrected time.
    for (let t = 60; t < 120; t += 1) {
      recorder.observeReading(powerReading(t, 999));
      await recorder.tick(at(t));
    }
    await recorder.stop(at(120));
    const sessionId = recorder.sessionId;

    // The loss is real and it is *counted*: this is the exception to the
    // eight-second bound, and a rider can be told about it.
    expect(recorder.session.clockRegressions).toBeGreaterThan(0);
    expect(recorder.session.dropped.late).toBeGreaterThan(0);

    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, sessionId),
    );
    // What is on disk is the ride as first recorded — one sample per second, in
    // order, with the rewound readings dropped rather than overwriting the
    // seconds they collided with. The exception is the two seconds still inside
    // the late tolerance when the clock stepped: those slots were open, so the
    // newest value for them wins, which is the tolerance doing its job and not
    // the rewind winning.
    const power = recovered?.channels.power ?? [];
    expect(recovered?.sampleCount).toBe(121);
    expect(power[80]).toBe(200);
    expect(power.slice(0, 118).filter((sample) => sample === 999)).toEqual([]);
    expect(power.filter((sample) => sample === 999)).toHaveLength(2);
  });
});

describe('a notification that arrives late', () => {
  it('still reaches the disk, because a slot is not flushed until it is sealed', async () => {
    // A strap whose notification is stamped one second behind the recorder's
    // own clock — the ordinary case, not a fault. Flushing the open slots would
    // put those seconds on disk before their samples exist, and every late
    // sample would then be recorded in memory and never written.
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 60; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      if (t >= 1) {
        expect(
          recorder.observeReading({
            channel: 'heartRate',
            value: beatsPerMinute(140 + (t % 10)),
            at: at(t - 1),
          }),
        ).toBe('recorded');
      }
      await recorder.tick(at(t));
    }
    await recorder.stop(at(59));

    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recorder.sessionId),
    );
    expect(recovered?.sampleCount).toBe(60);
    // Every late sample is on disk, at the second it belongs to.
    for (let t = 0; t < 59; t += 1) {
      expect(recovered?.channels.heartRate?.[t]).toBe(140 + ((t + 1) % 10));
    }
  });
});

describe('a recovered ride can be continued, not merely read', () => {
  it('resumes into the same recording and keeps writing to the same rows', async () => {
    const first = newRecorder();
    await ride(first, 120);
    const sessionId = first.sessionId;
    const flushedBefore = first.flushedThrough;

    await harness.discard();

    const resumed = await recoverRecorder({
      store: harnessStore(),
      athleteId: ATHLETE_A,
      sessionId,
    });
    expect(resumed).toBeDefined();
    const recorder = resumed?.recorder;
    if (recorder === undefined) {
      throw new Error('the recovered recorder is the subject of this test');
    }

    // Paused, with the crash recorded as an automatic pause: the rider was not
    // pedalling while the tab was dead.
    expect(recorder.session.state).toBe('paused');
    expect(recorder.session.pauseReason).toBe('automatic');
    expect(recorder.flushedThrough).toBe(flushedBefore);

    // Five minutes later they reopen the tab and carry on.
    await recorder.resume(at(420));
    for (let t = 420; t < 480; t += 1) {
      recorder.observeReading(powerReading(t, 250));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    await recorder.stop(at(479));

    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, sessionId),
    );
    expect(recovered?.sampleCount).toBe(480);
    expect(recovered?.state).toBe('stopped');
    // The first ride's samples, the crash gap, and the continuation — one
    // series on one grid, with no shift at the join.
    expect(recovered?.channels.power?.[10]).toBe(offeredWatt(10));
    expect(recovered?.channels.power?.[300]).toBeUndefined();
    expect(recovered?.channels.power?.[460]).toBe(250);
    expect(recovered?.chunksAfterGap).toBe(0);
    // The interruption is paused time, not moving time.
    expect(recorder.session.pausedTime).toBeGreaterThanOrEqual(300);
  });

  it('finds nothing to recover for a recording that was never started', async () => {
    await expect(
      recoverRecorder({
        store: harnessStore(),
        athleteId: ATHLETE_A,
        sessionId: recordingSessionId('never'),
      }),
    ).resolves.toBeUndefined();
  });

  it('discards a recovered recording when the rider declines it', async () => {
    const recorder = newRecorder();
    await ride(recorder, 30);
    const sessionId = recorder.sessionId;

    await recorder.discard();

    await harness.discard();
    await expect(
      harness.read(async (store) => store.recoverRecording(ATHLETE_A, sessionId)),
    ).resolves.toBeUndefined();
    await expect(
      harness.read(async (store) => store.listRecordingSessions(ATHLETE_A)),
    ).resolves.toEqual([]);
  });
});

describe('#1419 — a lap that ends closes the lap in progress', () => {
  function courseLap(from: number, to: number): RecordedCourseLap {
    return {
      from: { at: at(from), movingTime: seconds(from) },
      to: { at: at(to), movingTime: seconds(to) },
      distance: metres(100 * (to - from)),
    };
  }

  /**
   * Thirty seconds ridden, then the lap in progress noted, `then` run, and the
   * recording stopped: what the header on disk holds.
   *
   * ⚠️ The lap in progress is placed AFTER the completed lap noted below, so
   * the store's own read rule (a lap in progress that began before the last
   * completed lap ended is dropped) cannot hide a recorder that forgot to
   * clear it.
   */
  async function headerAfter(then: (recorder: Recorder) => void) {
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 30; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    recorder.noteOpenCourseLap({ ...courseLap(20, 25), partial: true });
    then(recorder);
    await recorder.stop(at(30));
    await harness.discard();
    return harness.read(async (store) => store.recoverRecording(ATHLETE_A, recorder.sessionId));
  }

  it('keeps the lap in progress on the header while no lap has ended', async () => {
    const recovered = await headerAfter(() => undefined);
    expect(recovered?.openCourseLap).toStrictEqual({ ...courseLap(20, 25), partial: true });
  });

  it('writes no lap in progress once a lap has ended', async () => {
    const recovered = await headerAfter((recorder) => {
      recorder.noteCourseLap(courseLap(0, 10));
    });
    expect(recovered?.courseLaps).toStrictEqual([courseLap(0, 10)]);
    expect(recovered).not.toHaveProperty('openCourseLap');
  });
});

describe('#1319 — the workout blocks go out on the header', () => {
  const block = { kind: 'free-ride', seconds: seconds(60) } as const;
  const ridden = (from: number, to: number): RecordedWorkoutBlock => ({
    outcome: 'cut-short',
    block,
    from: { at: at(from), movingTime: seconds(from) },
    to: { at: at(to), movingTime: seconds(to) },
  });

  it('are on disk after a flush, and a recorder rebuilt from it starts with them', async () => {
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 10; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      await recorder.tick(at(t));
    }
    // ⚠️ Run on to a mark AHEAD of the instant the header is written: the
    // session's clock can be, and a header stamped before its last block's
    // end would have the store drop the list.
    recorder.noteWorkoutBlocks([ridden(2, 5), { outcome: 'skipped', block }, ridden(5, 13)]);
    await recorder.stop(at(10));
    await harness.discard();

    const rebuilt = await recoverRecorder({
      store: harnessStore(),
      athleteId: ATHLETE_A,
      sessionId: recorder.sessionId,
    });
    expect(rebuilt?.recovered.workoutBlocks).toStrictEqual([
      ridden(2, 5),
      { outcome: 'skipped', block },
      ridden(5, 13),
    ]);
    expect(rebuilt?.recorder.workoutBlocks).toStrictEqual(rebuilt?.recovered.workoutBlocks);
  });
});

describe('#1328 — a re-plan record the checkpoint could not keep stays counted', () => {
  const REFUSED: ReplanRecord = { decision: 'refused', rule: 'P4', at: seconds(T0 + 5) };
  /** A record from a build that knew a move this one does not: the store drops it, and counts it. */
  const FROM_A_LATER_BUILD = {
    decision: 'accepted',
    move: { kind: 'set-watts', watts: 400 },
    reason: 'heart-rate-high',
    revision: 2,
    at: T0 + 6,
  } as unknown as ReplanRecord;

  it('through a ride continued after one crash, and recovered after a second', async () => {
    const first = newRecorder();
    await first.start(at(0));
    for (let t = 0; t < 10; t += 1) {
      first.observeReading(powerReading(t, 200));
      first.observeReading(speedReading(t, 9));
      await first.tick(at(t));
    }
    first.noteReplans([REFUSED, FROM_A_LATER_BUILD]);
    await first.flush();
    const sessionId = first.sessionId;
    await harness.discard();

    const once = await recoverRecorder({ store: harnessStore(), athleteId: ATHLETE_A, sessionId });
    const continued = once?.recorder;
    if (continued === undefined) throw new Error('the recovered recorder is the subject');
    expect(continued.replans).toStrictEqual([REFUSED]);
    expect(continued.replansDropped).toBe(1);

    // Continued, written again — the record it still holds reads, so only the
    // count it carried can say there was a second — and the tab dies again.
    await continued.resume(at(60));
    for (let t = 60; t < 70; t += 1) {
      continued.observeReading(powerReading(t, 200));
      continued.observeReading(speedReading(t, 9));
      await continued.tick(at(t));
    }
    await continued.flush();
    await harness.discard();

    const twice = await recoverRecorder({ store: harnessStore(), athleteId: ATHLETE_A, sessionId });
    expect(twice?.recovered.sampleCount).toBeGreaterThan(60);
    expect(twice?.recovered.replans).toStrictEqual([REFUSED]);
    expect(twice?.recovered.replansDropped).toBe(1);
    expect(twice?.recorder.replansDropped).toBe(1);
  });
});

describe('#3088 — the open-world mark goes out on the header', () => {
  /**
   * {@link harnessStore}, holding on to every header write, so a test can wait
   * for one the recorder does not await rather than guess how long it takes.
   */
  function trackedStore(): { store: RecordingCheckpointStore; settled: () => Promise<unknown> } {
    const inner = harnessStore();
    const writes: Promise<unknown>[] = [];
    return {
      store: {
        ...inner,
        putRecordingSession: async (record) => {
          const write = inner.putRecordingSession(record);
          writes.push(write);
          return write;
        },
      },
      settled: async () => Promise.all(writes),
    };
  }

  it('is on disk at once, with no flush after it, and a recorder rebuilt from it keeps it through a second crash', async () => {
    const tracked = trackedStore();
    const recorder = newRecorder({ store: tracked.store });
    await recorder.start(at(0));
    for (let t = 0; t < 3; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    recorder.noteOpenWorld();
    expect(recorder.openWorld).toBe(true);
    // No tick, flush or stop after the mark: only its own header write.
    await tracked.settled();
    const sessionId = recorder.sessionId;
    await harness.discard();

    const once = await recoverRecorder({ store: harnessStore(), athleteId: ATHLETE_A, sessionId });
    expect(once?.recovered.openWorld).toBe(true);
    const continued = once?.recorder;
    if (continued === undefined) throw new Error('the recovered recorder is the subject');
    expect(continued.openWorld).toBe(true);

    // Continued, written again by the rebuilt recorder, and the tab dies again.
    await continued.resume(at(60));
    for (let t = 60; t < 70; t += 1) {
      continued.observeReading(powerReading(t, 200));
      continued.observeReading(speedReading(t, 9));
      await continued.tick(at(t));
    }
    await continued.flush();
    await harness.discard();

    const twice = await recoverRecorder({ store: harnessStore(), athleteId: ATHLETE_A, sessionId });
    expect(twice?.recovered.sampleCount).toBeGreaterThan(60);
    expect(twice?.recovered.openWorld).toBe(true);
  });

  it('is absent from a recording never marked', async () => {
    const recorder = newRecorder();
    await ride(recorder, 10);
    await recorder.flush();
    expect(recorder.openWorld).toBe(false);
    await harness.discard();
    const rebuilt = await recoverRecorder({
      store: harnessStore(),
      athleteId: ATHLETE_A,
      sessionId: recorder.sessionId,
    });
    expect(rebuilt?.recovered).not.toHaveProperty('openWorld');
    expect(rebuilt?.recorder.openWorld).toBe(false);
  });
});

describe('two tabs recording at once', () => {
  it('does not let a second tab destroy the first tab’s ride', async () => {
    const first = newRecorder();
    const second = newRecorder();
    expect(first.sessionId).not.toBe(second.sessionId);

    await first.start(at(0));
    await second.start(at(0));
    for (let t = 0; t < 120; t += 1) {
      first.observeReading(powerReading(t, 100 + (t % 10)));
      first.observeReading(speedReading(t, 9));
      second.observeReading(powerReading(t, 300 + (t % 10)));
      second.observeReading(speedReading(t, 9));
      await first.tick(at(t));
      await second.tick(at(t));
    }
    await first.stop(at(119));
    await second.stop(at(119));

    await harness.discard();
    const firstRead = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, first.sessionId),
    );
    const secondRead = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, second.sessionId),
    );

    expect(firstRead?.sampleCount).toBe(120);
    expect(secondRead?.sampleCount).toBe(120);
    expect(firstRead?.channels.power?.[7]).toBe(107);
    expect(secondRead?.channels.power?.[7]).toBe(307);
  });

  it('does not let one athlete’s recorder reach another athlete’s recording', async () => {
    const mine = newRecorder();
    await ride(mine, 30);

    await harness.discard();
    await expect(
      recoverRecorder({
        store: harnessStore(),
        athleteId: ATHLETE_B,
        sessionId: mine.sessionId,
      }),
    ).resolves.toBeUndefined();
    await expect(listRecoverableRecordings(harnessStore(), ATHLETE_B)).resolves.toEqual({
      sessions: [],
      unreadable: [],
    });
  });
});

describe('running out of storage', () => {
  /**
   * A store that refuses every append after `after` of them, the way a full
   * device does — and **counts the attempts**, because "stopped retrying" is a
   * statement about calls made and not about rows written.
   */
  function quotaBoundStore(after: number): {
    store: RecordingCheckpointStore;
    attempts: () => number;
  } {
    const real = harnessStore();
    let appends = 0;
    return {
      attempts: () => appends,
      store: {
        ...real,
        appendRecordingChunk: async (chunk) => {
          appends += 1;
          if (appends > after) {
            throw new DOMException('the device is out of space', 'QuotaExceededError');
          }
          return real.appendRecordingChunk(chunk);
        },
      },
    };
  }

  it('keeps recording, keeps what is already written, and says what happened', async () => {
    const recorder = newRecorder({ store: quotaBoundStore(4).store });
    const offered = await ride(recorder, 120);
    const sessionId = recorder.sessionId;

    // Not thrown out of the ride. The rider is still riding.
    expect(recorder.session.state).toBe('recording');
    expect(recorder.session.sampleCount).toBe(120);
    expect(recorder.storageState).toBe('quota-exceeded');
    expect(recorder.storageError?.name).toBe('QuotaExceededError');
    // Four flushes landed and no more were attempted; the cursor stopped with
    // them rather than pretending the rest are safe.
    expect(recorder.checkpoints).toBe(4);
    expect(recorder.flushedThrough).toBeLessThan(120);

    // The whole series is still in memory, gaps and all — nothing was thrown
    // away to make room.
    expect(recorder.session.series().channels.power).toHaveLength(120);

    // And what did reach the disk is intact and readable, not half a chunk.
    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, sessionId),
    );
    expect(recovered?.sampleCount).toBe(recorder.flushedThrough);
    expect(recovered?.channels.power?.slice(0, 5)).toEqual(offered.power.slice(0, 5));
    expect(recovered?.chunksAfterGap).toBe(0);
  });

  it('stops attempting once quota is refused, because a retry costs a window and fails alike', async () => {
    const bounded = quotaBoundStore(1);
    const recorder = newRecorder({ store: bounded.store });
    await ride(recorder, 60);

    // Two appends: the one that landed, and the one that was refused. Twelve
    // flushes were due over sixty seconds, so the recorder stopped asking after
    // the refusal rather than throwing eleven more at a full device.
    expect(bounded.attempts()).toBe(2);
    expect(recorder.storageState).toBe('quota-exceeded');

    await recorder.flush();
    await recorder.flush();
    expect(bounded.attempts()).toBe(2);
    expect(recorder.checkpoints).toBe(1);
  });

  it('still discards after quota is refused, because a delete is the thing that frees space', async () => {
    // The terminal latch is right for a write and wrong for a delete. A rider
    // told the device is full is being asked to remove something; a discard
    // that silently did nothing would leave the only action the message asks
    // for unavailable, and the row it left behind holds a GPS trace.
    const recorder = newRecorder({ store: quotaBoundStore(1).store });
    await ride(recorder, 60);
    const sessionId = recorder.sessionId;
    expect(recorder.storageState).toBe('quota-exceeded');

    await expect(recorder.discard()).resolves.toBe(true);

    await harness.discard();
    await expect(
      harness.read(async (store) => store.recoverRecording(ATHLETE_A, sessionId)),
    ).resolves.toBeUndefined();
    await expect(
      harness.read(async (store) => store.listRecordingSessions(ATHLETE_A)),
    ).resolves.toEqual([]);
  });

  it('says a discard did not happen rather than returning as though it had', async () => {
    const real = harnessStore();
    const recorder = newRecorder({
      store: {
        ...real,
        deleteRecordingSession: () => Promise.reject(new Error('the transaction was aborted')),
      },
    });
    await ride(recorder, 10);
    const sessionId = recorder.sessionId;

    await expect(recorder.discard()).resolves.toBe(false);
    expect(recorder.storageState).toBe('failed');
    expect(recorder.storageError?.message).toBe('the transaction was aborted');

    // And the recording is still there, which is what the `false` was about.
    await harness.discard();
    await expect(
      harness.read(async (store) => store.recoverRecording(ATHLETE_A, sessionId)),
    ).resolves.toBeDefined();
  });

  it('retries the same window after a transient failure, and catches up', async () => {
    const real = harnessStore();
    let failNext = false;
    const flaky: RecordingCheckpointStore = {
      ...real,
      appendRecordingChunk: async (chunk) => {
        if (failNext) {
          failNext = false;
          throw new Error('the transaction was aborted');
        }
        return real.appendRecordingChunk(chunk);
      },
    };

    const recorder = newRecorder({ store: flaky });
    await recorder.start(at(0));
    for (let t = 0; t < 30; t += 1) {
      recorder.observeReading(powerReading(t, 200 + t));
      recorder.observeReading(speedReading(t, 9));
      // One flush fails, and only one.
      failNext = t === 10;
      await recorder.tick(at(t));
    }
    await recorder.stop(at(29));

    // A transient failure is not terminal: the recorder came back to 'ok' and
    // the window it could not write was written by the next flush.
    expect(recorder.storageState).toBe('ok');
    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recorder.sessionId),
    );
    expect(recovered?.sampleCount).toBe(30);
    expect(recovered?.channels.power?.[10]).toBe(210);
    expect(recovered?.channels.power?.[29]).toBe(229);
  });

  it('writes the header on a later flush when the first attempt failed', async () => {
    // A device that was momentarily busy at the moment `start` ran. The ride is
    // not abandoned for it: the header is retried on the next flush, and once
    // it lands the samples follow — from the beginning of the ride, because the
    // cursor never moved while the writes were failing.
    const real = harnessStore();
    let refuse = true;
    const recorder = newRecorder({
      store: {
        ...real,
        putRecordingSession: async (record) => {
          if (refuse) {
            throw new Error('the transaction was aborted');
          }
          return real.putRecordingSession(record);
        },
      },
    });

    await recorder.start(at(0));
    expect(recorder.storageState).toBe('failed');
    for (let t = 0; t < 6; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    // The first flush could not write the header either, so it wrote no chunk:
    // a chunk pointing at a recording nothing knows about is unreachable.
    expect(recorder.checkpoints).toBe(0);

    refuse = false;
    for (let t = 6; t < 12; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    await recorder.stop(at(11));

    expect(recorder.storageState).toBe('ok');
    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recorder.sessionId),
    );
    expect(recovered?.sampleCount).toBe(12);
    expect(recovered?.channels.power?.[0]).toBe(200);
  });

  it('treats a rejection that is not an object as a plain failure, not as quota', async () => {
    const real = harnessStore();
    const recorder = newRecorder({
      store: {
        ...real,
        appendRecordingChunk: () => {
          // A rejection from a layer below is not guaranteed to be an `Error`,
          // and `isQuotaExceeded` must not read `.name` off a string.
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'the worker went away';
        },
      },
    });
    await recorder.start(at(0));
    for (let t = 0; t < 8; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    expect(recorder.storageState).toBe('failed');
    expect(recorder.storageError?.message).toBe('the worker went away');
  });

  it('does not throw out of start when the header cannot be written', async () => {
    const real = harnessStore();
    const refusing: RecordingCheckpointStore = {
      ...real,
      putRecordingSession: () => {
        throw new DOMException('the device is out of space', 'QuotaExceededError');
      },
    };
    const recorder = newRecorder({ store: refusing });
    await expect(recorder.start(at(0))).resolves.toBeUndefined();
    expect(recorder.session.state).toBe('recording');
    expect(recorder.storageState).toBe('quota-exceeded');
  });
});

describe('#390 — the camera is advisory to the one auto-pause', () => {
  /** The ERG case: a trainer spinning its flywheel and reporting the speed. */
  function erg(recorder: Recorder, t: number): void {
    recorder.observeReading(powerReading(t, 200));
    recorder.observeReading(speedReading(t, 8));
  }

  it('pauses an ERG ride the camera says nobody is on, as the engine’s own automatic pause, on disk', async () => {
    let presence: RiderPresence = 'present';
    const recorder = newRecorder({ presence: () => presence });
    await recorder.start(at(0));
    for (let t = 0; t < 60; t += 1) {
      // The rider walks away at t = 20; the trainer does not notice.
      presence = t < 20 ? 'present' : 'absent';
      erg(recorder, t);
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('paused');
    // ⚠️ The ENGINE's pause, not one of the camera's: an automatic pause
    // backdated to the last movement plus the engine's own interval.
    expect(recorder.session.pauseReason).toBe('automatic');

    await harness.discard();
    const listed = await harness.read(async (store) => store.listRecordingSessions(ATHLETE_A));
    expect(listed[0]?.state).toBe('paused');
    expect(listed[0]?.pauses).toEqual([{ from: at(29), reason: 'automatic' }]);
  });

  it('never pauses a ride because the camera cannot tell', async () => {
    const recorder = newRecorder({ presence: () => 'unknown' });
    await recorder.start(at(0));
    for (let t = 0; t < 60; t += 1) {
      erg(recorder, t);
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('recording');
    expect(recorder.session.movingTime).toBe(59);
  });

  it('lets the rider’s return wake the pause, through the engine’s own wake', async () => {
    let presence: RiderPresence = 'absent';
    const recorder = newRecorder({ presence: () => presence });
    await recorder.start(at(0));
    for (let t = 0; t < 30; t += 1) {
      erg(recorder, t);
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('paused');
    presence = 'present';
    erg(recorder, 30);
    await recorder.tick(at(30));
    expect(recorder.session.state).toBe('recording');
  });

  it('cannot pause a recording that has no auto-pause at all', async () => {
    const recorder = newRecorder({ autoPause: null, presence: () => 'absent' });
    await recorder.start(at(0));
    for (let t = 0; t < 60; t += 1) {
      erg(recorder, t);
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('recording');
  });

  it('carries the camera into a recovered recording too', async () => {
    const first = newRecorder();
    await first.start(at(0));
    erg(first, 0);
    await first.tick(at(0));
    await first.flush();
    await harness.discard();
    const recovered = await recoverRecorder({
      store: harnessStore(),
      athleteId: ATHLETE_A,
      sessionId: first.sessionId,
      presence: () => 'absent',
    });
    const recorder = recovered?.recorder;
    if (recorder === undefined) {
      throw new Error('nothing recovered');
    }
    await recorder.resume(at(5));
    for (let t = 5; t < 40; t += 1) {
      erg(recorder, t);
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('paused');
    expect(recorder.session.pauseReason).toBe('automatic');
  });
});

describe('auto-pause, and power as a movement signal — #4101', () => {
  const RIDE = activityId('ride-power-only');

  /** Stop `recorder` at `t`, save it as the controller does, and read it back off a fresh handle. */
  async function saveAndReadBack(recorder: Recorder, t: number) {
    await recorder.stop(at(t));
    const finished = rideToSave({
      id: RIDE,
      athleteId: ATHLETE_A,
      series: recorder.session.series(),
      elapsedTime: recorder.session.elapsedTime,
      movingTime: recorder.session.movingTime,
      timeZone: 'Europe/London',
      now: at(t + 1),
    });
    const outcome = await harness.write(async (store) => saveFinishedRide(store, finished));
    expect(outcome).toStrictEqual({ status: 'saved', id: RIDE });
    await harness.discard();
    return harness.read(async (store) => store.getActivity(ATHLETE_A, RIDE));
  }

  it('keeps a power-only rider at 200 W recording, and the saved ride counts every second moving', async () => {
    // No speed and no cadence channel at all: a power meter is the only sensor.
    // The game rides this rider on (#4084), so the recording must not stop.
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 40; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('recording');

    const saved = await saveAndReadBack(recorder, 39);
    expect(saved?.elapsedTime).toBe(39);
    expect(saved?.movingTime).toBe(39);
    expect(saved?.averagePower).toBe(200);
  });

  it('pauses a ride that reports 0 W and nothing else, and checkpoints the pause', async () => {
    // A power meter on a bike nobody pedals: 0 W is not movement.
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 40; t += 1) {
      recorder.observeReading(powerReading(t, 0));
      await recorder.tick(at(t));
    }

    expect(recorder.session.state).toBe('paused');
    expect(recorder.session.pauseReason).toBe('automatic');
    // The last tick is at t=39, so 39 seconds elapsed: ten of them moving and
    // the twenty-nine after the back-dated pause not.
    expect(recorder.session.elapsedTime).toBe(39);
    expect(recorder.session.movingTime).toBe(10);
    expect(recorder.session.pausedTime).toBe(29);

    // The pause is on disk, so a crash during it does not come back as moving
    // time — and it is distinguishable from the dropout it looks like.
    await harness.discard();
    const listed = await harness.read(async (store) => store.listRecordingSessions(ATHLETE_A));
    expect(listed[0]?.state).toBe('paused');
    expect(listed[0]?.pauses).toEqual([{ from: at(10), reason: 'automatic' }]);
  });

  it('pauses a power-only ride whose meter goes quiet, ten seconds after its last reading', async () => {
    // The recorder's half of the game's "not live": a stale sensor sends
    // nothing, so its last 200 W stops counting as soon as it stops arriving.
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 40; t += 1) {
      if (t < 10) recorder.observeReading(powerReading(t, 200));
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('paused');
    expect(recorder.session.pauseReason).toBe('automatic');

    const saved = await saveAndReadBack(recorder, 39);
    // Last movement at t=9, paused from t=19: nineteen seconds moving of 39.
    expect(saved?.elapsedTime).toBe(39);
    expect(saved?.movingTime).toBe(19);
  });

  it('keeps recording while cadence says the rider is pedalling, with no speed at all', async () => {
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 40; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading({
        channel: 'cadence',
        value: revolutionsPerMinute(88),
        at: at(t),
      });
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('recording');
    expect(recorder.session.pausedTime).toBe(0);
  });

  it('records nothing while paused, and resumes into the same series', async () => {
    const recorder = newRecorder();
    await recorder.start(at(0));
    for (let t = 0; t < 10; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    await recorder.pause(at(10));
    for (let t = 10; t < 40; t += 1) {
      expect(recorder.observeReading(powerReading(t, 999))).toBe('paused');
      await recorder.tick(at(t));
    }
    await recorder.resume(at(40));
    for (let t = 40; t < 60; t += 1) {
      recorder.observeReading(powerReading(t, 210));
      recorder.observeReading(speedReading(t, 9));
      await recorder.tick(at(t));
    }
    await recorder.stop(at(59));

    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recorder.sessionId),
    );
    expect(recovered?.sampleCount).toBe(60);
    expect(recovered?.channels.power?.[5]).toBe(200);
    // The paused seconds are holes, and the pause list is what says they are a
    // pause and not a dropout.
    expect(recovered?.channels.power?.[25]).toBeUndefined();
    expect(recovered?.channels.power?.[50]).toBe(210);
    expect(recovered?.pauses).toEqual([{ from: at(10), to: at(40), reason: 'manual' }]);
  });
});

describe('a recorder that has not started', () => {
  it('writes nothing at all, so nothing is offered back as a ride to recover', async () => {
    const recorder = newRecorder();
    await expect(recorder.flush()).resolves.toBe(0);
    expect(recorder.checkpoints).toBe(0);

    await harness.discard();
    await expect(
      harness.read(async (store) => store.listRecordingSessions(ATHLETE_A)),
    ).resolves.toEqual([]);
  });
});

describe('turning auto-pause off', () => {
  it('keeps recording a ride with no movement signal at all when asked to', async () => {
    // #50's GPS-only case, and any ride the athlete has told the client not to
    // pause. Passing `null` is the deliberate spelling; omitting the option
    // gets the default policy.
    const recorder = newRecorder({ autoPause: null });
    await recorder.start(at(0));
    for (let t = 0; t < 60; t += 1) {
      recorder.observeReading(powerReading(t, 200));
      await recorder.tick(at(t));
    }
    expect(recorder.session.state).toBe('recording');
    expect(recorder.session.pausedTime).toBe(0);
    expect(recorder.session.movingTime).toBe(59);
  });
});

describe('the recorder as a sensor consumer', () => {
  it('merges a measurement from the sensor abstraction without an adapter in between', async () => {
    const recorder = newRecorder();
    await recorder.start(at(0));

    const measurement: SensorMeasurement = {
      capability: 'power',
      device: { id: deviceId('trainer-1'), transport: WEB_BLUETOOTH },
      at: at(0),
      power: watts(240),
    };
    expect(recorder.observe(measurement)).toBe('recorded');
    await recorder.stop(at(0));

    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recorder.sessionId),
    );
    expect(recovered?.channels.power?.[0]).toBe(240);
  });

  it('places each measurement on its sensor clock, so late and bunched delivery leaves no second empty (#4129)', async () => {
    // A trainer sending power and cadence in one notification and a strap
    // sending heart rate, each about once a second, each delivered after a
    // delay of up to most of a second. Stamped on arrival, that empties about
    // one second in four of every channel. Synthetic throughout: no real ride.
    const trainer = { id: deviceId('trainer-1'), transport: WEB_BLUETOOTH };
    const strap = { id: deviceId('strap-1'), transport: WEB_BLUETOOTH };
    const deliveries: { readonly at: number; readonly measurements: SensorMeasurement[] }[] = [];
    let seed = 4129;
    const random = (): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed / 2 ** 32;
    };
    const duration = 400;
    for (const [device, phase] of [
      [trainer, 0.5],
      [strap, 0.3],
    ] as const) {
      let previous = 0;
      for (let second = 0; second < duration; second += 1) {
        const arrived = Math.max(previous, second + phase + random() * 0.95);
        previous = arrived;
        const stamp = at(arrived);
        deliveries.push({
          at: arrived,
          measurements:
            device === trainer
              ? [
                  { capability: 'power', device, at: stamp, power: watts(offeredWatt(second)) },
                  { capability: 'cadence', device, at: stamp, cadence: revolutionsPerMinute(90) },
                  { capability: 'speed', device, at: stamp, speed: RIDING_SPEED },
                ]
              : [{ capability: 'heart-rate', device, at: stamp, heartRate: beatsPerMinute(140) }],
        });
      }
    }
    deliveries.sort((a, b) => a.at - b.at);

    const recorder = newRecorder();
    await recorder.start(at(0));
    let tick = 1;
    for (const delivery of deliveries) {
      while (tick <= delivery.at) {
        await recorder.tick(at(tick));
        tick += 1;
      }
      for (const measurement of delivery.measurements) {
        expect(recorder.observe(measurement)).toBe('recorded');
      }
    }
    await recorder.stop(at(duration));

    await harness.discard();
    const recovered = await harness.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recorder.sessionId),
    );
    // From the second minute on, once each sensor's clock has a window of
    // arrivals: every second of every channel holds a reading, and each power
    // reading is the one its second was sent with.
    for (let second = 70; second < duration - 1; second += 1) {
      expect(recovered?.channels.power?.[second], `power at ${String(second)} s`).toBe(
        offeredWatt(second),
      );
      expect(recovered?.channels.cadence?.[second], `cadence at ${String(second)} s`).toBe(90);
      expect(recovered?.channels.speed?.[second], `speed at ${String(second)} s`).toBe(9);
      expect(recovered?.channels.heartRate?.[second], `heart rate at ${String(second)} s`).toBe(
        140,
      );
    }
  });

  it('refuses to record for an athlete that does not exist, without ending the ride', async () => {
    const recorder = createRecorder({
      store: harnessStore(),
      athleteId: athleteId('not-an-athlete'),
      sessionId: nextSessionId(),
    });
    await expect(recorder.start(at(0))).resolves.toBeUndefined();
    expect(recorder.storageState).toBe('failed');
    expect(recorder.session.state).toBe('recording');
  });
});

/** The watts `ride` offers at second `t`. Spelled once so a test cannot drift from it. */
function offeredWatt(t: number): number {
  return 180 + (t % 40);
}
