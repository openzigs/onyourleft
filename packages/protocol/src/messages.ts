// SPDX-License-Identifier: Apache-2.0

/**
 * Every message a client and a race room exchange, as types.
 *
 * The shape is [spike 0007](../../../docs/spikes/0007-race-room-under-workerd.md)
 * §1's and [ADR 0028](../../../docs/adr/0028-racing-fairness.md) D-2's, on the
 * transport [ADR 0037](../../../docs/adr/0037-instance-runtime-hosting-and-transport.md)
 * D-3 and D-4 chose: JSON over a WebSocket, a client reporting twice a second,
 * the room answering once a second.
 *
 * ```text
 * client → room   hello   { protocol, physicsVersion, ticket }
 * room → client   welcome { riderId, routeRef: { sha256 }, roomConfig, voiceInvite? } | refuse { reason }
 * client → room   report  { sequence, atMs, powerWatts, cadenceRpm? }        every 500 ms
 * client → room   item-use { sequence, atMs }                               a lap race only
 * client → room   lane    { sequence, atMs, lane }                           a lap race only
 * client → room   line-press { sequence, atMs, press }                       a group line only
 * client → room   line-pace  { sequence, atMs, step }                        a led group line only
 * client → room   line-order { sequence, atMs, frontFirst: [riderId, …] }    a led group line only
 * client → room   draft-strength { sequence, atMs, percent }                  a group ride that drafts only
 * room → client   frame   { tick, ackSequence?, riders: [[id, dm, cm/s, draft %, flags, …lap]], itemEvents?, line? }   every 1 s
 * room → client   countdown { startsInMs }                                  a race, and an event's ride
 * room → client   name    { riderId, displayName }                           a race only
 * room → client   standings { tick, riders: [[id, gap ds, W/kg ×10, flags]] }  a race only, every 1 s
 * room → client   finish  { order: [riderId, …] }                            a race only
 * room → client   voice   { voiceInvite? }                                    the room's voice link changed
 * ```
 *
 * ## Three things that are decisions
 *
 * - **A report carries power, never a position.** The room re-simulates every
 *   rider (ADR 0028 D-2); a client that could report where it is could report
 *   where it would like to be.
 * - **A report carries no `riderId`.** ADR 0028 D-2's report names one, and
 *   the room attaches it — from the connection the report arrived on, never
 *   from the wire. A rider id a client could write is one it could forge.
 * - **A lap race's client sends inputs, never outcomes** (#1908, ADR 0060
 *   D-5.4). It may ask to use its held item ({@link ItemUse}) and to change
 *   lane ({@link LaneChange}); which item it holds, whether a use hit anyone,
 *   its race offset, its laps and its place are the room's, and arrive in the
 *   frame. A client message that names an outcome is refused
 *   `outcome-from-client` (`schema.ts` §`CLIENT_OUTCOME_FIELDS`).
 * - ⚠️ **No field anywhere carries a latitude or a longitude.** A rider is
 *   placed by distance along the route (ADR 0028 D-7.3), and the route is
 *   named by the SHA-256 of its content, never inlined: its geometry travels
 *   once, over HTTP, through the route-share path (#784), which refuses a
 *   route that starts in a privacy zone. `coordinates.test.ts` walks every
 *   schema for a coordinate-named field.
 */

