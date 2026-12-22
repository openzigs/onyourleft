// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the animals in the fields move — #4388 (`field-life-motion.ts`), and how
 * far the planner lets one step (`field-life.ts` §`FieldLife.stride`):
 *
 * - the timing: a grazing head goes down and up and now and then right up, a
 *   head-up animal looks round and sometimes grazes, ears and tail move, and a
 *   step or a turn is rare and slow;
 * - the phase: no two animals of a herd in lockstep;
 * - the clearance: an animal read at every moment of ten minutes stands
 *   where the placement rules would let one stand — off the road, inside its
 *   field's edge, off the track, clear of its herd.
 *
 * The fields are written as arithmetic, as `field-life.test.ts` writes them:
 * a straight road up `z` at `x = 0`, rectangles beside it. No real place.
 * `field-life-belt.test.ts` reads the same motion back off the drawn mesh.
 */

import { describe, expect, it } from 'vitest';

import type { BuildingFeature, LandUseFeature, StreetFeature } from '@onyourleft/map-features';

import {
  FIELD_ANIMALS_MAX,
  FIELD_LIFE_BUILDING_CLEAR_METRES,
  FIELD_LIFE_EDGE_METRES,
  FIELD_LIFE_ROAD_CLEAR_METRES,
  FIELD_LIFE_SPACING_METRES,
  FIELD_LIFE_STREET_CLEAR_METRES,
  FIELD_LIFE_STRIDE_METRES,
  FIELD_LIFE_STRIDE_SAMPLES,
  fieldLifeAt,
  type FieldLife,
  type FieldLifeSite,
} from './field-life';
import {
  CYCLE_SECONDS,
  FIELD_ANIMAL_AT_REST,
  FIELD_ANIMAL_BONES,
  MOVE_EVERY_CYCLES,
  fieldAnimalCycleAt,
  fieldAnimalCycleSeconds,
  fieldAnimalMotion,
  fieldAnimalPlace,
  fieldAnimalRigOf,
  movedByBone,
  writeFieldAnimalBones,
  type FieldAnimal,
  type FieldAnimalMotion,
  type FieldAnimalRig,
} from './field-life-motion';

/** A rectangle of `kind`, `x` from `x0` to `x1` and `z` from `z0` to `z1`. */
function rectangle(kind: string, x0: number, x1: number, z0: number, z1: number): LandUseFeature {
  return {
    layer: 'landuse',
    kind,
    rings: [Float32Array.from([x0, z0, x1, z0, x1, z1, x0, z1])],
  };
}

/**
 * The meadow's edges across the road, metres: from inside the road's
 * clearance to 60 m, so a herd stands between two lines 31 m apart and some
 * of it faces each.
 */
const NEAR_EDGE = 8;
const FAR_EDGE = 60;
const LENGTH = 3_000;

/** A track across the meadow every 100 m, at `z = 50, 150, …`. */
const TRACKS: readonly StreetFeature[] = Array.from({ length: LENGTH / 100 }, (_, at) => ({
  layer: 'streets' as const,
  kind: 'track',
  line: Float32Array.from([0, 50 + at * 100, 300, 50 + at * 100]),
})) as unknown as readonly StreetFeature[];

/** A land mask of `classAt`, no built-up land anywhere near. */
const landOf = (classAt: FieldLifeSite['land']['classAt']): FieldLifeSite['land'] => ({
  classAt,
  builtUpDistances: (_points, count, into) => {
    into.fill(Number.POSITIVE_INFINITY, 0, count);
  },
});

/** A narrow meadow by a straight road at `x = 0`, tracks across it, seeded `seed`. */
const siteOf = (seed: number): FieldLifeSite => ({
  seed,
  landUse: [rectangle('meadow', NEAR_EDGE, FAR_EDGE, 0, LENGTH)],
  land: landOf(() => 'farmland'),
  buildings: [],
  streets: TRACKS,
  paths: [],
  road: (x) => Math.abs(x),
});

/** One seed's fields; the rest ask the same of {@link SEEDS} rides. */
const SITE = siteOf(4_388);
const SEEDS = [4_388, 1, 2, 3, 4, 5, 6, 7];

/** Every animal asked for about the road every 50 m, each once. */
function animalsOf(site: FieldLifeSite): readonly FieldLife[] {
  const seen = new Map<string, FieldLife>();
  for (let z = 0; z <= LENGTH; z += 50) {
    for (const piece of fieldLifeAt(site, 0, z, 0, z - 40).pieces) {
      if (piece.kind !== 'bale') seen.set(`${String(piece.x)},${String(piece.z)}`, piece);
    }
  }
  return [...seen.values()];
}

/** Each seed's animals, the seed with each: eight rides of the same fields. */
const BY_SEED = SEEDS.map((seed) => ({ seed, animals: animalsOf(siteOf(seed)) }));
const ANIMALS = BY_SEED.flatMap(({ animals }) => animals);

/** The animals by herd: a herd shares its coat's hash, and no two herds here do. */
const HERDS: readonly (readonly FieldLife[])[] = (() => {
  const herds = new Map<string, FieldLife[]>();
  for (const { seed, animals } of BY_SEED) {
    for (const each of animals) {
      const key = `${String(seed)} ${each.kind} ${String(each.look)}`;
      herds.set(key, [...(herds.get(key) ?? []), each]);
    }
  }
  return [...herds.values()];
})();

/** How far `(x, z)` is from the nearest track. */
const fromTrack = (z: number): number =>
  Math.min(...TRACKS.map((track) => Math.abs(z - (track.line[1] as number))));

/** Half an hour of the clock, every quarter second. */
const HALF_HOUR = Array.from({ length: 30 * 60 * 4 }, (_, at) => at / 4);

const animal = (more: Partial<FieldAnimal> = {}): FieldAnimal => ({
  kind: 'cow',
  pose: 'grazing',
  beat: 0x1234_5678,
  stride: 1,
  ...more,
});

/** The moments in `seconds` at which `value` first passes above `level`. */
function risesOf(
  seconds: readonly number[],
  value: (at: number) => number,
  level: number,
): readonly number[] {
  const found: number[] = [];
  let above = value(seconds[0] as number) > level;
  for (const at of seconds) {
    const now = value(at) > level;
    if (now && !above) found.push(at);
    above = now;
  }
  return found;
}

