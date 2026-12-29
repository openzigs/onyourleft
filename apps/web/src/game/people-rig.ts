// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people's skeleton, posed — #5034: from what somebody is doing to the
 * matrix of each of their {@link PERSON_BONES} bones, in numbers, a frame.
 *
 * ## Walking and standing are the library's own
 *
 * Somebody walking goes by one of Microsoft Rocketbox's walks (ADR 0121), and
 * somebody standing by one of its idles: `people-file.ts` §`PeopleClip`, every
 * bone's turn from rest, a sample every thirtieth of a second. A walk is not
 * played by the clock: where in it somebody is follows from how far they have
 * gone, so a foot that is down stays where it is ({@link walkFor}).
 *
 * Running, sitting, and the arms that clap, wave and cheer (#5035) are this
 * project's own, written in code (`gait.ts`): the library has them too, but
 * only the clips #5034 names were fetched. {@link bend} puts one on the same
 * skeleton as the same thing, a turn from rest a bone, and a greeting's arms
 * are laid over the idle by {@link greet}, which goes on under them.
 *
 * A pose is therefore {@link Stance} — turns and where the pelvis is — whoever
 * made it, and {@link stand} is the one way from it to bones: each joint hangs
 * from its parent's, and the lowest of the soles is on the ground.
 *
 * Posing somebody who walks, stands or looks round makes no object and no
 * array; a pose of `gait.ts`, which a runner, a sitter and a greeting have, is a
 * few small objects a person a frame. Pure, and names no rendering library.
 */

import {
  gaitPose,
  greetingArm,
  isGait,
  isGreeting,
  stillPose,
  type GaitPose,
  type Greeting,
  type LimbAngles,
  type Motion,
} from './gait';
import { PERSON_BONES } from './people-body';
import type { PeopleClip, PersonBuild } from './people-file';
import { uniformFrom } from './seeded';

/** The bones, by the library's own names, in the order a vertex names them. */
export const PERSON_BONE_NAMES = [
  'Pelvis',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'L Clavicle',
  'L UpperArm',
  'L Forearm',
  'L Hand',
  'L Finger0',
  'L Finger2',
  'L Finger21',
  'L Thigh',
  'L Calf',
  'L Foot',
  'L Toe0',
  'R Clavicle',
  'R UpperArm',
  'R Forearm',
  'R Hand',
  'R Finger0',
  'R Finger2',
  'R Finger21',
  'R Thigh',
  'R Calf',
  'R Foot',
  'R Toe0',
] as const;
type PersonBone = (typeof PERSON_BONE_NAMES)[number];

/** Which bone's joint each hangs from in the library, by its place above; the pelvis from none. */
export const PERSON_PARENTS: readonly number[] = [
  -1, 0, 1, 2, 3, 4, 4, 6, 7, 8, 9, 9, 11, 1, 13, 14, 15, 4, 17, 18, 19, 20, 20, 22, 1, 24, 25, 26,
];

const BONE = Object.fromEntries(PERSON_BONE_NAMES.map((name, at) => [name, at])) as Record<
  PersonBone,
  number
>;

/**
 * Every bone that turns with each: itself, then all under it. The library
 * hangs the thighs from the spine and the collar-bones from the neck; a body
 * that leans or nods does not take its legs or its arms along.
 */
const TURNS_WITH: readonly (readonly number[])[] = PERSON_BONE_NAMES.map((_, bone) =>
  PERSON_BONE_NAMES.flatMap((name, other) => {
    const above = (at: number): number =>
      /Thigh/.test(PERSON_BONE_NAMES[at] ?? '')
        ? BONE.Pelvis
        : /Clavicle/.test(PERSON_BONE_NAMES[at] ?? '')
          ? BONE.Spine2
          : (PERSON_PARENTS[at] ?? -1);
    for (let at: number = BONE[name]; at >= 0; at = above(at)) if (at === bone) return [other];
    return [];
  }),
);

const SIDES = ['L', 'R'] as const;
const forearm = new Float64Array(3);

/** Numbers a bone's matrix is: three rows of four. */
export const MATRIX_NUMBERS = 12;

/** One person's skeleton at rest, out of the file — never typed. */
export interface PersonRig {
  readonly build: PersonBuild;
  /** Each joint's place at rest, three numbers a bone, metres in the model's own frame. */
  readonly joints: Float64Array;
  /** How tall the model is, sole to crown. */
  readonly restHeight: number;
  /** How far out from the side the rest pose holds each arm, radians. */
  readonly held: number;
  /** #5035: how much further out than the whole arm its forearm is held there, radians. */
  readonly bent: number;
  /** #5035: how far the upper arms turn in for the two palms to meet in a clap, radians. */
  readonly meet: number;
  /** Points under each foot at rest, four numbers each: the bone that moves it, then its place. */
  readonly soles: Float64Array;
}

/** A person's {@link PersonRig}. The two arms of either skeleton rest alike. */
export function personRig(
  build: PersonBuild,
  joints: ArrayLike<number>,
  restHeight: number,
  soles: ArrayLike<number>,
): PersonRig {
  const [shoulder, elbow, wrist] = [
    BONE['L UpperArm'] * 3,
    BONE['L Forearm'] * 3,
    BONE['L Hand'] * 3,
  ];
  /** How far out from straight down the second of two joints is from the first. */
  const out = (from: number, to: number): number =>
    Math.atan2(
      (joints[to] ?? 0) - (joints[from] ?? 0),
      (joints[from + 1] ?? 0) - (joints[to + 1] ?? 0),
    );
  const held = out(shoulder, wrist);
  const rig = {
    build,
    joints: Float64Array.from(joints),
    restHeight,
    held,
    bent: out(elbow, wrist) - held,
    meet: 0,
    soles: Float64Array.from(soles),
  };
  return { ...rig, meet: palmsMeet(rig) };
}

/** Half of what is between the two wrists as the palms meet, metres. */
const HALF_PALMS = 0.03;

/** The {@link PersonRig.meet} of somebody's own arms and shoulders. */
function palmsMeet(rig: PersonRig): number {
  const { left } = stillPose('clap', 0.5);
  let [apart, across] = [0, Math.PI / 2];
  for (let step = 0; step < 20; step += 1) {
    const carry = (apart + across) / 2;
    const { turns } = stance();
    for (let bone = 0; bone < PERSON_BONES; bone += 1) turns[bone * 4 + 3] = 1;
    bendArm(rig, turns, 'L', { ...left, carry });
    let x = rig.joints[BONE['L UpperArm'] * 3] as number;
    for (const [from, to] of [
      [BONE['L UpperArm'], BONE['L Forearm']],
      [BONE['L Forearm'], BONE['L Hand']],
    ] as const) {
      const arm = [0, 1, 2].map(
        (axis) => (rig.joints[to * 3 + axis] as number) - (rig.joints[from * 3 + axis] as number),
      ) as [number, number, number];
      turnInto(turns, from * 4, ...arm, forearm, 0);
      x += forearm[0] as number;
    }
    if (x > HALF_PALMS) apart = carry;
    else across = carry;
  }
  return across;
}

/** What somebody is doing, for {@link posePerson}. */
export interface PersonDoing {
  /** Who they are, the same number every frame. */
  readonly id: number;
  readonly gait: Motion;
  /** Where in a pose of `gait.ts` they are, `[0, 1)`. */
  readonly phase: number;
  /** Metres a second they go. */
  readonly pace: number;
  /** Metres they have gone, or, going nowhere, the ride's seconds. */
  readonly clock: number;
  /** #5035: how far into a greeting they are (`people-acts.ts`), 0 to 1: wholly, where not said. */
  readonly greet?: number;
  /** How far round their head is, radians to their left; ahead, where not said. */
  readonly gaze?: number;
}

/** Where a person stands and which way they face. */
export interface RigPlace {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** About the vertical: 0 faces `+z`. */
  readonly yaw: number;
  /** Metres, sole to crown. */
  readonly height: number;
}

/** A pose: each bone's turn from rest about the world's axes, a quaternion, and where the pelvis is. */
interface Stance {
  readonly turns: Float64Array;
  /** Metres at the model's own height: across and along; how high is the ground's to say. */
  readonly pelvis: Float64Array;
  /** How far off the ground, metres at the model's own height. */
  lift: number;
}

function stance(): Stance {
  return {
    turns: new Float64Array(PERSON_BONES * 4),
    pelvis: new Float64Array(3),
    lift: 0,
  };
}

const inHand = stance();

/** `clip` at `at` of its length, `[0, 1)`, written over `into`. */
function sample(clip: PeopleClip, at: number, into: Stance): void {
  const exact = at * (clip.samples - 1);
  const low = Math.min(clip.samples - 2, Math.floor(exact));
  const share = exact - low;
  const a = low * PERSON_BONES * 4;
  const b = a + PERSON_BONES * 4;
  const { turns } = clip;
  for (let bone = 0; bone < PERSON_BONES; bone += 1) {
    const q = bone * 4;
    let dot = 0;
    for (let i = 0; i < 4; i += 1)
      dot += (turns[a + q + i] as number) * (turns[b + q + i] as number);
    const sign = dot < 0 ? -1 : 1;
    let length = 0;
    for (let i = 0; i < 4; i += 1) {
      const value =
        (turns[a + q + i] as number) * (1 - share) + (turns[b + q + i] as number) * share * sign;
      into.turns[q + i] = value;
      length += value * value;
    }
    const over = 1 / Math.sqrt(length);
    for (let i = 0; i < 4; i += 1) into.turns[q + i] = (into.turns[q + i] as number) * over;
  }
  for (let axis = 0; axis < 3; axis += 1) {
    into.pelvis[axis] =
      (clip.pelvis[low * 3 + axis] as number) * (1 - share) +
      (clip.pelvis[low * 3 + 3 + axis] as number) * share;
  }
  into.lift = 0;
}

/** Seconds one turn of a clip takes. */
function secondsOf(clip: PeopleClip): number {
  return (clip.samples - 1) / clip.fps;
}

/** How much a person's own way of walking counts against how near a walk's own pace is to theirs. */
const OWN_WALK = 0.18;

/**
 * The walk somebody `scale` times the model's height goes by at `pace`: of
 * their build's, the one whose own pace is nearest theirs, with a seeded
 * liking between two that are about as near — so a street does not march.
 */
export function walkFor(
  clips: readonly PeopleClip[],
  build: PersonBuild,
  { id, pace }: Pick<PersonDoing, 'id' | 'pace'>,
  scale: number,
): PeopleClip | undefined {
  let best: PeopleClip | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (let at = 0; at < clips.length; at += 1) {
    const clip = clips[at] as PeopleClip;
    if (clip.build !== build || clip.travel <= 0) continue;
    const own = (clip.travel * scale) / secondsOf(clip);
    const cost = Math.abs(Math.log(pace / own)) + OWN_WALK * uniformFrom(id, 40 + at);
    if (cost < least) {
      least = cost;
      best = clip;
    }
  }
  return best;
}

/** The idle of a build, if there is one. */
function idleFor(clips: readonly PeopleClip[], build: PersonBuild): PeopleClip | undefined {
  for (const clip of clips) if (clip.build === build && clip.travel === 0) return clip;
  return undefined;
}

const wrapped = (value: number): number => value - Math.floor(value);

/** Turns `bone`, and all that turns with it, about an axis of the world. */
function turnBone(
  turns: Float64Array,
  bone: number,
  x: number,
  y: number,
  z: number,
  angle: number,
): void {
  if (angle === 0) return;
  const s = Math.sin(angle / 2);
  const tw = Math.cos(angle / 2);
  const tx = x * s;
  const ty = y * s;
  const tz = z * s;
  for (const each of TURNS_WITH[bone] as readonly number[]) {
    const q = each * 4;
    const ax = turns[q] as number;
    const ay = turns[q + 1] as number;
    const az = turns[q + 2] as number;
    const aw = turns[q + 3] as number;
    turns[q] = tw * ax + tx * aw + ty * az - tz * ay;
    turns[q + 1] = tw * ay - tx * az + ty * aw + tz * ax;
    turns[q + 2] = tw * az + tx * ay - ty * ax + tz * aw;
    turns[q + 3] = tw * aw - tx * ax - ty * ay - tz * az;
  }
}

/** `v`, turned by the quaternion at `q` of `turns`, written over `into`. */
function turnInto(
  turns: Float64Array,
  q: number,
  x: number,
  y: number,
  z: number,
  into: Float64Array,
  at: number,
): void {
  const qx = turns[q] as number;
  const qy = turns[q + 1] as number;
  const qz = turns[q + 2] as number;
  const qw = turns[q + 3] as number;
  const cx = 2 * (qy * z - qz * y);
  const cy = 2 * (qz * x - qx * z);
  const cz = 2 * (qx * y - qy * x);
  into[at] = x + qw * cx + qy * cz - qz * cy;
  into[at + 1] = y + qw * cy + qz * cx - qx * cz;
  into[at + 2] = z + qw * cz + qx * cy - qy * cx;
}

/** How far out from the side an arm hangs, radians. */
const HANG = (8 * Math.PI) / 180;

/** The height `gait.ts` §`GaitPose.lift` is given at, metres. */
const LIFT_HEIGHT = 1.75;

/** One arm of `turns`, from rest, as `limb` has it. */
function bendArm(
  rig: PersonRig,
  turns: Float64Array,
  side: 'L' | 'R',
  limb: Omit<LimbAngles, 'hip' | 'knee' | 'ankle'>,
): void {
  const sign = side === 'L' ? -1 : 1;
  const upperArm = BONE[`${side} UpperArm`];
  const foreArm = BONE[`${side} Forearm`];
  const { raise = 0, fold = 0, twist = 0, open = 0 } = limb;
  // The arm down to the side, or out from it, swung, and its elbow bent.
  turnBone(turns, upperArm, 0, 0, 1, sign * (rig.held - HANG - raise));
  turnBone(turns, upperArm, 1, 0, 0, -limb.shoulder);
  turnBone(turns, foreArm, 1, 0, 0, -limb.elbow);
  turnBone(turns, foreArm, 0, 0, 1, -sign * fold);
  // #5035: a lifted hand's palm to the front, half of it in the forearm, as a wrist turns.
  if (twist !== 0) {
    const w = BONE[`${side} Hand`] * 3;
    const e = foreArm * 3;
    turnInto(
      turns,
      foreArm * 4,
      (rig.joints[w] as number) - (rig.joints[e] as number),
      (rig.joints[w + 1] as number) - (rig.joints[e + 1] as number),
      (rig.joints[w + 2] as number) - (rig.joints[e + 2] as number),
      forearm,
      0,
    );
    const [x, y, z] = forearm as unknown as [number, number, number];
    const long = Math.hypot(x, y, z);
    turnBone(turns, foreArm, x / long, y / long, z / long, (sign * twist) / 2);
    turnBone(turns, BONE[`${side} Hand`], x / long, y / long, z / long, (sign * twist) / 2);
  }
  // And the whole arm turned in about the upper arm's own length, so the
  // forearm and hand are carried across the body's front (`gait.ts`
  // §`LimbAngles.carry`) — not held straight out ahead.
  const u = upperArm * 3;
  const f = foreArm * 3;
  turnInto(
    turns,
    upperArm * 4,
    (rig.joints[f] as number) - (rig.joints[u] as number),
    (rig.joints[f + 1] as number) - (rig.joints[u + 1] as number),
    (rig.joints[f + 2] as number) - (rig.joints[u + 2] as number),
    forearm,
    0,
  );
  const [lx, ly, lz] = forearm as unknown as [number, number, number];
  const length = Math.hypot(lx, ly, lz);
  turnBone(turns, upperArm, lx / length, ly / length, lz / length, -sign * limb.carry);
  turnBone(turns, BONE[`${side} Hand`], lx / length, ly / length, lz / length, sign * open);
}

/** Puts `into` in a pose of `gait.ts`, from rest. */
function bend(rig: PersonRig, pose: GaitPose, into: Stance): void {
  const { turns } = into;
  turns.fill(0);
  for (let bone = 0; bone < PERSON_BONES; bone += 1) turns[bone * 4 + 3] = 1;
  for (let at = 0; at < 2; at += 1) {
    const side = SIDES[at] as 'L' | 'R';
    const limb = at === 0 ? pose.left : pose.right;
    bendArm(rig, turns, side, limb);
    // The leg: hip, knee and ankle, in the body's own sagittal plane.
    turnBone(turns, BONE[`${side} Thigh`], 1, 0, 0, -limb.hip);
    turnBone(turns, BONE[`${side} Calf`], 1, 0, 0, limb.knee);
    turnBone(turns, BONE[`${side} Foot`], 1, 0, 0, -limb.ankle);
  }
  // The trunk leans, the head is held level, and the pelvis turns under
  // shoulders that stay square.
  turnBone(turns, BONE.Spine, 1, 0, 0, pose.lean);
  turnBone(turns, BONE.Neck, 1, 0, 0, -pose.lean);
  turnBone(turns, BONE.Pelvis, 0, 1, 0, -pose.pelvisTurn);
  turnBone(turns, BONE.Spine, 0, 1, 0, pose.pelvisTurn);
  into.pelvis.fill(0);
  into.lift = (pose.lift * rig.restHeight) / LIFT_HEIGHT;
}

/** How much faster or slower than the library's an idle is: **12 %** either way. */
const OWN_IDLE = 0.12;

/** By how much of a greeting the arms have left the idle for it wholly: under it they hang, near where the idle has them. */
const GREET_TAKES = 0.35;

/** The arms' bones, a side each. */
const ARMS = SIDES.map((side) => TURNS_WITH[BONE[`${side} UpperArm`]] as readonly number[]);

const greeted = stance();

/** `limb` as somebody's own arms make it: a clap's palms meet, and a lifted forearm is where it is said to be. */
function ownArm(rig: PersonRig, greeting: Greeting, limb: LimbAngles): LimbAngles {
  if (greeting !== 'clap') return { ...limb, fold: (limb.fold ?? 0) - rig.bent };
  const carry = limb.carry + rig.meet;
  return { ...limb, carry, open: carry + (limb.open ?? 0) };
}

/** The arms of whoever is in hand taken out of their idle into a greeting — #5035 — on their own shoulders. */
function greet(rig: PersonRig, greeting: Greeting, doing: PersonDoing): void {
  const far = smooth(doing.greet ?? 1);
  if (far === 0) return;
  const { left, right } = stillPose(greeting, doing.phase);
  // Whichever hand they wave with.
  const [one, other] = uniformFrom(doing.id, 37) < 0.5 ? [right, left] : [left, right];
  const { turns } = greeted;
  const take = Math.min(1, (doing.greet ?? 1) / GREET_TAKES);
  const chest = BONE.Spine2 * 4;
  SIDES.forEach((side, at) => {
    const limb = at === 0 ? one : other;
    // The arm a waver does not lift goes on as it was.
    if (greeting === 'wave' && limb.raise === 0) return;
    turns.fill(0);
    for (let bone = 0; bone < PERSON_BONES; bone += 1) turns[bone * 4 + 3] = 1;
    bendArm(rig, turns, side, greetingArm(ownArm(rig, greeting, limb), far));
    for (const bone of ARMS[at] as readonly number[]) {
      follow(inHand.turns, chest, turns, bone * 4);
      toward(inHand.turns, turns, bone * 4, smooth(take));
    }
  });
}

/** Eased at both ends. */
const smooth = (at: number): number => at * at * (3 - 2 * at);

/** The turn at `q` of `turns` taken along by the one at `by` of `from`. */
function follow(from: Float64Array, by: number, turns: Float64Array, q: number): void {
  const [bx, by_, bz, bw] = [from[by], from[by + 1], from[by + 2], from[by + 3]] as [
    number,
    number,
    number,
    number,
  ];
  const [x, y, z, w] = [turns[q], turns[q + 1], turns[q + 2], turns[q + 3]] as [
    number,
    number,
    number,
    number,
  ];
  turns[q] = bw * x + bx * w + by_ * z - bz * y;
  turns[q + 1] = bw * y - bx * z + by_ * w + bz * x;
  turns[q + 2] = bw * z + bx * y - by_ * x + bz * w;
  turns[q + 3] = bw * w - bx * x - by_ * y - bz * z;
}

/** The turn at `q` of `turns` moved `share` of the way to `to`'s. */
function toward(turns: Float64Array, to: Float64Array, q: number, share: number): void {
  let dot = 0;
  for (let i = 0; i < 4; i += 1) dot += (turns[q + i] as number) * (to[q + i] as number);
  const sign = dot < 0 ? -1 : 1;
  let length = 0;
  for (let i = 0; i < 4; i += 1) {
    const value = (turns[q + i] as number) * (1 - share) + (to[q + i] as number) * share * sign;
    turns[q + i] = value;
    length += value * value;
  }
  const over = 1 / Math.sqrt(length);
  for (let i = 0; i < 4; i += 1) turns[q + i] = (turns[q + i] as number) * over;
}

/** What each bone from the chest up adds of a look to the side: the shoulders a little, the head the most. */
const LOOKS = [
  [BONE.Spine2, 0.18],
  [BONE.Neck, 0.34],
  [BONE.Head, 0.48],
] as const;

/** Whoever is in hand, looking `angle` to their left — #5035. */
function lookTo(angle: number): void {
  for (const [bone, share] of LOOKS) turnBone(inHand.turns, bone, 0, 1, 0, angle * share);
}

/** What somebody is doing, as a pose. */
function take(
  rig: PersonRig,
  clips: readonly PeopleClip[],
  doing: PersonDoing,
  scale: number,
): void {
  if (doing.gait === 'walk') {
    const clip = walkFor(clips, rig.build, doing, scale);
    if (clip !== undefined) {
      sample(
        clip,
        wrapped(doing.clock / (clip.travel * scale) + uniformFrom(doing.id, 39)),
        inHand,
      );
      return;
    }
  }
  if (doing.gait === 'stand' || isGreeting(doing.gait)) {
    const clip = idleFor(clips, rig.build);
    if (clip !== undefined) {
      // Each a little faster or slower than the next, so that two never keep step.
      const own = 1 + OWN_IDLE * (2 * uniformFrom(doing.id, 38) - 1);
      const at = (doing.clock * own) / secondsOf(clip) + uniformFrom(doing.id, 39);
      sample(clip, wrapped(at), inHand);
      if (isGreeting(doing.gait)) greet(rig, doing.gait, doing);
      return;
    }
  }
  bend(
    rig,
    isGait(doing.gait) ? gaitPose(doing.gait, doing.phase) : stillPose(doing.gait, doing.phase),
    inHand,
  );
  if (doing.gait === 'sit') breathe(doing);
}

/** A sitter's breath, and their weight going from one side to the other: how far, radians, and how often, seconds. */
const BREATH = { turn: 0.014, seconds: 3.7 } as const;
const SHIFT = { turn: 0.03, seconds: 9 } as const;

/** Whoever is in hand sits, and is not a statue — #5035: each at their own time. */
function breathe({ id, clock }: PersonDoing): void {
  const own = 1 + OWN_IDLE * (2 * uniformFrom(id, 38) - 1);
  const wave = (seconds: number, column: number): number =>
    Math.sin(2 * Math.PI * ((clock * own) / seconds + uniformFrom(id, column)));
  turnBone(inHand.turns, BONE.Spine1, 1, 0, 0, -BREATH.turn * wave(BREATH.seconds, 39));
  turnBone(inHand.turns, BONE.Spine, 0, 0, 1, SHIFT.turn * wave(SHIFT.seconds, 36));
}

const places = new Float64Array(PERSON_BONES * 3);
/** Each bone's matrix in the model's frame: its turn, about where its joint is now. */
const posed = new Float64Array(PERSON_BONES * MATRIX_NUMBERS);

/** The bones of the pose in hand, joint by joint from the pelvis. */
function matrices({ joints }: PersonRig, { turns, pelvis }: Stance): void {
  for (let bone = 0; bone < PERSON_BONES; bone += 1) {
    const j = bone * 3;
    const parent = PERSON_PARENTS[bone] as number;
    if (parent < 0) {
      places[j] = pelvis[0] as number;
      places[j + 1] = joints[j + 1] as number;
      places[j + 2] = pelvis[2] as number;
    } else {
      const p = parent * 3;
      turnInto(
        turns,
        parent * 4,
        (joints[j] as number) - (joints[p] as number),
        (joints[j + 1] as number) - (joints[p + 1] as number),
        (joints[j + 2] as number) - (joints[p + 2] as number),
        places,
        j,
      );
      for (let axis = 0; axis < 3; axis += 1)
        places[j + axis] = (places[j + axis] as number) + (places[p + axis] as number);
    }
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
    for (let row = 0; row < 3; row += 1) {
      const r = m + row * 4;
      posed[r + 3] =
        (places[j + row] as number) -
        (posed[r] as number) * (joints[j] as number) -
        (posed[r + 1] as number) * (joints[j + 1] as number) -
        (posed[r + 2] as number) * (joints[j + 2] as number);
    }
  }
}

/** The lowest any point of the soles is, in the model's frame, as posed. */
function lowestSole({ soles }: PersonRig): number {
  let lowest = Number.POSITIVE_INFINITY;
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
 * Somebody doing what they do, where they are: each bone's matrix, from the
 * model's rest to the world, written at `at` of `into`, three rows of four a
 * bone. Their lowest sole is on the ground, and a run's flight lifts it after.
 */
export function posePerson(
  rig: PersonRig,
  clips: readonly PeopleClip[],
  doing: PersonDoing,
  place: RigPlace,
  into: Float32Array,
  at: number,
): void {
  const scale = place.height / rig.restHeight;
  take(rig, clips, doing, scale);
  lookTo(doing.gaze ?? 0);
  matrices(rig, inHand);
  const up = place.y + (inHand.lift - lowestSole(rig)) * scale;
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
 * matrices: under their pelvis' joint, how tall they are, how high the higher of
 * their hands is, and which way their head faces, as a yaw of the world (#5035).
 * What the browser gate holds off the carriageway.
 */
export function standingOf(
  rig: PersonRig,
  from: ArrayLike<number>,
  at: number,
): {
  readonly x: number;
  readonly z: number;
  readonly height: number;
  readonly hand: number;
  readonly facing: number;
} {
  /** One axis of where a bone's own joint is now. */
  const joint = (bone: number, axis: number): number => {
    const first = at + bone * MATRIX_NUMBERS + axis * 4;
    return [0, 1, 2].reduce(
      (sum, column) => sum + (from[first + column] ?? 0) * (rig.joints[bone * 3 + column] ?? 0),
      from[first + 3] ?? 0,
    );
  };
  // Where the model's own ahead, +z, is after the head's turn: that column of its matrix.
  const head = at + BONE.Head * MATRIX_NUMBERS;
  return {
    x: joint(BONE.Pelvis, 0),
    z: joint(BONE.Pelvis, 2),
    height: Math.hypot(from[at + 4] ?? 0, from[at + 5] ?? 0, from[at + 6] ?? 0) * rig.restHeight,
    hand: Math.max(joint(BONE['L Hand'], 1), joint(BONE['R Hand'], 1)),
    facing: Math.atan2(from[head + 2] ?? 0, from[head + 10] ?? 0),
  };
}
