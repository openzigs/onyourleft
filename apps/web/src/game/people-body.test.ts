// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people's bodies — #1541, the owner's request of 2026-11-18 (real
 * models) and #5034 (eight of them, dressed for the season, at three levels).
 * The committed model is read back through glTF 2.0's own accessors, which is
 * what a loader reads, and held to the budgets its drawing spends: a body's
 * triangles, the most of them in a frame, and the three data tables. What
 * jsdom cannot do — draw them, count the call — `browser/game.browser.spec.ts`
 * §"#1541" does, and `realistic-textures.test.ts` reads the belt back through
 * the real loader.
 */

import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GlslProgram } from './glsl-program-testing';
import { readGlb, type GlbFile } from './model-bytes-testing';
import {
  PEOPLE_BODY_COUNT,
  PEOPLE_CHUNK_TRIANGLES,
  PEOPLE_LEVELS,
  PEOPLE_LEVEL_BAND,
  PEOPLE_LEVEL_METRES,
  PEOPLE_LEVEL_MOST,
  PERSON_ANIMATION_MAX_BYTES,
  PERSON_GROUPS,
  PERSON_MAX_TRIANGLES,
  PersonRegion,
  SKIN_LUMINANCE,
  VERTEX_REACH_METRES,
  levelReach,
  levelShares,
  packNormal,
  packVertex,
  peopleTableBytes,
  personPartNamed,
  presentAt,
  regionNamed,
  skinAlbedo,
  unpackNormal,
  unpackVertex,
  type PeopleLevel,
  type PersonGroup,
  type PersonVertex,
} from './people-body';
import {
  CLOTHES,
  PEOPLE_BODIES,
  PEOPLE_FAR_MAX,
  PEOPLE_NEAR_MAX,
  PERSON_HEIGHT,
  SKIN_TONES,
} from './people';
import { REALISTIC_PEOPLE, REALISTIC_RIDER } from './realistic-assets';
import { REALISTIC_PEOPLE_TRIANGLES, REALISTIC_TEXTURE_PIXELS } from './realistic-budget';
import { accessorValues, fileKtx2Facts } from './realistic-bytes-testing';
import { SCENERY_CYCLISTS_MAX } from './scenery-cyclists';
import { PEOPLE_COLOUR_GLSL, PEOPLE_DITHER_GLSL, PEOPLE_VERTEX_GLSL } from './three-renderer';

const shipped = (file: string): string =>
  fileURLToPath(new URL(`../../public/realistic/${file}`, import.meta.url));

/** What the tests read of a file's nodes and skins, which `GltfDocument` does not type. */
interface Rigged {
  readonly nodes: readonly {
    readonly name?: string;
    readonly mesh?: number;
    readonly skin?: number;
  }[];
  readonly skins: readonly {
    readonly joints: readonly number[];
    readonly inverseBindMatrices: number;
  }[];
  readonly meshes: readonly {
    readonly name?: string;
    readonly primitives: readonly {
      readonly attributes: Readonly<Record<string, number>>;
      readonly indices: number;
      readonly material?: number;
    }[];
  }[];
}

/** A vertex of the committed model: where it is, its region, and the bone that moves it most. */
interface VertexRead {
  readonly at: readonly [number, number, number];
  readonly region: string;
  readonly bone: string;
}

/** One group of one person at one level: what a chunk of the draw is a piece of. */
interface PartRead {
  readonly triangles: number;
  readonly regions: readonly string[];
  readonly vertices: readonly VertexRead[];
  /** The bounds of its texture coordinates, `[uMin, vMin, uMax, vMax]`, and how many bones move a vertex at most. */
  readonly uvBounds: readonly [number, number, number, number];
  readonly bonesAtOnce: number;
}

/** One person of the committed model. */
interface PersonRead {
  readonly name: string;
  readonly bones: readonly string[];
  readonly inverseBind: readonly number[];
  readonly parts: Readonly<Record<PeopleLevel, Readonly<Record<PersonGroup, PartRead>>>>;
  /** Where a bone's joint is at rest. */
  readonly joint: (bone: string) => [number, number, number];
}