describe('#4388 the timing: how one animal idles', () => {
  it('grazes with its head down, lifts it once a cycle, and right up only now and then', () => {
    const cow = animal({ stride: 0 });
    const lifted = HALF_HOUR.map((at) => 1 - fieldAnimalMotion(at, cow).graze);
    // Head down at the grass for most of the half hour.
    expect(lifted.filter((each) => each < 0.05).length / lifted.length).toBeGreaterThan(0.45);
    // One lift a cycle of 9 to 16 s: between 112 and 200 in half an hour, less its rare turns.
    const lifts = risesOf(HALF_HOUR, (at) => 1 - fieldAnimalMotion(at, cow).graze, 0.2);
    expect(lifts.length).toBeGreaterThanOrEqual(1_800 / CYCLE_SECONDS.most - 1);
    expect(lifts.length).toBeLessThanOrEqual(1_800 / CYCLE_SECONDS.least + 1);
    // Right up in some cycles and part of the way in more.
    const full = risesOf(HALF_HOUR, (at) => 1 - fieldAnimalMotion(at, cow).graze, 0.95);
    expect(full.length).toBeGreaterThan(lifts.length * 0.15);
    expect(full.length).toBeLessThan(lifts.length * 0.6);
    // Never past its two poses.
    expect(Math.min(...lifted)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...lifted)).toBeLessThanOrEqual(1);
  });

  it('stands a head-up animal with its head up, looking round, and grazing in some cycles', () => {
    const cow = animal({ pose: 'head-up', stride: 0 });
    const held = HALF_HOUR.map((at) => fieldAnimalMotion(at, cow));
    expect(held.filter((each) => each.graze < 0.05).length / held.length).toBeGreaterThan(0.5);
    const dips = risesOf(HALF_HOUR, (at) => fieldAnimalMotion(at, cow).graze, 0.95);
    expect(dips.length).toBeGreaterThan(10);
    expect(dips.length).toBeLessThan(1_800 / CYCLE_SECONDS.least);
    // It looks to both sides, by less than a quarter turn.
    const looks = held.filter((each) => each.graze < 0.05).map((each) => each.sweep);
    expect(Math.max(...looks)).toBeGreaterThan(0.15);
    expect(Math.min(...looks)).toBeLessThan(-0.15);
    expect(Math.max(...looks.map(Math.abs))).toBeLessThan(Math.PI / 4);
  });

  it('flicks each ear on its own and swings its tail, and swishes it now and then', () => {
    const cow = animal({ stride: 0 });
    const left = risesOf(HALF_HOUR, (at) => fieldAnimalMotion(at, cow).ears[0], 0.2);
    const right = risesOf(HALF_HOUR, (at) => fieldAnimalMotion(at, cow).ears[1], 0.2);
    // A flick every 2.5 to 6.5 s, caught at a quarter second: a hundred or more in half an hour.
    expect(left.length).toBeGreaterThan(100);
    expect(right.length).toBeGreaterThan(100);
    // The ears are not one ear: most flicks of one find the other still.
    const together = left.filter((at) => right.some((other) => Math.abs(other - at) < 0.5));
    expect(together.length).toBeLessThan(left.length * 0.5);
    const tails = HALF_HOUR.map((at) => fieldAnimalMotion(at, cow).tail);
    // An idle swing to both sides all the time, and a swish well past it some of the time.
    expect(tails.filter((each) => each > 0.05).length).toBeGreaterThan(tails.length * 0.2);
    expect(tails.filter((each) => each < -0.05).length).toBeGreaterThan(tails.length * 0.2);
    const swishing = tails.filter((each) => Math.abs(each) > 0.25).length / tails.length;
    expect(swishing).toBeGreaterThan(0.01);
    expect(swishing).toBeLessThan(0.25);
  });

  it('is a function of the clock and the animal alone, and moves without a jump', () => {
    const cow = animal();
    expect(fieldAnimalMotion(321.5, cow)).toStrictEqual(fieldAnimalMotion(321.5, { ...cow }));
    let before = fieldAnimalMotion(0, cow);
    const most = { graze: 0, sweep: 0, ears: 0, tail: 0, legs: 0, ahead: 0, turn: 0 };
    for (let frame = 1; frame <= 20 * 60 * 60; frame += 1) {
      const now = fieldAnimalMotion(frame / 60, cow);
      most.graze = Math.max(most.graze, Math.abs(now.graze - before.graze));
      most.sweep = Math.max(most.sweep, Math.abs(now.sweep - before.sweep));
      most.ears = Math.max(most.ears, Math.abs(now.ears[0] - before.ears[0]));
      most.tail = Math.max(most.tail, Math.abs(now.tail - before.tail));
      most.legs = Math.max(most.legs, Math.abs(now.legs[0] - before.legs[0]));
      most.ahead = Math.max(most.ahead, Math.abs(now.ahead - before.ahead));
      // A whole turn is no turn: compare where it faces.
      most.turn = Math.max(
        most.turn,
        Math.hypot(
          Math.cos(now.turn) - Math.cos(before.turn),
          Math.sin(now.turn) - Math.sin(before.turn),
        ),
      );
      before = now;
    }
    // A sixtieth of a second moves nothing far: a head 1.2 s from down to up
    // eases through at most 1.5 / 1.2 of its travel a second.
    expect(most.graze).toBeLessThan(0.03);
    expect(most.sweep).toBeLessThan(0.02);
    expect(most.ears).toBeLessThan(0.1);
    expect(most.tail).toBeLessThan(0.12);
    expect(most.legs).toBeLessThan(0.03);
    expect(most.ahead).toBeLessThan(0.01);
    expect(most.turn).toBeLessThan(0.02);
    // And each of them did move.
    for (const [name, moved] of Object.entries(most)) expect(moved, name).toBeGreaterThan(0);
  });

  it('never cuts a head-up animal’s dip off at its cycle’s end: no head pops up in a frame', () => {
    // Review of PR #4406: a dip is 1.6 s down, held 3 to 6 s, and 1.2 s up —
    // up to 8.8 s — and a cycle has a second less than its length for it.
    // Unfitted, the window ran past the cycle's end, and the next cycle began
    // with the head up: 0.165 of the way in one frame. So the animals asked
    // are the ones whose cycles are too short for the longest dip, and a few
    // whose are not. Rooted, so only the head moves it.
    const beats = Array.from({ length: 2_000 }, (_, each) => 0x4406_0000 + each * 7_919);
    const short = beats.filter((beat) => fieldAnimalCycleSeconds(beat) < 9.8).slice(0, 30);
    const long = beats.filter((beat) => fieldAnimalCycleSeconds(beat) > 11).slice(0, 6);
    expect(short).toHaveLength(30);
    let most = 0;
    let dips = 0;
    for (const beat of [...short, ...long]) {
      const cow = animal({ pose: 'head-up', stride: 0, beat });
      let before = fieldAnimalMotion(0, cow).graze;
      for (let frame = 1; frame <= 150 * 60; frame += 1) {
        const now = fieldAnimalMotion(frame / 60, cow).graze;
        most = Math.max(most, Math.abs(now - before));
        if (before < 0.95 && now >= 0.95) dips += 1;
        before = now;
      }
    }
    // The bound the grazing head is held to above: its ease's steepest, a frame.
    expect(most).toBeLessThan(0.03);
    // Non-vacuity: these animals did dip, right down, many times.
    expect(dips).toBeGreaterThan(100);
  });

  it('keeps every head window half a second clear of both ends of its cycle', () => {
    // Re-review of PR #4406: the case above samples 36 animals a frame at a
    // time, and a window that began BEFORE its cycle did (an unfitted hold
    // with an unclamped start) got past it. So the rule itself, of every
    // cycle of many animals: in a cycle's first half second and its last, a
    // head-up animal's head is up and a grazing one's is down. Rooted, so a
    // step moves no head; a turn does, from its cycle's start, so a grazing
    // animal is asked of a start only where it is not turning.
    const EDGE = 0.5;
    const NEARLY = 1e-6;
    // The first few that break it, named: one `expect` a sample is most of a second.
    const stray: string[] = [];
    const held = (of: FieldAnimal, at: number, graze: number): void => {
      if (fieldAnimalMotion(at, of).graze !== graze && stray.length < 5) {
        stray.push(`${String(of.pose)} ${String(of.beat)} at ${String(at)}`);
      }
    };
    let asked = 0;
    let dips = 0;
    let lifts = 0;
    for (let each = 0; each < 600; each += 1) {
      const beat = 0x4406_1000 + each * 7_919;
      const up = animal({ pose: 'head-up', stride: 0, beat });
      const down = animal({ pose: 'grazing', stride: 0, beat });
      const first = fieldAnimalCycleAt(0, beat);
      for (let cycle = 1; cycle <= 12; cycle += 1) {
        const start = cycle * first.length - first.into;
        const starts = [0, EDGE / 2, EDGE - NEARLY].map((into) => start + into);
        const ends = [EDGE - NEARLY, EDGE / 2, NEARLY].map((left) => start + first.length - left);
        for (const at of [...starts, ...ends]) held(up, at, 0);
        const turning =
          fieldAnimalMotion(start + NEARLY, down).turn !== fieldAnimalMotion(start + 1, down).turn;
        for (const at of turning ? ends : [...starts, ...ends]) held(down, at, 1);
        asked += 1;
        // Non-vacuity: between its ends, the head did go down, and did come up.
        const middle = Array.from(
          { length: Math.floor(first.length - 2) },
          (_, at) => start + 1 + at,
        );
        if (middle.some((at) => fieldAnimalMotion(at, up).graze > 0.95)) dips += 1;
        if (middle.some((at) => fieldAnimalMotion(at, down).graze < 0.5)) lifts += 1;
      }
    }
    expect(stray).toStrictEqual([]);
    expect(asked).toBe(7_200);
    expect(dips).toBeGreaterThan(2_000);
    expect(lifts).toBeGreaterThan(2_000);
  });

  it('holds a bale, and an animal with no hash of its own, as it was placed', () => {
    expect(fieldAnimalMotion(77, { kind: 'bale', pose: 'lying' })).toBe(FIELD_ANIMAL_AT_REST);
    expect(fieldAnimalMotion(77, { kind: 'cow', pose: 'head-up' })).toBe(FIELD_ANIMAL_AT_REST);
    expect(fieldAnimalMotion(77, { kind: 'sheep', pose: 'grazing' })).toStrictEqual({
      ...FIELD_ANIMAL_AT_REST,
      graze: 1,
    });
  });
});

