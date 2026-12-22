// SPDX-License-Identifier: Apache-2.0

/** Structured workouts — #14. The model, its timeline, and the ERG safety rule. */

export type { WorkoutErrorCode } from './errors';
export { WorkoutError } from './errors';

export type {
  CadenceCue,
  FreeRideBlock,
  HeartRateHoldBlock,
  HeartRateRange,
  IntervalsBlock,
  RampBlock,
  SteadyBlock,
  ThresholdShare,
  Workout,
  WorkoutBlock,
} from './workout';

export {
  HOLD_FLOOR_SHARE,
  MAXIMUM_CADENCE_CUE_RPM,
  MAXIMUM_HOLD_BPM,
  MAXIMUM_HOLD_CEILING_SHARE,
  MINIMUM_CADENCE_CUE_RPM,
  MINIMUM_HOLD_BPM,
  MINIMUM_HOLD_RANGE_BPM,
  MAXIMUM_BLOCK_DURATION_SECONDS,
  MAXIMUM_REPEATS,
  MAXIMUM_SEGMENTS,
  MAXIMUM_SHARE,
  MINIMUM_SHARE,
  thresholdShare,
  validateWorkout,
  workoutSegmentCount,
} from './workout';

export type {
  WorkoutGoals,
  WorkoutGoalsFault,
  WorkoutGoalsReading,
  WorkoutSessionType,
} from './goals';
export {
  MAXIMUM_GOAL_DURATION_MINUTES,
  MAXIMUM_GOAL_HEART_RATE,
  MAXIMUM_GOAL_POWER_CEILING,
  MINIMUM_GOAL_DURATION_MINUTES,
  MINIMUM_GOAL_HEART_RATE,
  MINIMUM_HOLD_RANGE_WIDTH,
  readWorkoutGoals,
  WORKOUT_GOAL_CONSTRAINTS,
  WORKOUT_SESSION_TYPES,
} from './goals';

export type { WorkoutFile } from './format';
export {
  decodeWorkoutFile,
  encodeWorkoutFile,
  MAXIMUM_WORKOUT_FILE_CHARACTERS,
  WORKOUT_FILE_EXTENSION,
  WORKOUT_FILE_FIRST_VERSION,
  WORKOUT_FILE_MEDIA_TYPE,
  WORKOUT_FILE_VERSION,
  workoutFileVersionFor,
} from './format';

export {
  workoutBlockText,
  workoutCadenceText,
  workoutDurationText,
  workoutPercent,
  workoutShapeText,
} from './describe';

export type {
  ChoiceRange,
  ChoiceRangeWithDefault,
  FixedMainSet,
  HeartRateZoneHoldBlock,
  MainSet,
  Recovery,
  RepeatMainSet,
  StretchMainSet,
  TailorChoices,
  TemplateBlock,
  TemplateParameters,
  WorkoutCategory,
  WorkoutTemplate,
} from './template';
export {
  LENGTH_TOLERANCE_SECONDS,
  LENGTH_TOLERANCE_SHARE,
  MAXIMUM_INTENSITY_PERCENT,
  MINIMUM_COOL_DOWN_SECONDS,
  MINIMUM_INTENSITY_PERCENT,
  MINIMUM_WARM_UP_SECONDS,
  tailorWorkout,
  TEMPLATE_LENGTHS_MINUTES,
} from './template';

export { BUILT_IN_WORKOUTS, CADENCE_WORKOUTS } from './library';

// The two threshold tests and the player that ends them (#2303).
export type { RampInWatts, ThresholdTest, TwentyMinuteOpeners } from './library/test';
export {
  RAMP_MAXIMUM_SHARE,
  RAMP_START_SHARE,
  RAMP_STEP_SECONDS,
  RAMP_STEP_SHARE,
  RAMP_TEST,
  rampInWatts,
  THRESHOLD_TESTS,
  TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT,
  TWENTY_MINUTE_TEST,
  TWENTY_MINUTE_TEST_SELF_PACED,
  twentyMinuteTest,
} from './library/test';
export type {
  ThresholdTestEnd,
  ThresholdTestPlayer,
  ThresholdTestPlayerOptions,
  ThresholdTestProgress,
  ThresholdTestState,
} from './library/test-player';
export { createThresholdTestPlayer, TEST_OVER_REASON } from './library/test-player';

