// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The people beside the road, cut down and packed — #5034, ADR 0121.
 *
 * `blender/process_rocketbox.py` reads Microsoft's Rocketbox avatars and
 * movements into plain arrays; this makes the one file that ships of them
 * (`src/game/people-file.ts`), which holds what the renderer's tables are.
 * Pure: arrays in, bytes out. `process-assets.ts` does the I/O.
 *
 * What it does, for each person:
 *
 * 1. Sorts their triangles into {@link PARTS} — the face apart from the back
 *    of the head, the hands apart from the clothes, the hair's cards — because
 *    each is worth a different share of a budget. The eyelashes go: a hair's
 *    breadth of card is a black speck at three metres.
 * 2. Weights a skirt to both legs ({@link SKIRTS}) and drops the leg inside it.
 * 3. Cuts each part to its share ({@link AIM}) with meshoptimizer, which holds
 *    a picture's seams, for the level seen close to; and the two farther levels
 *    out of that one, each a whole figure ({@link wholeFigure}), which shares
 *    nearly all of the near one's vertices.
 * 4. Lights a card of hair as the round head it lies on.
 * 5. Knits a hat and a scarf round those who wear one in winter ({@link HATS}):
 *    a shell over that person's own head, and a ring over their own collar.
 * 6. Puts each group's triangles in the order that shares the most of the
 *    vertex shader's work (`arrange-triangles.ts`).
 *
 * And for each movement: every bone's turn as a turn from rest, the wide swing
 * of the arms brought in ({@link ARMS}), an idle closed into a loop.
 */

import { MeshoptSimplifier } from 'meshoptimizer';

import {
  PEOPLE_LEVELS,
  PERSON_BONES,
  PersonKind,
  packVertex,
  type PeopleLevel,
  type PersonGroup,
} from '../../src/game/people-body';
import { PERSON_BONE_NAMES, PERSON_PARENTS } from '../../src/game/people-rig';
import { CHUNK_PLACES, chunkPlaces } from '../../src/game/people-chunks';
import { arrangedTriangles } from './arrange-triangles';
import { cutFigure } from './cut-figure';
import {
  writePeopleFile,
  type PeopleClip,
  type PeopleFileBody,
  type PeopleGroupRange,
  type PersonBuild,
} from '../../src/game/people-file';

type Three = readonly [number, number, number];
type Turn3 = readonly [Three, Three, Three];

/** A person as `process_rocketbox.py` §`person` writes them. */
export interface PersonArrays {
  readonly name: string;
  readonly parents: readonly number[];
  readonly joints: readonly Three[];
  readonly rest: readonly Turn3[];
  readonly materials: readonly string[];
  readonly material: readonly number[];
  readonly corner: readonly number[];
  readonly place: readonly Three[];
  readonly shares: readonly (readonly number[])[];
  readonly lash: readonly number[];
  readonly normal: readonly Three[];
  readonly uv: readonly (readonly [number, number])[];
  /** Which tile of the atlases is theirs, and which of the hair's, if any. */
  readonly tile: number;
  readonly cards?: number;
  readonly glasses?: readonly [number, number, number, number];
}

/** What `process_rocketbox.py` writes. */
export interface RocketboxArrays {
  readonly bones: readonly string[];
  readonly people: readonly PersonArrays[];
  readonly clips: readonly {
    readonly name: string;
    readonly fps: number;
    readonly frames: readonly { readonly turn: readonly Turn3[]; readonly pelvis: Three }[];
  }[];
}

const PARTS = ['mouth', 'face', 'scalp', 'hands', 'clothes', 'cards', 'glasses', 'knit'] as const;
type Part = (typeof PARTS)[number];

/** Triangles each part is cut to at the near level. A hat and scarf keep all of theirs. */
const AIM: Readonly<Record<Part, number>> = {
  mouth: 60,
  face: 1_200,
  scalp: 480,
  hands: 380,
  clothes: 1_150,
  cards: 520,
  glasses: 60,
  knit: 1e9,
};

/**
 * The two farther levels: how many triangles the figure is cut to and how many
 * a hat and scarf are, and how much the edges of the picture's pieces count.
 */
const WHOLE = {
  middle: { triangles: 780, knit: 170, seam: 1 },
  far: { triangles: 180, knit: 28, seam: 0.05 },
} as const;
/** What of somebody is in them: their hair is on their head's own shape, under its cards. */
const SOLID: ReadonlySet<Part> = new Set(['face', 'scalp', 'hands', 'clothes']);

/**
 * Who wears a skirt or a dress: which part of their picture is a leg and not
 * cloth (`t` down from its top), where the hem is, metres up, and how far over
 * it the leg inside is dropped. What is left of a leg over the hem is drawn in,
 * so that no knee comes through the front of the skirt.
 */
const SKIRTS: Readonly<
  Record<
    string,
    {
      readonly leg: (u: number, t: number) => boolean;
      readonly hem: number;
      readonly bare: number;
    }
  >
> = {
  Female_Adult_15: { leg: (u, t) => outer(u) && t > 0.735, hem: 0.42, bare: 0.05 },
  Female_Party_02: { leg: (u, t) => outer(u) && t > 0.645, hem: 0.71, bare: 0.1 },
  Female_Adult_06: { leg: (u, t) => (u < 0.27 || u > 0.73) && t > 0.6, hem: 0.36, bare: 0.12 },
};

/** How much of its width a leg keeps inside a skirt. */
const LEG_INSIDE = 0.6;

function outer(u: number): boolean {
  return u < 0.33 || u > 0.67;
}

/** How far either side of the middle a skirt goes over from one leg to the other, metres. */
const SKIRT_BLEND = 0.17;

/** Bare arms and legs, by where they are in the picture: skin, and not cloth, to the light. */
const BARE: Readonly<Record<string, (t: number) => boolean>> = {
  Sports_Male_04: (t) => (t > 0.18 && t < 0.43) || (t > 0.47 && t < 0.86),
  Sports_Female_02: (t) => t > 0.28 && t < 0.51,
  Female_Party_02: (t) => (t > 0.24 && t < 0.5) || t > 0.64,
  Female_Adult_15: (t) => t > 0.735 && t < 0.86,
};

