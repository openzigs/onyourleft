// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A person's body as the renderer holds it — #1541, and since #5034 twelve of
 * Microsoft's Rocketbox people (ADR 0121, `realistic-assets.ts`
 * §`REALISTIC_PEOPLE`), and beside them the one body a scenery cyclist is
 * (§`REALISTIC_CYCLIST`). This file is the arithmetic of the tables they are
 * kept in and of drawing every one of them in ONE instanced call;
 * `people-file.ts` is the file they ship in, `people-rig.ts` moves them and
 * `people-levels.ts` says at which level of detail each is drawn.
 *
 * ## One call for thirteen bodies: the chunks
 *
 * Thirteen bodies at three levels are many index buffers, and an instanced
 * draw has one. So the shared geometry holds no body at all: it is
 * {@link PEOPLE_CHUNK_TRIANGLES} triangles over numbered PLACES, one instance
 * draws one CHUNK of one group ({@link PersonGroup}), and the vertex shader
 * looks its place up in the CORNER table and that vertex in the VERTEX table
 * ({@link packVertex}). `people-chunks.ts` says how the triangles share the
 * places; a group's last chunk leaves its spare ones on one point.
 *
 * The three levels of a person share their vertices: a farther level is made
 * of some of the nearer one's, so it costs its corners and nothing more.
 *
 * ## Moved by bones, not by a baked animation
 *
 * Until #5034 every body's every vertex was kept at every phase of every gait
 * (#1541's "about 1 MiB of animation texture"). A vertex is kept ONCE here, in
 * 16 bytes, with the three bones that move it; `people-rig.ts` poses each
 * person's bones on the CPU each frame into a row of the POSE table. The three
 * tables together are held to the same {@link PERSON_ANIMATION_MAX_BYTES}.
 *
 * Pure, and names no rendering library.
 */

/**
 * The people the file holds, and must hold: **12**, in `people.ts` §`PEOPLE_BODIES`' order.
 *
 * @test-facing the committed file and the drawn one are held to it
 */
export const PEOPLE_BODY_COUNT = 12;

/** The levels, nearest first. */
export const PEOPLE_LEVELS = ['near', 'middle', 'far'] as const;
export type PeopleLevel = (typeof PEOPLE_LEVELS)[number];

/**
 * What a person is made of at a level: what they wear whatever the day is, and
 * a `bare` head's hair or a winter `hat` and scarf over it.
 */
export const PERSON_GROUPS = ['always', 'bare', 'hat'] as const;
export type PersonGroup = (typeof PERSON_GROUPS)[number];

/** Triangles one instance draws: **32**. */
export const PEOPLE_CHUNK_TRIANGLES = 32;

/**
 * The most triangles one person may be at each level, whole chunks and
 * whatever they wear: **4 800**, **992** and **224**. What a frame may add up
 * to is `people-levels.ts`'.
 *
 * @test-facing `people-body.test.ts` holds the committed file to it
 */
export const PERSON_MAX_TRIANGLES: Readonly<Record<PeopleLevel, number>> = {
  near: 4_800,
  middle: 992,
  far: 224,
};

/** The most triangles the scenery cyclist's body may be, whole chunks: **1 824**, the 1 800 it is cut to. */
export const CYCLIST_BODY_MAX_TRIANGLES = 1_824;

/**
 * The most bytes the people's three tables — vertices, corners and poses —
 * may take together: **1 MiB**, #1541's "about 1 MiB of animation texture",
 * which was what the bodies' baked animation took.
 *
 * @test-facing held by `people-body.test.ts`, which reads the committed
 * files, and by `realistic-budget.test.ts`, which adds it to the texture estimate
 */
export const PERSON_ANIMATION_MAX_BYTES = 1024 * 1024;

/** Texels across the vertex table, each one vertex: four 32-bit whole numbers. */
export const VERTEX_TABLE_WIDTH = 256;
/** Texels across the corner table, each one place of a chunk: a 16-bit whole number, the vertex it is. */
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
 * @test-facing `people-body.test.ts` holds the committed files to
 * {@link PERSON_ANIMATION_MAX_BYTES} by it before any renderer is built
 */
export function peopleTableBytes(vertices: number, corners: number, people: number): number {
  return (
    VERTEX_TABLE_WIDTH * tableRows(vertices, VERTEX_TABLE_WIDTH) * TABLE_TEXEL_BYTES.vertex +
    CORNER_TABLE_WIDTH * tableRows(corners, CORNER_TABLE_WIDTH) * TABLE_TEXEL_BYTES.corner +
    POSE_TABLE_WIDTH * people * TABLE_TEXEL_BYTES.pose
  );
}

/** Bones a person has: `people-rig.ts` §`PERSON_BONE_NAMES`. */
export const PERSON_BONES = 28;

/** Texels across the pose table: three rows of a matrix a bone, then the person's two of colours. */
export const POSE_TABLE_WIDTH = PERSON_BONES * 3 + 2;

/**
 * How far from its own origin a vertex may be, metres, either way along each
 * axis: **2**. A person's origin is between their feet, and their crown 1.8 m
 * over it; the cyclist's is at their middle.
 */
export const VERTEX_REACH_METRES = 2;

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
  readonly kind: PersonKind;
}

