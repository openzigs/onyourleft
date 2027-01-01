// SPDX-License-Identifier: Apache-2.0

/**
 * `@onyourleft/protocol` — the race-room wire format (#768).
 *
 * Every message a client (`apps/web`) and a room (`apps/instance`) exchange,
 * the encoder, a bounded decoder that refuses what it does not recognise, and
 * the version handshake. Here, under `packages/`, because it is the only place
 * both sides may import from; Apache-2.0, platform-free and with **no
 * production dependency**. See `README.md`.
 *
 * ```ts
 * // In a room, for every text frame a socket delivers:
 * const decoded = decodeClientMessage(text, { physicsVersion: PHYSICS_VERSION });
 * if (!decoded.ok) {
 *   // decoded.refusal.reason is one of REFUSAL_REASONS; a hello refused for a
 *   // version is answered with `refuse` before the socket is closed.
 * }
 * ```
 */

export type {
  ClientMessage,
  Countdown,
  Drafting,
  DraftStrength,
  DropRule,
  Finish,
  Frame,
  FrameLine,
  FrameRider,
  GroupLineConfig,
  Hello,
  HeldItem,
  ItemEvent,
  ItemEventKind,
  ItemKey,
  Items,
  ItemUse,
  LaneChange,
  LapRaceConfig,
  LineMember,
  LineOrder,
  LinePace,
  LinePhase,
  LinePress,
  LinePressKind,
  LineRole,
  PaceStep,
  ProtocolMessage,
  Refuse,
  RefuseReason,
  Report,
  RiderName,
  RidingPosition,
  RoomConfig,
  RoomKind,
  RoomMessage,
  Standings,
  StandingsRider,
  VoiceLink,
  Welcome,
} from './messages';
export {
  FLAG_BOT,
  FLAG_COASTING,
  FLAG_FINISHED,
  FLAG_PLAUSIBILITY,
  DRAFT_STRENGTH_PROTOCOL_VERSION,
  FRAME_INTERVAL_MS,
  INSTANCE_FULL_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  ACCEPTED_PROTOCOL_VERSIONS,
  REPORT_INTERVAL_MS,
} from './messages';

export type { Field, Shape } from './schema';
export {
  CLIENT_MESSAGE_TYPES,
  CLIENT_OUTCOME_FIELDS,
  DROP_RULES,
  ITEM_KEYS,
  LANE_COUNT,
  LINE_PHASES,
  LINE_PRESSES,
  LINE_ROLES,
  MAXIMUM_DRAFT_STRENGTH_PERCENT,
  MAXIMUM_COUNTDOWN_MS,
  MAXIMUM_GAP_DECISECONDS,
  MAXIMUM_ITEM_EVENTS,
  MAXIMUM_LAPS,
  MAXIMUM_LINE_MEMBERS,
  MAXIMUM_MESSAGE_BYTES,
  MAXIMUM_NESTING_DEPTH,
  MAXIMUM_RACE_OFFSET_CENTIMETRES,
  MAXIMUM_REPORTED_POWER_WATTS,
  MAXIMUM_RIDERS,
  MAXIMUM_TICKET_LENGTH,
  MAXIMUM_WATTS_PER_KILOGRAM_TENTHS,
  MESSAGE_FIELDS,
  MINIMUM_LINE_MEMBERS,
  PACE_STEPS,
  ROOM_MESSAGE_TYPES,
  VOICE_INVITE_PATTERN,
} from './schema';

export type { DecodeExpectations, Decoded, Refusal, RefusalReason } from './codec';
export {
  decodeClientMessage,
  decodeRoomMessage,
  encodeMessage,
  ProtocolEncodeError,
  REFUSAL_REASONS,
  utf8ByteLength,
} from './codec';

export {
  BUILT_IN_COURSE_NAMESPACES,
  isBuiltInCourseId,
  type BuiltInCourseNamespace,
} from './built-in-course';
