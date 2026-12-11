// SPDX-License-Identifier: Apache-2.0

/**
 * The round-trip assertions — the half of the harness that decides pass or fail.
 *
 * ## Why these are plain functions that throw, and not `expect` calls
 *
 * #28's decisive criterion is that the harness be **proved by deliberately
 * breaking persistence and watching the test go red**. The only way to make
 * that a permanent, mechanical fact rather than a screenshot in a pull request
 * is to run the *same assertion body* twice: once against the real store, where
 * it must pass, and once against a repository that does not persist, where it
 * must throw. That requires the assertions to be values a test can call and
 * wrap, so they live here as functions that throw `RoundTripFailure`, and
 * `harness.test.ts` asserts both directions.
 *
 * Keeping them free of any test framework also means #61's signed records,
 * #34's scoping tests and #7's instance store can use them unchanged, which is
 * the reuse #28 is for.
 *
 * ## What each assertion closes
 *
 * `assertStreamSetRoundTrip` writes through the public path, discards every
 * connection and cache, reads through the public path, and compares
 * sample-for-sample. That single call closes all four causes of the
 * write-succeeds-read-cannot-see-it defect: it cannot be satisfied by a cache
 * (the connection is gone), by an unflushed transaction (the connection is
 * gone), by a write to a store the reader does not consult (the reader is the
 * real public read path), or by asserting against the object the caller built
 * (the comparison is against what came back).
 */

import { verifyRecordSignature, type SignatureVerifier } from '@onyourleft/domain';

import type { StoredActivityRecord } from '../identity';
import type { RecoveredRecording } from '../recording';
import type { StreamChannel, StreamChannels, StreamSet } from '../streams';
import { STREAM_CHANNELS, type NewStreamSet } from '../streams';

import type {
  CameraFrameRecord,
  FramingReferenceRecord,
  SideCameraReportRecord,
  RideWriteUpRecord,
  RouteRecord,
  SyncBaseRecord,
  RiderTextRecord,
  TrustedDeviceKeyRecord,
  WorkoutGoalsRecord,
  SegmentEndpointRecord,
  SegmentRecord,
  WorkoutRecord,
} from '../records';
import type { StoreHarness } from './harness';

/**
 * A round trip did not come back.
 *
 * A distinct class so a test can require *this* failure rather than any
 * failure: a fake that throws on write would also make a naive
 * `expect(...).rejects` pass, and would prove nothing about the read.
 */
export class RoundTripFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoundTripFailure';
  }
}

/**
 * Writes a stream set through the public path, discards every connection, reads
 * it back through the public path, and asserts it is the same set.
 *
 * The athlete and the activity must already exist — `seedAthletes` and
 * `seedRide` in `fixtures.ts` put them there.
 *
 * @returns what came back, so a caller can make further assertions about it.
 * @throws {RoundTripFailure}
 */
export async function assertStreamSetRoundTrip(
  harness: StoreHarness,
  set: NewStreamSet,
): Promise<StreamSet> {
  const read = await harness.roundTrip(
    async (store) => store.putStreamSet(set),
    async (store) => store.getStreamSet(set.athleteId, set.activityId),
  );

  if (read === undefined) {
    throw new RoundTripFailure(
      `the stream set for activity ${set.activityId} was written and reported success, and a ` +
        `fresh connection cannot see it`,
    );
  }
  assertSameStreamSet(set, read);
  return read;
}

/**
 * Compares two stream sets field by field and sample by sample.
 *
 * Exact equality, including for the coordinate channels: the encoding's
 * declared resolution is its contract, and a value on the grid comes back
 * unchanged. A tolerance here would hide exactly the quantisation bug it looks
 * like it is guarding against.
 *
 * @throws {RoundTripFailure}
 */
export function assertSameStreamSet(expected: NewStreamSet, actual: StreamSet): void {
  requireEqual('activityId', expected.activityId, actual.activityId);
  requireEqual('athleteId', expected.athleteId, actual.athleteId);
  requireEqual('startedAt', expected.startedAt, actual.startedAt);
  requireEqual('sampleInterval', expected.sampleInterval, actual.sampleInterval);
  requireEqual('sampleCount', expected.sampleCount, actual.sampleCount);

  for (const channel of STREAM_CHANNELS) {
    const before = expected.channels[channel];
    const after = actual.channels[channel];
    if (before === undefined && after === undefined) {
      continue;
    }
    if (before === undefined) {
      throw new RoundTripFailure(
        `channel ${channel} was not written and came back with ${String(after?.length)} samples`,
      );
    }
    if (after === undefined) {
      throw new RoundTripFailure(`channel ${channel} was written and did not come back at all`);
    }
    assertSameSamples(channel, before, after);
  }
}

