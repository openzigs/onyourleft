// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the animals in the fields move — #4388, the owner's ruling of
 * 2026-12-14: once the cows and sheep were modelled (#4387) they were to read
 * as alive from the bike. An animal idles: it grazes with its head going down
 * and up, now and then lifts its head right up, sweeps its muzzle across the
 * grass or looks round, flicks an ear, swings its tail, and rarely takes a
 * slow step or turns round where it stands.
 *
 * ⚠️ **Scenery, as `field-life.ts` is**: nothing here is read by a
 * simulation, a score or the trainer. It answers one question, on the frame's
 * clock: how is this animal held NOW.
 *
 * ## Stateless, on the ride's clock
 *
 * {@link fieldAnimalMotion} is a function of the clock's seconds and the
 * animal's own hash (`field-life.ts` §`FieldLife.beat`), and of nothing kept
 * between frames: the same animal at the same second is held the same way on
 * every ask, a held ride holds it, and an animal that leaves the frame and
 * comes back is where it would have been.
 *
 * ## Never in lockstep
 *
 * Every period and every phase is drawn from the animal's own hash, each from
 * a stream of its own (`seeded.ts` §`uniformFrom`): the length of its cycle,
 * where in it the clock's nought falls, how long each ear waits, how fast its
 * tail swings. Two animals of one herd share a coat and nothing else, so they
 * neither start together nor stay together.
 *
 * ## What a cycle is
 *
 * An animal's time is cut into cycles of {@link CYCLE_SECONDS} (its own
 * length). In each, by the cycle's own hash:
 *
 * - a GRAZING animal lifts its head once: usually part of the way
 *   ({@link PART_LIFT}), and in {@link FULL_LIFT_SHARE} of cycles right up,
 *   holds it, and lowers it again;
 * - an animal standing HEAD UP looks another way, and in {@link DIP_SHARE} of
 *   cycles puts its head down to the grass for a few seconds;
 * - and every {@link MOVE_EVERY_CYCLES}th cycle (its own count) it MOVES: in
 *   turn, a step forward along its heading, a turn round where it stands, a
 *   step back to where it was placed, and a turn round again.
 *
 * ## It never leaves its place
 *
 * A step is `field-life.ts` §`FieldLife.stride` long at most, forward along
 * the animal's own heading from where it was placed, and back. The planner
 * grants a stride only where every point of it passes the rules the place
 * itself passed (the field's edge, the land mask, the road, the streets and
 * paths, the other animals and THEIR strides); with none granted the animal
 * turns where it stands and never steps. A turn is about the animal's middle,
 * the point the rules were asked about. {@link fieldAnimalPlace} is where it
 * stands at a moment, and `field-life-motion.test.ts` holds the rules at
 * every one.
 *
 * ## Drawn by bones
 *
 * {@link writeFieldAnimalBones} turns a moment into one matrix a part
 * ({@link FIELD_ANIMAL_PARTS}), each the move of a corner from where the
 * still animal is drawn to where the moving one is, in the corridor's metres.
 * `three-renderer.ts` §`FieldLifeBelt` hands them to its one skinned mesh, so
 * the animals are still one draw call and nothing is rebuilt as they move.
 * The points and the angle come from the shape's own file
 * ({@link fieldAnimalRigOf}: `tools/realistic/blender/process_field_life.py`
 * step 6), so the head goes down by the turn the modelled grazing pose was
 * made with, and `field-life-belt.test.ts` holds the two equal.
 */

import type { FieldLife } from './field-life';
import { mixInto, uniformFrom } from './seeded';

/**
 * The parts of an animal that move, in the order the shape's file numbers
 * them (`process_field_life.py` §`PART_IDS`): a corner's part is its bone. The
 * body is the whole animal's step and turn, and every other part moves with
 * it.
 */
export const FIELD_ANIMAL_PARTS = [
  'body',
  'neck',
  'head',
  'ear-left',
  'ear-right',
  'tail',
  'front-left',
  'front-right',
  'hind-left',
  'hind-right',
] as const;