describe('#4388 the step and the turn: rare, slow, and never past its stride', () => {
  const cow = animal({ stride: FIELD_LIFE_STRIDE_METRES.cow });
  const held = HALF_HOUR.map((at) => fieldAnimalMotion(at, cow));

  it('steps out to its stride and back to its place, turning round between, and no further', () => {
    const aheads = held.map((each) => each.ahead);
    expect(Math.min(...aheads)).toBe(0);
    expect(Math.max(...aheads)).toBe(FIELD_LIFE_STRIDE_METRES.cow);
    // It turned right round at least once, and is back on its heading after two turns.
    expect(Math.max(...held.map((each) => each.turn))).toBeGreaterThan(Math.PI * 1.9);
    // Walking out it faces its heading; walking back it has turned round.
    for (let at = 1; at < held.length; at += 1) {
      const now = held[at] as FieldAnimalMotion;
      const step = now.ahead - (held[at - 1] as FieldAnimalMotion).ahead;
      if (step > 1e-9) expect(now.turn).toBe(0);
      if (step < -1e-9) expect(now.turn).toBeCloseTo(Math.PI, 9);
    }
  });

  it('is rare and slow: still on its feet nearly all the time, at a walk when it steps', () => {
    let moving = 0;
    let fastest = 0;
    for (let at = 1; at < held.length; at += 1) {
      const now = held[at] as FieldAnimalMotion;
      const before = held[at - 1] as FieldAnimalMotion;
      const speed = Math.abs(now.ahead - before.ahead) * 4;
      fastest = Math.max(fastest, speed);
      if (speed > 0 || now.turn !== before.turn) moving += 1;
    }
    // One move in 5 to 8 cycles of 9 to 16 s, each at most a 7 s turn.
    expect(moving / held.length).toBeLessThan(7 / (MOVE_EVERY_CYCLES.least * CYCLE_SECONDS.least));
    expect(moving).toBeGreaterThan(0);
    // 0.25 m/s on average, eased: half as fast again at its quickest.
    expect(fastest).toBeLessThan(0.4);
    // Its legs swing only while it moves, a front leg with the hind leg across from it.
    for (let at = 1; at < held.length; at += 1) {
      const now = held[at] as FieldAnimalMotion;
      expect(now.legs[0]).toBe(now.legs[3]);
      expect(now.legs[1]).toBe(-now.legs[0]);
      expect(now.legs[2]).toBe(-now.legs[0]);
      const before = held[at - 1] as FieldAnimalMotion;
      const after = held[Math.min(at + 1, held.length - 1)] as FieldAnimalMotion;
      const still =
        now.ahead === before.ahead &&
        now.ahead === after.ahead &&
        now.turn === before.turn &&
        now.turn === after.turn;
      if (still) expect(now.legs[0]).toBe(0);
    }
    expect(Math.max(...held.map((each) => Math.abs(each.legs[0])))).toBeGreaterThan(0.1);
  });

  it('only turns where it stands when it was granted no stride', () => {
    const rooted = HALF_HOUR.map((at) => fieldAnimalMotion(at, animal({ stride: 0 })));
    for (const each of rooted) expect(each.ahead).toBe(0);
    expect(Math.max(...rooted.map((each) => each.turn))).toBeGreaterThan(Math.PI * 0.9);
    // And takes its time over it: a quarter second never turns it a quarter radian.
    let fastest = 0;
    rooted.forEach((each, at) => {
      if (at > 0) {
        const turned = Math.abs(each.turn - (rooted[at - 1] as FieldAnimalMotion).turn);
        // Coming back to its first heading, the angle wraps a whole turn.
        fastest = Math.max(fastest, Math.min(turned, Math.abs(turned - 2 * Math.PI)));
      }
    });
    expect(fastest).toBeLessThan(0.25);
  });

  it('brings its head up off the grass to move', () => {
    const turning = held.filter((each) => each.turn > 1.4 && each.turn < 1.7);
    expect(turning.length).toBeGreaterThan(0);
    for (const each of turning) expect(each.graze).toBeLessThan(0.6);
  });
});

