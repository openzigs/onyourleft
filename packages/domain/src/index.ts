// SPDX-License-Identifier: Apache-2.0

/**
 * `@onyourleft/domain` — canonical units, core types, validation, signing and
 * analysis.
 *
 * This package depends on **no platform API at all**: no DOM, no Node globals,
 * no I/O, no network types. `tsconfig.json` enforces it by narrowing `lib` and
 * emptying `types`, and `eslint.config.js` enforces it again for the module
 * specifiers a `lib` narrowing cannot see. See docs/architecture.md.
 *
 * The canonical representation of each quantity, and the reasoning behind it,
 * is in `README.md` and in the doc comments on each type. Everything the rest
 * of the program uses is re-exported here, so a consumer imports from
 * `@onyourleft/domain` and never from a file inside it.
 */

// --- Nominal typing ---------------------------------------------------------

export type { Quantity } from './quantity';

// --- Errors -----------------------------------------------------------------

export { UnitError } from './unit-error';

// --- Canonical quantities ---------------------------------------------------

export type {
  AltitudeMetres,
  BeatsPerMinute,
  DegreesBearing,
  DegreesCelsius,
  DegreesLatitude,
  DegreesLongitude,
  GeographicPosition,
  GradePercent,
  Kilocalories,
  Kilograms,
  KilometresPerHour,
  Metres,
  MetresPerSecond,
  MilesPerHour,
  Percent,
  ResistanceLevel,
  RevolutionsPerMinute,
  Seconds,
  UnixSeconds,
  Joules,
  Watts,
} from './quantities';

export {
  ABSOLUTE_ZERO_DEGREES_CELSIUS,
  altitudeMetres,
  beatsPerMinute,
  degreesBearing,
  degreesCelsius,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  gradePercent,
  kilocalories,
  kilograms,
  kilometresPerHour,
  metres,
  metresPerSecond,
  milesPerHour,
  percent,
  resistanceLevel,
  revolutionsPerMinute,
  seconds,
  unixSeconds,
  joules,
  watts,
} from './quantities';

// --- Speed ------------------------------------------------------------------

export {
  hundredthsKilometresPerHourToMetresPerSecond,
  kilometresPerHourToMetresPerSecond,
  metresPerSecondToKilometresPerHour,
  metresPerSecondToMilesPerHour,
  milesPerHourToMetresPerSecond,
} from './speed';

// --- Length: the 1959 agreement's imperial definitions -----------------------
//
// ⚠️ `METRES_PER_MILE` moved here from `speed.ts` and is exported from the same
// place it always was, so nothing importing it changes. `METRES_PER_FOOT` came
// the other way — up out of `apps/web/src/units/format.ts` — so that the two
// are consistent by construction rather than by two packages agreeing. See
// `length.ts`.

export { FEET_PER_MILE, METRES_PER_FOOT, METRES_PER_MILE } from './length';

// --- Mass: the 1959 agreement's imperial definition ---------------------------
//
// Here for `length.ts`'s reason rather than in the client that renders it, and
// #325 is the issue that first needed one: a rider entering their own weight in
// pounds is a conversion, and every conversion in this program goes through
// this package. See `mass.ts` for what is deliberately absent from it.

export { KILOGRAMS_PER_POUND, wattsPerKilogram } from './mass';

// --- Geodesy: distance on the earth's surface -------------------------------
//
// One implementation, because ADR 0004 decision C requires the device and a
// Phase 3 instance to agree about whether a point is inside a privacy zone.

export {
  bearingDifference,
  distanceBetween,
  EARTH_MEAN_RADIUS_METRES,
  initialBearing,
} from './geodesy';

// --- Position: the FIT semicircle encoding ----------------------------------

export {
  DEGREES_PER_SEMICIRCLE,
  degreesLatitudeToSemicircles,
  degreesLongitudeToSemicircles,
  latitudeSemicircles,
  longitudeSemicircles,
  SEMICIRCLE_ROUND_TRIP_TOLERANCE_DEGREES,
  SEMICIRCLES_MAX,
  SEMICIRCLES_MIN,
  SEMICIRCLES_PER_HALF_TURN,
  SEMICIRCLES_PER_QUARTER_TURN,
  semicirclesToDegreesLatitude,
  semicirclesToDegreesLongitude,
  semicirclesToPosition,
} from './position';

// The labelling functions are the single point where an unlabelled sint32 off
// the wire becomes a latitude or a longitude. #30 and #31 must call them at the
// field read, where a reviewer can see which field is which; nothing downstream
// re-labels, so a wrong label there is the one transposition no type can catch.
export type { LatitudeSemicircles, LongitudeSemicircles } from './position';

// --- Altitude: the FIT scale-and-offset encoding ----------------------------

export {
  FIT_ALTITUDE_MAX_METRES,
  FIT_ALTITUDE_MIN_METRES,
  FIT_ALTITUDE_OFFSET_METRES,
  FIT_ALTITUDE_SCALE,
  FIT_UINT16_INVALID,
  fitAltitudeToMetres,
  metresToFitAltitude,
} from './altitude';

// --- Time: the FIT epoch, and wrapping event-time counters ------------------

