// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people's skeleton — #5034: `people-rig.ts` poses the committed model's
 * own joints, and every assertion here moves the model's own points by the
 * matrices the shader is handed, as the shader does.
 */

import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { MOTIONS, motionPose, type Motion } from './gait';
import { readGlb } from './model-bytes-testing';
import { PERSON_BONES, personPartNamed } from './people-body';
import {
  MATRIX_NUMBERS,
  RIG_BONES,
  personRig,
  posePerson,
  rigBone,
  rigParent,
  solesOf,
  standingOf,
  type PersonRig,
  type RigPlace,
} from './people-rig';
import { REALISTIC_PEOPLE } from './realistic-assets';
import { accessorValues } from './realistic-bytes-testing';

const FILE = readGlb(
  fileURLToPath(new URL(`../../public/realistic/${REALISTIC_PEOPLE.model}`, import.meta.url)),
);

interface RiggedJson {
  readonly nodes: readonly {
    readonly name?: string;
    readonly mesh?: number;
    readonly skin?: number;
    readonly children?: readonly number[];
  }[];
  readonly skins: readonly {
    readonly joints: readonly number[];
    readonly inverseBindMatrices: number;
  }[];
  readonly meshes: readonly {
    readonly primitives: readonly {
      readonly attributes: Readonly<Record<string, number>>;
      readonly material?: number;
    }[];
  }[];
}
const JSON_OF = FILE.json as unknown as RiggedJson;
const read = (index: number): Float64Array => accessorValues(FILE.json, FILE.binary, index).values;

interface Person {
  readonly name: string;
  readonly rig: PersonRig;
  /** The near body's shoes: four numbers a vertex, its bone and its place. */
  readonly shoes: readonly number[];
}

/** Each person's rig, measured off the file as `three-renderer.ts` measures it off a loaded scene. */
const PEOPLE: readonly Person[] = JSON_OF.nodes.flatMap((node): Person[] => {
  const part = personPartNamed(node.name ?? '');
  if (part?.level !== 'near' || part.group !== 'always') return [];
  const skin = JSON_OF.skins[node.skin ?? -1];
  const mesh = JSON_OF.meshes[node.mesh ?? -1];
  if (skin === undefined || mesh === undefined) throw new Error('a person with no body');
  const names = skin.joints.map((joint) => JSON_OF.nodes[joint]?.name ?? '');
  expect(names).toEqual([...RIG_BONES]);
  const inverse = read(skin.inverseBindMatrices);
  const joints = new Float64Array(PERSON_BONES * 3);
  names.forEach((_, bone) => {
    for (let axis = 0; axis < 3; axis += 1) {
      joints[bone * 3 + axis] = -(inverse[bone * 16 + 12 + axis] ?? 0);
    }
  });
  const shoes: number[] = [];
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (const primitive of mesh.primitives) {
    const place = read(primitive.attributes['POSITION'] as number);
    const bones = read(primitive.attributes['JOINTS_0'] as number);
    const shod = FILE.json.materials?.[primitive.material ?? -1]?.name === 'shoes';
    for (let vertex = 0; vertex < place.length / 3; vertex += 1) {
      const at = [0, 1, 2].map((axis) => place[vertex * 3 + axis] ?? 0);
      lowest = Math.min(lowest, at[1] ?? 0);
      highest = Math.max(highest, at[1] ?? 0);
      if (shod) shoes.push(bones[vertex * 4] ?? -1, ...at);
    }
  }
  return [{ name: part.person, rig: personRig(joints, highest - lowest, solesOf(shoes)), shoes }];
});

const HERE: RigPlace = { x: 12, y: 3, z: -40, yaw: 0.7, height: 1.72 };

/** A person posed, and where a point of a bone at rest is then. */
function posed(
  person: Person,
  motion: Motion,
  phase: number,
  place: RigPlace = HERE,
): (bone: number, at: readonly number[]) => [number, number, number] {
  const rows = new Float32Array(PERSON_BONES * MATRIX_NUMBERS + 5).fill(-9);
  posePerson(person.rig, motionPose(motion, phase), place, rows, 5);
  expect([...rows.slice(0, 5)]).toEqual([-9, -9, -9, -9, -9]);
  return (bone, at) =>
    [0, 1, 2].map((row) =>
      [...at, 1].reduce(
        (sum, value, column) =>
          sum + value * (rows[5 + bone * MATRIX_NUMBERS + row * 4 + column] ?? 0),
        0,
      ),
    ) as [number, number, number];
}

const joint = (person: Person, name: (typeof RIG_BONES)[number]): number[] => [
  ...person.rig.joints.slice(rigBone(name) * 3, rigBone(name) * 3 + 3),
];

