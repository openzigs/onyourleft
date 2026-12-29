// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people's skeleton, posed — #5034: `people-rig.ts` over the committed
 * file, and every assertion here moves the file's own vertices by the matrices
 * the shader is handed, as the shader does.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GREETINGS, MOTIONS, gaitPose, isGait, type Greeting, type Motion } from './gait';
import { PERSON_BONES, PersonKind, unpackVertex, type PersonVertex } from './people-body';
import { CHUNK_PLACES, chunksOf } from './people-chunks';
import { readPeopleFile, type PeopleFileBody } from './people-file';
import { BUILD_HEIGHT, PEOPLE_BODIES, RUN_SPEED, WALK_SPEED } from './people';
import {
  MATRIX_NUMBERS,
  PERSON_BONE_NAMES,
  PERSON_PARENTS,
  personRig,
  posePerson,
  standingOf,
  walkFor,
  type PersonDoing,
  type PersonRig,
  type RigPlace,
} from './people-rig';
import { REALISTIC_PEOPLE } from './realistic-assets';

const FILE = readPeopleFile(
  Uint8Array.from(
    readFileSync(
      fileURLToPath(new URL(`../../public/realistic/${REALISTIC_PEOPLE.people}`, import.meta.url)),
    ),
  ).buffer,
);

interface Person {
  readonly name: string;
  readonly body: PeopleFileBody;
  readonly rig: PersonRig;
  readonly vertices: readonly PersonVertex[];
}

const PEOPLE: readonly Person[] = FILE.bodies.map((body) => {
  const { first, triangles } = body.groups.near.always;
  const own = new Set(
    FILE.corners.subarray(first * CHUNK_PLACES, (first + chunksOf(triangles)) * CHUNK_PLACES),
  );
  return {
    name: body.name,
    body,
    rig: personRig(body.build, FILE.joints[body.build], body.height, body.soles),
    vertices: [...own].map((vertex) => unpackVertex(FILE.vertices, vertex * 4)),
  };
});

const HERE: RigPlace = { x: 12, y: 3, z: -40, yaw: 0.7, height: 1.72 };
const FLAT: RigPlace = { x: 0, y: 0, z: 0, yaw: 0, height: 1.72 };
type Bone = (typeof PERSON_BONE_NAMES)[number];

const walking = (pace: number, gone: number, id = 7): PersonDoing => ({
  id,
  gait: 'walk',
  phase: 0,
  pace,
  clock: gone,
});
const doing = (gait: Motion, phase: number): PersonDoing => ({
  id: 7,
  gait,
  phase,
  pace: gait === 'walk' ? 1.4 : gait === 'run' ? 3 : 0,
  clock: phase * 3,
});

/** Somebody posed: where a point moved by one bone is, and by a vertex' three. */
function posed(
  person: Person,
  what: PersonDoing,
  place: RigPlace = HERE,
): {
  readonly point: (bone: number, at: readonly number[]) => [number, number, number];
  readonly vertex: (vertex: PersonVertex) => [number, number, number];
  readonly joint: (bone: Bone) => [number, number, number];
} {
  const rows = new Float32Array(PERSON_BONES * MATRIX_NUMBERS + 5).fill(-9);
  posePerson(person.rig, FILE.clips, what, place, rows, 5);
  // It writes a person's own numbers and none before them.
  expect([...rows.slice(0, 5)]).toEqual([-9, -9, -9, -9, -9]);
  const point = (bone: number, at: readonly number[]): [number, number, number] =>
    [0, 1, 2].map((row) =>
      [...at, 1].reduce(
        (sum, value, column) =>
          sum + value * (rows[5 + bone * MATRIX_NUMBERS + row * 4 + column] ?? 0),
        0,
      ),
    ) as [number, number, number];
  return {
    point,
    vertex: ({ bones, weights, place: at }) => {
      const each = bones.map((bone) => point(bone, at));
      return [0, 1, 2].map((axis) =>
        each.reduce((sum, value, slot) => sum + (value[axis] ?? 0) * (weights[slot] ?? 0), 0),
      ) as [number, number, number];
    },
    joint: (bone) => {
      const at = PERSON_BONE_NAMES.indexOf(bone);
      return point(at, [...person.rig.joints.slice(at * 3, at * 3 + 3)]);
    },
  };
}