export {
  EVENT_TICKS_PER_SECOND_1024,
  EVENT_TICKS_PER_SECOND_2048,
  eventTickRate,
  eventTicks,
  eventTimeAmbiguityHorizonSeconds,
  eventTimeIntervalIsAmbiguous,
  eventTimeIntervalSeconds,
  FIT_EPOCH_UNIX_SECONDS,
  FIT_SYSTEM_TIME_MAX,
  FIT_TIMESTAMP_MAX,
  fitTimestampToUnixSeconds,
  isFitSystemTime,
  UINT16_MODULUS,
  UINT32_MODULUS,
  unixSecondsToFitTimestamp,
  unsignedCounterDelta,
} from './time';

// The event-time reading is a named-field object rather than three positional
// numbers, because all three are small non-negative integers and every wrong
// ordering of the old signature typechecked (#103). The two brands are what
// stop a tick rate being written into a counter reading's field.
export type { EventTickRate, EventTicks, EventTimeReading } from './time';

// --- Recording: the session state machine and the stream merge (#45) --------
//
// Generic over a channel map rather than naming the eight stream channels,
// because this package cannot import the two places those are already spelled
// out — `@onyourleft/store` and `@onyourleft/sensors` both depend on it.
// `recording/channels.ts` records the reasoning; `apps/web` is the composition
// root that instantiates it.

export type {
  ChannelOf,
  ChannelReading,
  PauseReason,
  RecordedChannels,
  RecordedPause,
  RecordedSamples,
  RecordedSeries,
  RecordedSlice,
  RecordingChannelMap,
} from './recording/channels';
export { seriesTimestamps } from './recording/channels';

export type { RecordingErrorCode } from './recording/errors';
export { RecordingError } from './recording/errors';

export type {
  AutoPausePolicy,
  RecordingOutcome,
  RecordingSession,
  RecordingSessionOptions,
  RecordingSnapshot,
  RecordingState,
} from './recording/session';
export {
  createRecordingSession,
  DEFAULT_FUTURE_TOLERANCE_SECONDS,
  DEFAULT_LATE_TOLERANCE_SECONDS,
  DEFAULT_MAX_SAMPLE_COUNT,
  restoreRecordingSession,
} from './recording/session';

// Where a reading belongs on its sensor's own clock, not on the instant the app
// received it (#4129): late, bunched delivery otherwise empties one second in four.
export type { ArrivalSmoother, ArrivalSmootherOptions } from './recording/arrival-smoother';
export {
  createArrivalSmoother,
  DEFAULT_MAX_LAG_SECONDS,
  DEFAULT_RESET_AFTER_SECONDS,
} from './recording/arrival-smoother';

// --- Identity: the device keypair and the signed activity record (#61) ------
//
// The *algorithm*, the canonical byte encoding and the verification logic are
// here; the *key material and the primitive* are injected, because this package
// cannot name `crypto` (see `identity/seam.ts`). `packages/store` carries the
// WebCrypto implementation and #7's instance will carry the Node one, and the
// two have to agree byte for byte — which is why the message handed across the
// seam is bytes and neither side gets to serialise anything.
//
// `identity/testing.ts` is deliberately NOT exported: it is a non-cryptographic
// stand-in for this package's own tests and must never reach a caller.

export { IdentityError } from './identity/errors';

export type { CanonicalArray, CanonicalObject, CanonicalValue } from './identity/canonical';
export { canonicalBytes, canonicalJson } from './identity/canonical';

export { bytesEqual, fromHex, isHexOfLength, toHex } from './identity/hex';
export { utf8Encode } from './identity/utf8';
export type { DevicePurpose, DeviceStatement } from './identity/device-statement';
export {
  AUTH_PURPOSE,
  ERASE_ACCOUNT_PURPOSE,
  deviceStatementBytes,
  LINK_PURPOSE,
  RECOVER_PURPOSE,
} from './identity/device-statement';
export type {
  InstanceHybridKeyStatement,
  InstanceIdentityRotation,
  InstanceKeyRole,
  InstanceKeyStatement,
} from './identity/instance-key-statement';
export {
  base32Unpadded,
  INSTANCE_CARD_HYBRID_SUFFIX,
  INSTANCE_CARD_PREFIX,
  INSTANCE_FINGERPRINT_BASE32_LENGTH,
  INSTANCE_IDENTITY_FINGERPRINT_LABEL,
  INSTANCE_IDENTITY_ROTATION_PURPOSE,
  INSTANCE_HYBRID_KEM,
  INSTANCE_HYBRID_KEY_PURPOSE,
  INSTANCE_KEY_ID_BYTES,
  INSTANCE_KEY_PURPOSE,
  INSTANCE_KEY_WRAP_PURPOSE,
  instanceCard,
  instanceIdentityFingerprint,
  instanceIdentityRotationBytes,
  instanceKeyId,
  instanceHybridKeyStatementBytes,
  instanceKeyStatementBytes,
  instanceKeyWrapAad,
  parseInstanceHybridKeyStatement,
  parseInstanceKeyStatement,
} from './identity/instance-key-statement';
export type {
  InstanceCardParse,
  InstanceCardProblem,
  InstanceCardRead,
  InstanceKeysVerdict,
  InstanceKeyTrust,
  JudgeInstanceKeysInput,
} from './identity/instance-pin';
export {
  base32UnpaddedDecode,
  fingerprintsEqual,
  judgeInstanceKeys,
  NO_KEY_TRUST,
  parseInstanceCard,
  STATEMENT_TRUST_CAP_SECONDS,
  statementId,
} from './identity/instance-pin';
export {
  normalisedClaimCode,
  OWNER_CLAIM_COMPARISON_LABEL,
  ownerClaimComparisonCode,
} from './identity/owner-claim';
export type { DisplayNameCheck, DisplayNameProblem } from './identity/display-name';
export { checkDisplayName, MAXIMUM_DISPLAY_NAME_SCALARS } from './identity/display-name';