/**
 * The version of this wire format. A room refuses a client on any other.
 *
 * **2** since #1347 ([ADR 0051](../../../docs/adr/0051-live-race-standings.md)):
 * a race's room names its riders ({@link RiderName}) and sends its standings
 * ({@link Standings}) every tick — and, from #787 in the same unreleased
 * version, a welcome says whether the room drafts ({@link RoomConfig.drafting})
 * and a frame's `draftPercent` is the room's draft, no longer always 0. A version-1 build is refused
 * `protocol-mismatch` at its hello, and told to update
 * (`apps/web` §`room-ride.ts` `ROOM_REFUSED_TEXT`), rather than seated in a
 * race whose list it cannot show.
 *
 * **3** since #1908 (epic #1894, [ADR 0060](../../../docs/adr/0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md)):
 * a lap race with items. A welcome may carry the race's laps and items
 * setting ({@link RoomConfig.lapRace}), a client may send an {@link ItemUse}
 * and a {@link LaneChange}, and a frame may carry each rider's race offset,
 * lane, held item and laps ({@link FrameRider}) and the tick's
 * {@link ItemEvent}s. A version-2 build is refused `protocol-mismatch` at its
 * hello, as a version-1 build was by version 2.
 *
 * **4** since #875 (spike 0017 option A, #794): a welcome may carry the
 * room's Discord voice link ({@link Welcome.voiceInvite}). The decoder refuses
 * a key it does not know (`codec.ts`, `unknown-key`), so a version-3 build
 * would refuse every welcome from a room with voice; it is refused
 * `protocol-mismatch` at its hello instead, and told to update. In the same
 * unreleased version, #876 added {@link VoiceLink}: the room's link changed
 * under riders it had already welcomed.
 *
 * **5** since #3433 (ADR 0104, accepted on #3464, D-2.4 to D-2.7): a group line in a room of kind `ride`. A welcome may carry
 * the line's settings ({@link RoomConfig.groupLine}), a frame may carry the
 * line's state ({@link Frame.line}) and mark a rider as a bot
 * ({@link FLAG_BOT}), and a client may send a {@link LinePress}, and in a led
 * line a {@link LinePace} and a {@link LineOrder}. A version-4 build would
 * refuse such a welcome and frame as an unknown key; it is refused
 * `protocol-mismatch` at its hello instead, as version 4 refused version 3.
 *
 * **6** since #3749: a room may refuse a hello `instance-full`
 * ({@link RefuseReason}) — the instance it runs on holds as many riders,
 * rooms or sockets as its operator set. The decoder refuses an enum value it
 * does not know (`bad-value`), so a version-5 build would read that refusal as
 * a malformed message and be left with only its close code. ⚠️ Unlike every
 * version before it, version 6 does NOT refuse the version before it: see
 * {@link ACCEPTED_PROTOCOL_VERSIONS}.
 *
 * **7** since #4591 (ADR 0038's amendment of 2026-12-20): a draft strength. A
 * welcome says the one its rider is ridden at
 * ({@link RoomConfig.draftStrengthPercent}), and in a
 * group ride that drafts a client may send its rider's own
 * ({@link DraftStrength}). A version-6 build would refuse the welcome's new
 * key as unknown, so a room never sends it one: versions 5 and 6 are still
 * seated ({@link ACCEPTED_PROTOCOL_VERSIONS}), are ridden at the room's
 * strength, and are corrected by the room's frames as ever.
 */
export const PROTOCOL_VERSION = 7;

/**
 * The versions a room seats (#3749, the owner's ruling of 2026-12-05): 6 and
 * 5, so the apps already installed are not locked out of rooms by an
 * instance that runs version 6. A room never sends a version-5 client the
 * `instance-full` refusal it cannot decode — only its close code, `4007` —
 * and a version-6 client refused `protocol-mismatch` by an instance still on
 * version 5 says hello again as version 5, which such an instance never
 * refuses `instance-full`. ⚠️ Version 5 is to be dropped after the next store
 * release, in a change of its own.
 *
 * And 7 with them since #4591: a room tells a version-5 or version-6 client
 * nothing of a draft strength, which neither could decode
 * ({@link DRAFT_STRENGTH_PROTOCOL_VERSION}).
 */
export const ACCEPTED_PROTOCOL_VERSIONS: readonly number[] = [5, 6, PROTOCOL_VERSION];

/** The first version that decodes a `refuse` naming `instance-full` (#3749). */
export const INSTANCE_FULL_PROTOCOL_VERSION = 6;

/**
 * The first version whose welcome may carry
 * {@link RoomConfig.draftStrengthPercent}, and that sends a
 * {@link DraftStrength} (#4591).
 */
export const DRAFT_STRENGTH_PROTOCOL_VERSION = 7;

/** Where a rider's hands are, fixed by the race — `@onyourleft/physics`' `RidingPosition`. */
export type RidingPosition = 'upright' | 'hoods' | 'drops';

