// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3309's harness: **one scripted rider's group ride, ridden** as the game
 * rides it, set up as the game sets it up:
 *
 * - the session from `ride-group.ts` §`startGroupRideSession`: the chooser's
 *   own plan (`choice.ts`), the same bots and strengths for a seed, the rider
 *   on the last wheel, **{@link HARNESS_BOTS} bots by default**, the owner's
 *   line (#3502);
 * - each tick, `ride-group.ts` §`stepGroupRideSession` with the rider's
 *   odometer and speed, their power, whether they have stopped, and a press
 *   through `pressGroupPullOff`: the rules, the cues **and the drawing** (the
 *   pack layout), as `GameView` steps them;
 * - the rider ridden on `@onyourleft/physics` §`groupRidePhysics` at their
 *   own mass and at the draft the last tick handed back for them, as
 *   `GameSimulation.draftWith` applies it, a step behind as the game's is.
 *
 * **A tick is the game's, {@link HARNESS_TICK_SECONDS}** (#3502). Until
 * #3502 the harness rode the rules alone at a quarter of a second, with five
 * bots and no drawing, and passed every mark while the owner's ride on seven
 * bots never had a pull: what the rider sees was not ridden, and nothing
 * scored it. A ride at the game's tick costs about five times as much, so
 * `marks.*.test.ts` ride each one a part at a time ({@link startRide},
 * {@link rideOn}), each part inside a case's time under the nightly coverage
 * run.
 *
 * No clock, no random draw: the line's seed is the only one, and it is the
 * harness's ({@link HARNESS_SEED}). The same seed, rider and course give the
 * same record, bit for bit.
 *
 * What is kept is a {@link RideRecord}: a sample a decision window, the cues
 * selected, the rider's every change of role, the presses and the two
 * finishes. Numbers and closed-list words only: no place, no coordinate.
 */

import {
  gradeAt,
  groupWheelGapM,
  type CueCorrectionKind,
  type CueKind,
  type GroupRideKind,
  type LinePhase,
  type MemberView,
  type RiderRole,
} from '@onyourleft/domain';
import { groupRidePhysics } from '@onyourleft/physics';

import {
  GROUP_LINE_LANE,
  GROUP_RIDE_RIDER_ID,
  groupRideDrawing,
  groupRideStrip,
  pressGroupPullOff,
  setGroupSitIn,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRideSession,
} from '../../src/game/group-ride/ride-group';
import { LANE_OFFSETS_METRES } from '../../src/game/lanes';
import { BIKE_LENGTH_METRES } from '../../src/game/lap-race/pack-layout';
import { SIMULATION_STEP_SECONDS } from '../../src/game/simulation';

import type { HarnessCourse } from './courses';
import {
  riderAction,
  RIDER_MASS_KILOGRAMS,
  RIDER_MOST_WATTS,
  type DrawnMember,
  type GroupNow,
  type ScriptedRider,
} from './riders';

/** The line's seed for every ride: fixed here and nowhere else. */
export const HARNESS_SEED = 3309;

/** The average every ride is asked for, km/h: the chooser's own default. */
export const HARNESS_TARGET_KMH = 30;

/**
 * How many bots ride with the scripted rider unless a ride names its own:
 * **7**, the line of the owner's ride of 2026-11-29 (#3502), two more than the
 * chooser's default (`choice.ts` §`GROUP_RIDE_DEFAULT_BOTS`). The deeper line is
 * where the draft lets a steady effort roll forward through it (#3498).
 */
export const HARNESS_BOTS = 7;

/** Where the line's lane is across the road, metres. */
const LINE_LATERAL_METRES = LANE_OFFSETS_METRES[GROUP_LINE_LANE] as number;

/** A tick of a ride, seconds: the game's own step. See the file comment. */
export const HARNESS_TICK_SECONDS = SIMULATION_STEP_SECONDS;

/** A ride not over after this many times the plan's time has stalled, and is cut there. */
const MOST_PLAN_TIMES = 6;

/** One decision window of a ride, as it ended. */
export interface WindowSample {
  /** Ride time, seconds. */
  readonly seconds: number;
  readonly phase: LinePhase;
  readonly role: RiderRole;
  /** Who is on the front. */
  readonly front: string;
  /** Who is on the front's wheel, the second of the line's order, or `null` with nobody there. */
  readonly second: string | null;
  /**
   * The largest gap between two neighbours of the line, front first, the
   * rider included where they are in it; metres of open road between the
   * wheels (#3633).
   */
  readonly widestGapM: number;
  /**
   * How far the rider is behind the group, the sweep not counted, metres of
   * open road between the wheels (#3633); 0 with nobody ahead, or a wheel
   * overlapped.
   */
  readonly behindM: number;
  /** The group's speed now, m/s. */
  readonly groupSpeedMps: number;
  /** The rider's place as the HUD's *In line* shows it (`groupRideStrip`). */
  readonly shownPlace: number;
  /** The rider's place on the screen: one more than the bots drawn ahead of them along the road. */
  readonly drawnPlace: number;
  /** How fast the line's bots ride: the first bot in its order, m/s (#3499). */
  readonly lineSpeedMps: number;
  /**
   * Whether the strip shows the rider's pull while a bot **of the line** is
   * drawn ahead of them (#3622): told they are on the front with a rider in
   * front of them on the screen. The bot that has pulled off is beside the
   * line and not of it.
   */
  readonly pullBehind: boolean;
  /**
   * Whether the rider is drawn on a wheel and has none of its shelter
   * (#3622): in the line's lane, a bot of the line drawn with its back wheel
   * within {@link DRAWN_WHEEL_METRES} ahead of their front wheel, and their
   * draft worth under {@link SHELTER_LEAST_SHARE} of their drag. **Behind
   * the wheel, not overlapping it** (#3633, the owner's choice (b) of
   * 2026-12-09): a front wheel alongside the wheel ahead gives up shelter in
   * proportion to the overlap by the rules, and is no wheel held.
   */
  readonly exposedOnWheel: boolean;
}

/** A bot drawn this near ahead of the rider's front wheel is a wheel they are on, metres: the rotation's wheel band. */
export const DRAWN_WHEEL_METRES = 1;

/** On a wheel that near, the draft is worth a third of the rider's drag (ADR 0038 D-3.1); under this share it is not there: **20 %**. */
export const SHELTER_LEAST_SHARE = 0.2;

/** A change of the rider's role, at the tick it happened. */
export interface RoleChange {
  /** Ride time, seconds. */
  readonly seconds: number;
  /** The role from then on. */
  readonly role: RiderRole;
}

/** A scripted ride's record. */
export interface RideRecord {
  readonly rider: ScriptedRider;
  readonly course: HarnessCourse['name'];
  readonly seed: number;
  readonly targetKmh: number;
  /** How many bots rode with the rider. */
  readonly bots: number;
  readonly courseMetres: number;
  /** The line's order at the start, front first. */
  readonly lineOrder: readonly string[];
  readonly windows: readonly WindowSample[];
  /** The rider's role at the start, then every change of it, tick by tick. */
  readonly roles: readonly RoleChange[];
  /** Every cue the selector chose, with its ride time in seconds. */
  readonly cues: readonly { readonly kind: CueKind; readonly seconds: number }[];
  /** The quiet marks the selector kept in place of a third cue in a row. */
  readonly marks: Readonly<Record<CueCorrectionKind, number>>;
  /** How many times the rider pressed pull off. */
  readonly presses: number;
  /**
   * For each press, how long the line took to be steady again, seconds; a
   * change still running when the ride ended counts to there.
   */
  readonly changeSeconds: readonly number[];
  /**
   * How many times a bot went from behind the rider to ahead of them, on the
   * road the rules ride or on the screen, while the rider held their place.
   * @see holdsTheirPlace
   */
  readonly passesThrough: number;
  /** When the first of the line reached the finish, seconds, or `null` if none did. */
  readonly groupFinishSeconds: number | null;
  /** When the rider reached the finish, seconds, or `null` if the ride was cut first. */
  readonly riderFinishSeconds: number | null;
  /** How far the rider was behind the nearest member ahead as they finished, metres. */
  readonly finishBehindM: number | null;
}

/** Where every member of the line is, the rider included. */
function membersOf(group: GroupNow, rider: MemberView): ReadonlyMap<string, number> {
  const at = new Map<string, number>([[GROUP_RIDE_RIDER_ID, rider.distanceM]]);
  for (const [id, bot] of Object.entries(group.state.bots)) at.set(id, bot.distanceM);
  return at;
}

/**
 * How far the rider is behind the group: the nearest bot ahead of them, the
 * sweep not counted while it is back with them, metres of open road between
 * the wheels (#3633); 0 with none ahead, or with its wheel overlapped. A
 * sweep that sits on a dropped rider is a wheel to take, not the group.
 */
function behindOf(group: GroupNow, rider: MemberView): number {
  const riderM = rider.distanceM;
  const { sweep } = group.state.noDrop;
  let nearest = Number.POSITIVE_INFINITY;
  for (const [id, bot] of Object.entries(group.state.bots)) {
    if (id !== sweep && bot.distanceM > riderM) nearest = Math.min(nearest, bot.distanceM - riderM);
  }
  return nearest === Number.POSITIVE_INFINITY ? 0 : Math.max(0, groupWheelGapM(nearest, 0));
}

/** The widest gap between neighbours of the line as it is ordered, front first; metres of open road (#3633). */
function widestGapOf(group: GroupNow, rider: MemberView): number {
  const at = membersOf(group, rider);
  const { order } = group.state.rotation;
  let widest = 0;
  for (let seat = 1; seat < order.length; seat += 1) {
    const ahead = at.get(order[seat - 1] as string) as number;
    const here = at.get(order[seat] as string) as number;
    widest = Math.max(widest, groupWheelGapM(ahead, here));
  }
  return widest;
}

/**
 * Where each bot is drawn, read from the frame's own drawing
 * (`ride-group.ts` §`groupRideDrawing`) at the newest tick: its place along
 * the road, the pack layout's shift included, and across it.
 */
function drawnOf(session: GroupRideSession): ReadonlyMap<string, DrawnMember> {
  const { raceBots } = groupRideDrawing(session, session.rider.distanceM, 0);
  const drawn = new Map<string, DrawnMember>();
  // `groupRideDrawing` draws the bots in `botIds`' order, a bot the rules no longer have left out.
  const ids = session.botIds.filter((id) => session.state.bots[id] !== undefined);
  raceBots.forEach((bot, at) => {
    drawn.set(ids[at] as string, {
      alongM: bot.distanceMetres,
      lateralM: bot.lateralMetres,
      speedMps: bot.speedMetresPerSecond,
    });
  });
  return drawn;
}

/** How far ahead of the rider each bot of the line's order is drawn, metres: under 0 behind them. */
function lineDrawnAhead(session: GroupRideSession, group: GroupNow): readonly number[] {
  return session.state.rotation.order
    .filter((id) => id !== GROUP_RIDE_RIDER_ID)
    .map((id) => (group.drawn.get(id)?.alongM ?? Number.NaN) - session.rider.distanceM)
    .filter((by) => !Number.isNaN(by));
}

/** The rider's place on the screen: one more than the bots drawn ahead of them. */
export function drawnPlaceOf(group: GroupNow, rider: MemberView): number {
  let ahead = 0;
  for (const each of group.drawn.values()) if (each.alongM > rider.distanceM) ahead += 1;
  return ahead + 1;
}

/** The group as a scripted rider reads it, from the session as its last step left it. */
export function groupOf(session: GroupRideSession): GroupNow {
  return {
    state: session.state,
    road: session.road,
    role: session.role,
    riderDraft: session.riderDraft,
    groupSpeedMps: session.groupSpeedMps,
    drawn: drawnOf(session),
    riderLateralM: session.riderSteer.offset,
    strip: groupRideStrip(session, true),
    cue: session.cue,
  };
}

/** What a ride is: who, where, and on which seed. */
export interface RideAsked {
  readonly rider: ScriptedRider;
  readonly course: HarnessCourse;
  readonly seed?: number;
  readonly targetKmh?: number;
  /** How many bots; absent, {@link HARNESS_BOTS}. */
  readonly bots?: number;
  /** The kind of group ride (`drop.ts`); absent, the default, as the game's chooser starts it. */
  readonly kind?: GroupRideKind;
}

/** A ride under way: what {@link rideOn} carries from one part of it to the next. */
export interface RideInProgress {
  readonly asked: RideAsked;
  readonly seed: number;
  readonly targetKmh: number;
  readonly bots: number;
  readonly total: number;
  readonly mostTicks: number;
  readonly lineOrder: readonly string[];
  step: number;
  session: GroupRideSession;
  rider: MemberView;
  readonly own: ReturnType<typeof groupRidePhysics>;
  readonly windows: WindowSample[];
  readonly roles: RoleChange[];
  readonly cues: { kind: CueKind; seconds: number }[];
  presses: number;
  pressing: boolean;
  /** When the change of the latest press began, seconds, while it runs. */
  changeFrom: number | null;
  readonly changeSeconds: number[];
  passesThrough: number;
  groupFinishSeconds: number | null;
  riderFinishSeconds: number | null;
  finishBehindM: number | null;
}

/**
 * `asked`'s ride, set up and not yet ridden.
 *
 * @throws {Error} where the chooser's plan refuses the ride.
 */
export function startRide(asked: RideAsked): RideInProgress {
  const seed = asked.seed ?? HARNESS_SEED;
  const targetKmh = asked.targetKmh ?? HARNESS_TARGET_KMH;
  const bots = asked.bots ?? HARNESS_BOTS;
  const { profile } = asked.course;
  const total: number = profile.totalDistance;
  const targetSpeed = targetKmh / 3.6;
  const session = startGroupRideSession({
    choice: {
      targetSpeed,
      bots,
      // #3420: the kind asked, as the game's chooser names it; absent, no-drop.
      ...(asked.kind === undefined ? {} : { kind: asked.kind }),
    },
    profile,
    riderDistance: 0,
    riderSpeed: targetSpeed,
    seed,
  });
  if (session === undefined) throw new Error('the plan refused the ride');
  return {
    asked,
    seed,
    targetKmh,
    bots,
    total,
    mostTicks: Math.ceil((MOST_PLAN_TIMES * total) / targetSpeed / HARNESS_TICK_SECONDS),
    lineOrder: session.state.rotation.order,
    step: 0,
    session,
    rider: session.rider,
    own: groupRidePhysics(RIDER_MASS_KILOGRAMS),
    windows: [],
    roles: [{ seconds: 0, role: session.role }],
    cues: [],
    presses: 0,
    pressing: false,
    changeFrom: null,
    changeSeconds: [],
    passesThrough: 0,
    groupFinishSeconds: null,
    riderFinishSeconds: null,
    finishBehindM: null,
  };
}

/** The roles in which the line is meant to come past the rider: they are making way, or off it behind. */
const PASSED_ROLES: readonly RiderRole[] = ['drifting-back', 'latching', 'gapped', 'off-the-back'];

/**
 * Whether no bot may pass the rider (#3502): in the line, on their own pull
 * before its time is up, or counted `off-the-front`. A bot through them there
 * is one riding through their place (the owner's "as soon as I got to the
 * front, others were passing me"), or the bot that pulled off latching onto
 * them (#3498, ADR 0101 Q11). Aside, off the line behind, or once their
 * pull's time is up, the line is meant to come past, and so is the front
 * that comes through a rider who overstayed (#3499): `rideOn` leaves it out.
 */
function holdsTheirPlace(session: GroupRideSession): boolean {
  if (PASSED_ROLES.includes(session.role)) return false;
  const { pull } = session.state.rotation;
  return !(
    session.role === 'on-front' &&
    pull !== null &&
    pull.by === GROUP_RIDE_RIDER_ID &&
    session.state.atMs >= pull.endsAtMs
  );
}

/** How many bots went from behind `riderBefore` to ahead of `riderNow`, in `before` and `now`. */
function passed(
  before: ReadonlyMap<string, number>,
  now: ReadonlyMap<string, number>,
  riderBefore: number,
  riderNow: number,
  through: string | null,
): number {
  let count = 0;
  for (const [id, at] of now) {
    if (id === through) continue;
    const was = before.get(id);
    if (was !== undefined && was <= riderBefore && at > riderNow) count += 1;
  }
  return count;
}

/** Each bot's odometer, and each bot's drawn place along the road. */
function alongOf(session: GroupRideSession): {
  readonly road: ReadonlyMap<string, number>;
  readonly screen: ReadonlyMap<string, number>;
} {
  const road = new Map<string, number>();
  const screen = new Map<string, number>();
  for (const [id, each] of drawnOf(session)) {
    road.set(id, session.state.bots[id]?.distanceM ?? each.alongM);
    screen.set(id, each.alongM);
  }
  return { road, screen };
}

/**
 * `ride` on to `untilSeconds` of ride time, or to its finish or its cut.
 * Returns whether the ride is over.
 */
export function rideOn(ride: RideInProgress, untilSeconds: number): boolean {
  const { total, own } = ride;
  const { profile } = ride.asked.course;
  while (ride.step < ride.mostTicks && ride.riderFinishSeconds === null) {
    const seconds = ride.step * HARNESS_TICK_SECONDS;
    if (seconds >= untilSeconds) return false;
    ride.step += 1;
    let { session, rider } = ride;
    const group = groupOf(session);
    const grade: number = gradeAt(profile, Math.min(rider.distanceM, total));
    const action = riderAction(ride.asked.rider, { seconds, group, rider, grade, own });
    // A press is taken only on the front, and a held one is one press, as `pressGroupPullOff` has it.
    const press = action.press && session.role === 'on-front';
    if (press && !ride.pressing) {
      ride.presses += 1;
      ride.changeFrom ??= seconds;
      session = pressGroupPullOff(session);
    }
    ride.pressing = press;
    // #3446: a rider who sits in does so from the first tick, as the HUD's button does.
    if (action.sitsIn === true) session = setGroupSitIn(session, true);
    const watts = Math.min(RIDER_MOST_WATTS, Math.max(0, action.wanted));

    // The rider, through the same physics at their own mass and the last tick's draft.
    const rolled = own.advance(rider, watts, grade, HARNESS_TICK_SECONDS, session.riderDraft);
    // The script's brake (`riders.ts`): the watts under zero, taken off as speed.
    const speedMps =
      action.brakes && action.wanted < 0 && rider.speedMps > 0
        ? Math.max(
            0,
            rolled.speedMps +
              (action.wanted / (RIDER_MASS_KILOGRAMS * rider.speedMps)) * HARNESS_TICK_SECONDS,
          )
        : rolled.speedMps;
    const riderBefore = rider;
    rider = { distanceM: rolled.distanceM, speedMps };
    const alongBefore = alongOf(session);
    const holding = holdsTheirPlace(session);
    const cueBefore = session.cue;
    session = stepGroupRideSession(session, {
      ticks: 1,
      rider,
      riderStopped: action.stopped,
      powerWatts: watts,
      thresholdWatts: null,
    });
    ride.session = session;
    ride.rider = rider;
    const atSeconds = session.state.atMs / 1_000;
    if (session.cue !== undefined && session.cue !== cueBefore) {
      ride.cues.push({ kind: session.cue.kind, seconds: session.cue.atSeconds });
    }
    if (session.role !== (ride.roles.at(-1) as RoleChange).role) {
      ride.roles.push({ seconds: atSeconds, role: session.role });
    }
    // A bot through the rider in their place: on the road the rules ride, or on the screen.
    if (holding && holdsTheirPlace(session)) {
      const alongNow = alongOf(session);
      // The front coming through a rider on the seat behind it is the rotation's (#3499), not a pass.
      const { order } = session.state.rotation;
      const through = order[1] === GROUP_RIDE_RIDER_ID ? (order[0] as string) : null;
      ride.passesThrough += Math.max(
        passed(alongBefore.road, alongNow.road, riderBefore.distanceM, rider.distanceM, through),
        passed(
          alongBefore.screen,
          alongNow.screen,
          riderBefore.distanceM,
          rider.distanceM,
          through,
        ),
      );
    }
    if (ride.changeFrom !== null && session.phase === 'steady' && session.role !== 'on-front') {
      ride.changeSeconds.push(atSeconds - ride.changeFrom);
      ride.changeFrom = null;
    }

    const now = groupOf(session);
    if (session.state.atMs % 1_000 === 0) {
      const { order } = session.state.rotation;
      const ahead = lineDrawnAhead(session, now).filter((by) => by > 0);
      const inLane = Math.abs(session.riderSteer.offset - LINE_LATERAL_METRES) < 1e-6;
      ride.windows.push({
        seconds: atSeconds,
        phase: session.phase,
        role: session.role,
        front: order[0] as string,
        second: order[1] ?? null,
        widestGapM: widestGapOf(now, rider),
        behindM: behindOf(now, rider),
        groupSpeedMps: session.groupSpeedMps,
        shownPlace: now.strip.place,
        drawnPlace: drawnPlaceOf(now, rider),
        lineSpeedMps:
          session.state.bots[order.find((id) => id !== GROUP_RIDE_RIDER_ID) ?? '']?.speedMps ??
          session.groupSpeedMps,
        pullBehind: now.strip.pullLeftSeconds !== undefined && ahead.length > 0,
        exposedOnWheel:
          inLane &&
          ahead.some(
            (by) => by - BIKE_LENGTH_METRES >= 0 && by - BIKE_LENGTH_METRES <= DRAWN_WHEEL_METRES,
          ) &&
          1 - session.riderDraft < SHELTER_LEAST_SHARE,
      });
    }
    if (ride.groupFinishSeconds === null && Math.max(...membersOf(now, rider).values()) >= total) {
      ride.groupFinishSeconds = atSeconds;
    }
    if (rider.distanceM >= total) {
      ride.riderFinishSeconds = atSeconds;
      ride.finishBehindM = behindOf(now, rider);
    }
  }
  return true;
}

/** What `ride` has kept so far, as a record. */
export function recordOf(ride: RideInProgress): RideRecord {
  const endSeconds = ride.session.state.atMs / 1_000;
  return {
    rider: ride.asked.rider,
    course: ride.asked.course.name,
    seed: ride.seed,
    targetKmh: ride.targetKmh,
    bots: ride.bots,
    courseMetres: ride.total,
    lineOrder: ride.lineOrder,
    windows: ride.windows,
    roles: ride.roles,
    cues: ride.cues,
    marks: ride.session.cues.marks,
    presses: ride.presses,
    changeSeconds:
      ride.changeFrom === null
        ? ride.changeSeconds
        : [...ride.changeSeconds, endSeconds - ride.changeFrom],
    passesThrough: ride.passesThrough,
    groupFinishSeconds: ride.groupFinishSeconds,
    riderFinishSeconds: ride.riderFinishSeconds,
    finishBehindM: ride.finishBehindM,
  };
}

/**
 * `asked.rider` ridden with the group over `asked.course` to the finish, or
 * for at most {@link MOST_PLAN_TIMES} the plan's time.
 *
 * @throws {Error} where the chooser's plan refuses the ride.
 */
export function rideScripted(asked: RideAsked): RideRecord {
  const ride = startRide(asked);
  rideOn(ride, Number.POSITIVE_INFINITY);
  return recordOf(ride);
}
