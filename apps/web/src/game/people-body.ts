// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A person's body as the renderer holds it — #1541; since the owner's request
 * of 2026-11-18 a MODEL, and since #5034 eight of them, each dressed for a
 * warm day and for a cold one, at three levels of detail
 * (`realistic-assets.ts` §`REALISTIC_PEOPLE`, made by
 * `tools/realistic/blender/process_people.py`). This file is the arithmetic of
 * the tables they are kept in, of which level a person is drawn at, and of
 * drawing every one of them in ONE instanced call.
 *
 * ## What one person is
 *
 * Three groups of triangles at one level: what they wear whatever the day is
 * (`always`), the `warm` clothes or the `cold` ones, and a `bare` head's hair
 * or a `hat` over it ({@link PersonGroup}). A scenery cyclist is the first
 * two: their helmet is the bicycle's draw.
 *
 * ## One call for eight bodies: the chunks
 *
 * Eight bodies at three levels are many index buffers, and an instanced draw
 * has one. So the shared geometry holds no body at all: it is
 * {@link PEOPLE_CHUNK_TRIANGLES} triangles of numbered CORNERS, one instance
 * draws one CHUNK of one group, and the vertex shader looks its corner up in
 * the CORNER table and that vertex in the VERTEX table ({@link packVertex}).
 * A group's last chunk leaves its spare corners on one point.
 *
 * ## Moved by bones, not by a baked animation
 *
 * Until #5034 every body's every vertex was kept at every phase of every gait
 * (`#1541`'s "about 1 MiB of animation texture"), which three bodies of 1 800
 * triangles filled. A vertex is kept ONCE here, in 16 bytes, with the three
 * bones that move it; `people-rig.ts` poses each person's 24 bones on the CPU
 * each frame into a row of the POSE table, and the shader moves the vertex by
 * them. The three tables together are held to the same
 * {@link PERSON_ANIMATION_MAX_BYTES}.
 *
 * ## Levels
 *
 * {@link levelReach} and {@link levelShares}: a person is drawn `near`,
 * `middle` or `far` by how far the eye is, and across each boundary by BOTH, a
 * share of the pixels each — a screen-door pattern the two split between them.
 * A share is a continuous function of where everybody stands, so nobody
 * changes in one frame, and nobody arrives or leaves in one either. There is
 * no flat picture any more: the far body wears the same clothes.
 *
 * Pure, and names no rendering library.
 */

/**
 * The people the model holds, and must hold: **8**, in `people.ts` §`PEOPLE_BODIES`' order.
 *
 * @test-facing the committed model and the drawn one are held to it
 */
export const PEOPLE_BODY_COUNT = 8;

/** The levels, nearest first, as `process_people.py` §`LEVELS` names them. */
export const PEOPLE_LEVELS = ['near', 'middle', 'far'] as const;
export type PeopleLevel = (typeof PEOPLE_LEVELS)[number];

/** What a person is made of at a level. @see the header's "What one person is" */
export const PERSON_GROUPS = ['always', 'warm', 'cold', 'bare', 'hat'] as const;
export type PersonGroup = (typeof PERSON_GROUPS)[number];

/** Triangles one instance draws: **32**. */
export const PEOPLE_CHUNK_TRIANGLES = 32;

/**
 * The most triangles one person may be at each level, whole chunks and
 * whatever they wear: **3 392**, **1 120** and **256**. #1541's figure was
 * 2 000 for everybody within 60 m; #5034 allowed the near bodies more "where
 * the frame's ceilings allow it", and {@link PEOPLE_LEVEL_MOST} is why they do.
 */
export const PERSON_MAX_TRIANGLES: Readonly<Record<PeopleLevel, number>> = {
  near: 3_392,
  middle: 1_120,
  far: 256,
};

/**
 * The most people drawn near and middling at once: **3** and **8** — the
 * middling count the near ones too, which are drawn at both across the
 * boundary. Everybody may be drawn far. With {@link PERSON_MAX_TRIANGLES} that
 * is 31 424 triangles at the very most, of `realistic-budget.ts`
 * §`REALISTIC_PEOPLE_TRIANGLES`' 32 000.
 */
export const PEOPLE_LEVEL_MOST = { near: 3, middle: 8 } as const;

/**
 * How far from the eye each level reaches, metres: a near body to **12**, a
 * middling one to **45**. A 1.7 m person 12 m off is about 170 pixels of an
 * 800-pixel-high frame, and 45 m off about 45.
 */
export const PEOPLE_LEVEL_METRES = { near: 12, middle: 45 } as const;

/** How many metres each boundary's change is spread over, inside its reach. */
export const PEOPLE_LEVEL_BAND = { near: 3, middle: 8, edge: 12 } as const;

/** Where a frame's boundaries are, metres. @see levelReach */
export interface LevelReach {
  readonly near: number;
  readonly middle: number;
}

/**
 * Where this frame's boundaries are, for people `distances` metres from the
 * eye, nearest first: {@link PEOPLE_LEVEL_METRES}, or how far the first person
 * there is no room for is, if nearer. So that person's share is nothing
 * before their place in the order is, and a change of order changes no share.
 */
export function levelReach(
  distances: readonly number[],
  most: { readonly near: number; readonly middle: number } = PEOPLE_LEVEL_MOST,
): LevelReach {
  return {
    near: Math.min(PEOPLE_LEVEL_METRES.near, distances[most.near] ?? Number.POSITIVE_INFINITY),
    middle: Math.min(
      PEOPLE_LEVEL_METRES.middle,
      distances[most.middle] ?? Number.POSITIVE_INFINITY,
    ),
  };
}

function within(reach: number, distance: number, band: number): number {
  return Math.min(1, Math.max(0, (reach - distance) / band));
}

/**
 * The share of a person's pixels each level draws, as where each one's share
 * begins and ends in `[0, 1]`: near from 0, then middle, then far, which stops
 * at `present`. `[a, a]` draws nothing. Between them they are `present`.
 */
export function levelShares(
  distance: number,
  reach: LevelReach,
  present: number,
): Readonly<Record<PeopleLevel, readonly [number, number]>> {
  const near = Math.min(present, within(reach.near, distance, PEOPLE_LEVEL_BAND.near));
  const middle = Math.min(
    present,
    Math.max(near, within(reach.middle, distance, PEOPLE_LEVEL_BAND.middle)),
  );
  return { near: [0, near], middle: [near, middle], far: [middle, present] };
}

/** How much of a person at the edge of who is drawn is there: 1 inside, 0 at `edge` metres. */
export function presentAt(distance: number, edge: number): number {
  return within(edge, distance, PEOPLE_LEVEL_BAND.edge);
}

/**
 * The most bytes the people's three tables — vertices, corners and poses —
 * may take together: **1 MiB**, #1541's "about 1 MiB of animation texture",
 * which was what the bodies' baked animation took.
 *
 * @test-facing held by `people-body.test.ts`, which reads the committed
 * model, and by `realistic-budget.test.ts`, which adds it to the texture estimate
 */
export const PERSON_ANIMATION_MAX_BYTES = 1024 * 1024;

/** Texels across the vertex table, each one vertex: four 32-bit whole numbers. */
export const VERTEX_TABLE_WIDTH = 256;
/** Texels across the corner table, each one corner: a 16-bit whole number, the vertex it is. */
export const CORNER_TABLE_WIDTH = 1024;

/**
 * Bytes a texel of each table.
 *
 * @test-facing with {@link peopleTableBytes}
 */
export const TABLE_TEXEL_BYTES = { vertex: 16, corner: 2, pose: 16 } as const;

/** Rows a table `width` texels wide needs for `count` of them. */
export function tableRows(count: number, width: number): number {
  return Math.max(1, Math.ceil(count / width));
}

/**
 * The bytes of the three tables, for so many vertices, corners and people.
 *
 * @test-facing `people-body.test.ts` holds the committed model to
 * {@link PERSON_ANIMATION_MAX_BYTES} by it before any renderer is built
 */
export function peopleTableBytes(vertices: number, corners: number, people: number): number {
  return (
    VERTEX_TABLE_WIDTH * tableRows(vertices, VERTEX_TABLE_WIDTH) * TABLE_TEXEL_BYTES.vertex +
    CORNER_TABLE_WIDTH * tableRows(corners, CORNER_TABLE_WIDTH) * TABLE_TEXEL_BYTES.corner +
    POSE_TABLE_WIDTH * people * TABLE_TEXEL_BYTES.pose
  );
}

/** Bones a person has: `people-rig.ts` §`RIG_BONES`. */
export const PERSON_BONES = 24;

/** Texels across the pose table: three rows of a matrix a bone, then the person's two of colours. */
export const POSE_TABLE_WIDTH = PERSON_BONES * 3 + 2;

/**
 * How far from its own origin a vertex may be, metres, either way along each
 * axis: **1.28**. A person's arms are held out 0.75 m at rest and they stand
 * 0.84 m under the origin and 1.02 over it.
 */
export const VERTEX_REACH_METRES = 1.28;

const PLACE_STEPS = 65_535;
const UV_STEPS = 16_383;

/** One vertex as the model gives it. */
export interface PersonVertex {
  readonly place: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly uv: readonly [number, number];
  /** Up to three of {@link PERSON_BONES} bones, and each one's share. */
  readonly bones: readonly [number, number, number];
  readonly weights: readonly [number, number, number];
  readonly region: PersonRegion;
}

/**
 * A vertex as four 32-bit whole numbers, written at `at` of `into`:
 *
 * 1. `x`, then `y` 16 bits up, each a 65 535th of {@link VERTEX_REACH_METRES}
 *    either way — 0.04 mm;
 * 2. `z`, then the three bones, five bits each;
 * 3. the first two bones' weights in 255ths — the third's is the rest — then
 *    the normal's octahedral pair ({@link packNormal}), a byte each;
 * 4. the place in the atlas, 14 bits each way, then the region.
 *
 * The vertex shader's decode is `three-renderer.ts` §`PEOPLE_VERTEX_GLSL`.
 */
export function packVertex(vertex: PersonVertex, into: Uint32Array, at: number): void {
  const place = (value: number): number => {
    if (Math.abs(value) > VERTEX_REACH_METRES) {
      throw new Error("a person's vertex is further out than the table can say");
    }
    return Math.round((value / VERTEX_REACH_METRES / 2 + 0.5) * PLACE_STEPS);
  };
  const share = (value: number, steps: number): number =>
    Math.min(steps, Math.max(0, Math.round(value * steps)));
  const [x, y, z] = vertex.place;
  const [a, b, c] = vertex.bones;
  const [u, v] = packNormal(...vertex.normal);
  into[at] = (place(x) | (place(y) << 16)) >>> 0;
  into[at + 1] = (place(z) | (a << 16) | (b << 21) | (c << 26)) >>> 0;
  into[at + 2] =
    (share(vertex.weights[0], 255) |
      (share(vertex.weights[1], 255) << 8) |
      (u << 16) |
      (v << 24)) >>>
    0;
  into[at + 3] =
    (share(vertex.uv[0], UV_STEPS) |
      (share(vertex.uv[1], UV_STEPS) << 14) |
      (vertex.region << 28)) >>>
    0;
}

/**
 * The vertex {@link packVertex} packed — what the vertex shader does in GLSL.
 *
 * @test-facing the shader's twin: `people-body.test.ts` holds how near a
 * vertex comes back; the browser gate draws with the GLSL
 */
export function unpackVertex(from: Uint32Array, at: number): PersonVertex {
  const [one, two, three, four] = [0, 1, 2, 3].map((each) => from[at + each] ?? 0) as [
    number,
    number,
    number,
    number,
  ];
  const place = (value: number): number =>
    ((value & 0xffff) / PLACE_STEPS - 0.5) * 2 * VERTEX_REACH_METRES;
  const first = (three & 0xff) / 255;
  const second = ((three >>> 8) & 0xff) / 255;
  return {
    place: [place(one), place(one >>> 16), place(two)],
    normal: unpackNormal((three >>> 16) & 0xff, three >>> 24),
    uv: [(four & UV_STEPS) / UV_STEPS, ((four >>> 14) & UV_STEPS) / UV_STEPS],
    bones: [(two >>> 16) & 31, (two >>> 21) & 31, (two >>> 26) & 31],
    weights: [first, second, 1 - first - second],
    region: (four >>> 28) as PersonRegion,
  };
}

/** A unit normal as two bytes: the octahedral map's two numbers (Meyer et al., 2010). @see unpackNormal */
export function packNormal(x: number, y: number, z: number): readonly [number, number] {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / sum;
  let v = z / sum;
  if (y < 0) {
    const foldedU = (1 - Math.abs(v)) * (u >= 0 ? 1 : -1);
    const foldedV = (1 - Math.abs(u)) * (v >= 0 ? 1 : -1);
    u = foldedU;
    v = foldedV;
  }
  const byte = (value: number): number =>
    Math.min(255, Math.max(0, Math.round((value * 0.5 + 0.5) * 255)));
  return [byte(u), byte(v)];
}

/**
 * The unit normal {@link packNormal} packed.
 *
 * @test-facing the shader's twin, as {@link unpackVertex} is
 */
export function unpackNormal(a: number, b: number): readonly [number, number, number] {
  const u = (a / 255) * 2 - 1;
  const v = (b / 255) * 2 - 1;
  const y = 1 - Math.abs(u) - Math.abs(v);
  const fold = Math.max(-y, 0);
  const x = u + (u >= 0 ? -fold : fold);
  const z = v + (v >= 0 ? -fold : fold);
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/**
 * How much of a skin tone's light its albedo keeps: **0.72**. @see skinAlbedo
 */
export const SKIN_ALBEDO_SHARE = 0.72;

/**
 * The power a BRIGHT skin tone's colour, taken as a share of its own
 * luminance, is raised to: **1.4**. @see skinAlbedo
 */
export const SKIN_CHROMA = 1.4;

/**
 * The luminance at and over which a tone is raised to the whole of
 * {@link SKIN_CHROMA}: **0.45**. A darker tone is raised by less, in
 * proportion, and black by nothing. @see skinAlbedo
 */
export const SKIN_BRIGHT = 0.45;

/** Rec. 709's luminance of a linear colour: what {@link skinAlbedo} weighs a tone by. */
export const SKIN_LUMINANCE = [0.2126, 0.7152, 0.0722] as const;

/**
 * A person's skin as the light meets it, from the tone they were given
 * (`people.ts` §`SKIN_TONES`), both linear RGB — what both people materials
 * do in GLSL (`three-renderer.ts` §`PEOPLE_COLOUR_GLSL`).
 *
 * ## Why a tone is not an albedo
 *
 * `SKIN_TONES` are how skin LOOKS — sRGB picked off a screen — and they were
 * handed to a physically based material as what skin REFLECTS. The lightest,
 * `0xf1c6a6`, reflects 62 % of the light that way, where the realistic
 * rider's skin (`rider_kit.py` §`SKIN_TONE`) reflects 36 %; and the realistic
 * world's tone map (AgX) takes the colour out of whatever is that bright. A
 * face in the sun was drawn `(197, 182, 169)` from a tone of
 * `(241, 198, 166)`: pale, grey and waxy, with white hands — the owner's
 * pictures of PR #2844. The shade side of the same neck was the tone itself,
 * which is how the fault hid.
 *
 * So the albedo is the tone at {@link SKIN_ALBEDO_SHARE} of its luminance,
 * and its colour — each channel as a share of that luminance — raised to
 * {@link SKIN_CHROMA}: deeper and redder, as skin lit through is. The lightest
 * tone then reflects 45 % and the same face is drawn `(189, 162, 144)`. A
 * grey stays grey. A deep tone is not bright enough for the tone map to
 * bleach, and the whole power drew its legs brick red: the power falls to 1
 * with the tone's luminance under {@link SKIN_BRIGHT}, so the deepest keeps
 * its own colour at 72 % of its light.
 *
 * ⚠️ The figures are fitted by eye to the harness's renders in the realistic
 * world's own light, not derived: change one and look again.
 *
 * @test-facing the shader's twin: `people-body.test.ts` holds the GLSL's own
 * text to this, and every tone to a ceiling the rider's skin is under
 */
export function skinAlbedo(tone: readonly [number, number, number]): [number, number, number] {
  const light = Math.max(
    tone[0] * SKIN_LUMINANCE[0] + tone[1] * SKIN_LUMINANCE[1] + tone[2] * SKIN_LUMINANCE[2],
    0.0001,
  );
  const chroma = 1 + (SKIN_CHROMA - 1) * Math.min(light / SKIN_BRIGHT, 1);
  const of = (channel: number): number =>
    SKIN_ALBEDO_SHARE * light * Math.pow(channel / light, chroma);
  return [of(tone[0]), of(tone[1]), of(tone[2])];
}

/**
 * What a part of a person's body wears. The numbers are what a vertex
 * carries. `own` takes none of the person's colours: an eye, and the white
 * shirt under a suit, which the atlas holds as they are.
 */
export const PersonRegion = {
  skin: 0,
  top: 1,
  bottoms: 2,
  shoes: 3,
  hair: 4,
  hat: 5,
  own: 6,
} as const;

/** One of {@link PersonRegion}'s values. */
export type PersonRegion = (typeof PersonRegion)[keyof typeof PersonRegion];

/**
 * The region a primitive of the people's model is, by the name the pipeline
 * gave its material (`process_people.py` §`REGION`), or `undefined` for a
 * name that is none of them — which the renderer refuses, never paints as skin.
 */
export function regionNamed(name: string): PersonRegion | undefined {
  return Object.hasOwn(PersonRegion, name)
    ? PersonRegion[name as keyof typeof PersonRegion]
    : undefined;
}

/** Which person, level and group a node of the model is. */
export interface PersonPart {
  readonly person: string;
  readonly level: PeopleLevel;
  readonly group: PersonGroup;
}

/** What a node of the model is, by the name `process_people.py` gave it, or `undefined`. */
export function personPartNamed(name: string): PersonPart | undefined {
  const [, person = '', level = '', group = ''] =
    /^(person-[a-z])-([a-z]+)-([a-z]+)$/.exec(name) ?? [];
  const known =
    (PEOPLE_LEVELS as readonly string[]).includes(level) &&
    (PERSON_GROUPS as readonly string[]).includes(group);
  return known ? { person, level: level as PeopleLevel, group: group as PersonGroup } : undefined;
}