/** The first thing a client says. */
export interface Hello {
  readonly type: 'hello';
  /** {@link PROTOCOL_VERSION} of the client's build. */
  readonly protocol: number;
  /** `@onyourleft/physics`' `PHYSICS_VERSION` of the client's build (ADR 0028 D-2 rule 5). */
  readonly physicsVersion: number;
  /** An opaque admission ticket. What it proves is the room's business (#779). */
  readonly ticket: string;
}

/** One power sample — ADR 0028 D-2's report, less the `riderId` the room attaches. */
export interface Report {
  readonly type: 'report';
  /** Increasing per rider; a room admits a report only past the last one it admitted. */
  readonly sequence: number;
  /** The client's own clock when it sampled, in milliseconds. */
  readonly atMs: number;
  readonly powerWatts: number;
  readonly cadenceRpm?: number;
}

/**
 * A lap race's input: use the item the room says this rider holds — #1908.
 *
 * ⚠️ **It names no item.** The item used is the one the room holds for the
 * rider, so a client cannot use an item it was never given (#1909 refuses a
 * use with nothing held by changing nothing).
 */
export interface ItemUse {
  readonly type: 'item-use';
  /** Increasing per rider, as a {@link Report}'s; the room admits one only past the last it admitted. */
  readonly sequence: number;
  /** The client's own clock when the rider pressed, in milliseconds. */
  readonly atMs: number;
}

/** A lap race's input: ride in this lane from now — #1908, ADR 0060 D-6.3. */
export interface LaneChange {
  readonly type: 'lane';
  /** Increasing per rider, as a {@link Report}'s. */
  readonly sequence: number;
  /** The client's own clock when the rider steered, in milliseconds. */
  readonly atMs: number;
  /** `0` to `schema.ts` §`LANE_COUNT` − 1; the middle lane is where a race starts. */
  readonly lane: number;
}

/**
 * A group ride's input: ride this rider at this draft strength from now —
 * #4591, the owner's ruling of 2026-12-20 (ADR 0038's amendment of that date).
 *
 * ⚠️ **It names no rider.** The room attaches it from the connection it
 * arrived on, as it does a {@link Report}, so no rider can state another's.
 * ⚠️ **An input, never an outcome**: it carries what the rider asked for, and
 * the room decides what `k` that makes (ADR 0038 D-4). A room takes it only
 * in a group ride that drafts; in a race the strength is the room's
 * ({@link RoomConfig.draftStrengthPercent}) and this changes nothing.
 */
export interface DraftStrength {
  readonly type: 'draft-strength';
  /** Increasing per rider, as a {@link Report}'s; the room admits one only past the last it admitted. */
  readonly sequence: number;
  /** The client's own clock when the rider moved the control, in milliseconds. */
  readonly atMs: number;
  /**
   * The strength, in whole percent: `0` is no draft and
   * `schema.ts` §`MAXIMUM_DRAFT_STRENGTH_PERCENT` is the model's own. A whole
   * number, so a room and a client divide the same integer by 100 and reach
   * the same bits.
   */
  readonly percent: number;
}

/**
 * A rider's press in a group line — #3433, ADR 0104 D-2.7, restating
 * `@onyourleft/store` §`GROUP_RIDE_PRESSES` for the three a room takes.
 * `pull-off` ends the rider's pull; `sit-in` and `sit-out` start and end
 * sitting in (ADR 0101 D-3.7).
 */
export type LinePressKind = 'pull-off' | 'sit-in' | 'sit-out';

/**
 * A group line's input: the rider pressed — #3433, ADR 0104 D-2.7.
 *
 * ⚠️ **An input, never an outcome** (ADR 0060 D-5.4's rule). The room decides
 * what a press does, by the solo mode's rules: a pull-off from a rider who is
 * not on the front changes nothing. It carries **no rider id** (the room
 * attaches it from the connection) and no field for a power, a resistance or
 * an ERG target, which `line-schema.test.ts` holds.
 */
