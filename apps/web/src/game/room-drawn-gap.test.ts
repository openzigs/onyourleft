// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4957: **the gap drawn to a rider in a room is the gap the room has**, read
 * off the drawn frame and the draft of the same moment.
 *
 * Until then the others were drawn a second and a half ago and this rider now,
 * so the wheel a rider was on, 2 m ahead at 32 km/h, was drawn metres behind
 * them while the HUD said they were in the draft.
 *
 * ## How it is ridden
 *
 * A scripted room over the production session (`net/room-session.ts`), whose
 * frames go through the wire's own codec, the game's own simulation, and
 * `roomFrame` sixty times a second, as `GameView` does it. The scripted room
 * has two riders:
 *
 * - **this one**, who it holds {@link DEVICE_BEHIND_METRES} further on than
 *   this device does. ⚠️ That is not decoration: in the real room #4957 was
 *   looked at in, each device stood 3.5 to 4.6 m behind the room, inside
 *   `CORRECTION_THRESHOLD_METRES`, so nothing ever took it away. A test whose
 *   device agreed with its room would pass on a cure that drew the wheel 6 m
 *   ahead and the rider behind in front.
 * - **the other**, at whatever speed the case says, integrated at 60 Hz.
 *
 * Each frame carries the draft `@onyourleft/physics` §`fieldDraftFactors`
 * gives where the room has them, so the HUD's reading is the one those places
 * give. Where a rider is drawn is read from `placedRiders`, which is how
 * `sceneFrame` makes the frame's markers.
 */

import { describe, expect, it } from 'vitest';

import { kilograms, watts, type RouteProfile } from '@onyourleft/domain';
import { fieldDraftFactors } from '@onyourleft/physics';
import { FLAG_COASTING, FLAG_FINISHED } from '@onyourleft/protocol';

import { roomPortOver } from '../net/room-port';
import { FRAME_SILENCE_INTERVALS } from '../net/room-session';
import { flush, frameRider, ManualClock, ScriptedRoom, standingsRider } from '../net/testing';
import { circuitRoute, cornerRoute, northRoute, outAndBackRoute } from './route-fixtures-testing';
import { DRAFT_IN_PERCENT, EASED_METRES, roomFrame, roomRideState } from './room-ride';
import { drawnRiderDistance, placedRiders, type SceneInput } from './scene';
import { GameSimulation } from './simulation';
import { corridorOrigin, roadCorridor } from './terrain';

/** How much further on the room has this rider than the device does, as measured in a real one. */
const DEVICE_BEHIND_METRES = 4;
/** How long a frame takes to arrive. */
const LATENCY_MS = 80;
const STEP_MS = 1000 / 60;
const INTERVAL_MS = 1_000;
/** Ridden before the room is joined, so that both are at about 32 km/h. */
const WARM_UP_MS = 30_000;
/** What this rider pedals at once warmed up: as steadily. */
const STEADY_WATTS = 200;

interface Script {
  readonly profile?: RouteProfile;
  /** Where on it the warm-up starts. The start, unless it says. */
  readonly startMetres?: number;
  /** Where the other starts from this rider, in metres as the room has it. */
  readonly startGap: number;
  readonly seconds: number;
  /** The other's speed at `second`, from the one they had and this rider's. Riding as this rider does, unless it says. */
  readonly speed?: (second: number, had: number, own: number) => number;
  /** The power this rider holds at `second`, in watts. {@link STEADY_WATTS}, unless it says. */
  readonly power?: (second: number) => number;
  /** How late a tick's frame is, in milliseconds, or `undefined` for one that never comes. */
  readonly lateMs?: (tick: number) => number | undefined;
  /** Whether the other is in the tick's frame, and the flags they have in it. */
  readonly other?: (tick: number) => { readonly flags: number } | undefined;
  /** From this tick on the other is across the line: the room leaves them there. */
  readonly finishedFrom?: number;
  readonly kind?: 'ride' | 'race';
}