describe('a person’s skeleton, posed', () => {
  it('hangs each bone from the one the model’s own skeleton hangs it from', () => {
    expect(PEOPLE.length).toBe(8);
    const skin = JSON_OF.skins[0];
    if (skin === undefined) throw new Error('no skeleton');
    skin.joints.forEach((node, bone) => {
      const parent = skin.joints.findIndex((other) =>
        JSON_OF.nodes[other]?.children?.includes(node),
      );
      expect(rigParent(bone), RIG_BONES[bone]).toBe(parent);
    });
  });

  it('puts the lower shoe on the ground at every phase of every motion, but for a run’s flight', () => {
    for (const person of PEOPLE) {
      for (const motion of MOTIONS) {
        for (let phase = 0; phase < 1; phase += 1 / 24) {
          const of = posed(person, motion, phase);
          let lowest = Number.POSITIVE_INFINITY;
          for (let at = 0; at < person.shoes.length; at += 4) {
            const [, y] = of(person.shoes[at] ?? 0, person.shoes.slice(at + 1, at + 4));
            lowest = Math.min(lowest, y);
          }
          const flight = (motionPose(motion, phase).lift / 1.75) * HERE.height;
          // Under it by no more than what the soles' few points miss of the whole shoe.
          expect(lowest - HERE.y - flight, `${person.name} ${motion}`).toBeLessThan(0.002);
          expect(lowest - HERE.y - flight, `${person.name} ${motion}`).toBeGreaterThan(-0.012);
        }
      }
    }
  });

  it('stands them where they are, as tall as they are, facing the way they face', () => {
    for (const person of PEOPLE) {
      const rows = new Float32Array(PERSON_BONES * MATRIX_NUMBERS);
      for (const [motion, phase] of [
        ['stand', 0],
        ['walk', 0.3],
        ['run', 0.8],
      ] as const) {
        posePerson(person.rig, motionPose(motion, phase), HERE, rows, 0);
        const back = standingOf(person.rig, rows, 0);
        expect(Math.hypot(back.x - HERE.x, back.z - HERE.z), motion).toBeLessThan(0.05);
        expect(back.height).toBeCloseTo(HERE.height, 5);
      }
      // Facing: a step ahead of the pelvis at rest is a step along the yaw.
      const of = posed(person, 'stand', 0);
      const pelvis = joint(person, 'root');
      const from = of(0, pelvis);
      const to = of(0, [pelvis[0] ?? 0, pelvis[1] ?? 0, (pelvis[2] ?? 0) + 1]);
      expect(Math.atan2(to[0] - from[0], to[2] - from[2])).toBeCloseTo(HERE.yaw, 1);
    }
  });

  it('swings opposite legs, and an arm with the other side’s leg', () => {
    const flat = { x: 0, y: 0, z: 0, yaw: 0, height: 1.72 };
    for (const person of PEOPLE) {
      const ahead = (name: (typeof RIG_BONES)[number], phase: number): number =>
        posed(person, 'walk', phase, flat)(rigBone(name), joint(person, name))[2];
      const phases = Array.from({ length: 24 }, (_, at) => at / 24);
      const swing = (name: (typeof RIG_BONES)[number]): number[] =>
        phases.map((phase) => ahead(name, phase));
      const together = (one: number[], two: number[]): number => {
        const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
        const [a, b] = [mean(one), mean(two)];
        return one.reduce((sum, value, at) => sum + (value - a) * ((two[at] ?? 0) - b), 0);
      };
      const [left, right] = [swing('foot.L'), swing('foot.R')];
      expect(together(left, right), person.name).toBeLessThan(0);
      expect(together(left, swing('wrist.R')), person.name).toBeGreaterThan(0);
      expect(together(left, swing('wrist.L')), person.name).toBeLessThan(0);
      // Non-vacuity: a stride, not a shuffle.
      expect(Math.max(...left) - Math.min(...left), person.name).toBeGreaterThan(0.4);
    }
  });

  it('hangs the arms of somebody standing by their side, which the rest pose holds out', () => {
    const flat = { x: 0, y: 0, z: 0, yaw: 0, height: 1.72 };
    for (const person of PEOPLE) {
      const of = posed(person, 'stand', 0, flat);
      for (const side of ['L', 'R'] as const) {
        const shoulder = of(rigBone(`upperarm01.${side}`), joint(person, `upperarm01.${side}`));
        const wrist = of(rigBone(`wrist.${side}`), joint(person, `wrist.${side}`));
        const out = Math.abs(wrist[0]) - Math.abs(shoulder[0]);
        expect(out, person.name).toBeLessThan(0.15);
        expect(out, person.name).toBeGreaterThan(-0.05);
        expect(shoulder[1] - wrist[1], person.name).toBeGreaterThan(0.35);
        // At rest they reach well out.
        const rest = Math.abs(joint(person, `wrist.${side}`)[0] ?? 0);
        expect(rest - Math.abs(joint(person, `upperarm01.${side}`)[0] ?? 0)).toBeGreaterThan(0.25);
      }
    }
  });
});