export interface LinePress {
  readonly type: 'line-press';
  /** Increasing per rider, as a {@link Report}'s. */
  readonly sequence: number;
  /** The client's own clock when the rider pressed, in milliseconds. */
  readonly atMs: number;
  readonly press: LinePressKind;
}

/** One step of the line's pace: the solo mode's *Slower* (`down`) or *Faster* (`up`) step (#3424). */
export type PaceStep = 'down' | 'up';

/**
 * A ride leader's input: step the line's pace down or up — #3433, ADR 0104
 * D-3.7.
 *
 * ⚠️ **One step, never a number.** What a step is, and the bounds of the
 * line's target speed, are the room's (D-3.7): a client cannot name a speed,
 * so it cannot name one past them. **Never a power, a resistance or an ERG
 * target for anyone, the leader included** (D-6.5). The room takes it only
 * from the connection it holds as the leader's (D-2.7); from any other it
 * changes nothing. No rider id: the room attaches it.
 */
export interface LinePace {
  readonly type: 'line-pace';
  /** Increasing per rider, as a {@link Report}'s. */
  readonly sequence: number;
  /** The client's own clock when the leader pressed, in milliseconds. */
  readonly atMs: number;
  readonly step: PaceStep;
}

/**
 * A ride leader's input: the order the line's members take the front, front
 * first — #3433, ADR 0104 D-3.7. Applied by the room from the next pull-off,
 * never to the pull under way; no human is moved.
 *
 * ⚠️ **Every member of the line, once each.** A room decodes it against the
 * line it is riding (`codec.ts` §`DecodeExpectations.lineMembers`), and refuses
 * an order that names a member twice, a rider who is not in the line, or
 * leaves a member out. As {@link LinePace}, it is taken only from the leader's
 * connection and carries no rider id of the sender.
 */
export interface LineOrder {
  readonly type: 'line-order';
  /** Increasing per rider, as a {@link Report}'s. */
  readonly sequence: number;
  /** The client's own clock when the leader set it, in milliseconds. */
  readonly atMs: number;
  /** Room rider numbers, front first. Not `order`, which a client may never send (`CLIENT_OUTCOME_FIELDS`). */
  readonly frontFirst: readonly number[];
}

/**
 * An item, by key — `@onyourleft/domain` §`ItemKind`, restated because this
 * package has no production dependency (`lap-race-agreement.test.ts` holds the
 * two equal). A key, never a rider-facing word.
 */
export type ItemKey = 'tailwind' | 'tow' | 'puddle' | 'crosswind-gust' | 'rain-cape';

/** What a lap racer holds: an item, or `none`. */
export type HeldItem = ItemKey | 'none';

/** A lap race's items setting, chosen when the room is made and fixed for it — the {@link Drafting} precedent. */
export type Items = 'on' | 'off';

/** A lap race's settings, said in the welcome so every rider knows them before the start (#1908). */
export interface LapRaceConfig {
  /** How many laps of the route the race is: 1 to `schema.ts` §`MAXIMUM_LAPS`. */
  readonly laps: number;
  readonly items: Items;
}

/**
 * How a group line treats a rider who falls off it — ADR 0104 D-4, chosen when
 * the room is made and fixed for it. `no-drop`, the default, waits for the
 * slowest human with no lower limit; `drop` holds its pace; `soft-drop` drops
 * on climbs and regroups after each.
 */
export type DropRule = 'no-drop' | 'drop' | 'soft-drop';

/**
 * A group line's settings, said in the welcome so every rider knows them
 * before they join — #3433, ADR 0104 D-1.2, D-2.5. Present in a room of kind
 * `ride` with a group line, and only there.
 *
 * ⚠️ **No seed** (D-2.4): the line's seed stays the room's, as a lap race's
 * does. No client steps the rules, so none needs it.
 */
export interface GroupLineConfig {
  /**
   * `@onyourleft/domain` §`GROUP_RIDE_CODE_VERSION` of the rules the room runs
   * (D-2.5). A client on other rules shows none of the line's cues: it leaves
   * the room and says why.
   */
  readonly rulesVersion: number;
  readonly drop: DropRule;
  /** Whether the line has a ride leader (D-3.6): `off` by default, and for the room's life. */
  readonly leader: 'on' | 'off';
}