/** One frame as it was drawn, beside what the room had at that instant. */
interface Drawn {
  readonly second: number;
  /** The other's place less this rider's, in odometer metres as handed to the scene. */
  readonly gap: number;
  /** The gap the HUD gives the rider followed, who is the other. */
  readonly followed: number;
  /** The same as `placedRiders` drew it along the road, on the frames it was asked. */
  readonly onTheRoad: number | undefined;
  /** The gap the room has now, which no frame has said yet. */
  readonly truth: number;
  /** The gap in the newest frame to have arrived: what the HUD's draft was worked out from. */
  readonly said: number;
  /** The draft the HUD shows on this frame. */
  readonly draft: number;
  /** Where the other is drawn, and how fast they are really going. */
  readonly other: number;
  readonly otherSpeed: number;
  readonly own: number;
}

async function ride(script: Script): Promise<readonly Drawn[]> {
  const profile = script.profile ?? northRoute(3_000, () => 10);
  const simulation = new GameSimulation({
    profile,
    conditions: { totalMass: kilograms(80), airDensityKilogramsPerCubicMetre: 1.2 },
    startMetres: script.startMetres,
  });
  // Up to speed quickly, and then ridden at the power that holds it.
  for (let at = -WARM_UP_MS; at <= 0; at += 100) {
    simulation.advanceTo(at, { power: watts(300), live: true });
  }
  const powerAt = script.power ?? (() => STEADY_WATTS);
  let pedalled = powerAt(0);

  const clock = new ManualClock();
  const room = new ScriptedRoom();
  const connection = roomPortOver(() => room.link(), { timers: clock, now: clock.now }).join({
    roomId: 'room-1',
    declaredMassKilograms: 72,
    sample: () => ({ powerWatts: pedalled, cadenceRpm: 90 }),
  });
  await flush();
  room.accept();
  room.welcome(0, script.kind ?? 'ride');

  const memory = roomRideState();
  const origin = corridorOrigin(profile);
  const drawn: Drawn[] = [];
  /** Frames on their way: when each arrives, and what it does. */
  const posted: { readonly at: number; readonly deliver: () => void }[] = [];
  let speed = simulation.state.ride.speed as number;
  let other = (simulation.state.ride.distance as number) + DEVICE_BEHIND_METRES + script.startGap;
  let said = Number.NaN;
  let tick = 0;
  const steps = Math.round((script.seconds * 1000) / STEP_MS);
  for (let step = 0; step <= steps; step += 1) {
    const at = step * STEP_MS;
    const second = at / 1000;
    pedalled = powerAt(second);
    simulation.advanceTo(at, { power: watts(pedalled), live: true });
    const ownSpeed = simulation.state.ride.speed as number;
    if (step > 0) {
      speed = Math.max(0, script.speed?.(second, speed, ownSpeed) ?? ownSpeed);
      const crossed = script.finishedFrom !== undefined && tick >= script.finishedFrom;
      if (!crossed) other += (speed * STEP_MS) / 1000;
    }
    const own = simulation.drawnAt(at).riderDistance + DEVICE_BEHIND_METRES;
    if (at >= (tick + 1) * INTERVAL_MS - 1e-6) {
      tick += 1;
      const late = script.lateMs === undefined ? 0 : script.lateMs(tick);
      const there = script.other === undefined ? { flags: 0 } : script.other(tick);
      if (late !== undefined) {
        const [ownK = 1, otherK = 1] = there === undefined ? [1] : fieldDraftFactors([own, other]);
        const riders = [
          frameRider(0, own, ownSpeed, Math.round((1 - ownK) * 100)),
          ...(there === undefined
            ? []
            : [
                {
                  ...frameRider(1, other, speed, Math.round((1 - otherK) * 100)),
                  flags: there.flags,
                },
              ]),
        ];
        const [number, gapSaid] = [tick, other - own];
        posted.push({
          at: at + LATENCY_MS + late,
          deliver: () => {
            room.frame(number, riders);
            if (script.kind === 'race') {
              const finished = script.finishedFrom !== undefined && number >= script.finishedFrom;
              room.standings(number, [
                standingsRider(1, 0, 3, finished ? FLAG_FINISHED : 0),
                standingsRider(0, 0, 3),
              ]);
            }
            said = gapSaid;
          },
        });
      }
    }
    await clock.advance(at - clock.now());
    while (posted[0] !== undefined && posted[0].at <= at) posted.shift()?.deliver();

    const frame = roomFrame(connection, memory, simulation, at);
    const riderDistance = simulation.drawnAt(at).riderDistance;
    const [remote] = frame.remoteRiders;
    if (remote === undefined) continue;
    memory.following = remote.riderId;
    let onTheRoad: number | undefined;
    if (step % 12 === 0) {
      const input: SceneInput = {
        profile,
        origin,
        state: simulation.state,
        riderDistance,
        remoteRiders: frame.remoteRiders,
      };
      const placed = placedRiders(input, roadCorridor(profile, origin, drawnRiderDistance(input)));
      const alongOf = (kind: 'rider' | 'remote'): number =>
        placed.find((each) => each.marker.kind === kind)?.along ?? Number.NaN;
      onTheRoad = alongOf('remote') - alongOf('rider');
    }
    const { draft } = frame.hud;
    drawn.push({
      second,
      gap: remote.distanceMetres - riderDistance,
      followed: frame.hud.chosen?.gap.metres ?? Number.NaN,
      onTheRoad,
      truth: other - own,
      said,
      draft: typeof draft === 'number' ? draft : Number.NaN,
      other: remote.distanceMetres,
      otherSpeed: speed,
      own: riderDistance,
    });
  }
  connection.leave();
  return drawn;
}

