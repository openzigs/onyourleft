// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people's skeleton, posed — #5034: from a pose (`gait.ts` §`GaitPose`)
 * to the matrix of each of a person's 24 bones, in numbers, a frame.
 *
 * Until #5034 the realistic world's build posed the loaded model with three's
 * own bones and baked every vertex at every phase. A bone here is a place and
 * a turn in two flat arrays; `three-renderer.ts` §`PeopleBelt` poses everybody
 * it draws through {@link posePerson} every frame, and nothing is baked. It
 * allocates nothing once a person's {@link PersonRig} is made.
 *
 * Pure, and names no rendering library.
 */

import type { GaitPose } from './gait';
import { PERSON_BONES } from './people-body';

/** The bones, by the names `process_people.py` §`KEEP` gives them, and the rider's own. */
export const RIG_BONES = [
  'root',
  'spine05',
  'spine04',
  'spine03',
  'spine02',
  'spine01',
  'neck01',
  'head',
  'clavicle.L',
  'upperarm01.L',
  'lowerarm01.L',
  'wrist.L',
  'clavicle.R',
  'upperarm01.R',
  'lowerarm01.R',
  'wrist.R',
  'pelvis.L',
  'upperleg01.L',
  'lowerleg01.L',
  'foot.L',
  'pelvis.R',
  'upperleg01.R',
  'lowerleg01.R',
  'foot.R',
] as const;
export type RigBone = (typeof RIG_BONES)[number];

/** Which bone each hangs from, by its place in {@link RIG_BONES}; the root from none. */
const PARENTS: readonly number[] = [
  -1, 0, 1, 2, 3, 4, 5, 6, 5, 8, 9, 10, 5, 12, 13, 14, 0, 16, 17, 18, 0, 20, 21, 22,
];

/** Where a bone is in {@link RIG_BONES}. */
export function rigBone(name: RigBone): number {
  return RIG_BONES.indexOf(name);
}

/** Every bone that moves with each: itself first, then all under it. */
const MOVED_BY: readonly (readonly number[])[] = RIG_BONES.map((_, bone) =>
  RIG_BONES.map((_, other) => other).filter((other) => {
    for (let at = other; at >= 0; at = PARENTS[at] as number) if (at === bone) return true;
    return false;
  }),
);

/** Which bone each hangs from. For the model's own skeleton to be held to. */
export function rigParent(bone: number): number {
  return PARENTS[bone] ?? -1;
}

/** Numbers a bone's matrix is: three rows of four. */
export const MATRIX_NUMBERS = 12;

/** One person's skeleton at rest, measured off the model — never typed. */
export interface PersonRig {
  /** Each joint's place at rest, three numbers a bone, metres in the model's own frame. */
  readonly joints: Float64Array;
  /** How tall the model is, sole to crown. */
  readonly restHeight: number;
  /** How far out from the side the rest pose holds each arm, radians. */
  readonly held: readonly [number, number];
  /** How bent the rest pose holds each elbow, radians. */
  readonly bent: readonly [number, number];
  /** Points under each foot at rest, four numbers each: the bone that moves it, then its place. */
  readonly soles: Float64Array;
}

const at3 = (from: ArrayLike<number>, bone: number): [number, number, number] => [
  from[bone * 3] ?? 0,
  from[bone * 3 + 1] ?? 0,
  from[bone * 3 + 2] ?? 0,
];

const SIDES = ['L', 'R'] as const;

