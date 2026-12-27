// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A solo lap race inside a game ride — #1906 (epic #1894, ADR 0060).
 *
 * `GameView` holds one {@link LapRaceRide} for a ride that runs a race, and
 * this module is the whole of what it does with one: {@link startLapRaceRide}
 * at the press, {@link stepLapRaceRide} on every simulation step that ran,
 * {@link lapRaceHeard} after the HUD's one region has spoken, and
 * {@link lapRaceDrawing} and {@link lapRaceHud} for the frame and the HUD. It
 * composes the model (`@onyourleft/domain` §`stepRace`, through
 * `@onyourleft/physics` §`stepBotRace` for the bots), the rider's inputs
 * (`race-input.ts`), the assisted setting (`assist.ts`), the drawing
 * (`in-view.ts`) and the HUD's sentences (`hud/lap-race-announce.ts`); what
 * each of those decides is still theirs.
 *
 * ## Nothing here reaches the trainer (ADR 0060 D-2)
 *
 * The rider's distance comes IN, from the simulation's own odometer, and is
 * the rider's **effort distance** (D-3.1): the ride's odometer less where it
 * stood at the line. Nothing goes back. An item moves the rider's
 * `raceOffset`, which only {@link lapRaceDrawing} reads, to draw the rider
 * there (D-3.3); the grade the trainer is sent is still read at the
 * simulation's odometer by `gradient.ts`, which this module cannot reach
 * (`lap-race-cannot-reach-trainer.test.ts`). `lap-race-wiring.test.tsx` rides
 * one power trace as an ordinary ride and as a race with items off and on,
 * and holds every grade written and its time equal.
 *
 * ## The rider gives and takes a draft (#2461, ADR 0067 D-3)
 *
 * With ADR 0066 D-6's switch on ({@link LapRaceRideStart.draft}), every racer
 * drafts on effort distance, the rider included: `stepBotRace` makes the one
 * `fieldDraftFactors` call for the field each tick, and the rider's `k` from
 * it is {@link LapRaceRide.riderDraft}. `GameView` rides the rider at that `k`
 * through the simulation's `draftWith`, a room's own call, so a draft reaches
 * the trainer only the way riding harder does (ADR 0066 D-7, ADR 0067 D-3.3):
 * the rider arrives at the next grade sooner. The `k` is read after the frame's
 * steps, so it rides the next frame's, as a room's prediction does. With the
 * switch off, no racer drafts and the race is the race before #2461 to the bit.
 * With the switch on and the rider's own *Draft* off for the ride (#2967,
 * {@link LapRaceRideStart.riderDrafts}), the field drafts as before, the bots
 * behind the rider included, and only the rider's `k` is held at 1.
 * `lap-race-wiring.test.tsx` holds a race with the switch on to an ordinary
 * ride ridden at the same `k`, step for step (D-3.6).
 *
 * ## The steps that ran, and only those
 *
 * As Delivery's round (`delivery/ride-round.ts` §"The steps that ran"): one
 * race tick per simulation step, {@link LAP_RACE_TICK_SECONDS} of race each,
 * so a paused ride steps nothing and the bots skip exactly the time the rider
 * skips. A frame that ran several steps shares the frame's distance between
 * them. The race's clock starts at nought at the line and moves 50 ms a tick.
 *
 * ## Ten seconds on the line first (#2546)
 *
 * A race does not start at the press. {@link LAP_RACE_COUNTDOWN_MS} of the
 * ride's own frames count down first ({@link countLapRaceDown}), the paused
 * ones not among them, and until they have `GameView` holds the rider on the
 * line (`simulation.ts` §`holdAt`) as a room holds its riders (#785), so no
 * step runs and nothing here is stepped: no bot moves, spends or decides, and
 * the race's clock is still nought at Go. The HUD and the region say it in a
 * room's words (`room-ride.ts` §`RACE_TEXT`, §`countdownRace`). The trainer is
 * sent the line's grade throughout, which is what an ordinary ride standing
 * still on the line is sent.
 *
 * ## The race ends at the line, and the ride goes on
 *
 * The rider's finish is the model's (`race.ts` §`settle`), said once
 * (`lap-race-announce.ts`). The race keeps stepping after it, so the bots
 * still riding finish too and the standings fill in, and the ride records on
 * until the rider ends it. A ride ended first just drops the race: nothing of
 * it is kept (ADR 0060 D-12.2: no history of item events or positions against
 * bots is stored), so there is nothing to settle and nothing to wait for.
 *
 * ## The seed
 *
 * Drawn once at the press from the platform's cryptographic source, handed
 * to the race and to the bots' decisions, and never stored, as Delivery's
 * (`delivery/targets.ts` §`drawRoundSeed`), restated here because the lap
 * race reaches none of Delivery's modules. ⚠️ **Except a race with AI bots**
 * (#2710, ADR 0071 D-4.4): its seed, decision log, bot-code version and the
 * rider's input at every tick are kept with the ride (`model-race.ts`,
 * {@link lapRaceRideFact}), so it replays under the version it was ridden with.
 *
 * ## The bots ride the road from the line (#2800)
 *
 * A bot's odometer is its effort distance, nought at the line, and the race
 * draws it at {@link LapRaceRide.startAlong} plus that. So its course carries
 * the line (`physics` §`BotCourse.lineMetres`, where the rider stood at the
 * press, wrapped onto the lap), and every grade a bot reads is read from
 * there: the grade under it, the grade ahead its tactics and the model are
 * shown (`model-race.ts` §`modelTacticsRaceOf`), and the road under the
 * rider as a wheel. A race started anywhere but the route's 0 has its bots on
 * the hills the rider sees them on. `ride-race.test.ts` holds each bot's felt
 * grade to the grade where it is drawn on a race started at 300 m.
 *
 * ## The bots ride still air
 *
 * A bot's course is the rider's road and air ({@link LapRaceRideStart.conditions}),
 * but never the rider's chosen wind: `simulation.ts` resolves that per step at
 * each rider's heading, privately, for its one pacer. A race on a windy ride
 * has the rider in the wind and the bots out of it. Stated, not fixed.
 */

import {
  botFieldPaces,
  botFieldPersonalities,
  botFieldSkills,
  createItemRace,
  distanceOnRoute,
  modelFieldPaces,
  racePosition,
  raceCourse,
  seconds,
  type BotPace,
  type BotPersonality,
  type BotSkill,
  type ItemRaceState,
  type LapRaceModelRecord,
  type RouteProfile,
} from '@onyourleft/domain';
import {
  lapRaceBot,
  lapRaceBotMassKilograms,
  stepBotRace,
  type LapRaceBot,
  type LapRaceBotConditions,
} from '@onyourleft/physics';

import type { PreferenceStorage } from '../hud/announce-preference';
import type { AnnouncementEvent, AnnouncementKind } from '../hud/announce';
import {
  lapRaceEvents,
  lapRaceOwedAtStart,
  lapRaceSpoken,
  oweRaceTick,
  type LapRaceOwed,
} from '../hud/lap-race-announce';
import { botName, riderEntry, type LapRaceEntrant, type LapRaceHud } from '../hud/lap-race-hud';
import { LANE_OFFSETS_METRES, sidewaysSpeedOf, type SteerIntent } from '../lanes';
import type { LapRaceInView, RaceHitLook } from '../port';
import { botSkinFor, seededRiderBody } from '../rider-body';
import type { RaceBotInput } from '../scene';

import { assistedBotTier, assistedRaceSetup, assistedTick } from './assist';
import { LAP_RACE_ASSIST_PARTS, readLapRaceAssist, type LapRaceAssist } from './assist-preference';
import { AI_BOTS_RACE_TEXT, LAP_RACE_MOST_BOTS, type LapRaceChoice } from './choice';
import { hitLook, laneLateral, lapRaceInView } from './in-view';
import {
  answerLapRaceModel,
  applyLapRaceModel,
  askLapRaceModel,
  lapRaceModelFact,
  noteLapRaceModelTick,
  startedLapRaceModel,
  startLapRaceModel,
  type LapRaceModel,
  type LapRaceModelAsk,
  type ModelTacticsReply,
} from './model-race';
import {
  drawnLateral,
  drawnShift,
  drawnSway,
  gridPackLayout,
  stepPackLayout,
  type PackLayout,
  type PackRacer,
} from './pack-layout';
import {
  askLane,
  askToUseItem,
  riderTick,
  startRiderInput,
  stepRiderInput,
  type RiderRaceInput,
} from './race-input';

/** The race's length of one tick: the simulation's step, `simulation.ts` §`SIMULATION_STEP_SECONDS`. */
export const LAP_RACE_TICK_SECONDS = 0.05;

/**
 * How long a solo race counts down on its line before Go — #2546, the owner's
 * request of 2026-11-12: ten seconds, a room's own default
 * (`apps/instance` §`DEFAULT_COUNTDOWN_MS`), so the two start alike.
 */
export const LAP_RACE_COUNTDOWN_MS = 10_000;

/** The rider's id in the race. Never shown: the HUD names the rider's own line itself. */
export const LAP_RACE_RIDER_ID = 'rider';

/** A lap race being ridden, in memory for the ride only. */
export interface LapRaceRide {
  readonly race: ItemRaceState;
  readonly bots: readonly LapRaceBot[];
  /** The race's one seed, for the bots' decisions. Never stored. */
  readonly seed: number;
  readonly assist: LapRaceAssist;
  /** The rider's lane and item use since the last tick (`race-input.ts`). */
  readonly input: RiderRaceInput;
  /** The ride's odometer at the line: race distance nought. */
  readonly startAlong: number;
  /** The rider's odometer after the last tick, metres. */
  readonly along: number;
  readonly conditions: LapRaceBotConditions;
  /** Each bot's name in the standings, by id. */
  readonly names: Readonly<Record<string, string>>;
  /** What is still to be said about the race (`hud/lap-race-announce.ts`). */
  readonly owed: LapRaceOwed;
  /** Whether every racer drafts, the rider included: ADR 0066 D-6's switch at the press (D-3.4). */
  readonly draft: boolean;
  /** The rider's mass, kilograms, for the W/kg the bots read of them (#2463); absent, they read none. */
  readonly riderMassKilograms: number | undefined;
  /**
   * The rider's draft multiplier `k` on the last tick, from the field's one
   * `fieldDraftFactors` call (#2461): `1` alone, before the first tick, and
   * always with {@link draft} off or {@link riderDrafts} off. The simulation
   * rides the rider at it.
   */
  readonly riderDraft: number;
  /**
   * Whether the rider takes the draft the field gives them (#2967): the
   * rider's *Draft* in *Your ride*. Off, {@link riderDraft} stays 1 and the
   * field drafts as {@link draft} says, the bots among themselves and behind
   * the rider.
   */
  readonly riderDrafts: boolean;
  /**
   * Where the drawing lays the field out (#2544, `pack-layout.ts`): each bot's
   * row, a bike length a row, and its place across its lane, stepped with the
   * race. Drawing only: the race never reads it.
   */
  readonly pack: PackLayout;
  /**
   * How fast each bot's race offset moved over the last tick, metres a second,
   * by id (#2665): what an item's effect, or the drift back, is moving it at.
   * Drawing only: a frame between two ticks draws a bot back along its effort
   * speed and this, so a bot an item moves is drawn moving smoothly, never a
   * tick's worth of offset at a time. Absent before the first tick: nought.
   */
  readonly offsetRates: ReadonlyMap<string, number>;
  /**
   * Where the rider was steered across the road a tick before, metres
   * (#2665): a frame between two ticks draws the rider between there and
   * where they are now, as it draws the bots, so the rider and a bot moving
   * across beside them are drawn on the same frames.
   */
  readonly steeredBefore: number;
  /**
   * How much of the countdown is left, ms of the ride's unpaused frames: the
   * rider is held on the line until it is nought (#2546). @see countLapRaceDown
   */
  readonly countdownLeftMs: number;
  /**
   * The AI side of a race the rider chose to ride with AI bots (#2710, ADR
   * 0071): its decision log and the rider's own input, or `undefined` for a
   * seeded race, which is the race before #2710 to the bit (D-1.4).
   * @see model-race.ts
   */
  readonly model: LapRaceModel | undefined;
}

/** What a race needs at the press. */
export interface LapRaceRideStart {
  readonly choice: LapRaceChoice;
  readonly profile: RouteProfile;
  /** The road and the air the bots ride: the rider's own, without their mass or their wind. */
  readonly conditions: LapRaceBotConditions;
  /** The rider's odometer at the press, metres: the line. */
  readonly riderDistance: number;
  /** The racing line's offset at the press (`racing-line.ts` §`lineOffsetAt`): steering starts there. */
  readonly lineOffset: number;
  /** The device's storage, for the assisted setting (`assist-preference.ts`). */
  readonly storage: PreferenceStorage | undefined;
  /**
   * Whether the race drafts, every racer and the rider alike: ADR 0066 D-6's
   * switch (`solo-draft-preference.ts`), which ADR 0067 D-3.4 extends to the
   * lap race. Absent, no racer drafts.
   */
  readonly draft?: boolean | undefined;
  /**
   * Whether the rider takes the draft the field gives them (#2967,
   * `rider-draft-preference.ts`). Absent, they do, as every racer does under
   * {@link draft}. Off, the rider is ridden at `k = 1` and nothing else in the
   * race changes.
   */
  readonly riderDrafts?: boolean | undefined;
  /**
   * The rider's mass, kilograms: the bots read the rider's power as W/kg
   * (#2463, ADR 0067 D-0), as the standings show it. Absent, they read none.
   */
  readonly riderMassKilograms?: number | undefined;
  /**
   * Whether the rider chose AI bots and consented (#2710, ADR 0071 D-1): the
   * race then keeps a decision log, and the bots ride the moves in it. Absent,
   * a seeded race.
   */
  readonly model?: boolean | undefined;
  /**
   * #3153: the race's seed, set by capture mode alone (`capture-scene.ts`,
   * which only the capture tool's build reads), so a scene deals the same
   * field twice. Absent — every rider's race — it is drawn at the press.
   */
  readonly seed?: number | undefined;
}

/**
 * The course a race's bots ride: the rider's road and air, as `simulation.ts`
 * §`botCourseFor` builds its one pacer's — never the rider's mass (the bots
 * ride at their own 75 kg, ADR 0028 D-3) and never a headwind (see the header).
 */
export function lapRaceBotConditions(
  profile: RouteProfile,
  air: {
    readonly airDensityKilogramsPerCubicMetre: number;
    readonly coefficients?: LapRaceBotConditions['coefficients'];
    readonly integrationStepSeconds?: number | undefined;
  },
): LapRaceBotConditions {
  return {
    profile,
    airDensityKilogramsPerCubicMetre: air.airDensityKilogramsPerCubicMetre,
    ...(air.coefficients === undefined ? {} : { coefficients: air.coefficients }),
    ...(air.integrationStepSeconds === undefined
      ? {}
      : { integrationStepSeconds: air.integrationStepSeconds }),
  };
}

/**
 * Whether any part of the assisted race setting is on, on this device — what
 * the stage chooser says beside the race (#1907). Read here, among the lap
 * race's own modules, because nothing else may read the setting (#1905's
 * `assist-preference-readers.test.ts`).
 */
export function lapRaceAssisted(storage: PreferenceStorage | undefined): boolean {
  const assist = readLapRaceAssist(storage);
  return LAP_RACE_ASSIST_PARTS.some((part) => assist[part]);
}

/** The race's seed, from the platform's cryptographic random source: one draw, at the press. */
function drawRaceSeed(): number {
  const drawn = new Uint32Array(1);
  crypto.getRandomValues(drawn);
  return drawn[0] as number;
}

/**
 * Whether a choice is one {@link startLapRaceRide} can race: a whole number of
 * bots, 1 to {@link LAP_RACE_MOST_BOTS}, and a whole number of laps, at least
 * one (`@onyourleft/domain` §`raceCourse`). Asked before a ride's first side
 * effect, so a choice that cannot be raced rides an ordinary ride rather than
 * throwing once the ride has begun.
 */
export function lapRaceChoiceRaceable(choice: LapRaceChoice): boolean {
  return (
    Number.isInteger(choice.bots) &&
    choice.bots >= 1 &&
    choice.bots <= LAP_RACE_MOST_BOTS &&
    Number.isInteger(choice.laps) &&
    choice.laps >= 1
  );
}

/**
 * Start the race the rider chose, on the line, at the press: or `undefined`
 * on a route that is not a loop, which has no lap to race (ADR 0060 D-11.1).
 *
 * @throws {RangeError} for a field that is not 1 to {@link LAP_RACE_MOST_BOTS}
 * bots, naming the constraint and never the value; and through
 * `@onyourleft/domain` §`raceCourse` for laps that cannot be raced.
 */
export function startLapRaceRide(input: LapRaceRideStart): LapRaceRide | undefined {
  const { choice, profile } = input;
  if (!profile.loop) return undefined;
  if (!Number.isInteger(choice.bots) || choice.bots < 1 || choice.bots > LAP_RACE_MOST_BOTS) {
    throw new RangeError(
      `a lap race has a whole number of bots, 1 to ${String(LAP_RACE_MOST_BOTS)}`,
    );
  }
  const course = raceCourse(profile.totalDistance, choice.laps);
  const assist = readLapRaceAssist(input.storage);
  const seed = input.seed ?? drawRaceSeed();
  const tier = assistedBotTier(assist, choice.tier);
  const ids = Array.from({ length: choice.bots }, (_, index) => `bot-${String(index + 1)}`);
  const personalities = botFieldPersonalities(seed, ids.length);
  // #2463, ADR 0067 D-7: each bot its tactics skill from the race's seed, so a
  // field misjudges the race by different amounts, and is never all of one.
  const skills = botFieldSkills(seed, ids.length);
  // #2455: each bot its own ability and pacing style, from the race's seed,
  // so the field spreads into a race rather than riding as one. #2759, ADR
  // 0076: in a race with AI bots, each its racing style's pace and a body to
  // match, with a spread of strength whose middle is the tier.
  const paces =
    input.model === true ? modelFieldPaces(seed, ids.length) : botFieldPaces(seed, ids.length);
  const race = createItemRace(
    assistedRaceSetup(
      assist,
      {
        course,
        seed,
        itemsOn: choice.itemsOn,
        racerIds: [LAP_RACE_RIDER_ID, ...ids],
        startMs: 0,
      },
      LAP_RACE_RIDER_ID,
    ),
  );
  // A mixed field: the three personalities, the three skills and the five
  // pacing styles (each its archetype, #2459) in turn, and an ability each,
  // from the race's seed.
  const bots = ids.map((id, index) => {
    const bot = lapRaceBot(
      id,
      tier,
      {
        personality: personalities[index] as BotPersonality,
        skill: skills[index] as BotSkill,
      },
      paces[index],
    );
    // #2665: the field rolls off its grid in the lanes it stands in, each bot
    // holding its lane for a dwell from Go as if it had just moved into it, so
    // nobody crosses the grid's rows, or the rider's line, while it gets going.
    return { ...bot, memory: { ...bot.memory, laneSinceMs: race.atMs } };
  });
  const riderInput = startRiderInput(input.lineOffset);
  return {
    race,
    bots,
    seed,
    assist,
    input: riderInput,
    startAlong: input.riderDistance,
    along: input.riderDistance,
    // #2800: the bots ride the road from the line, where the rider stands at
    // the press, so the grade each feels is the grade where it is drawn.
    conditions: {
      ...input.conditions,
      lineMetres: distanceOnRoute(input.conditions.profile, input.riderDistance),
    },
    names: Object.fromEntries(
      ids.map((id, index) => [id, botName((paces[index] as BotPace).style, index + 1)]),
    ),
    owed: lapRaceOwedAtStart(race, LAP_RACE_RIDER_ID),
    draft: input.draft === true,
    riderMassKilograms: input.riderMassKilograms,
    riderDraft: 1,
    riderDrafts: input.riderDrafts !== false,
    // The owner's ruling of 2026-11-13 on #2544: the pack forms on the line.
    // Every bot stands in its place on the grid through the countdown, so the
    // field rolls off together at Go (`pack-layout.ts` §"On the grid").
    pack: gridPackLayout(packField(race, bots, riderInput, 0, NO_RATES), LAP_RACE_RIDER_ID),
    offsetRates: NO_RATES,
    steeredBefore: riderInput.steer.offset,
    countdownLeftMs: LAP_RACE_COUNTDOWN_MS,
    model: input.model === true ? startLapRaceModel() : undefined,
  };
}

/** No race offset moving: before the first tick. */
const NO_RATES: ReadonlyMap<string, number> = new Map();

/**
 * How fast a bot's race place moves, metres a second: its effort speed, and
 * the rate its race offset moved at over the last tick (#2665).
 */
function drawnSpeed(bot: LapRaceBot, offsetRates: ReadonlyMap<string, number>): number {
  return (bot.ride.speed as number) + (offsetRates.get(bot.id) ?? 0);
}

/**
 * The field as the pack layout reads it (#2544): every racer's race place and
 * lane, the rider where they steered, and each bot's speed along the race,
 * its race offset's rate with it (#2665), and that rate alone (#2636).
 */
function packField(
  race: ItemRaceState,
  bots: readonly LapRaceBot[],
  input: RiderRaceInput,
  riderSpeed: number,
  offsetRates: ReadonlyMap<string, number>,
  steeredBefore: number = input.steer.offset,
  raceBefore?: ItemRaceState,
): PackRacer[] {
  const speeds = new Map(bots.map((bot) => [bot.id, drawnSpeed(bot, offsetRates)]));
  speeds.set(LAP_RACE_RIDER_ID, riderSpeed);
  const before = new Map(
    (raceBefore?.racers ?? []).map((entry) => [entry.racer.id, racePosition(entry.racer)]),
  );
  return race.racers.map((entry) => ({
    id: entry.racer.id,
    along: racePosition(entry.racer),
    // #2665: how far it truly went over the tick.
    ...(before.has(entry.racer.id) ? { alongBefore: before.get(entry.racer.id) } : {}),
    lateral: entry.racer.id === LAP_RACE_RIDER_ID ? input.steer.offset : laneLateral(entry.lane),
    speed: speeds.get(entry.racer.id) ?? 0,
    // #2636: an item's push, which a bot's row step counts toward its own.
    ...(offsetRates.has(entry.racer.id) ? { offsetRate: offsetRates.get(entry.racer.id) } : {}),
    // #2665: where the rider is steering to, which the bots look to.
    ...(entry.racer.id === LAP_RACE_RIDER_ID
      ? { heading: LANE_OFFSETS_METRES[input.steer.lane], lateralBefore: steeredBefore }
      : {}),
  }));
}

/** Whether the race is still counting down on its line, so nothing of it may move (#2546). */
export function lapRaceCounting(ride: LapRaceRide): boolean {
  return ride.countdownLeftMs > 0;
}

/** One frame of a race's countdown. @see countLapRaceDown */
export interface LapRaceCountdownStep {
  readonly ride: LapRaceRide;
  /**
   * The instant the rider is held on the line until, on this frame: the
   * frame's own end while the race is still counting, the instant of Go on
   * the frame Go falls in, and `undefined` on every frame after it. `GameView`
   * hands it to `simulation.ts` §`holdAt`, so the wait is never ridden and the
   * first step after Go starts from the line at rest.
   */
  readonly heldToMs: number | undefined;
}

/**
 * Count the race down by one frame, `fromMs` to `toMs` on the ride's clock —
 * #2546. A frame is only ever run while the ride is riding (`GameView`'s loop
 * stops for a pause, and starts its frames afresh on resume), so a paused
 * countdown stays where it stopped and resumes from that second.
 *
 * Go is the frame the countdown reaches nought on, and the instant it does
 * is `fromMs` plus what was left: a frame that runs past it holds the rider
 * only to that instant, so the race's first step is a whole step after Go.
 */
export function countLapRaceDown(
  ride: LapRaceRide,
  fromMs: number,
  toMs: number,
): LapRaceCountdownStep {
  if (!lapRaceCounting(ride)) return { ride, heldToMs: undefined };
  const frameMs = Math.max(0, toMs - fromMs);
  if (frameMs < ride.countdownLeftMs) {
    return { ride: { ...ride, countdownLeftMs: ride.countdownLeftMs - frameMs }, heldToMs: toMs };
  }
  return { ride: { ...ride, countdownLeftMs: 0 }, heldToMs: fromMs + ride.countdownLeftMs };
}

/** The race after the rider asked for a lane change: taken by the next tick. */
export function askRaceLane(ride: LapRaceRide, intent: SteerIntent): LapRaceRide {
  const input = askLane(ride.input, intent);
  return input === ride.input ? ride : { ...ride, input };
}

/** The race after the rider asked to use their held item: taken by the next tick. */
export function askRaceItem(ride: LapRaceRide): LapRaceRide {
  const input = askToUseItem(ride.input);
  return input === ride.input ? ride : { ...ride, input };
}

/** One frame's simulation steps, as the ride hands them over. */
export interface LapRaceRideStep {
  /** How many simulation steps ran on this frame: `SimulationTick.steps`. Nought steps nothing. */
  readonly ticks: number;
  /** The rider's odometer after them, metres: the simulation's own. */
  readonly along: number;
  /**
   * The rider's power on this frame, watts, or absent with no live reading:
   * what the bots read of the rider as W/kg (#2463). Read only by the bots.
   */
  readonly riderWatts?: number | undefined;
}

/**
 * Run the frame's simulation steps through the race, one tick a step: the
 * rider's steering eased, their lane and any item use handed in (with the
 * assist's auto-use), the bots decided and ridden, and what changed for the
 * rider owed to the HUD's region.
 *
 * @throws {RangeError} for a count of ticks that is not a whole number of
 * nought or more; and through the model for anything it refuses.
 */
export function stepLapRaceRide(ride: LapRaceRide, step: LapRaceRideStep): LapRaceRide {
  const { ticks } = step;
  if (!Number.isInteger(ticks) || ticks < 0) {
    throw new RangeError('a lap race step runs a whole number of ticks, 0 or more');
  }
  if (ticks === 0) return ride;
  const from = ride.along;
  // Never backwards: a race runs on a solo ride, where no room corrects the rider.
  const to = Math.max(from, step.along);
  const riderWattsPerKilogram = wattsPerKilogramOf(ride, step.riderWatts);
  let { race, bots, input, owed, riderDraft, pack, offsetRates, steeredBefore, model } = ride;
  // The rider's speed on effort distance over the step, which the pack layout
  // reads to see a pass coming (#2544).
  const riderSpeed = (to - from) / (ticks * LAP_RACE_TICK_SECONDS);
  for (let tick = 1; tick <= ticks; tick += 1) {
    const at = from + ((to - from) * tick) / ticks;
    steeredBefore = input.steer.offset;
    input = stepRiderInput(input, LAP_RACE_TICK_SECONDS);
    const asked = riderTick(input, LAP_RACE_RIDER_ID);
    input = asked.next;
    const rider = assistedTick(ride.assist, race, LAP_RACE_RIDER_ID, {
      atMs: race.atMs,
      effortDistances: { [LAP_RACE_RIDER_ID]: at - ride.startAlong },
      lanes: asked.lanes,
      uses: asked.uses,
    });
    const before = race;
    // #2710: the moves in force handed to the bots whose window opens on this
    // tick, before the step rides them through their own tactics.
    const riding = model === undefined ? bots : applyLapRaceModel(model, race, bots, ride.seed);
    const stepped = stepBotRace(race, riding, {
      elapsed: seconds(LAP_RACE_TICK_SECONDS),
      conditions: ride.conditions,
      seed: ride.seed,
      draft: ride.draft,
      ...(riderWattsPerKilogram === undefined ? {} : { riderWattsPerKilogram }),
      rider: {
        effortDistances: rider.effortDistances,
        ...(rider.lanes === undefined ? {} : { lanes: rider.lanes }),
        ...(rider.uses === undefined ? {} : { uses: rider.uses }),
      },
    });
    race = stepped.race;
    bots = stepped.bots;
    // #2665: how fast each bot's race offset moved over the tick, for the drawing.
    const offsetsBefore = new Map(
      before.racers.map((entry) => [entry.racer.id, entry.racer.raceOffset]),
    );
    offsetRates = new Map(
      bots.map((bot) => {
        const now = race.racers.find((entry) => entry.racer.id === bot.id)?.racer.raceOffset ?? 0;
        return [bot.id, (now - (offsetsBefore.get(bot.id) ?? now)) / LAP_RACE_TICK_SECONDS];
      }),
    );
    if (model !== undefined) {
      model = noteLapRaceModelTick(model, race, bots, {
        effortDistance: at - ride.startAlong,
        wattsPerKilogram: riderWattsPerKilogram ?? null,
        lane: asked.lanes[LAP_RACE_RIDER_ID] ?? 0,
        used: (rider.uses ?? []).includes(LAP_RACE_RIDER_ID),
      });
    }
    // #2461: the rider's `k` from the same call that drafted the bots, and
    // #2967: 1 when the rider chose no draft, the bots' draft untouched.
    riderDraft = ride.riderDrafts ? (stepped.draft?.[LAP_RACE_RIDER_ID] ?? 1) : 1;
    // #2544: the field laid out for the drawing, a tick on, the rider where
    // they steered.
    pack = stepPackLayout(
      packField(race, bots, input, riderSpeed, offsetRates, steeredBefore, before),
      LAP_RACE_RIDER_ID,
      pack,
      LAP_RACE_TICK_SECONDS,
      // #2516: a bot a lap apart is drawn beside the rider, so it is kept clear there.
      race.course.lapLengthMetres,
    );
    owed = oweRaceTick(
      owed,
      before,
      race,
      LAP_RACE_RIDER_ID,
      (rider.uses ?? []).includes(LAP_RACE_RIDER_ID),
    );
  }
  return {
    ...ride,
    race,
    bots,
    input,
    owed,
    riderDraft,
    pack,
    offsetRates,
    steeredBefore,
    model,
    along: to,
  };
}

/**
 * The rider's power as the bots read it, W/kg, or `undefined` with none. A
 * mass that is not above 0 would turn the watts into Infinity or NaN for the
 * bots to read, so they read no W/kg then: the boundary of an optional field,
 * not a case the rider's own mass reaches.
 */
function wattsPerKilogramOf(ride: LapRaceRide, riderWatts: number | undefined): number | undefined {
  const mass = ride.riderMassKilograms;
  return riderWatts === undefined || mass === undefined || !(mass > 0)
    ? undefined
    : riderWatts / mass;
}

/** What {@link askLapRaceRide} hands `GameView`: the race, and the race state to send with its ask. */
export interface LapRaceRideAsking {
  readonly ride: LapRaceRide;
  readonly send: ReturnType<typeof askLapRaceModel>['send'];
}

/**
 * Between frames, for a race with AI bots (#2710): give up a call out too
 * long, and the race state to ask about when an ask is due. Nothing for a
 * seeded race. `GameView` sends it through the tactics port and hands the
 * reply to {@link answerLapRaceRide}; the race never waits for it (D-4.5).
 */
export function askLapRaceRide(ride: LapRaceRide, riderWatts?: number): LapRaceRideAsking {
  if (ride.model === undefined) return { ride, send: undefined };
  const asking = askLapRaceModel(
    ride.model,
    ride.race,
    ride.bots,
    ride.conditions,
    ride.seed,
    ride.draft,
    // #3539: the rider's own Draft, so the bots read the draft the rider rides.
    ride.riderDrafts,
    wattsPerKilogramOf(ride, riderWatts) ?? null,
  );
  return {
    ride: asking.model === ride.model ? ride : { ...ride, model: asking.model },
    send: asking.send,
  };
}

/** The race once the reply to `ask` arrived, logged at the race's time now (#2710, D-4.2). */
export function answerLapRaceRide(
  ride: LapRaceRide,
  ask: LapRaceModelAsk,
  reply: ModelTacticsReply,
): LapRaceRide {
  if (ride.model === undefined) return ride;
  const model = answerLapRaceModel(ride.model, ride.race, ask, reply);
  return model === ride.model ? ride : { ...ride, model };
}

/** The race once the instance answered its start (#2710, D-6.3): refused, it rides seeded tactics. */
export function startedLapRaceRide(ride: LapRaceRide, reply: ModelTacticsReply): LapRaceRide {
  if (ride.model === undefined) return ride;
  const model = startedLapRaceModel(ride.model, reply);
  return model === ride.model ? ride : { ...ride, model };
}

/** What a race with AI bots keeps with the ride (#2710, D-4.4), or `undefined` for a seeded race. */
export function lapRaceRideFact(ride: LapRaceRide): LapRaceModelRecord | undefined {
  return ride.model === undefined ? undefined : lapRaceModelFact(ride.model, ride.seed, ride.bots);
}

/** What the race offers the HUD's one region at `now`, ride seconds: one event per kind owed. */
export function lapRaceSaid(ride: LapRaceRide, now: number): readonly AnnouncementEvent[] {
  return lapRaceEvents(ride.owed, now);
}

/** The race once the region has said `kind` at `now` (`undefined`: it said nothing). */
export function lapRaceHeard(
  ride: LapRaceRide,
  kind: AnnouncementKind | undefined,
  now: number,
): LapRaceRide {
  const owed = lapRaceSpoken(ride.owed, kind, now);
  return owed === ride.owed ? ride : { ...ride, owed };
}

/** What a frame of the race draws, beside the frame `scene.ts` builds. */
export interface LapRaceDrawing {
  /** Where to draw the rider: the drawn odometer moved by their race offset (D-3.3). */
  readonly riderDistance: number;
  /** Where the rider has steered across the road: `SceneInput.steeredLateral`. */
  readonly steeredLateral: number;
  /** How fast `lanes.ts` §`stepSteer` is moving them there, metres a second: what `SceneInput.steeredSway` is damped toward (#2456). */
  readonly steeringSpeed: number;
  readonly riderHit: RaceHitLook | undefined;
  readonly raceBots: readonly RaceBotInput[];
}

/**
 * Where the race draws its racers on a frame. `riderDistance` is the rider's
 * drawn odometer (`simulation.ts` §`drawnAt`, a step behind the newest), and
 * `behindSeconds` how far behind the newest step that is, so each bot is
 * drawn as far back along its own speed and its race offset's rate, and
 * across between its last two places (#2665), and the field moves together.
 *
 * ⚠️ **Never behind the ride's start** — #2546. A bot one tick off the line
 * from rest has covered less than a tick at its new speed, so drawn a whole
 * step back along that speed it is behind where it started, and at the start
 * of a ride that is a negative distance, which the scene refuses and the
 * frame dies on. Every race now starts from rest at Go after its countdown,
 * and a 60 Hz screen's first frame after Go usually runs one step.
 */
export function lapRaceDrawing(
  ride: LapRaceRide,
  riderDistance: number,
  behindSeconds: number,
  reducedMotion: boolean,
): LapRaceDrawing {
  const { race } = ride;
  const rider = riderEntry(race, LAP_RACE_RIDER_ID);
  const bots = new Map(ride.bots.map((bot) => [bot.id, bot]));
  // #2839: each bot's place in the field as it was made, which no standings
  // change moves — so a bot keeps one body for the whole race.
  const fieldOrder = new Map(ride.bots.map((bot, index) => [bot.id, index]));
  const raceBots: RaceBotInput[] = [];
  for (const entry of race.racers) {
    const bot = bots.get(entry.racer.id);
    if (bot === undefined) continue;
    const speed = bot.ride.speed as number;
    const hit = hitLook(entry.effects, race.atMs, reducedMotion);
    // #2544: its place in the pack, a bike length a row from the rider's and
    // beside the others in its lane, and on the grid from the press.
    const place = ride.pack.get(entry.racer.id);
    raceBots.push({
      id: bot.id,
      // Never behind the route's start, where a row behind a rider who pressed
      // at its very beginning would otherwise be drawn.
      distanceMetres: Math.max(
        0,
        ride.startAlong +
          racePosition(entry.racer) +
          (place === undefined ? 0 : drawnShift(place, behindSeconds, LAP_RACE_TICK_SECONDS)) -
          // #2665: back along its effort speed and its race offset's rate, so a
          // bot an item is moving is drawn moving smoothly between ticks.
          drawnSpeed(bot, ride.offsetRates) * behindSeconds,
      ),
      speedMetresPerSecond: speed,
      // #2665: between the tick before's place across and the newest's, as the
      // shift, so a move across is drawn on every frame.
      lateralMetres:
        place === undefined
          ? laneLateral(entry.lane)
          : drawnLateral(place, behindSeconds, LAP_RACE_TICK_SECONDS),
      swayMetresPerSecond:
        place === undefined ? 0 : drawnSway(place, behindSeconds, LAP_RACE_TICK_SECONDS),
      laidOut: place !== undefined,
      ...(hit === undefined ? {} : { hit }),
      // #2839: which rider it is drawn as, from the race's own seed and its
      // place in the field, so a replay draws the same field. Drawing only:
      // nothing a bot decides or rides reads it, so the bot-code version
      // (ADR 0071 D-4.4) is as it was.
      body: seededRiderBody(ride.seed, fieldOrder.get(bot.id) ?? 0),
      // #3214: and which skin tone, from its id alone, so a bot keeps its
      // face from race to race. Drawing only, as the body is.
      skin: botSkinFor(bot.id),
    });
  }
  return {
    riderDistance: riderDistance + rider.racer.raceOffset,
    // #2665: between the tick before's and the newest's, as the bots are.
    steeredLateral:
      ride.input.steer.offset +
      (ride.steeredBefore - ride.input.steer.offset) *
        Math.min(1, Math.max(0, behindSeconds / LAP_RACE_TICK_SECONDS)),
    steeringSpeed: sidewaysSpeedOf(ride.input.steer),
    riderHit: hitLook(rider.effects, race.atMs, reducedMotion),
    raceBots,
  };
}

/** A race with items off draws no pick-up point: there is nothing to pick up there. */
const NOTHING_TO_DRAW: LapRaceInView = Object.freeze({ pickUps: [], hazards: [] });

/**
 * The race's pick-ups and puddles on the frame's corridor: `port.ts`
 * §`SceneFrame.lapRace`. None with items off, whether the rider chose no
 * items or the assisted setting took them away: a marker on the road that
 * gives nothing would be a promise the race does not keep.
 */
export function lapRaceFrame(
  ride: LapRaceRide,
  corridor: Parameters<typeof lapRaceInView>[0]['corridor'],
): LapRaceInView {
  if (!ride.race.itemsOn) return NOTHING_TO_DRAW;
  return lapRaceInView({ corridor, race: ride.race, startAlong: ride.startAlong });
}

/**
 * The race as the HUD reads it: the standings' names and each bot's W/kg at
 * its own mass (never watts, ADR 0060 D-12.2): 75 kg in a seeded race, its
 * body's in a race with AI bots (#2759) — and the rider's.
 */
export function lapRaceHud(
  ride: LapRaceRide,
  rider: { readonly wattsPerKilogram: number | undefined; readonly speed: number },
): LapRaceHud {
  const entrants: Record<string, LapRaceEntrant> = {};
  for (const bot of ride.bots) {
    entrants[bot.id] = {
      name: ride.names[bot.id] ?? bot.id,
      // #2759: at its own mass, where it has a body (ADR 0076 D-2).
      wattsPerKilogram:
        bot.power > 0 ? (bot.power as number) / lapRaceBotMassKilograms(bot) : undefined,
    };
  }
  return {
    race: ride.race,
    riderId: LAP_RACE_RIDER_ID,
    entrants,
    riderWattsPerKilogram: rider.wattsPerKilogram,
    speedMetresPerSecond: rider.speed,
  };
}

/**
 * What the HUD's notice cell says of a race's AI bots (#2710), or `undefined`
 * for a seeded race: `choice.ts` §`AI_BOTS_RACE_TEXT`, that they are racing,
 * or that they are not available now (ADR 0071 D-6.3).
 */
export function lapRaceModelNote(ride: LapRaceRide): string | undefined {
  if (ride.model === undefined) return undefined;
  if (ride.model.unavailable === 'hosted_quota_used') return AI_BOTS_RACE_TEXT.minutesUsed;
  return ride.model.unavailable === undefined
    ? AI_BOTS_RACE_TEXT.racing
    : AI_BOTS_RACE_TEXT.unavailable;
}

/**
 * What the standings say of a race's AI bots — #2868: only that they are not
 * available now (ADR 0071 D-6.3), or `undefined`. That they are racing is
 * said on the pre-race screen (`StageChooser.tsx` §`AiBotsControl`) and in
 * the notice cell ({@link lapRaceModelNote}), so the two lines it took under
 * the standings' summary are the list's while the controls are drawn.
 */
export function lapRaceStandingsNote(ride: LapRaceRide): string | undefined {
  if (ride.model?.unavailable === undefined) return undefined;
  // #4004: the rider's monthly minutes on the project's hosted instance, said as such.
  return ride.model.unavailable === 'hosted_quota_used'
    ? AI_BOTS_RACE_TEXT.minutesUsed
    : AI_BOTS_RACE_TEXT.unavailable;
}