/** How many matrices a moving near animal takes: one a part. */
export const FIELD_ANIMAL_BONES = FIELD_ANIMAL_PARTS.length;

/**
 * The steps a part's number is written in, in the fourth channel of a
 * corner's colour: part ÷ 15, a 16-bit fraction that reads back exactly.
 */
export const FIELD_ANIMAL_PART_STEPS = 15;

/** A point in a shape's own frame, metres: `x` to its left, `y` up, `z` to its nose. */
export type RigPoint = readonly [number, number, number];

/** Where an animal's parts turn, and by how much its neck goes down to graze. */
export interface FieldAnimalRig {
  readonly neckRoot: RigPoint;
  readonly poll: RigPoint;
  /** The neck's turn down about its root that puts the muzzle at the grass, radians. */
  readonly grazeRadians: number;
  /** The head's turn about the poll as a share of the neck's: negative, back up. */
  readonly headShare: number;
  readonly earLeft: RigPoint;
  readonly earRight: RigPoint;
  readonly tail: RigPoint;
  readonly frontLeft: RigPoint;
  readonly frontRight: RigPoint;
  readonly hindLeft: RigPoint;
  readonly hindRight: RigPoint;
}

const RIG_POINTS = [
  'neckRoot',
  'poll',
  'earLeft',
  'earRight',
  'tail',
  'frontLeft',
  'frontRight',
  'hindLeft',
  'hindRight',
] as const;

/**
 * A shape's rig as its file's node carries it (`extras.rig`), or `undefined`
 * where it carries none or one that is not whole: every point three finite
 * numbers, the grazing turn between nought and a half turn. An animal with no
 * rig is drawn still.
 */
export function fieldAnimalRigOf(extras: unknown): FieldAnimalRig | undefined {
  if (typeof extras !== 'object' || extras === null) return undefined;
  const from = extras as Readonly<Record<string, unknown>>;
  const points: Record<string, RigPoint> = {};
  for (const name of RIG_POINTS) {
    const point = from[name];
    if (
      !Array.isArray(point) ||
      point.length !== 3 ||
      !point.every((each) => typeof each === 'number' && Number.isFinite(each))
    ) {
      return undefined;
    }
    points[name] = [point[0] as number, point[1] as number, point[2] as number];
  }
  const graze = from['grazeRadians'];
  const share = from['headShare'];
  if (typeof graze !== 'number' || !(graze > 0) || !(graze < Math.PI)) return undefined;
  if (typeof share !== 'number' || !Number.isFinite(share)) return undefined;
  return {
    ...(points as Record<(typeof RIG_POINTS)[number], RigPoint>),
    grazeRadians: graze,
    headShare: share,
  };
}

/** How an animal is held at one moment. Angles in radians. */
export interface FieldAnimalMotion {
  /** How far down its head is: 0 held up, 1 its muzzle at the grass. */
  readonly graze: number;
  /** Its neck's turn to its left about the upright through its root: a muzzle sweeping the grass, a look round. */
  readonly sweep: number;
  /** Its head's own nod about the poll, on top of the grazing turn: cropping, chewing. */
  readonly nod: number;
  /** Each ear's flick back, left then right. */
  readonly ears: readonly [number, number];
  /** Its tail's swing to its left about its root. */
  readonly tail: number;
  /** Each leg's swing forward about its top: front left, front right, hind left, hind right. */
  readonly legs: readonly [number, number, number, number];
  /** How far along its own heading from where it was placed it stands, metres: 0 to its stride. */
  readonly ahead: number;
  /** How far the ground under it there is above the ground where it was placed, metres. */
  readonly rise: number;
  /** How far it has turned to its left from its heading. */
  readonly turn: number;
}

/** An animal standing as it was placed and modelled: head up, nothing turned. */
export const FIELD_ANIMAL_AT_REST: FieldAnimalMotion = Object.freeze({
  graze: 0,
  sweep: 0,
  nod: 0,
  ears: [0, 0] as const,
  tail: 0,
  legs: [0, 0, 0, 0] as const,
  ahead: 0,
  rise: 0,
  turn: 0,
});