/** What kind of room this is: a race has a finish order, a group ride does not. */
export type RoomKind = 'race' | 'ride';

/** The room's settings a client needs to simulate the same ride the room does. */
export interface RoomConfig {
  readonly kind: RoomKind;
  /** The race's position, for everybody, never the rider's (ADR 0028 D-1). */
  readonly ridingPosition: RidingPosition;
  /** How often the client reports — {@link REPORT_INTERVAL_MS} by default. */
  readonly reportIntervalMs: number;
  /** How often the room sends a frame — {@link FRAME_INTERVAL_MS} by default. */
  readonly frameIntervalMs: number;
  /**
   * Whether this room drafts its riders — #787, the owner's ruling of
   * 2026-09-30: on by default, chosen by whoever made the room and fixed for
   * it, and said in the welcome so every rider knows before the start. `off`
   * is every rider at `k = 1`, through the same code (ADR 0038).
   */
  readonly drafting: Drafting;
  /**
   * The draft strength the welcomed rider is ridden at, in whole percent —
   * #4591, the owner's ruling of 2026-12-20. In a **race** it is the room's,
   * what every rider is ridden at: chosen by whoever made the room, fixed for
   * it, and said here so every rider knows before the start. In a **group
   * ride** it is THIS RIDER's: the room's (full) on a new seat, and on a
   * rejoin the strength the seat kept — so a session that never held it (an
   * app started again, a second device) shows, predicts and records what the
   * room rides. That rider may then change it ({@link DraftStrength}). With
   * {@link drafting} `off` it changes nothing.
   *
   * Absent from a room on an earlier version, and never sent to a client
   * below {@link DRAFT_STRENGTH_PROTOCOL_VERSION}: absent is full strength,
   * and a room that does not say it takes no {@link DraftStrength}.
   */
  readonly draftStrengthPercent?: number;
  /**
   * Present in a lap race, and only there (#1908): a lap race is a `race` on
   * a loop route whose welcome carries this. One field holding both settings,
   * so a welcome cannot carry laps without an items setting or the reverse.
   */
  readonly lapRace?: LapRaceConfig;
  /**
   * Present in a room of kind `ride` with a group line, and only there
   * (#3433, ADR 0104 D-1.3): the decoder refuses it in a race.
   */
  readonly groupLine?: GroupLineConfig;
}

/** A room's drafting setting (#787). */
export type Drafting = 'on' | 'off';

/** ADR 0037 D-4: ingest at 2 Hz. */
export const REPORT_INTERVAL_MS = 500;

/** ADR 0037 D-4: fan-out at 1 Hz. */
export const FRAME_INTERVAL_MS = 1000;

/** The room's answer to a hello it accepts. */
export interface Welcome {
  readonly type: 'welcome';
  readonly riderId: number;
  /** The route, by the SHA-256 of its content, lower-case hex. Never its geometry. */
  readonly routeRef: { readonly sha256: string };
  readonly roomConfig: RoomConfig;
  /**
   * The room's Discord voice channel, as an invite link — #875, spike 0017
   * option A. Present only where the instance's operator turned voice on and
   * the room has a channel (a rider's private room, `apps/instance`
   * §`voice/room-voice.ts`), and absent everywhere else: a room works exactly
   * as it does without it.
   *
   * ⚠️ **In the welcome, and so only after admission**: a hello that is
   * refused is answered by a {@link Refuse}, which carries no link, so a
   * rider the room does not admit never receives one. Held to
   * `schema.ts` §`VOICE_INVITE_PATTERN`, so a client can put it in an `href`
   * knowing it opens Discord's invite host and nothing else.
   */
  readonly voiceInvite?: string;
}