describe('#4388 the phase: a herd is never in lockstep', () => {
  it('gives every animal a hash of its own, apart from its herd’s coat', () => {
    expect(ANIMALS.length).toBeGreaterThan(300);
    expect(HERDS.length).toBeGreaterThan(60);
    expect(new Set(ANIMALS.map((each) => each.beat)).size).toBe(ANIMALS.length);
    for (const each of ANIMALS) expect(each.beat).toBeTypeOf('number');
  });

  it('starts no two of a herd’s lifts, flicks or swishes together more than chance does', () => {
    const TEN_MINUTES = HALF_HOUR.slice(0, 10 * 60 * 4);
    let pairs = 0;
    for (const herd of HERDS.slice(0, 30)) {
      const starts = herd.map((each) => ({
        each,
        // When its head starts to move from where its pose holds it.
        head: risesOf(
          TEN_MINUTES,
          (at) => {
            const { graze } = fieldAnimalMotion(at, each);
            return each.pose === 'grazing' ? 1 - graze : graze;
          },
          0.1,
        ),
        ear: risesOf(TEN_MINUTES, (at) => fieldAnimalMotion(at, each).ears[0], 0.2),
      }));
      for (const [index, one] of starts.entries()) {
        for (const other of starts.slice(index + 1)) {
          pairs += 1;
          // A head starts once a cycle and an ear every few seconds, so chance
          // alone starts more ears together than heads; in step it would be all.
          for (const [kind, most] of [
            ['head', 0.35],
            ['ear', 0.6],
          ] as const) {
            const shared = one[kind].filter((at) =>
              other[kind].some((also) => Math.abs(also - at) <= 0.25),
            );
            expect(
              shared.length,
              `${kind} of ${String(one.each.beat)} and ${String(other.each.beat)}`,
            ).toBeLessThan(Math.max(4, one[kind].length * most));
          }
          // And at no moment of a minute are the two held alike in everything that moves.
          const alike = TEN_MINUTES.slice(0, 240).filter((at) => {
            const a = fieldAnimalMotion(at, one.each);
            const b = fieldAnimalMotion(at, other.each);
            return (
              Math.abs(a.tail - b.tail) < 1e-3 &&
              Math.abs(a.nod - b.nod) < 1e-3 &&
              Math.abs(a.sweep - b.sweep) < 1e-3
            );
          });
          expect(alike.length).toBeLessThan(5);
        }
      }
    }
    expect(pairs).toBeGreaterThan(50);
  });

  it('gives each animal its own length of cycle, so two never fall into step', () => {
    const TEN_MINUTES = HALF_HOUR.slice(0, 10 * 60 * 4);
    const lengths = ANIMALS.slice(0, 40).map((each) => {
      const lifts = risesOf(
        TEN_MINUTES,
        (at) => {
          const { graze } = fieldAnimalMotion(at, { ...each, pose: 'grazing', stride: 0 });
          return 1 - graze;
        },
        0.1,
      );
      return ((lifts.at(-1) as number) - (lifts[0] as number)) / (lifts.length - 1);
    });
    expect(Math.min(...lengths)).toBeGreaterThan(CYCLE_SECONDS.least - 0.5);
    expect(Math.max(...lengths)).toBeLessThan(CYCLE_SECONDS.most + 0.5);
    // Spread over the range, not one length.
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(4);
  });

  it('starts the ride with the herd already out of step: each animal somewhere in its own cycle', () => {
    // Lengths alone drift apart only with time. On the ride's first frame an
    // animal is already part-way through its cycle, so some heads are up.
    const grazers = ANIMALS.slice(0, 80).map((each) => ({
      ...each,
      pose: 'grazing' as const,
      stride: 0,
    }));
    const upAt = (seconds: number): number =>
      grazers.filter((each) => fieldAnimalMotion(seconds, each).graze < 0.9).length;
    expect(upAt(0)).toBeGreaterThan(8);
    expect(upAt(0)).toBeLessThan(grazers.length - 8);
    expect(upAt(0.25)).toBeGreaterThan(8);
  });
});

