// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Report age at the tick, and what a rider's distance from the instance does
 * to a race (#3751) — `report-age.ts` is the command, and spike 0047 is what
 * it measured.
 *
 * ## What it is
 *
 * The room core (`src/room/core/room.ts`) reads no clock: every call takes
 * the room's time as a parameter. So a race can be run on a **virtual clock**
 * with a network delay added per rider, on one machine and in milliseconds of
 * CPU, which is the second of the two methods #3751 allows. The room here is
 * the shipped one, unchanged. What is modelled is everything outside it:
 *
 * - **A rider** sends a report every `REPORT_INTERVAL_MS` at a phase of its
 *   own, drawn once a race from the seed (a real client's phase against the
 *   room's tick is arbitrary). Its clock counts from somewhere of its own, two
 *   to four hours from the room's, which `clock.ts` must remove.
 * - **The network** is half the rider's round trip each way, plus a jitter
 *   drawn per message. The jitter is kept under the report interval, so no
 *   report overtakes the one before it, as none does on a WebSocket.
 * - **The room** ticks exactly on `FRAME_INTERVAL_MS`. Tick lateness is not
 *   modelled: spike 0037 measured 12 ms at p99 on loopback.
 *
 * ## What it measures, and how it knows
 *
 * A report's **age at its tick** is the tick's time less the instant the
 * rider sent the report the room simulated them at on that tick. Which report
 * that was is READ BACK from the room and never mirrored here: a rider's own
 * frame carries `ackSequence`, the last report the room admitted from them,
 * and the coasting flag when it had none for the tick.
 *
 * Every rider in a race is identical: one mass, one power trace (a function
 * of true time, the same for all), and a sprint for the line. So a finish gap
 * between two of them is the room's timing and nothing else.
 *
 * ## The uniform input delay, as a model and not as a room change
 *
 * #3751's third measurement is a proposal: simulate each tick from the latest
 * report at least *D* old. Nothing is built in the room for it. Here
 * {@link createInputDelay} stands between the riders and the room, judges
 * each report with the room's own `clock.ts` and `judgeReport`, holds it, and
 * hands the room one report a rider a tick. Two readings of "at least *D*
 * old" are modelled, because they differ:
 *
 * - `'mapped'`: by the report's time mapped onto the room's clock, which is
 *   all `clock.ts` can know. The mapping is by the fastest delivery seen, so
 *   a mapped time is about the ARRIVAL, and a far rider stays behind.
 * - `'sent'`: by the instant it was truly sent, which the room cannot know
 *   and this model can. It is the best any scheme that estimated each rider's
 *   one-way delay could do, and is here as that bound.
 *
 * It prints no address, no host name, no account and no coordinate: there is
 * no network in it at all.
 */

import { judgeReport, type PlausibilityLimits } from '@onyourleft/physics';
import {
  FLAG_COASTING,
  FRAME_INTERVAL_MS,
  REPORT_INTERVAL_MS,
  type Frame,
} from '@onyourleft/protocol';

import {
  afterAdmitting,
  reportWindow,
  UNSET_CLIENT_CLOCK,
  type ClientClock,
} from '../src/room/core/clock.ts';
// `room-testing.ts` is the room core's test support ("never mounted"). This
// tool is never mounted either, and takes from it only the wire-format client
// and the ticket table, so that a report here is encoded as the room's own
// tests encode one.
import { admitByTable, helloText, reportText } from '../src/room/core/room-testing.ts';
import { createRoom, type Outbound } from '../src/room/core/room.ts';
import { DEFAULT_REPORT_SLACK, roomSettings } from '../src/room/core/settings.ts';
import { percentile, seeded } from './race-load-run.ts';

/** One rider of a modelled race. */
export interface ModelRider {
  /** The rider's round trip to the room, in milliseconds: half of it each way. */
  readonly roundTripMs: number;
  /**
   * A modified client: every report after its first is BACKDATED by this
   * much, that is stamped this much older than it is. The room judges such a
   * stamp against its slack's `lateMs`; `earlyMs` is for a stamp in the
   * future. 0, or absent, is an honest client.
   */
  readonly backdateMs?: number;
  /** The phase of its reports against the room's tick; drawn from the seed when absent. */
  readonly phaseMs?: number;
}

/** Which reading of "at least D old" a modelled input delay uses. */
export type DelayOn = 'mapped' | 'sent';

export interface InputDelay {
  readonly delayMs: number;
  readonly on: DelayOn;
}

/**
 * What starts a rider's sprint. The cue is the tick on which the room first
 * holds a rider within `sprintMetres` of the line, plus a part of a second
 * drawn from the seed (the same for the whole field), so that it does not fall
 * on the room's tick.
 *
 * - `'clock'`: every rider starts at that same true instant, as if all heard
 *   one shout. Only the report's way UP to the room separates them.
 * - `'frame'`: each rider starts that long after the tick's frame REACHES it,
 *   as a rider does who answers what the screen shows. The way down counts
 *   too, so the whole round trip separates them.
 */
export type SprintOn = 'clock' | 'frame';

export interface RaceInputs {
  readonly riders: readonly ModelRider[];
  readonly seed: number;
  /** The finish line, in metres. {@link steadyDistanceMetres} gives one for a race of a stated length. */
  readonly courseLengthMetres: number;
  readonly massKilograms: number;
  readonly steadyWatts: number;
  readonly sprintWatts: number;
  readonly sprintMetres: number;
  readonly sprintOn: SprintOn;
  /** The most a message is held up beyond half the round trip, drawn evenly from 0 for each. Under `REPORT_INTERVAL_MS`. */
  readonly jitterMs: number;
  readonly drafting: boolean;
  readonly inputDelay?: InputDelay;
}

export interface RiderResult {
  /** Seconds from the start to the line, as the room placed it inside its tick; `null` if it never finished. */
  readonly finishSeconds: number | null;
  /** The rider's speed on the tick it crossed the line, in metres per second. */
  readonly finishSpeed: number;
  /** For each tick the room simulated them at a report: the tick's time less when that report was sent. */
  readonly ageMs: readonly number[];
  /** Ticks on the road with no report to simulate from (rule 1 coasted them). */
  readonly coastedTicks: number;
  /** When the rider began its sprint, in seconds from the start; `null` if it never did. */
  readonly sprintFromSeconds: number | null;
}

export interface RaceResult {
  readonly riders: readonly RiderResult[];
  readonly ticks: number;
}

/** What {@link createInputDelay} holds of a report. */
export interface HeldReport {
  /** When the rider truly sent it, on the room's clock: known to the model, never to a room. */
  readonly sentMs: number;
  /** The time the rider stamped on it, on its own clock. */
  readonly atMs: number;
  readonly sequence: number;
  readonly powerWatts: number;
}

/**
 * The proposed uniform input delay, in front of a room: reports in as they
 * arrive, and for each tick the latest one at least `delayMs` old, or
 * `undefined` for none (which rule 1 coasts). A report is spent by the tick
 * that takes it, with every report before it.
 *
 * Admission is the room's own: `clock.ts`'s window and mapping, and
 * `judgeReport`. So a report stamped outside `slack` is refused here exactly
 * as a room would refuse it.
 */
export function createInputDelay(
  delay: InputDelay,
  riders: number,
  slack: { readonly lateMs: number; readonly earlyMs: number } = DEFAULT_REPORT_SLACK,
  limits?: PlausibilityLimits,
): {
  arrive: (rider: number, report: HeldReport, nowMs: number) => void;
  take: (rider: number, tickMs: number) => HeldReport | undefined;
} {
  const clocks: ClientClock[] = Array.from({ length: riders }, () => UNSET_CLIENT_CLOCK);
  const lastSequence: (number | undefined)[] = Array.from({ length: riders }, () => undefined);
  const held: { report: HeldReport; oldAtMs: number }[][] = Array.from(
    { length: riders },
    () => [],
  );
  return {
    arrive(rider, report, nowMs) {
      const clock = clocks[rider] ?? UNSET_CLIENT_CLOCK;
      const verdict = judgeReport(
        { riderId: rider, ...report },
        reportWindow(clock, lastSequence[rider], nowMs, slack, report.atMs),
        limits,
      );
      if (!verdict.admissible) return;
      lastSequence[rider] = report.sequence;
      const next = afterAdmitting(clock, report.atMs, nowMs);
      clocks[rider] = next;
      // The mapped time is fixed here, with the offset as it is on arrival. A
      // room applying the rule at the tick would use the offset as it is THEN,
      // which can only have fallen since, by at most the jitter (10 ms in the
      // spike's runs): a held report would look that much older, never
      // younger. Weigh that before reusing this model with a larger jitter.
      held[rider]?.push({
        report,
        oldAtMs: delay.on === 'sent' ? report.sentMs : report.atMs + (next.offsetMs ?? 0),
      });
    },
    take(rider, tickMs) {
      const queue = held[rider] ?? [];
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        const entry = queue[i];
        if (entry !== undefined && entry.oldAtMs <= tickMs - delay.delayMs) {
          queue.splice(0, i + 1);
          return entry.report;
        }
      }
      return undefined;
    },
  };
}

/** The power every rider of a race produces at true time `ms`, before the sprint: one trace, from the seed. */
function steadyPower(steadyWatts: number, variation: readonly number[], ms: number): number {
  const second = Math.max(0, Math.floor(ms / 1000));
  return steadyWatts * (0.9 + 0.2 * (variation[second % variation.length] ?? 0.5));
}

interface InFlight {
  readonly arrivesMs: number;
  readonly report: HeldReport;
}

/** How long past the course's steady time a race may run before the model gives up on it. */
const OVERRUN_TICKS = 600;

/**
 * One race of identical riders through the shipped room core, on a virtual
 * clock. The same inputs give the same result on every run.
 */
export function modelRace(inputs: RaceInputs): RaceResult {
  const count = inputs.riders.length;
  const course = {
    sha256: 'ab'.repeat(32),
    lengthMetres: inputs.courseLengthMetres,
    gradePercentAt: () => 0,
  };
  const masses: Record<string, number> = {};
  for (let i = 0; i < count; i += 1) masses[`r${String(i)}`] = inputs.massKilograms;
  const room = createRoom(
    roomSettings({
      kind: 'race',
      ridingPosition: 'hoods',
      course,
      countdownMs: 0,
      drafting: inputs.drafting,
      capacity: Math.max(1, count),
    }),
    admitByTable(masses),
  );
  for (let i = 0; i < count; i += 1) room.receive(i, helloText(`ticket-r${String(i)}`), 0);
  room.start(0);
  const riderIds = new Map(room.view().seats.map((seat) => [seat.athleteId, seat.riderId]));

  // One power trace for the whole field, and each rider's own draws.
  const shared = seeded(inputs.seed);
  const variation = Array.from({ length: 3600 }, () => shared());
  // Neither the trace's steps nor the sprint's cue falls on the room's tick: a
  // rider's legs do not know when the room ticks.
  const traceOffsetMs = Math.floor(shared() * FRAME_INTERVAL_MS);
  const cueOffsetMs = Math.floor(shared() * FRAME_INTERVAL_MS);
  const draws = inputs.riders.map((_, i) => seeded(inputs.seed * 1009 + i + 1));
  const phase = inputs.riders.map(
    (rider, i) => rider.phaseMs ?? Math.floor((draws[i]?.() ?? 0) * REPORT_INTERVAL_MS),
  );
  const skew = inputs.riders.map((_, i) => Math.round((1 + (draws[i]?.() ?? 0.5)) * 7_200_000));
  const oneWay = (i: number): number =>
    (inputs.riders[i]?.roundTripMs ?? 0) / 2 + (draws[i]?.() ?? 0) * inputs.jitterMs;

  const delay =
    inputs.inputDelay === undefined ? undefined : createInputDelay(inputs.inputDelay, count);
  const inFlight: InFlight[][] = inputs.riders.map(() => []);
  const sentAt: Map<number, number>[] = inputs.riders.map(() => new Map<number, number>());
  const nextSendMs = [...phase];
  const sequence = inputs.riders.map(() => 0);
  const handed = inputs.riders.map(() => 0);
  const sprintFrom: (number | undefined)[] = inputs.riders.map(() => undefined);
  const ages: number[][] = inputs.riders.map(() => []);
  const coasted = inputs.riders.map(() => 0);
  const finish: (number | null)[] = inputs.riders.map(() => null);
  const finishSpeed = inputs.riders.map(() => 0);
  const sprintLine = inputs.courseLengthMetres - inputs.sprintMetres;

  let tick = 0;
  const lastTick =
    Math.ceil(inputs.courseLengthMetres / 5) +
    OVERRUN_TICKS; /* 5 m/s: slower than any rider here */
  while (finish.some((at) => at === null) && tick < lastTick) {
    tick += 1;
    const tickMs = tick * FRAME_INTERVAL_MS;

    // What each rider on the road sends before this tick, and when it arrives.
    for (let i = 0; i < count; i += 1) {
      if (finish[i] !== null) continue;
      for (
        let at = nextSendMs[i] ?? 0;
        at <= tickMs;
        at += REPORT_INTERVAL_MS, nextSendMs[i] = at
      ) {
        const from = sprintFrom[i];
        const sprinting = from !== undefined && at >= from;
        sequence[i] = (sequence[i] ?? 0) + 1;
        const first = sequence[i] === 1;
        const report: HeldReport = {
          sentMs: at,
          atMs: at + (skew[i] ?? 0) - (first ? 0 : (inputs.riders[i]?.backdateMs ?? 0)),
          sequence: sequence[i] ?? 0,
          powerWatts: Math.round(
            sprinting
              ? inputs.sprintWatts
              : steadyPower(inputs.steadyWatts, variation, at + traceOffsetMs),
          ),
        };
        inFlight[i]?.push({ arrivesMs: at + oneWay(i), report });
      }
    }

    // Everything that has arrived by the tick, in the order it arrived.
    const arrived: { rider: number; arrivesMs: number; report: HeldReport }[] = [];
    for (let i = 0; i < count; i += 1) {
      const queue = inFlight[i] ?? [];
      while (queue[0] !== undefined && queue[0].arrivesMs <= tickMs) {
        const { arrivesMs, report } = queue.shift() as InFlight;
        arrived.push({ rider: i, arrivesMs, report });
      }
    }
    arrived.sort((a, b) => a.arrivesMs - b.arrivesMs || a.rider - b.rider);
    for (const { rider, arrivesMs, report } of arrived) {
      if (delay === undefined) {
        sentAt[rider]?.set(report.sequence, report.sentMs);
        room.receive(rider, reportText(report.sequence, report.atMs, report.powerWatts), arrivesMs);
      } else {
        delay.arrive(rider, report, arrivesMs);
      }
    }
    if (delay !== undefined) {
      for (let i = 0; i < count; i += 1) {
        if (finish[i] !== null) continue;
        const taken = delay.take(i, tickMs);
        if (taken === undefined) continue;
        // The room is handed the one report the delay chose, as its own.
        handed[i] = (handed[i] ?? 0) + 1;
        sentAt[i]?.set(handed[i] ?? 0, taken.sentMs);
        room.receive(i, reportText(handed[i] ?? 0, tickMs, taken.powerWatts), tickMs);
      }
    }

    const out: Outbound[] = room.tick(tickMs);
    const view = room.view();
    let leaderMetres = 0;
    for (const seat of view.seats) leaderMetres = Math.max(leaderMetres, seat.distanceMetres);

    for (let i = 0; i < count; i += 1) {
      if (finish[i] !== null) continue;
      const riderId = riderIds.get(`r${String(i)}`);
      const frame = out.find(
        (o): o is Outbound & { kind: 'send'; message: Frame } =>
          o.kind === 'send' && o.connection === i && o.message.type === 'frame',
      )?.message;
      const own = frame?.riders.find((each) => each.riderId === riderId);
      if (frame === undefined || own === undefined) continue;
      // Which report the room simulated this rider at: read back from its own frame.
      const sent = frame.ackSequence === undefined ? undefined : sentAt[i]?.get(frame.ackSequence);
      if ((own.flags & FLAG_COASTING) !== 0 || sent === undefined) {
        coasted[i] = (coasted[i] ?? 0) + 1;
      } else {
        ages[i]?.push(tickMs - sent);
      }
      if (sprintFrom[i] === undefined) {
        if (leaderMetres >= sprintLine) {
          // On a frame, the rider sees the cue only once it has come down to them.
          sprintFrom[i] = tickMs + cueOffsetMs + (inputs.sprintOn === 'frame' ? oneWay(i) : 0);
        }
      }
      const seat = view.seats.find((each) => each.riderId === riderId);
      if (seat?.finishedAtTicks != null) {
        finish[i] = (seat.finishedAtTicks * FRAME_INTERVAL_MS) / 1000;
        finishSpeed[i] = seat.speedMetresPerSecond;
      }
    }
  }

  return {
    ticks: tick,
    riders: inputs.riders.map((_, i) => ({
      finishSeconds: finish[i] ?? null,
      finishSpeed: finishSpeed[i] ?? 0,
      ageMs: ages[i] ?? [],
      coastedTicks: coasted[i] ?? 0,
      sprintFromSeconds: sprintFrom[i] === undefined ? null : sprintFrom[i] / 1000,
    })),
  };
}

/**
 * How far one rider alone goes in `seconds` at the steady power, through the
 * room: the course length that makes a race about that long.
 */
export function steadyDistanceMetres(inputs: {
  readonly seconds: number;
  readonly massKilograms: number;
  readonly steadyWatts: number;
}): number {
  const room = createRoom(
    roomSettings({
      kind: 'race',
      ridingPosition: 'hoods',
      course: { sha256: 'ab'.repeat(32), lengthMetres: 1e9, gradePercentAt: () => 0 },
      countdownMs: 0,
      capacity: 1,
    }),
    admitByTable({ solo: inputs.massKilograms }),
  );
  room.receive(0, helloText('ticket-solo'), 0);
  room.start(0);
  for (let tick = 1; tick <= inputs.seconds; tick += 1) {
    const nowMs = tick * FRAME_INTERVAL_MS;
    room.receive(0, reportText(tick, nowMs, inputs.steadyWatts), nowMs);
    room.tick(nowMs);
  }
  return Math.floor(room.view().seats[0]?.distanceMetres ?? 0);
}

/** The smallest finish gap a result shows: gaps are published in tenths of a second. */
export const PUBLISHED_GAP_SECONDS = 0.1;

export interface Spread {
  readonly mean: number;
  readonly standardDeviation: number;
  readonly minimum: number;
  readonly maximum: number;
}

/** The mean and the spread (the sample standard deviation) of `values`; all 0 for none. */
export function spreadOf(values: readonly number[]): Spread {
  if (values.length === 0) return { mean: 0, standardDeviation: 0, minimum: 0, maximum: 0 };
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return {
    mean,
    standardDeviation: values.length < 2 ? 0 : Math.sqrt(squares / (values.length - 1)),
    minimum: Math.min(...values),
    maximum: Math.max(...values),
  };
}

export interface PairSummary {
  /** Indexes into the run's riders: `near` is the one listed first. */
  readonly near: number;
  readonly far: number;
  /** Races both finished. */
  readonly races: number;
  /** `far`'s finish less `near`'s: positive when `far` crossed the line later. */
  readonly gapSeconds: Spread;
  /** The same gap as a distance, at the later rider's speed on the line. */
  readonly gapMetres: Spread;
  /** The share of races `near` crossed first, `far` crossed first, and neither. */
  readonly nearFirst: number;
  readonly farFirst: number;
  readonly level: number;
  /** The share of races whose gap, either way, was at least {@link PUBLISHED_GAP_SECONDS}. */
  readonly atLeastATenth: number;
  /** The size of the gap, whoever was ahead: the figure half, 95 % and 99 % of races were within. */
  readonly sizeSeconds: {
    readonly p50: number | null;
    readonly p95: number | null;
    readonly p99: number | null;
  };
}

/** Two riders' finish gaps over a set of races. */
export function pairSummary(races: readonly RaceResult[], near: number, far: number): PairSummary {
  const seconds: number[] = [];
  const metres: number[] = [];
  for (const race of races) {
    const a = race.riders[near];
    const b = race.riders[far];
    if (a?.finishSeconds == null || b?.finishSeconds == null) continue;
    const gap = b.finishSeconds - a.finishSeconds;
    seconds.push(gap);
    metres.push(gap * (gap >= 0 ? b.finishSpeed : a.finishSpeed));
  }
  const sizes = seconds.map((gap) => Math.abs(gap));
  const share = (test: (gap: number) => boolean): number =>
    seconds.length === 0 ? 0 : seconds.filter(test).length / seconds.length;
  return {
    near,
    far,
    races: seconds.length,
    gapSeconds: spreadOf(seconds),
    gapMetres: spreadOf(metres),
    nearFirst: share((gap) => gap > 0),
    farFirst: share((gap) => gap < 0),
    level: share((gap) => gap === 0),
    atLeastATenth: share((gap) => Math.abs(gap) >= PUBLISHED_GAP_SECONDS),
    sizeSeconds: {
      p50: percentile(sizes, 50),
      p95: percentile(sizes, 95),
      p99: percentile(sizes, 99),
    },
  };
}

export interface FairnessInputs extends Omit<RaceInputs, 'seed' | 'courseLengthMetres'> {
  readonly races: number;
  /** The first race's seed; each race after it takes the next. */
  readonly seed: number;
  /** How long a race is at the steady power alone: the course is that long. */
  readonly raceSeconds: number;
}

export interface FairnessReport {
  readonly inputs: FairnessInputs;
  readonly courseLengthMetres: number;
  readonly riders: readonly {
    readonly roundTripMs: number;
    readonly backdateMs: number;
    /** Report age at the tick, over every tick of every race. */
    readonly ageMs: {
      readonly p50: number | null;
      readonly p99: number | null;
      readonly minimum: number | null;
      readonly maximum: number | null;
    };
    readonly coastedTicks: number;
    readonly finished: number;
    readonly meanFinishSeconds: number;
    readonly meanFinishSpeed: number;
  }[];
  /** Every pair of riders, the one listed first as `near`. */
  readonly pairs: readonly PairSummary[];
}

/** `races` races of the same field, each from its own seed, and what they came to. */
export function fairnessRun(inputs: FairnessInputs): FairnessReport {
  const courseLengthMetres = steadyDistanceMetres({
    seconds: inputs.raceSeconds,
    massKilograms: inputs.massKilograms,
    steadyWatts: inputs.steadyWatts,
  });
  const results: RaceResult[] = [];
  for (let race = 0; race < inputs.races; race += 1) {
    results.push(modelRace({ ...inputs, seed: inputs.seed + race, courseLengthMetres }));
  }
  const pairs: PairSummary[] = [];
  for (let near = 0; near < inputs.riders.length; near += 1) {
    for (let far = near + 1; far < inputs.riders.length; far += 1) {
      pairs.push(pairSummary(results, near, far));
    }
  }
  return {
    inputs,
    courseLengthMetres,
    riders: inputs.riders.map((rider, i) => {
      const own = results.flatMap((race) => (race.riders[i] === undefined ? [] : [race.riders[i]]));
      const age = own.flatMap((each) => each.ageMs);
      const finished = own.filter((each) => each.finishSeconds !== null);
      return {
        roundTripMs: rider.roundTripMs,
        backdateMs: rider.backdateMs ?? 0,
        ageMs: {
          p50: percentile(age, 50),
          p99: percentile(age, 99),
          minimum: percentile(age, 0),
          maximum: percentile(age, 100),
        },
        coastedTicks: own.reduce((sum, each) => sum + each.coastedTicks, 0),
        finished: finished.length,
        meanFinishSeconds: spreadOf(finished.map((each) => each.finishSeconds ?? 0)).mean,
        meanFinishSpeed: spreadOf(finished.map((each) => each.finishSpeed)).mean,
      };
    }),
    pairs,
  };
}

/** What `report-age.ts` runs when an argument is left out. */
export const DEFAULT_FAIRNESS_INPUTS: FairnessInputs = {
  riders: [{ roundTripMs: 10 }, { roundTripMs: 100 }, { roundTripMs: 250 }],
  races: 20,
  seed: 1,
  raceSeconds: 1200,
  massKilograms: 75,
  steadyWatts: 250,
  sprintWatts: 800,
  sprintMetres: 200,
  sprintOn: 'clock',
  jitterMs: 10,
  drafting: true,
};

export const USAGE =
  'usage: node tools/report-age.ts [--rtt 10,100,250] [--backdate 0,0,0] [--races 20] [--seed 1]\n' +
  '         [--race-seconds 1200] [--sprint-on clock|frame] [--jitter 10] [--no-drafting]\n' +
  '         [--delay <ms> --delay-on mapped|sent]\n';

function numbers(text: string, what: string): number[] {
  const values = text.split(',').map(Number);
  if (values.length === 0 || values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error(`${what} must be a list of numbers of at least 0, separated by commas`);
  }
  return values;
}

/**
 * The command's arguments, as a run's inputs.
 *
 * @throws Error naming the argument, for one that is unknown or malformed.
 */
export function fairnessArguments(argv: readonly string[]): FairnessInputs {
  let inputs: FairnessInputs = DEFAULT_FAIRNESS_INPUTS;
  let roundTrips: number[] | undefined;
  let backdates: number[] | undefined;
  let delayMs: number | undefined;
  let delayOn: DelayOn | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i] as string;
    if (name === '--no-drafting') {
      inputs = { ...inputs, drafting: false };
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`${name} needs a value`);
    i += 1;
    const whole = (minimum: number): number => {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < minimum) {
        throw new Error(`${name} must be a whole number of at least ${String(minimum)}`);
      }
      return parsed;
    };
    if (name === '--rtt') roundTrips = numbers(value, name);
    else if (name === '--backdate') backdates = numbers(value, name);
    else if (name === '--races') inputs = { ...inputs, races: whole(1) };
    else if (name === '--seed') inputs = { ...inputs, seed: whole(0) };
    else if (name === '--race-seconds') inputs = { ...inputs, raceSeconds: whole(60) };
    else if (name === '--jitter') {
      inputs = { ...inputs, jitterMs: whole(0) };
      if (inputs.jitterMs >= REPORT_INTERVAL_MS) {
        throw new Error(
          `${name} must be under the ${String(REPORT_INTERVAL_MS)} ms between reports`,
        );
      }
    } else if (name === '--delay') delayMs = whole(0);
    else if (name === '--sprint-on') {
      if (value !== 'clock' && value !== 'frame') throw new Error(`${name} is clock or frame`);
      inputs = { ...inputs, sprintOn: value };
    } else if (name === '--delay-on') {
      if (value !== 'mapped' && value !== 'sent') throw new Error(`${name} is mapped or sent`);
      delayOn = value;
    } else throw new Error(`${name} is not an argument of this command`);
  }
  if ((delayMs === undefined) !== (delayOn === undefined)) {
    throw new Error('--delay and --delay-on are given together');
  }
  const trips = roundTrips ?? inputs.riders.map((rider) => rider.roundTripMs);
  if (backdates !== undefined && backdates.length !== trips.length) {
    throw new Error('--backdate needs one figure for each rider of --rtt');
  }
  return {
    ...inputs,
    riders: trips.map((roundTripMs, i) => ({
      roundTripMs,
      ...(backdates?.[i] ? { backdateMs: backdates[i] } : {}),
    })),
    ...(delayMs === undefined || delayOn === undefined
      ? {}
      : { inputDelay: { delayMs, on: delayOn } }),
  };
}
