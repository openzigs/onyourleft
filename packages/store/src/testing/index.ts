// SPDX-License-Identifier: Apache-2.0

/**
 * `@onyourleft/store/testing` — the round-trip persistence harness (#28).
 *
 * Import from here, never from a file inside this directory.
 *
 * ```ts
 * import { createStoreHarness, seedAthletes, seedRide, streamSetFor,
 *          assertStreamSetRoundTrip } from '@onyourleft/store/testing';
 * ```
 *
 * The harness lives in `src/` rather than in a test file because later issues
 * consume it — #34's scoping assertions, #61's signed records, #7's instance
 * store — and a helper that only a sibling test can reach gets re-invented once
 * per consumer, which is exactly what #28 exists to prevent. It ships as a
 * separate entry point so nothing in the product bundle can import a fake.
 *
 * `docs/agents/quality-gate.md` section 5 documents how to use it.
 */

export { createStoreHarness, indexedDbStoreFactory } from './harness';
export type { StoreHarness, StoreHarnessOptions } from './harness';

export type { PersistentStore, StoreFactory } from './store';

export { openOlderSchema } from './older-schema';
export { seedEveryTable } from './seed-every-table';
export type { OlderSchemaDatabase } from './older-schema';

export {
  assertRecordingRecovers,
  assertSameSamples,
  assertSameStreamSet,
  assertRouteRoundTrip,
  assertSegmentRoundTrip,
  assertSignedRecordRoundTrip,
  assertCameraFrameRoundTrip,
  assertFramingReferenceRoundTrip,
  assertSideCameraReportRoundTrip,
  assertRideWriteUpRoundTrip,
  assertSyncBaseRoundTrip,
  assertRiderTextRoundTrip,
  assertTrustedDeviceKeyRoundTrip,
  assertWorkoutGoalsRoundTrip,
  assertStreamSetRoundTrip,
  assertWorkoutRoundTrip,
  RoundTripFailure,
} from './round-trip';
export type { ExpectedRecording } from './round-trip';

export {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  ATHLETES,
  athleteRecord,
  cameraFrameFor,
  snapshotFor,
  framingReferenceFor,
  framingReferenceWithoutCheck,
  sideCameraReportFor,
  rideWriteUpFor,
  syncBaseFor,
  riderTextFor,
  trimKeyFor,
  trustedDeviceKeyFor,
  workoutGoalsFor,
  packWorldCorridorFeatures,
  unpackWorldCorridorFeatures,
  worldCorridorFeaturesFor,
  worldCorridorFor,
  riddenBlockFor,
  riddenBlockStreetName,
  CHANNELS_WITHOUT_POSITION,
  chunksOf,
  claimsFor,
  DROPPED_STRAP,
  extractableDeviceKey,
  FIXTURE_EPOCH,
  FIXTURE_FILE_BYTES,
  FOUR_HOUR_SAMPLE_COUNT,
  lapFor,
  resetFixtureIds,
  recordingFor,
  routeFor,
  seedRoute,
  workoutFor,
  seedWorkout,
  rideFor,
  seedAthletes,
  seedCameraFrame,
  seedRecording,
  seedRide,
  effortFor,
  segmentFor,
  signedRecordFor,
  streamSetFor,
} from './fixtures';
export type { StreamFixtureOptions, StreamGap, WorldCorridorFixtureFeatures } from './fixtures';

export {
  droppedFlushStoreFactory,
  gapFillingStoreFactory,
  memoryWriteStoreFactory,
  lookOnlyRiderStoreFactory,
  misfiledKitColourStoreFactory,
  unwrittenBicyclePaintStoreFactory,
  lastWordDroppedStoreFactory,
  droppedBirthYearStoreFactory,
  misroutedBlobStoreFactory,
  roundedClaimStoreFactory,
  appendingEffortStoreFactory,
  openedLoopStoreFactory,
  publishedRouteStoreFactory,
  roundedMassStoreFactory,
  staleUnitsStoreFactory,
  survivingFrameStoreFactory,
  survivingSnapshotStoreFactory,
  firstReferenceStoreFactory,
  verdictlessReferenceStoreFactory,
  lastSentenceDroppedReportStoreFactory,
  poselessReportStoreFactory,
  firstWriteUpStoreFactory,
  cascadingSyncBaseStoreFactory,
  thinnedGeometryStoreFactory,
  truncatedWorkoutStoreFactory,
  widenedCueWorkoutStoreFactory,
  unscopedAttemptStoreFactory,
  consentIgnoredStoreFactory,
  piecewiseRideStoreFactory,
  replanlessCheckpointStoreFactory,
} from './fakes';