/** What of a person is left out, by which picture it is in and where. */
const LEFT_OUT: Readonly<Record<string, (material: string, u: number, t: number) => boolean>> = {
  // Two wisps of the long hair are near black and see-through in the library;
  // cut out hard they are scratches on the parting.
  Female_Adult_15: (material, u, t) =>
    material === 'opacity' && u > 0.02 && u < 0.4 && t > 0.51 && t < 0.68,
  // The black lining of the shorts and the top of the leg lie on the cloth
  // itself, and come through it.
  Sports_Male_04: (material, u, t) =>
    material === 'body' &&
    ((((u > 0.327 && u < 0.345) || (u > 0.655 && u < 0.673)) && t > 0.33 && t < 0.57) ||
      (outer(u) && t > 0.1885 && t < 0.2202)),
};

/** Whose jacket is leather. */
const LEATHER = new Set(['Female_Adult_04']);

/**
 * Who puts on a hat and a scarf in winter: those whose own hair or hood leaves
 * room for one, which a bun, a headscarf and a hood do not. `brow` and `nape`
 * are where its edge is, metres above the head's joint.
 */
const HATS: Readonly<Record<string, { readonly brow: number; readonly nape: number }>> = {
  Female_Adult_14: { brow: 0.125, nape: 0.05 },
  Business_Female_02: { brow: 0.125, nape: 0.05 },
  Male_Adult_05: { brow: 0.13, nape: 0.05 },
  Male_Adult_12: { brow: 0.13, nape: 0.05 },
};

const smooth = (low: number, high: number, value: number): number => {
  const share = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return share * share * (3 - 2 * share);
};

interface Corner {
  readonly place: Three;
  readonly normal: Three;
  readonly uv: readonly [number, number];
  readonly shares: readonly number[];
  readonly kind: PersonKind;
  /** Corners at one place, whatever their pictures, share it. */
  readonly at: string;
}

const ATLAS_ACROSS = 4;

/** A place in a tile of an atlas four across, from its own `[0, 1]`, `v` down. */
function inTile(tile: number, u: number, v: number): readonly [number, number] {
  const inside = (value: number): number => Math.min(0.998, Math.max(0.002, value));
  return [
    ((tile % ATLAS_ACROSS) + inside(u)) / ATLAS_ACROSS,
    (Math.floor(tile / ATLAS_ACROSS) + inside(v)) / ATLAS_ACROSS,
  ];
}