/**
 * Compares one channel's samples, gaps included.
 *
 * A gap is `undefined` and a zero is `0`, and this comparison distinguishes
 * them — which is the point of #27's gap criterion. `===` on `undefined` versus
 * `0` is not an accident of the comparison, it is the assertion.
 *
 * @throws {RoundTripFailure}
 */
export function assertSameSamples(
  channel: StreamChannel,
  expected: readonly (number | undefined)[],
  actual: readonly (number | undefined)[],
): void {
  if (expected.length !== actual.length) {
    throw new RoundTripFailure(
      `channel ${channel}: wrote ${String(expected.length)} samples and read back ` +
        `${String(actual.length)}`,
    );
  }
  for (let index = 0; index < expected.length; index += 1) {
    const before = expected[index];
    const after = actual[index];
    if (before === after) {
      continue;
    }
    throw new RoundTripFailure(
      `channel ${channel}, sample ${String(index)}: wrote ${describe(channel, before)} and read ` +
        `back ${describe(channel, after)}`,
    );
  }
}

const COORDINATE_CHANNELS: ReadonlySet<StreamChannel> = new Set<StreamChannel>([
  'latitude',
  'longitude',
  'altitude',
]);

/**
 * Renders a sample for a failure message.
 *
 * ADR 0004 decision D applies to this file too: it is a message that reaches a
 * console and a CI log. A mismatched coordinate is reported as present or
 * absent and nothing more; every other channel keeps its value, which is what
 * makes the message useful for the seven channels where the number is the
 * diagnostic. "Absent" versus "a value" is the whole of what a gap assertion
 * needs to say anyway.
 */
function describe(channel: StreamChannel, sample: number | undefined): string {
  if (sample === undefined) {
    return 'a gap';
  }
  return COORDINATE_CHANNELS.has(channel) ? 'a coordinate' : String(sample);
}

function requireEqual(field: string, expected: unknown, actual: unknown): void {
  if (expected !== actual) {
    throw new RoundTripFailure(
      `${field}: wrote ${String(expected)} and read back ${String(actual)}`,
    );
  }
}

/**
 * What a recording is expected to look like once recovered.
 *
 * Deliberately **not** the recording the caller wrote chunk by chunk. A crash
 * test's whole subject is the difference between what was offered and what
 * survived, so the expectation is stated as the assembled series a fresh
 * connection should be able to produce — which is the thing a rider gets back.
 */
export interface ExpectedRecording {
  readonly sampleCount: number;
  readonly channels: StreamChannels;
}

/**
 * Discards every connection, reads a recording back through the public
 * recovery path, and asserts it is the series expected.
 *
 * The write half is the caller's, because a recording is written by many calls
 * over time and a crash test needs to choose where the crash lands. What this
 * supplies is the half that must not be hand-rolled: the fresh connection, and
 * a sample-by-sample comparison that distinguishes a gap from a zero.
 *
 * @returns what came back, so a caller can make further assertions about it.
 * @throws {RoundTripFailure}
 */
export async function assertRecordingRecovers(
  harness: StoreHarness,
  owner: RecoveredRecording['athleteId'],
  id: RecoveredRecording['id'],
  expected: ExpectedRecording,
): Promise<RecoveredRecording> {
  const read = await harness.read(async (store) => store.recoverRecording(owner, id));

  if (read === undefined) {
    throw new RoundTripFailure(
      `recording ${id} was checkpointed and reported success, and a fresh connection cannot ` +
        `see it`,
    );
  }
  if (read.sampleCount !== expected.sampleCount) {
    throw new RoundTripFailure(
      `recording ${id}: expected ${String(expected.sampleCount)} samples to survive and ` +
        `${String(read.sampleCount)} did`,
    );
  }
  for (const channel of STREAM_CHANNELS) {
    const before = expected.channels[channel];
    const after = read.channels[channel];
    if (before === undefined && after === undefined) {
      continue;
    }
    if (before === undefined) {
      throw new RoundTripFailure(
        `channel ${channel} was not recorded and came back with ${String(after?.length)} samples`,
      );
    }
    if (after === undefined) {
      throw new RoundTripFailure(`channel ${channel} was recorded and did not come back at all`);
    }
    assertSameSamples(channel, before, after);
  }
  return read;
}

/**
 * Writes a signed record through the public path, discards every connection,
 * reads it back through the public path, and **verifies the signature on what
 * came back** using only the public key inside it.
 *
 * The verification, not a comparison, is the assertion — #61's third acceptance
 * criterion asks for exactly that, and `roundedClaimStoreFactory` in `fakes.ts`
 * is why. A layer above the store that tidies one claim on its way in produces
 * a record that comes back complete, well-formed and parseable, and a round
 * trip that only compared what it wrote against what it read would have to be
 * given the untidied original to notice. Verifying needs nothing but the row: a
 * record that cannot be verified is worse than one that did not come back,
 * because it looks like evidence.
 *
 * Nothing here uses the writer's `SigningKey`, or any key at all. That is the
 * other half of the criterion: the check runs on the public key **in the
 * record**, which is what a stranger would have.
 *
 * @returns what came back, so a caller can make further assertions about it.
 * @throws {RoundTripFailure}
 */