function peopleOf(file: GlbFile): PersonRead[] {
  const rigged = file.json as unknown as Rigged;
  const read = (index: number): number[] => [
    ...accessorValues(file.json, file.binary, index).values,
  ];
  const people = new Map<string, PersonRead>();
  for (const node of rigged.nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const part = personPartNamed(node.name ?? '');
    const mesh = rigged.meshes[node.mesh];
    const skin = rigged.skins[node.skin];
    if (part === undefined || mesh === undefined || skin === undefined) {
      throw new Error(`a node of nobody: ${node.name ?? ''}`);
    }
    const bones = skin.joints.map((joint) => rigged.nodes[joint]?.name ?? '');
    const inverse = read(skin.inverseBindMatrices);
    const vertices: VertexRead[] = [];
    const bounds: [number, number, number, number] = [1, 1, 0, 0];
    let bonesAtOnce = 0;
    for (const primitive of mesh.primitives) {
      const [position, joints, weights, uv] = [
        'POSITION',
        'JOINTS_0',
        'WEIGHTS_0',
        'TEXCOORD_0',
      ].map((name) => read(primitive.attributes[name] as number)) as [
        number[],
        number[],
        number[],
        number[],
      ];
      const region = file.json.materials?.[primitive.material ?? -1]?.name ?? '';
      for (let vertex = 0; vertex < position.length / 3; vertex += 1) {
        const shares = weights.slice(vertex * 4, vertex * 4 + 4);
        bonesAtOnce = Math.max(bonesAtOnce, shares.filter((share) => share > 0).length);
        const most = shares.indexOf(Math.max(...shares));
        vertices.push({
          at: position.slice(vertex * 3, vertex * 3 + 3) as [number, number, number],
          region,
          bone: bones[joints[vertex * 4 + most] ?? -1] ?? '',
        });
        const [u, v] = [uv[vertex * 2] ?? 0, uv[vertex * 2 + 1] ?? 0];
        bounds[0] = Math.min(bounds[0], u);
        bounds[1] = Math.min(bounds[1], v);
        bounds[2] = Math.max(bounds[2], u);
        bounds[3] = Math.max(bounds[3], v);
      }
    }
    const person: PersonRead = people.get(part.person) ?? {
      name: part.person,
      bones,
      inverseBind: inverse,
      parts: { near: {}, middle: {}, far: {} } as PersonRead['parts'],
      // The model's joints only move at rest, so a joint is minus its inverse bind's translation.
      joint: (bone) =>
        inverse
          .slice(bones.indexOf(bone) * 16 + 12, bones.indexOf(bone) * 16 + 15)
          .map((value) => -value) as [number, number, number],
    };
    people.set(part.person, person);
    (person.parts[part.level] as Record<PersonGroup, PartRead>)[part.group] = {
      triangles: mesh.primitives.reduce(
        (sum, primitive) => sum + (file.json.accessors?.[primitive.indices]?.count ?? 0) / 3,
        0,
      ),
      regions: mesh.primitives.map(
        (primitive) => file.json.materials?.[primitive.material ?? -1]?.name ?? '',
      ),
      vertices,
      uvBounds: bounds,
      bonesAtOnce,
    };
  }
  return [...people.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

const PEOPLE = peopleOf(readGlb(shipped(REALISTIC_PEOPLE.model)));

/** The groups a person is drawn from, dressed for a day. */
const dressed = (day: 'warm' | 'cold', hat: boolean): readonly PersonGroup[] => [
  'always',
  day,
  hat ? 'hat' : 'bare',
];

/** Every vertex of a person near, dressed for a day. */
const near = (person: PersonRead, day: 'warm' | 'cold'): VertexRead[] =>
  dressed(day, day === 'cold').flatMap((group) => [...person.parts.near[group].vertices]);

describe('the people are models — the owner’s request of 2026-11-18, and #5034', () => {
  it('ships the eight people `people.ts` draws from, each with every group at every level', () => {
    expect(PEOPLE.map((person) => person.name)).toEqual(PEOPLE_BODIES.map(({ name }) => name));
    expect(PEOPLE.length).toBe(PEOPLE_BODY_COUNT);
    for (const person of PEOPLE) {
      for (const level of PEOPLE_LEVELS) {
        for (const group of PERSON_GROUPS) {
          const part = person.parts[level][group];
          expect(part.triangles, `${person.name} ${level} ${group}`).toBeGreaterThan(20);
          for (const region of part.regions) expect(regionNamed(region)).not.toBeUndefined();
          // The table says three bones a vertex: no fourth is dropped on the way.
          expect(part.bonesAtOnce).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it('keeps every person inside their level’s triangles, and a full frame of them inside 32 000', () => {
    const chunks = (triangles: number): number => Math.ceil(triangles / PEOPLE_CHUNK_TRIANGLES);
    const most = { near: 0, middle: 0, far: 0 };
    for (const person of PEOPLE) {
      for (const level of PEOPLE_LEVELS) {
        for (const day of ['warm', 'cold'] as const) {
          for (const hat of [false, true]) {
            const drawn =
              PEOPLE_CHUNK_TRIANGLES *
              dressed(day, hat).reduce(
                (sum, group) => sum + chunks(person.parts[level][group].triangles),
                0,
              );
            expect(drawn, `${person.name} ${level}`).toBeLessThanOrEqual(
              PERSON_MAX_TRIANGLES[level],
            );
            most[level] = Math.max(most[level], drawn);
          }
        }
      }
    }
    // The figures are what the model takes, not slack over it.
    expect(most).toEqual(PERSON_MAX_TRIANGLES);
    // #5034: more than #1541's 2 000 for a body at 5 m.
    expect(PERSON_MAX_TRIANGLES.near).toBeGreaterThan(2_000);
    const frame =
      PEOPLE_LEVEL_MOST.near * PERSON_MAX_TRIANGLES.near +
      PEOPLE_LEVEL_MOST.middle * PERSON_MAX_TRIANGLES.middle +
      (PEOPLE_NEAR_MAX + PEOPLE_FAR_MAX) * PERSON_MAX_TRIANGLES.far;
    expect(frame).toBe(31_424);
    expect(frame).toBeLessThanOrEqual(REALISTIC_PEOPLE_TRIANGLES);
  });

  it('keeps their vertices, corners and poses under 1 MiB together', () => {
    const parts = PEOPLE.flatMap((person) =>
      PEOPLE_LEVELS.flatMap((level) => PERSON_GROUPS.map((group) => person.parts[level][group])),
    );
    const vertices = parts.reduce((sum, part) => sum + part.vertices.length, 0);
    const triangles = parts.reduce((sum, part) => sum + part.triangles, 0);
    const people = PEOPLE_NEAR_MAX + PEOPLE_FAR_MAX + SCENERY_CYCLISTS_MAX;
    const bytes = peopleTableBytes(vertices, triangles * 3, people);
    expect(bytes).toBeLessThanOrEqual(PERSON_ANIMATION_MAX_BYTES);
    expect(bytes).toBeGreaterThan(PERSON_ANIMATION_MAX_BYTES / 2);
    // A corner is sixteen bits.
    expect(vertices).toBeLessThanOrEqual(0x10000);
    // THE CONTROL: baked, as they were, a texel of eight bytes a vertex a phase, they are ten times over it.
    expect(vertices * 26 * 8).toBeGreaterThan(8 * PERSON_ANIMATION_MAX_BYTES);
    // Every vertex is inside what the table can say.
    const reach = Math.max(
      ...parts.map((part) =>
        part.vertices.reduce((far, { at }) => Math.max(far, ...at.map(Math.abs)), 0),
      ),
    );
    expect(reach).toBeLessThan(VERTEX_REACH_METRES);
  });

  it('reads one square atlas of the side the budget names, and nothing outside it', () => {
    for (const person of PEOPLE) {
      for (const level of PEOPLE_LEVELS) {
        for (const group of PERSON_GROUPS) {
          const [uMin, vMin, uMax, vMax] = person.parts[level][group].uvBounds;
          expect(Math.min(uMin, vMin)).toBeGreaterThanOrEqual(0);
          expect(Math.max(uMax, vMax)).toBeLessThanOrEqual(1);
        }
      }
    }
    const atlas = fileKtx2Facts(shipped(REALISTIC_PEOPLE.atlas));
    expect([atlas.width, atlas.height]).toEqual([
      REALISTIC_TEXTURE_PIXELS.people,
      REALISTIC_TEXTURE_PIXELS.people,
    ]);
  });

  it('gives every person the rider’s 24 bones, and the first the rider’s own joints — #2722', () => {
    const rider = readGlb(shipped(REALISTIC_RIDER));
    const rigged = rider.json as unknown as Rigged;
    const skin = rigged.skins[0];
    if (skin === undefined) throw new Error('the rider has no skin');
    const riderJoints = skin.joints.map((joint) => rigged.nodes[joint]?.name ?? '');
    const riderInverse = accessorValues(rider.json, rider.binary, skin.inverseBindMatrices).values;
    for (const person of PEOPLE) expect(person.bones, person.name).toEqual(riderJoints);
    const [first, ...others] = PEOPLE;
    if (first === undefined) throw new Error('nobody');
    // A scenery cyclist is the first person moved by the seated RIDER's
    // bones: its rest joints must be where the rider's are — where each
    // inverse bind matrix sends to the origin: −Rᵀt.
    const riderJoint = (bone: number): number[] => {
      const m = riderInverse.slice(bone * 16, bone * 16 + 16);
      return [0, 1, 2].map(
        (row) =>
          -[0, 1, 2].reduce((sum, axis) => sum + (m[row * 4 + axis] ?? 0) * (m[12 + axis] ?? 0), 0),
      );
    };
    const apart = (person: PersonRead): number =>
      Math.max(
        ...riderJoints.flatMap((bone, at) => {
          const own = person.joint(bone);
          return riderJoint(at).map((value, axis) => Math.abs(value - (own[axis] ?? 0)));
        }),
      );
    expect(apart(first)).toBeLessThan(1e-4);
    // The control, and #5034's "different builds": nobody else's are there.
    for (const person of others) expect(apart(person), person.name).toBeGreaterThan(0.01);
  });

  it('makes eight different adults of them — #5034', () => {
    const measured = PEOPLE.map((person) => {
      const body = near(person, 'warm');
      const heights = body.map(({ at }) => at[1]);
      const hips = body.filter(({ bone }) => /^(root|spine05|pelvis)/.test(bone));
      return {
        name: person.name,
        tall: Math.max(...heights) - Math.min(...heights),
        wide: Math.max(...hips.map(({ at }) => at[0])) - Math.min(...hips.map(({ at }) => at[0])),
      };
    });
    console.log(
      `#5034: ${measured.map(({ name, tall, wide }) => `${name} ${tall.toFixed(2)} m tall, ${wide.toFixed(2)} m at the hips`).join('; ')}`,
    );
    const spread = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);
    expect(spread(measured.map(({ tall }) => tall))).toBeGreaterThan(0.25);
    expect(spread(measured.map(({ wide }) => wide))).toBeGreaterThan(0.05);
    // No two of one build: every pair's joints are somewhere else.
    PEOPLE.forEach((one, at) => {
      for (const other of PEOPLE.slice(at + 1)) {
        const apart = Math.max(
          ...one.inverseBind.map((value, each) => Math.abs(value - (other.inverseBind[each] ?? 0))),
        );
        expect(apart, `${one.name} and ${other.name}`).toBeGreaterThan(0.01);
      }
    });
    // And drawn as nearly as tall as they are, whatever a ride's seed says.
    PEOPLE_BODIES.forEach(({ height }, at) => {
      const tall = measured[at]?.tall ?? 0;
      expect(height[0]).toBeGreaterThanOrEqual(PERSON_HEIGHT[0]);
      expect(height[1]).toBeLessThanOrEqual(PERSON_HEIGHT[1]);
      expect(height[0] / tall).toBeGreaterThan(0.9);
      expect(height[1] / tall).toBeLessThan(1.15);
    });
  });

  it('dresses each for a warm day and a cold one: bare forearms, and sleeves to the wrist and a hat — #5034', () => {
    for (const person of PEOPLE) {
      const forearm = (day: 'warm' | 'cold') =>
        person.parts.near[day].vertices.filter(({ bone }) => bone.startsWith('lowerarm01'));
      expect(forearm('warm').length, person.name).toBeGreaterThan(20);
      // Short sleeves: nothing on the forearm but skin.
      expect(new Set(forearm('warm').map(({ region }) => region)), person.name).toEqual(
        new Set(['skin']),
      );
      const cold = forearm('cold');
      expect(cold.length, person.name).toBeGreaterThan(20);
      expect(cold.filter(({ region }) => region === 'skin').length, person.name).toBe(0);
      expect(person.parts.near.hat.regions, person.name).toContain('hat');
      expect(person.parts.near.bare.regions, person.name).not.toContain('hat');
      // And at the farthest level still: the same clothes, not a picture of others.
      expect(person.parts.far.hat.regions, person.name).toContain('hat');
      const farArms = person.parts.far.warm.vertices.filter(({ bone }) =>
        /^(lowerarm01|wrist)/.test(bone),
      );
      expect(new Set(farArms.map(({ region }) => region)), person.name).toEqual(new Set(['skin']));
    }
  });
});

describe('the people, polished — the owner’s pictures of PR #2844', () => {
  it('has no thigh under the skirt to come through its front', () => {
    const [, woman, , , man] = PEOPLE;
    if (woman === undefined || man === undefined) throw new Error('nobody');
    const summer = near(woman, 'warm');
    const skirt = summer.filter((vertex) => vertex.region === 'bottoms');
    const hem = Math.min(...skirt.map((vertex) => vertex.at[1]));
    // A skirt: it stops above the knee.
    expect(hem).toBeGreaterThan(woman.joint('lowerleg01.L')[1]);
    const leg = summer.filter(
      (vertex) => vertex.region === 'skin' && /^(upperleg|lowerleg|pelvis|root)/.test(vertex.bone),
    );
    const highest = Math.max(...leg.map((vertex) => vertex.at[1]));
    // Non-vacuity: she has legs, and they begin inside the hem.
    expect(leg.length).toBeGreaterThan(40);
    expect(highest).toBeGreaterThan(hem);
    // A finger's length up inside it, where no stride shows them, and no further.
    expect(highest).toBeLessThan(hem + 0.07);
    // The control: trousers hide the thighs in them.
    expect(
      near(man, 'warm').filter(
        (vertex) => vertex.region === 'skin' && vertex.bone.startsWith('upperleg'),
      ),
    ).toEqual([]);
  });

  it('curls every hand: no finger reaches straight out past the wrist', () => {
    for (const person of PEOPLE) {
      for (const side of ['L', 'R']) {
        const wrist = person.joint(`wrist.${side}`);
        const elbow = person.joint(`lowerarm01.${side}`);
        const forearm = Math.hypot(...wrist.map((value, axis) => value - (elbow[axis] ?? 0)));
        const hand = person.parts.near.always.vertices.filter(
          (vertex) => vertex.region === 'skin' && vertex.bone === `wrist.${side}`,
        );
        // #5034: hands that hold up at 5 m are not mittens.
        expect(hand.length).toBeGreaterThan(80);
        const reach = Math.max(
          ...hand.map((vertex) =>
            Math.hypot(...vertex.at.map((value, axis) => value - (wrist[axis] ?? 0))),
          ),
        );
        // A flat hand is three quarters of a forearm long; a relaxed one's
        // fingertips are curled back to well inside that.
        expect(reach / forearm, person.name).toBeLessThan(0.66);
        // And it is still a hand, not a stump.
        expect(reach / forearm, person.name).toBeGreaterThan(0.4);
      }
    }
  });

  it('lights skin as skin: no tone as bright as it looks, the light ones deeper in colour, the deep ones their own', () => {
    const glsl = new GlslProgram(PEOPLE_COLOUR_GLSL);
    const linear = (byte: number): number => {
      const c = byte / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const toneOf = (hex: number): [number, number, number] => [
      linear(hex >> 16),
      linear((hex >> 8) & 0xff),
      linear(hex & 0xff),
    ];
    const lightOf = (colour: readonly number[]): number =>
      colour.reduce((sum, value, channel) => sum + value * (SKIN_LUMINANCE[channel] ?? 0), 0);
    const [lightest, deepest] = [SKIN_TONES[0], SKIN_TONES[SKIN_TONES.length - 1]];
    if (lightest === undefined || deepest === undefined) throw new Error('no skin tones');
    for (const hex of SKIN_TONES) {
      const tone = toneOf(hex);
      const albedo = skinAlbedo(tone);
      // The shader's own text gives what the twin gives, from the packed colour.
      const drawn = glsl.call('oylColourOf', 0, [hex, 0, 0, 0], [0, 0, 0, 0]) as readonly number[];
      albedo.forEach((value, channel) => expect(drawn[channel]).toBeCloseTo(value, 9));
      // Dimmer than the tone by a fifth and more, and still skin: red over green over blue.
      expect(lightOf(albedo)).toBeLessThan(0.8 * lightOf(tone));
      expect(lightOf(albedo)).toBeGreaterThan(0.6 * lightOf(tone));
      expect(albedo[0]).toBeGreaterThan(albedo[1]);
      expect(albedo[1]).toBeGreaterThan(albedo[2]);
    }
    // The lightest tone reflected 62 % as a tone; the realistic rider's skin reflects 36 %.
    expect(lightOf(toneOf(lightest))).toBeGreaterThan(0.6);
    expect(lightOf(skinAlbedo(toneOf(lightest)))).toBeLessThan(0.47);
    // Deeper in colour where the tone map bleaches: the lightest's red over its blue grows by a third…
    const redOverBlue = (colour: readonly number[]): number => (colour[0] ?? 0) / (colour[2] ?? 1);
    expect(redOverBlue(skinAlbedo(toneOf(lightest)))).toBeGreaterThan(
      1.3 * redOverBlue(toneOf(lightest)),
    );
    // …and the deepest keeps its own, to a tenth.
    expect(redOverBlue(skinAlbedo(toneOf(deepest)))).toBeLessThan(
      1.1 * redOverBlue(toneOf(deepest)),
    );
    // A grey is still a grey, and black is black.
    const grey = skinAlbedo([0.3, 0.3, 0.3]);
    expect(grey[0]).toBeCloseTo(grey[2], 12);
    expect(skinAlbedo([0, 0, 0]).every((value) => value >= 0 && value < 1e-3)).toBe(true);
    // THE CONTROL: only skin is treated so. Every other region is its own colour, unpacked.
    const [top, bottoms, shoes, hair, hat] = CLOTHES as [number, number, number, number, number];
    const worn = { top, bottoms, shoes, hair, hat };
    for (const [name, colour] of Object.entries(worn)) {
      const drawn = glsl.call(
        'oylColourOf',
        PersonRegion[name as keyof typeof worn],
        [0, top, bottoms, shoes],
        [hair, hat, 0, 0],
      ) as readonly number[];
      toneOf(colour).forEach((value, channel) => expect(drawn[channel]).toBeCloseTo(value, 9));
    }
    // And what is painted in the atlas as it is, an eye, takes none.
    expect(
      glsl.call('oylColourOf', PersonRegion.own, [top, top, top, top], [hair, hat, 0, 0]),
    ).toEqual([1, 1, 1]);
  });
});

describe('the people’s tables', () => {
  const vertex: PersonVertex = {
    place: [-0.731, 0.402, 0.118],
    normal: [0.6, -0.48, 0.64],
    uv: [0.873, 0.041],
    bones: [23, 4, 11],
    weights: [0.6, 0.3, 0.1],
    region: PersonRegion.own,
  };

  it('keeps a vertex to a twentieth of a millimetre in four whole numbers, at its own place', () => {
    const table = new Uint32Array(12).fill(7);
    packVertex(vertex, table, 4);
    expect([...table.slice(0, 4), ...table.slice(8)]).toEqual(Array(8).fill(7));
    const back = unpackVertex(table, 4);
    back.place.forEach((value, axis) =>
      expect(Math.abs(value - (vertex.place[axis] ?? 0))).toBeLessThan(5e-5),
    );
    back.uv.forEach((value, axis) =>
      expect(Math.abs(value - (vertex.uv[axis] ?? 0))).toBeLessThan(1e-4),
    );
    expect(back.bones).toEqual(vertex.bones);
    back.weights.forEach((value, slot) =>
      expect(Math.abs(value - (vertex.weights[slot] ?? 0))).toBeLessThan(5e-3),
    );
    expect(back.region).toBe(PersonRegion.own);
    // The far corners of what it can say, and one step past them.
    const edge = { ...vertex, place: [VERTEX_REACH_METRES, -VERTEX_REACH_METRES, 0] as const };
    packVertex(edge, table, 0);
    expect(unpackVertex(table, 0).place[0]).toBeCloseTo(VERTEX_REACH_METRES, 6);
    expect(unpackVertex(table, 0).place[1]).toBeCloseTo(-VERTEX_REACH_METRES, 6);
    expect(() =>
      packVertex({ ...vertex, place: [0, VERTEX_REACH_METRES + 0.01, 0] }, table, 0),
    ).toThrow(/further out/);
  });

  it('is read back by the shader’s own text as its twin reads it', () => {
    const glsl = new GlslProgram(PEOPLE_VERTEX_GLSL);
    const table = new Uint32Array(4);
    packVertex(vertex, table, 0);
    const [one, two] = [table[0] ?? 0, table[1] ?? 0];
    const drawn = glsl.call('oylPlaceOf', [one & 0xffff, one >>> 16, two & 0xffff]);
    unpackVertex(table, 0).place.forEach((value, axis) =>
      expect((drawn as readonly number[])[axis]).toBeCloseTo(value, 9),
    );
  });

  it('brings a normal back within 1°, and the shader’s text brings back the same', () => {
    const glsl = new GlslProgram(PEOPLE_VERTEX_GLSL);
    let worst = 0;
    let shaderApart = 0;
    for (let ring = 0; ring <= 60; ring += 1) {
      const theta = (ring / 60) * Math.PI;
      for (let segment = 0; segment < 120; segment += 1) {
        const phi = (segment / 120) * 2 * Math.PI;
        const normal = [
          Math.sin(theta) * Math.cos(phi),
          Math.cos(theta),
          Math.sin(theta) * Math.sin(phi),
        ] as const;
        const packed = packNormal(...normal);
        const back = unpackNormal(...packed);
        const along = back[0] * normal[0] + back[1] * normal[1] + back[2] * normal[2];
        worst = Math.max(worst, Math.acos(Math.min(1, along)));
        const drawn = glsl.call('oylNormalOf', [...packed]) as readonly number[];
        shaderApart = Math.max(
          shaderApart,
          Math.hypot(...back.map((value, axis) => value - (drawn[axis] ?? 0))),
        );
      }
    }
    expect((worst * 180) / Math.PI).toBeLessThan(1);
    expect(shaderApart).toBeLessThan(1e-9);
    // Up is up and down is down: the two halves of the map do not fold together.
    expect(unpackNormal(...packNormal(0, 1, 0))[1]).toBeGreaterThan(0.99);
    expect(unpackNormal(...packNormal(0, -1, 0))[1]).toBeLessThan(-0.99);
  });

  it('names a region by its material’s name and a part by its node’s, and nothing else', () => {
    expect(regionNamed('skin')).toBe(PersonRegion.skin);
    expect(regionNamed('hat')).toBe(PersonRegion.hat);
    expect(regionNamed('')).toBeUndefined();
    expect(regionNamed('toString')).toBeUndefined();
    expect(personPartNamed('person-c-middle-cold')).toEqual({
      person: 'person-c',
      level: 'middle',
      group: 'cold',
    });
    for (const name of ['', 'person-c', 'person-c-middle-wet', 'person-c-close-cold', 'rider']) {
      expect(personPartNamed(name), name).toBeUndefined();
    }
  });
});

describe('a person changes level, comes and goes by degrees — #5034', () => {
  const share = ([from, to]: readonly [number, number]): number => to - from;
  const all = (shares: ReturnType<typeof levelShares>): number[] =>
    PEOPLE_LEVELS.map((level) => share(shares[level]));

  it('is drawn near at 5 m, far at 60, and by two levels that share every pixel between', () => {
    const reach = levelReach([]);
    expect(all(levelShares(5, reach, 1))).toEqual([1, 0, 0]);
    expect(all(levelShares(20, reach, 1))).toEqual([0, 1, 0]);
    expect(all(levelShares(60, reach, 1))).toEqual([0, 0, 1]);
    const [nearShare, middleShare] = all(levelShares(PEOPLE_LEVEL_METRES.near - 1.5, reach, 1));
    expect(nearShare).toBeCloseTo(0.5, 9);
    expect(middleShare).toBeCloseTo(0.5, 9);
  });

  it('gives each pixel to one level exactly, and as many pixels to a level as its share', () => {
    const glsl = new GlslProgram(PEOPLE_DITHER_GLSL);
    const shares = levelShares(PEOPLE_LEVEL_METRES.near - 1, levelReach([]), 0.8);
    const drawn = { near: 0, middle: 0, far: 0 };
    let nobody = 0;
    const side = 60;
    for (let x = 0; x < side; x += 1) {
      for (let y = 0; y < side; y += 1) {
        const at = glsl.call('oylDitherOf', [x + 0.5, y + 0.5]) as number;
        const levels = PEOPLE_LEVELS.filter(
          (level) => at >= shares[level][0] && at < shares[level][1],
        );
        expect(levels.length).toBeLessThanOrEqual(1);
        const [level] = levels;
        if (level === undefined) nobody += 1;
        else drawn[level] += 1;
      }
    }
    for (const level of PEOPLE_LEVELS) {
      expect(drawn[level] / side ** 2).toBeCloseTo(share(shares[level]), 1);
    }
    // Not there yet: a fifth of the pixels are nobody's.
    expect(nobody / side ** 2).toBeCloseTo(0.2, 1);
  });

  it('changes nobody in one frame, whoever passes whom: 20 people, a rider at 15 m/s, a minute', () => {
    const frame = 1 / 60;
    const people = Array.from({ length: 20 }, (_, at) => ({
      along: at * 41,
      aside: 3 + (at % 5),
      speed: at % 3 === 0 ? 3 : -1.4,
    }));
    // In one frame a person and whoever sets the reach each come 18 m/s at most.
    const least = Math.min(PEOPLE_LEVEL_BAND.near, PEOPLE_LEVEL_BAND.middle);
    const mostChange = (2 * 18 * frame) / least + 1e-9;
    let before: number[][] | undefined;
    let changed = 0;
    let atOnce = 0;
    for (let tick = 0; tick < 3600; tick += 1) {
      const eye = tick * frame * 15;
      const metres = people.map(({ along, aside, speed }) =>
        Math.hypot(along + speed * tick * frame - eye, aside),
      );
      const reach = levelReach([...metres].sort((a, b) => a - b));
      const now = metres.map((each) => all(levelShares(each, reach, presentAt(each, 180))));
      atOnce = Math.max(atOnce, now.filter(([nearShare = 0]) => nearShare > 0).length);
      now.forEach((shares, at) =>
        shares.forEach((value, level) => {
          const was = before?.[at]?.[level] ?? value;
          expect(Math.abs(value - was)).toBeLessThan(mostChange);
          if (value !== was) changed += 1;
        }),
      );
      before = now;
    }
    // Non-vacuity: they did change, all through the ride.
    expect(changed).toBeGreaterThan(1_000);
    expect(atOnce).toBeGreaterThan(0);
    expect(mostChange).toBeLessThan(0.25);
  });

  it('never draws more people near or middling than the frame has room for', () => {
    // Forty people within 5 m of one another: the crowd the counts are for.
    const metres = Array.from({ length: 40 }, (_, at) => 4 + at * 0.13);
    const reach = levelReach(metres);
    const shares = metres.map((each) => levelShares(each, reach, 1));
    expect(shares.filter(({ near: [, to] }) => to > 0).length).toBeLessThanOrEqual(
      PEOPLE_LEVEL_MOST.near,
    );
    expect(shares.filter(({ middle: [, to] }) => to > 0).length).toBeLessThanOrEqual(
      PEOPLE_LEVEL_MOST.middle,
    );
    // Everybody is drawn, whole.
    for (const each of shares) expect(share([each.near[0], each.far[1]])).toBe(1);
  });

  it('fades in from the edge of who is drawn, and is whole a band inside it', () => {
    expect(presentAt(180, 180)).toBe(0);
    expect(presentAt(180 - PEOPLE_LEVEL_BAND.edge / 2, 180)).toBeCloseTo(0.5, 9);
    expect(presentAt(180 - PEOPLE_LEVEL_BAND.edge, 180)).toBe(1);
  });
});