const minus = (a: Three, b: Three): Three => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Three, b: Three): Three => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Three): Three => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** The hat and the scarf of one person: triangles of corners, over what is under them. */
function knitted(
  person: PersonArrays,
  bones: readonly string[],
  under: readonly { readonly part: Part; readonly place: Three }[],
): Corner[] {
  const wears = HATS[person.name];
  if (wears === undefined) return [];
  const head = person.joints[bones.indexOf('Head')] as Three;
  const neck = person.joints[bones.indexOf('Neck')] as Three;
  const made: Corner[] = [];
  const sheet = (
    rows: readonly (readonly Three[])[],
    kind: PersonKind,
    shares: (place: Three) => readonly number[],
    wound: number,
  ): void => {
    const around = (rows[0] as readonly Three[]).length;
    const at = (row: number, column: number): Three =>
      (rows[Math.min(rows.length - 1, Math.max(0, row))] as readonly Three[])[
        ((column % around) + around) % around
      ] as Three;
    const corner = (row: number, column: number): Corner => {
      const along = minus(at(row, column + 1), at(row, column - 1));
      const up = minus(at(row + 1, column), at(row - 1, column));
      const normal = unit(cross(along, up)).map((each) => each * wound) as unknown as Three;
      const place = at(row, column);
      return {
        place,
        normal,
        // Knitted by the shader, from how far round and how far up it is.
        uv: [column / around, row / (rows.length - 1)],
        shares: shares(place),
        kind,
        at: `${String(kind)}:${String(row)}:${String(column % around)}`,
      };
    };
    for (let row = 0; row + 1 < rows.length; row += 1) {
      for (let column = 0; column < around; column += 1) {
        const quad = [
          corner(row, column),
          corner(row, column + 1),
          corner(row + 1, column + 1),
          corner(row + 1, column),
        ] as const;
        const [a, b, c, d] = wound > 0 ? quad : [quad[0], quad[3], quad[2], quad[1]];
        made.push(a, b, c, a, c, d);
      }
    }
  };
  const only = (name: string): number[] => bones.map((bone) => (bone === name ? 1 : 0));

  // --- the hat: a shell a finger's breadth off the skull and the hair on it.
  const AROUND = 28;
  const centre: Three = [0, head[1] + 0.09, head[2] + 0.02];
  const skull = under.filter(({ part }) => part === 'scalp' || part === 'face');
  // How far out the head is each way, over the last few degrees round it.
  const reach = (direction: Three, within: number): number =>
    skull.reduce((far, { place }) => {
      const from = minus(place, centre);
      const length = Math.hypot(...from);
      const cosine =
        (from[0] * direction[0] + from[1] * direction[1] + from[2] * direction[2]) / length;
      return cosine > within ? Math.max(far, length) : far;
    }, 0);
  const RISE = [0, 0.05, 0.1, 0.16, 0.2, 0.36, 0.52, 0.68, 0.82, 0.93, 1];
  // How far each row stands off the head: a turned-up edge, then the crown.
  const OFF = [0.006, 0.015, 0.017, 0.016, 0.01, 0.01, 0.012, 0.014, 0.017, 0.02, 0.022];
  const shell = RISE.map((rise, row) =>
    Array.from({ length: AROUND }, (_, column): Three => {
      const turn = (column / AROUND) * 2 * Math.PI;
      const [side, ahead] = [Math.sin(turn), Math.cos(turn)];
      const edge =
        head[1] + wears.nape + (wears.brow - wears.nape) * smooth(-0.7, 0.8, ahead) - centre[1];
      // From the edge up to straight overhead.
      const low = Math.atan2(edge, 0.1);
      const up = low + (Math.PI / 2 - low) * rise;
      const direction: Three = [side * Math.cos(up), Math.sin(up), ahead * Math.cos(up)];
      const far = (reach(direction, 0.985) || 0.1) + (OFF[row] as number);
      return [
        centre[0] + direction[0] * far,
        centre[1] + direction[1] * far,
        centre[2] + direction[2] * far,
      ];
    }),
  );
  const even = (rows: readonly (readonly Three[])[]): Three[][] =>
    rows.map((ring, row) =>
      ring.map((place, column) => {
        const near = [
          ring[(column + 1) % ring.length],
          ring[(column + ring.length - 1) % ring.length],
          rows[Math.max(0, row - 1)]?.[column],
          rows[Math.min(rows.length - 1, row + 1)]?.[column],
        ] as Three[];
        const across = row === 0 || row === rows.length - 1 ? near.slice(0, 2) : near;
        const mean = [0, 1, 2].map(
          (axis) => across.reduce((sum, each) => sum + (each[axis] as number), 0) / across.length,
        );
        return place.map(
          (value, axis) => value * 0.6 + (mean[axis] as number) * 0.4,
        ) as unknown as Three;
      }),
    );
  // Evened out as wool is, and nowhere under what it is on.
  const worn = even(shell).map((ring) =>
    ring.map((place) => {
      const from = minus(place, centre);
      const length = Math.hypot(...from);
      const over = Math.max(1, (reach(unit(from), 0.99) + 0.006) / length);
      return [0, 1, 2].map(
        (axis) => (centre[axis] as number) + (from[axis] as number) * over,
      ) as unknown as Three;
    }),
  );
  const crown = worn.at(-1) as Three[];
  const middle = [0, 1, 2].map(
    (axis) => crown.reduce((sum, each) => sum + (each[axis] as number), 0) / crown.length,
  ) as unknown as Three;
  sheet([...worn.slice(0, -1), crown.map(() => middle)], PersonKind.hat, () => only('Head'), 1);

  // --- the scarf: wound close round the neck, and down over the collar.
  const ROUND = 30;
  const about = (
    of: Part,
    [low, high, within]: Three,
    { side, ahead }: { readonly side: number; readonly ahead: number },
  ): number =>
    under.reduce((far, { part, place }) => {
      if (part !== of || place[1] < neck[1] + low || place[1] > neck[1] + high) return far;
      const [x, z] = [place[0] - neck[0], place[2] - neck[2]];
      const length = Math.hypot(x, z);
      return length < within && x * side + z * ahead > 0.92 * length ? Math.max(far, length) : far;
    }, 0);
  const evened = (values: readonly number[]): number[] =>
    values.map(
      (_, at) =>
        [-2, -1, 0, 1, 2].reduce(
          (sum, step) => sum + (values[(at + step + ROUND) % ROUND] as number),
          0,
        ) / 5,
    );
  const ways = Array.from({ length: ROUND }, (_, column) => {
    const turn = (column / ROUND) * 2 * Math.PI;
    return { turn, side: Math.sin(turn), ahead: Math.cos(turn) };
  });
  const throat = evened(
    ways.map((way) => Math.max(0.05, about('scalp', [0.02, 0.07, 0.085], way))),
  );
  const collar = evened(ways.map((way) => about('clothes', [-0.05, 0.01, 0.105], way)));
  // Out from the throat, and up from the neck's joint: over the top of it, down its outside, and back under.
  const WOUND: readonly (readonly [out: number, up: number])[] = [
    [0.001, 0.03],
    [0.006, 0.062],
    [0.016, 0.068],
    [0.026, 0.058],
    [0.031, 0.04],
    [0.036, 0.02],
    [0.044, 0],
    [0.046, -0.02],
    [0.034, -0.032],
    [0.006, -0.03],
  ];
  const ring = WOUND.map(([out, up], row) =>
    ways.map(({ turn, side, ahead }, column): Three => {
      const low = smooth(0.03, -0.01, up);
      const near = (throat[column] as number) * (1 - low);
      const outward =
        near + low * Math.max(throat[column] as number, (collar[column] as number) - 0.012) + out;
      // Three turns of cloth, each over the last, and lower in front where they meet.
      const fold = Math.sin(3 * turn + row * 1.15) * (row === 0 ? 0 : 0.0035);
      return [
        neck[0] + side * (outward + fold),
        neck[1] + up - 0.026 * smooth(-0.5, 1, ahead) + fold * 0.8,
        neck[2] + ahead * (outward + fold),
      ];
    }),
  );
  sheet(
    ring,
    PersonKind.scarf,
    ([, y]) => {
      const share = smooth(neck[1] - 0.02, neck[1] + 0.06, y);
      return bones.map((bone) => (bone === 'Neck' ? share : bone === 'Spine2' ? 1 - share : 0));
    },
    -1,
  );
  return made;
}

/** A place on a leg, nearer the bone the further over the hem of a skirt it is. */
function drawnIn(place: Three, person: PersonArrays, bones: readonly string[], hem: number): Three {
  const side = place[0] > 0 ? 'L' : 'R';
  const hip = person.joints[bones.indexOf(`${side} Thigh`)] as Three;
  const knee = person.joints[bones.indexOf(`${side} Calf`)] as Three;
  const along = (place[1] - knee[1]) / (hip[1] - knee[1]);
  const keep = 1 - (1 - LEG_INSIDE) * smooth(hem - 0.01, hem + 0.05, place[1]);
  const drawn = (axis: 0 | 2): number => {
    const bone = knee[axis] + (hip[axis] - knee[axis]) * along;
    return bone + (place[axis] - bone) * keep;
  };
  return [drawn(0), place[1], drawn(2)];
}