/** A grazing animal standing as it was placed: {@link FIELD_ANIMAL_AT_REST} with its head down. */
const GRAZING_AT_REST: FieldAnimalMotion = Object.freeze({ ...FIELD_ANIMAL_AT_REST, graze: 1 });

/** How long one animal's cycle is, seconds: between **9** and **16**, by its hash. */
export const CYCLE_SECONDS = { least: 9, most: 16 } as const;

/** The share of a grazing animal's cycles in which it lifts its head right up: **0.35**. */
export const FULL_LIFT_SHARE = 0.35;

/** How far up a grazing animal's head comes otherwise, as a share of right up: **0.3** to **0.55**. */
export const PART_LIFT = { least: 0.3, most: 0.55 } as const;

/** The share of a head-up animal's cycles in which it puts its head down to the grass: **0.4**. */
export const DIP_SHARE = 0.4;

/** How long a head takes to come up and to go down, seconds. */
const HEAD_UP_SECONDS = 1.2;
const HEAD_DOWN_SECONDS = 1.6;

/** How long a lifted head is held, and a dipped one, seconds. */
const LIFT_HOLD = { least: 1.5, most: 4.5 } as const;
const DIP_HOLD = { least: 3, most: 6 } as const;

/** How far a head-up animal looks to either side at most, radians: **0.45**, about 26°. */
const LOOK_MOST = 0.45;

/** How long it takes to look another way, seconds. */
const LOOK_SECONDS = 2.5;

/** How far a grazing muzzle sweeps to either side, radians, and how long a sweep takes, seconds. */
const GRAZE_SWEEP = 0.16;
const GRAZE_SWEEP_SECONDS = { least: 5, most: 8 } as const;

/** The head's cropping nod, radians, and how often, a second. */
const NOD = 0.07;
const NOD_HERTZ = 1.4;

/** An ear's flick, radians; how long one takes; and how long an ear waits for its next, seconds. */
const EAR_FLICK = 0.6;
const EAR_FLICK_SECONDS = 0.35;
const EAR_WAIT = { least: 2.5, most: 6.5 } as const;

/** The tail's idle swing, radians, and one swing's length, seconds. */
const TAIL_SWING = 0.1;
const TAIL_SWING_SECONDS = { least: 2.4, most: 3.8 } as const;

/** The tail's swish: how far, how many times a second, how long, and how long between, seconds. */
const TAIL_SWISH = 0.5;
const TAIL_SWISH_HERTZ = 2;
const TAIL_SWISH_SECONDS = 1.2;
const TAIL_SWISH_WAIT = { least: 5, most: 9 } as const;

/**
 * How many cycles pass between an animal's moves: **5** to **8**, by its
 * hash, so one animal steps or turns about once in one to two minutes and a
 * herd shows one now and then.
 */
export const MOVE_EVERY_CYCLES = { least: 5, most: 8 } as const;

/** How fast an animal steps, metres a second, and how long one pace is, metres. */
const WALK = {
  cow: { speed: 0.25, pace: 0.5 },
  sheep: { speed: 0.2, pace: 0.3 },
} as const;

/** How long a turn round takes, seconds, and how many paces its feet shuffle. */
const TURN = { cow: { seconds: 7, paces: 3 }, sheep: { seconds: 5, paces: 3 } } as const;

/** A leg's swing in a step, radians: about 0.2 m at a cow's hoof. */
const LEG_SWING = 0.2;

/** How far a moving animal brings its head up off the grass, as a share. */
const MOVING_HEAD = 0.55;

/** The streams of an animal's hash, one a quantity (`seeded.ts` §`uniformFrom`'s warning). */
const STREAM = {
  cycle: 0,
  phase: 1,
  nod: 2,
  sweepLength: 3,
  sweepPhase: 4,
  earWait: 5,
  earPhase: 7,
  tailLength: 9,
  tailPhase: 10,
  swishWait: 11,
  swishPhase: 12,
  moveEvery: 13,
  moveFirst: 14,
} as const;

/** The streams of one cycle's hash. */
const IN_CYCLE = { start: 0, hold: 1, which: 2, depth: 3, look: 4 } as const;