export type {
  Keystore,
  SignatureAlgorithm,
  SignatureVerifier,
  Sha256,
  SigningKey,
} from './identity/seam';
export {
  DIGEST_BYTES,
  ensureSigningKey,
  PUBLIC_KEY_BYTES,
  SIGNATURE_ALGORITHM,
  SIGNATURE_BYTES,
} from './identity/seam';

export type {
  ActivityClaims,
  ActivityRecordPayload,
  RecordParse,
  RecordVerification,
  SignedActivityRecord,
} from './identity/record';
export {
  canonicalPayload,
  contentHashOf,
  formatContentHash,
  isVerified,
  parseContentHash,
  parseSignedActivityRecord,
  recordPayload,
  RECORD_FORMAT,
  RECORD_VERSION,
  signActivityRecord,
  signingInput,
  verifyActivityRecord,
  verifyRecordSignature,
} from './identity/record';

// --- HPKE between the app and its instance (#1188, ADR 0047) ---------------
//
// RFC 9180, suite X25519 / HKDF-SHA256 / AES-128-GCM, `mode_base`, and ADR
// 0047 D-2's reply keys — written once against a six-member primitives port
// (`hpke/primitives.ts`) that `packages/store` and `apps/instance` implement
// over `crypto.subtle`. `hpke/hpke-testing.ts` (the injected ephemeral key,
// and the RFC vectors) is deliberately NOT exported here; it is reached only
// as `@onyourleft/domain/hpke-testing`, from tests.

export type { HpkeRefusal } from './hpke/errors';
export { HpkeError, XWingUnavailableError } from './hpke/errors';
export type {
  HpkePrimitives,
  X25519KeyPair,
  XWingEncapsulation,
  XWingEncapsulator,
  XWingKeyPair,
  XWingRecipientKem,
} from './hpke/primitives';
export type {
  HpkeRecipientContext,
  HpkeReplyOpener,
  HpkeReplySealer,
  HpkeSenderContext,
  HpkeSuiteName,
} from './hpke/hpke';
export {
  HPKE_AEAD_ID,
  HPKE_AES256_AEAD_ID,
  HPKE_KDF_ID,
  HPKE_KEM_ID,
  HPKE_MESSAGE_LIMIT,
  HPKE_MODE_BASE,
  HPKE_RESPONSE_LABEL,
  HPKE_RESPONSE_NONCE_BYTES,
  HPKE_XWING_KEM_ID,
  HPKE_XWING_RESPONSE_NONCE_BYTES,
  isWellFormedXWingPublicKey,
  openReply,
  sealReply,
  setupBaseRecipient,
  setupBaseSender,
  setupXWingRecipient,
  setupXWingSender,
  X25519_KEY_BYTES,
  XWING_ENC_BYTES,
  XWING_PUBLIC_KEY_BYTES,
} from './hpke/hpke';

// --- Sealed requests between the app and its instance (#1191, ADR 0047 D-8, D-9)
//
// The envelope, the AAD, the `oyl-sealed-request-v1` statement, the padding
// and the framing, and both halves of sealing and opening, written once over
// the HPKE port above so the device and the instance run the same lines.

export type {
  OpenedSealedReply,
  OpenedSealedRequest,
  ParsedEnvelope,
  SealedBinding,
  SealedEnvelope,
  SealedEvent,
  SealedInstanceKey,
  SealedRefusal,
  SealedReplyWriter,
  SealedRequest,
  SealedRequestStatement,
  SealedStreamOpener,
  SealedVersion,
  SealRequestInput,
} from './sealed/sealed';
export {
  decodeFrame,
  encodeFrame,
  EVENT_PAD_STEP_BYTES,
  fromBase64url,
  isLowerHex32,
  MAXIMUM_FRAME_HEADER_BYTES,
  isAppVersion,
  openSealedRequest,
  openSealedRequestHybrid,
  pad,
  PAD_MINIMUM_BYTES,
  PAD_POWER_CEILING_BYTES,
  padEvent,
  paddedEventLength,
  paddedLength,
  parseSealedEnvelope,
  PASTED_KEY_PAD_BYTES,
  SEALED_AAD_PURPOSE,
  SEALED_CLOCK_NOTICE_SECONDS,
  SEALED_END_KIND,
  SEALED_FRESHNESS_SECONDS,
  SEALED_HYBRID_INFO,
  SEALED_HYBRID_VERSION,
  SEALED_INFO,
  SEALED_PATH,
  SEALED_PROBE_PATH,
  SEALED_REPLAY_SECONDS,
  SEALED_REQUEST_PURPOSE,
  SEALED_TAG_BYTES,
  SEALED_VERSION,
  sealedBodySha256,
  sealedEnvelopeLimit,
  SealedError,
  sealedReplyWriter,
  sealedRequestAad,
  sealedRequestStatementBytes,
  sealedResponseAad,
  sealRequest,
  sessionTokenSha256,
  toBase64url,
  unpad,
  utf8Decode,
} from './sealed/sealed';