describe('#4388 the clearance: an animal never leaves where it may stand', () => {
  const striding = ANIMALS.filter((each) => (each.stride ?? 0) > 0);
  const rooted = ANIMALS.filter((each) => each.stride === 0);

  /** Where `piece` would be at the end of its kind's stride, granted or not. */
  const strideEnd = (piece: FieldLife): { readonly x: number; readonly z: number } =>
    fieldAnimalPlace(piece, {
      ahead: FIELD_LIFE_STRIDE_METRES[piece.kind as 'cow' | 'sheep'],
      rise: 0,
      turn: 0,
    });

  it('grants a stride to most, all of it or none, and none to a bale', () => {
    for (const each of ANIMALS) {
      expect([0, FIELD_LIFE_STRIDE_METRES[each.kind as 'cow' | 'sheep']]).toContain(each.stride);
    }
    expect(striding.length).toBeGreaterThan(ANIMALS.length * 0.5);
    expect(rooted.length).toBeGreaterThan(20);
    const baled: FieldLifeSite = {
      ...SITE,
      landUse: [rectangle('farmland', NEAR_EDGE, FAR_EDGE, 0, LENGTH)],
    };
    const bales = fieldLifeAt(baled, 0, 500, 0, 460).pieces;
    expect(bales.length).toBeGreaterThan(0);
    for (const bale of bales) {
      expect(bale.stride).toBeUndefined();
      expect(bale.beat).toBeUndefined();
    }
  });

  it('asks how far an animal may step only of a herd it draws, and each rule once of an animal clear of it', () => {
    // A stride is asked for at four points, and by every rule a place is. So
    // it is asked only of the herds that put an animal among those drawn, and
    // each rule once of the animal's own place with the stride added to its
    // clearance: of the samples only where that fails. Counted on the road's
    // rule, which a place asks to its clearance and a stride from further.
    let places = 0;
    let strides = 0;
    const wide: FieldLifeSite = {
      ...siteOf(4_388),
      landUse: [rectangle('meadow', -900, 900, -900, 900)],
      streets: [],
      road: (_x, _z, reach) => {
        if (reach > FIELD_LIFE_ROAD_CLEAR_METRES) strides += 1;
        else places += 1;
        return Number.POSITIVE_INFINITY;
      },
    };
    const animals = fieldLifeAt(wide, 0, 0, 0, 0).pieces.filter((each) => each.kind !== 'bale');
    // More were planned than a frame draws, and the drawn ones may step.
    expect(animals).toHaveLength(FIELD_ANIMALS_MAX);
    expect(animals.filter((each) => (each.stride ?? 0) > 0).length).toBeGreaterThan(20);
    // Every drawn animal's herd was asked, each member once, and no other herd.
    expect(strides).toBeGreaterThanOrEqual(FIELD_ANIMALS_MAX);
    expect(strides).toBeLessThan(2 * FIELD_ANIMALS_MAX);
    expect(strides).toBeLessThan(places / 2);
  });

  it('refuses the stride that would end nearer the road, the field’s edge, a track or another animal', () => {
    // Each rule refuses some animal here that no other rule would: the rule and not luck.
    const half = (kind: FieldLife['kind']): number =>
      FIELD_LIFE_STRIDE_METRES[kind as 'cow' | 'sheep'] / FIELD_LIFE_STRIDE_SAMPLES / 2;
    const nearRoad = (each: FieldLife): boolean =>
      strideEnd(each).x < FIELD_LIFE_ROAD_CLEAR_METRES + half(each.kind);
    const nearEdge = (each: FieldLife): boolean =>
      strideEnd(each).x > FAR_EDGE - FIELD_LIFE_EDGE_METRES - half(each.kind);
    const nearTrack = (each: FieldLife): boolean =>
      fromTrack(strideEnd(each).z) < FIELD_LIFE_STREET_CLEAR_METRES + half(each.kind);
    expect(rooted.filter(nearRoad).length).toBeGreaterThan(0);
    expect(rooted.filter(nearEdge).length).toBeGreaterThan(0);
    expect(rooted.filter(nearTrack).length).toBeGreaterThan(0);
    // And one refused for its herd alone: clear of the road, the edge and the tracks.
    const crowded = rooted.filter((each) => !nearRoad(each) && !nearEdge(each) && !nearTrack(each));
    expect(crowded.length).toBeGreaterThan(0);
    for (const each of striding) {
      expect(nearRoad(each)).toBe(false);
      expect(nearEdge(each)).toBe(false);
      expect(nearTrack(each)).toBe(false);
    }
  });

  it('refuses the stride of an animal heading at its field’s edge from less than a whole stride further in than a stride may end — #4417', () => {
    // The edge rule is asked once of the animal's own place with the WHOLE
    // stride added to its clearance. Half of it, or three quarters, would let
    // an animal standing that much further in than a stride may end, heading
    // at the edge, step to nearer it than any stride's end may be. A meadow
    // 20 m across, well back from the road and with no track: its two edges
    // are near every animal, and they are the only rule near most of them.
    const NEAR = 30;
    const FAR = 50;
    const narrow = (seed: number): FieldLifeSite => ({
      ...siteOf(seed),
      landUse: [rectangle('meadow', NEAR, FAR, 0, LENGTH)],
      streets: [],
    });
    const heading: FieldLife[] = [];
    let pastThreeQuarters = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      for (const each of animalsOf(narrow(seed))) {
        const length = FIELD_LIFE_STRIDE_METRES[each.kind as 'cow' | 'sheep'];
        // How near the edge a stride's end may be: its rule, with half a gap between samples to spare.
        const edge = FIELD_LIFE_EDGE_METRES + length / FIELD_LIFE_STRIDE_SAMPLES / 2;
        const end = strideEnd(each).x;
        for (const [from, ends] of [
          [FAR - each.x, FAR - end],
          [each.x - NEAR, end - NEAR],
        ] as const) {
          if (from > edge + length / 2 && from < edge + length && ends < edge) {
            heading.push(each);
            if (from > edge + (3 / 4) * length) pastThreeQuarters += 1;
          }
        }
      }
    }
    for (const each of heading) expect(each.stride).toBe(0);
    // Not vacuous: animals in that band heading at an edge, some of them
    // further in than three quarters of a stride would let step.
    expect(heading.length).toBeGreaterThan(5);
    expect(pastThreeQuarters).toBeGreaterThan(0);
  });

  it('refuses no stride for where the animal stands: one beside the road, the edge or a track may step along it or away', () => {
    // A stride is asked first of the animal's own place, a whole stride
    // further clear than a sample need be. Where that fails the samples are
    // asked, and they are what decides: so some animal that stands within a
    // stride of each rule's clearance still steps.
    const room = (kind: FieldLife['kind']): number => {
      const length = FIELD_LIFE_STRIDE_METRES[kind as 'cow' | 'sheep'];
      return length + length / FIELD_LIFE_STRIDE_SAMPLES / 2;
    };
    const byRoad = (each: FieldLife): boolean =>
      each.x < FIELD_LIFE_ROAD_CLEAR_METRES + room(each.kind);
    const byEdge = (each: FieldLife): boolean =>
      each.x > FAR_EDGE - FIELD_LIFE_EDGE_METRES - room(each.kind);
    const byTrack = (each: FieldLife): boolean =>
      fromTrack(each.z) < FIELD_LIFE_STREET_CLEAR_METRES + room(each.kind);
    expect(striding.filter(byRoad).length).toBeGreaterThan(0);
    expect(striding.filter(byEdge).length).toBeGreaterThan(0);
    expect(striding.filter(byTrack).length).toBeGreaterThan(0);
  });

  it('refuses the stride that would end off the farmland the animal was placed on', () => {
    // The same meadow with a strip of woodland across it every 6 m: the
    // field's outline is as it was, so only the land's class refuses.
    const wooded = (z: number): boolean => ((z % 6) + 6) % 6 < 2;
    const animals = SEEDS.flatMap((seed) =>
      animalsOf({
        ...siteOf(seed),
        land: landOf((_, z) => (wooded(z) ? 'wood' : 'farmland')),
      }),
    );
    expect(animals.length).toBeGreaterThan(15);
    expect(
      animals.filter((each) => each.stride === 0 && wooded(strideEnd(each).z)).length,
    ).toBeGreaterThan(0);
    let inTheWood = 0;
    for (const each of animals) {
      for (let at = 0; at < 600; at += 0.5) {
        if (wooded(fieldAnimalPlace(each, fieldAnimalMotion(at, each)).z)) inTheWood += 1;
      }
    }
    expect(inTheWood).toBe(0);
  });

  /** Every place each of `animals` stands in ten minutes, every half second. */
  function* placesOf(
    animals: readonly FieldLife[],
  ): Generator<{ readonly x: number; readonly z: number }> {
    for (const each of animals) {
      for (let at = 0; at < 600; at += 0.5)
        yield fieldAnimalPlace(each, fieldAnimalMotion(at, each));
    }
  }

  it('keeps a stepping animal inside a field whose edges run across the axes', () => {
    // Every other field here is a rectangle, which its own box describes. A
    // row of diamonds, 100 m from middle to corner: how far inside one a
    // point is, measured along an axis as the edge's rule measures it, is
    // what is left of that 100 m.
    const HALF = 100;
    const middleOf = (z: number): number => 150 + Math.round((z - 150) / 300) * 300;
    const inside = ({ x, z }: { readonly x: number; readonly z: number }): number =>
      HALF - Math.abs(x - 130) - Math.abs(z - middleOf(z));
    const diamonds = Array.from({ length: LENGTH / 300 }, (_, at) => {
      const z = 150 + at * 300;
      return {
        layer: 'landuse',
        kind: 'meadow',
        rings: [Float32Array.from([130 - HALF, z, 130, z - HALF, 130 + HALF, z, 130, z + HALF])],
      } as unknown as LandUseFeature;
    });
    const animals = SEEDS.slice(0, 3).flatMap((seed) =>
      animalsOf({ ...siteOf(seed), landUse: diamonds, streets: [] }),
    );
    const steps = animals.filter((each) => (each.stride ?? 0) > 0);
    expect(steps.length).toBeGreaterThan(20);
    // Some of them stand within a stride of the edge's margin, and step along it or away.
    expect(
      steps.filter((each) => inside(each) < FIELD_LIFE_EDGE_METRES + (each.stride as number))
        .length,
    ).toBeGreaterThan(0);
    let nearest = Number.POSITIVE_INFINITY;
    for (const place of placesOf(animals)) nearest = Math.min(nearest, inside(place));
    // Between two of a stride's points an animal on a slanting edge is at
    // most 5 cm nearer it than either: the half gap, less what it is spared.
    expect(nearest).toBeGreaterThanOrEqual(FIELD_LIFE_EDGE_METRES - 0.06);
    expect(nearest).toBeLessThan(FIELD_LIFE_EDGE_METRES + 0.5);
  });

  it('keeps a stepping animal clear of a mapped building, as its place is — #4366', () => {
    // A 3 m shed in the middle of the meadow every 40 m.
    const sheds = Array.from({ length: LENGTH / 40 }, (_, at) => ({ x: 30, z: 20 + at * 40 }));
    const buildings = sheds.map(
      ({ x, z }) =>
        ({
          layer: 'buildings',
          kind: 'building',
          rings: [Float32Array.from([x, z, x + 3, z, x + 3, z + 3, x, z + 3])],
          heightMetres: null,
          minHeightMetres: null,
        }) as unknown as BuildingFeature,
    );
    const animals = SEEDS.flatMap((seed) => animalsOf({ ...siteOf(seed), buildings }));
    expect(animals.filter((each) => (each.stride ?? 0) > 0).length).toBeGreaterThan(20);
    /** How far `(x, z)` is from the nearest shed: they are 40 m apart, so the nearest along the road. */
    const fromShed = ({ x, z }: { readonly x: number; readonly z: number }): number => {
      const shed = 20 + Math.round((z - 21.5) / 40) * 40;
      return Math.hypot(Math.max(30 - x, 0, x - 33), Math.max(shed - z, 0, z - shed - 3));
    };
    let nearest = Number.POSITIVE_INFINITY;
    for (const place of placesOf(animals)) nearest = Math.min(nearest, fromShed(place));
    expect(nearest).toBeGreaterThanOrEqual(FIELD_LIFE_BUILDING_CLEAR_METRES);
    // The rule and not luck: some animal comes within a stride of the clearance.
    expect(nearest).toBeLessThan(FIELD_LIFE_BUILDING_CLEAR_METRES + 0.25);
    // And it is the stride's own points that are held clear, not the place
    // by a stride more: an animal standing that near a shed may still step.
    expect(
      animals.filter(
        (each) =>
          (each.stride ?? 0) > 0 &&
          fromShed(each) < FIELD_LIFE_BUILDING_CLEAR_METRES + (each.stride as number),
      ).length,
    ).toBeGreaterThan(0);
  });

  it('keeps a stepping animal clear of the bales of its own field — #4366', () => {
    // Farmland is grazed and baled both, so herds and bales share the field.
    // Two more rides than the rest ask: on 16 and 25 an animal that may step
    // stands within a stride of a bale's spacing, which the eight have none of.
    const pieces = [...SEEDS, 16, 25].flatMap((seed) => {
      const site: FieldLifeSite = {
        ...siteOf(seed),
        landUse: [rectangle('farmland', NEAR_EDGE, FAR_EDGE, 0, LENGTH)],
      };
      const seen = new Map<string, FieldLife>();
      for (let z = 0; z <= LENGTH; z += 50) {
        for (const piece of fieldLifeAt(site, 0, z, 0, z - 40).pieces) {
          seen.set(`${String(piece.x)},${String(piece.z)}`, piece);
        }
      }
      const all = [...seen.values()];
      return [
        {
          animals: all.filter((piece) => piece.kind !== 'bale'),
          bales: all.filter((piece) => piece.kind === 'bale'),
        },
      ];
    });
    let nearest = Number.POSITIVE_INFINITY;
    let striding = 0;
    let stridingByABale = 0;
    for (const { animals, bales } of pieces) {
      striding += animals.filter((each) => (each.stride ?? 0) > 0).length;
      // An animal standing within a stride of a bale's spacing may still step.
      stridingByABale += animals.filter(
        (each) =>
          (each.stride ?? 0) > 0 &&
          bales.some(
            (bale) =>
              Math.hypot(bale.x - each.x, bale.z - each.z) <
              FIELD_LIFE_SPACING_METRES + (each.stride as number),
          ),
      ).length;
      expect(bales.length).toBeGreaterThan(0);
      for (const { x, z } of placesOf(animals)) {
        for (const bale of bales) {
          if (Math.abs(bale.z - z) < 5)
            nearest = Math.min(nearest, Math.hypot(bale.x - x, bale.z - z));
        }
      }
    }
    expect(striding).toBeGreaterThan(20);
    expect(stridingByABale).toBeGreaterThan(0);
    expect(nearest).toBeGreaterThanOrEqual(FIELD_LIFE_SPACING_METRES);
    expect(nearest).toBeLessThan(FIELD_LIFE_SPACING_METRES + 1);
  });

  it('keeps a stepping animal on the open ground it was placed on where no field is mapped — #4366', () => {
    // No land use at all: open ground from the road's clearance out, with a
    // 10 m belt of woodland across it every 40 m (wider than the edge's
    // margin, which is asked at four points and would step over a thin one).
    const wooded = (z: number): boolean => ((z % 40) + 40) % 40 < 10;
    const animals = SEEDS.flatMap((seed) =>
      animalsOf({
        ...siteOf(seed),
        landUse: [],
        land: landOf((x, z) => (x < NEAR_EDGE || x > FAR_EDGE || wooded(z) ? 'wood' : 'other')),
      }),
    );
    expect(animals.filter((each) => (each.stride ?? 0) > 0).length).toBeGreaterThan(10);
    /** How far `z` is from the nearest strip. */
    const fromWood = (z: number): number => {
      const into = ((z % 40) + 40) % 40;
      return into < 10 ? 0 : Math.min(into - 10, 40 - into);
    };
    let nearest = Number.POSITIVE_INFINITY;
    for (const { x, z } of placesOf(animals)) {
      nearest = Math.min(nearest, fromWood(z), x - NEAR_EDGE, FAR_EDGE - x);
    }
    expect(nearest).toBeGreaterThanOrEqual(FIELD_LIFE_EDGE_METRES);
    expect(nearest).toBeLessThan(FIELD_LIFE_EDGE_METRES + 0.25);
  });

  it('keeps a stepping animal off a mapped polygon beside the open ground it grazes — #4366', () => {
    // Open ground everywhere by the mask, with a 4 m mapped plot across it
    // every 12 m that the mask does not show: only the map refuses.
    const plotted = (z: number): boolean => z >= 0 && z < LENGTH && z % 12 < 4;
    const animals = SEEDS.flatMap((seed) =>
      animalsOf({
        ...siteOf(seed),
        landUse: Array.from({ length: LENGTH / 12 }, (_, at) =>
          rectangle('allotments', NEAR_EDGE, FAR_EDGE, at * 12, at * 12 + 4),
        ),
        land: landOf((x) => (x < NEAR_EDGE || x > FAR_EDGE ? 'wood' : 'other')),
      }),
    );
    expect(animals.length).toBeGreaterThan(15);
    expect(
      animals.filter((each) => each.stride === 0 && plotted(strideEnd(each).z)).length,
    ).toBeGreaterThan(0);
    let onAPlot = 0;
    for (const { z } of placesOf(animals)) if (plotted(z)) onAPlot += 1;
    expect(onAPlot).toBe(0);
  });

  it('stands every animal, at every moment of ten minutes, where the placement rules let one stand', () => {
    // The worst of each rule over every herd and moment, held once at the end.
    let nearestRoad = Number.POSITIVE_INFINITY;
    let nearestEdge = Number.POSITIVE_INFINITY;
    let nearestTrack = Number.POSITIVE_INFINITY;
    let nearestOther = Number.POSITIVE_INFINITY;
    let furthestStep = 0;
    let pastStride = 0;
    // Every half second of ten minutes: a step takes three seconds or more,
    // and in ten minutes every animal has stepped out or back.
    const moments = Array.from({ length: 1_200 }, (_, at) => at / 2);
    for (const herd of HERDS) {
      for (const at of moments) {
        const places = herd.map((each) => fieldAnimalPlace(each, fieldAnimalMotion(at, each)));
        for (const [index, place] of places.entries()) {
          const home = herd[index] as FieldLife;
          nearestRoad = Math.min(nearestRoad, SITE.road(place.x, place.z, 100));
          nearestEdge = Math.min(
            nearestEdge,
            place.x - NEAR_EDGE,
            FAR_EDGE - place.x,
            place.z,
            LENGTH - place.z,
          );
          nearestTrack = Math.min(nearestTrack, fromTrack(place.z));
          for (const other of places.slice(index + 1)) {
            nearestOther = Math.min(nearestOther, Math.hypot(other.x - place.x, other.z - place.z));
          }
          const stepped = Math.hypot(place.x - home.x, place.z - home.z);
          furthestStep = Math.max(furthestStep, stepped);
          pastStride = Math.max(pastStride, stepped - (home.stride ?? 0));
        }
      }
    }
    // Off the road and its verge, by the whole clearance.
    expect(nearestRoad).toBeGreaterThanOrEqual(FIELD_LIFE_ROAD_CLEAR_METRES);
    // Inside its field's edge, clear of the hedge on it.
    expect(nearestEdge).toBeGreaterThanOrEqual(FIELD_LIFE_EDGE_METRES);
    // Off the track.
    expect(nearestTrack).toBeGreaterThanOrEqual(FIELD_LIFE_STREET_CLEAR_METRES);
    // Clear of every other of its herd, wherever that one is at the same moment.
    expect(nearestOther).toBeGreaterThanOrEqual(FIELD_LIFE_SPACING_METRES);
    // Never further from where it was placed than the stride it was granted.
    expect(pastStride).toBeLessThanOrEqual(1e-9);
    // Non-vacuity: animals stand near each line, and the strides were walked.
    expect(nearestRoad).toBeLessThan(FIELD_LIFE_ROAD_CLEAR_METRES + 1);
    expect(nearestEdge).toBeLessThan(FIELD_LIFE_EDGE_METRES + 1);
    expect(nearestTrack).toBeLessThan(FIELD_LIFE_STREET_CLEAR_METRES + 1);
    expect(nearestOther).toBeLessThan(FIELD_LIFE_SPACING_METRES + 1);
    expect(furthestStep).toBeCloseTo(FIELD_LIFE_STRIDE_METRES.cow, 6);
  });

  it('moved no animal’s place for it: where each stands is where it stood before it could step', () => {
    // The places are the hash's and the rules', which a stride does not enter:
    // asked with a road that grants no stride anywhere, the same animals stand
    // in the same places, facing the same way, in the same poses.
    const strict: FieldLifeSite = {
      ...SITE,
      // The same answer wherever an animal may be placed, and under the line
      // a stride is held to everywhere else.
      road: (x) => (Math.abs(x) >= FIELD_LIFE_ROAD_CLEAR_METRES ? FIELD_LIFE_ROAD_CLEAR_METRES : 0),
    };
    const still = animalsOf(strict);
    const placed = (animals: readonly FieldLife[]): readonly unknown[] =>
      animals.map(({ x, z, heading, pose, kind, look, beat }) => [
        x,
        z,
        heading,
        pose,
        kind,
        look,
        beat,
      ]);
    expect(placed(still)).toStrictEqual(placed(animalsOf(SITE)));
    expect(still.length).toBeGreaterThan(20);
    for (const each of still) expect(each.stride).toBe(0);
  });
});