/** The keys an ear's and the tail's own cycles are hashed under, apart from the head's. */
const EAR_KEY = 0x4388_0100;
const SWISH_KEY = 0x4388_0200;

const between = (range: { readonly least: number; readonly most: number }, share: number): number =>
  range.least + (range.most - range.least) * share;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Hermite's ease: 0 at 0, 1 at 1, level at both. */
const eased = (share: number): number => {
  const t = clamp01(share);
  return t * t * (3 - 2 * t);
};

/**
 * A raised window: 0 before `start`, eased up over `up` seconds, 1 for `hold`,
 * eased down over `down`, 0 after.
 */
function windowAt(at: number, start: number, up: number, hold: number, down: number): number {
  const since = at - start;
  if (since <= 0) return 0;
  if (since < up) return eased(since / up);
  if (since < up + hold) return 1;
  return 1 - eased((since - up - hold) / down);
}

/** Where the clock is in a repeating cycle of `length` seconds begun `phase` of a cycle early. */
function cycleAt(
  seconds: number,
  length: number,
  phase: number,
): { readonly cycle: number; readonly into: number } {
  const clock = seconds + length * phase;
  const cycle = Math.floor(clock / length);
  return { cycle, into: clock - cycle * length };
}

/** What {@link fieldAnimalMotion} reads of a piece. */
export type FieldAnimal = Pick<FieldLife, 'kind' | 'pose' | 'beat' | 'stride' | 'rise'>;

/**
 * The animal's whole cycle: its length and where the clock is in it. Exported
 * for `field-life-motion.test.ts`, which asks every cycle's two ends by it.
 */
export function fieldAnimalCycleAt(
  seconds: number,
  beat: number,
): { readonly length: number; readonly cycle: number; readonly into: number } {
  const length = fieldAnimalCycleSeconds(beat);
  return { length, ...cycleAt(seconds, length, uniformFrom(beat, STREAM.phase)) };
}

/**
 * How long the cycle of the animal with the hash `beat` is, seconds: within
 * {@link CYCLE_SECONDS}. Exported for `field-life-motion.test.ts`, which
 * picks by it the animals whose cycles are too short for a whole dip.
 */
export function fieldAnimalCycleSeconds(beat: number): number {
  return between(CYCLE_SECONDS, uniformFrom(beat, STREAM.cycle));
}

/**
 * How far a grazing animal's head is lifted, 0 to 1, `into` its cycle of
 * `length` seconds — and how far a head-up animal's is dipped. One window a
 * cycle, begun where the cycle's hash says and over before the cycle is.
 */
function headWindow(grazing: boolean, hash: number, length: number, into: number): number {
  const which = uniformFrom(hash, IN_CYCLE.which);
  if (!grazing && which >= DIP_SHARE) return 0;
  const up = grazing ? HEAD_UP_SECONDS : HEAD_DOWN_SECONDS;
  const down = grazing ? HEAD_DOWN_SECONDS : HEAD_UP_SECONDS;
  // Held no longer than the cycle has room for, half a second clear at each
  // end: a dip's longest hold (6 s) with its way down and up is 8.8 s, more
  // than the 8 s a 9 s cycle has, and a window cut off by the cycle's end is
  // a head that pops up in one frame.
  const hold = Math.min(
    between(grazing ? LIFT_HOLD : DIP_HOLD, uniformFrom(hash, IN_CYCLE.hold)),
    length - 1 - up - down,
  );
  const start = 0.5 + uniformFrom(hash, IN_CYCLE.start) * (length - 1 - up - hold - down);
  const depth = !grazing
    ? 1
    : which < FULL_LIFT_SHARE
      ? 1
      : between(PART_LIFT, uniformFrom(hash, IN_CYCLE.depth));
  return depth * windowAt(into, start, up, hold, down);
}

/** One flick or swish in a cycle of its own: 0 to 1 through it, or `undefined` outside it. */
function burstAt(
  seconds: number,
  beat: number,
  key: number,
  wait: number,
  phase: number,
  lasts: number,
): number | undefined {
  const { cycle, into } = cycleAt(seconds, wait, phase);
  const start = uniformFrom(mixInto(mixInto(beat, key), cycle), 0) * (wait - lasts);
  const through = (into - start) / lasts;
  return through > 0 && through < 1 ? through : undefined;
}