/**
 * Why a room refused a hello. Settled by #779, where the room that sends them
 * was built (they were placeholders in #768):
 *
 * - `protocol-mismatch`, `physics-mismatch` — ADR 0028 D-2 rule 5.
 * - `ticket-refused` — the room's admission does not accept the ticket: not
 *   one it issued, expired, or for another room. It says nothing about why, so
 *   a refusal cannot be used to probe which tickets exist.
 * - `room-full` — every seat is taken (ADR 0037 D-7: 50 by default, 100 at most).
 * - `room-closed` — the room admits nobody new: a race that has started, to an
 *   athlete who holds no seat; a race to an athlete whose seat was given up
 *   when their rejoin window ran out (they did not finish); a room that has
 *   finished. Added by #779 while version 1 is unshipped — without it the only
 *   honest answers to a late hello were two that name something else.
 * - `instance-full` — the INSTANCE holds as many riders seated, rooms running
 *   or room sockets as its operator set (#3749). Never sent to a rider
 *   rejoining a seat they still hold, and sent before the room changes. Not
 *   the room's own capacity, which is `room-full`. Version 6.
 */
export type RefuseReason =
  | 'protocol-mismatch'
  | 'physics-mismatch'
  | 'ticket-refused'
  | 'room-full'
  | 'room-closed'
  | 'instance-full';

/** The room's answer to a hello it does not accept. */
export interface Refuse {
  readonly type: 'refuse';
  readonly reason: RefuseReason;
}

/** The room's plausibility rule has flagged this rider (ADR 0028 D-2 rule 3). */
export const FLAG_PLAUSIBILITY = 1;

/** The room is coasting this rider: its last report was inadmissible or never came (rule 1). */
export const FLAG_COASTING = 2;

/**
 * In a race's {@link Standings} only: this rider has crossed the line (#1347).
 * A frame's flags never carry it — a frame says where a rider is, and a
 * finisher stays where they crossed.
 */
export const FLAG_FINISHED = 4;

/**
 * In a frame only: this rider is one of a group line's bots — #3433, ADR
 * 0104 D-2.6. A bot rides under a room rider number from the room's own
 * range, never reused for a human and never an athlete id, as no room rider
 * number is. A frame's flags never carry {@link FLAG_FINISHED}.
 */
export const FLAG_BOT = 8;

/**
 * One rider in a frame. On the wire, a five-slot array in this order — or, in
 * a lap race, nine: the five, then {@link raceOffsetCentimetres},
 * {@link lane}, {@link held} and {@link lapsDone}, all four or none
 * (`schema.ts` §`Shape` `tail`). Every one of the four is the ROOM's answer
 * (ADR 0028 D-2 rule 4, ADR 0060 D-5.4); a client never sends one.
 */
export interface FrameRider {
  readonly riderId: number;
  /** Distance along the route, in whole decimetres. */
  readonly decimetres: number;
  readonly centimetresPerSecond: number;
  /**
   * The share of this rider's aerodynamic drag the room's draft model removed
   * on this tick, `(1 − k) × 100` rounded (#787, ADR 0038 D-5): 0 riding
   * alone and in a room with drafting off.
   */
  readonly draftPercent: number;
  /** {@link FLAG_PLAUSIBILITY}, {@link FLAG_COASTING} and {@link FLAG_BOT}, or'd. */
  readonly flags: number;
  /**
   * A lap race only: how far items have moved this rider from their effort
   * distance, in whole centimetres, within ± `schema.ts`
   * §`MAXIMUM_RACE_OFFSET_CENTIMETRES` (ADR 0060 D-3.3's B). Never sent to a
   * trainer (ADR 0060 D-3).
   */
  readonly raceOffsetCentimetres?: number;
  /** A lap race only: the lane the room has this rider in. */
  readonly lane?: number;
  /** A lap race only: the item the room holds for this rider. */
  readonly held?: HeldItem;
  /** A lap race only: laps completed at the drawn distance. */
  readonly lapsDone?: number;
}

/** What happened to an item on a tick (#1908). */
export type ItemEventKind = 'pick-up' | 'use' | 'hit';

/**
 * One item event of a tick, for a client to announce — #1908. On the wire, a
 * three-slot array in this order.
 *
 * ⚠️ **A rider id and an item key, never a place.** A hit names who was hit
 * and by what kind of item, not where; a client that wants to draw it reads
 * the rider's distance and lane from the same frame.
 */