// A starting point for a test ridden with no threshold set (#3678).
export type { RidingLately, StartingPoint, StartingPointInput } from './library/starting-point';
export {
  lowerStartingPoint,
  STARTING_POINT_FLOOR,
  STARTING_POINT_GUESS_CEILING,
  STARTING_POINT_STEP,
  STARTING_POINT_TYPED_MAXIMUM,
  STARTING_POINT_TYPED_MINIMUM,
  STARTING_WATTS_PER_KILOGRAM,
  STARTING_WATTS_WITHOUT_MASS,
  startingPoint,
} from './library/starting-point';

export type { WorkoutSegment, WorkoutTimeline } from './timeline';
export { expandWorkout, segmentAt, targetAt } from './timeline';

export type {
  CadenceReading,
  ErgRescue,
  ErgRescueStep,
  ErgVerdict,
  PowerEvidence,
  PowerReading,
} from './erg-safety';
export {
  assessErgCadence,
  assessErgPower,
  COLLAPSE_RPM,
  createErgRescue,
  CADENCE_SILENT_REASON,
  ERG_CEILING_SHARE,
  ergCeiling,
  LOW_POWER_REASON,
  LOW_POWER_SECONDS,
  LOW_POWER_SHARE,
  NO_POWER_REASON,
  POWER_RECOVERING_REASON,
  RECOVERING_REASON,
  RELIEF_SHARE,
  STALLING_CADENCE,
  STOPPED_CADENCE,
  STOPPED_POWER,
  TRAINER_SILENT_REASON,
  TREND_WINDOW,
} from './erg-safety';

export type {
  HeartRateHold,
  HeartRateHoldContext,
  HeartRateSample,
  HoldDecision,
  HoldEnvelope,
  HoldReason,
  TrainerPowerRange,
} from './heart-rate-hold';
export {
  createHeartRateHold,
  holdEligible,
  holdEnvelope,
  HOLD_DEADBAND_BPM,
  HOLD_IMPLAUSIBLE_JUMP_BPM,
  HOLD_IMPLAUSIBLE_JUMP_SECONDS,
  HOLD_MAXIMUM_RISE_WATTS,
  HOLD_MAXIMUM_STEP_DOWN_WATTS,
  HOLD_MAXIMUM_STEP_UP_WATTS,
  HOLD_MEAN_SECONDS,
  HOLD_OVERSHOOT_BPM,
  HOLD_OVERSHOOT_RECOVERY_SECONDS,
  HOLD_OVERSHOOT_SECONDS,
  HOLD_PLAUSIBLE_MAXIMUM_BPM,
  HOLD_PLAUSIBLE_MINIMUM_BPM,
  HOLD_RISE_WINDOW_SECONDS,
  HOLD_SETTLING_SECONDS,
  HOLD_SILENCE_FALLBACK_SECONDS,
  HOLD_SILENCE_MINIMUM_READINGS,
  HOLD_SILENCE_WINDOW_SECONDS,
  HOLD_UPDATE_SECONDS,
  HOLD_WATTS_PER_BPM,
  plausibleReadings,
} from './heart-rate-hold';

export type {
  HoldStatus,
  PlayerIntent,
  PlayerOptions,
  PlayerPlan,
  PlayerState,
  PlayerStatus,
  PowerSample,
  RiderSample,
  WorkoutPlayer,
  WorkoutRescue,
} from './player';
export { createWorkoutPlayer, targetWattsOf } from './player';

export type {
  Accepted,
  OwnThresholds,
  PlanBlock,
  PlanMove,
  PlanRevision,
  PlanState,
  Proposal,
  ReasonCode,
  Refused,
  ReplanNotApplied,
  ReplanRecord,
  ReplanRule,
  SavedWorkout,
} from './replan';
export {
  decodeProposal,
  loadPlan,
  planNotApplied,
  readReplanRecord,
  MAXIMUM_WORKOUT_ID_CHARACTERS,
  PLAN_MOVE_KINDS,
  planWorkout,
  PROPOSAL_KEYS,
  REASON_CODES,
  REPLAN_BLOCK_MINUTES,
  REPLAN_BOUNDARY_LEAD_SECONDS,
  REPLAN_FRESHNESS_SECONDS,
  REPLAN_HARDER_INTERVAL_SECONDS,
  REPLAN_HOLD_RANGE_BPM,
  REPLAN_MAXIMUM_CUMULATIVE_PERCENT,
  REPLAN_MAXIMUM_MOVE_PERCENT,
  REPLAN_MAXIMUM_SWAP_RANGE_BPM,
  REPLAN_MOVE_INTERVAL_SECONDS,
  REPLAN_NOT_APPLIED,
  REPLAN_RULES,
  REPLAN_SCALE_PERCENTS,
  validateProposal,
} from './replan';