const largest = (values: readonly number[]): number =>
  values.reduce((most, value) => Math.max(most, value), Number.NEGATIVE_INFINITY);
const smallest = (values: readonly number[]): number =>
  values.reduce((least, value) => Math.min(least, value), Number.POSITIVE_INFINITY);

/** How far out the drawn gap ever is from the one the room has at that instant. */
const outBy = (frames: readonly Drawn[]): number =>
  largest(frames.map((each) => Math.abs(each.gap - each.truth)));

/** The most the other is drawn going back from one frame to the next. */
const furthestBack = (frames: readonly Drawn[]): number =>
  largest(frames.slice(1).map((each, index) => (frames[index] as Drawn).other - each.other));

/** The fastest the other is drawn going from one frame to the next, in metres a second. */
const fastest = (frames: readonly Drawn[]): number =>
  largest(
    frames.slice(1).map((each, index) => {
      const before = frames[index] as Drawn;
      return (each.other - before.other) / (each.second - before.second);
    }),
  );

/** Asserts that whoever the draft says is ahead is drawn ahead, on the road too. */
function expectTheDraftAgrees(frames: readonly Drawn[]): void {
  expect(frames.length).toBeGreaterThan(300);
  expect(frames.filter((each) => each.onTheRoad !== undefined).length).toBeGreaterThan(20);
  for (const each of frames) {
    const label = `at ${each.second.toFixed(2)} s`;
    expect(each.draft, label).toBeGreaterThanOrEqual(DRAFT_IN_PERCENT);
    expect(each.gap, label).toBeGreaterThan(0);
    if (each.onTheRoad !== undefined) expect(each.onTheRoad, label).toBeGreaterThan(0);
  }
}

/** Hard on the brakes, in metres a second a second: about what a road bicycle can do in the dry. */
const HARD_BRAKING = 5;
/** One who coasts, in the same: more than this rider loses at 0 W, so the harder case. */
const COASTING = 0.4;