/** Where an animal is in its moves: how far along its stride, how far turned, and its gait. */
function moveAt(
  kind: 'cow' | 'sheep',
  stride: number,
  beat: number,
  cycle: number,
  into: number,
): {
  readonly along: number;
  readonly turn: number;
  readonly moving: number;
  readonly gait: number;
} {
  const every =
    MOVE_EVERY_CYCLES.least +
    Math.floor(
      uniformFrom(beat, STREAM.moveEvery) * (MOVE_EVERY_CYCLES.most - MOVE_EVERY_CYCLES.least + 1),
    );
  const first = Math.floor(uniformFrom(beat, STREAM.moveFirst) * every);
  // The moves so far, this cycle's among them, and the cycle the last began in.
  const moves = Math.floor((cycle + first) / every);
  const began = moves * every - first;
  const act = ((moves % 4) + 4) % 4;
  const turning = act === 1 || act === 3;
  const seconds = turning ? TURN[kind].seconds : stride / WALK[kind].speed;
  const through = began === cycle && seconds > 0 ? clamp01(into / seconds) : 1;
  const done = eased(through);
  const along = act === 0 ? done : act === 1 ? 1 : act === 2 ? 1 - done : 0;
  const turn =
    act === 0 ? 0 : act === 1 ? Math.PI * done : act === 2 ? Math.PI : Math.PI * (1 + done);
  if (through >= 1 || (!turning && stride <= 0)) return { along, turn, moving: 0, gait: 0 };
  const moving = Math.sin(Math.PI * through);
  const paces = turning ? TURN[kind].paces : Math.max(1, Math.round(stride / WALK[kind].pace));
  return { along, turn, moving, gait: moving * Math.sin(2 * Math.PI * paces * through) };
}

/**
 * How `animal` is held at `seconds` on the frame's clock — #4388. A function
 * of the two and nothing else. A bale, and an animal with no hash of its own,
 * is {@link FIELD_ANIMAL_AT_REST} but for its pose: a grazing one has its
 * head down.
 */
export function fieldAnimalMotion(seconds: number, animal: FieldAnimal): FieldAnimalMotion {
  if (animal.kind === 'bale') return FIELD_ANIMAL_AT_REST;
  const grazing = animal.pose === 'grazing';
  if (animal.beat === undefined) {
    return grazing ? GRAZING_AT_REST : FIELD_ANIMAL_AT_REST;
  }
  const beat = animal.beat;
  const at = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const stride = Math.max(0, animal.stride ?? 0);
  const { length, cycle, into } = fieldAnimalCycleAt(at, beat);
  const hash = mixInto(beat, cycle);

  const move = moveAt(animal.kind, stride, beat, cycle, into);
  const window = headWindow(grazing, hash, length, into);
  // A moving animal brings its head up off the grass to see where it steps.
  const graze = Math.min(grazing ? 1 - window : window, 1 - MOVING_HEAD * move.moving);

  // Head up, it looks where this cycle's hash says, turning there from where
  // the last cycle's said; head down, its muzzle sweeps the grass.
  const lookOf = (of: number): number =>
    (uniformFrom(mixInto(beat, of), IN_CYCLE.look) * 2 - 1) * LOOK_MOST;
  const before = lookOf(cycle - 1);
  const look = before + (lookOf(cycle) - before) * eased(into / LOOK_SECONDS);
  const sweepLength = between(GRAZE_SWEEP_SECONDS, uniformFrom(beat, STREAM.sweepLength));
  const sweeping =
    GRAZE_SWEEP * Math.sin(2 * Math.PI * (at / sweepLength + uniformFrom(beat, STREAM.sweepPhase)));
  const sweep = graze * sweeping + (1 - graze) * look;

  const nod =
    NOD *
    (0.3 + 0.7 * graze) *
    Math.sin(2 * Math.PI * (NOD_HERTZ * at + uniformFrom(beat, STREAM.nod)));

  const ear = (side: 0 | 1): number => {
    const through = burstAt(
      at,
      beat,
      EAR_KEY + side,
      between(EAR_WAIT, uniformFrom(beat, STREAM.earWait + side)),
      uniformFrom(beat, STREAM.earPhase + side),
      EAR_FLICK_SECONDS,
    );
    return through === undefined ? 0 : EAR_FLICK * Math.sin(Math.PI * through);
  };

  const swish = burstAt(
    at,
    beat,
    SWISH_KEY,
    between(TAIL_SWISH_WAIT, uniformFrom(beat, STREAM.swishWait)),
    uniformFrom(beat, STREAM.swishPhase),
    TAIL_SWISH_SECONDS,
  );
  const tail =
    TAIL_SWING *
      Math.sin(
        2 *
          Math.PI *
          (at / between(TAIL_SWING_SECONDS, uniformFrom(beat, STREAM.tailLength)) +
            uniformFrom(beat, STREAM.tailPhase)),
      ) +
    (swish === undefined
      ? 0
      : TAIL_SWISH *
        Math.sin(Math.PI * swish) *
        Math.sin(2 * Math.PI * TAIL_SWISH_HERTZ * TAIL_SWISH_SECONDS * swish));

  const swing = LEG_SWING * move.gait;
  return {
    graze,
    sweep,
    nod,
    ears: [ear(0), ear(1)],
    tail,
    // A walk's diagonal pairs: a front leg swings with the hind leg across from it.
    legs: [swing, -swing, -swing, swing],
    ahead: stride * move.along,
    rise: (animal.rise ?? 0) * move.along,
    turn: move.turn,
  };
}

