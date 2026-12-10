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
 * - **{@link GroupRideSession.mark}**, the quiet mark (#3446, D-5.6): a
 *   correction the selector kept as a mark in place of a third cue in a row,
 *   with its instant. The strip draws it for its shown time; it is never a
 *   cue, so the cue line, the announcer and a sound never see it.
 *
 * ## The rider has stopped, and the ride is paused
 *
 * `riderStopped` is the caller's word (ADR 0101 D-4.4, D-6.11): `GameView`
 * says it while the power reading is not live, and the line then waits, at a
 * speed with no lower limit.
 *
 * **A paused ride is not a stopped rider** (#3621, the owner's ruling of
 * 2026-12-01: *pausing the ride freezes the whole group, the bots
 * included*). `paused` is the caller's word that the recording under the
 * ride is paused, by the rider or by the recorder's auto-pause, and a paused
 * step **steps nothing**: the group's clock, every bot, the rotation's and
 * the cues' timers, the ledger, the log and the drawing are the session's as
 * it was, and only where the rider is moves on, so the next step begins from
 * there. **The rider's draft is none while it is held**: a group that stands
 * shelters nobody who is still rolling. Nothing is owed for the time: on resume the line carries on from
 * the tick it stopped at, with no catch-up and no wait booked. Until #3621 a
 * paused ride was a stopped rider, and the line rode on and slowed to wait
 * while the rider looked at a ride that was meant to be standing still.
 * {@link GroupRideSession.held} says the last step was one, and the drawing
 * then draws each bot where it stands.
 *
 * **In the game the rider stands too** (the owner's ride of 2026-12-03):
 * `GameView` runs no simulation step on a paused frame, so the rider a paused
 * step is handed is the rider the pause found, and it hands one each frame
 * with no ticks. A rider left to ride on rode through a line that stood.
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
 * **A rider changing places in the line is drawn out to the other side**
 * (#3622, {@link GROUP_MOVE_LANE}), while the layout has a bot to draw past
 * them, and the layout is handed each member's seat in the rules' order, so
 * a pass the rules have seated is drawn at once. The owner's ride of
 * 2026-12-02 had *Your pull* with four riders drawn ahead and no shelter:
 * the rider had the front by the rules, and the picture had not followed.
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
 *
 * - **The pull's length**, {@link changeGroupPullLength} (#3631, the owner's
 *   request of 2026-12-02): a step shorter or longer
 *   (`rider-input.ts` §`pullSecondsAfter`), held in
 *   {@link GroupRideSession.riderPullSeconds} and handed to the rotation as
 *   `riderPullMs` on every step. On the front it moves the pull running: the
 *   strip's countdown and the pull-off ask follow its new end. Off it, it is
 *   the length of the rider's next pull. No bot's pull changes.
 *
 * - **The group's target**, {@link pressGroupTarget} (#3424, ADR 0101's
 *   amendment of 2026-12-09): a step *Slower* or *Faster*, 1 km/h or 1 mph,
 *   the new number the average for the rest of the ride. The plan is solved
 *   again for the road left **in the planner's worker** (`plan-solve.ts`,
 *   the same solve the chooser's is), never on the ride's thread: on main
 *   that solve is about 150 ms for 4 km of rolling road and 1.8 s for 40 km
 *   on a desk, so a solve in the press would freeze the ride. The line rides
 *   the plan it had until the answer lands, and {@link takeGroupRetarget}
 *   takes it at the next frame's first step, restarting the ledger at the
 *   press. A step the line cannot make on the road left is refused
 *   ({@link GroupRideSession.targetLimit}). The press is kept with its
 *   target and the ride time it was taken at, so a replay takes the same
 *   plan on the same tick.
 *
 * Every press taken, every sit-in choice and every length chosen goes in
 * {@link GroupRideSession.presses} with its ride time, and so in the fact.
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
 * any group ride does, at Learn, which the walkthrough's choice names (#3486).
 * A press taken moves it to *ease* at once, before the
 * line has the rider aside; sitting in ends it with one sentence. The fact
 * says the ride was one ({@link groupRideFact}). Ridden to its end, it hands
 * the ride to the speed chosen in the setup (`GroupRideChoice.chosenSpeed`,
 * #3486): a change of the target, `chosen-speed`, asked for the road left
 * and taken as a *Faster* press is, and kept with it. A rider who sat in
 * keeps the walkthrough's speed, and may press *Faster*.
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
  GROUP_MAKEUP_FACTOR_CEILING,
  GROUP_RIDE_CODE_VERSION,
  groupFrontOdometer,
  isLineRole,
  metresPerSecond,
  nextUnit,
  noDropPacedToRider,
  noDropWaitingForRider,
  noDropWaitTold,
  raceRandom,
  retargetGroupRide,
  riderTurnAhead,
  ROTATION_RIDER_PULL_MS,
  startCues,
  startGroupRide,
  stepCues,
  stepGroupRide,
  type BotEnergy,
  type CueState,
  type GroupPlan,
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
  LINE_PASS_METRES,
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
  groupRideMarkSelected,
  groupRideMarkShowing,
  type GroupRideCueShown,
  type GroupRideHud,
  type GroupRideLineShown,
  type GroupRideMarkShown,
  type GroupRideWalkthroughShown,
} from '../hud/group-ride-hud';
import type { RaceBotInput } from '../scene';
import { SIMULATION_STEP_SECONDS } from '../simulation';
import { speedFrom, speedIn } from '../../units/format';

import {
  GROUP_WALKTHROUGH_RIDER_PULL_MS,
  groupPullSecondsOffered,
  groupRidePlan,
  groupRideSized,
  type GroupRideChoice,
} from './choice';
import { groupPlanFromAnswer, type GroupPlanAnswer, type GroupPlanWant } from './plan-solve';
import {
  pullSecondsAfter,
  type GroupPullChange,
  type GroupTargetChange,
  type GroupTargetLimit,
} from './rider-input';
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

/**
 * The lane the rider is drawn in while they move up or drop back through the
 * line (#3622): **one lane to the right**, the side nobody pulls off to.
 * @see riderOutOfPlace
 */
export const GROUP_MOVE_LANE = 2;

const LINE_LATERAL = LANE_OFFSETS_METRES[GROUP_LINE_LANE] as number;
const MOVE_LATERAL = LANE_OFFSETS_METRES[GROUP_MOVE_LANE] as number;
const PULL_OFF_LATERAL = LANE_OFFSETS_METRES[GROUP_PULL_OFF_LANE] as number;

/** Two bicycles this near along the road are nose to tail at best, less a rounding. */
const ROOM_METRES = BIKE_LENGTH_METRES - 1e-6;

/**
 * How near the wheel a rider the strip has said *Waiting for you* to must
 * come before it says *Riding at your pace*, metres: **3.5** (#3632's
 * review). The line is waiting for a rider more than 5 m off the wheel
 * (`@onyourleft/domain` §`NO_DROP_GAPPED_METRES`), and a rider who sat at
 * that distance read the one and then the other every second: 52 times in
 * 52 s, alternating 4.6 and 5.4 m. So the reading goes to *Waiting* past
 * 5 m and comes back only inside this: a metre and a half between the two.
 * A distance and no timer, the simplest that holds it. The strip's reading
 * only: no rule of the line and no cue reads it.
 */
export const GROUP_WAITING_BACK_METRES = 3.5;

/**
 * Whether the strip reads *Waiting for you* (#3632): the line is waiting for
 * the rider (`noDropWaitingForRider`); or it read so a tick ago, the hold is
 * still one they are told of, and they are with the line but not yet inside
 * {@link GROUP_WAITING_BACK_METRES} of its wheel.
 */
function waitingShownNow(
  was: boolean,
  noDrop: GroupRideState['noDrop'],
  stopped: boolean,
): boolean {
  if (noDropWaitingForRider(noDrop, stopped)) return true;
  // Held both ways: only a reading that was *Waiting* stays so, and one that
  // has come back to *Riding at your pace* stays that out to the 5 m band.
  return (
    was &&
    noDropWaitTold(noDrop) &&
    // Belt and braces: off the wheel behind is the line above, and a rider
    // off the front reads *Ahead* and is measured from no wheel.
    noDrop.standing === 'with' &&
    noDrop.behindM > GROUP_WAITING_BACK_METRES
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
    // #3593: over the most a late group's front rides to make time up, not only the plan's own most.
    GROUP_BOT_CP_MARGIN * GROUP_MAKEUP_FACTOR_CEILING * basePowerWatts,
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

/**
 * The most base power a re-plan may ask of the line {@link groupLine} made
 * for `basePowerWatts` (#3424, ADR 0101 D-3.4): the base at which the figure
 * the line's strengths are drawn around is what it was sized for, the
 * {@link GROUP_BOT_CP_MARGIN} over the most a late front rides. Never under
 * the base it was made for. So a *Faster* press is held to what this line's
 * weakest bot can lead, as the start's target was.
 */
export function groupLineCapacity(basePowerWatts: number): number {
  return Math.max(
    GROUP_BOT_CP_WATTS / (GROUP_BOT_CP_MARGIN * GROUP_MAKEUP_FACTOR_CEILING),
    basePowerWatts,
  );
}

/**
 * A change of the group's target the rider pressed, waiting for its plan
 * (#3424): solved off the ride's thread (`plan-solve.ts`), and taken by
 * {@link takeGroupRetarget} on the first frame it is known.
 */
/**
 * What asks a change of the target: the rider's *Slower* or *Faster*
 * (#3424), or the end of a walkthrough, which hands the ride to the speed
 * chosen in the setup (#3486, `chosen-speed`).
 */
export type GroupRetargetPress = GroupTargetChange | 'chosen-speed';

export interface GroupRetarget {
  readonly press: GroupRetargetPress;
  /** The target it asks, metres a second. */
  readonly targetSpeed: number;
  /** Seconds of the group ride when it was pressed: the kept press's `at`. */
  readonly at: number;
  /** The rider's odometer at the press, metres: where the road left begins. */
  readonly fromM: number;
  /** The ledger at the press: it restarts from here. */
  readonly point: GroupRetargetPoint;
  /** The rider's units, for a step to the edge of the road's reach. */
  readonly units: UnitSystem;
  /** Whether this asks the edge of the road's reach after a refusal: never moved again. */
  readonly toEdge: boolean;
  /**
   * Why a step further on was refused, once this, the last whole step inside
   * the reach, is taken (#3424, the review of PR #4050): said then, as it is
   * true then. `undefined` for every press asked as pressed.
   */
  readonly refused?: GroupTargetLimit;
}

/** A group ride between frames: plain data, replaced whole by each step. */
export interface GroupRideSession {
  readonly choice: GroupRideChoice;
  /** The line's seed. Kept with the ride ({@link groupRideFact}). */
  readonly seed: number;
  /** The course, its plan and the physics: fixed for the ride. */
  readonly road: GroupRoad;
  readonly state: GroupRideState;
  /** The bots' ids, front first as the line was set up: a bot's place here is its body's. */
  readonly botIds: readonly string[];
  /** The rider's odometer and speed as the last step ended: where the next begins. */
  readonly rider: MemberView;
  /** The rider's draft multiplier from the last tick; `1` before the first, and while the group is {@link held} (#3621). */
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
  /** The last quiet mark kept (#3446), `undefined` before the ride's first. @see GroupRideMarkShown */
  readonly mark: GroupRideMarkShown | undefined;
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
  /**
   * How long the rider's pull is now, seconds (#3631): the rotation's own 30,
   * or the first ride's 15, until they change it. @see changeGroupPullLength
   */
  readonly riderPullSeconds: number;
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
  /** The most base power a re-plan may ask of this line (#3424). @see groupLineCapacity */
  readonly capacityWatts: number;
  /** A change of the target pressed and not yet taken (#3424), or `undefined`. */
  readonly retarget: GroupRetarget | undefined;
  /** Why the last change of the target was refused (#3424), until the next press. */
  readonly targetLimit: GroupTargetLimit | undefined;
  /** The first-ride walkthrough's script (#3425), or `undefined` on every other ride. */
  readonly walkthrough: Walkthrough | undefined;
  /** The walkthrough's line on the cue line, `undefined` on every other ride. @see groupRideLineOf */
  readonly walkthroughLine: GroupRideWalkthroughShown | undefined;
  /** Every correction said and every quiet mark so far, oldest first. @see GroupRideFact.corrections */
  readonly corrections: readonly GroupRideCorrection[];
  /**
   * Whether the last step was a paused one (#3621): the group stands still,
   * and a frame draws each bot where the newest tick left it, not on its way
   * there from the tick before.
   */
  readonly held: boolean;
  /**
   * Whether the rider had stopped at the last step: the caller's word
   * (`GroupRideSessionStep.riderStopped`). A rider who has stopped is waited
   * for wherever they are in the line (#3632, {@link groupRideStrip}).
   */
  readonly stopped: boolean;
  /**
   * Whether the strip read *Waiting for you* at the last tick: what
   * {@link waitingShownNow} holds it by, so that it does not flip at the edge
   * of the wheel band (#3632's review).
   */
  readonly waitingShown: boolean;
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
 * Whether the line's lane has a bike length of room for the rider where they
 * are along the road (#3622): no bot of the line's order is drawn nearer than
 * that. The one aside is beside the line, and no row of it.
 */
function roomInTheLine(drawn: Drawn, state: GroupRideState, rider: MemberView): boolean {
  return drawn.botIds.every((id) => {
    const bot = state.bots[id];
    if (bot === undefined || !state.rotation.order.includes(id)) return true;
    const by = bot.distanceM + (drawn.pack.get(id)?.shift ?? 0) - rider.distanceM;
    return Math.abs(by) >= ROOM_METRES;
  });
}

/**
 * Whether the rider is drawn in {@link GROUP_MOVE_LANE} this tick (#3622):
 * the layout has a bot of the line to draw past them, one it rows behind
 * them that is still drawn ahead, or one it rows ahead that is still drawn
 * behind; and after that, until the line has drawn them a bike length of
 * room. A bot that only overlaps them from its own side is the layout's to
 * move aside, as it always was. The rider's seat
 * follows the road (`no-drop.ts` §1), and the rules' line is a wheel gap a
 * rider where the drawn one is a bicycle and a wheel gap, so a rider who
 * rolls up through the line gains a seat for every 0.65 m and the picture
 * owes them a bike length for each. In the line's lane nothing can be drawn
 * through them, so the bots they had passed stayed drawn ahead: the owner's
 * ride of 2026-12-02 had *Your pull* with four riders ahead on the screen
 * and no shelter. Out of the lane, the line is drawn back past them at the
 * layout's own pace, as it is past a rider who has pulled off, and they come
 * back across once it has drawn them a bike length of room.
 *
 * Only for a rider in a seat: one aside is in the pull-off lane, and one off
 * the line has no seat to be drawn in.
 */
function riderOutOfPlace(
  drawn: Drawn,
  state: GroupRideState,
  rider: MemberView,
  role: RiderRole,
): boolean {
  const { order } = state.rotation;
  const at = order.indexOf(GROUP_RIDE_RIDER_ID);
  let crossing = false;
  const room = roomInTheLine(drawn, state, rider);
  for (const id of drawn.botIds) {
    const bot = state.bots[id];
    if (bot === undefined) continue;
    const road = bot.distanceM - rider.distanceM;
    const by = road + (drawn.pack.get(id)?.shift ?? 0);
    const seat = order.indexOf(id);
    // The one aside is beside the line, and no row of it.
    if (seat < 0) continue;
    // Which side of the rider the layout rows it on (`pack-layout.ts` §`lineOrder`): the
    // road's, once the rules have seated it there or it is a wheel gap past them.
    const rowedBehind = road < 0 && (seat > at || road <= -LINE_PASS_METRES);
    const rowedAhead = road > 0 && (seat < at || road >= LINE_PASS_METRES);
    if ((rowedBehind && by > 0) || (rowedAhead && by < 0)) crossing = true;
  }
  const seated = at >= 0 && isLineRole(role);
  return (seated && crossing) || (drawn.riderSteer.lane === GROUP_MOVE_LANE && !room);
}

/** A member's seat in the rules' order for the layout (#3622), nothing for one out of it. */
function seatOf(state: GroupRideState, id: string): { readonly seat?: number } {
  const seat = state.rotation.order.indexOf(id);
  return seat < 0 ? {} : { seat };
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
      ...seatOf(state, GROUP_RIDE_RIDER_ID),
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
      ...seatOf(state, id),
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
  // #3700: the pull chosen in the setup, or the walkthrough's own (#3425).
  const pullMs = walking ? GROUP_WALKTHROUGH_RIDER_PULL_MS : startingPullSeconds(choice) * 1_000;
  const state = startGroupRide({
    line,
    seed,
    atMs: 0,
    rider,
    // Set at the start where it is not the rotation's own, as the walkthrough's always was.
    ...(pullMs === ROTATION_RIDER_PULL_MS ? {} : { riderPullMs: pullMs }),
  });
  const botIds = line.filter((member) => member.kind === 'bot').map((member) => member.id);
  const phase = state.rotation.phase;
  const role = state.rotation.roles[GROUP_RIDE_RIDER_ID] ?? 'last-wheel';
  const groupSpeedMps: number = plan.speedNowAt(input.riderDistance);
  const riderSteer: SteerState = { lane: GROUP_LINE_LANE, offset: LINE_LATERAL };
  return {
    choice,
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
    mark: undefined,
    log: [{ at: 0, phase, role, groupSpeed: groupSpeedMps }],
    logCut: false,
    startedAt: undefined,
    riddenFrom: input.riderDistance,
    sittingIn: false,
    // #3631: the length the line was set up with, until the rider chooses another.
    riderPullSeconds: pullMs / 1_000,
    pullOffPressed: false,
    pullOffAsked: false,
    presses: [],
    capacityWatts: groupLineCapacity(plan.basePower),
    retarget: undefined,
    targetLimit: undefined,
    walkthrough: walking ? WALKTHROUGH_START : undefined,
    walkthroughLine: walking ? walkthroughLineOf(WALKTHROUGH_START, 0) : undefined,
    corrections: [],
    held: false,
    stopped: false,
    waitingShown: false,
  };
}

/**
 * The rider's pull a ride that is not the walkthrough starts at, seconds —
 * #3700: the setup's choice where it names a length the ride's control could
 * step to (`choice.ts` §`groupPullSecondsOffered`), and the rotation's own
 * 30 s for every other.
 */
function startingPullSeconds(choice: GroupRideChoice): number {
  return groupPullSecondsOffered(choice.riderPullSeconds)
    ? choice.riderPullSeconds
    : ROTATION_RIDER_PULL_MS / 1_000;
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
 * `session` with `press` kept, at the ride time its last step ended, or at
 * its own `at` for a change of the target taken after it was pressed
 * (#3424), among the others in time order; past the most kept, the cut is said.
 */
function pressKept(
  session: GroupRideSession,
  press:
    | { readonly press: 'pull-off' | 'sit-in' | 'sit-out' }
    | { readonly press: 'pull-length'; readonly seconds: number }
    | Extract<GroupRidePress, { readonly press: GroupRetargetPress }>,
): Pick<GroupRideSession, 'presses' | 'logCut'> {
  if (session.presses.length >= GROUP_RIDE_LOG_MOST) {
    return { presses: session.presses, logCut: true };
  }
  const kept: GroupRidePress = { at: session.state.atMs / 1_000, ...press };
  // After every press kept at or before it: a target's is kept when it is taken.
  const after = session.presses.findIndex((each) => each.at > kept.at);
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
    ...pressKept(session, { press: 'pull-off' }),
    pullOffPressed: true,
    pullOffAsked: true,
    riderSteer: { ...session.riderSteer, lane: GROUP_PULL_OFF_LANE },
    // #3425: the walkthrough says *ease* from the press, before the line has the rider aside.
    ...walked(session, session.walkthrough && walkthroughPressed(session.walkthrough)),
  };
}

/** The session with the rider sitting in, or not (#3307): read by every step from the next on. */
export function setGroupSitIn(session: GroupRideSession, sittingIn: boolean): GroupRideSession {
  if (session.sittingIn === sittingIn) return session;
  return {
    ...session,
    ...pressKept(session, { press: sittingIn ? 'sit-in' : 'sit-out' }),
    sittingIn,
    // #3425: sitting in ends the walkthrough, with one sentence.
    ...(sittingIn
      ? walked(session, session.walkthrough && walkthroughSatIn(session.walkthrough))
      : {}),
  };
}

/**
 * The session with the rider's pull a step shorter or longer (#3631): read by
 * every step from the next on, which hands it to the rotation. At either end
 * of the range, the same session: nothing is kept and nothing moves. The
 * length chosen is kept with its ride time, for a replay to hand the line
 * (none exists yet): the rotation takes it at its next decision window.
 */
export function changeGroupPullLength(
  session: GroupRideSession,
  change: GroupPullChange,
): GroupRideSession {
  const seconds = pullSecondsAfter(session.riderPullSeconds, change);
  if (seconds === session.riderPullSeconds) return session;
  return {
    ...session,
    ...pressKept(session, { press: 'pull-length', seconds }),
    riderPullSeconds: seconds,
  };
}

/** The target being asked now, metres a second: a change pressed and not yet taken, or the plan's. */
export function groupTargetNow(session: GroupRideSession): number {
  return session.retarget?.targetSpeed ?? session.road.plan.targetSpeed;
}

/**
 * The target one step on from `targetSpeed` (#3424): **1 km/h, or 1 mph in
 * imperial** (ADR 0020), slower or faster, in metres a second.
 */
export function groupTargetAfter(
  targetSpeed: number,
  change: GroupTargetChange,
  units: UnitSystem,
): number {
  const shown = speedIn(metresPerSecond(targetSpeed), units);
  return speedFrom(shown + (change === 'faster' ? 1 : -1), units);
}

/**
 * The session with a change of the target to `targetSpeed` pressed (#3424),
 * for the road from where the rider is as the last step ended: the core of
 * {@link pressGroupTarget}, and what a replay hands a kept press at its `at`.
 * A change already waiting is overtaken by it: only one is solved. Past a
 * route's finish, the same session.
 */
export function retargetGroupSession(
  session: GroupRideSession,
  press: GroupRetargetPress,
  targetSpeed: number,
  units: UnitSystem = 'metric',
): GroupRideSession {
  if (groupRideFinished(session)) return session;
  return {
    ...session,
    targetLimit: undefined,
    retarget: {
      press,
      targetSpeed,
      at: session.state.atMs / 1_000,
      fromM: session.rider.distanceM,
      point: {
        frontM: groupFrontOdometer(session.state, session.rider),
        ridingSeconds: session.state.ledger.ridingSeconds,
      },
      units,
      toEdge: false,
    },
  };
}

/**
 * The session after the rider pressed *Slower* or *Faster* (#3424, ADR 0101's
 * amendment of 2026-12-09): the target a step on from the one asked now
 * ({@link groupTargetNow}), so two quick presses are two steps, **the new
 * number the average for the rest of the ride** (on a loop, of each lap).
 * The plan for it is solved off the ride's thread ({@link groupRetargetWant})
 * and taken by {@link takeGroupRetarget}; until then the line rides the plan
 * it had. A step to no speed at all is refused here, as *at its slowest*.
 * One call is one step: the HUD hands it one press at a time.
 */
export function pressGroupTarget(
  session: GroupRideSession,
  change: GroupTargetChange,
  units: UnitSystem,
): GroupRideSession {
  if (groupRideFinished(session)) return session;
  const targetSpeed = groupTargetAfter(groupTargetNow(session), change, units);
  if (!(targetSpeed > 0)) return { ...session, targetLimit: 'slowest' };
  return retargetGroupSession(session, change, targetSpeed, units);
}

/**
 * The plan a change of the target waits for (#3424): the road left from the
 * rider's odometer at the press (a loop's lap, which reads no odometer), at
 * the target, held to the line's capacity. `undefined` with none waiting.
 */
export function groupRetargetWant(session: GroupRideSession): GroupPlanWant | undefined {
  const asked = session.retarget;
  if (asked === undefined) return undefined;
  const { course } = session.road;
  return {
    course,
    targetSpeed: asked.targetSpeed,
    ...(course.loop ? {} : { from: asked.fromM }),
    capacityWatts: session.capacityWatts,
  };
}

/**
 * What a refused change asks instead, or `undefined` where it asks nothing
 * (#3424). Only once a press ({@link GroupRetarget.toEdge}), and only:
 *
 * - **A press toward the reach** the plan named, *Slower* from a target the
 *   road left cannot make or *Faster* from one under its least: its edge,
 *   one decimal of the rider's units inside it, so a rider is never shut out
 *   of every step on a road whose range moved past their target.
 * - **Quick presses past the reach**, the review of PR #4050: *Faster* twice
 *   inside one solve, the first step reachable and the second not, asks the
 *   last WHOLE step from the taken target that the road can make, so the
 *   reachable step is not thrown away with the refused one, and a press is
 *   still a step. Taken, the HUD then says why no further step was
 *   ({@link GroupRetarget.refused}); with no whole step inside, nothing.
 */
function edgeOfReach(
  session: GroupRideSession,
  asked: GroupRetarget,
  answer: Extract<GroupPlanAnswer, { readonly kind: 'refused' | 'invalid' }>,
): Pick<GroupRetarget, 'targetSpeed' | 'refused'> | undefined {
  if (asked.toEdge || answer.kind !== 'refused' || answer.reachable === undefined) {
    return undefined;
  }
  const shown = speedIn(metresPerSecond(answer.reachable), asked.units);
  const taken = session.road.plan.targetSpeed as number;
  const takenShown = speedIn(metresPerSecond(taken), asked.units);
  if (asked.press === 'slower' && answer.code === 'target-unreachable') {
    const edge = speedFrom(Math.floor(shown * 10) / 10, asked.units) as number;
    return edge > 0 && edge < taken ? { targetSpeed: edge } : undefined;
  }
  if (asked.press === 'faster' && answer.code === 'target-too-slow') {
    const edge = speedFrom(Math.ceil(shown * 10) / 10, asked.units) as number;
    return edge > taken ? { targetSpeed: edge } : undefined;
  }
  // Past the reach: the whole steps between the taken target and the edge
  // (the asked target is past the edge, so each of them is short of it).
  if (asked.press === 'faster' && answer.code === 'target-unreachable') {
    const steps = Math.floor(shown - takenShown);
    return steps >= 1
      ? { targetSpeed: speedFrom(takenShown + steps, asked.units), refused: 'fastest' }
      : undefined;
  }
  if (asked.press === 'slower' && answer.code === 'target-too-slow') {
    const steps = Math.floor(takenShown - shown);
    return steps >= 1
      ? { targetSpeed: speedFrom(takenShown - steps, asked.units), refused: 'slowest' }
      : undefined;
  }
  return undefined;
}

/**
 * The session once the plan its waiting change of the target asks is known
 * (#3424): `read` is the planner's (`plan-solve.ts` §`GroupPlanner.peek`),
 * and with no answer yet, the same session. Solved, **the line rides the new
 * plan from the next step**, the ledger restarted at the press
 * (`@onyourleft/domain` §`retargetGroupRide`), and the press kept with the
 * target it set and the ride time it was taken at. Refused, the target and
 * the plan stay as they were and nothing is kept: {@link
 * GroupRideSession.targetLimit} says why, *at its fastest* or *at its
 * slowest*; but a press toward the road's reach asks its edge instead, and
 * quick presses past it the last whole step inside it ({@link edgeOfReach}).
 * Past the finish, the waiting change is dropped, never taken.
 */
export function takeGroupRetarget(
  session: GroupRideSession,
  read: (want: GroupPlanWant) => GroupPlanAnswer | undefined,
): GroupRideSession {
  const asked = session.retarget;
  const want = groupRetargetWant(session);
  if (asked === undefined || want === undefined) return session;
  // The review of PR #4050: a press still waiting at the finish is never
  // ridden, so it is dropped and never kept, and the debrief lists no target
  // the group did not ride.
  if (groupRideFinished(session)) return { ...session, retarget: undefined };
  const answer = read(want);
  if (answer === undefined) return session;
  if (answer.kind === 'solved') {
    const plan = groupPlanFromAnswer(answer, want.course, asked.targetSpeed, want) as GroupPlan;
    return {
      ...session,
      road: { ...session.road, plan },
      state: retargetGroupRide(session.state, plan, asked.point),
      retarget: undefined,
      targetLimit: asked.refused,
      ...pressKept(session, {
        at: asked.at,
        press: asked.press,
        targetSpeed: asked.targetSpeed,
        takenAt: session.state.atMs / 1_000,
      }),
    };
  }
  const edge = edgeOfReach(session, asked, answer);
  if (edge !== undefined) {
    return { ...session, retarget: { ...asked, ...edge, toEdge: true } };
  }
  return {
    ...session,
    retarget: undefined,
    // #3486: the walkthrough's hand-off was no press, so its refusal says
    // nothing: the ride keeps the walkthrough's speed, and Faster is offered.
    targetLimit:
      answer.kind === 'invalid' || asked.press === 'chosen-speed'
        ? undefined
        : answer.code === 'target-too-slow'
          ? 'slowest'
          : 'fastest',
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
   * Whether the rider has no live power reading (ADR 0101 D-4.4, D-6.11): the
   * line waits. Not the ride's pause, which is {@link paused} since #3621.
   */
  readonly riderStopped: boolean;
  /**
   * Whether the ride is paused (#3621): the recording under it, by the rider
   * or by the recorder's auto-pause. A paused step steps nothing of the
   * group, whatever {@link ticks} and {@link riderStopped} say: see the file
   * comment. Absent, not paused.
   */
  readonly paused?: boolean | undefined;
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
  // #3621: paused, the group stands still. Only where the rider is moves on,
  // so the first step after it reads them from there and not across the pause.
  // And they have no shelter from a group that stands: the draft is from the
  // last tick's places, and a rider who rolled on down a descent while the
  // ride was paused would coast away from it sheltered by riders who are not
  // moving. None while it is held; the first step after it reads their own.
  // Whatever the count of ticks: the game holds the rider too while the ride
  // is paused (`GameView`, the owner's ride of 2026-12-03), so its simulation
  // runs none, and a paused frame is still one the group is drawn held on.
  if (step.paused === true) return { ...session, rider: step.rider, held: true, riderDraft: 1 };
  if (ticks === 0) return session;
  const from = session.rider;
  const to = step.rider;
  let { state, pack, riderDraft, groupSpeedMps, phase, role, logCut, cues, cue, mark } = session;
  let { waitingShown } = session;
  let { riderSteer, steeredBefore, pullOffAsked, walkthrough, walkthroughLine } = session;
  let { log, corrections } = session;
  const powerWatts = cueWatts(step.powerWatts);
  const thresholdWatts = cueWatts(step.thresholdWatts);
  for (let tick = 0; tick < ticks; tick += 1) {
    const share = tick / ticks;
    const rider: MemberView = {
      distanceM: from.distanceM + (to.distanceM - from.distanceM) * share,
      speedMps: from.speedMps + (to.speedMps - from.speedMps) * share,
    };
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
        // #3631: the pull length the rider has chosen, for the pull running and every one after.
        riderPullMs: session.riderPullSeconds * 1_000,
        // #3498: a surge is a jump in power, not a steady effort over the group.
        riderPowerWatts: powerWatts,
      },
      session.road,
    );
    state = ridden.state;
    waitingShown = waitingShownNow(waitingShown, state.noDrop, step.riderStopped);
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
      // #3593: a soft wait and a set-off say nothing.
      waitTold: noDropWaitTold(ridden.state.noDrop),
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
      mark = groupRideMarkSelected(mark, chosen.mark, ridden.line.atMs / 1_000);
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
    const steered = pullOffAsked ? GROUP_PULL_OFF_LANE : riderLane(out);
    const drawnNow = { botIds: session.botIds, pack, riderSteer };
    // #3622's review: from the lane they change places in, the pull-off lane
    // is across the line's. They wait where they are until the line has drawn
    // them a bike length of room, as they do to come back into it.
    const acrossTheLine =
      steered === GROUP_PULL_OFF_LANE &&
      riderSteer.offset > (LINE_LATERAL + MOVE_LATERAL) / 2 &&
      !roomInTheLine(drawnNow, state, riderAtEnd);
    const lane =
      acrossTheLine ||
      (steered === GROUP_LINE_LANE && riderOutOfPlace(drawnNow, state, riderAtEnd, role))
        ? GROUP_MOVE_LANE
        : steered;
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
  const stepped: GroupRideSession = {
    ...session,
    state,
    rider: to,
    riderDraft,
    groupSpeedMps,
    phase,
    role,
    cues,
    cue,
    mark,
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
    held: false,
    stopped: step.riderStopped,
    waitingShown,
  };
  // #3486: a walkthrough ridden to its end hands the ride to the speed chosen
  // in the setup, asked for the road left as a press is, and solved off the
  // ride's thread. Not after the rider sat in: that ride keeps its speed.
  const chosen = session.choice.chosenSpeed;
  return session.walkthrough?.ended === undefined &&
    walkthrough?.ended === 'completed' &&
    chosen !== undefined &&
    chosen !== groupTargetNow(stepped)
    ? retargetGroupSession(stepped, 'chosen-speed', chosen)
    : stepped;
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
 * is riding now and the average chosen; and the quiet mark while it is shown
 * (#3446). `live` is whether the rider's power reading is.
 *
 * **The place is the road's, as it is drawn** (#3501, owner ruling of
 * 2026-11-29): one more than the bots drawn ahead of the rider along the
 * road ({@link groupRideDrawing}'s places at the newest tick), so *In line*
 * reads what the screen shows at every moment, a change included. Until
 * #3501 it was the rider's seat in the rotation's order, and read one place
 * too high through every change, the bot that pulled off still drawn ahead.
 *
 * **The speed is the line's own** (#3501): the speed of the bot on its
 * front, not the plan's, which the line may be over or under. **With the
 * rider on the front it is the speed the line is asked to ride**
 * ({@link GroupRideSession.groupSpeedMps}, #3543), not the rider's own:
 * read back to a rider who steers by it, their own speed held them at
 * whatever they carried onto a climb, and they rode off the front.
 *
 * The wheel for the gap is the order's: the seat ahead of the rider's, and
 * for a rider aside the last one.
 *
 * **The seat is the rules'** (#3622, the owner's ruling of 2026-12-01):
 * `seat`, the rider's place in the rotation's order, or the back of the line
 * for one who has pulled off, **only where it is not the place shown**. The
 * strip reads it under the place, so a rider who is not where the line has
 * them is told where that is.
 * ***Waiting for you* only while the line is waiting for the rider**
 * (#3632, the owner's ride of 2026-12-02): `waiting`, for a hold they are
 * told of with them off the wheel behind it or stopped (`@onyourleft/domain`
 * §`noDropWaitingForRider`); and `pacing`, *Riding at your pace*, for the
 * rest of such a hold, when they are back on its wheel and it is still held
 * for them. The `regroup` cue needs no such rule: it is said once, in the
 * window a told hold begins, and every told hold begins with the rider off
 * the wheel behind the line or stopped (`no-drop.ts` §3).
 *
 * **The turn ahead** (#3655, the owner's ride of 2026-12-03): `frontIn`, how
 * many riders pull before the rider and about how long that takes
 * (`@onyourleft/domain` §`riderTurnAhead`), for a rider of the line who is not
 * on the front and has not sat in. Read from the rotation and written
 * nowhere: the ride is the same ride with and without it.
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
  // The wheel the gap is read to. The sweep, the bot that drops back to sit
  // with a rider off the wheel, is not the line: the gap is to the bot ahead
  // of it, the one no-drop's `gapped` and its waits are measured from, so
  // *Waiting for you* is never beside "gap 3 ft" (#3593, the ride of 2026-12-01).
  // In a seat, the bots ahead of it; out of the order, the whole line.
  const before = at < 0 ? order : order.slice(0, at);
  const nearest = before[before.length - 1];
  const wheel =
    before.length > 1 && nearest === session.state.noDrop.sweep
      ? before[before.length - 2]
      : nearest;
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
  // Warned (#3420), the rider's standing among the group by odometer;
  // otherwise the place as it is drawn (#3501).
  const place = warned ? ahead.length + 1 : drawnPlace(session);
  // #3622: where the rules have the rider: their seat in the order, and the
  // back of the line for one who has pulled off and is on their way to it.
  // None for a rider off the line, whose strip says so already.
  const seat =
    warned || dropped || !isLineRole(session.role)
      ? undefined
      : at >= 0
        ? at + 1
        : rotation.aside === GROUP_RIDE_RIDER_ID
          ? order.length + 1
          : undefined;
  // #3655: how far off the rider's turn on the front is: the pulls still
  // ahead of them, at each bot's reserve now. For a rider of the line who is
  // not on the front; never beside *Waiting for you*, a warning or *Dropped*.
  const energy: Record<string, BotEnergy> = {};
  for (const [id, bot] of Object.entries(bots)) energy[id] = bot.energy;
  const turn =
    warned || dropped || !isLineRole(session.role) || noDropWaitTold(session.state.noDrop)
      ? null
      : riderTurnAhead(rotation, { atMs, sittingIn: session.sittingIn, energy });
  const front = order[0];
  // #3543: on the front, the speed the line is asked to ride, never the
  // rider's own: a rider who steers by it would otherwise chase themselves.
  const lineSpeed =
    front === GROUP_RIDE_RIDER_ID || front === undefined ? undefined : bots[front]?.speedMps;
  return {
    ...(warningEndsAtMs === null
      ? {}
      : { warningLeftSeconds: Math.max(0, Math.ceil((warningEndsAtMs - atMs) / 1_000)) }),
    ...(dropped ? { droppedMetres: Math.max(0, wheelAt - session.rider.distanceM) } : {}),
    ...(offTheBack ? { offBackMetres: Math.min(...ahead) - session.rider.distanceM } : {}),
    place,
    of: rotation.line.length,
    gapMetres: gap !== undefined && gap > 0 ? gap : undefined,
    pullLeftSeconds: pulling,
    groupSpeed: lineSpeed ?? session.groupSpeedMps,
    // #3424: the target asked now, a step pressed included, under the group's speed.
    targetSpeed: groupTargetNow(session),
    live,
    // #3421: the line held for the rider; the strip says so in place of its
    // speed. Only a wait the rider is told of (#3593, the owner's ruling of
    // 2026-12-01): a soft wait's ease shows nothing, nor does a set-off.
    // #3632, the owner's ride of 2026-12-02: *Waiting for you* only while the
    // line is waiting for them, off the wheel behind it or stopped. On its
    // wheel while it is still held for them, it rides at their pace.
    // And it does not flip at the band's edge: see {@link waitingShownNow}.
    ...(waitingShownNow(session.waitingShown, session.state.noDrop, session.stopped)
      ? { waiting: true }
      : noDropPacedToRider(session.state.noDrop, session.stopped)
        ? { pacing: true }
        : {}),
    // #3493: off the front, the seat given up; the strip says *Ahead*.
    ...(session.role === 'off-the-front' ? { ahead: true } : {}),
    // #3622: the seat the rules have the rider in, where it is not the place shown.
    ...(seat === undefined || seat === place ? {} : { seat }),
    // #3655: the riders who pull before them, and about how long that takes.
    ...(turn === null ? {} : { frontIn: { riders: turn.riders, seconds: turn.ms / 1_000 } }),
    ...(quiet === undefined ? {} : { quiet }),
    mark: groupRideMarkShowing(session.mark, atMs / 1_000),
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
 *
 * **While the ride is paused** ({@link GroupRideSession.held}, #3621) the
 * group stands still, so each bot is drawn where the newest tick left it,
 * whatever `behindSeconds` is, and at no speed: a frame drawn between two
 * simulation steps would otherwise draw it a part of a tick back along a
 * speed it is not riding, and a group that stands would be drawn shaking.
 */
export function groupRideDrawing(
  session: GroupRideSession,
  riderDistance: number,
  behindSeconds: number,
): LapRaceDrawing {
  const raceBots: RaceBotInput[] = [];
  const behind = session.held ? 0 : behindSeconds;
  session.botIds.forEach((id, index) => {
    const bot = session.state.bots[id];
    if (bot === undefined) return;
    const place = session.pack.get(id);
    raceBots.push({
      distanceMetres: Math.max(
        0,
        bot.distanceM +
          (place === undefined ? 0 : drawnShift(place, behind, SIMULATION_STEP_SECONDS)) -
          bot.speedMps * behind,
      ),
      speedMetresPerSecond: session.held ? 0 : bot.speedMps,
      lateralMetres: place === undefined ? 0 : drawnLateral(place, behind, SIMULATION_STEP_SECONDS),
      swayMetresPerSecond:
        place === undefined || session.held ? 0 : drawnSway(place, behind, SIMULATION_STEP_SECONDS),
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
        Math.min(1, Math.max(0, behind / SIMULATION_STEP_SECONDS)),
    steeringSpeed: session.held ? 0 : sidewaysSpeedOf(session.riderSteer),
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
  const pullSeconds = startingPullSeconds(session.choice);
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
    // #3700: the pull the line was set up with, where it was not the rotation's own.
    ...(session.choice.walkthrough === true || pullSeconds * 1_000 === ROTATION_RIDER_PULL_MS
      ? {}
      : { riderPullSeconds: pullSeconds }),
    // #3422: the level chosen, and when learn faded, on the group's clock as the log is.
    level: session.choice.level ?? 'learn',
    ...(session.cues.fadedAtMs === null ? {} : { fadedAt: session.cues.fadedAtMs / 1_000 }),
    // #3383: kept empty too, so the debrief can tell none from not known.
    corrections: session.corrections,
  };
}