/**
 * A vertex as four 32-bit whole numbers, written at `at` of `into`:
 *
 * 1. `x`, then `y` 16 bits up, each a 65 535th of {@link VERTEX_REACH_METRES}
 *    either way — 0.06 mm;
 * 2. `z`, then the three bones, five bits each;
 * 3. the first two bones' weights in 255ths — the third's is the rest — then
 *    the normal's octahedral pair ({@link packNormal}), a byte each;
 * 4. the place in the atlas, 14 bits each way, then the {@link PersonKind}.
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
      (vertex.kind << 28)) >>>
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
    kind: (four >>> 28) as PersonKind,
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
 * (`scenery-cyclists.ts` §`SKIN`: a person on foot has their picture's), both
 * linear RGB — what the people's material
 * do in GLSL (`three-renderer.ts` §`PEOPLE_COLOUR_GLSL`).
 *
 * ## Why a tone is not an albedo
 *
 * The tones are how skin LOOKS — sRGB picked off a screen — and they were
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
 * What a vertex is of: which picture its place is in, how rough it is, and
 * whether a person's own colour is laid on it. The numbers are what a vertex
 * carries, and the shader's (`three-renderer.ts` §`PEOPLE_COLOUR_GLSL`).
 *
 * The first nine are the Rocketbox people's. Their pictures hold their colours
 * as they are; a knitted hat and scarf have no picture and take a seeded
 * colour. The rest are the scenery cyclist's, whose picture holds each part as
 * a share of its own mean colour and who wears the colours of their kit.
 */
export const PersonKind = {
  cloth: 0,
  handOrLeg: 1,
  leather: 2,
  face: 3,
  eye: 4,
  /** Hair cards of the heads' picture, and of the bodies'. */
  headCard: 5,
  bodyCard: 6,
  hat: 7,
  scarf: 8,
  skin: 9,
  top: 10,
  bottoms: 11,
  shoes: 12,
  hair: 13,
} as const;

/** One of {@link PersonKind}'s values. */
export type PersonKind = (typeof PersonKind)[keyof typeof PersonKind];

/** The parts of a scenery cyclist, by the names `process_people.py` gives them. */
const CYCLIST_PARTS = ['skin', 'top', 'bottoms', 'shoes', 'hair'] as const;

/**
 * The kind a primitive of the cyclist's model is, by the name the pipeline
 * gave its material (`process_people.py` §`REGION`), or `undefined` for a
 * name that is none of them — which the renderer refuses, never paints as skin.
 */
export function cyclistPartNamed(name: string): PersonKind | undefined {
  const part = CYCLIST_PARTS.find((each) => each === name);
  return part === undefined ? undefined : PersonKind[part];
}