export async function assertSignedRecordRoundTrip(
  harness: StoreHarness,
  row: StoredActivityRecord,
  verifier: SignatureVerifier,
): Promise<StoredActivityRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putActivityRecord(row),
    async (store) => store.getActivityRecord(row.athleteId, row.activityId),
  );

  if (read === undefined) {
    throw new RoundTripFailure(
      `the signed record for activity ${row.activityId} was written and reported success, and a ` +
        `fresh connection cannot see it`,
    );
  }
  requireEqual('athleteId', row.athleteId, read.athleteId);
  requireEqual('activityId', row.activityId, read.activityId);

  const outcome = await verifyRecordSignature(read.record, verifier);
  if (outcome.status !== 'verified') {
    throw new RoundTripFailure(
      `the signed record for activity ${row.activityId} came back and did not verify: ` +
        `${outcome.status}`,
    );
  }
  return read;
}

/**
 * Writes a segment through the public path, discards every connection, reads it
 * back through the public path, and asserts it is the same segment —
 * **including every position of its geometry**.
 *
 * The athlete must already exist; `seedAthletes` in `fixtures.ts` puts three
 * there.
 *
 * ⚠️ **The geometry comparison is the assertion, and the rest is scaffolding.**
 * #64's eighth criterion says so in terms: the round trip asserts equality
 * *"including the geometry, which is the field most likely to survive as a
 * stale in-memory object"*. `thinnedGeometryStoreFactory` in `fakes.ts` is a
 * store that gets every other field right and thins the path, and it exists so
 * that deleting the loop below turns a test red rather than leaving the suite
 * green.
 *
 * @returns what came back, so a caller can make further assertions about it.
 * @throws {RoundTripFailure}
 */
export async function assertSegmentRoundTrip(
  harness: StoreHarness,
  segment: SegmentRecord,
): Promise<SegmentRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putSegment(segment),
    async (store) => store.getSegment(segment.createdBy, segment.id),
  );

  if (read === undefined) {
    throw new RoundTripFailure(
      `segment ${segment.id} was written and reported success, and a fresh connection cannot ` +
        `see it`,
    );
  }

  requireEqual('segment.id', segment.id, read.id);
  requireEqual('segment.createdBy', segment.createdBy, read.createdBy);
  requireEqual('segment.name', segment.name, read.name);
  requireEqual('segment.sport', segment.sport, read.sport);
  requireEqual('segment.distance', segment.distance, read.distance);
  requireEqual('segment.visibility', segment.visibility, read.visibility);
  requireEqual('segment.createdAt', segment.createdAt, read.createdAt);
  requireEqual('segment.elevationSource', segment.elevationSource, read.elevationSource);
  requireEqual('segment.elevationGain', segment.elevationGain, read.elevationGain);
  requireEqual('segment.averageGrade', segment.averageGrade, read.averageGrade);
  requireEqual('segment.maximumGrade', segment.maximumGrade, read.maximumGrade);
  requireEqual(
    'segment.elevationResolutionMetres',
    segment.elevationResolutionMetres,
    read.elevationResolutionMetres,
  );
  requireEqual(
    'segment.bearingToleranceDegrees',
    segment.bearingToleranceDegrees,
    read.bearingToleranceDegrees,
  );
  requireSameEndpoint('segment.start', segment.start, read.start);
  requireSameEndpoint('segment.end', segment.end, read.end);

  // The count first, so a thinned path fails with a message that says what
  // happened rather than with a coordinate mismatch at position 1.
  requireEqual('segment.geometry.length', segment.geometry.length, read.geometry.length);
  for (const [index, expected] of segment.geometry.entries()) {
    const actual = read.geometry[index];
    if (actual === undefined) {
      throw new RoundTripFailure(`segment.geometry[${String(index)}]: nothing came back`);
    }
    // ⚠️ The message names the INDEX and never the coordinate, per ADR 0004
    // decision D — a round-trip failure is exactly the message that ends up
    // pasted into a bug report.
    if (expected.latitude !== actual.latitude || expected.longitude !== actual.longitude) {
      throw new RoundTripFailure(
        `segment.geometry[${String(index)}]: the position that came back is not the one written`,
      );
    }
  }
  return read;
}