// --- Analysis (#75) ---------------------------------------------------------
//
// The power-duration curve and the critical-power model fitted to it. Pure
// computation over a stream the store already holds, which is why it is here
// and not in `apps/web`: #57's local-first promise is that this needs no
// server, and an instance computing the same numbers later must get the same
// answers from the same code.

export type { BestEffort, PowerDurationCurve, PowerSeries } from './analysis/power-duration';
export {
  bestMeanPower,
  CURVE_DURATIONS,
  effortAt,
  mergeCurves,
  powerDurationCurve,
} from './analysis/power-duration';

export type {
  CriticalPowerFit,
  CriticalPowerRefusal,
  CriticalPowerResult,
} from './analysis/critical-power';
export {
  CRITICAL_POWER_MAXIMUM_SECONDS,
  CRITICAL_POWER_MINIMUM_EFFORTS,
  CRITICAL_POWER_MINIMUM_SECONDS,
  fitCriticalPower,
  predictedPower,
} from './analysis/critical-power';

// A threshold estimate from a ramp or a 20-minute test (#2303). The two
// multipliers are conventions from the literature, stated once in
// `analysis/threshold-estimate.ts`; an unfinished test is refused, not guessed.

export type {
  EstimateCaveat,
  RefusalWhy,
  Salvage,
  ThresholdEstimate,
  ThresholdTestKind,
  ThresholdTestRecording,
  ThresholdTestRule,
} from './analysis/threshold-estimate';
export {
  estimateThreshold,
  PRESENT_SHARE_NEEDED,
  presentSecondsNeeded,
  RAMP_STEP_SHARE_LARGE,
  RAMP_STEP_SHARE_SMALL,
  THRESHOLD_TEST_RULES,
} from './analysis/threshold-estimate';

// A threshold starting point from the last six weeks of rides (#3680): 0.95 of
// the best 20 minutes, offered and never set.
export type { HistoryThreshold, RideBest } from './analysis/history-threshold';
export {
  HISTORY_MULTIPLIER,
  HISTORY_WINDOW_DAYS,
  HISTORY_WINDOW_SECONDS,
  historyThreshold,
} from './analysis/history-threshold';

// A ride's calorie estimate (#2431, epic #2430): from its work at an assumed
// gross efficiency, else from its heart rate by Keytel 2005, else none. The
// sources, the efficiency ruling and the per-sample rules are in
// `analysis/calories.ts`.

export type { CalorieEstimate, CalorieRider, CaloriesBasis } from './analysis/calories';
export {
  ASSUMED_GROSS_EFFICIENCY,
  caloriesFromHeartRate,
  caloriesFromWork,
  HeartRateCaloriesFold,
  JOULES_PER_KILOCALORIE,
  rideCalories,
} from './analysis/calories';

// --- Training zones (#78) ----------------------------------------------------
//
// Here rather than in `apps/web` for the reason above, and one more: the
// boundary rule is a *decision* — inclusive below, exclusive above — and a
// second implementation of it somewhere else is how time-in-zone stops summing
// to covered time. `analysis/zones.ts` states the rule before it computes
// anything.

export type { TimeInZones, Zone, ZoneBasis } from './analysis/zones';
export {
  DEFAULT_THRESHOLD_HEART_RATE,
  DEFAULT_THRESHOLD_POWER,
  HEART_RATE_ZONE_LOWER_FRACTIONS,
  HEART_RATE_ZONE_NAMES,
  heartRateZones,
  POWER_ZONE_LOWER_FRACTIONS,
  POWER_ZONE_NAMES,
  powerZones,
  SWEET_SPOT_FRACTIONS,
  THRESHOLD_POWER_MAXIMUM,
  timeInZones,
  TimeInZonesFold,
  usableThresholdPower,
  zoneOf,
} from './analysis/zones';

// --- Per-ride load metrics (#76) ---------------------------------------------
//
// ⚠️ The familiar names for these three are registered trademarks — see the
// header of `analysis/load.ts`, which records the check #76 asked for and what
// it found. These names are our own and deliberately plain; do not "fix" them
// to the ones you recognise.

export type { EffortWeightedPower, LoadBasis, RideLoad } from './analysis/load';
export {
  coveredTime,
  DEFAULT_SMOOTHING_WINDOW_SECONDS,
  EFFORT_WEIGHTING_EXPONENT,
  effortWeightedHeartRate,
  effortWeightedPower,
  heartRateLoad,
  LOAD_AT_THRESHOLD_FOR_ONE_HOUR,
  powerRideLoad,
  rollingMeans,
  thresholdFraction,
} from './analysis/load';

// --- Fitness and fatigue over a history (#77) ---------------------------------
//
// ⚠️ `CTL`, `ATL` and `TSB` are reported registered trademarks — see docs/agents/scope-and-ip.md §6
// and the header of `analysis/fitness.ts`. These names are our own: `base` is
// the slow average, `recent` the fast one, `freshness` the gap. Do not rename
// them to the initialisms.

