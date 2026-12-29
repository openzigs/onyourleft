// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The file the people beside the road ship in — #5034, ADR 0121:
 * `realistic-assets.ts` §`REALISTIC_PEOPLE`, written by
 * `tools/realistic/rocketbox-people.ts` and read by
 * `three-renderer.ts` §`readPeopleSteps`.
 *
 * One file and not a GLB, because what it holds is what the renderer draws
 * from, as it draws from it: the vertex and the corner table of
 * `people-body.ts`, which the GPU is handed as they are, and the library's
 * movements as `people-rig.ts` blends them. Nothing is decoded, unwelded or
 * packed while a ride begins.
 *
 * Laid out as a JSON header behind its length, then the tables, each at a
 * multiple of four bytes. Little-endian, as every device this runs on is.
 *
 * Pure, and names no rendering library.
 */

import type { PeopleLevel, PersonGroup } from './people-body';

/** Which of the library's two skeletons somebody has. */
export type PersonBuild = 'f' | 'm';

/** Where a group of a body is in the corner table: its first chunk (`people-chunks.ts`), and its triangles. */
export interface PeopleGroupRange {
  readonly first: number;
  readonly triangles: number;
}

export type PersonRanges = Readonly<
  Record<PeopleLevel, Readonly<Record<PersonGroup, PeopleGroupRange>>>
>;

/** One person of the file. */
export interface PeopleFileBody {
  /** The avatar's name in the library. */
  readonly name: string;
  readonly build: PersonBuild;
  /** How tall they are as the library made them, sole to crown, metres. */
  readonly height: number;
  /** Points under each foot at rest, four numbers each: the bone that moves it, then its place. */
  readonly soles: readonly number[];
  readonly groups: PersonRanges;
}

/** One of the library's movements. */
export interface PeopleClip {
  readonly name: string;
  readonly build: PersonBuild;
  /** Samples a second. */
  readonly fps: number;
  /** Samples, the last of them the first again. */
  readonly samples: number;
  /** How far the body goes in one turn of it, metres: 0 standing. */
  readonly travel: number;
  /** Each bone's turn from rest, about the world's axes: a quaternion of 32 767ths a bone a sample. */
  readonly turns: Int16Array;
  /** The pelvis' place a sample, metres: across, up, and past where a steady walk has it. */
  readonly pelvis: Float32Array;
}

/** The whole file, its tables views of its own bytes. */
export interface PeopleFile {
  /** Each build's joints at rest, three numbers a bone, metres, y up, facing `+z`. */
  readonly joints: Readonly<Record<PersonBuild, readonly number[]>>;
  readonly bodies: readonly PeopleFileBody[];
  readonly clips: readonly PeopleClip[];
  /** `people-body.ts` §`packVertex`, four numbers a vertex. */
  readonly vertices: Uint32Array;
  /** The vertex each place of each chunk is: `people-chunks.ts` §`chunkPlaces`. */
  readonly corners: Uint16Array;
}

type Range = readonly [byte: number, length: number];
type ClipHeader = Omit<PeopleClip, 'turns' | 'pelvis'> & {
  readonly turns: Range;
  readonly pelvis: Range;
};
interface Header extends Omit<PeopleFile, 'clips' | 'vertices' | 'corners'> {
  readonly clips: readonly ClipHeader[];
  readonly vertices: Range;
  readonly corners: Range;
}

const padded = (bytes: number): number => Math.ceil(bytes / 4) * 4;

/**
 * The bytes of `file`.
 *
 * @test-facing the pipeline writes with it (`tools/realistic/rocketbox-people.ts`);
 * the product only reads
 */
export function writePeopleFile(file: PeopleFile): Uint8Array {
  const tables: { readonly at: number; readonly bytes: Uint8Array }[] = [];
  let end = 0;
  const put = (table: Uint32Array | Uint16Array | Int16Array | Float32Array): Range => {
    const bytes = new Uint8Array(table.buffer, table.byteOffset, table.byteLength);
    const at = end;
    tables.push({ at, bytes });
    end = padded(end + bytes.length);
    return [at, table.length];
  };
  const header: Header = {
    joints: file.joints,
    bodies: file.bodies,
    clips: file.clips.map((clip) => ({
      ...clip,
      turns: put(clip.turns),
      pelvis: put(clip.pelvis),
    })),
    vertices: put(file.vertices),
    corners: put(file.corners),
  };
  const text = new TextEncoder().encode(JSON.stringify(header));
  const start = padded(4 + text.length);
  const made = new Uint8Array(start + end).fill(0x20, 4, start);
  new DataView(made.buffer).setUint32(0, text.length, true);
  made.set(text, 4);
  for (const { at, bytes } of tables) made.set(bytes, start + at);
  return made;
}

/** The file {@link writePeopleFile} wrote. Throws where a table runs past the file's end. */
export function readPeopleFile(bytes: ArrayBuffer): PeopleFile {
  const length = new DataView(bytes).getUint32(0, true);
  const start = padded(4 + length);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length))) as Header;
  return {
    joints: header.joints,
    bodies: header.bodies,
    clips: header.clips.map((clip) => ({
      ...clip,
      turns: new Int16Array(bytes, start + clip.turns[0], clip.turns[1]),
      pelvis: new Float32Array(bytes, start + clip.pelvis[0], clip.pelvis[1]),
    })),
    vertices: new Uint32Array(bytes, start + header.vertices[0], header.vertices[1]),
    corners: new Uint16Array(bytes, start + header.corners[0], header.corners[1]),
  };
}