function requireSameEndpoint(
  field: string,
  expected: SegmentEndpointRecord,
  actual: SegmentEndpointRecord,
): void {
  requireEqual(`${field}.bearing`, expected.bearing, actual.bearing);
  requireEqual(`${field}.radius`, expected.radius, actual.radius);
  if (
    expected.position.latitude !== actual.position.latitude ||
    expected.position.longitude !== actual.position.longitude
  ) {
    throw new RoundTripFailure(`${field}.position: what came back is not what was written`);
  }
}

/**
 * Writes a route through the public path, discards every connection, reads it
 * back through the public path, and asserts it is the same route — **including
 * its `loop` flag, every position, every elevation and every gradient**.
 *
 * The athlete must already exist; `seedAthletes` in `fixtures.ts` puts three
 * there.
 *
 * ⚠️ **`loop` is checked first and on its own line**, which looks like fussiness
 * and is not. It is one bit, it is the field with no structural redundancy
 * behind it, and it is the one that decides what happens when the rider reaches
 * the end — #89's fifth criterion. `openedLoopStoreFactory` in `fakes.ts` is a
 * store that gets all four arrays right to the last bit and writes `false`
 * there, and it exists so that deleting this line turns a test red rather than
 * leaving the suite green.
 *
 * @returns what came back, so a caller can make further assertions about it.
 * @throws {RoundTripFailure}
 */
export async function assertRouteRoundTrip(
  harness: StoreHarness,
  route: RouteRecord,
): Promise<RouteRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putRoute(route),
    async (store) => store.getRoute(route.createdBy, route.id),
  );

  if (read === undefined) {
    throw new RoundTripFailure(
      `route ${route.id} was written and reported success, and a fresh connection cannot see it`,
    );
  }

  requireEqual('route.loop', route.profile.loop, read.profile.loop);
  // Second, and on its own line for the same reason as the first. A route's
  // endpoints are usually the athlete's front door (#73), so a visibility that
  // came back wider than it was written is the most consequential thing a
  // route round trip can fail to notice. `publishedRouteStoreFactory` in
  // `fakes.ts` is the store that gets everything else right and does exactly
  // that.
  requireEqual('route.visibility', route.visibility, read.visibility);
  requireEqual('route.id', route.id, read.id);
  requireEqual('route.createdBy', route.createdBy, read.createdBy);
  requireEqual('route.name', route.name, read.name);
  requireEqual('route.createdAt', route.createdAt, read.createdAt);
  requireEqual('route.updatedAt', route.updatedAt, read.updatedAt);
  requireEqual('route.resolution', route.profile.resolution, read.profile.resolution);
  requireEqual('route.totalDistance', route.profile.totalDistance, read.profile.totalDistance);
  requireEqual('route.totalAscent', route.profile.totalAscent, read.profile.totalAscent);
  requireEqual('route.totalDescent', route.profile.totalDescent, read.profile.totalDescent);

  // Counts first, so a truncated profile fails with a message that says what
  // happened rather than with a mismatch at sample 1.
  requireEqual(
    'route.elevations.length',
    route.profile.elevations.length,
    read.profile.elevations.length,
  );
  requireEqual('route.grades.length', route.profile.grades.length, read.profile.grades.length);
  requireEqual(
    'route.positions.length',
    route.profile.positions.length,
    read.profile.positions.length,
  );

  for (const [index, expected] of route.profile.elevations.entries()) {
    requireEqual(`route.elevations[${String(index)}]`, expected, read.profile.elevations[index]);
  }
  for (const [index, expected] of route.profile.grades.entries()) {
    requireEqual(`route.grades[${String(index)}]`, expected, read.profile.grades[index]);
  }
  for (const [index, expected] of route.profile.positions.entries()) {
    const actual = read.profile.positions[index];
    if (actual === undefined) {
      throw new RoundTripFailure(`route.positions[${String(index)}]: nothing came back`);
    }
    // ⚠️ The message names the INDEX and never the coordinate, per ADR 0004
    // decision D — a round-trip failure is exactly the message that ends up
    // pasted into a bug report.
    if (expected.latitude !== actual.latitude || expected.longitude !== actual.longitude) {
      throw new RoundTripFailure(
        `route.positions[${String(index)}]: the position that came back is not the one written`,
      );
    }
  }
  return read;
}

/**
 * Write a workout, close every connection, read it back through a fresh one,
 * and compare block by block.
 *
 * ⚠️ **The block count is compared on its own line, before any block is
 * looked at.** A workout that lost its last block is a valid workout with the
 * right name and the right first blocks, and a comparison that walked the
 * written blocks against the read ones would find every one it looked at
 * correct and never notice the missing one.
 * `truncatedWorkoutStoreFactory` in `fakes.ts` is the store that does exactly
 * that, and it is caught here and nowhere else.
 *
 * @throws {RoundTripFailure}
 */