export type {
  CalendarDay,
  DailyLoad,
  FitnessOptions,
  FitnessPoint,
  LoadEntry,
} from './analysis/fitness';
export {
  dailyLoads,
  DEFAULT_BASE_DAYS,
  DEFAULT_RECENT_DAYS,
  fitnessSeries,
  localDay,
  seriesSpan,
} from './analysis/fitness';

// --- Routes (#89) ------------------------------------------------------------
//
// A route for indoor riding is a one-dimensional function of distance:
// elevation, and therefore gradient, at every point along it. Here rather than
// in a client for the reason the analysis is: #90 writes the gradient to a
// trainer and #91 draws the same path, and the two must read the same numbers
// from the same code. `route/profile.ts` states the three windows it is built
// from and what each one costs.

export type { RouteErrorCode } from './route/errors';
export { RouteError } from './route/errors';

export type { RouteProfile, RouteProfileOptions, RoutePoint } from './route/profile';
export {
  ASCENT_THRESHOLD_METRES,
  DESPIKE_WINDOW_METRES,
  distanceOnRoute,
  elevationAt,
  gradeAt,
  GRADIENT_WINDOW_METRES,
  headingOnRoute,
  LOOP_CLOSURE_METRES,
  MAXIMUM_PROFILE_SAMPLES,
  MAXIMUM_ROUTE_METRES,
  MINIMUM_ROUTE_METRES,
  positionAt,
  PROFILE_RESOLUTION_METRES,
  recordedAscent,
  RecordedAscentFold,
  routeLengthMetres,
  routeProfile,
} from './route/profile';

// A road's heights across a bridge or a tunnel (#2013, ADR 0087 D-4.3): a
// terrain model puts a bridge on the valley floor, so the road's height across
// a span is linear between the ground either side of it.

export type { RoadSpan } from './route/spans';
export { heightsAcrossSpans } from './route/spans';

// The rolling route (#2895): an open-world ride's profile, which grows ahead
// along the street graph's default ways, swaps its tail at a junction before
// the 100 m lock and drops the road far behind (ADR 0087 D-4.1, D-6; ADR 0088
// D-1). `route/rolling.ts` says what `routeProfile` would not do.

export type {
  RollingChoice,
  RollingEdge,
  RollingHeights,
  RollingJunction,
  RollingLeg,
  RollingLegKind,
  RollingPoint,
  RollingRouteOptions,
  RollingStreetGraph,
  RollingWay,
} from './route/rolling';
export {
  JUNCTION_LOCK_METRES,
  ROLLING_AHEAD_METRES,
  ROLLING_BEHIND_METRES,
  ROLLING_DESPIKE_SAMPLES,
  ROLLING_LEAST_WAY_METRES,
  ROLLING_MOST_SAMPLES,
  ROLLING_MOST_STEP_METRES,
  ROLLING_RESOLUTION_METRES,
  ROLLING_SLOPE_SAMPLES,
  RollingRoute,
  waysOn,
} from './route/rolling';

// The wind, and the resolution of it against the route's own bearings (#326).
// Here rather than in the game for the reason `route/wind.ts` gives: the rider
// and the bot pacer must read one implementation, and `packages/physics` says
// outright that resolving a heading is the caller's job because it has no
// course and no compass. This package has both.

export type { Wind } from './route/wind';
export {
  headwindOnRoute,
  MAXIMUM_WIND_SPEED_METRES_PER_SECOND,
  tangentialWindMetresPerSecond,
  wind,
} from './route/wind';

// The course ahead in a few numbers (#2794): the next climb and descent, the
// climbing left and a stretch's grade, which the AI bots and the AI pacer are
// both shown. One module, so the two read the road alike.

export type { CourseHill, CourseHills } from './route/course-ahead';
export {
  COURSE_AHEAD_MOST_METRES,
  COURSE_HILL_GRADE_PERCENT,
  COURSE_HILL_LEAST_METRES,
  COURSE_ROUNDING_METRES,
  courseAverageGrade,
  courseClimbing,
  courseHillsAhead,
  isCourseHill,
} from './route/course-ahead';

// --- Routing (#70) -----------------------------------------------------------
//
// The engine-agnostic routing interface, and the one place an engine's numbers
// become this program's numbers. Here rather than in a client because
// ADR 0010 D-4 says why: nothing is linked over HTTP today, but "the interface
// outlives the transport", and an Apache-2.0 leaf is where a permissive engine
// could one day be compiled in. The HTTP adapter is in `apps/web`, and
// `boundaries/dependencies` is what stops an engine's type reaching back here.

export type { RoutingErrorCode } from './routing/errors';
export { RoutingError } from './routing/errors';

export type {
  BicycleKind,
  ElevationDataset,
  HeightProfile,
  HeightRequest,
  HeightSample,
  HillPreference,
  RidingPreferences,
  RoutedLeg,
  RouteRequest,
  RoutingProvider,
  SurfaceKind,
  SurfaceTolerance,
  Waypoint,
} from './routing/provider';