/** A person's {@link PersonRig} from their joints, their height and their soles. */
export function personRig(
  joints: Float64Array,
  restHeight: number,
  soles: Float64Array,
): PersonRig {
  const arm = (side: 'L' | 'R') => {
    const shoulder = at3(joints, rigBone(`upperarm01.${side}`));
    const elbow = at3(joints, rigBone(`lowerarm01.${side}`));
    const wrist = at3(joints, rigBone(`wrist.${side}`));
    const upper = elbow.map((value, axis) => value - (shoulder[axis] ?? 0));
    const fore = wrist.map((value, axis) => value - (elbow[axis] ?? 0));
    const dot = upper.reduce((sum, value, axis) => sum + value * (fore[axis] ?? 0), 0);
    return {
      held: Math.atan2(Math.abs(upper[0] ?? 0), -(upper[1] ?? 0)),
      bent: Math.acos(Math.min(1, dot / (Math.hypot(...upper) * Math.hypot(...fore)))),
    };
  };
  const [left, right] = SIDES.map(arm) as [ReturnType<typeof arm>, ReturnType<typeof arm>];
  return {
    joints,
    restHeight,
    held: [left.held, right.held],
    bent: [left.bent, right.bent],
    soles,
  };
}

/** How many places along each shoe {@link solesOf} keeps the lowest point of. */
const SOLE_PLACES = 6;

/**
 * What touches the ground: along each foot, from heel to toe, the lowest point
 * of each {@link SOLE_PLACES}th. `points` holds four numbers each — the bone
 * that moves a vertex of the shoes most, and its place at rest.
 */
export function solesOf(points: readonly number[]): Float64Array {
  const out: number[] = [];
  for (const foot of [rigBone('foot.L'), rigBone('foot.R')]) {
    let back = Number.POSITIVE_INFINITY;
    let front = Number.NEGATIVE_INFINITY;
    for (let at = 0; at < points.length; at += 4) {
      if (points[at] !== foot) continue;
      back = Math.min(back, points[at + 3] as number);
      front = Math.max(front, points[at + 3] as number);
    }
    const lowest = new Map<number, number>();
    for (let at = 0; at < points.length; at += 4) {
      if (points[at] !== foot) continue;
      const along = ((points[at + 3] as number) - back) / (front - back || 1);
      const place = Math.min(SOLE_PLACES - 1, Math.floor(along * SOLE_PLACES));
      const known = lowest.get(place);
      if (known === undefined || (points[at + 2] as number) < (points[known + 2] as number)) {
        lowest.set(place, at);
      }
    }
    for (const at of lowest.values()) out.push(...points.slice(at, at + 4));
  }
  return Float64Array.from(out);
}

/** Where a person stands and which way they face, for {@link posePerson}. */
export interface RigPlace {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** About the vertical: 0 faces `+z`. */
  readonly yaw: number;
  /** Metres, sole to crown. */
  readonly height: number;
}

/** The pose in hand: each bone's turn (a quaternion) and its joint's place. */
const turns = new Float64Array(PERSON_BONES * 4);
const places = new Float64Array(PERSON_BONES * 3);

/** Turns `bone`, and all that hangs from it, about an axis of the WORLD through its joint. */
function turnBone(bone: number, x: number, y: number, z: number, angle: number): void {
  if (angle === 0) return;
  const s = Math.sin(angle / 2);
  const tw = Math.cos(angle / 2);
  const tx = x * s;
  const ty = y * s;
  const tz = z * s;
  const px = places[bone * 3] as number;
  const py = places[bone * 3 + 1] as number;
  const pz = places[bone * 3 + 2] as number;
  for (const each of MOVED_BY[bone] as readonly number[]) {
    const q = each * 4;
    const ax = turns[q] as number;
    const ay = turns[q + 1] as number;
    const az = turns[q + 2] as number;
    const aw = turns[q + 3] as number;
    turns[q] = tw * ax + tx * aw + ty * az - tz * ay;
    turns[q + 1] = tw * ay - tx * az + ty * aw + tz * ax;
    turns[q + 2] = tw * az + tx * ay - ty * ax + tz * aw;
    turns[q + 3] = tw * aw - tx * ax - ty * ay - tz * az;
    if (each === bone) continue;
    const at = each * 3;
    const vx = (places[at] as number) - px;
    const vy = (places[at + 1] as number) - py;
    const vz = (places[at + 2] as number) - pz;
    // v + 2w(t × v) + 2(t × (t × v))
    const cx = 2 * (ty * vz - tz * vy);
    const cy = 2 * (tz * vx - tx * vz);
    const cz = 2 * (tx * vy - ty * vx);
    places[at] = px + vx + tw * cx + ty * cz - tz * cy;
    places[at + 1] = py + vy + tw * cy + tz * cx - tx * cz;
    places[at + 2] = pz + vz + tw * cz + tx * cy - ty * cx;
  }
}