/** The nearest point of a triangle to `p`, as its shares of the three corners (Ericson, "Real-Time Collision Detection" 5.1.5). */
function nearestOn(p: Three, a: Three, b: Three, c: Three): Three {
  const dot = (v: Three, w: Three): number => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
  const [ab, ac, ap, bp, cp] = [minus(b, a), minus(c, a), minus(p, a), minus(p, b), minus(p, c)];
  const [d1, d2, d3] = [dot(ab, ap), dot(ac, ap), dot(ab, bp)];
  const [d4, d5, d6] = [dot(ac, bp), dot(ab, cp), dot(ac, cp)];
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const [va, vb, vc] = [d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2];
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return [1 - d1 / (d1 - d3), d1 / (d1 - d3), 0];
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return [1 - d2 / (d2 - d6), 0, d2 / (d2 - d6)];
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const share = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [0, 1 - share, share];
  }
  const sum = va + vb + vc;
  return [va / sum, vb / sum, vc / sum];
}

/** How near, metres, two corners are the same place of a figure cut whole. */
const WELD = 0.004;

/** How near, the cosine, a corner's own normal is to the way a figure cut whole faces there, or it takes that. */
const FACED = 0.78;

/** How much a triangle of each part counts in a figure cut whole. */
const WORTH: Partial<Readonly<Record<Part, number>>> = { face: 5, scalp: 2 };

/**
 * A figure cut whole to `aim` triangles (`cut-figure.ts`): corners of `list`,
 * three a triangle, out of those of `solid`. A corner that has gone over a
 * seam is added to `list`, with the nearest place in its own piece's picture.
 */
function wholeFigure(
  list: Corner[],
  solid: readonly { readonly part: Part; readonly corners: readonly number[] }[],
  aim: number,
  seam: number,
): number[] {
  const from = solid.flatMap(({ corners }) => corners);
  const spots = new Map<string, number>();
  const places: Three[] = [];
  const shares: (readonly number[])[] = [];
  const spotOf = from.map((vertex) => {
    const corner = list[vertex] as Corner;
    const key = corner.place.map((value) => Math.round(value / WELD)).join();
    let spot = spots.get(key);
    if (spot === undefined) {
      spot = places.length;
      spots.set(key, spot);
      places.push(corner.place);
      shares.push(corner.shares);
    }
    return spot;
  });
  // The pieces of its picture: triangles that share a corner, picture and all.
  const roots = new Map<string, string>();
  const rootOf = (key: string): string => {
    let at = key;
    while (roots.get(at) !== at) at = roots.get(at) as string;
    return at;
  };
  const named = from.map((vertex) => {
    const { kind, uv, place } = list[vertex] as Corner;
    const key = [kind, ...uv.map((v) => v.toFixed(5)), ...place.map((v) => v.toFixed(4))].join();
    if (!roots.has(key)) roots.set(key, key);
    return key;
  });
  for (let at = 0; at < named.length; at += 3) {
    for (const other of [1, 2])
      roots.set(rootOf(named[at + other] as string), rootOf(named[at] as string));
  }
  const numbers = new Map<string, number>();
  const threes = (of: readonly number[]): (readonly [number, number, number])[] =>
    Array.from({ length: of.length / 3 }, (_, at) => [
      of[at * 3] as number,
      of[at * 3 + 1] as number,
      of[at * 3 + 2] as number,
    ]);
  const own = threes(from);
  const pieces = own.map((_, at) => {
    const root = rootOf(named[at * 3] as string);
    if (!numbers.has(root)) numbers.set(root, numbers.size);
    return numbers.get(root) as number;
  });
  const cornerAt = new Map<string, number>();
  from.forEach((vertex, at) => {
    const key = `${String(spotOf[at])} ${String(pieces[Math.floor(at / 3)])}`;
    if (!cornerAt.has(key)) cornerAt.set(key, vertex);
  });
  const cut = cutFigure({
    places,
    shares,
    triangles: threes(spotOf),
    pieces,
    worth: solid.flatMap(({ part, corners }) =>
      Array.from({ length: corners.length / 3 }, () => WORTH[part] ?? 1),
    ),
    aim,
    seam,
  });
  // Which way the figure faces at each place, now that it is this coarse: a
  // corner that was the inside of a nostril is all the side of a nose there is.
  const ways = places.map((): [number, number, number] => [0, 0, 0]);
  for (const { places: now } of cut) {
    const [a, b, c] = now.map((spot) => places[spot]) as unknown as Turn3;
    const way = cross(minus(b, a), minus(c, a));
    for (const spot of now) {
      for (const axis of [0, 1, 2] as const) {
        const sum = ways[spot] as [number, number, number];
        sum[axis] += way[axis];
      }
    }
  }
  const faced = (made: number, spot: number, key: string): number => {
    const corner = list[made] as Corner;
    const way = unit(ways[spot] as Three);
    const alike = corner.normal.reduce(
      (sum, value, axis) => sum + value * (way[axis] as number),
      0,
    );
    if (!(alike < FACED)) return made;
    cornerAt.set(key, list.length);
    list.push({ ...corner, normal: way });
    return list.length - 1;
  };
  return cut.flatMap(({ was, places: now }) =>
    now.map((spot) => {
      const piece = pieces[was] as number;
      const key = `${String(spot)} ${String(piece)}`;
      const there = cornerAt.get(key);
      if (there !== undefined) return faced(there, spot, key);
      const place = places[spot] as Three;
      let made: Corner | undefined;
      let least = Number.POSITIVE_INFINITY;
      own.forEach((three, at) => {
        if (pieces[at] !== piece) return;
        const of = three.map((vertex) => list[vertex] as Corner);
        const [a, b, c] = of.map((each) => each.place) as unknown as Turn3;
        const on = nearestOn(place, a, b, c);
        const mixed = (value: (corner: Corner) => readonly number[], axis: number): number =>
          of.reduce((sum, each, k) => sum + (value(each)[axis] as number) * (on[k] as number), 0);
        const away = [0, 1, 2].reduce(
          (sum, axis) => sum + (mixed((each) => each.place, axis) - (place[axis] as number)) ** 2,
          0,
        );
        if (away >= least) return;
        least = away;
        made = {
          ...(of[0] as Corner),
          place,
          shares: shares[spot] as readonly number[],
          uv: [mixed((each) => each.uv, 0), mixed((each) => each.uv, 1)],
          normal: unit([0, 1, 2].map((axis) => mixed((each) => each.normal, axis)) as never),
        };
      });
      cornerAt.set(key, list.length);
      list.push(made as unknown as Corner);
      return faced(list.length - 1, spot, key);
    }),
  );
}