export type { RawHeight, RawLeg, RawPosition } from './routing/validate';
export {
  checkedHeights,
  checkedLeg,
  MAXIMUM_LEG_POINTS,
  MINIMUM_LEG_POINTS,
  surfaceFrom,
} from './routing/validate';

// --- Driving a trainer from a route (#90) ------------------------------------
//
// The gradient setpoint driver: where the rider is on the route, what the
// gradient is there, and whether that is worth telling the trainer yet. Pure
// arithmetic on the recording engine's terms — time arrives as a parameter and
// nothing here reads a clock — so `@onyourleft/sensors/protocol` writes what
// this decides and neither has to know the other's rules.

export type {
  HeldGrade,
  RiderPosition,
  SimulationDriver,
  SimulationDriverOptions,
  SimulationSetpoint,
} from './trainer/simulation';
export {
  createSimulationDriver,
  GRADE_BEFORE_ANY_WRITE_PERCENT,
  limitGradeChange,
  MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND,
  MAX_SIMULATED_GRADE_PERCENT,
  SIMULATION_GRADE_DEADBAND_PERCENT,
  SIMULATION_SETPOINT_INTERVAL_SECONDS,
} from './trainer/simulation';

// --- The bot pacer's pacing rule and the gap to it (#92) ---------------------
//
// A bot pacer is a SYNTHETIC rider: computed from a target w/kg and a pacing
// rule, riding the same route through the same physics model as the rider
// (`@onyourleft/physics` §`advanceBot`). ⚠️ It replays NO recorded ride, from
// this rider or from anyone else, and that is a design constraint rather than a
// current state of affairs — ADR 0007 D4 is why, and `pacer/pacing.ts`'s header
// records the three places it is checked rather than assumed. There is no
// leaderboard, ranking or comparison against another person anywhere in it.
//
// The rule is here rather than in `packages/physics` because the dependency
// direction leaves no choice: physics depends on this package, so the half that
// needs the route profile lives here and the half that needs the tick lives
// there.

export type { PacerErrorCode } from './pacer/errors';
export { PacerError } from './pacer/errors';

export type { BotPacerPlan, BotPacerPlanIsSynthetic } from './pacer/pacing';
export {
  BOT_MASS_KILOGRAMS,
  botPacerPlan,
  flatPowerWatts,
  MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  MINIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  PACING_CLIMB_REFERENCE_GRADE_PERCENT,
  PACING_DESCENT_REFERENCE_GRADE_PERCENT,
  PACING_FACTOR_CEILING,
  PACING_FACTOR_FLOOR,
  PACING_MAXIMUM_EASING,
  PACING_MAXIMUM_UPLIFT,
  pacedPowerWatts,
  pacingFactor,
} from './pacer/pacing';

export type { GapInput, PacerGap } from './pacer/gap';
export { botIsAhead, gapMagnitudeSeconds, pacerGap } from './pacer/gap';

// --- The AI pacer: its direction, and a model's line (#2712, ADR 0072) -------
//
// A rider who chose it rides the pacer above with one difference: every few
// seconds its intent is chosen again from the rider's gap and the road, held
// inside #92's envelope, and a model on their own instance writes a line.
// Since #2835 (ADR 0083) the device chooses the intent and the model writes
// only the line. No power field, no number in the feedback but a cadence or
// power target (ADR 0077), and never a trainer write (ADR 0072 D-3, D-6).

export type {
  ModelPacerAnswer,
  ModelPacerCourse,
  ModelPacerInput,
  ModelPacerInputProblem,
  ModelPacerInputRead,
  ModelPacerInvalid,
  PacerDecisionOutcome,
  PacerDecisionRecord,
  PacerDirection,
  PacerGapReading,
  PacerGapTrend,
  PacerHeartRateTrend,
  PacerIntent,
  PacerLineOutcome,
  PacerPlan,
  PacerPowerTrend,
  PacerReason,
  PacerRuleRecord,
  PacerSayProblem,
  RiderPlace,
} from './pacer/model-pacer';