export interface ItemEvent {
  readonly riderId: number;
  /** `pick-up`: the rider now holds the item; `use`: the rider used it; `hit`: an item of this key hit the rider. */
  readonly event: ItemEventKind;
  readonly item: ItemKey;
}

/**
 * A group line's phase — `@onyourleft/domain` §`LINE_PHASES`, restated
 * because this package has no production dependency
 * (`group-line-agreement.test.ts` holds the two equal).
 */
export type LinePhase = 'forming' | 'steady' | 'changing' | 'latching' | 'waiting' | 'regrouping';

/** A member's role in a group line — `@onyourleft/domain` §`RIDER_ROLES`, restated likewise. */
export type LineRole =
  | 'on-front'
  | 'second-wheel'
  | 'in-line'
  | 'last-wheel'
  | 'drifting-back'
  | 'latching'
  | 'gapped'
  | 'off-the-back'
  | 'off-the-front'
  | 'sitting-in'
  | 'dropped';

/** One member of a group line and its role. On the wire, a two-slot array in this order. */
export interface LineMember {
  /** A room rider number: a human's, or a bot's ({@link FLAG_BOT}). */
  readonly riderId: number;
  readonly role: LineRole;
}

/**
 * A group line's state on this frame's tick — #3433, ADR 0104 D-2.4. In the
 * frame and not a message of its own, so the roles are those of the positions
 * beside them, and the tick is the frame's own {@link Frame.tick}: a second
 * copy could only disagree with it.
 *
 * ⚠️ **The line's state and nothing per rider** (D-2.3): no cue, no sentence,
 * no correction and no gap. Each device works out its own rider's cues from
 * this and its own power (#3435). **No coordinate and no place** (ADR 0004 D,
 * D-9.2): rider numbers, a phase, roles and a speed. No field for a power, a
 * resistance or an ERG target (D-6.6), which `line-schema.test.ts` holds.
 *
 * The decoder holds the relations a schema cannot state (`codec.ts`
 * §`readRelations`): every member is a rider of the same frame, the member
 * aside and the leader are members, and the leader is not a bot.
 */
export interface FrameLine {
  readonly phase: LinePhase;
  /**
   * Every member of the line, front first, one role each: `schema.ts`
   * §`MINIMUM_LINE_MEMBERS` to §`MAXIMUM_LINE_MEMBERS`, none twice. The member
   * aside is listed where the room has them.
   */
  readonly order: readonly LineMember[];
  /** The member out of the line after a pull, if any. */
  readonly aside?: number;
  /** The group's speed, in whole centimetres a second, as a frame rider's. */
  readonly speedCentimetresPerSecond: number;
  /** In a led room (D-3.6), the ride leader's room rider number: always a human member. */
  readonly leader?: number;
}

/** The room's tick: the whole field, once a second. */
export interface Frame {
  readonly type: 'frame';
  readonly tick: number;
  /** The last report sequence the room admitted from the recipient; absent before the first. */
  readonly ackSequence?: number;
  readonly riders: readonly FrameRider[];
  /**
   * A lap race only: the item events of this tick, at most `schema.ts`
   * §`MAXIMUM_ITEM_EVENTS`. Absent or empty on a tick with none. An
   * announcement, never state: every outcome is also in {@link riders}.
   */
  readonly itemEvents?: readonly ItemEvent[];
  /** A group line only (#3433): the line's state on this tick. */
  readonly line?: FrameLine;
}

/**
 * A race's countdown has begun — #785. Sent to every seated rider when the
 * race is started, and to a rider who joins or rejoins during it.
 *
 * ⚠️ **A duration, never an instant.** `startsInMs` is how long after the room
 * SENT it the first tick is, on the room's own clock. A client counts it down
 * from when it arrived on its own clock, so a client whose clock is minutes
 * off still shows the right number, and it is the room's first frame — never
 * the client's countdown — that lets the ride go (ADR 0028 D-2: the room's
 * position is the one that counts).
 *
 * Since #5130 an event's room sends it too, **a group ride's as well as a
 * race's** (ADR 0128 D-1.5): that room is made with its start and holds its
 * riders until then. The message is what it was, every accepted version
 * decodes it, and only a build that can join an event is ever in such a room,
 * so {@link PROTOCOL_VERSION} is unchanged.
 *
 * Added while version 1 has no rider on it (#784 is the first way into a
 * room): a client of an earlier build drops a message whose type it does not
 * know (`net/room-session.ts`), and a room never sends it to one that asked
 * for nothing else, so {@link PROTOCOL_VERSION} is unchanged.
 */
