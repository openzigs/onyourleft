// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people's bodies — #1541, and since #5034 twelve of Microsoft's Rocketbox
 * people at three levels of detail, and the scenery cyclist's one. The
 * committed files are read back as the renderer reads them and held to the
 * budgets their drawing spends. What jsdom cannot do — draw them, count the
 * call — `browser/game.browser.spec.ts` §"#1541" does, and
 * `realistic-textures.test.ts` reads the belt back through the real loader.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GlslProgram } from './glsl-program-testing';
import { readGlb } from './model-bytes-testing';
import {
  CYCLIST_BODY_MAX_TRIANGLES,
  PEOPLE_BODY_COUNT,
  PEOPLE_CHUNK_TRIANGLES,
  PEOPLE_LEVELS,
  PERSON_ANIMATION_MAX_BYTES,
  PERSON_BONES,
  PERSON_MAX_TRIANGLES,
  PersonKind,
  SKIN_LUMINANCE,
  VERTEX_REACH_METRES,
  cyclistPartNamed,
  packNormal,
  packVertex,
  peopleTableBytes,
  skinAlbedo,
  unpackNormal,
  unpackVertex,
  type PeopleLevel,
  type PersonGroup,
  type PersonVertex,
} from './people-body';
import { CHUNK_PLACES, chunksOf, drawnCorners } from './people-chunks';
import { readPeopleFile, type PeopleFileBody } from './people-file';
import { BUILD_HEIGHT, PEOPLE_BODIES, PEOPLE_FAR_MAX, PEOPLE_NEAR_MAX } from './people';
import { PERSON_BONE_NAMES } from './people-rig';
import { REALISTIC_CYCLIST, REALISTIC_PEOPLE, REALISTIC_RIDER } from './realistic-assets';
import { REALISTIC_TEXTURE_PIXELS } from './realistic-budget';
import { accessorValues, fileKtx2Facts } from './realistic-bytes-testing';
import { SCENERY_CYCLISTS_MAX, SKIN } from './scenery-cyclists';
import {
  PEOPLE_COLOUR_GLSL,
  PEOPLE_DITHER_GLSL,
  PEOPLE_KIND_GLSL,
  PEOPLE_VERTEX_GLSL,
} from './three-renderer';

const shipped = (file: string): string =>
  fileURLToPath(new URL(`../../public/realistic/${file}`, import.meta.url));

const FILE = readPeopleFile(Uint8Array.from(readFileSync(shipped(REALISTIC_PEOPLE.people))).buffer);
const CYCLIST = readGlb(shipped(REALISTIC_CYCLIST.model));

/** What the tests read of a file's nodes and skins, which `GltfDocument` does not type. */
interface Rigged {
  readonly nodes: readonly { readonly name?: string }[];
  readonly skins: readonly {
    readonly joints: readonly number[];
    readonly inverseBindMatrices: number;
  }[];
}

/** The vertices one group of a body draws at a level, one a corner, as the shader unpacks them. */
function cornersOf(body: PeopleFileBody, level: PeopleLevel, group: PersonGroup): PersonVertex[] {
  const { first, triangles } = body.groups[level][group];
  return drawnCorners(
    FILE.corners.subarray(first * CHUNK_PLACES, (first + chunksOf(triangles)) * CHUNK_PLACES),
  ).map((vertex) => unpackVertex(FILE.vertices, vertex * 4));
}

/** The bone that moves a vertex most. */
function boneOf({ bones, weights }: PersonVertex): string {
  return PERSON_BONE_NAMES[bones[weights.indexOf(Math.max(...weights))] ?? -1] ?? '';
}

/** What one person's whole chunks are at a level, with a hat on or not. */
const drawnAt = (body: PeopleFileBody, level: PeopleLevel, hat: boolean): number =>
  PEOPLE_CHUNK_TRIANGLES *
  (['always', hat ? 'hat' : 'bare'] as const).reduce(
    (sum, group) => sum + Math.ceil(body.groups[level][group].triangles / PEOPLE_CHUNK_TRIANGLES),
    0,
  );