// ADR 0082: with the rider level or in the draft, the device eases before a
// climb and lifts on a descent and over the top, and never with the rider ahead.
export type { PacerTerrain } from './pacer/terrain-rule';
export {
  PACER_BEFORE_CLIMB_M,
  PACER_OVER_THE_TOP_M,
  PACER_TERRAINS,
  pacerSayAgainstRidden,
  pacerTerrainApplies,
  pacerTerrainAt,
  pacerTerrainIntent,
} from './pacer/terrain-rule';
// #2835, ADR 0083: the device decides the intent, from the gap and the
// terrain; the model writes only the line.
export type { PacerRuleDecision, PacerRuleGround } from './pacer/device-rule';
export {
  PACER_CHASE_FIRST,
  PACER_CHASE_FIRST_S,
  PACER_GAP_FULL_S,
  pacerGapResponse,
  pacerRuleDecision,
} from './pacer/device-rule';
export {
  CLIMBER_CLIMB_GRADE_PERCENT,
  CLIMBER_DESCENT_GRADE_PERCENT,
  directedPacingFactor,
  directedPowerWatts,
  gapTrendOf,
  MODEL_PACER_ANSWER_MOST_CHARACTERS,
  MODEL_PACER_CODE_VERSION,
  MODEL_PACER_DECIDE_EVERY_S,
  MODEL_PACER_INPUT_MOST_CHARACTERS,
  MODEL_PACER_LAPSE_S,
  MODEL_PACER_LATE_S,
  MODEL_PACER_LOG_MOST,
  MODEL_PACER_RECENT_LINES,
  MODEL_PACER_REPEAT_MEMORY,
  MODEL_PACER_SAY_LEAST_S,
  MODEL_PACER_SAY_MOST_CHARACTERS,
  MODEL_PACER_SAY_MOST_S,
  MODEL_PACER_SAY_SHOWN_S,
  modelPacerAnswerSchema,
  PACER_CHASE_MOST,
  PACER_DECISION_OUTCOMES,
  PACER_EASE,
  PACER_GAP_TREND_METRES_PER_SECOND,
  PACER_GAP_TRENDS,
  PACER_HEART_RATE_TRENDS,
  PACER_INTENTS,
  PACER_LEVEL_S,
  PACER_LIFT,
  PACER_LINE_OUTCOMES,
  PACER_PLANS,
  PACER_POWER_TRENDS,
  PACER_REASONS,
  PACER_SAY_SAME_SHARE,
  PACER_START_DECIDE_EVERY_S,
  PACER_START_RAMP_S,
  PACER_SURGE_CEILING,
  PACER_SURGE_HELD_LEAST_S,
  PACER_SURGE_HELD_MOST_S,
  PACER_SURGE_LEAST,
  PACER_SURGE_MOST,
  PACER_WAIT_MOST,
  pacerAskOutcome,
  pacerAsRidden,
  pacerDirectionAt,
  pacerSayRepeats,
  pacerSaysEasing,
  pacerSaysPushing,
  pacerSayProblem,
  pacerStartFrom,
  pacerStartShare,
  pacerSurgeAt,
  readModelPacerAnswer,
  readModelPacerInput,
  readPacerDecisionRecord,
  RIDER_PLACES,
  riderPlaceOf,
} from './pacer/model-pacer';

// --- Racing your own previous attempt (#93) ----------------------------------
//
// A ghost is YOUR OWN earlier ride on the same route, replayed as a private,
// unranked pacing aid. ⚠️ It is not a ghost of another rider, and it is not a
// board — #59 and ADR 0007 D-2 draw that line, and `ghost/replay.ts`'s header
// records why it is the difference between this feature and the one Echelon and
// iFIT removed under settlement.
//
// The scoping that keeps it your own ride is NOT here: nothing in this module
// takes an athlete id, so the guard is `ActivityStore.listRouteAttempts`, whose
// index cannot be queried without one. This half is the arithmetic, and it
// replays recorded distance against recorded time rather than re-simulating a
// stored power series — see the header for what re-simulating would get wrong.
//
// There is deliberately no gap function here: a ghost is a third odometer, and
// `pacerGap` above already compares two without wrapping.

export type { GhostErrorCode } from './ghost/errors';
export { GhostError } from './ghost/errors';

export type { GhostSamples, GhostTrack } from './ghost/replay';
export { buildGhostTrack, ghostDistanceAt, ghostElapsedAt, ghostHasFinished } from './ghost/replay';

// --- Segments (#64) ----------------------------------------------------------
//
// The model, and the geometry that decides whether a ride went along a segment.
// Two rules bind it before any of the maths does, and `segment/segment.ts`
// states both at the top: **no oriented virtual start line** (ADR 0007 D-2.1) —
// the endpoint test is proximity plus direction agreement, never a crossing —
// and **no OSM geometry or identifier on a segment** (ADR 0012 D-1), which is
// what keeps the corpus from inheriting ODbL share-alike.

export type {
  ElevationSource,
  Segment,
  SegmentDraft,
  SegmentEndpoint,
  SegmentSport,
  SegmentVisibility,
} from './segment/segment';
// The matcher (#66), the effort it produces, and the two decisions #66 says
// must not be got wrong: visibility is a THREE-state — an effort starting
// inside a privacy zone is the athlete's own personal best and never a
// leaderboard row — and the attributes a ranking buckets by freeze when the
// effort is made, so editing a profile cannot rewrite last year's board.
export type {
  AbandonedReason,
  AbandonedTraversal,
  IndexedSegment,
  MatchedEffort,
  RideTrace,
  SegmentMatch,
  StageCounts,
} from './segment/match';
export {
  GAP_SECONDS,
  indexCorpus,
  matchRide,
  medianSampleSpacing,
  SIMILARITY_METRES,
} from './segment/match';
export type {
  DraftedSpan,
  EffortContext,
  EffortVisibility,
  FrozenAttributes,
  PrivacyCircle,
  SegmentEffort,
} from './segment/effort';
export {
  countsOnSharedBoard,
  countsTowardPersonalBest,
  createEffort,
  draftedDistanceShare,
  effortId,
  effortVisibility,
  personalBest,
  RANKING_BASIS,
  RANKING_BASIS_LABEL,
  rankEfforts,
  rankOrder,
  touchesPrivacyZone,
} from './segment/effort';
// Where the time went, rather than how much of it there was (#67). Two efforts
// on one segment do not share a sample rate, so each keeps its own series and
// the comparison is taken at checkpoints along the road — see `comparison.ts`
// for the truncation that shape exists to avoid.
export type {
  Checkpoint,
  CheckpointReading,
  EffortComparison,
  EffortProgress,
  ProgressPoint,
} from './segment/comparison';
export { COMPARISON_CHECKPOINTS, overlayEfforts, progressOf } from './segment/comparison';
export {
  COMPARISON_STEP_METRES,
  densify,
  directedHausdorff,
  discreteFrechet,
} from './segment/frechet';
export {
  CELL_DEGREES,
  cellCover,
  cellOf,
  coversIntersect,
  paddedCellCover,
  PREFILTER_MARGIN_METRES,
  type CellId,
} from './segment/cells';