export interface Countdown {
  readonly type: 'countdown';
  readonly startsInMs: number;
}

/**
 * A race's rider, by name — #1347, ADR 0051. The name is the athlete's PUBLIC
 * projection (`apps/instance` §`auth/public-athlete.ts`, #774) and nothing
 * else about them: a room has no field for a mass, a power or a place.
 *
 * Sent once per seat: to every connected rider when a seat is taken, and the
 * whole field to a rider as they are welcomed or welcomed back. One message a
 * rider rather than a roster, so a hundred 32-character names never meet
 * {@link MAXIMUM_MESSAGE_BYTES} in one message.
 */
export interface RiderName {
  readonly type: 'name';
  readonly riderId: number;
  readonly displayName: string;
}

/**
 * One rider in a race's standings — #1347, ADR 0051. On the wire, a four-slot
 * array in this order.
 *
 * ⚠️ **Power-to-weight and never power** (ADR 0028's 2026-09-22 rule: power OR
 * W/kg for a rider, never both; ruling Q17). The room divides by the declared
 * mass it holds, and the mass never leaves it.
 */
export interface StandingsRider {
  readonly riderId: number;
  /**
   * The time gap, computed BY THE ROOM from its own positions, between this
   * rider and the recipient, in whole tenths of a second: **positive when this
   * rider is behind the recipient**, negative when ahead, 0 for the
   * recipient's own row. "Behind by 12 s" means the recipient passed where
   * this rider is now 12 s ago. A client never computes a gap of its own.
   */
  readonly gapDeciseconds: number;
  /**
   * The power the room simulated this rider at on this tick, per kilogram, in
   * tenths. 0 for a rider it coasted, and for a finisher, whom it no longer
   * simulates.
   */
  readonly wattsPerKilogramTenths: number;
  /** The frame's {@link FLAG_PLAUSIBILITY} and {@link FLAG_COASTING}, and {@link FLAG_FINISHED}, or'd. */
  readonly flags: number;
}

/**
 * A race's standings — #1347, ADR 0051, superseding ADR 0028 D-7.7: every
 * rider still in the race, **in the room's order** — finishers first, by their
 * finish, then everybody on the road by distance along the route, furthest
 * first. Sent after each frame of a running race, to each rider with gaps to
 * THEM, so two riders are sent different numbers about the same field.
 *
 * Never in a group ride: ADR 0028 D-7.2, nobody leads one (ADR 0051 D-3).
 */
export interface Standings {
  readonly type: 'standings';
  /** The frame's tick these are the standings of. */
  readonly tick: number;
  readonly riders: readonly StandingsRider[];
}

/** The result of a race: rider ids in finishing order. */
export interface Finish {
  readonly type: 'finish';
  readonly order: readonly number[];
}

/**
 * The room's Discord voice link changed — #876: a rider was removed from the
 * room or banned, so its channel was replaced (spike 0017 §3.3) and the riders
 * still in the room are given the new link. Absent `voiceInvite` is no voice
 * any more. Sent only to riders the room has already welcomed, and never to
 * the rider who was removed or banned; held to `schema.ts`
 * §`VOICE_INVITE_PATTERN` as a welcome's link is.
 */
export interface VoiceLink {
  readonly type: 'voice';
  readonly voiceInvite?: string;
}

/** What a client may send. */
export type ClientMessage =
  Hello | Report | ItemUse | LaneChange | LinePress | LinePace | LineOrder | DraftStrength;

/** What a room may send. */
export type RoomMessage =
  Welcome | Refuse | Frame | Countdown | RiderName | Standings | Finish | VoiceLink;

/** Every message. */
export type ProtocolMessage = ClientMessage | RoomMessage;