describe('the people the file holds — #5034, ADR 0121', () => {
  it('ships the twelve `people.ts` draws from, in its order, each of the build it says', () => {
    expect(FILE.bodies.map(({ name }) => name)).toEqual(PEOPLE_BODIES.map(({ name }) => name));
    expect(FILE.bodies.map(({ build }) => build)).toEqual(PEOPLE_BODIES.map(({ build }) => build));
    expect(FILE.bodies.length).toBe(PEOPLE_BODY_COUNT);
    for (const { name, build, height } of FILE.bodies) {
      // Drawn at nearly the height they were made at, whatever a ride's seed says.
      const [least, most] = BUILD_HEIGHT[build];
      expect(least / height, name).toBeGreaterThan(0.85);
      expect(most / height, name).toBeLessThan(1.15);
    }
  });

  it('keeps every person inside their level’s triangles, and each level well under the nearer one', () => {
    const most = { near: 0, middle: 0, far: 0 };
    for (const body of FILE.bodies) {
      const at = (level: PeopleLevel): number =>
        Math.max(drawnAt(body, level, false), drawnAt(body, level, true));
      for (const level of PEOPLE_LEVELS) most[level] = Math.max(most[level], at(level));
      expect(at('middle'), body.name).toBeLessThan(at('near') / 2);
      expect(at('far'), body.name).toBeLessThan(at('middle') / 3);
      // And nobody is a stump: a far figure is still a figure.
      expect(at('far'), body.name).toBeGreaterThan(150);
    }
    // The figures are what the file takes, not slack over it.
    expect(most).toEqual(PERSON_MAX_TRIANGLES);
  });

  it('keeps their vertices, corners and poses, and the cyclist’s, under 1 MiB together', () => {
    const meshes = CYCLIST.json.meshes ?? [];
    const count = (accessor: number | undefined): number =>
      CYCLIST.json.accessors?.[accessor ?? -1]?.count ?? 0;
    const primitives = meshes.flatMap((mesh) => mesh.primitives ?? []);
    const cyclist = {
      vertices: primitives.reduce(
        (sum, { attributes }) => sum + count(attributes?.['POSITION']),
        0,
      ),
      corners: primitives.reduce((sum, { indices }) => sum + count(indices), 0),
    };
    expect(cyclist.corners / 3).toBeGreaterThan(1_500);
    expect(cyclist.corners / 3).toBeLessThanOrEqual(CYCLIST_BODY_MAX_TRIANGLES);
    const vertices = FILE.vertices.length / 4 + cyclist.vertices;
    const corners = FILE.corners.length + chunksOf(cyclist.corners / 3) * CHUNK_PLACES;
    const rows = PEOPLE_NEAR_MAX + PEOPLE_FAR_MAX + SCENERY_CYCLISTS_MAX;
    const bytes = peopleTableBytes(vertices, corners, rows);
    expect(bytes).toBeLessThanOrEqual(PERSON_ANIMATION_MAX_BYTES);
    expect(bytes).toBeGreaterThan(0.8 * PERSON_ANIMATION_MAX_BYTES);
    // A corner is sixteen bits.
    expect(vertices).toBeLessThanOrEqual(0x10000);
    // THE CONTROL: baked, a texel of eight bytes a vertex a frame of one walk, they are six times over it.
    expect(vertices * 38 * 8).toBeGreaterThan(6 * PERSON_ANIMATION_MAX_BYTES);
    // And every corner names a vertex there is.
    expect(FILE.corners.reduce((a, b) => Math.max(a, b), 0)).toBe(FILE.vertices.length / 4 - 1);
  });

  it('shares a chunk’s vertices as far as one index for them all can, in no more chunks than are full', () => {
    let [chunks, different, last] = [0, 0, 0];
    for (const body of FILE.bodies) {
      for (const level of PEOPLE_LEVELS) {
        for (const { first, triangles } of Object.values(body.groups[level])) {
          // End to end, each its own triangles and not one lost to the shape of a chunk.
          expect(first, body.name).toBe(last);
          last = first + chunksOf(triangles);
          const own = FILE.corners.subarray(first * CHUNK_PLACES, last * CHUNK_PLACES);
          expect(drawnCorners(own).length / 3, body.name).toBe(triangles);
          for (let at = 0; at < own.length; at += CHUNK_PLACES) {
            chunks += 1;
            different += new Set(own.subarray(at, at + CHUNK_PLACES)).size;
          }
        }
      }
    }
    expect(last * CHUNK_PLACES).toBe(FILE.corners.length);
    console.log(
      `#5034: ${String(chunks)} chunks run the vertex shader ${String(chunks * CHUNK_PLACES)} times, ` +
        `${String(chunks * PEOPLE_CHUNK_TRIANGLES * 3)} without an index; ${(different / chunks).toFixed(1)} different vertices a chunk`,
    );
    // Few places of a chunk say a vertex over again: an index of these triangles spends little.
    expect(CHUNK_PLACES * chunks).toBeLessThan(1.05 * different);
    expect(CHUNK_PLACES).toBeLessThan(0.6 * 3 * PEOPLE_CHUNK_TRIANGLES);
  });

  it('spends a near body’s triangles on the face: more than on all its clothes', () => {
    for (const body of FILE.bodies) {
      const kinds = cornersOf(body, 'near', 'always').map(({ kind }) => kind);
      const share = (...of: PersonKind[]): number =>
        kinds.filter((kind) => of.includes(kind)).length / kinds.length;
      expect(share(PersonKind.face, PersonKind.eye), body.name).toBeGreaterThan(
        share(PersonKind.cloth, PersonKind.leather),
      );
    }
  });

  it('reads every picture inside itself, at the sides the budget names, and a scarf from none', () => {
    for (const [file, width, height] of [
      [REALISTIC_PEOPLE.heads, REALISTIC_TEXTURE_PIXELS.people, REALISTIC_TEXTURE_PIXELS.people],
      [REALISTIC_PEOPLE.bodies, REALISTIC_TEXTURE_PIXELS.people, REALISTIC_TEXTURE_PIXELS.people],
      // Two pictures side by side at half the size, without the row of hair.
      [
        REALISTIC_PEOPLE.normals,
        REALISTIC_TEXTURE_PIXELS.people,
        (REALISTIC_TEXTURE_PIXELS.people * 3) / 8,
      ],
    ] as const) {
      const facts = fileKtx2Facts(shipped(file));
      expect([facts.width, facts.height], file).toEqual([width, height]);
    }
    FILE.bodies.forEach((body, at) => {
      // Four tiles across: everything but the hair's cards is in their own.
      const [column, row] = [at % 4, Math.floor(at / 4)];
      const own = PEOPLE_LEVELS.flatMap((level) => cornersOf(body, level, 'always')).filter(
        ({ kind }) => kind !== PersonKind.headCard && kind !== PersonKind.bodyCard,
      );
      expect(own.length, body.name).toBeGreaterThan(1_000);
      // Each tile once, and not two assertions a corner: those took most of the
      // five seconds a case has on a busy runner.
      const tiles = new Set(own.map(({ uv }) => uv.map((at) => Math.floor(at * 4)).join()));
      expect([...tiles], body.name).toEqual([`${String(column)},${String(row)}`]);
    });
  });

  it('makes a hat and a scarf for exactly those `people.ts` says, at every level', () => {
    FILE.bodies.forEach((body, at) => {
      const worn = PEOPLE_BODIES[at]?.hat === true;
      for (const level of PEOPLE_LEVELS) {
        const kinds = new Set(cornersOf(body, level, 'hat').map(({ kind }) => kind));
        expect([...kinds].sort(), `${body.name} ${level}`).toEqual(
          worn ? [PersonKind.hat, PersonKind.scarf] : [],
        );
      }
    });
    expect(PEOPLE_BODIES.filter(({ hat }) => hat).length).toBeGreaterThanOrEqual(4);
  });

  it('puts each hat over all of the head it is on, and nothing of the hair through it', () => {
    FILE.bodies.forEach((body, at) => {
      if (PEOPLE_BODIES[at]?.hat !== true) return;
      const crown = (corners: readonly PersonVertex[]): number =>
        Math.max(...corners.map(({ place }) => place[1]));
      const hat = cornersOf(body, 'near', 'hat').filter(({ kind }) => kind === PersonKind.hat);
      const head = cornersOf(body, 'near', 'always');
      expect(crown(hat), body.name).toBeGreaterThan(crown(head));
      // It is a hat and not a helmet: three centimetres over the head at the most.
      expect(crown(hat) - crown(head), body.name).toBeLessThan(0.04);
      // It sits on the head alone.
      for (const vertex of hat) expect(boneOf(vertex), body.name).toBe('Head');
    });
  });

  it('gives a skirt to both legs, so that no stride draws it apart', () => {
    // Weighed to one thigh or the other as the library has it, the front of a
    // skirt opens between the legs in mid-stride (Female_Adult_15's hem).
    for (const name of ['Female_Adult_15', 'Female_Party_02', 'Female_Adult_06']) {
      const body = FILE.bodies.find((each) => each.name === name) as PeopleFileBody;
      const [left, right] = [
        PERSON_BONE_NAMES.indexOf('L Thigh'),
        PERSON_BONE_NAMES.indexOf('R Thigh'),
      ];
      const shareOf = ({ bones, weights }: PersonVertex, bone: number): number =>
        bones.reduce((sum, each, slot) => sum + (each === bone ? (weights[slot] ?? 0) : 0), 0);
      const middle = cornersOf(body, 'near', 'always').filter(
        (vertex) =>
          vertex.kind === PersonKind.cloth &&
          Math.abs(vertex.place[0]) < 0.02 &&
          vertex.place[1] < 0.75 &&
          vertex.place[1] > 0.45 &&
          shareOf(vertex, left) + shareOf(vertex, right) > 0.5,
      );
      expect(middle.length, name).toBeGreaterThan(5);
      for (const vertex of middle) {
        expect(Math.abs(shareOf(vertex, left) - shareOf(vertex, right)), name).toBeLessThan(0.25);
      }
    }
  });

  it('keeps every vertex inside the skeleton and inside what the table can say', () => {
    for (let at = 0; at < FILE.vertices.length; at += 4) {
      const { bones, weights } = unpackVertex(FILE.vertices, at);
      expect(Math.max(...bones)).toBeLessThan(PERSON_BONES);
      expect(Math.min(...weights)).toBeGreaterThan(-0.005);
    }
  });
});