export async function assertWorkoutRoundTrip(
  harness: StoreHarness,
  workout: WorkoutRecord,
): Promise<WorkoutRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putWorkout(workout),
    async (store) => store.getWorkout(workout.createdBy, workout.id),
  );

  if (read === undefined) {
    throw new RoundTripFailure(
      `workout ${workout.id} was written and reported success, and a fresh connection cannot see it`,
    );
  }

  requireEqual('workout.blocks.length', workout.workout.blocks.length, read.workout.blocks.length);
  requireEqual('workout.id', workout.id, read.id);
  requireEqual('workout.createdBy', workout.createdBy, read.createdBy);
  requireEqual('workout.name', workout.name, read.name);
  requireEqual('workout.workout.name', workout.workout.name, read.workout.name);
  requireEqual('workout.createdAt', workout.createdAt, read.createdAt);
  requireEqual('workout.updatedAt', workout.updatedAt, read.updatedAt);

  for (const [index, expected] of workout.workout.blocks.entries()) {
    const actual = read.workout.blocks[index];
    if (actual === undefined) {
      throw new RoundTripFailure(`workout.blocks[${String(index)}]: missing after the round trip`);
    }
    const at = `workout.blocks[${String(index)}]`;
    requireEqual(`${at}.kind`, expected.kind, actual.kind);
    // ⚠️ Field by field over what the WRITTEN block declares, and deliberately
    // not over the key sets of both.
    //
    // A key-set comparison stood here and was removed: the only thing it caught
    // that this loop does not is a block that came back with an *extra*
    // property, and mutation-testing found that nothing in the suite could tell
    // its presence from its absence. It also would not matter — the player and
    // the timeline both switch on `kind` and read named fields, so a stray
    // property on a stored block is inert, where a *missing* or a *changed* one
    // is the whole game and is caught below.
    //
    // Still a structural walk rather than a deep-equality helper, so a failure
    // names the block and the field rather than printing two objects.
    requireFieldsEqual(at, expected, actual);
  }
  return read;
}

/**
 * Every field the written value declares, compared with what was read — and,
 * for a field that is itself a record (a hold's range, a cadence cue since
 * #2302), each of ITS fields, so a nested value is compared by what it holds
 * rather than by identity, which a read never preserves.
 */
function requireFieldsEqual(at: string, expected: object, actual: unknown): void {
  for (const key of Object.keys(expected)) {
    const wrote = (expected as Record<string, unknown>)[key];
    const got =
      typeof actual === 'object' && actual !== null
        ? (actual as Record<string, unknown>)[key]
        : undefined;
    if (typeof wrote === 'object' && wrote !== null) {
      if (typeof got !== 'object' || got === null) {
        throw new RoundTripFailure(`${at}.${key}: wrote a record and read back ${String(got)}`);
      }
      requireFieldsEqual(`${at}.${key}`, wrote, got);
    } else {
      requireEqual(`${at}.${key}`, wrote, got);
    }
  }
}

/**
 * Keep a camera frame, close every connection, read it back through a fresh
 * one, and compare **byte for byte** — #384.
 *
 * ⚠️ **The byte comparison is the assertion, and a length check is not a
 * substitute.** `gapFillingStoreFactory` is the precedent this repository
 * already learned from: a round trip that only asked *whether* something came
 * back passed against a store that rewrote every gap as a zero, and a mutation
 * run found that removing the sample-by-sample comparison left the whole suite
 * green. A picture has exactly the same hole in it — a store that re-encoded,
 * resized or "normalised" the bytes returns a plausible JPEG of the right
 * length that is no longer the file the camera produced, and in this program
 * that file is the one thing nothing else can reconstruct.
 *
 * ⚠️ **The read is `listCameraFrames`, which is the path the account export
 * uses** — or, for a side-camera snapshot (#1063), `listRideSnapshots`, which
 * is the path its ride's page uses. There is no point lookup to read through (`activity-store.ts` says
 * why: a point lookup is a read a screen could be built on, and ADR 0029 D-11
 * forbids the screen), so the round trip goes through the one real consumer —
 * which is what docs/agents/quality-gate.md §5 asks for anyway.
 *
 * @throws {RoundTripFailure}
 */
