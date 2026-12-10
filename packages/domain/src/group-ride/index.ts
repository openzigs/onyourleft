// SPDX-License-Identifier: Apache-2.0

/** The AI group ride's rules (epic #3296, ADR 0101 proposed): platform-free, seeded, per decision window. */

export type { GroupRideErrorCode } from './errors';
export { GroupRideError } from './errors';

// The version of these rules a ride was ridden under (#3303), kept with the ride.
export { GROUP_RIDE_CODE_VERSION } from './version';

// The kind of ride (#3420): no-drop, the default, or a drop ride with one warning.
export type { GroupRideKind } from './drop';
export {
  GROUP_DROP_WARNING_MS,
  GROUP_RIDE_DEFAULT_KIND,
  GROUP_RIDE_KINDS,
  isGroupRideKind,
} from './drop';

// The line's phases and each member's role (#3299): closed lists, exhaustive switches.
export type { LinePhase, LineSeats, RiderRole } from './roles';
export { asideRole, isLineRole, LINE_PHASES, lineRoles, RIDER_ROLES } from './roles';

// The paceline rotation for one line (#3299): who is on the front, the pull,
// the pull-off, the drift back and the latch. Roles, speeds and facts out;
// nothing reaches a trainer.
export type {
  LineMember,
  MemberView,
  RotationPull,
  RotationRequest,
  RotationSetup,
  RotationState,
  RotationStep,
  RotationView,
} from './rotation';
export {
  botPullPlannedMs,
  latchWheelOf,
  riderComePastFromMs,
  riderLifting,
  riderSurging,
  ROTATION_BEND_RADIUS_METRES,
  ROTATION_BOT_PULL_MS,
  ROTATION_CLIMB_HOLD_METRES,
  ROTATION_CATCH_UP_SHARE,
  ROTATION_EASE_SHARE,
  ROTATION_FADE_DWELL_MS,
  ROTATION_FADE_MARGIN_MPS,
  ROTATION_FRONT_FOLLOW_MPS,
  ROTATION_FORMING_MOST_MS,
  ROTATION_LINE_LEAST,
  ROTATION_LINE_MOST,
  ROTATION_PULL_STRENGTH_LEAST,
  ROTATION_PULL_STRENGTH_MOST,
  ROTATION_PULL_VARIATION,
  ROTATION_RIDER_CHANGE_MOST_MS,
  ROTATION_RIDER_GRACE_MS,
  ROTATION_RIDER_PULL_MS,
  ROTATION_RIDER_THROUGH_MS,
  ROTATION_RIDER_COME_PAST_LATEST_MS,
  ROTATION_RIDER_UNPASSED_MS,
  ROTATION_RIDER_UNPASSED_SHARE,
  ROTATION_RIDER_WHEEL_BAND_METRES,
  ROTATION_TIRED_WBAL_SHARE,
  ROTATION_WHEEL_BAND_METRES,
  ROTATION_WINDOW_MS,
  startRotation,
  stepRotation,
} from './rotation';

// How far off the rider's turn on the front is (#3655): the pulls still ahead
// of them, counted and added up. Read, never written.
export type { TurnAhead, TurnAheadView } from './turn-ahead';
export { riderTurnAhead } from './turn-ahead';

// The line at its real length (#3633): a bike length and a wheel gap a
// rider, every distance between two riders the open road between the
// wheels, and the draft read on it with an overlapping wheel's shelter faded.
export {
  GROUP_BIKE_LENGTH_METRES,
  GROUP_DRAFT_TOUCHING_METRES,
  GROUP_LINE_SPACING_METRES,
  groupDraftFactors,
  groupWheelGapM,
} from './spacing';

// The climb the front is told of (#3348): 0 from a climb's start to its crest,
// which `courseHillsAhead` alone stops reporting 200 m before the top.
export { LINE_CLIMB_EASED_METRES, LINE_CLIMB_EASING_METRES, lineClimbAheadM } from './climb-ahead';