describe('two riders in a line are drawn in the order the draft has them — #4957', () => {
  it('draws the wheel the rider is on 2 m ahead of them, while the HUD says they are in its draft', async () => {
    const frames = await ride({ startGap: 2, seconds: 15 });
    expectTheDraftAgrees(frames);
    // As far ahead as the room has them: to the decimetre the wire rounds each to.
    expect(outBy(frames)).toBeLessThan(0.2);
    // And the gap the HUD gives the rider followed is the one on the road.
    for (const each of frames.slice(1)) expect(each.followed).toBeCloseTo(each.gap, 6);
    // The control: this is a ride at the speed the fault was seen at.
    expect((frames.at(-1) as Drawn).otherSpeed * 3.6).toBeGreaterThan(30);
  });

  it('draws a rider 2 m behind behind them, whose wheel gives them no draft', async () => {
    const frames = await ride({ startGap: -2, seconds: 15 });
    expect(frames.length).toBeGreaterThan(300);
    for (const each of frames) {
      expect(each.gap).toBeLessThan(0);
      if (each.onTheRoad !== undefined) expect(each.onTheRoad).toBeLessThan(0);
      expect(each.draft).toBeLessThan(DRAFT_IN_PERCENT);
    }
    expect(outBy(frames)).toBeLessThan(0.2);
  });

  it('moves the other smoothly through every frame the room sends', async () => {
    const frames = await ride({ startGap: 2, seconds: 15 });
    const paces = frames.slice(1).map((each, index) => {
      const before = frames[index] as Drawn;
      return (each.other - before.other) / (each.second - before.second) - each.otherSpeed;
    });
    // Never more than half a metre a second from how fast they are going.
    expect(largest(paces.map(Math.abs))).toBeLessThan(0.5);
  });
});

describe('a rider whose speed changes — #4957', () => {
  it('eases one who brakes hard to a stop back past the rider, and never draws them going backwards', async () => {
    const braked = 5;
    const frames = await ride({
      startGap: 2,
      seconds: 14,
      speed: (second, had, own) =>
        second < braked ? own : Math.max(0, had - (HARD_BRAKING * STEP_MS) / 1000),
    });
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    // The worst is the frame that has not come: a second at the speed they had.
    expect(outBy(frames)).toBeLessThan(5);
    // They stopped, the rider rode past, and both the road and the draft say so.
    const settled = frames.filter((each) => each.second > braked + 5);
    for (const each of settled) {
      expect(each.gap).toBeLessThan(0);
      expect(each.draft).toBeLessThan(DRAFT_IN_PERCENT);
      expect(each.otherSpeed).toBe(0);
      // They are left where they were carried to, on past the room's word, for
      // drawing them back to it would be riding them backwards: ADR 0119 D-3.
      expect(each.gap - each.truth).toBeGreaterThan(0);
      expect(each.gap - each.truth).toBeLessThan(3.7);
    }
    // Wherever the room's newest word is not a pass being made, the road agrees with it.
    for (const each of frames) {
      if (Math.abs(each.said) < 2.5 || Number.isNaN(each.said)) continue;
      expect(Math.sign(each.gap), `at ${each.second.toFixed(2)} s`).toBe(Math.sign(each.said));
    }
  });

  it('leaves one who coasts to a stop about a metre on from where the room has them', async () => {
    const eased = 5;
    const frames = await ride({
      startGap: 2,
      seconds: 40,
      speed: (second, had, own) =>
        second < eased ? own : Math.max(0, had - (COASTING * STEP_MS) / 1000),
    });
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    const stopped = frames.findIndex((each) => each.otherSpeed === 0);
    // From two frames after they stopped, there is nothing more to correct.
    const settled = frames.slice(stopped).filter((each, _index, [first]) => {
      return each.second > (first as Drawn).second + 2;
    });
    expect(settled.length).toBeGreaterThan(200);
    for (const each of settled) {
      expect(each.gap - each.truth).toBeGreaterThan(0);
      expect(each.gap - each.truth).toBeLessThan(1.1);
    }
  });

  it('keeps the gap when this rider sprints up to one riding steadily', async () => {
    const frames = await ride({
      startGap: 20,
      seconds: 14,
      power: (second) => (second < 5 ? STEADY_WATTS : 800),
      speed: (second, had, own) => (second < 5 ? own : had),
    });
    expect(outBy(frames)).toBeLessThan(0.6);
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    // Closed on to within a few metres, and in front of them all the way.
    for (const each of frames) expect(each.gap).toBeGreaterThan(0);
    expect((frames.at(-1) as Drawn).gap).toBeLessThan(5);
  });

  it('keeps the gap when this rider stops pedalling behind one riding steadily', async () => {
    const frames = await ride({
      startGap: 2,
      seconds: 14,
      power: (second) => (second < 5 ? STEADY_WATTS : 0),
      speed: (second, had, own) => (second < 5 ? own : had),
    });
    expect(outBy(frames)).toBeLessThan(0.3);
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    // Dropped by them, and never drawn level with them on the way.
    for (const each of frames) expect(each.gap).toBeGreaterThan(1.5);
    expect((frames.at(-1) as Drawn).gap).toBeGreaterThan(7);
  });

  it('draws one who sprints away ahead all the way, no faster than a frame’s correction', async () => {
    const frames = await ride({
      startGap: 2,
      seconds: 12,
      speed: (second, had, own) => (second < 4 ? own : Math.min(15, had + (1.5 * STEP_MS) / 1000)),
    });
    expectTheDraftAgrees(frames.filter((each) => each.second < 10));
    expect(outBy(frames)).toBeLessThan(1.5);
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    expect(fastest(frames)).toBeLessThan(15 + 2.5);
  });
});