export async function assertCameraFrameRoundTrip(
  harness: StoreHarness,
  frame: CameraFrameRecord,
): Promise<CameraFrameRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putCameraFrame(frame),
    // #1063: a snapshot is read back the way its ride's page reads it, owner
    // first; a kept frame the way the account export does.
    async (store) =>
      frame.source === 'snapshot' && frame.activityId !== null
        ? store.listRideSnapshots(frame.athleteId, frame.activityId)
        : store.listCameraFrames(frame.athleteId),
  );

  const found = read.find((each) => each.id === frame.id);
  if (found === undefined) {
    throw new RoundTripFailure(
      `camera frame ${frame.id} was kept and reported success, and a fresh connection cannot see it`,
    );
  }

  requireEqual('cameraFrame.athleteId', frame.athleteId, found.athleteId);
  requireEqual('cameraFrame.capturedAt', frame.capturedAt, found.capturedAt);
  requireEqual('cameraFrame.mediaType', frame.mediaType, found.mediaType);
  requireEqual('cameraFrame.width', frame.width, found.width);
  requireEqual('cameraFrame.height', frame.height, found.height);
  requireEqual('cameraFrame.source', frame.source, found.source);
  requireEqual('cameraFrame.activityId', frame.activityId, found.activityId);
  // The outline is numbers read off the picture, compared as numbers — and
  // the message names the field, never a number (ADR 0029 D-8).
  if (JSON.stringify(frame.outline) !== JSON.stringify(found.outline)) {
    throw new RoundTripFailure(
      'cameraFrame.outline: the outline that came back is not the one kept',
    );
  }
  requireEqual('cameraFrame.bytes.length', frame.bytes.length, found.bytes.length);

  for (const [index, expected] of frame.bytes.entries()) {
    if (found.bytes[index] !== expected) {
      // ⚠️ The index, and **not** the byte values. ADR 0029 D-8 forbids a
      // message about imagery from carrying the image or any part of it, and a
      // failure message is exactly the string somebody pastes into an issue.
      throw new RoundTripFailure(
        `cameraFrame.bytes[${String(index)}]: the picture that came back is not the one kept`,
      );
    }
  }
  return found;
}

/**
 * Keep a framing reference, close every connection, read it back through a
 * fresh one and compare every number — #528.
 *
 * ⚠️ **Run it on a harness that already holds an older reference for the same
 * athlete**, and it is also the test of *"from the last session"*: the read
 * must return THIS reference, not the one before it.
 * `testing/fakes.ts` §`firstReferenceStoreFactory` passes every other check
 * and fails exactly there.
 *
 * ⚠️ The failure names the field and never the value — a landmark is where a
 * person's knee was in a photograph of them (ADR 0029 D-8).
 *
 * @throws {RoundTripFailure}
 */
export async function assertFramingReferenceRoundTrip(
  harness: StoreHarness,
  reference: FramingReferenceRecord,
): Promise<FramingReferenceRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putFramingReference(reference),
    async (store) => store.getFramingReference(reference.athleteId),
  );
  if (read === undefined) {
    throw new RoundTripFailure(
      `the framing reference for ${reference.athleteId} was kept and reported success, and a fresh connection cannot see it`,
    );
  }
  if (read.athleteId !== reference.athleteId || read.aspect !== reference.aspect) {
    throw new RoundTripFailure(
      'framingReference: the reference that came back is not the one kept',
    );
  }
  // #530, ADR 0033 D-7: whether the check passed is on the same row, and it is
  // the one field that decides whether a report may compare two sessions. A
  // layer that copied the fields it knew about would drop it and leave every
  // number here right — `fakes.ts` §`verdictlessReferenceStoreFactory`.
  if (read.check !== reference.check) {
    throw new RoundTripFailure(
      'framingReference.check: the framing check’s outcome that came back is not the one kept',
    );
  }
  if (read.landmarks.length !== reference.landmarks.length) {
    throw new RoundTripFailure('framingReference.landmarks: a different number came back');
  }
  for (const [index, expected] of reference.landmarks.entries()) {
    const found = read.landmarks[index];
    if (
      found === undefined ||
      found.name !== expected.name ||
      found.x !== expected.x ||
      found.y !== expected.y
    ) {
      throw new RoundTripFailure(
        `framingReference.landmarks[${String(index)}]: is not the landmark kept`,
      );
    }
  }
  return read;
}

/**
 * Keep a side-camera report, close every connection, read it back through a
 * fresh one and compare every sentence, in order — #388.
 *
 * ⚠️ **Run it on a harness that already holds a report for the same ride** and
 * it is also the test of "the newest wins". And every observation is compared
 * one by one, because `fakes.ts` §`lastSentenceDroppedReportStoreFactory`
 * returns a report with the right ride, the right summary and a plausible
 * list — one sentence short.
 *
 * ⚠️ The failure names the field and the index, and never the sentence: the
 * sentence is about somebody's body.
 *
 * @throws {RoundTripFailure}
 */