describe('#4388 the bones', () => {
  const RIG: FieldAnimalRig = {
    neckRoot: [0, 1, 0.3],
    poll: [0, 1.4, 0.8],
    grazeRadians: 1.2,
    headShare: -0.5,
    earLeft: [0.1, 1.45, 0.85],
    earRight: [-0.1, 1.45, 0.85],
    tail: [0, 1.4, -1.1],
    frontLeft: [0.17, 1, 0.25],
    frontRight: [-0.17, 1, 0.25],
    hindLeft: [0.19, 1.05, -0.85],
    hindRight: [-0.19, 1.05, -0.85],
  };
  const PIECE = { x: 120, y: 7, z: -40, heading: 0.9 };

  /** Where the still corner `(x, y, z)` of the shape is drawn: turned to the heading, at the place. */
  const baked = (x: number, y: number, z: number): [number, number, number] => [
    PIECE.x + z * Math.sin(PIECE.heading) + x * Math.cos(PIECE.heading),
    PIECE.y + y,
    PIECE.z + z * Math.cos(PIECE.heading) - x * Math.sin(PIECE.heading),
  ];

  const bonesAt = (motion: Partial<FieldAnimalMotion>, far = false): Float64Array => {
    const into = new Float64Array(FIELD_ANIMAL_BONES * 16).fill(Number.NaN);
    writeFieldAnimalBones(
      into,
      0,
      PIECE,
      { ...FIELD_ANIMAL_AT_REST, ...motion },
      far ? undefined : RIG,
    );
    return into;
  };

  it('moves nothing of an animal at rest: every bone the identity', () => {
    const bones = bonesAt({});
    for (let bone = 0; bone < FIELD_ANIMAL_BONES; bone += 1) {
      const moved = movedByBone(bones, bone, ...baked(0.2, 0.9, 0.7));
      baked(0.2, 0.9, 0.7).forEach((each, axis) => expect(moved[axis]).toBeCloseTo(each, 9));
    }
  });

  it('steps the whole animal along its heading and turns it about its middle', () => {
    const bones = bonesAt({ ahead: 0.8, rise: 0.1, turn: Math.PI });
    const place = fieldAnimalPlace(PIECE, { ahead: 0.8, rise: 0.1, turn: Math.PI });
    for (let bone = 0; bone < FIELD_ANIMAL_BONES; bone += 1) {
      // Its middle is where the place says, on the risen ground.
      const middle = movedByBone(bones, bone, ...baked(0, 0, 0));
      expect(middle[0]).toBeCloseTo(place.x, 9);
      expect(middle[1]).toBeCloseTo(place.y, 9);
      expect(middle[2]).toBeCloseTo(place.z, 9);
    }
    // Turned right round: its nose, a metre ahead of its middle, is a metre behind.
    const nose = movedByBone(bones, 0, ...baked(0, 0, 1));
    expect(nose[0]).toBeCloseTo(place.x - Math.sin(PIECE.heading), 9);
    expect(nose[2]).toBeCloseTo(place.z - Math.cos(PIECE.heading), 9);
  });

  it('puts the head down about the neck’s root, and turns each part about its own point', () => {
    const bones = bonesAt({
      graze: 1,
      sweep: 0.3,
      nod: 0.1,
      ears: [0.5, 0.5],
      tail: 0.4,
      legs: [0.2, -0.2, -0.2, 0.2],
    });
    const stays = (bone: number, point: readonly [number, number, number]): void => {
      const moved = movedByBone(bones, bone, ...baked(...point));
      baked(...point).forEach((each, axis) => expect(moved[axis]).toBeCloseTo(each, 9));
    };
    // The body is not moved, and each part's own point stays where the part hangs from.
    stays(0, [0.3, 1.1, -0.2]);
    stays(1, RIG.neckRoot);
    stays(5, RIG.tail);
    stays(6, RIG.frontLeft);
    stays(7, RIG.frontRight);
    stays(8, RIG.hindLeft);
    stays(9, RIG.hindRight);
    // The poll goes down and forward with the neck, and the head with it.
    const poll = movedByBone(bones, 1, ...baked(...RIG.poll));
    expect(poll[1]).toBeLessThan(PIECE.y + RIG.poll[1] - 0.3);
    const headPoll = movedByBone(bones, 2, ...baked(...RIG.poll));
    headPoll.forEach((each, axis) => expect(each).toBeCloseTo(poll[axis] as number, 9));
    // An ear hangs from the head: its root is where the head's bone has it.
    const ear = movedByBone(bones, 3, ...baked(...RIG.earLeft));
    movedByBone(bones, 2, ...baked(...RIG.earLeft)).forEach((each, axis) =>
      expect(ear[axis]).toBeCloseTo(each, 9),
    );
    // The two ears flick the same way, back: a point ahead of each root goes
    // out from the head's middle on its own side, as far.
    const aside = (bone: number, root: readonly [number, number, number]): number => {
      const tip: [number, number, number] = [root[0], root[1], root[2] + 0.1];
      const flicked = movedByBone(bones, bone, ...baked(...tip));
      const held = movedByBone(bones, 2, ...baked(...tip));
      // Across the animal: along its own left-to-right axis as the head has it.
      const from = movedByBone(bones, 2, ...baked(root[0] - 1, root[1], root[2]));
      const to = movedByBone(bones, 2, ...baked(root[0] + 1, root[1], root[2]));
      return [0, 1, 2].reduce(
        (sum, axis) =>
          sum +
          ((flicked[axis] as number) - (held[axis] as number)) *
            (((to[axis] as number) - (from[axis] as number)) / 2),
        0,
      );
    };
    const leftEar = aside(3, RIG.earLeft);
    const rightEar = aside(4, RIG.earRight);
    expect(Math.abs(leftEar)).toBeGreaterThan(0.03);
    expect(rightEar).toBeCloseTo(-leftEar, 9);
    // A leg swung forward: its hoof, straight under its top, is ahead of it along the heading.
    const hoof = movedByBone(bones, 6, ...baked(RIG.frontLeft[0], 0, RIG.frontLeft[2]));
    const stood = baked(RIG.frontLeft[0], 0, RIG.frontLeft[2]);
    const forward =
      (hoof[0] - stood[0]) * Math.sin(PIECE.heading) +
      (hoof[2] - stood[2]) * Math.cos(PIECE.heading);
    expect(forward).toBeCloseTo(Math.sin(0.2) * RIG.frontLeft[1], 9);
    // And the one across from it swung back by as much.
    const across = movedByBone(bones, 7, ...baked(RIG.frontRight[0], 0, RIG.frontRight[2]));
    const acrossStood = baked(RIG.frontRight[0], 0, RIG.frontRight[2]);
    expect(
      (across[0] - acrossStood[0]) * Math.sin(PIECE.heading) +
        (across[2] - acrossStood[2]) * Math.cos(PIECE.heading),
    ).toBeCloseTo(-forward, 9);
    // The tail's tip, hung 0.8 m under its root, swings to the animal's left (its +x).
    const tip = movedByBone(bones, 5, ...baked(0, RIG.tail[1] - 0.8, RIG.tail[2]));
    const hung = baked(0, RIG.tail[1] - 0.8, RIG.tail[2]);
    const left =
      (tip[0] - hung[0]) * Math.cos(PIECE.heading) - (tip[2] - hung[2]) * Math.sin(PIECE.heading);
    expect(left).toBeCloseTo(0.8 * Math.sin(0.4), 9);
  });

  it('writes a far animal its body’s bone alone', () => {
    const bones = bonesAt({ ahead: 0.5 }, true);
    expect(Number.isNaN(bones[15] as number)).toBe(false);
    expect(Number.isNaN(bones[16] as number)).toBe(true);
  });

  it('reads a rig only when it is whole', () => {
    const whole = { ...RIG };
    expect(fieldAnimalRigOf(whole)).toStrictEqual(RIG);
    expect(fieldAnimalRigOf(undefined)).toBeUndefined();
    expect(fieldAnimalRigOf('rig')).toBeUndefined();
    expect(fieldAnimalRigOf({ ...whole, poll: [0, 1.4] })).toBeUndefined();
    expect(fieldAnimalRigOf({ ...whole, tail: [0, Number.NaN, 1] })).toBeUndefined();
    expect(fieldAnimalRigOf({ ...whole, grazeRadians: 0 })).toBeUndefined();
    expect(fieldAnimalRigOf({ ...whole, grazeRadians: 4 })).toBeUndefined();
    expect(fieldAnimalRigOf({ ...whole, headShare: 'half' })).toBeUndefined();
    expect(
      fieldAnimalRigOf(
        Object.fromEntries(Object.entries(whole).filter(([name]) => name !== 'earLeft')),
      ),
    ).toBeUndefined();
  });
});