/**
 * Where a moving animal's middle is and which way it faces, in the corridor's
 * metres: `motion.ahead` along the heading it was placed with, on the ground
 * there, turned `motion.turn` to its left.
 */
export function fieldAnimalPlace(
  piece: Pick<FieldLife, 'x' | 'y' | 'z' | 'heading'>,
  motion: Pick<FieldAnimalMotion, 'ahead' | 'rise' | 'turn'>,
): { readonly x: number; readonly y: number; readonly z: number; readonly heading: number } {
  return {
    x: piece.x + Math.sin(piece.heading) * motion.ahead,
    y: piece.y + motion.rise,
    z: piece.z + Math.cos(piece.heading) * motion.ahead,
    heading: piece.heading + motion.turn,
  };
}

// ---------------------------------------------------------------------------
// The bones. A matrix is sixteen numbers, a column at a time, as three keeps
// one, and all of them rigid: a turn and a shift.
// ---------------------------------------------------------------------------

type Matrix = Float64Array;

const matrix = (): Matrix => new Float64Array(16);

/** `out = a × b`; `out` may be neither. */
function multiply(out: Matrix, a: Matrix, b: Matrix): Matrix {
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) {
        sum += (a[k * 4 + row] as number) * (b[column * 4 + k] as number);
      }
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/**
 * A right-handed turn of `angle` about the `axis` (0 `x`, 1 `y`, 2 `z`)
 * through `(px, py, pz)`, then a shift of `(tx, ty, tz)`.
 */
function turnAbout(
  out: Matrix,
  axis: 0 | 1 | 2,
  angle: number,
  px: number,
  py: number,
  pz: number,
  tx = 0,
  ty = 0,
  tz = 0,
): Matrix {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  const a = ((axis + 1) % 3) as 0 | 1 | 2;
  const b = ((axis + 2) % 3) as 0 | 1 | 2;
  out[a * 4 + a] = c;
  out[a * 4 + b] = s;
  out[b * 4 + a] = -s;
  out[b * 4 + b] = c;
  // p − R·p, so the point it turns about stays where it is.
  const turned = (row: number): number =>
    (out[row] as number) * px + (out[4 + row] as number) * py + (out[8 + row] as number) * pz;
  out[12] = px - turned(0) + tx;
  out[13] = py - turned(1) + ty;
  out[14] = pz - turned(2) + tz;
  return out;
}