export async function assertSideCameraReportRoundTrip(
  harness: StoreHarness,
  report: SideCameraReportRecord,
): Promise<SideCameraReportRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putSideCameraReport(report),
    async (store) => store.getSideCameraReport(report.athleteId, report.activityId),
  );
  if (read === undefined) {
    throw new RoundTripFailure(
      `the side-camera report for ${report.activityId} was kept and reported success, and a fresh connection cannot see it`,
    );
  }
  if (read.athleteId !== report.athleteId || read.activityId !== report.activityId) {
    throw new RoundTripFailure('sideCameraReport: the report that came back is for another ride');
  }
  if (read.summary !== report.summary) {
    throw new RoundTripFailure('sideCameraReport.summary: is not the summary kept');
  }
  if (read.observations.length !== report.observations.length) {
    throw new RoundTripFailure('sideCameraReport.observations: a different number came back');
  }
  for (const [index, expected] of report.observations.entries()) {
    if (read.observations[index] !== expected) {
      throw new RoundTripFailure(
        `sideCameraReport.observations[${String(index)}]: is not the sentence kept`,
      );
    }
  }
  assertSamePose(report.pose, read.pose);
  return read;
}

/**
 * The pose summary, field by field — #800. `fakes.ts`
 * §`poselessReportStoreFactory` returns `null`, which is a real state, so a
 * check that only asked whether a report came back cannot see it.
 *
 * ⚠️ Names the field and never the number: it is a measurement of a body.
 */
function assertSamePose(
  kept: SideCameraReportRecord['pose'],
  read: SideCameraReportRecord['pose'],
): void {
  if (kept === null || read === null) {
    if (kept !== read) {
      throw new RoundTripFailure(
        kept === null
          ? 'sideCameraReport.pose: a summary came back where none was kept'
          : 'sideCameraReport.pose: the summary kept did not come back',
      );
    }
    return;
  }
  const keptKinds = Object.keys(kept.differences).sort();
  const readKinds = Object.keys(read.differences).sort();
  if (keptKinds.join() !== readKinds.join()) {
    throw new RoundTripFailure('sideCameraReport.pose.differences: different kinds came back');
  }
  for (const kind of keptKinds as (keyof typeof kept.differences)[]) {
    if (!Object.is(read.differences[kind], kept.differences[kind])) {
      throw new RoundTripFailure(
        `sideCameraReport.pose.differences.${kind}: is not the difference kept`,
      );
    }
  }
  for (const field of ['posed', 'noRider', 'unreadable', 'source'] as const) {
    if (read[field] !== kept[field]) {
      throw new RoundTripFailure(`sideCameraReport.pose.${field}: is not the value kept`);
    }
  }
}

/**
 * Keeps a ride's write-up, closes every connection, and reads it back through
 * `getRideWriteUp` — the read the ride detail screen uses (#800, #804).
 *
 * ⚠️ **Run it on a harness that already holds a write-up for the same ride**
 * and it is also the test of "a new analysis replaces the saved one": `fakes.ts`
 * §`firstWriteUpStoreFactory` answers the second put with success and keeps the
 * first, and every field is compared so that nothing of the first can pass.
 *
 * ⚠️ The failure names the field, never the text: it is a model's words about
 * somebody's ride.
 *
 * @throws {RoundTripFailure}
 */
export async function assertRideWriteUpRoundTrip(
  harness: StoreHarness,
  writeUp: RideWriteUpRecord,
): Promise<RideWriteUpRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putRideWriteUp(writeUp),
    async (store) => store.getRideWriteUp(writeUp.athleteId, writeUp.activityId),
  );
  if (read === undefined) {
    throw new RoundTripFailure(
      `the write-up for ${writeUp.activityId} was kept and reported success, and a fresh connection cannot see it`,
    );
  }
  if (read.athleteId !== writeUp.athleteId || read.activityId !== writeUp.activityId) {
    throw new RoundTripFailure('rideWriteUp: the write-up that came back is for another ride');
  }
  for (const field of [
    'text',
    'templateId',
    'templateVersion',
    'source',
    'includedPose',
    'writtenAt',
    'instanceJobId',
  ] as const) {
    if (read[field] !== writeUp[field]) {
      throw new RoundTripFailure(`rideWriteUp.${field}: is not the value kept`);
    }
  }
  if (read.missingSections.join() !== writeUp.missingSections.join()) {
    throw new RoundTripFailure('rideWriteUp.missingSections: is not the list kept');
  }
  return read;
}

/**
 * Keeps a sync base row, **deletes the ride it names**, closes every
 * connection, and reads the athlete's base back through `listSyncBase` — the
 * read a sync makes (#776, #893's review).
 *
 * The delete is the point: a base row is the device's memory that a synced
 * ride was deleted here, so it has to be there AFTER the ride is gone.
 * `fakes.ts` §`cascadingSyncBaseStoreFactory` answers every write and loses
 * the row with the ride; `memoryWriteStoreFactory` never writes it.
 *
 * @throws {RoundTripFailure}
 */