/** What {@link bodyOf} counts, for the pipeline's report. */
export interface CutCounts {
  readonly vertices: number;
  readonly triangles: Readonly<Record<PeopleLevel, number>>;
}

function bodyOf(
  person: PersonArrays,
  bones: readonly string[],
  vertices: number[],
  corners: number[],
): { readonly body: PeopleFileBody; readonly counts: CutCounts } {
  const bone = (name: string): number => bones.indexOf(name);
  const hand = bones.flatMap((name, at) => (/Hand|Finger/.test(name) ? [at] : []));
  const foot = bones.flatMap((name, at) => (/Foot|Toe/.test(name) ? [at] : []));
  const leg = bones.flatMap((name, at) => (/Thigh|Calf|Foot|Toe/.test(name) ? [at] : []));
  const headBone = bone('Head');
  const head = person.joints[headBone] as Three;
  const skirt = SKIRTS[person.name];
  const parts = new Map<Part, Corner[]>(PARTS.map((part) => [part, []]));
  const under: { part: Part; place: Three }[] = [];
  const share = (vertex: number, of: readonly number[]): number =>
    of.reduce((sum, each) => sum + (person.shares[vertex]?.[each] ?? 0), 0);

  for (let triangle = 0; triangle < person.material.length; triangle += 1) {
    const three = [triangle * 3, triangle * 3 + 1, triangle * 3 + 2];
    const material = person.materials[person.material[triangle] as number] as string;
    const at = three.map((each) => person.corner[each] as number);
    const places = at.map((vertex) => person.place[vertex] as Three);
    const mean = (values: readonly number[]): number =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    const u = mean(three.map((each) => person.uv[each]?.[0] as number));
    const t = 1 - mean(three.map((each) => person.uv[each]?.[1] as number));
    const middle = [0, 1, 2].map((axis) =>
      mean(places.map((place) => place[axis] as number)),
    ) as unknown as Three;
    if (material === 'opacity' && Math.min(...at.map((vertex) => person.lash[vertex] ?? 0)) > 0.3) {
      continue;
    }
    if (LEFT_OUT[person.name]?.(material, u, t) === true) continue;
    const inside = material === 'body' && skirt?.leg(u, t) === true;
    const skirted =
      material === 'body' && skirt !== undefined && !inside && middle[1] > skirt.hem - 0.08;
    if (inside && middle[1] > skirt.hem + skirt.bare) continue;
    const eye =
      material === 'head' &&
      u > 0.195 &&
      u < 0.36 &&
      t > 0.83 &&
      Math.min(...at.map((vertex) => person.shares[vertex]?.[headBone] ?? 0)) > 0.95;
    const part: Part =
      material === 'opacity'
        ? 'cards'
        : material === 'glasses'
          ? 'glasses'
          : material === 'head'
            ? // Inside the closed mouth: next to nothing, so no light shows between the lips.
              u < 0.195 && t > 0.6
              ? 'mouth'
              : eye ||
                  (middle[2] > head[2] + 0.045 &&
                    middle[1] > head[1] - 0.03 &&
                    middle[1] < head[1] + 0.17)
                ? 'face'
                : 'scalp'
            : at.every((vertex) => share(vertex, hand) > 0.5)
              ? 'hands'
              : 'clothes';
    const kind =
      part === 'cards'
        ? (person.cards as number) < ATLAS_ACROSS
          ? PersonKind.headCard
          : PersonKind.bodyCard
        : part === 'glasses'
          ? PersonKind.bodyCard
          : eye
            ? PersonKind.eye
            : material === 'head'
              ? PersonKind.face
              : part === 'hands' || (outer(u) && BARE[person.name]?.(t) === true)
                ? PersonKind.handOrLeg
                : at.every((vertex) => share(vertex, foot) > 0.5) ||
                    (LEATHER.has(person.name) && t < 0.75 && middle[1] > 0.95)
                  ? PersonKind.leather
                  : PersonKind.cloth;
    three.forEach((corner, each) => {
      const vertex = at[each] as number;
      const place = inside
        ? drawnIn(places[each] as Three, person, bones, skirt.hem)
        : (places[each] as Three);
      const [cu, cv] = person.uv[corner] as readonly [number, number];
      let shares = person.shares[vertex] as readonly number[];
      if (skirted) {
        const legs = share(vertex, leg);
        const left = smooth(-SKIRT_BLEND, SKIRT_BLEND, place[0]);
        shares = shares.map((value, at2) =>
          at2 === bone('L Thigh')
            ? legs * left
            : at2 === bone('R Thigh')
              ? legs * (1 - left)
              : leg.includes(at2)
                ? 0
                : value,
        );
      }
      const glasses = person.glasses;
      const uv =
        part === 'glasses' && glasses !== undefined
          ? inTile(
              person.tile,
              glasses[0] + (glasses[2] - glasses[0]) * cu,
              glasses[1] + (glasses[3] - glasses[1]) * (1 - cv),
            )
          : part === 'cards'
            ? inTile(3 * ATLAS_ACROSS + ((person.cards as number) % ATLAS_ACROSS), cu, 1 - cv)
            : inTile(person.tile, cu, 1 - cv);
      parts.get(part)?.push({
        place,
        normal: person.normal[corner] as Three,
        uv,
        shares,
        kind,
        at: String(vertex) + (skirted ? 's' : inside ? 'l' : ''),
      });
      under.push({ part, place });
    });
  }
  parts.set('knit', knitted(person, bones, under));

  // --- cards are lit as the round head they lie on.
  const scalp = [...(parts.get('scalp') ?? []), ...(parts.get('face') ?? [])];
  const lit = new Map<string, Three>();
  for (const corner of parts.get('cards') ?? []) {
    if (lit.has(corner.at)) continue;
    let nearest = Number.POSITIVE_INFINITY;
    let normal = corner.normal;
    for (const each of scalp) {
      const away = minus(each.place, corner.place);
      const distance = away[0] ** 2 + away[1] ** 2 + away[2] ** 2;
      if (distance < nearest) {
        nearest = distance;
        normal = each.normal;
      }
    }
    lit.set(corner.at, normal);
  }

  // --- one list of vertices for the three levels.
  const list: Corner[] = [];
  const known = new Map<string, number>();
  const indices = new Map<Part, number[]>();
  const touched = new Map<string, Set<Part>>();
  for (const part of PARTS) {
    indices.set(
      part,
      (parts.get(part) ?? []).map((given) => {
        const corner = part === 'cards' ? { ...given, normal: lit.get(given.at) as Three } : given;
        const key = [
          corner.kind,
          corner.at,
          ...corner.uv.map((value) => value.toFixed(5)),
          ...corner.normal.map((value) => value.toFixed(1)),
        ].join();
        const place = corner.place.map((value) => value.toFixed(5)).join();
        touched.set(place, (touched.get(place) ?? new Set()).add(part));
        let vertex = known.get(key);
        if (vertex === undefined) {
          vertex = list.length;
          known.set(key, vertex);
          list.push(corner);
        }
        return vertex;
      }),
    );
  }
  const positions = new Float32Array(list.flatMap(({ place }) => [...place]));
  const attributes = new Float32Array(list.flatMap(({ normal, uv }) => [...normal, ...uv]));
  const locked = Uint8Array.from(list, ({ place, kind }) =>
    (touched.get(place.map((value) => value.toFixed(5)).join())?.size ?? 0) > 1 ||
    kind === PersonKind.eye
      ? 1
      : 0,
  );

  // --- the levels, each out of the last.
  const solid: { part: Part; corners: readonly number[] }[] = [];
  const base = vertices.length / 4;
  const kept = new Map<number, number>();
  const groups = {} as Record<PeopleLevel, Record<PersonGroup, PeopleGroupRange>>;
  const triangles = {} as Record<PeopleLevel, number>;
  const hat = HATS[person.name];
  const covered = (triangle: readonly number[]): boolean => {
    // Under a hat: a card whose middle is over the hat's edge.
    if (hat === undefined) return false;
    const middle = [0, 1, 2].map(
      (axis) => triangle.reduce((sum, v) => sum + (list[v]?.place[axis] as number), 0) / 3,
    ) as unknown as Three;
    const ahead = (middle[2] - head[2] - 0.02) / 0.1;
    return (
      middle[1] > head[1] + hat.nape + (hat.brow - hat.nape) * smooth(-0.7, 0.8, ahead) - 0.005
    );
  };
  for (const level of PEOPLE_LEVELS) {
    const drawn: Record<PersonGroup, number[]> = { always: [], bare: [], hat: [] };
    if (level !== 'near') {
      const { triangles: aim, seam } = WHOLE[level];
      drawn.always.push(...wholeFigure(list, solid, aim, seam));
    }
    for (const part of PARTS) {
      if (level !== 'near' && part !== 'knit') continue;
      const from = indices.get(part) as number[];
      const aim = level === 'near' ? AIM[part] : WHOLE[level].knit;
      let made = from;
      if (from.length > aim * 3) {
        const [cut] = MeshoptSimplifier.simplifyWithAttributes(
          Uint32Array.from(from),
          positions,
          3,
          attributes,
          5,
          // The texture's own weight is of an atlas a quarter of a tile wide.
          part === 'face' ? [0.6, 0.6, 0.6, 4, 4] : [0.35, 0.35, 0.35, 2, 2],
          locked,
          aim * 3,
          level === 'near' ? 0.05 : 1,
          level === 'near' ? [] : ['Prune'],
        );
        made = [...cut];
      }
      indices.set(part, made);
      if (level === 'near' && SOLID.has(part)) solid.push({ part, corners: made });
      for (let at = 0; at < made.length; at += 3) {
        const triangle = made.slice(at, at + 3);
        const group: PersonGroup =
          part === 'knit' ? 'hat' : part === 'cards' && covered(triangle) ? 'bare' : 'always';
        drawn[group].push(...triangle);
      }
    }
    groups[level] = {} as Record<PersonGroup, PeopleGroupRange>;
    for (const group of ['always', 'bare', 'hat'] as const) {
      groups[level][group] = {
        first: corners.length / CHUNK_PLACES,
        triangles: drawn[group].length / 3,
      };
      const numbered = drawn[group].map((vertex) => {
        let number = kept.get(vertex);
        if (number === undefined) {
          number = base + kept.size;
          kept.set(vertex, number);
          const { place, normal, uv, shares, kind } = list[vertex] as Corner;
          const best = shares
            .map((value, at) => ({ value, at }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);
          const sum = best.reduce((total, { value }) => total + value, 0);
          const packed = new Uint32Array(4);
          packVertex(
            {
              place,
              normal,
              uv,
              bones: best.map(({ at }) => at) as [number, number, number],
              weights: best.map(({ value }) => value / sum) as [number, number, number],
              kind,
            },
            packed,
            0,
          );
          vertices.push(...packed);
        }
        return number;
      });
      corners.push(...chunkPlaces(arrangedTriangles(numbered)));
    }
    triangles[level] =
      groups[level].always.triangles +
      Math.max(groups[level].bare.triangles, groups[level].hat.triangles);
  }

  const heights = [...kept.keys()]
    .filter((vertex) => (list[vertex] as Corner).kind !== PersonKind.hat)
    .map((vertex) => list[vertex]?.place[1] as number);
  return {
    body: {
      name: person.name,
      build: buildOf(person.name),
      height: round(Math.max(...heights) - Math.min(...heights)),
      soles: solesOf(list, bones),
      groups,
    },
    counts: { vertices: kept.size, triangles },
  };
}

const round = (value: number): number => Math.round(value * 1e5) / 1e5;

function buildOf(name: string): PersonBuild {
  return /Female/.test(name) ? 'f' : 'm';
}

/** How many places along each shoe {@link solesOf} keeps the lowest point of. */
const SOLE_PLACES = 6;

/** What touches the ground: along each foot, from heel to toe, the lowest point of each sixth. */
function solesOf(list: readonly Corner[], bones: readonly string[]): number[] {
  const made: number[] = [];
  for (const side of ['L', 'R']) {
    const own = [`${side} Foot`, `${side} Toe0`].map((name) => bones.indexOf(name));
    const points = list.flatMap(({ place, shares }) => {
      const bone = own.find((each) => (shares[each] ?? 0) > 0.5);
      return bone === undefined || place[1] > 0.08 ? [] : [{ bone, place }];
    });
    const back = Math.min(...points.map(({ place }) => place[2]));
    const front = Math.max(...points.map(({ place }) => place[2]));
    for (let part = 0; part < SOLE_PLACES; part += 1) {
      const here = points.filter(
        ({ place }) =>
          Math.min(
            SOLE_PLACES - 1,
            Math.floor(((place[2] - back) / (front - back)) * SOLE_PLACES),
          ) === part,
      );
      const low = here.sort((a, b) => a.place[1] - b.place[1])[0];
      if (low !== undefined) made.push(low.bone, ...low.place.map(round));
    }
  }
  return made;
}

// --- the movements --------------------------------------------------------------

type Quaternion = readonly [number, number, number, number];

function quaternionOf(m: Turn3): Quaternion {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const trace = a + e + i;
  let made: Quaternion;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    made = [(h - f) / s, (c - g) / s, (d - b) / s, s / 4];
  } else if (a > e && a > i) {
    const s = Math.sqrt(1 + a - e - i) * 2;
    made = [s / 4, (b + d) / s, (c + g) / s, (h - f) / s];
  } else if (e > i) {
    const s = Math.sqrt(1 + e - a - i) * 2;
    made = [(b + d) / s, s / 4, (f + h) / s, (c - g) / s];
  } else {
    const s = Math.sqrt(1 + i - a - e) * 2;
    made = [(c + g) / s, (f + h) / s, s / 4, (d - b) / s];
  }
  const length = Math.hypot(...made);
  return made.map((each) => each / length) as unknown as Quaternion;
}