const BONE = Object.fromEntries(RIG_BONES.map((name, at) => [name, at])) as Record<RigBone, number>;

/** How far out from the side an arm hangs, radians. */
const HANG = (8 * Math.PI) / 180;

/** The height {@link GaitPose.lift} is given at, metres. */
const LIFT_HEIGHT = 1.75;

/** Puts the person in hand into `pose`, from rest. */
function bend(rig: PersonRig, pose: GaitPose): void {
  turns.fill(0);
  for (let bone = 0; bone < PERSON_BONES; bone += 1) turns[bone * 4 + 3] = 1;
  places.set(rig.joints);
  for (let at = 0; at < 2; at += 1) {
    const side = SIDES[at] as 'L' | 'R';
    const limb = at === 0 ? pose.left : pose.right;
    const sign = at === 0 ? -1 : 1;
    const upperArm = BONE[`upperarm01.${side}`];
    const foreArm = BONE[`lowerarm01.${side}`];
    // The arm down to the side, swung, and its elbow bent.
    turnBone(upperArm, 0, 0, 1, sign * ((rig.held[at] ?? 0) - HANG));
    turnBone(upperArm, 1, 0, 0, -limb.shoulder);
    turnBone(foreArm, 1, 0, 0, (rig.bent[at] ?? 0) - limb.elbow);
    // And the whole arm turned in about the upper arm's own length, so the
    // forearm and hand are carried across the body's front (`gait.ts`
    // §`LimbAngles.carry`) — not held straight out ahead.
    const lx = (places[foreArm * 3] as number) - (places[upperArm * 3] as number);
    const ly = (places[foreArm * 3 + 1] as number) - (places[upperArm * 3 + 1] as number);
    const lz = (places[foreArm * 3 + 2] as number) - (places[upperArm * 3 + 2] as number);
    const length = Math.hypot(lx, ly, lz);
    turnBone(upperArm, lx / length, ly / length, lz / length, -sign * limb.carry);
    // The leg: hip, knee and ankle, in the body's own sagittal plane.
    turnBone(BONE[`upperleg01.${side}`], 1, 0, 0, -limb.hip);
    turnBone(BONE[`lowerleg01.${side}`], 1, 0, 0, limb.knee);
    turnBone(BONE[`foot.${side}`], 1, 0, 0, -limb.ankle);
  }
  // The trunk leans, the head is held level, and the pelvis turns under
  // shoulders that stay square.
  turnBone(BONE.spine05, 1, 0, 0, pose.lean);
  turnBone(BONE.neck01, 1, 0, 0, -pose.lean);
  turnBone(BONE.root, 0, 1, 0, -pose.pelvisTurn);
  turnBone(BONE.spine05, 0, 1, 0, pose.pelvisTurn);
}

/** Each bone's matrix in the model's frame: its turn, about where its joint is now. */
const posed = new Float64Array(PERSON_BONES * MATRIX_NUMBERS);