export {
  createSegment,
  DEFAULT_BEARING_TOLERANCE_DEGREES,
  DEFAULT_ENDPOINT_RADIUS_METRES,
  endBearing,
  endpointReachRadius,
  endpointReached,
  MAXIMUM_ENDPOINT_REACH_METRES,
  MINIMUM_SEGMENT_LENGTH_METRES,
  MINIMUM_SEGMENT_POSITIONS,
  NEAR_DUPLICATE_OVERLAP,
  nearestEndpointSample,
  overlapFraction,
  OVERLAP_TOLERANCE_METRES,
  pathLength,
  sampleHeading,
  startBearing,
} from './segment/segment';
// Leaderboard integrity (#69): the one automatic rule — an implied speed
// impossible for the sport — applied alike on the device and the instance.
export type { EffortFlagReason, HazardReason, ImplausibleEffort } from './segment/integrity';
export {
  EFFORT_FLAG_REASONS,
  HAZARD_REASONS,
  IMPLAUSIBLE_SPEED_METRES_PER_SECOND,
  impliedSpeed,
  implausibleEffort,
  MEASURED_DETECTION,
} from './segment/integrity';
// A segment as it is published to an instance (#68): one definition the device
// sends, the instance ranks against and another rider's device adds, named by
// a digest of itself.
export type { PublishedDefinitionParse, PublishedSegmentDefinition } from './segment/published';
export {
  canonicalDefinition,
  MAXIMUM_PUBLISHED_NAME_LENGTH,
  MAXIMUM_PUBLISHED_POSITIONS,
  parsePublishedDefinition,
  PUBLISHED_SEGMENT_ID,
  PUBLISHED_SEGMENT_ID_LENGTH,
  publishedDefinitionOf,
  publishedSegmentId,
  segmentFromPublished,
} from './segment/published';

// --- Structured workouts (#14) ----------------------------------------------
//
// The model, the timeline a player looks up, and the ERG spiral-of-death rule.
// ⚠️ No file format: #14's scope proposes ZWO and that is an ADR 0009 question
// rather than a parser to write — see `src/workout/workout.ts`.

export * from './workout';

// --- Moderation items (#907, #913) -------------------------------------------
//
// The identifier of one item a notice of illegal content can name, which the
// app shows and the instance's notice page reads back.

export { formatModerationItem, parseModerationItem, type ModerationItem } from './moderation-item';

// What the instance names as the reporter of a room's own report without figures (#5309).

export { ROOM_REPORTER } from './room-reporter';

// --- The lap race (#1897, ADR 0060) ------------------------------------------
//
// Effort distance and a bounded race offset: the racer is drawn and ranked at
// their sum, the offset is clamped to ±10 m, and nothing moves one into the
// other. Here so the device and the room run the same arithmetic. No game
// event reaches the trainer (ADR 0060 D-2): nothing here imports a trainer.

export * from './lap-race';

// --- The AI group ride (epic #3296, ADR 0101 proposed) -----------------------
//
// The paceline's rules: a seeded line stepped once per decision window, roles
// and speeds out. Nothing here imports a trainer, and nothing writes to one.

export * from './group-ride';

// --- The group ride's plan (#3298, epic #3296) --------------------------------
//
// The rider's chosen average becomes the front's power along the route, solved
// once from the course so the whole ride averages the target, with a time
// ledger that does not chase back time spent waiting. Never a trainer target.

export type {
  GroupLedger,
  GroupPlan,
  GroupPlanInput,
  GroupPlanRefusal,
  GroupPlanSolution,
  GroupSpeedModel,
} from './group-ride/plan';
export {
  GROUP_LEDGER_BAND,
  GROUP_LEDGER_FULL_BAND_SECONDS,
  GROUP_LEDGER_START,
  GROUP_MAKEUP_BAND,
  GROUP_MAKEUP_FACTOR_CEILING,
  GROUP_MAKEUP_FULL_SECONDS,
  GROUP_MAKEUP_GRADE_PERCENT,
  GROUP_PLAN_DEFAULT_CAPACITY_WATTS,
  GROUP_PLAN_EASE_BEFORE_CLIMB,
  GROUP_PLAN_FACTOR_CEILING,
  GROUP_PLAN_LEAST_BASE_WATTS,
  GROUP_PLAN_MAXIMUM_UPLIFT,
  GROUP_PLAN_SOLVE_STEPS,
  groupGradeFactor,
  groupPlanOf,
  planGroupRide,
  solveGroupPlan,
  stepGroupLedger,
} from './group-ride/plan';