const SIDES = ['L', 'R'] as const;

const spreadOf = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);

describe('a person’s skeleton, posed — #5034', () => {
  it('has a parent before every bone but the pelvis, and a joint for each in both builds', () => {
    expect(PERSON_BONE_NAMES.length).toBe(PERSON_BONES);
    expect(PERSON_PARENTS.length).toBe(PERSON_BONES);
    expect(PERSON_PARENTS[0]).toBe(-1);
    PERSON_PARENTS.slice(1).forEach((parent, at) => {
      expect(parent).toBeGreaterThanOrEqual(0);
      expect(parent).toBeLessThan(at + 1);
    });
    for (const joints of Object.values(FILE.joints)) expect(joints.length).toBe(PERSON_BONES * 3);
  });

  it('puts the lower shoe on the ground at every phase of everything they do, but for a run’s flight', () => {
    for (const person of PEOPLE) {
      const feet = person.vertices.filter(({ place }) => place[1] < 0.06);
      expect(feet.length, person.name).toBeGreaterThan(20);
      for (const motion of MOTIONS) {
        for (let phase = 0; phase < 1; phase += 1 / 24) {
          const at = posed(person, doing(motion, phase));
          const lowest = Math.min(...feet.map((vertex) => at.vertex(vertex)[1]));
          const flight =
            motion === 'run' && isGait(motion)
              ? (gaitPose(motion, phase).lift / 1.75) * HERE.height
              : 0;
          // Not under the ground, and off it by less than anybody can see.
          expect(lowest - HERE.y - flight, `${person.name} ${motion}`).toBeLessThan(0.012);
          expect(lowest - HERE.y - flight, `${person.name} ${motion}`).toBeGreaterThan(-0.025);
        }
      }
    }
  });

  it('stands them where they are, as tall as they are, facing the way they face', () => {
    for (const person of PEOPLE) {
      const rows = new Float32Array(PERSON_BONES * MATRIX_NUMBERS);
      for (const what of [doing('stand', 0.2), doing('walk', 0.3), doing('run', 0.8)]) {
        posePerson(person.rig, FILE.clips, what, HERE, rows, 0);
        const back = standingOf(person.rig, rows, 0);
        expect(Math.hypot(back.x - HERE.x, back.z - HERE.z), what.gait).toBeLessThan(0.08);
        expect(back.height).toBeCloseTo(HERE.height, 5);
      }
      // Facing: the toes are ahead of the ankles, along the yaw, to a few degrees of turn-out.
      const { joint } = posed(person, doing('stand', 0));
      const ahead = (axis: number): number =>
        (['L', 'R'] as const).reduce(
          (sum, side) =>
            sum + (joint(`${side} Toe0`)[axis] ?? 0) - (joint(`${side} Foot`)[axis] ?? 0),
          0,
        );
      expect(Math.abs(Math.atan2(ahead(0), ahead(2)) - HERE.yaw), person.name).toBeLessThan(0.25);
    }
  });
});