function matrices(rig: PersonRig): void {
  for (let bone = 0; bone < PERSON_BONES; bone += 1) {
    const q = bone * 4;
    const x = turns[q] as number;
    const y = turns[q + 1] as number;
    const z = turns[q + 2] as number;
    const w = turns[q + 3] as number;
    const m = bone * MATRIX_NUMBERS;
    posed[m] = 1 - 2 * (y * y + z * z);
    posed[m + 1] = 2 * (x * y - z * w);
    posed[m + 2] = 2 * (x * z + y * w);
    posed[m + 4] = 2 * (x * y + z * w);
    posed[m + 5] = 1 - 2 * (x * x + z * z);
    posed[m + 6] = 2 * (y * z - x * w);
    posed[m + 8] = 2 * (x * z - y * w);
    posed[m + 9] = 2 * (y * z + x * w);
    posed[m + 10] = 1 - 2 * (x * x + y * y);
    const j = bone * 3;
    for (let row = 0; row < 3; row += 1) {
      const r = m + row * 4;
      posed[r + 3] =
        (places[j + row] as number) -
        (posed[r] as number) * (rig.joints[j] as number) -
        (posed[r + 1] as number) * (rig.joints[j + 1] as number) -
        (posed[r + 2] as number) * (rig.joints[j + 2] as number);
    }
  }
}

/** The lowest any point of the soles is, in the model's frame, as posed. */
function lowestSole(rig: PersonRig): number {
  let lowest = Number.POSITIVE_INFINITY;
  const { soles } = rig;
  for (let at = 0; at < soles.length; at += 4) {
    const row = (soles[at] as number) * MATRIX_NUMBERS + 4;
    lowest = Math.min(
      lowest,
      (posed[row] as number) * (soles[at + 1] as number) +
        (posed[row + 1] as number) * (soles[at + 2] as number) +
        (posed[row + 2] as number) * (soles[at + 3] as number) +
        (posed[row + 3] as number),
    );
  }
  return lowest;
}

/**
 * A person in `pose`, standing at `place`: each bone's matrix, from the
 * model's rest to the world, written at `at` of `into`, three rows of four a
 * bone. Their lowest sole is on the ground, and a run's flight lifts it after.
 */
export function posePerson(
  rig: PersonRig,
  pose: GaitPose,
  place: RigPlace,
  into: Float32Array,
  at: number,
): void {
  bend(rig, pose);
  matrices(rig);
  const scale = place.height / rig.restHeight;
  const up = place.y + (pose.lift / LIFT_HEIGHT) * place.height - lowestSole(rig) * scale;
  const cos = Math.cos(place.yaw) * scale;
  const sin = Math.sin(place.yaw) * scale;
  for (let bone = 0; bone < PERSON_BONES; bone += 1) {
    const m = bone * MATRIX_NUMBERS;
    for (let column = 0; column < 4; column += 1) {
      const x = posed[m + column] as number;
      const y = posed[m + 4 + column] as number;
      const z = posed[m + 8 + column] as number;
      const last = column === 3;
      into[at + m + column] = cos * x + sin * z + (last ? place.x : 0);
      into[at + m + 4 + column] = scale * y + (last ? up : 0);
      into[at + m + 8 + column] = cos * z - sin * x + (last ? place.z : 0);
    }
  }
}

/**
 * Where a person written by {@link posePerson} stands, read back off their
 * matrices: the pelvis' joint less its own offset from the feet, and their
 * height. What the browser gate holds off the carriageway.
 */
export function standingOf(
  rig: PersonRig,
  from: ArrayLike<number>,
  at: number,
): { readonly x: number; readonly z: number; readonly height: number } {
  const value = (index: number): number => from[at + index] ?? 0;
  const [jx, jy, jz] = at3(rig.joints, 0);
  const row = (first: number): number =>
    value(first) * jx + value(first + 1) * jy + value(first + 2) * jz + value(first + 3);
  const scale = Math.hypot(value(4), value(5), value(6));
  // The pelvis' own turn about the vertical is a few degrees, over centimetres.
  const cos = value(0);
  const sin = value(2);
  return {
    x: row(0) - (cos * jx + sin * jz),
    z: row(8) - (cos * jz - sin * jx),
    height: scale * rig.restHeight,
  };
}