const times = (a: Turn3, b: Turn3): Turn3 =>
  a.map((row) =>
    [0, 1, 2].map(
      (column) =>
        row[0] * (b[0][column] as number) +
        row[1] * (b[1][column] as number) +
        row[2] * (b[2][column] as number),
    ),
  ) as unknown as Turn3;
const flipped = (m: Turn3): Turn3 =>
  [0, 1, 2].map((row) => [0, 1, 2].map((column) => m[column]?.[row] as number)) as unknown as Turn3;
const turned = (m: Turn3, v: Three): Three =>
  m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as unknown as Three;

/** The turn that takes one direction to another by the shortest way (Rodrigues). */
function between(from: Three, to: Three): Turn3 {
  const axis = cross(from, to);
  const cosine = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  const k = 1 / (1 + cosine);
  const [x, y, z] = axis;
  return [
    [cosine + k * x * x, k * x * y - z, k * x * z + y],
    [k * x * y + z, cosine + k * y * y, k * y * z - x],
    [k * x * z - y, k * y * z + x, cosine + k * z * z],
  ];
}

/**
 * How much of a walk's arms is kept: how far they are held out from the sides
 * and how much that changes, and how far they swing. The library's own are
 * those of somebody marching down a corridor: half a metre from hip to hand.
 */
