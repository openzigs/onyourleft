// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A group ride on a ride** — #3303, epic #3296,
 * [ADR 0101](../../../../../docs/adr/0101-the-ai-group-ride.md): the line of
 * bots stepped beside the rider on the simulation's own steps, the rider's
 * draft from it, where the bots are drawn, and what the ride keeps of it.
 * `lap-race/ride-race.ts` is the pattern, and `GameView.tsx` is the caller.
 *
 * ## What it feeds, and what it reads back
 *
 * {@link stepGroupRideSession} calls `@onyourleft/domain` §`stepGroupRide`
 * once for each simulation step that ran, with the rider's odometer and speed
 * as that step began, on `@onyourleft/physics` §`groupRidePhysics`. Out of
 * each tick it keeps:
 *
 * - **{@link GroupRideSession.riderDraft}**, `tick.draft` at the rider: the
 *   one draft call the bots were ridden at. `GameView` hands it to
 *   `GameSimulation.draftWith`, where it is a multiplier on the rider's drag
 *   and nothing else (ADR 0038 D-1), as a lap race's is.
 * - **{@link GroupRideSession.groupSpeedMps}**, `tick.groupSpeedMps`: the
 *   group's speed now. It is the plan's on the road under the front, the
 *   eased speed while the line holds for the rider, and **the paced speed
 *   once the line is paced to them** (the amendment of 2026-11-27). The log
 *   keeps it; the HUD's strip (#3305) reads it here.
 * - the line's phase and the rider's role, for the log (below).
 * - **{@link GroupRideSession.cue}**, the rider's cue (#3305): each tick's
 *   rotation and what it read go to `@onyourleft/domain` §`stepCues` with the
 *   rider's power, and a drop ride's warning (#3420), and the last cue it
 *   selected is kept with its instant on
 *   the group's clock. The HUD's cue line and the announcer read it
 *   (`hud/group-ride-hud.ts`); {@link groupRideStrip} is the HUD's role strip.
 *   **With no power reading the selector says nothing** (ADR 0101 D-6.11).
 *
 * ## The rider has stopped
 *
 * `riderStopped` is the caller's word (ADR 0101 D-4.4, D-6.11): `GameView`
 * says it while the recording is auto-paused or the power reading is not
 * live, and the line then waits, at a speed with no lower limit.
 *
 * ## The rider is read and never written
 *
 * Nothing here returns a speed, a power or a place for the rider: their
 * physics is never tethered (ADR 0101 D-4.5). The drawing leaves the rider
 * where the ride put them and lays the bots out around them.
 *
 * ## The drawing is the lap race's pack layout, in single file
 *
 * `lap-race/pack-layout.ts` (#2517, #3268) with its `singleFile` set (#3304):
 * a row to each member of the line, a bike length and the wheel gap behind
 * the one ahead, no bicycle inside another, the rider never moved. The line
 * rides in {@link GROUP_LINE_LANE}. A drawing only: nothing reads it back,
 * and no lane or place across enters the rules or the draft (ADR 0101 D-3.3).
 *
 * **The member who has pulled off** (`rotation.aside`: `drifting-back`, then
 * `latching`) is drawn one lane to the side, in {@link GROUP_PULL_OFF_LANE},
 * beside the line and no row of it, so the line keeps its shape and they
 * drift back past it. Back in the line by the rules, they come across once
 * the line has drawn them a bike length of room, and not before.
 *
 * **When that member is the rider, it is the rider's own lane that moves**,
 * by `lanes.ts` §`stepSteer` at its 0.4 s a lane, out through
 * `steeredLateral` as a race's steer is ({@link GroupRideSession.riderSteer}).
 * The bots stay in the line's lane. The lane follows the rider's role, so
 * #3307's press needs to reach the rules only (`GroupRideInput.riderSignal`).
 * A bot moves across at the layout's own pace for a bot (#2665).
 *
 * ## The group's make-up
 *
 * {@link groupLine}: the bots, front first, with the rider on the last wheel,
 * where a rider who has never sat in a line starts sheltered and comes to the
 * front in turn. Each bot's critical power is seeded inside
 * {@link GROUP_BOT_STRENGTH_SPREAD} of a figure that always holds the front
 * of this plan, so **every bot rides the same speed** and the stronger pull
 * longer (ADR 0101 D-3.4; `rotation.ts` scales a pull by strength). A bot is
 * a strength, a rule, the course and a seed: never a recorded ride (D-1.3).
 * Feel parameters, for the harness (#3309) and the owner's ride.
 *
 * ## What the ride keeps
 *
 * {@link groupRideFact}: the seed, the average chosen, the size, the kind of
 * ride where it is not `no-drop` (#3420), the rules' version, where the group's clock begins on the recording's
 * ({@link groupRideTimed}), and a log with an entry each time the line's
 * phase or the rider's role changed, each with the group's speed then
 * (`@onyourleft/store` §`GroupRideFact`), what the rider told the
 * group, **every correction the cue selector returned** (#3383): each
 * said as a cue, and each kept as a quiet mark in place of a third in a row
 * (ADR 0101 D-5.6), with its time on the group's clock, for the debrief to
 * count (D-5.8), and the coaching level chosen with the instant `learn`
 * faded, if it did (#3422). Numbers and words from closed lists: no place,
 * no coordinate, no text.
 *
 * ## What the rider can tell the group (#3307, ADR 0101 D-3.7)
 *
 * - **Pull off**, {@link pressGroupPullOff}: a discrete press, taken only
 *   while the rider's role is `on-front`, handed to the rotation as
 *   `riderSignal` on the next frame's steps. One flag, so a held key or a
 *   mashed button is one pull-off. The drawn lane follows from the rotation
 *   putting the rider aside (above).
 * - **Sit in**, {@link setGroupSitIn}: a choice held while on, handed to the
 *   rotation as `riderSittingIn` on every step.
 * - **Slower** and **Faster**, {@link pressGroupTarget} (#3424): one step of
 *   the target down or up, 1 km/h or 1 mph (ADR 0020). **The new number is
 *   the group's average for the rest of the ride from the press**: the plan
 *   is solved again from the rider's odometer (on a loop, a lap from there),
 *   and the ledger restarts at the press (`@onyourleft/domain`
 *   §`retargetGroupRide`). The solve is not done in the press: it is carried
 *   on {@link GROUP_RETARGET_CELLS_PER_TICK} cells of the road a simulation
 *   step ({@link GroupRideSession.retargets}), so a long road does not
 *   stall a frame, and the group takes the new plan on the step it is done.
 *   A step the line cannot make on the road left, within what its bots were
 *   sized to hold ({@link GroupRideSession.capacityWatts}), is refused, the
 *   target and the plan do not move, and {@link GroupRideSession.targetLimit}
 *   says why: the group is at its fastest or slowest there. A press toward
 *   what the road left allows, from a target it rules out, goes to the edge
 *   of it instead. One call is one step: a held key's repeats are the HUD's
 *   to drop.
 *
 * Every press taken and every sit-in choice goes in
 * {@link GroupRideSession.presses} with its ride time, and so in the fact; a
 * target press with the target it set and the time it was pressed, so a
 * replay that hands it to {@link retargetGroupSession} then solves from the
 * same odometer and, the work a step being fixed, takes the plan on the same
 * step. A refused one is not kept: it changed nothing.
 *
 * ## The first-ride walkthrough (#3425)
 *
 * A choice marked `walkthrough` (`choice.ts` §`groupWalkthroughChoice`) is
 * ridden on a line of its own: three bots, the rider on the last wheel, and
 * the rider's pull set at the start to `choice.ts`
 * §`GROUP_WALKTHROUGH_RIDER_PULL_MS` through `RotationSetup.riderPullMs`.
 * Each tick, after the rules have decided, `walkthrough.ts` §`stepWalkthrough`
 * reads the line and moves its script on; **nothing it decides is handed back
 * to the rules**, so the rotation is not slowed for the words. Its step is on
 * the cue line ({@link groupRideLineOf}), held until the next, and the
 * ordinary cues are not shown while it runs, nor for the shown time of the
 * sentence that ends it: from then on the ride carries on with every cue, as
 * any group ride does. A press taken moves it to *ease* at once, before the
 * line has the rider aside; sitting in ends it with one sentence. The fact
 * says the ride was one ({@link groupRideFact}).
 *
 * ## The group ride ends at the finish
 *
 * The plan is one pass of the route ({@link groupRideFinished}): on a route
 * with a finish, the group ride ends when the rider reaches it, and a rider
 * who answers *Keep riding* rides on alone. A loop has no finish, and the
 * group rides it lap after lap (#3369): `@onyourleft/domain` §`planGroupRide`
 * reads the plan at the odometer wrapped into the lap and counts the laps in
 * its planned time.
 *
 * ## Nothing here reaches a trainer
 *
 * No import here is of a trainer, a port or a transport, and no number that
 * comes out is a target for one (ADR 0101 D-6.1).
 * `group-ride-cannot-reach-trainer.test.tsx` holds a ride with the group to
 * the writes of the same ride without it.
 */

import {
  advanceGroupPlanSolve,
  GROUP_PLAN_FACTOR_CEILING,
  GROUP_RIDE_CODE_VERSION,
  groupRetargetPoint,
  metresPerSecond,
  nextUnit,
  raceRandom,
  retargetGroupRide,
  startCues,
  startGroupRide,
  stepCues,
  stepGroupRide,
  type CueState,
  type GroupPlanSolving,
  type GroupReachCode,
  type GroupRetargetPoint,
  type GroupRideState,
  type GroupRoad,
  type LineMember,
  type LinePhase,
  type MemberView,
  type RiderRole,
  type RouteProfile,
} from '@onyourleft/domain';
import { groupRidePhysics } from '@onyourleft/physics';
import {
  GROUP_RIDE_LOG_MOST,
  type GroupRideCorrection,
  type GroupRideFact,
  type GroupRideLogEntry,
  type GroupRidePress,
  type UnitSystem,
} from '@onyourleft/store';

import { LANE_OFFSETS_METRES, sidewaysSpeedOf, stepSteer, type SteerState } from '../lanes';
import {
  BIKE_LENGTH_METRES,
  drawnLateral,
  drawnShift,
  drawnSway,
  NO_PACK_LAYOUT,
  stepPackLayout,
  type PackLayout,
  type PackRacer,
} from '../lap-race/pack-layout';
import type { LapRaceDrawing } from '../lap-race/ride-race';
import { botSkinFor, seededRiderBody } from '../rider-body';
import {
  GROUP_RIDE_CUE_SHOWN_SECONDS,
  groupRideCueSelected,
  type GroupRideCueShown,
  type GroupRideHud,
  type GroupRideLineShown,
  type GroupRideWalkthroughShown,
} from '../hud/group-ride-hud';
import type { RaceBotInput } from '../scene';
import { SIMULATION_STEP_SECONDS } from '../simulation';
import { speedFrom, speedIn } from '../../units/format';

import {
  GROUP_WALKTHROUGH_RIDER_PULL_MS,
  groupRidePlan,
  groupRidePlanSolve,
  groupRideSized,
  type GroupRideChoice,
} from './choice';
import {
  stepWalkthrough,
  WALKTHROUGH_START,
  walkthroughPressed,
  walkthroughSatIn,
  type Walkthrough,
} from './walkthrough';

/** The rider's id in the line. */
export const GROUP_RIDE_RIDER_ID = 'rider';

/**
 * A bot's critical power before its strength, watts, where the plan asks the
 * front for less: **420 W**, the figure the scripted rides of #3300 and #3301
 * were judged on (`@onyourleft/physics` §`group-ride-testing.ts`).
 */
export const GROUP_BOT_CP_WATTS = 420;

/**
 * How far over the most the plan asks of the front a bot's critical power is
 * before its strength: **20 %**, so the weakest bot of the spread still holds
 * the front without spending its reserve.
 */
export const GROUP_BOT_CP_MARGIN = 1.2;

/** A bot's strength is seeded within this share either side of 1: **15 %**. */
export const GROUP_BOT_STRENGTH_SPREAD = 0.15;

/** A bot's W′, joules: **20 kJ**, the scripted rides' figure. */
export const GROUP_BOT_W_PRIME_JOULES = 20_000;

/**
 * The lane the line rides in, an index into `lanes.ts`
 * §`LANE_OFFSETS_METRES`: **the middle one**, where a group ride has drawn
 * its rider since #3303.
 */
export const GROUP_LINE_LANE = 1;

/**
 * The lane a member who has pulled off is drawn in while they drift back:
 * **one lane to the left** of the line, the one fixed side of Phase 1 (ADR
 * 0101 D-3.7, Q6). Proposed: which side is the owner's to state on the ride
 * (#3305), and this is the one figure to change.
 */
export const GROUP_PULL_OFF_LANE = 0;

const LINE_LATERAL = LANE_OFFSETS_METRES[GROUP_LINE_LANE] as number;
const PULL_OFF_LATERAL = LANE_OFFSETS_METRES[GROUP_PULL_OFF_LANE] as number;

/** Two bicycles this near along the road are nose to tail at best, less a rounding. */
const ROOM_METRES = BIKE_LENGTH_METRES - 1e-6;

/**
 * The most base power a line sized for `basePowerWatts` holds, watts (#3424):
 * the base whose fresh line {@link groupLine} would size no stronger. Each bot
 * is its strength times the line's size, so every bot of this line is at
 * least as strong as the same bot of a fresh line at this base, and the
 * weakest still holds the front at the most the plan asks without spending
 * its reserve, as at the start. The starting base, or more where the line was
 * sized at {@link GROUP_BOT_CP_WATTS} for a gentler one.
 */
export function groupLineCapacity(basePowerWatts: number): number {
  return Math.max(
    GROUP_BOT_CP_WATTS / (GROUP_BOT_CP_MARGIN * GROUP_PLAN_FACTOR_CEILING),
    basePowerWatts,
  );
}

/** The line of a group of `bots`, front first, the rider on the last wheel. */
export function groupLine(
  bots: number,
  seed: number,
  basePowerWatts: number,
): readonly LineMember[] {
  const least = Math.max(
    GROUP_BOT_CP_WATTS,
    GROUP_BOT_CP_MARGIN * GROUP_PLAN_FACTOR_CEILING * basePowerWatts,
  );
  const line: LineMember[] = [];
  let random = raceRandom(seed);
  for (let index = 0; index < bots; index += 1) {
    const drawn = nextUnit(random);
    random = drawn.next;
    const cpWatts = least * (1 + GROUP_BOT_STRENGTH_SPREAD * (2 * drawn.value - 1));
    line.push({
      id: `bot-${String(index + 1)}`,
      kind: 'bot',
      capacity: {
        cpWatts,
        wPrimeJoules: GROUP_BOT_W_PRIME_JOULES,
        peakWatts: 2 * cpWatts,
        floorWatts: 0,
      },
    });
  }
  line.push({ id: GROUP_RIDE_RIDER_ID, kind: 'rider' });
  return line;
}

/** A press that changes the group's target (#3424). */
export type GroupTargetPress = 'slower' | 'faster';

/** Why a target press was refused: the group is at its fastest, or its slowest, on the road left. */
export type GroupTargetLimit = 'fastest' | 'slowest';

/**
 * How much of a re-solve a simulation step carries on (#3424): **2 000 cells**
 * of the road, each a 10 m cell ridden at one power. A plan's solve rides the
 * road left up to 27 times, so a press 1 km into a 40 km road is taken about
 * 2.7 s later, and a press on a 4 km road a quarter of a second later. A
 * fixed count rather than a time, so a replay takes the plan on the same step
 * as the ride did. *The author's choice*: measured at about 1 ms a step on a
 * desktop, under the 50 ms between steps on a slower tablet too.
 */
export const GROUP_RETARGET_CELLS_PER_TICK = 2_000;

/**
 * How many target presses are solved at once, at most (#3424): **4**. A
 * press made while others are solved does not stop them, so a quick second
 * press past the edge of the road's reach, refused, leaves the first one it
 * stepped from to be taken. A fifth press while four are solved is not made:
 * the same session, nothing changed, because dropping a press already being
 * solved can drop the edge of the road's reach and leave the group refused at
 * a speed it could make. Each is carried on by its own slice, so a step costs
 * four slices for the second or two the presses take.
 */
export const GROUP_RETARGET_MOST_SOLVED = 4;

/** A *Slower* or *Faster* press whose plan is being solved (#3424). @see GroupRideSession.retargets */
export interface GroupRetargeting {
  /** Which target press of the ride this is, counted from 1. @see GroupRideSession.targetPresses */
  readonly seq: number;
  readonly press: GroupTargetPress;
  /** The group's clock at the press, seconds: when the press is kept as made. */
  readonly at: number;
  /** Where the group was at the press, for the ledger (`@onyourleft/domain` §`retargetGroupRide`). */
  readonly pressed: GroupRetargetPoint;
  /** The solve, from the rider's odometer at the press. */
  readonly solving: GroupPlanSolving;
}

/** A group ride between frames: plain data, replaced whole by each step. */
export interface GroupRideSession {
  /** What the rider chose at the press: the first target and the size. */
  readonly choice: GroupRideChoice;
  /**
   * The group's average for the rest of the ride, metres a second: the
   * choice's until a *Slower* or *Faster* press moves it (#3424).
   */
  readonly targetSpeed: number;
  /** Why the last target press was refused, until one is taken. @see GroupTargetLimit */
  readonly targetLimit: GroupTargetLimit | undefined;
  /**
   * The most base power the plan may ask of this line, watts (#3424): what
   * its bots were sized to hold at the press of the group ride
   * ({@link groupLineCapacity}). A re-solve is held to it, so a target the
   * line cannot hold is refused rather than ridden short.
   */
  readonly capacityWatts: number;
  /**
   * The target presses whose plans are still being solved, oldest first
   * (#3424). Each is carried on by its own slice a step, so each is taken,
   * or refused, on the step its own solve is done whatever else is pressed,
   * which is the step a replay of it takes it on. One taken drops those
   * older than it; one refused drops only itself. @see GROUP_RETARGET_CELLS_PER_TICK
   */
  readonly retargets: readonly GroupRetargeting[];
  /**
   * How many target presses the rider has made, taken, refused or still
   * being solved: {@link targetLimit} is the newest press's to say.
   */
  readonly targetPresses: number;
  /** The line's seed. Kept with the ride ({@link groupRideFact}). */
  readonly seed: number;
  /** The course, its plan and the physics: fixed for the ride. */
  readonly road: GroupRoad;
  readonly state: GroupRideState;
  /** The bots' ids, front first as the line was set up: a bot's place here is its body's. */
  readonly botIds: readonly string[];
  /** The rider's odometer and speed as the last step ended: where the next begins. */
  readonly rider: MemberView;
  /** The rider's draft multiplier from the last tick; `1` before the first. */
  readonly riderDraft: number;
  /** The group's speed now, m/s: the paced speed while the line is paced to the rider. */
  readonly groupSpeedMps: number;
  /** The line's phase as the last tick left it. */
  readonly phase: LinePhase;
  /** The rider's role as the last tick left it, their standing included. */
  readonly role: RiderRole;
  /** The cue selector between windows (#3305). */
  readonly cues: CueState;
  /** The last cue selected, `undefined` before the ride's first. @see GroupRideCueShown */
  readonly cue: GroupRideCueShown | undefined;
  /** Where the pack layout draws each bot. */
  readonly pack: PackLayout;
  /**
   * The rider's own lane and where they are drawn across the road: the
   * line's, or the pull-off lane while they are the one who has pulled off.
   * A drawing only (`lanes.ts`).
   */
  readonly riderSteer: SteerState;
  /** Where the rider was drawn across a tick before: the frames between two ticks draw between. */
  readonly steeredBefore: number;
  /** The log so far. @see GroupRideFact.log */
  readonly log: readonly GroupRideLogEntry[];
  /** Whether a change was left out of {@link log} because it was full. */
  readonly logCut: boolean;
  /**
   * The recording's elapsed seconds when the group's clock read nought, or
   * `undefined` until a recording has been read. @see groupRideTimed
   */
  readonly startedAt: number | undefined;
  /**
   * The rider's odometer at the press, metres: where the group's clock read
   * nought. What the rider has ridden with the group is {@link rider}'s less
   * this (#3449, `GroupRideFact.riddenDistance`).
   */
  readonly riddenFrom: number;
  /** Whether the rider has chosen to sit in. @see setGroupSitIn */
  readonly sittingIn: boolean;
  /** A pull-off press the rotation has not been handed yet: one flag, never a count. */
  readonly pullOffPressed: boolean;
  /**
   * Whether the rider pressed pull off on this turn on the front: drawn in the
   * pull-off lane from the press, before the rotation's next window has them
   * aside, as #3307 draws it. Cleared once they are off the front.
   */
  readonly pullOffAsked: boolean;
  /** Every press taken and every sit-in choice so far, oldest first. @see GroupRideFact.presses */
  readonly presses: readonly GroupRidePress[];
  /** The first-ride walkthrough's script (#3425), or `undefined` on every other ride. */
  readonly walkthrough: Walkthrough | undefined;
  /** The walkthrough's line on the cue line, `undefined` on every other ride. @see groupRideLineOf */
  readonly walkthroughLine: GroupRideWalkthroughShown | undefined;
  /** Every correction said and every quiet mark so far, oldest first. @see GroupRideFact.corrections */
  readonly corrections: readonly GroupRideCorrection[];
}

/** What {@link startGroupRideSession} reads. */
export interface GroupRideSessionStart {
  readonly choice: GroupRideChoice;
  readonly profile: RouteProfile;
  /** Where the rider is at the press: the simulation's odometer, metres. */
  readonly riderDistance: number;
  /** How fast the rider is at the press, m/s. */
  readonly riderSpeed: number;
  /** The line's seed; absent, one is drawn. Only a test names one. */
  readonly seed?: number | undefined;
}

/** The line's seed, from the platform's cryptographic random source: one draw, at the press. */
function drawGroupSeed(): number {
  const drawn = new Uint32Array(1);
  crypto.getRandomValues(drawn);
  return drawn[0] as number;
}

/** What the drawing reads of a session between ticks. */
type Drawn = Pick<GroupRideSession, 'botIds' | 'pack' | 'riderSteer'>;

/** Whether a member was drawn in the pull-off lane, or on its way there, on the tick before. */
function wasOut(drawn: Drawn, id: string): boolean {
  return id === GROUP_RIDE_RIDER_ID
    ? drawn.riderSteer.lane === GROUP_PULL_OFF_LANE
    : drawn.pack.get(id)?.aim === PULL_OFF_LATERAL;
}

/**
 * Which members are drawn in the pull-off lane this tick: the one who has
 * pulled off, for as long as the rules have them aside; and after that, one
 * still out there until the line has drawn a bike length of room for them,
 * so nobody comes across into another bicycle.
 */
function membersOut(drawn: Drawn, state: GroupRideState, rider: MemberView): ReadonlySet<string> {
  const along = new Map<string, number>([[GROUP_RIDE_RIDER_ID, rider.distanceM]]);
  for (const id of drawn.botIds) {
    const bot = state.bots[id];
    if (bot !== undefined) along.set(id, bot.distanceM + (drawn.pack.get(id)?.shift ?? 0));
  }
  const out = new Set<string>();
  for (const [id, at] of along) {
    if (state.rotation.aside === id) {
      out.add(id);
      continue;
    }
    if (!wasOut(drawn, id)) continue;
    const room = [...along].every(
      ([other, otherAt]) => other === id || Math.abs(otherAt - at) >= ROOM_METRES,
    );
    if (!room) out.add(id);
  }
  return out;
}

/** The lane the rider is drawn steering to this tick. */
function riderLane(out: ReadonlySet<string>): number {
  return out.has(GROUP_RIDE_RIDER_ID) ? GROUP_PULL_OFF_LANE : GROUP_LINE_LANE;
}

/**
 * The line as the pack layout reads it: every member at its odometer, in the
 * line's lane or the pull-off lane, and the one the rules have aside beside
 * the line. The rider is where their own steer has them.
 */
function packField(
  drawn: Drawn,
  state: GroupRideState,
  rider: MemberView,
  out: ReadonlySet<string>,
  before?: GroupRideState,
): PackRacer[] {
  const aside = state.rotation.aside;
  const field: PackRacer[] = [
    {
      id: GROUP_RIDE_RIDER_ID,
      along: rider.distanceM,
      lateral: drawn.riderSteer.offset,
      // Where they are steering to, so the layout keeps the bots clear of the
      // rider's move across, as a race's does.
      heading: LANE_OFFSETS_METRES[drawn.riderSteer.lane],
      speed: rider.speedMps,
      beside: aside === GROUP_RIDE_RIDER_ID,
    },
  ];
  for (const id of drawn.botIds) {
    const bot = state.bots[id];
    if (bot === undefined) continue;
    const was = before?.bots[id];
    field.push({
      id,
      along: bot.distanceM,
      ...(was === undefined ? {} : { alongBefore: was.distanceM }),
      lateral: out.has(id) ? PULL_OFF_LATERAL : LINE_LATERAL,
      speed: bot.speedMps,
      beside: aside === id,
    });
  }
  return field;
}

/**
 * A group ride on the line at the press, or `undefined` for a choice that
 * cannot be ridden on this road: a size out of range, or a target the plan
 * refuses. The chooser refuses both before the press
 * (`choice.ts` §`groupRideAsked`), by the same plan.
 */
export function startGroupRideSession(input: GroupRideSessionStart): GroupRideSession | undefined {
  const { choice, profile } = input;
  if (!groupRideSized(choice.bots)) return undefined;
  const plan = groupRidePlan(choice, profile);
  if ('error' in plan) return undefined;
  const seed = input.seed ?? drawGroupSeed();
  const line = groupLine(choice.bots, seed, plan.basePower);
  const rider: MemberView = { distanceM: input.riderDistance, speedMps: input.riderSpeed };
  const walking = choice.walkthrough === true;
  const state = startGroupRide({
    line,
    seed,
    atMs: 0,
    rider,
    // #3425: the walkthrough's short pull, set at the start; every other ride names none.
    ...(walking ? { riderPullMs: GROUP_WALKTHROUGH_RIDER_PULL_MS } : {}),
  });
  const botIds = line.filter((member) => member.kind === 'bot').map((member) => member.id);
  const phase = state.rotation.phase;
  const role = state.rotation.roles[GROUP_RIDE_RIDER_ID] ?? 'last-wheel';
  const groupSpeedMps: number = plan.speedNowAt(input.riderDistance);
  const riderSteer: SteerState = { lane: GROUP_LINE_LANE, offset: LINE_LATERAL };
  return {
    choice,
    targetSpeed: choice.targetSpeed,
    targetLimit: undefined,
    capacityWatts: groupLineCapacity(plan.basePower),
    retargets: [],
    targetPresses: 0,
    seed,
    road: {
      course: profile,
      plan,
      physics: groupRidePhysics(),
      // #3420: a drop ride holds its plan; absent, no-drop.
      ...(choice.kind === undefined ? {} : { kind: choice.kind }),
    },
    state,
    botIds,
    rider,
    riderDraft: 1,
    groupSpeedMps,
    phase,
    role,
    // In single file from the press: the bots nose to tail ahead of the rider.
    pack: stepPackLayout(
      packField({ botIds, pack: NO_PACK_LAYOUT, riderSteer }, state, rider, new Set()),
      GROUP_RIDE_RIDER_ID,
      NO_PACK_LAYOUT,
      0,
      undefined,
      true,
    ),
    riderSteer,
    steeredBefore: LINE_LATERAL,
    // #3422: the coaching chosen; a choice that names none is coached as before levels.
    cues: startCues(0, { level: choice.level ?? 'learn', fade: choice.fade === true }),
    cue: undefined,
    log: [{ at: 0, phase, role, groupSpeed: groupSpeedMps }],
    logCut: false,
    startedAt: undefined,
    riddenFrom: input.riderDistance,
    sittingIn: false,
    pullOffPressed: false,
    pullOffAsked: false,
    presses: [],
    walkthrough: walking ? WALKTHROUGH_START : undefined,
    walkthroughLine: walking ? walkthroughLineOf(WALKTHROUGH_START, 0) : undefined,
    corrections: [],
  };
}

/** The line a walkthrough puts on the cue line at `atSeconds`: its step, held, or the sentence that ends it. */
function walkthroughLineOf(walk: Walkthrough, atSeconds: number): GroupRideWalkthroughShown {
  if (walk.ended === 'sat-in') return { walkthrough: 'sat-in', atSeconds, held: false };
  return { walkthrough: walk.step, atSeconds, held: walk.ended === undefined };
}

/** `session`'s walkthrough moved to `next`, with a new line only where it moved. */
function walked(
  session: Pick<GroupRideSession, 'walkthrough' | 'walkthroughLine' | 'state'>,
  next: Walkthrough | undefined,
): Pick<GroupRideSession, 'walkthrough' | 'walkthroughLine'> {
  if (next === session.walkthrough || next === undefined) {
    return { walkthrough: session.walkthrough, walkthroughLine: session.walkthroughLine };
  }
  return {
    walkthrough: next,
    walkthroughLine: walkthroughLineOf(next, session.state.atMs / 1_000),
  };
}

/**
 * What is on the group ride's cue line (#3425): the walkthrough's line while
 * it is the newer, and otherwise the last cue. Each is the object the session
 * holds, so a caller tells a new line from one it has seen by identity.
 */
export function groupRideLineOf(session: GroupRideSession): GroupRideLineShown | undefined {
  const walk = session.walkthroughLine;
  const cue = session.cue;
  if (walk === undefined) return cue;
  return cue === undefined || cue.atSeconds < walk.atSeconds ? walk : cue;
}

/**
 * `presses` with `press` kept, at `at` on the group's clock (by default, where
 * its last step ended), after every press kept at or before then; past the
 * most kept, the cut is said.
 */
function pressKept(
  session: Pick<GroupRideSession, 'presses' | 'logCut' | 'state'>,
  press: GroupRidePress['press'],
  targetSpeed?: number,
  at: number = session.state.atMs / 1_000,
): Pick<GroupRideSession, 'presses' | 'logCut'> {
  if (session.presses.length >= GROUP_RIDE_LOG_MOST) {
    return { presses: session.presses, logCut: true };
  }
  // A target press is kept when its plan is taken, a few steps after it was
  // pressed; a press made in between is kept before it.
  const kept: GroupRidePress =
    targetSpeed === undefined ? { at, press } : { at, press, targetSpeed };
  const after = session.presses.findIndex((each) => each.at > at);
  const presses =
    after < 0
      ? [...session.presses, kept]
      : [...session.presses.slice(0, after), kept, ...session.presses.slice(after)];
  return { presses, logCut: session.logCut };
}

/**
 * The session after the rider pressed pull off (#3307): on the front, the
 * press waits for the next simulation step, which hands it to the rotation.
 * In any other role, the same session: no rotation starts and nothing moves.
 */
export function pressGroupPullOff(session: GroupRideSession): GroupRideSession {
  if (session.role !== 'on-front' || session.pullOffPressed) return session;
  return {
    ...session,
    ...pressKept(session, 'pull-off'),
    pullOffPressed: true,
    pullOffAsked: true,
    riderSteer: { ...session.riderSteer, lane: GROUP_PULL_OFF_LANE },
    // #3425: the walkthrough says *ease* from the press, before the line has the rider aside.
    ...walked(session, session.walkthrough && walkthroughPressed(session.walkthrough)),
  };
}

/**
 * The session with the group's target to be `targetSpeed` for the rest of
 * the ride, by `press` (#3424): the plan's solve begun from the rider's
 * odometer as the last step ended, to be carried on by the steps after
 * ({@link GroupRideSession.retargets}) and taken by the group on the step
 * it is done, with the ledger restarted at the press. A press while others
 * are being solved is solved beside them: taken, it drops them; refused, the
 * one it stepped from may still be taken. With {@link GROUP_RETARGET_MOST_SOLVED}
 * already being solved, the press is not made: the same session. Past the finish, the same session:
 * the group ride is over.
 *
 * A target the line cannot make on the road left, within its
 * {@link GroupRideSession.capacityWatts}, is refused once the solve finds the
 * road's reach, and {@link GroupRideSession.targetLimit} says why, from the
 * plan's reason and not the button: the road left can rule out the target
 * the group is on, a climb to the finish its pace or a descent to the finish
 * its ease. A press toward what the road allows from there is not refused but
 * goes to the edge of it, rounded into reach to a tenth of the rider's unit,
 * so the rider is never left with both buttons refused.
 *
 * {@link pressGroupTarget} is the rider's press; a replay hands the kept
 * target here at the kept time, so it re-solves where the ride did whatever
 * the units, and takes the plan on the same step.
 */
export function retargetGroupSession(
  session: GroupRideSession,
  press: GroupTargetPress,
  targetSpeed: number,
  units: UnitSystem = 'metric',
): GroupRideSession {
  if (groupRideFinished(session)) return session;
  if (session.retargets.length >= GROUP_RETARGET_MOST_SOLVED) return session;
  const seq = session.targetPresses + 1;
  if (!(targetSpeed > 0)) {
    return {
      ...session,
      targetPresses: seq,
      targetLimit: press === 'faster' ? 'fastest' : 'slowest',
    };
  }
  const solving = groupRidePlanSolve(
    { ...session.choice, targetSpeed },
    session.road.course,
    session.rider.distanceM,
    session.capacityWatts,
    towardReach(press, units),
  );
  const retargets = [
    ...session.retargets,
    {
      seq,
      press,
      at: session.state.atMs / 1_000,
      pressed: groupRetargetPoint(session.state, session.rider),
      solving,
    },
  ];
  return {
    ...session,
    targetLimit: undefined,
    targetPresses: seq,
    retargets,
  };
}

/**
 * Where a refused target goes instead, for a press toward what the road
 * allows: a *Slower* press from a target too fast for it to the most it can
 * average, rounded down to a tenth of the rider's unit; a *Faster* one from
 * a target too gentle, to the least, rounded up. A press away from it is
 * refused, as a step past the edge is.
 */
function towardReach(
  press: GroupTargetPress,
  units: UnitSystem,
): (code: GroupReachCode, average: number) => number | undefined {
  return (code, average) => {
    const shown = speedIn(metresPerSecond(average), units) * 10;
    if (code === 'target-unreachable') {
      return press === 'slower' ? speedFrom(Math.floor(shown) / 10, units) : undefined;
    }
    return press === 'faster' ? speedFrom(Math.ceil(shown) / 10, units) : undefined;
  };
}

/** Why a refused target was refused, as the HUD says it: the plan's reason, not the button. */
function limitOf(code: string): GroupTargetLimit {
  return code === 'target-too-slow' ? 'slowest' : 'fastest';
}

/**
 * `session` one simulation step further into each re-solve being solved, at
 * `rider`, where the step begins, oldest first: a plan taken once done (the
 * target, the ledger from its press, the press kept, and every older press
 * dropped), or a refusal, which the HUD says only for the newest press.
 */
function retargetStep(session: GroupRideSession, rider: MemberView): GroupRideSession {
  let next = session;
  let left: GroupRetargeting[] = [];
  // What a press taken in this step moved the ledger by: the presses after it
  // count their riding since their own press from where it was.
  let shift = 0;
  for (const each of session.retargets) {
    const retargeting =
      shift === 0
        ? each
        : {
            ...each,
            pressed: { ...each.pressed, ridingSeconds: each.pressed.ridingSeconds + shift },
          };
    const solved = advanceGroupPlanSolve(retargeting.solving, GROUP_RETARGET_CELLS_PER_TICK);
    if ('setup' in solved) {
      left.push({ ...retargeting, solving: solved });
      continue;
    }
    const newest = retargeting.seq === session.targetPresses;
    if ('error' in solved) {
      if (newest) next = { ...next, targetLimit: limitOf(solved.error.code) };
      continue;
    }
    const targetSpeed: number = solved.targetSpeed;
    const state = retargetGroupRide(next.state, rider, solved, retargeting.pressed);
    shift += state.ledger.ridingSeconds - next.state.ledger.ridingSeconds;
    next = {
      ...next,
      ...pressKept(next, retargeting.press, targetSpeed, retargeting.at),
      targetSpeed,
      // An older press taken after a newer one was refused leaves its word.
      targetLimit: newest ? undefined : next.targetLimit,
      road: { ...next.road, plan: solved },
      state,
    };
    left = [];
  }
  return { ...next, retargets: left };
}

/**
 * The session after the rider pressed *Slower* or *Faster* (#3424): the
 * target one step down or up from the last one pressed, **1 km/h or 1 mph**
 * in the rider's units (ADR 0020, through `units/format.ts`). A press while
 * one is being solved steps from that one's target.
 * @see retargetGroupSession
 */
export function pressGroupTarget(
  session: GroupRideSession,
  press: GroupTargetPress,
  units: UnitSystem,
): GroupRideSession {
  const step: number = speedFrom(1, units);
  const from: number = session.retargets.at(-1)?.solving.target ?? session.targetSpeed;
  return retargetGroupSession(session, press, from + (press === 'faster' ? step : -step), units);
}

/** The session with the rider sitting in, or not (#3307): read by every step from the next on. */
export function setGroupSitIn(session: GroupRideSession, sittingIn: boolean): GroupRideSession {
  if (session.sittingIn === sittingIn) return session;
  return {
    ...session,
    ...pressKept(session, sittingIn ? 'sit-in' : 'sit-out'),
    sittingIn,
    // #3425: sitting in ends the walkthrough, with one sentence.
    ...(sittingIn
      ? walked(session, session.walkthrough && walkthroughSatIn(session.walkthrough))
      : {}),
  };
}

/**
 * The session with where its clock begins on the recording's — the review of
 * PR #3364: the log's `at` is the group's own seconds from the press, and
 * this ties them to the recording's timeline at the start. Only there: the
 * recording's elapsed time counts every second, and the group's clock only
 * the simulation steps that ran, so the two part after a HUD pause or a long
 * stall, and the debrief (#3310) reads its durations on the group's clock
 * alone, to `GroupRideFact.ridden` ({@link groupRideFact}). Fixed from the
 * first frame a recording's elapsed time is read and never moved after, to
 * within the recording's own tick. Usually about nought, as the recording
 * starts at the press; less than nought for a recording begun part-way
 * through the ride.
 *
 * @param recordingElapsedSeconds - the recording's elapsed time now
 *   (`trainer-port.ts` §`rideElapsedSeconds`), or `undefined` with none.
 */
export function groupRideTimed(
  session: GroupRideSession,
  recordingElapsedSeconds: number | undefined,
): GroupRideSession {
  if (session.startedAt !== undefined || recordingElapsedSeconds === undefined) return session;
  return { ...session, startedAt: recordingElapsedSeconds - session.state.atMs / 1_000 };
}

/**
 * Whether the rider has reached the finish of the route the group rides —
 * the review of PR #3364: the plan is one pass of the route, and past its
 * end it would read the last cell for ever, so the group ride ends there.
 * Never on a loop, which has no finish: the plan is ridden lap after lap (#3369).
 */
export function groupRideFinished(session: GroupRideSession): boolean {
  const { course } = session.road;
  return !course.loop && session.rider.distanceM >= course.totalDistance;
}

/** One frame's steps of the group. */
export interface GroupRideSessionStep {
  /** How many simulation steps ran: `GameSimulation.advanceTo`'s count. */
  readonly ticks: number;
  /** The rider now, after those steps: the simulation's odometer and speed. Read, never written. */
  readonly rider: MemberView;
  /**
   * Whether the rider has stopped pedalling or has no power reading: the
   * ride's auto-pause and its sensor state (ADR 0101 D-4.4, D-6.11).
   */
  readonly riderStopped: boolean;
  /**
   * The rider's power now, watts, or `null` with no live reading: what the
   * cue selector reads (#3305). Absent is `null`, and **with no reading no
   * cue is selected** (ADR 0101 D-6.11).
   */
  readonly powerWatts?: number | null | undefined;
  /** The rider's own threshold power, watts, or `null` where they set none (`GamePort.ownThresholdPower`). */
  readonly thresholdWatts?: number | null | undefined;
}

/** A power the cue selector takes: finite watts of at least zero, or `null`. */
function cueWatts(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

/**
 * The group `ticks` simulation steps on. The rider's place and speed at the
 * start of each is read between where the last frame left them and where
 * this one has them.
 *
 * @throws {RangeError} for a count of ticks that is not a whole number of
 * nought or more; and through the rules for a rider who is not somewhere
 * finite.
 */
export function stepGroupRideSession(
  session: GroupRideSession,
  step: GroupRideSessionStep,
): GroupRideSession {
  const { ticks } = step;
  if (!Number.isInteger(ticks) || ticks < 0) {
    throw new RangeError('a group ride step runs a whole number of ticks, 0 or more');
  }
  if (ticks === 0) return session;
  const from = session.rider;
  const to = step.rider;
  let { state, pack, riderDraft, groupSpeedMps, phase, role, logCut, cues, cue } = session;
  let { riderSteer, steeredBefore, pullOffAsked, walkthrough, walkthroughLine } = session;
  let { log, corrections } = session;
  // #3424: a target press being solved, carried on a slice a step.
  let retargeted = session;
  const powerWatts = cueWatts(step.powerWatts);
  const thresholdWatts = cueWatts(step.thresholdWatts);
  for (let tick = 0; tick < ticks; tick += 1) {
    const share = tick / ticks;
    const rider: MemberView = {
      distanceM: from.distanceM + (to.distanceM - from.distanceM) * share,
      speedMps: from.speedMps + (to.speedMps - from.speedMps) * share,
    };
    if (retargeted.retargets.length > 0) {
      retargeted = retargetStep({ ...retargeted, state, logCut }, rider);
      ({ state, logCut } = retargeted);
    }
    const before = state;
    const ridden = stepGroupRide(
      state,
      {
        elapsedSeconds: SIMULATION_STEP_SECONDS,
        rider,
        riderStopped: step.riderStopped,
        // #3307: a press since the last frame's steps, which the rotation
        // holds as one flag; the choice, for as long as it is on.
        riderSignal: session.pullOffPressed,
        riderSittingIn: session.sittingIn,
      },
      retargeted.road,
    );
    state = ridden.state;
    riderDraft = ridden.draft[GROUP_RIDE_RIDER_ID] ?? 1;
    groupSpeedMps = ridden.groupSpeedMps;
    // #3305: the rider's cue, on the rotation's answer and the view it read.
    const chosen = stepCues(cues, {
      rotation: ridden.rotation,
      line: ridden.line,
      powerWatts,
      thresholdWatts,
      // #3420: a drop ride's warning, said once a departure.
      warningEndsAtMs: ridden.warningEndsAtMs,
    });
    cues = chosen.state;
    const phaseNow = ridden.rotation.state.phase;
    const roleNow = ridden.rotation.roles[GROUP_RIDE_RIDER_ID] ?? role;
    // #3425: the walkthrough reads what the rules decided, and hands nothing back.
    if (walkthrough !== undefined) {
      const next = stepWalkthrough(walkthrough, {
        phase: phaseNow,
        role: roleNow,
        place: ridden.rotation.state.order.indexOf(GROUP_RIDE_RIDER_ID),
        askedToPullOff: ridden.rotation.requests.length > 0,
      });
      if (next !== walkthrough) {
        walkthrough = next;
        walkthroughLine = walkthroughLineOf(next, ridden.line.atMs / 1_000);
      }
    }
    // The ordinary cues, on every ride but a walkthrough that runs or whose
    // last sentence is still on the line (#3425). A rider who is off the line
    // has no step to be told of: the script's steps are for a rider in it, and
    // the line's own cues (regroup, close the gap) are what they need.
    const coaching =
      walkthrough === undefined ||
      roleNow === 'gapped' ||
      roleNow === 'off-the-back' ||
      roleNow === 'off-the-front' ||
      (walkthrough.ended !== undefined &&
        walkthroughLine !== undefined &&
        ridden.line.atMs / 1_000 - walkthroughLine.atSeconds >= GROUP_RIDE_CUE_SHOWN_SECONDS);
    if (coaching) {
      cue = groupRideCueSelected(cue, chosen.cue, ridden.line.atMs / 1_000);
      // #3383: each correction said, and each kept as a quiet mark instead.
      const corrected =
        chosen.cue?.family === 'correction'
          ? { kind: chosen.cue.kind, quiet: false }
          : chosen.mark === null
            ? undefined
            : { kind: chosen.mark, quiet: true };
      if (corrected !== undefined) {
        if (corrections.length < GROUP_RIDE_LOG_MOST) {
          corrections = [...corrections, { at: ridden.line.atMs / 1_000, ...corrected }];
        } else {
          logCut = true;
        }
      }
    }
    if (phaseNow !== phase || roleNow !== role) {
      phase = phaseNow;
      role = roleNow;
      if (log.length < GROUP_RIDE_LOG_MOST) {
        log = [...log, { at: state.atMs / 1_000, phase, role, groupSpeed: groupSpeedMps }];
      } else {
        logCut = true;
      }
    }
    // The drawing, a tick on: the rider where this tick's end has them.
    const end = (tick + 1) / ticks;
    const riderAtEnd: MemberView = {
      distanceM: from.distanceM + (to.distanceM - from.distanceM) * end,
      speedMps: from.speedMps + (to.speedMps - from.speedMps) * end,
    };
    // Who is drawn in the pull-off lane, from the rules' word and the drawing
    // a tick before; and the rider's own lane a tick on, by the steer's step.
    const out = membersOut({ botIds: session.botIds, pack, riderSteer }, state, riderAtEnd);
    steeredBefore = riderSteer.offset;
    if (role !== 'on-front') pullOffAsked = false;
    const lane = pullOffAsked ? GROUP_PULL_OFF_LANE : riderLane(out);
    riderSteer = stepSteer({ ...riderSteer, lane }, SIMULATION_STEP_SECONDS);
    pack = stepPackLayout(
      packField({ botIds: session.botIds, pack, riderSteer }, state, riderAtEnd, out, before),
      GROUP_RIDE_RIDER_ID,
      pack,
      SIMULATION_STEP_SECONDS,
      undefined,
      true,
    );
  }
  return {
    ...retargeted,
    state,
    rider: to,
    riderDraft,
    groupSpeedMps,
    phase,
    role,
    cues,
    cue,
    pack,
    riderSteer,
    steeredBefore,
    log,
    logCut,
    corrections,
    pullOffPressed: false,
    pullOffAsked,
    walkthrough,
    walkthroughLine,
  };
}

/** One more than the bots drawn ahead of the rider at the newest tick: the place the screen shows (#3501). */
function drawnPlace(session: GroupRideSession): number {
  let ahead = 0;
  for (const id of session.botIds) {
    const bot = session.state.bots[id];
    if (bot === undefined) continue;
    const drawnAt = bot.distanceM + (session.pack.get(id)?.shift ?? 0);
    if (drawnAt > session.rider.distanceM) ahead += 1;
  }
  return ahead + 1;
}

/**
 * The group as the HUD's role strip reads it (#3305, `hud/group-ride-hud.ts`):
 * the rider's place in the line, the gap to the wheel ahead, the pull's
 * seconds left **only while the rider is on the front**, the speed the line
 * is riding now and the average chosen. `live` is whether the rider's power
 * reading is.
 *
 * **The place is the road's, as it is drawn** (#3501, owner ruling of
 * 2026-11-29): one more than the bots drawn ahead of the rider along the
 * road ({@link groupRideDrawing}'s places at the newest tick), so *In line*
 * reads what the screen shows at every moment, a change included. Until
 * #3501 it was the rider's seat in the rotation's order, and read one place
 * too high through every change, the bot that pulled off still drawn ahead.
 *
 * **The speed is the line's own** (#3501): the speed of whoever is on its
 * front, not the plan's, which the line may be over or under.
 *
 * The wheel for the gap is the order's: the seat ahead of the rider's, and
 * for a rider aside the last one.
 *
 * In Quiet (#3422) the strip also carries the cue: `carrying.cue` is the one
 * to carry, none included, and the session's last where `carrying` is absent.
 * `GameView` names the cue it has offered the announcer, so the strip changes
 * on the frame the cue is said and its sound requested, not a frame before.
 */
export function groupRideStrip(
  session: GroupRideSession,
  live: boolean,
  carrying?: { readonly cue: GroupRideCueShown | undefined },
): GroupRideHud {
  const { rotation, atMs, bots } = session.state;
  const { order, pull } = rotation;
  const at = order.indexOf(GROUP_RIDE_RIDER_ID);
  const wheel = at > 0 ? order[at - 1] : at < 0 ? order[order.length - 1] : undefined;
  const wheelAt = wheel === undefined ? undefined : bots[wheel]?.distanceM;
  const gap = wheelAt === undefined ? undefined : wheelAt - session.rider.distanceM;
  const pulling =
    session.role === 'on-front' && pull !== null && pull.by === GROUP_RIDE_RIDER_ID
      ? Math.max(0, Math.ceil((pull.endsAtMs - atMs) / 1_000))
      : undefined;
  // #3420: a drop ride's countdown, and, dropped, the gap to the group's last wheel.
  const warningEndsAtMs = session.state.noDrop.warningEndsAtMs;
  const dropped = session.role === 'dropped' && wheelAt !== undefined;
  // While warned, the rider's standing on the road, never the seat they are
  // losing: their place among the group by odometer, and, behind every one of
  // its riders, how far behind the last of them (combo-1128c).
  const others = rotation.line
    .filter((member) => member.id !== GROUP_RIDE_RIDER_ID)
    .map((member) => bots[member.id]?.distanceM)
    .filter((distanceM): distanceM is number => distanceM !== undefined);
  const ahead = others.filter((distanceM) => distanceM > session.rider.distanceM);
  const warned = warningEndsAtMs !== null && !dropped;
  const offTheBack = warned && others.length > 0 && ahead.length === others.length;
  // #3422: in Quiet, with a live reading, the strip names the rider's role,
  // or the cue for as long as the cue line would have shown it.
  const shown = carrying === undefined ? session.cue : carrying.cue;
  const quiet =
    session.cues.level === 'quiet' && live
      ? {
          role: session.role,
          cue:
            shown !== undefined && atMs / 1_000 - shown.atSeconds < GROUP_RIDE_CUE_SHOWN_SECONDS
              ? shown.kind
              : undefined,
        }
      : undefined;
  const front = order[0];
  const lineSpeed =
    front === GROUP_RIDE_RIDER_ID
      ? session.rider.speedMps
      : front === undefined
        ? undefined
        : bots[front]?.speedMps;
  return {
    ...(warningEndsAtMs === null
      ? {}
      : { warningLeftSeconds: Math.max(0, Math.ceil((warningEndsAtMs - atMs) / 1_000)) }),
    ...(dropped ? { droppedMetres: Math.max(0, wheelAt - session.rider.distanceM) } : {}),
    ...(offTheBack ? { offBackMetres: Math.min(...ahead) - session.rider.distanceM } : {}),
    // Warned (#3420), the rider's standing among the group by odometer;
    // otherwise the place as it is drawn (#3501).
    place: warned ? ahead.length + 1 : drawnPlace(session),
    of: rotation.line.length,
    gapMetres: gap !== undefined && gap > 0 ? gap : undefined,
    pullLeftSeconds: pulling,
    groupSpeed: lineSpeed ?? session.groupSpeedMps,
    // #3424: the average for the rest of the ride, as the last press set it,
    // from the press: one being solved shows its target while it is.
    targetSpeed: session.retargets.at(-1)?.solving.target ?? session.targetSpeed,
    live,
    // #3421: the line held for the rider; the strip says so in place of its speed.
    ...(session.phase === 'waiting' || session.phase === 'regrouping' ? { waiting: true } : {}),
    // #3493: off the front, the seat given up; the strip says *Ahead*.
    ...(session.role === 'off-the-front' ? { ahead: true } : {}),
    ...(quiet === undefined ? {} : { quiet }),
  };
}

/**
 * Where a frame draws the group: the bots through the lap race's pack layout
 * in single file, and the rider where the ride has them along the road, in
 * the lane their own steer has them in.
 * `riderDistance` is the rider's drawn odometer (`simulation.ts` §`drawnAt`,
 * a step behind the newest) and `behindSeconds` how far behind the newest
 * step that is, so each bot is drawn as far back along its own speed and the
 * line moves together, as `lap-race/ride-race.ts` §`lapRaceDrawing` does.
 * Never behind the route's start.
 */
export function groupRideDrawing(
  session: GroupRideSession,
  riderDistance: number,
  behindSeconds: number,
): LapRaceDrawing {
  const raceBots: RaceBotInput[] = [];
  session.botIds.forEach((id, index) => {
    const bot = session.state.bots[id];
    if (bot === undefined) return;
    const place = session.pack.get(id);
    raceBots.push({
      distanceMetres: Math.max(
        0,
        bot.distanceM +
          (place === undefined ? 0 : drawnShift(place, behindSeconds, SIMULATION_STEP_SECONDS)) -
          bot.speedMps * behindSeconds,
      ),
      speedMetresPerSecond: bot.speedMps,
      lateralMetres:
        place === undefined ? 0 : drawnLateral(place, behindSeconds, SIMULATION_STEP_SECONDS),
      swayMetresPerSecond:
        place === undefined ? 0 : drawnSway(place, behindSeconds, SIMULATION_STEP_SECONDS),
      laidOut: place !== undefined,
      // Which rider it is drawn as, from the line's seed and its place in the
      // line as it was set up, and which skin tone, from its id. Drawing only.
      body: seededRiderBody(session.seed, index),
      skin: botSkinFor(id),
    });
  });
  return {
    // The rider is never moved along the road: their own drawn odometer. Across
    // it they are where their own steer has them, between the tick before's
    // place and the newest's, as the bots are.
    riderDistance,
    steeredLateral:
      session.riderSteer.offset +
      (session.steeredBefore - session.riderSteer.offset) *
        Math.min(1, Math.max(0, behindSeconds / SIMULATION_STEP_SECONDS)),
    steeringSpeed: sidewaysSpeedOf(session.riderSteer),
    riderHit: undefined,
    raceBots,
  };
}

/**
 * What the ride keeps of its group: `@onyourleft/store` §`RideFacts.groupRide`.
 * `undefined` until the session is tied to a recording ({@link groupRideTimed}):
 * a group with no recording under it has nothing to be kept with.
 */
export function groupRideFact(session: GroupRideSession): GroupRideFact | undefined {
  if (session.startedAt === undefined) return undefined;
  return {
    version: GROUP_RIDE_CODE_VERSION,
    // #3420: a no-drop ride names no kind, as every ride kept before it.
    ...(session.choice.kind === undefined || session.choice.kind === 'no-drop'
      ? {}
      : { kind: session.choice.kind }),
    seed: session.seed,
    startedAt: session.startedAt,
    // #3310: where the last log entry ends, on the group's own clock.
    ridden: session.state.atMs / 1_000,
    // #3449: the metres ridden with the group to there, so the debrief's
    // average is the group's and not the recording's, which runs on past a
    // finish when the rider keeps riding alone.
    riddenDistance: Math.max(0, session.rider.distanceM - session.riddenFrom),
    targetSpeed: session.choice.targetSpeed,
    bots: session.choice.bots,
    log: session.log,
    ...(session.logCut ? { logCut: true as const } : {}),
    ...(session.presses.length === 0 ? {} : { presses: session.presses }),
    // #3425: a walkthrough is ridden on a line and a pull of its own.
    ...(session.choice.walkthrough === true ? { walkthrough: true as const } : {}),
    // #3422: the level chosen, and when learn faded, on the group's clock as the log is.
    level: session.choice.level ?? 'learn',
    ...(session.cues.fadedAtMs === null ? {} : { fadedAt: session.cues.fadedAtMs / 1_000 }),
    // #3383: kept empty too, so the debrief can tell none from not known.
    corrections: session.corrections,
  };
}