describe('they walk by the library’s own movements — #5034', () => {
  it('ships seven walks and an idle a build, each closed: its end is its beginning', () => {
    const walks = FILE.clips.filter(({ travel }) => travel > 0);
    expect(walks.length).toBe(7);
    for (const build of ['f', 'm'] as const) {
      expect(FILE.clips.filter((clip) => clip.build === build && clip.travel === 0).length).toBe(1);
    }
    for (const { name, samples, turns, pelvis } of FILE.clips) {
      const size = PERSON_BONES * 4;
      const last = (samples - 1) * size;
      let apart = 0;
      for (let bone = 0; bone < PERSON_BONES; bone += 1) {
        const dot = [0, 1, 2, 3].reduce(
          (sum, i) =>
            sum +
            ((turns[bone * 4 + i] ?? 0) / 32_767) * ((turns[last + bone * 4 + i] ?? 0) / 32_767),
          0,
        );
        apart = Math.max(apart, 2 * Math.acos(Math.min(1, Math.abs(dot))));
      }
      // Under the turn between two samples of a brisk walk.
      expect(apart, name).toBeLessThan(0.12);
      const step = [0, 1, 2].map(
        (axis) => (pelvis[(samples - 1) * 3 + axis] ?? 0) - (pelvis[axis] ?? 0),
      );
      expect(Math.hypot(...step), name).toBeLessThan(0.03);
    }
  });

  it('does not slide a foot that is down, at any speed anybody beside the road walks', () => {
    let worst = 0;
    for (const person of PEOPLE) {
      const { soles } = person.rig;
      const height = BUILD_HEIGHT[person.body.build][0] + 0.1;
      for (const pace of [WALK_SPEED[0], 1.35, WALK_SPEED[1]]) {
        const slides: number[] = [];
        const step = 0.01;
        const pointsAt = (gone: number): [number, number, number][] => {
          // Going ahead along +z as they go.
          const { point } = posed(person, walking(pace, gone), { ...FLAT, height, z: gone });
          return Array.from({ length: soles.length / 4 }, (_, at) =>
            point(soles[at * 4] ?? 0, [...soles.slice(at * 4 + 1, at * 4 + 4)]),
          );
        };
        let before = pointsAt(0);
        for (let gone = step; gone < 3; gone += step) {
          const now = pointsAt(gone);
          const heights = now.map(([, y]) => y);
          const down = heights.indexOf(Math.min(...heights));
          const [was, is] = [before[down], now[down]];
          if (was !== undefined && is !== undefined) {
            slides.push(Math.hypot(is[0] - was[0], is[2] - was[2]) / step);
          }
          before = now;
        }
        // Metres the foot that is down moves, a metre gone.
        const mean = slides.reduce((a, b) => a + b, 0) / slides.length;
        worst = Math.max(worst, mean);
        expect(mean, `${person.name} at ${String(pace)} m/s`).toBeLessThan(0.16);
      }
    }
    // THE CONTROL: played by a clock that is not their speed's, the same walk slides.
    const person = PEOPLE[0] as Person;
    const { soles } = person.rig;
    const drift = (rate: number): number => {
      let sum = 0;
      let count = 0;
      for (let gone = 0; gone < 3; gone += 0.01) {
        const at = (g: number) => posed(person, walking(1.4, g * rate), { ...FLAT, z: g }).point;
        const [a, b] = [at(gone), at(gone + 0.01)];
        const points = Array.from({ length: soles.length / 4 }, (_, i) => {
          const rest = [...soles.slice(i * 4 + 1, i * 4 + 4)];
          return [a(soles[i * 4] ?? 0, rest), b(soles[i * 4] ?? 0, rest)] as const;
        });
        const [was, is] = points.reduce((low, each) => (each[1][1] < low[1][1] ? each : low));
        sum += Math.hypot(is[0] - was[0], is[2] - was[2]) / 0.01;
        count += 1;
      }
      return sum / count;
    };
    expect(drift(1.5)).toBeGreaterThan(2 * drift(1));
    console.log(
      `#5034: a foot that is down moves ${(worst * 100).toFixed(1)} cm a metre at the most`,
    );
  });

  it('takes a step as long as their own legs, whether they are short or tall', () => {
    const [person] = PEOPLE as [Person];
    for (const height of [person.body.height * 0.9, person.body.height * 1.12]) {
      const scale = height / person.body.height;
      const clip = walkFor(FILE.clips, person.body.build, { id: 7, pace: 1.4 }, scale);
      const at = (gone: number) =>
        posed(person, walking(1.4, gone), { ...FLAT, height }).joint('L Foot');
      const once = (clip?.travel ?? Number.NaN) * scale;
      // The same foot in the same place, one turn of the walk on: and not half a turn on.
      expect(Math.abs(at(0.2 + once)[2] - at(0.2)[2])).toBeLessThan(0.002);
      expect(Math.abs(at(0.2 + once / 2)[2] - at(0.2)[2])).toBeGreaterThan(0.05);
    }
  });

  it('swings opposite legs, and an arm with the other side’s leg, by less than a march does', () => {
    for (const person of PEOPLE) {
      const poses = Array.from({ length: 24 }, (_, at) =>
        posed(person, walking(1.4, at / 12), FLAT),
      );
      const swing = (bone: Bone): number[] => poses.map(({ joint }) => joint(bone)[2]);
      const together = (one: number[], two: number[]): number => {
        const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
        const [a, b] = [mean(one), mean(two)];
        return one.reduce((sum, value, at) => sum + (value - a) * ((two[at] ?? 0) - b), 0);
      };
      const [left, right] = [swing('L Foot'), swing('R Foot')];
      expect(together(left, right), person.name).toBeLessThan(0);
      expect(together(left, swing('R Hand')), person.name).toBeGreaterThan(0);
      expect(together(left, swing('L Hand')), person.name).toBeLessThan(0);
      // Non-vacuity: a stride, not a shuffle.
      expect(spreadOf(left), person.name).toBeGreaterThan(0.4);
      // The arms: they swing, and stay by the side — 0.5 m from hip to hand as the library has them.
      expect(spreadOf(swing('L Hand')), person.name).toBeGreaterThan(0.12);
      for (const side of ['L', 'R'] as const) {
        const out = poses.map(
          ({ joint }) =>
            Math.abs(joint(`${side} Hand`)[0]) - Math.abs(joint(`${side} UpperArm`)[0]),
        );
        expect(Math.max(...out), `${person.name} ${side}`).toBeLessThan(0.2);
      }
    }
  });

  it('gives them the walk whose own pace is nearest theirs, and not one walk to everybody', () => {
    for (const build of ['f', 'm'] as const) {
      const own = (clip: (typeof FILE.clips)[number]): number =>
        (clip.travel * clip.fps) / (clip.samples - 1);
      const chosen = new Set<string>();
      for (let id = 1; id < 60; id += 1) {
        for (const pace of [1.1, 1.35, 1.6]) {
          const clip = walkFor(FILE.clips, build, { id, pace }, 1);
          expect(clip?.build).toBe(build);
          chosen.add(clip?.name ?? '');
          // The legs go at most a third faster or slower than the walk was made.
          expect(Math.abs(Math.log(pace / own(clip as (typeof FILE.clips)[number])))).toBeLessThan(
            0.33,
          );
        }
        // The same walk every frame.
        expect(walkFor(FILE.clips, build, { id, pace: 1.3 }, 1)).toBe(
          walkFor(FILE.clips, build, { id, pace: 1.3 }, 1),
        );
      }
      expect(chosen.size, build).toBeGreaterThanOrEqual(2);
      // Nor to everybody who goes at one speed: about as near as each other, each has their own.
      const sorts = [1.2, 1.3, 1.4, 1.5].map(
        (pace) =>
          new Set(
            Array.from(
              { length: 40 },
              (_, id) => walkFor(FILE.clips, build, { id, pace }, 1)?.name,
            ),
          ).size,
      );
      expect(Math.max(...sorts), build).toBeGreaterThanOrEqual(2);
    }
  });

  it('walks no two of them in step, and moves nobody by a jump', () => {
    const person = PEOPLE[2] as Person;
    const feet = (id: number): number[] =>
      Array.from(
        { length: 12 },
        (_, at) => posed(person, walking(1.4, at / 8, id), FLAT).joint('L Foot')[2],
      );
    const [one, two] = [feet(11), feet(12)];
    expect(Math.max(...one.map((value, at) => Math.abs(value - (two[at] ?? 0))))).toBeGreaterThan(
      0.1,
    );
    // From one frame to the next, over three strides, nothing moves more than a foot in swing does.
    for (const what of [
      (at: number) => walking(1.4, at),
      (at: number) => ({ ...doing('stand', 0), clock: at * 20 }),
    ]) {
      const joints = (at: number) => {
        const { joint } = posed(person, what(at), FLAT);
        return PERSON_BONE_NAMES.map((name) => joint(name));
      };
      let before = joints(0);
      for (let at = 0.02; at < 5; at += 0.02) {
        const now = joints(at);
        now.forEach((place, bone) => {
          const moved = Math.hypot(
            ...place.map((value, axis) => value - (before[bone]?.[axis] ?? 0)),
          );
          expect(moved, `${PERSON_BONE_NAMES[bone] ?? ''} at ${String(at)}`).toBeLessThan(0.12);
        });
        before = now;
      }
    }
  });

  it('runs those dressed to run by this project’s own run, a foot under them as they go', () => {
    const runners = PEOPLE.filter((_, at) => (PEOPLE_BODIES[at]?.runs.length ?? 0) > 0);
    expect(runners.map(({ name }) => name)).toEqual([
      'Sports_Female_02',
      'Male_Adult_18',
      'Sports_Male_04',
    ]);
    for (const person of runners) {
      const poses = Array.from({ length: 24 }, (_, at) =>
        posed(person, { ...doing('run', at / 24), pace: RUN_SPEED[0] }, FLAT),
      );
      expect(spreadOf(poses.map(({ joint }) => joint('L Foot')[2])), person.name).toBeGreaterThan(
        0.6,
      );
      // Elbows bent: the hands are carried and do not hang.
      for (const { joint } of poses) {
        expect(joint('L Hand')[1], person.name).toBeGreaterThan(0.9);
        // And the elbows by the sides, which the rest pose holds out.
        for (const side of ['L', 'R'] as const) {
          const out =
            Math.abs(joint(`${side} Forearm`)[0]) - Math.abs(joint(`${side} UpperArm`)[0]);
          expect(out, person.name).toBeLessThan(0.12);
        }
      }
    }
  });

  it('meets a clapper’s palms before the chest, facing each other, and parts them again — #5035', () => {
    for (const person of PEOPLE) {
      const apart = (phase: number): number => {
        const { joint } = posed(person, doing('clap', phase), FLAT);
        const [left, right] = [joint('L Hand'), joint('R Hand')];
        for (const hand of [left, right]) {
          expect(hand[1], person.name).toBeGreaterThan(1.05);
          expect(hand[1], person.name).toBeLessThan(1.45);
          expect(hand[2], person.name).toBeGreaterThan(0.15);
        }
        // The fingers go on up and ahead beside the other hand's, and not through them.
        const [one, two] = [joint('L Finger21'), joint('R Finger21')];
        expect(one[0] - two[0], person.name).toBeGreaterThan(0);
        expect(one[2] - left[2], person.name).toBeGreaterThan(0);
        expect(two[2] - right[2], person.name).toBeGreaterThan(0);
        return left[0] - right[0];
      };
      expect(apart(0.5), person.name).toBeGreaterThan(0.02);
      expect(apart(0.5), person.name).toBeLessThan(0.1);
      expect(apart(0) - apart(0.5), person.name).toBeGreaterThan(0.1);
    }
  });

  it('waves with one hand, by the head, and cheers with both above it — #5035', () => {
    for (const person of PEOPLE) {
      const head = person.vertices.reduce((top, { place }) => Math.max(top, place[1]), 0);
      const heights = (what: PersonDoing): readonly number[] => {
        const { joint } = posed(person, what, { ...FLAT, height: person.body.height });
        return [joint('L Hand')[1] / head, joint('R Hand')[1] / head].sort((a, b) => a - b);
      };
      const [hanging = 0, waving = 0] = heights(doing('wave', 0));
      expect(hanging, person.name).toBeLessThan(0.55);
      expect(waving, person.name).toBeGreaterThan(0.8);
      expect(Math.min(...heights(doing('cheer', 0.5))), person.name).toBeGreaterThan(0.95);
    }
    // Some with the left and some with the right.
    const [person] = PEOPLE as [Person];
    const lefties = Array.from({ length: 20 }, (_, id) => {
      const { joint } = posed(person, { ...doing('wave', 0), id }, FLAT);
      return joint('L Hand')[1] > joint('R Hand')[1];
    });
    expect(new Set(lefties).size).toBe(2);
  });

  it('turns the palm of a hand that waves or cheers to the front — #5035', () => {
    /** Which way a palm faces: across the fingers and the thumb. */
    const palm = (person: Person, what: PersonDoing, side: 'L' | 'R'): readonly number[] => {
      const { joint } = posed(person, what, FLAT);
      const wrist = joint(`${side} Hand`);
      const from = (bone: Bone) =>
        joint(bone).map((value, axis) => value - (wrist[axis] ?? 0)) as [number, number, number];
      const [[a, b, c], [d, e, f]] = [from(`${side} Finger2`), from(`${side} Finger0`)];
      const across = [b * f - c * e, c * d - a * f, a * e - b * d];
      const long = Math.hypot(...across) * (side === 'L' ? 1 : -1);
      return across.map((value) => value / long);
    };
    for (const person of PEOPLE) {
      const waved = new Set<string>();
      for (let at = 0; at < 10; at += 1) {
        // Some wave with the left and some with the right.
        const wave = { ...doing('wave', at / 10), id: at };
        const { joint } = posed(person, wave, FLAT);
        const side = joint('L Hand')[1] > joint('R Hand')[1] ? 'L' : 'R';
        waved.add(side);
        expect(palm(person, wave, side)[2], `${person.name} waves, ${side}`).toBeGreaterThan(0.3);
        for (const each of SIDES) {
          expect(
            palm(person, doing('cheer', at / 10), each)[2],
            `${person.name} cheers, ${each}`,
          ).toBeGreaterThan(0.3);
        }
      }
      expect(waved.size).toBe(2);
    }
  });

  it('goes into a greeting and out of it from the idle with no jump, the feet and the rest left to it — #5035', () => {
    for (const person of PEOPLE) {
      for (const greeting of GREETINGS) {
        const at = (greet: number) =>
          posed(person, { ...doing(greeting, 0.3), clock: 2, greet }, FLAT);
        const idle = posed(person, { ...doing('stand', 0), clock: 2 }, FLAT);
        const joints = ({ joint }: ReturnType<typeof at>) => PERSON_BONE_NAMES.map(joint);
        // None of it, at nought.
        joints(at(0)).forEach((place, bone) => {
          place.forEach((value, axis) =>
            expect(value).toBeCloseTo(joints(idle)[bone]?.[axis] ?? Number.NaN, 5),
          );
        });
        // Next to none of it, near nought: the arm leaves from where the idle has it.
        joints(at(0.02)).forEach((place, bone) => {
          const from = joints(idle)[bone] ?? [];
          expect(Math.hypot(...place.map((v, axis) => v - (from[axis] ?? 0)))).toBeLessThan(0.01);
        });
        // And a waver's other arm is the idle's all along.
        if (greeting === 'wave') {
          const still = SIDES.filter((side) =>
            at(1)
              .joint(`${side} Hand`)
              .every((v, axis) => Math.abs(v - (idle.joint(`${side} Hand`)[axis] ?? 0)) < 1e-5),
          );
          expect(still.length, person.name).toBe(1);
        }
        let before = joints(at(0));
        for (let greet = 0; greet <= 1.0001; greet += 1 / 27) {
          const now = joints(at(Math.min(1, greet)));
          now.forEach((place, bone) => {
            const name = PERSON_BONE_NAMES[bone] ?? '';
            const moved = Math.hypot(...place.map((v, axis) => v - (before[bone]?.[axis] ?? 0)));
            // A thirtieth of a second of an arm that goes up in 0.9 s.
            expect(moved, `${person.name} ${greeting} ${name} ${greet.toFixed(2)}`).toBeLessThan(
              0.14,
            );
            if (!/Arm|Hand|Finger|Forearm/.test(name)) expect(moved).toBeLessThan(1e-5);
          });
          before = now;
        }
      }
    }
  });

  it('carries a greeting’s arms with the chest, as the idle leans and turns it — #5035', () => {
    for (const person of PEOPLE) {
      /** Where a hand is from its shoulder, along the axes of the chest; and as the world has it. */
      const held = (greeting: Greeting, clock: number, side: 'L' | 'R') => {
        const { joint, point } = posed(person, { ...doing(greeting, 0.3), clock }, FLAT);
        const chest = PERSON_BONE_NAMES.indexOf('Spine2');
        const [shoulder, hand] = [joint(`${side} UpperArm`), joint(`${side} Hand`)];
        const arm = hand.map((value, axis) => value - (shoulder[axis] ?? 0));
        const middle = point(chest, [0, 0, 0]);
        const along = (
          [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ] as const
        ).map((axis) =>
          point(chest, [...axis]).reduce(
            (sum, value, at) => sum + (value - (middle[at] ?? 0)) * (arm[at] ?? 0),
            0,
          ),
        );
        return { arm, along };
      };
      const apart = (one: readonly number[], two: readonly number[]): number =>
        Math.hypot(...one.map((value, axis) => value - (two[axis] ?? 0)));
      for (const [greeting, side] of [
        ['clap', 'L'],
        ['clap', 'R'],
        ['cheer', 'L'],
        ['cheer', 'R'],
      ] as const) {
        const first = held(greeting, 0, side);
        const others = [0.7, 1.4, 2.1, 2.8, 3.5].map((clock) => held(greeting, clock, side));
        for (const { along } of others) {
          expect(apart(along, first.along), `${person.name} ${greeting}`).toBeLessThan(1e-4);
        }
        // Non-vacuity: the chest does turn under them.
        expect(Math.max(...others.map(({ arm }) => apart(arm, first.arm)))).toBeGreaterThan(0.002);
      }
    }
  });

  it('turns the head to look, and the shoulders after it, and leaves the feet — #5035', () => {
    for (const person of PEOPLE) {
      for (const gait of ['stand', 'sit', 'wave'] as const) {
        const at = (gaze: number) => posed(person, { ...doing(gait, 0.1), gaze }, FLAT);
        const nose = (gaze: number, bone: Bone): number => {
          const one = PERSON_BONE_NAMES.indexOf(bone);
          const [a, b] = [at(gaze).point(one, [0, 1.6, 0]), at(gaze).point(one, [0, 1.6, 1])];
          return Math.atan2(b[0] - a[0], b[2] - a[2]);
        };
        // Toward their own left, which is +x of somebody who faces +z.
        expect(nose(1, 'Head') - nose(0, 'Head'), person.name).toBeCloseTo(1, 1);
        const chest = nose(1, 'Spine2') - nose(0, 'Spine2');
        expect(chest, person.name).toBeGreaterThan(0.1);
        expect(chest, person.name).toBeLessThan(0.3);
        const foot = at(1).joint('L Foot');
        at(0)
          .joint('L Foot')
          .forEach((value, axis) => expect(foot[axis]).toBeCloseTo(value, 5));
      }
    }
  });

  it('breathes when they sit, and idles no two standing in step for long — #5035', () => {
    const [person] = PEOPLE as [Person];
    const neck = (gait: Motion, id: number, clock: number) =>
      posed(person, { ...doing(gait, 0), id, clock }, FLAT).joint('Neck');
    const chest = (gait: Motion, id: number, clock: number): number => neck(gait, id, clock)[2];
    const sits = Array.from({ length: 80 }, (_, at) => chest('sit', 7, at / 8));
    expect(spreadOf(sits)).toBeGreaterThan(0.004);
    expect(spreadOf(sits)).toBeLessThan(0.06);
    // And their weight goes from one side to the other, slower than they breathe.
    const leans = Array.from({ length: 80 }, (_, at) => neck('sit', 7, at / 8)[0]);
    expect(spreadOf(leans)).toBeGreaterThan(0.01);
    expect(spreadOf(leans)).toBeLessThan(0.06);
    const turns = (values: readonly number[]): number =>
      values.filter((value, at) => {
        const [before = value, after = value] = [values[at - 1], values[at + 1]];
        return (value - before) * (after - value) < 0;
      }).length;
    expect(turns(leans)).toBeLessThan(turns(sits));
    // Two on one bench are at different points of both, and no two of them are as quick:
    // three minutes of it, a quarter of a second at a time.
    for (const axis of [0, 2] as const) {
      const sitters = [1, 2, 3, 4].map((id) =>
        Array.from({ length: 720 }, (_, at) => neck('sit', id, at / 4)[axis]),
      );
      const whole = spreadOf(sitters[0] ?? []);
      expect(spreadOf(sitters.map(([first = 0]) => first))).toBeGreaterThan(whole / 4);
      expect(new Set(sitters.map(turns)).size).toBeGreaterThan(2);
    }
    // How far apart two are goes on changing: their idles are not of one length.
    const clip = FILE.clips.find(({ build, travel }) => build === 'f' && travel === 0);
    const length = ((clip?.samples ?? 0) - 1) / (clip?.fps ?? 1);
    const again = [1, 2, 3, 4, 5, 6].map((id) =>
      Math.abs(chest('stand', id, 3) - chest('stand', id, 3 + length * 6)),
    );
    expect(Math.max(...again)).toBeGreaterThan(0.004);
  });

  it('hangs the arms of somebody standing by their side, which the rest pose holds out', () => {
    for (const person of PEOPLE) {
      const { joint } = posed(person, doing('stand', 0), FLAT);
      const rest = (bone: Bone): number =>
        Math.abs(person.rig.joints[PERSON_BONE_NAMES.indexOf(bone) * 3] ?? 0);
      for (const side of ['L', 'R'] as const) {
        const [shoulder, wrist] = [joint(`${side} UpperArm`), joint(`${side} Hand`)];
        expect(Math.abs(wrist[0]) - Math.abs(shoulder[0]), person.name).toBeLessThan(0.2);
        expect(shoulder[1] - wrist[1], person.name).toBeGreaterThan(0.35);
        expect(rest(`${side} Hand`) - rest(`${side} UpperArm`)).toBeGreaterThan(0.25);
      }
    }
  });

  it('opens no gap in the front of a skirt in mid-stride, and puts no knee through it', () => {
    for (const name of ['Female_Adult_15', 'Female_Party_02', 'Female_Adult_06']) {
      const person = PEOPLE.find((each) => each.name === name) as Person;
      const cloth = person.vertices.filter(
        ({ kind, place }) => kind === PersonKind.cloth && place[1] > 0.4 && place[1] < 1,
      );
      const middle = cloth.filter(({ place }) => Math.abs(place[0]) < 0.03);
      expect(middle.length, name).toBeGreaterThan(5);
      // A leg, which a hand is not: that is out to the side in the rest pose.
      const legs = person.vertices.filter(
        ({ kind, place }) =>
          kind === PersonKind.handOrLeg &&
          Math.abs(place[0]) < 0.4 &&
          place[1] > 0.3 &&
          place[1] < 1,
      );
      // The long dress has none under it to come through.
      if (name !== 'Female_Adult_06') expect(legs.length, name).toBeGreaterThan(10);
      for (let gone = 0; gone < 1.4; gone += 0.1) {
        const at = posed(person, walking(1.4, gone), { ...FLAT, height: person.body.height });
        // Halfway between the legs it stays: nobody's skirt goes over to one side.
        for (const vertex of middle)
          expect(Math.abs(at.vertex(vertex)[0]), name).toBeLessThan(0.16);
        // And a leg is no further ahead than the cloth in front of it.
        const front = Math.max(...cloth.map((vertex) => at.vertex(vertex)[2]));
        const over = legs.map((vertex) => at.vertex(vertex));
        const hem = Math.min(...cloth.map((vertex) => at.vertex(vertex)[1]));
        for (const [, y, z] of over) if (y > hem + 0.1) expect(z, name).toBeLessThan(front + 0.005);
      }
    }
  });
});