describe('the scenery cyclist’s body — #2722', () => {
  it('has the rider’s 24 bones, their joints where the rider’s are', () => {
    // It is moved by the seated RIDER's bones: its rest joints must be where
    // the rider's are — where each inverse bind matrix sends to the origin.
    const jointsOf = (file: typeof CYCLIST): Map<string, number[]> => {
      const rigged = file.json as unknown as Rigged;
      const skin = rigged.skins[0];
      if (skin === undefined) throw new Error('no skin');
      const inverse = accessorValues(file.json, file.binary, skin.inverseBindMatrices).values;
      return new Map(
        skin.joints.map((joint, bone) => {
          const m = inverse.slice(bone * 16, bone * 16 + 16);
          return [
            rigged.nodes[joint]?.name ?? '',
            [0, 1, 2].map(
              (row) =>
                -[0, 1, 2].reduce(
                  (sum, axis) => sum + (m[row * 4 + axis] ?? 0) * (m[12 + axis] ?? 0),
                  0,
                ),
            ),
          ];
        }),
      );
    };
    const rider = jointsOf(readGlb(shipped(REALISTIC_RIDER)));
    const cyclist = jointsOf(CYCLIST);
    expect([...cyclist.keys()]).toEqual([...rider.keys()]);
    expect(rider.size).toBe(24);
    for (const [name, place] of rider) {
      const apart = Math.hypot(
        ...place.map((value, axis) => value - (cyclist.get(name)?.[axis] ?? 9)),
      );
      expect(apart, name).toBeLessThan(1e-4);
    }
  });

  it('is a primitive a part, each named for one, in an atlas of its own', () => {
    const materials = (CYCLIST.json.materials ?? []).map(({ name }) => name ?? '');
    expect(materials.length).toBe(5);
    for (const name of materials) expect(cyclistPartNamed(name), name).toBeDefined();
    const atlas = fileKtx2Facts(shipped(REALISTIC_CYCLIST.atlas));
    expect([atlas.width, atlas.height]).toEqual([
      REALISTIC_TEXTURE_PIXELS.cyclist,
      REALISTIC_TEXTURE_PIXELS.cyclist / 4,
    ]);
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
    const [lightest, deepest] = [SKIN[0], SKIN[SKIN.length - 1]];
    if (lightest === undefined || deepest === undefined) throw new Error('no skin tones');
    for (const hex of SKIN) {
      const tone = toneOf(hex);
      const albedo = skinAlbedo(tone);
      // The shader's own text gives what the twin gives, from the packed colour.
      const drawn = glsl.call(
        'oylColourOf',
        PersonKind.skin,
        [hex, 0, 0, 0],
        [0, 0, 0, 0],
      ) as readonly number[];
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
    // THE CONTROL: only skin is treated so. Every other kind is its own colour, unpacked.
    const [top, bottoms, shoes, hair, hat, scarf] = [
      0x3d4f74, 0x5a5a5a, 0x1f1f24, 0x7a2e2e, 0xc9c1b1, 0x8c5a2f,
    ];
    const worn = { top, bottoms, shoes, hair, hat, scarf };
    for (const [name, colour] of Object.entries(worn)) {
      const drawn = glsl.call(
        'oylColourOf',
        PersonKind[name as keyof typeof worn],
        [0, top, bottoms, shoes],
        [hair, hat, scarf, 0],
      ) as readonly number[];
      toneOf(colour).forEach((value, channel) => expect(drawn[channel]).toBeCloseTo(value, 9));
    }
    // And a Rocketbox person's picture is its colour already: nothing is laid on it.
    for (const kind of ['cloth', 'handOrLeg', 'leather', 'face', 'eye', 'headCard', 'bodyCard']) {
      expect(
        glsl.call(
          'oylColourOf',
          PersonKind[kind as keyof typeof PersonKind],
          [top, top, top, top],
          [hair, hat, scarf, 0],
        ),
        kind,
      ).toEqual([1, 1, 1]);
    }
  });
});

describe('the people’s tables', () => {
  const vertex: PersonVertex = {
    place: [-0.731, 0.402, 0.118],
    normal: [0.6, -0.48, 0.64],
    uv: [0.873, 0.041],
    bones: [27, 4, 11],
    weights: [0.6, 0.3, 0.1],
    kind: PersonKind.eye,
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
    expect(back.kind).toBe(PersonKind.eye);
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

  it('says of each kind which picture it is in, as the renderer’s own text does', () => {
    const glsl = new GlslProgram(PEOPLE_KIND_GLSL);
    const kinds = (question: string): string[] =>
      Object.entries(PersonKind)
        .filter(([, kind]) => glsl.call(question, kind) === 1)
        .map(([name]) => name);
    expect(kinds('oylKnitted')).toEqual(['hat', 'scarf']);
    expect(kinds('oylInHeads')).toEqual(['face', 'eye', 'headCard']);
    expect(kinds('oylOnBicycle')).toEqual(['skin', 'top', 'bottoms', 'shoes', 'hair']);
    expect(kinds('oylCard')).toEqual(['headCard', 'bodyCard', 'hair']);
    // Four bits of a vertex say which it is.
    expect(Math.max(...Object.values(PersonKind))).toBeLessThan(16);
  });

  it('names a part of the scenery cyclist by its material’s name, and nothing else', () => {
    expect(cyclistPartNamed('skin')).toBe(PersonKind.skin);
    expect(cyclistPartNamed('hair')).toBe(PersonKind.hair);
    for (const name of ['', 'toString', 'face', 'hat']) {
      expect(cyclistPartNamed(name), name).toBeUndefined();
    }
  });
});

describe('two levels of one person in one pixel — #5034', () => {
  it('gives each pixel to one level exactly, and as many pixels to a level as its share', () => {
    const glsl = new GlslProgram(PEOPLE_DITHER_GLSL);
    // Half near, three tenths middle, and a fifth of them not there yet.
    const shares = { near: [0, 0.5], middle: [0.5, 0.8], far: [0.8, 0.8] } as const;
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
      expect(drawn[level] / side ** 2).toBeCloseTo(shares[level][1] - shares[level][0], 1);
    }
    expect(nobody / side ** 2).toBeCloseTo(0.2, 1);
  });
});