// The rider's cue (#3302): at most one a window, events said once,
// corrections out of band for a dwell and rate limited. Kinds, never
// sentences; none urges more effort, and none carries a power.
export type {
  Cue,
  CueAsk,
  CueCoaching,
  CueCorrectionKind,
  CueEventKind,
  CueKind,
  CueLevel,
  CueState,
  CueStep,
  CueView,
  PendingCue,
} from './cues';
export {
  CUE_ASK,
  CUE_ASKS,
  CUE_CEILING_PER_MINUTE,
  CUE_CLIMB_AHEAD_METRES,
  CUE_CORRECTION_GAP_MS,
  CUE_CORRECTION_KINDS,
  CUE_DROP_KINDS,
  CUE_EASE_REPEAT_MS,
  CUE_EASED_DWELL_MS,
  CUE_EASED_METRES,
  CUE_EVENT_KINDS,
  CUE_FADE_CLEAN_ROTATIONS,
  CUE_GAP_DWELL_MS,
  CUE_GAP_METRES,
  CUE_KINDS,
  CUE_LAST_WHEEL_METRES,
  CUE_LEVEL_KINDS,
  CUE_LEVELS,
  CUE_LINE_UP_LINE_LEAST,
  CUE_LINE_UP_SEAT,
  CUE_NEXT_UP_AHEAD_MS,
  CUE_PAST_FRONT_DWELL_MS,
  CUE_PAST_FRONT_METRES,
  CUE_PLACE_GRACE_MS,
  CUE_PLACE_KINDS,
  CUE_PLACE_LEVEL_METRES,
  CUE_RUN_QUIET_MS,
  CUE_REMIND_BAND_SCALE,
  CUE_REMIND_EVENT_KINDS,
  CUE_SAME_CORRECTION_MOST,
  CUE_SHORTER_PULL_SHARE,
  CUE_SURGE_DWELL_MS,
  CUE_SURGE_MPS,
  CUE_TIME_CRITICAL,
  startCues,
  stepCues,
} from './cues';

// The group stepped through the one physics (#3300): the plan's power on the
// front, the lap race's wheel rule behind it, one draft call for every rider.
// The rider is read and never written; the physics is the caller's.
export type {
  GroupBot,
  GroupPhysics,
  GroupRideInput,
  GroupRideSetup,
  GroupRideState,
  GroupRideTick,
  GroupRetargetPoint,
  GroupRoad,
} from './step';
export {
  GROUP_COME_PAST_SHARE,
  GROUP_EASE_DOWN_PER_SECOND,
  GROUP_EASE_UP_PER_SECOND,
  GROUP_LEAST_ROLLING_MPS,
  GROUP_LEDGER_RESUME_SHARE,
  GROUP_PLAN_CARRY_LEAST_PER_SECOND,
  GROUP_REGAIN_MPS_PER_SECOND,
  GROUP_SET_OFF_MPS_PER_SECOND,
  groupFrontOdometer,
  retargetGroupRide,
  startGroupRide,
  stepGroupRide,
} from './step';

// No-drop (#3301): where the rider stands, the sweep, and a line that holds
// for the rider at a speed with no lower limit. Decided once a window, ridden
// by `stepGroupRide`; nothing for the rider but a standing.
export type { NoDropHold, NoDropState, NoDropStep, NoDropView, RiderStanding } from './no-drop';
export {
  NO_DROP_BREAK_AWAY_METRES,
  NO_DROP_BREAK_CLEAR_METRES,
  NO_DROP_BREAK_DWELL_MS,
  NO_DROP_BREAK_OPENING_MPS,
  NO_DROP_BREAK_SLOWING_MPS,
  NO_DROP_CARRIED_MOST_METRES,
  NO_DROP_CAUGHT_DWELL_MS,
  NO_DROP_CLIMB_RISE_METRES,
  NO_DROP_FLAT_BEHIND_METRES,
  NO_DROP_FLAT_GRADE_PERCENT,
  NO_DROP_FLAT_STEP_METRES,
  NO_DROP_FULL_EASE_SECONDS,
  NO_DROP_GAPPED_METRES,
  NO_DROP_KEPT_RELEASE_MS,
  NO_DROP_LIFT_CARRIES_MS,
  NO_DROP_OPENING_MPS,
  NO_DROP_PACE_CUT,
  NO_DROP_PACE_REAL_LOSS_MS,
  NO_DROP_PACE_REPEAT_MS,
  NO_DROP_PACE_RISE_PER_MINUTE,
  NO_DROP_PASS_METRES,
  NO_DROP_REACH_METRES,
  NO_DROP_RELEASE_MS,
  NO_DROP_SET_OFF_BUILD_MS,
  NO_DROP_SET_OFF_OWN_SPEED_METRES,
  NO_DROP_SET_OFF_REACHED_MPS,
  NO_DROP_SET_OFF_WHEEL_METRES,
  NO_DROP_SETTLE_MS,
  NO_DROP_SOFT_EASE_SHARE,
  NO_DROP_SOFT_RELEASE_MS,
  NO_DROP_WAIT_METRES,
  NO_DROP_WHEEL_HELD_MS,
  NO_DROP_WAIT_OPENING_MS,
  NO_DROP_SWEEP_TOW_REST_MS,
  NO_DROP_SWEEP_TOW_SHARE,
  noDropRole,
  noDropPacedToRider,
  noDropWaitingForRider,
  noDropWaitTold,
  RIDER_STANDINGS,
  startNoDrop,
  stepNoDrop,
} from './no-drop';