const ARMS = { out: 0.45, outSwing: 0.35, swing: 0.78 } as const;

/** Samples a second an idle is kept at: nobody breathing moves faster. */
const IDLE_FPS = 10;
/** Seconds over which an idle's end becomes its beginning. */
const IDLE_CLOSE_SECONDS = 1.5;

/** Which of the library's clips ship. The two slowest men's walks go at no speed anybody here does. */
export const SHIPPED_CLIPS: readonly string[] = [
  'f_walk_neutral',
  'f_walk_neutral_01',
  'f_walk_stroll_01',
  'f_walk_slow_01',
  'm_walk_neutral',
  'm_walk_neutral_01',
  'm_walk_slow_01',
  'f_idle_neutral_01',
  'm_idle_neutral_01',
];

function clipOf(
  clip: RocketboxArrays['clips'][number],
  person: PersonArrays,
  bones: readonly string[],
): PeopleClip {
  const inverse = person.rest.map(flipped);
  const joints = person.joints;
  const walks = /walk/.test(clip.name);
  let frames = clip.frames.map((frame) => ({
    turns: frame.turn.map((turn, bone) => times(turn, inverse[bone] as Turn3)),
    pelvis: frame.pelvis,
  }));
  if (walks) {
    for (const side of ['L', 'R']) {
      const upper = bones.indexOf(`${side} UpperArm`);
      const fore = bones.indexOf(`${side} Forearm`);
      const wrist = bones.indexOf(`${side} Hand`);
      const arm = bones.flatMap((name, at) =>
        name.startsWith(`${side} `) && /UpperArm|Forearm|Hand|Finger/.test(name) ? [at] : [],
      );
      const angles = frames.map(({ turns }) => {
        const a = turned(
          turns[upper] as Turn3,
          minus(joints[fore] as Three, joints[upper] as Three),
        );
        const b = turned(
          turns[fore] as Turn3,
          minus(joints[wrist] as Three, joints[fore] as Three),
        );
        const way = unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
        return { way, out: Math.atan2(way[0], -way[1]), ahead: Math.asin(way[2]) };
      });
      const mean = (of: 'out' | 'ahead'): number =>
        angles.reduce((sum, each) => sum + each[of], 0) / angles.length;
      const [out, ahead] = [mean('out'), mean('ahead')];
      frames = frames.map((frame, at) => {
        const each = angles[at] as (typeof angles)[number];
        const a = out * ARMS.out + (each.out - out) * ARMS.outSwing;
        const s = ahead + (each.ahead - ahead) * ARMS.swing;
        const fix = between(each.way, [
          Math.sin(a) * Math.cos(s),
          -Math.cos(a) * Math.cos(s),
          Math.sin(s),
        ]);
        return {
          ...frame,
          turns: frame.turns.map((turn, bone) => (arm.includes(bone) ? times(fix, turn) : turn)),
        };
      });
    }
  }
  const first = frames[0]?.pelvis as Three;
  const last = frames.at(-1)?.pelvis as Three;
  const travel = walks ? last[2] - first[2] : 0;
  const across = frames.reduce((sum, { pelvis }) => sum + pelvis[0], 0) / frames.length;
  const back = walks
    ? first[2]
    : frames.reduce((sum, { pelvis }) => sum + pelvis[2], 0) / frames.length;
  const step = walks ? 1 : Math.round(clip.fps / IDLE_FPS);
  let samples = frames
    .filter((_, at) => at % step === 0)
    .map(({ turns, pelvis }, at, all) => ({
      turns: turns.map(quaternionOf),
      pelvis: [
        pelvis[0] - across,
        pelvis[1],
        pelvis[2] - back - (travel * at) / (all.length - 1),
      ] as Three,
    }));
  if (!walks) {
    // The end becomes the beginning: its last samples go over into the first.
    const close = Math.round(IDLE_CLOSE_SECONDS * IDLE_FPS);
    const body = samples.slice(0, -close);
    const tail = samples.slice(-close);
    samples = body.map((sample, at) => {
      const old = tail[at];
      if (old === undefined) return sample;
      const share = smooth(0, close, at);
      const mix = (a: number, b: number): number => a * (1 - share) + b * share;
      return {
        turns: sample.turns.map((turn, bone) => {
          const from = old.turns[bone] as Quaternion;
          const sign =
            from.reduce((sum, value, i) => sum + value * (turn[i] as number), 0) < 0 ? -1 : 1;
          const made = turn.map((value, i) => mix((from[i] as number) * sign, value));
          const length = Math.hypot(...made);
          return made.map((value) => value / length) as unknown as Quaternion;
        }),
        pelvis: sample.pelvis.map((value, i) =>
          mix(old.pelvis[i] as number, value),
        ) as unknown as Three,
      };
    });
    samples.push(samples[0] as (typeof samples)[number]);
  }
  const turns = new Int16Array(samples.length * PERSON_BONES * 4);
  samples.forEach((sample, at) => {
    sample.turns.forEach((turn, bone) => {
      turns.set(
        turn.map((value) => Math.round(value * 32_767)),
        (at * PERSON_BONES + bone) * 4,
      );
    });
  });
  return {
    name: clip.name,
    build: clip.name.startsWith('f_') ? 'f' : 'm',
    fps: walks ? clip.fps : clip.fps / step,
    samples: samples.length,
    travel: round(travel),
    turns,
    pelvis: Float32Array.from(samples.flatMap(({ pelvis }) => [...pelvis])),
  };
}