const WORLD = matrix();
const WORLD_BACK = matrix();
const ROOT = matrix();
const BODY = matrix();
const NECK = matrix();
const HEAD = matrix();
const A = matrix();
const B = matrix();
const C = matrix();

/**
 * Writes `piece`'s bones at `motion` into `into` from matrix `at` on, sixteen
 * numbers each, a column at a time: {@link FIELD_ANIMAL_BONES} of them in
 * {@link FIELD_ANIMAL_PARTS}' order where `rig` is given, and its body's
 * alone where it is not (a far animal, which only steps and turns).
 *
 * Each is the move of a corner of the STILL animal as the belt bakes it — the
 * shape's own corner turned to the piece's heading and stood at its place —
 * to where the moving animal has it, so an animal at
 * {@link FIELD_ANIMAL_AT_REST} is sixteen numbers of the identity a part.
 */
export function writeFieldAnimalBones(
  into: { [at: number]: number },
  at: number,
  piece: Pick<FieldLife, 'x' | 'y' | 'z' | 'heading'>,
  motion: FieldAnimalMotion,
  rig: FieldAnimalRig | undefined,
): void {
  // The shape's frame to the corridor's, and back.
  turnAbout(WORLD, 1, piece.heading, 0, 0, 0, piece.x, piece.y, piece.z);
  turnAbout(A, 1, -piece.heading, 0, 0, 0);
  turnAbout(B, 1, 0, 0, 0, 0, -piece.x, -piece.y, -piece.z);
  multiply(WORLD_BACK, A, B);
  // The whole animal: turned about its middle, then stepped along its nose.
  turnAbout(ROOT, 1, motion.turn, 0, 0, 0, 0, motion.rise, motion.ahead);
  multiply(BODY, WORLD, ROOT);
  const write = (part: number, local: Matrix | undefined): void => {
    const moved = local === undefined ? BODY : multiply(C, BODY, local);
    const out = multiply(B, moved, WORLD_BACK);
    for (let each = 0; each < 16; each += 1) into[(at + part) * 16 + each] = out[each] as number;
  };
  write(0, undefined);
  if (rig === undefined) return;
  const [nx, ny, nz] = rig.neckRoot;
  const [px, py, pz] = rig.poll;
  const down = motion.graze * rig.grazeRadians;
  // The neck: down about its root, then swept about the upright through it.
  multiply(NECK, turnAbout(A, 1, motion.sweep, nx, ny, nz), turnAbout(B, 0, down, nx, ny, nz));
  write(1, NECK);
  // The head: with the neck, and about the poll by its share of the turn.
  multiply(HEAD, NECK, turnAbout(A, 0, down * rig.headShare + motion.nod, px, py, pz));
  write(2, HEAD);
  // An ear lies out to its side: a flick turns it back about the upright.
  write(3, multiply(A, HEAD, turnAbout(B, 1, motion.ears[0], ...rig.earLeft)));
  write(4, multiply(A, HEAD, turnAbout(B, 1, -motion.ears[1], ...rig.earRight)));
  // The tail hangs: it swings across about the line of the back.
  write(5, turnAbout(A, 2, motion.tail, ...rig.tail));
  // A leg swings forward about the line across the animal through its top.
  write(6, turnAbout(A, 0, -motion.legs[0], ...rig.frontLeft));
  write(7, turnAbout(A, 0, -motion.legs[1], ...rig.frontRight));
  write(8, turnAbout(A, 0, -motion.legs[2], ...rig.hindLeft));
  write(9, turnAbout(A, 0, -motion.legs[3], ...rig.hindRight));
}

/**
 * `matrix` number `at` of `from`, applied to a point: where a still corner is
 * drawn.
 *
 * @test-facing `field-life-motion.test.ts` reads the bones back by it; the view's skinning is three's own
 */
export function movedByBone(
  from: { readonly [at: number]: number },
  at: number,
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  const m = (each: number): number => from[at * 16 + each] as number;
  return [
    m(0) * x + m(4) * y + m(8) * z + m(12),
    m(1) * x + m(5) * y + m(9) * z + m(13),
    m(2) * x + m(6) * y + m(10) * z + m(14),
  ];
}