describe('a room whose frames do not all come — #4957', () => {
  it('a lost frame: the wheel stays where the room has it until the next', async () => {
    const frames = await ride({
      startGap: 2,
      seconds: 15,
      lateMs: (tick) => (tick === 7 ? undefined : 0),
    });
    expectTheDraftAgrees(frames);
    expect(outBy(frames)).toBeLessThan(0.2);
  });

  it('a late frame, and the lost one before it: neither moves the wheel', async () => {
    const frames = await ride({
      startGap: 2,
      seconds: 15,
      lateMs: (tick) => (tick === 7 ? undefined : tick === 8 ? 400 : tick === 11 ? 700 : 0),
    });
    expectTheDraftAgrees(frames);
    expect(outBy(frames)).toBeLessThan(0.2);
  });

  it('a room that goes quiet: nobody rides on alone, and they come back without a jump', async () => {
    // The last frame before it is tick 6's; 7 and 8 never come, and 9 is late.
    const back = { tick: 9, lateMs: 700 };
    const frames = await ride({
      startGap: 2,
      seconds: 18,
      lateMs: (tick) =>
        tick === 7 || tick === 8 ? undefined : tick === back.tick ? back.lateMs : 0,
    });
    // The control: a silence the session does not yet call a lost link.
    expect((back.tick - 6) * INTERVAL_MS + back.lateMs).toBeLessThan(
      FRAME_SILENCE_INTERVALS * INTERVAL_MS,
    );
    // Two and a half seconds past the last frame's instant, they stop.
    const held = frames.filter((each) => each.second > 8.6 && each.second < 9.75);
    expect(held.length).toBeGreaterThan(60);
    expect((held.at(-1) as Drawn).other).toBeCloseTo((held[0] as Drawn).other, 3);
    // The rider rode on past them, as they would past anybody standing.
    expect((held.at(-1) as Drawn).gap).toBeLessThan(0);
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    // They are eased up the road again, not put there.
    const steps = frames.slice(1).map((each, index) => each.other - (frames[index] as Drawn).other);
    expect(largest(steps)).toBeLessThan(1);
    for (const each of frames.filter((one) => one.second > 13)) {
      expect(Math.abs(each.gap - each.truth)).toBeLessThan(0.3);
    }
  });

  it('a rider whose link drops: coasted by the room, drawn where it coasts them, and gone when it lets them go', async () => {
    const dropped = 5;
    const gone = 12;
    const frames = await ride({
      startGap: 2,
      seconds: 15,
      speed: (second, had, own) => (second < dropped ? own : had - (0.4 * STEP_MS) / 1000),
      other: (tick) => (tick > gone ? undefined : { flags: tick > dropped ? FLAG_COASTING : 0 }),
    });
    // Drawn to the frame that no longer has them, and on none after it.
    expect((frames.at(-1) as Drawn).second).toBeCloseTo(gone + 1 + LATENCY_MS / 1000, 1);
    expect(outBy(frames)).toBeLessThan(0.7);
    expect(furthestBack(frames)).toBeLessThanOrEqual(0);
    expect((frames.at(-1) as Drawn).gap).toBeLessThan(-5);
  });

  it('a rider the room puts somewhere else altogether is drawn there at once, not ridden there', async () => {
    let far = false;
    const frames = await ride({
      startGap: 2,
      seconds: 8,
      // One step at a speed nobody rides at: 100 m up the road between two of the room's ticks.
      speed: (second, _had, own) => {
        if (second < 4.5 || far) return own;
        far = true;
        return 100 / (STEP_MS / 1000);
      },
    });
    const steps = frames.slice(1).map((each, index) => each.other - (frames[index] as Drawn).other);
    expect(largest(steps)).toBeGreaterThan(EASED_METRES);
    // One step, and then riding: no frame after it is a correction being eased.
    expect(steps.filter((step) => step > 0.5)).toHaveLength(1);
  });

  it('a rider across a race’s line stands there, whatever speed the room’s frames still give them', async () => {
    const crossed = 6;
    const frames = await ride({ startGap: 2, seconds: 14, kind: 'race', finishedFrom: crossed });
    const standing = frames.filter((each) => each.second > crossed + 1);
    expect(standing.length).toBeGreaterThan(300);
    expect(
      largest(standing.map((each) => each.other)) - smallest(standing.map((each) => each.other)),
    ).toBeLessThan(0.3);
    // The control: their speed in those frames is the speed they crossed at.
    expect(smallest(standing.map((each) => each.otherSpeed))).toBeGreaterThan(8);
  });
});