export async function assertSyncBaseRoundTrip(
  harness: StoreHarness,
  base: SyncBaseRecord,
): Promise<SyncBaseRecord> {
  const rows = await harness.roundTrip(
    async (store) => {
      await store.putSyncBase(base);
      // A goal's or a document's row names no ride (#836): nothing to delete.
      if (base.activityId !== null) await store.deleteActivity(base.athleteId, base.activityId);
    },
    async (store) => store.listSyncBase(base.athleteId),
  );
  const read = rows.find((row) => row.kind === base.kind && row.key === base.key);
  if (read === undefined) {
    throw new RoundTripFailure(
      `the sync base for ${base.kind} ${base.key} was kept and reported success, and after its ride was deleted a fresh connection cannot see it`,
    );
  }
  for (const field of ['athleteId', 'activityId', 'localDigest', 'remoteDigest'] as const) {
    if (read[field] !== base[field]) {
      throw new RoundTripFailure(`syncBase.${field}: is not the value kept`);
    }
  }
  return read;
}

/**
 * Keeps a rider text (#836), closes every connection, and reads it back
 * through `getRiderText` AND `listRiderTexts` — the documents screen reads the
 * list, the ride page and a sync read the point.
 *
 * `memoryWriteStoreFactory` answers the write with the record it was handed
 * and never writes it; this is what notices.
 *
 * @throws {RoundTripFailure}
 */
export async function assertRiderTextRoundTrip(
  harness: StoreHarness,
  text: RiderTextRecord,
): Promise<RiderTextRecord> {
  const [read, listed] = await harness.roundTrip(
    async (store) => {
      await store.putRiderText(text);
    },
    async (store) =>
      Promise.all([
        store.getRiderText(text.athleteId, text.kind, text.key),
        store.listRiderTexts(text.athleteId, text.kind),
      ]),
  );
  if (read === undefined) {
    throw new RoundTripFailure(
      `the ${text.kind} ${text.key} was kept and reported success, and a fresh connection cannot see it`,
    );
  }
  if (!listed.some((row) => row.key === text.key && row.text === read.text)) {
    throw new RoundTripFailure(`the ${text.kind} ${text.key} is not in the list a screen reads`);
  }
  for (const field of ['athleteId', 'kind', 'key', 'name', 'text', 'savedAt'] as const) {
    if (read[field] !== text[field]) {
      throw new RoundTripFailure(`riderText.${field}: is not the value kept`);
    }
  }
  return read;
}

/**
 * Admits a trusted device key, closes every connection, and reads the
 * athlete's keys back through `listTrustedDeviceKeys` — the read a sync makes
 * before it takes a pulled record (#898). `memoryWriteStoreFactory` answers
 * the write and keeps nothing.
 *
 * @throws {RoundTripFailure}
 */
export async function assertTrustedDeviceKeyRoundTrip(
  harness: StoreHarness,
  key: TrustedDeviceKeyRecord,
): Promise<TrustedDeviceKeyRecord> {
  const rows = await harness.roundTrip(
    async (store) => store.putTrustedDeviceKey(key),
    async (store) => store.listTrustedDeviceKeys(key.athleteId),
  );
  const read = rows.find((row) => row.publicKey === key.publicKey);
  if (read === undefined) {
    throw new RoundTripFailure(
      `the trusted key ${key.publicKey} was admitted and reported success, and a fresh connection cannot see it`,
    );
  }
  if (read.athleteId !== key.athleteId || read.admittedAt !== key.admittedAt) {
    throw new RoundTripFailure('trustedDeviceKey: is not the value kept');
  }
  return read;
}

/**
 * Saves the athlete's typed workout goals, closes every connection, and reads
 * them back through `getWorkoutGoals` — the read a heart-rate hold or a
 * re-plan makes before it is bounded by them (#1236). `memoryWriteStoreFactory`
 * answers the write and keeps nothing.
 *
 * @throws {RoundTripFailure}
 */
export async function assertWorkoutGoalsRoundTrip(
  harness: StoreHarness,
  record: WorkoutGoalsRecord,
): Promise<WorkoutGoalsRecord> {
  const read = await harness.roundTrip(
    async (store) => store.putWorkoutGoals(record),
    async (store) => store.getWorkoutGoals(record.athleteId),
  );
  if (read.status !== 'kept') {
    throw new RoundTripFailure(
      `the workout goals were saved and reported success, and a fresh connection reads ${read.status}`,
    );
  }
  if (canonical(read.record) !== canonical(record)) {
    throw new RoundTripFailure('workoutGoals: are not the goals kept');
  }
  return read.record;
}

/** JSON with every object's keys sorted, so key order is not a difference. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, held: unknown) =>
    typeof held === 'object' && held !== null && !Array.isArray(held)
      ? Object.fromEntries(
          Object.entries(held as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : held,
  );
}