/** The file, and what went into it. */
export async function rocketboxPeople(
  arrays: RocketboxArrays,
): Promise<{ readonly bytes: Uint8Array; readonly counts: Readonly<Record<string, CutCounts>> }> {
  await MeshoptSimplifier.ready;
  const { bones, people } = arrays;
  // The renderer poses by these numbers: another order is another skeleton.
  if (bones.join() !== PERSON_BONE_NAMES.join()) throw new Error(`bones: ${bones.join()}`);
  for (const { name, parents } of people) {
    if (parents.join() !== PERSON_PARENTS.join()) throw new Error(`${name}: ${parents.join()}`);
  }
  const vertices: number[] = [];
  const corners: number[] = [];
  const counts: Record<string, CutCounts> = {};
  const bodies = people.map((person) => {
    // The clips are turns from rest, so everybody of a build has to rest alike.
    const first = people.find(({ name }) => buildOf(name) === buildOf(person.name)) as PersonArrays;
    const apart = Math.max(
      ...person.rest
        .flat(2)
        .map((value, at) => Math.abs(value - (first.rest.flat(2)[at] as number))),
      ...person.joints
        .flat()
        .map((value, at) => Math.abs(value - (first.joints.flat()[at] as number))),
    );
    if (apart > 1e-3)
      throw new Error(`${person.name} rests unlike ${first.name}, by ${String(apart)}`);
    const made = bodyOf(person, bones, vertices, corners);
    counts[person.name] = made.counts;
    return made.body;
  });
  if (vertices.length / 4 > 0x10000) throw new Error('more vertices than a corner can name');
  const of = (build: PersonBuild): PersonArrays =>
    people.find(({ name }) => buildOf(name) === build) as PersonArrays;
  const clips = SHIPPED_CLIPS.map((name) => {
    const clip = arrays.clips.find((each) => each.name === name);
    if (clip === undefined) throw new Error(`no clip ${name}`);
    return clipOf(clip, of(name.startsWith('f_') ? 'f' : 'm'), bones);
  });
  return {
    bytes: writePeopleFile({
      joints: { f: of('f').joints.flat().map(round), m: of('m').joints.flat().map(round) },
      bodies,
      clips,
      vertices: Uint32Array.from(vertices),
      corners: Uint16Array.from(corners),
    }),
    counts,
  };
}