const LOOP = circuitRoute(80);
const OUT_AND_BACK = outAndBackRoute();

describe('a rider on a road that turns — #4957', () => {
  /** Each road, where the ride starts on it, and how far along it turns. */
  const ROADS: readonly {
    readonly name: string;
    readonly profile: RouteProfile;
    readonly startMetres: number;
    readonly turnMetres: number;
  }[] = [
    {
      name: 'round a loop, past its end',
      profile: LOOP,
      startMetres: 50,
      turnMetres: LOOP.totalDistance,
    },
    {
      name: 'through a right-angled corner',
      profile: cornerRoute(20),
      startMetres: 100,
      turnMetres: 415,
    },
    {
      name: 'round a turnaround and back',
      profile: OUT_AND_BACK,
      startMetres: OUT_AND_BACK.totalDistance / 2 - 330,
      turnMetres: OUT_AND_BACK.totalDistance / 2,
    },
  ];
  for (const { name, profile, startMetres, turnMetres } of ROADS) {
    it(`keeps the wheel ahead of the rider ${name}`, async () => {
      const frames = await ride({ profile, startMetres, startGap: 2, seconds: 25 });
      // The control: the turn is ridden, and not only ridden up to or away from.
      expect((frames[0] as Drawn).own).toBeLessThan(turnMetres - 20);
      expect((frames.at(-1) as Drawn).own).toBeGreaterThan(turnMetres + 40);
      expectTheDraftAgrees(frames);
      expect(outBy(frames)).toBeLessThan(0.2);
    });
  }
});
