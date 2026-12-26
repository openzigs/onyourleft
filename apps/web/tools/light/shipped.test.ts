// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `shipped.ts` — #4846: that the stored light in this build is still its
 * route's own, and that the check which says so can say no. The light here is
 * made up, over files made in a directory of the test's own.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parseAssetManifest } from '../../src/credits/manifest';
import type { FootprintPlan } from '../../src/game/footprint-buildings';
import type { LightTrees, StoredIndex, StoredSquare } from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { mappedBuildingsOf } from '../../src/game/mapped-buildings';
import { fixtureClimbFile } from '../../src/game/presets/fixture-testing';
import { standingPlan, STORED_SUN, storedSquare } from '../../src/game/stored-light-testing';

import { squaresOf } from './bake';
import { indexText, main } from './main';
import { lightBlocks, marksOf } from './pack';
import type { LightScene } from './scene';
import {
  blockPath,
  indexPath,
  inputDigest,
  licenceText,
  litRoutes,
  madeFromNow,
  pairWrong,
  shippedLight,
  squaresApart,
  WEB,
  type MadeFrom,
} from './shipped';

const ROUTE = 'made-up';
/** A made-up climb, and how long it is. */
const CLIMB = fixtureClimbFile(ROUTE);
const METRES = CLIMB.lengthMetres as number;
const LINE = `src/game/presets/data/${ROUTE}.json`;
const PLANTING = `src/game/composed/data/${ROUTE}.json`;

const plant = (x: number, z: number) => ({ x, y: 0, z, across: 2, height: 8, bare: 0.4 });

/** A road of one place among `plans`, with `crowns` beside it: what {@link marksOf} and `squaresOf` read of a scene. */
const sceneOf = (
  crowns: readonly ReturnType<typeof plant>[],
  plans: readonly FootprintPlan[],
  metres = METRES,
): LightScene =>
  ({
    route: ROUTE,
    sun: STORED_SUN,
    archiveIdentity: 'an-archive',
    metres,
    crowns,
    houses: [],
    boxes: [],
    prisms: [],
    buildings: mappedBuildingsOf(plans),
    land: { road: [{ x: 300, z: 300 }] },
  }) as unknown as LightScene;

const SCENE = sceneOf([plant(290, 300), plant(310, 330)], [standingPlan(340, 300)]);

/** The squares of `scene`'s light, its plants hiding `canopy` of the sky over every one. */
const squaresIn = (scene: LightScene, canopy: number): readonly StoredSquare[] => {
  const marks = marksOf(scene);
  return squaresOf(scene).map(([ix, iz]) => {
    const { buildings, witness } = marks(ix, iz);
    const square = storedSquare(ix, iz, { sun: 8, canopy }, 0, buildings);
    square.planes.witness.set(witness);
    return square;
  });
};

/** How much of the sky the plants hide in each set, of 31. */
const CANOPY = { leaf: 20, bare: 8 } as const;

let web = '';
let written: { readonly leaf: StoredIndex; readonly bare: StoredIndex };

const write = (path: string, content: string | Uint8Array): void => {
  mkdirSync(dirname(join(web, path)), { recursive: true });
  writeFileSync(join(web, path), content);
};

/** Writes one set of `scene`'s light, as `light:bake` does, and says its index. */
const lit = (
  scene: LightScene,
  trees: LightTrees,
  from?: Partial<MadeFrom>,
  squares = squaresIn(scene, CANOPY[trees]),
): StoredIndex => {
  const files = lightBlocks(squares);
  const text = indexText(scene, trees, files, 'Blender 0', { ...madeFromNow(ROUTE, web), ...from });
  write(indexPath(scene.route, trees), text);
  const index = lightIndexOf(JSON.parse(text));
  if (index === undefined) throw new Error('not an index');
  index.blocks.forEach((entry, at) => {
    write(blockPath(scene.route, entry), files[at]?.bytes ?? '');
  });
  return index;
};

const wrong = async (): Promise<readonly string[]> => (await shippedLight(web)).wrong;

beforeEach(() => {
  web = mkdtempSync(join(tmpdir(), 'oyl-shipped-light-'));
  write(LINE, JSON.stringify(CLIMB));
  write(PLANTING, '{"planting":1}');
  write(`public/light/${ROUTE}/LICENCE.txt`, licenceText());
  written = { leaf: lit(SCENE, 'leaf'), bare: lit(SCENE, 'bare') };
  return () => {
    rmSync(web, { recursive: true, force: true });
  };
});

describe('the stored light in this build', () => {
  it('is each route’s own, planting and map and all, and says what each set adds', async () => {
    const { sets, wrong: found } = await shippedLight();
    expect(found).toEqual([]);
    for (const { route, trees, bytes } of sets) {
      console.log(`#4846: ${route}, trees ${trees}: ${String(bytes)} bytes of stored light`);
    }
  });

  it('is there for the Central Park loop, in leaf and bare', async () => {
    const { sets } = await shippedLight();
    const loop = sets.filter(({ route }) => route === 'central-park');
    expect(loop.map(({ trees }) => trees).sort()).toEqual(['bare', 'leaf']);
  });

  it('is named file for file in ASSETS.toml, each under the ODbL with its digest, and nothing else is', () => {
    const places = ['public/light', 'src/game/light-data'];
    const here = places.flatMap((place) =>
      readdirSync(join(WEB, place), { recursive: true, withFileTypes: true })
        .filter((each) => each.isFile())
        .map((each) => join(each.parentPath, each.name)),
    );
    const rows = parseAssetManifest(readFileSync(join(WEB, '../../ASSETS.toml'), 'utf8')).entries;
    const said = rows
      .filter(({ path }) => places.some((place) => path.startsWith(`apps/web/${place}/`)))
      .map(({ path, licence, sha256 }) => `${path} ${licence} ${sha256}`);
    const are = here.map((file) => {
      const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
      return `apps/web/${relative(WEB, file)} ODbL-1.0 ${digest}`;
    });
    expect(said.sort()).toEqual(are.sort());
  });
});

/** What each row of `ASSETS.toml` under the light's two places says. */
const lightRows = () =>
  parseAssetManifest(readFileSync(join(WEB, '../../ASSETS.toml'), 'utf8')).entries.filter(
    ({ path }) =>
      path.startsWith('apps/web/public/light/') || path.startsWith('apps/web/src/game/light-data/'),
  );

describe('the rows of ASSETS.toml for it — #4907', () => {
  it('name the command that made each file, what it was made from, and with what', () => {
    const rows = lightRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const route of litRoutes()) {
      const index = JSON.parse(readFileSync(join(WEB, indexPath(route, 'leaf')), 'utf8')) as {
        readonly tool: string;
      } & Parameters<typeof inputDigest>[0];
      const own = rows.filter(
        ({ path }) => path.includes(`/light/${route}/`) || path.includes(`/light-data/${route}.`),
      );
      expect(own.length).toBeGreaterThan(3);
      for (const row of own) {
        expect(row).toMatchObject({
          script: 'apps/web/tools/light/main.ts',
          input: index.from.map,
          inputsha256: inputDigest(index),
          tool: index.tool,
        });
        expect(row.modified).toBeTruthy();
      }
    }
  });
});

describe('the check of it', () => {
  it('finds nothing wrong with two sets of one scene, and counts the bytes of each on disk', async () => {
    const { sets, wrong: found } = await shippedLight(web);
    expect(found).toEqual([]);
    const bytes = ({ blocks }: StoredIndex): number =>
      blocks.reduce((sum, each) => sum + each.bytes, 0);
    expect(sets).toEqual([
      { route: ROUTE, trees: 'bare', bytes: bytes(written.bare) },
      { route: ROUTE, trees: 'leaf', bytes: bytes(written.leaf) },
    ]);
    // Another light, so other files.
    expect(written.bare.blocks).not.toEqual(written.leaf.blocks);
  });

  it.each([
    ['its planting is changed', PLANTING, 'the planting has changed since'],
    ['its line is changed', LINE, 'the route’s line has changed since'],
  ])('finds both sets stale once %s', async (_, path, said) => {
    write(path, '{"another":1}');
    expect(await wrong()).toEqual([`${ROUTE}.bare.json: ${said}`, `${ROUTE}.leaf.json: ${said}`]);
  });

  it('finds a set stale once its planting is gone, or the map is another', async () => {
    rmSync(join(web, PLANTING));
    lit(SCENE, 'leaf');
    lit(SCENE, 'bare', { map: 'https://example.invalid/last-year.pmtiles' });
    expect(await wrong()).toEqual([`${ROUTE}.bare.json: the published map is another since`]);
    write(PLANTING, '{"planting":1}');
    expect(await wrong()).toContain(`${ROUTE}.leaf.json: the planting has changed since`);
  });

  it('finds two sets of different scenes', async () => {
    lit(sceneOf([plant(290, 300)], [standingPlan(340, 300)]), 'bare');
    expect((await wrong()).join('\n')).toContain('the two sets say different things stand in 1 sq');
  });

  it('refuses the leaf set under the bare one’s name, which names the same files', async () => {
    const same = lit(SCENE, 'bare', {}, squaresIn(SCENE, CANOPY.leaf));
    expect(same.blocks).toEqual(written.leaf.blocks);
    expect(await wrong()).toContain(
      `${ROUTE}: the two sets are the same files, so one is of the other’s trees`,
    );
  });

  it('takes two sets that share a file where nothing sheds, and refuses them once every file is shared', async () => {
    // A road long enough for two blocks.
    const road = [...SCENE.land.road, { x: 300, z: 700 }];
    const scene = { ...SCENE, land: { road } } as unknown as LightScene;
    const [open, shady] = [squaresIn(scene, CANOPY.bare), squaresIn(scene, CANOPY.leaf)];
    const files = {
      leaf: lightBlocks(shady),
      // Bare in the one block, and as in leaf in every other.
      bare: lightBlocks(shady.map((square, at) => (square.iz < 8 ? (open[at] ?? square) : square))),
    };
    const from = madeFromNow(ROUTE, web);
    const index = (trees: LightTrees, of: LightTrees): StoredIndex => {
      const said = lightIndexOf(JSON.parse(indexText(scene, trees, files[of], 'Blender 0', from)));
      if (said === undefined) throw new Error('not an index');
      return said;
    };
    const bytes = new Map(
      [...files.leaf, ...files.bare].map((file) => [file.sha256.slice(0, 12), file.bytes]),
    );
    const beside = (bare: StoredIndex): Promise<readonly string[]> =>
      pairWrong(index('leaf', 'leaf'), bare, ({ digest }) => bytes.get(digest));
    const digests = (of: LightTrees): readonly string[] =>
      index(of, of).blocks.map(({ digest }) => digest);
    expect(digests('bare').some((each) => digests('leaf').includes(each))).toBe(true);
    expect(await beside(index('bare', 'bare'))).toEqual([]);
    expect(await beside(index('bare', 'leaf'))).toHaveLength(1);
  });

  it.each([
    ['darker than the leaf set: the two are the wrong way round', 25],
    ['the leaf set but for the grain of its light', 19.9],
  ])('refuses a bare set that is %s', async (_, canopy) => {
    // Of a part of a level: a square in ten is one level lighter, and the rest as they were.
    const squares = squaresIn(SCENE, Math.ceil(canopy));
    squares.forEach(({ planes }, at) => {
      if (!Number.isInteger(canopy) && at % 10 === 0) planes.canopy.fill(Math.floor(canopy));
    });
    lit(SCENE, 'bare', {}, squares);
    expect((await wrong()).join('\n')).toContain('no more open to the sky than the leaf set');
  });

  it('names a bare set with no leaf set beside it, which nothing holds to its trees', async () => {
    rmSync(join(web, indexPath(ROUTE, 'leaf')));
    for (const entry of written.leaf.blocks) rmSync(join(web, blockPath(ROUTE, entry)));
    expect(await wrong()).toEqual([`${indexPath(ROUTE, 'bare')}: no leaf set beside it`]);
  });

  it('names an index that does not say how big its plants were — #4907', async () => {
    const path = join(web, indexPath(ROUTE, 'leaf'));
    const said = JSON.parse(readFileSync(path, 'utf8')) as object;
    for (const crowns of [undefined, '', 'x'.repeat(64)]) {
      writeFileSync(path, JSON.stringify({ ...said, crowns }));
      expect(await wrong()).toEqual([
        `${ROUTE}.leaf.json: does not say how big its plants were, or how high they stood`,
      ]);
    }
  });

  it('takes a leaf set alone: a route may have no light for its winter', async () => {
    rmSync(join(web, indexPath(ROUTE, 'bare')));
    for (const entry of written.bare.blocks) rmSync(join(web, blockPath(ROUTE, entry)));
    expect(await wrong()).toEqual([]);
  });

  it('refuses a part of a route, and an index that does not say how much it is of', async () => {
    const { crowns } = SCENE as unknown as { crowns: ReturnType<typeof plant>[] };
    lit(sceneOf(crowns, [standingPlan(340, 300)], 600), 'leaf');
    const whole = `of the route’s ${String(METRES)} metres`;
    expect(await wrong()).toEqual([`${ROUTE}.leaf.json: made for 600 ${whole}`]);
    const path = join(web, indexPath(ROUTE, 'leaf'));
    const said = JSON.parse(readFileSync(path, 'utf8')) as object;
    writeFileSync(path, JSON.stringify({ ...said, metres: undefined }));
    expect(await wrong()).toEqual([`${ROUTE}.leaf.json: made for an unsaid number ${whole}`]);
  });

  it('names a stray file beside the routes’ directories or the indexes, and checks the rest', async () => {
    write('public/light/.DS_Store', 'x');
    write('src/game/light-data/.DS_Store', 'x');
    write(PLANTING, '{"another":1}');
    expect(await wrong()).toEqual([
      '.DS_Store: not an index the app reads by that name',
      `${ROUTE}.bare.json: the planting has changed since`,
      `${ROUTE}.leaf.json: the planting has changed since`,
      'public/light/.DS_Store: not a route’s directory, and nothing else belongs here',
    ]);
  });

  it('knows which routes have light here, for the nightly check to ask each', () => {
    write('src/game/light-data/.DS_Store', 'x');
    write('src/game/light-data/another.leaf.json', '{}');
    expect(litRoutes(web)).toEqual(['another', ROUTE]);
    rmSync(join(web, 'src'), { recursive: true });
    expect(litRoutes(web)).toEqual([]);
  });

  it('finds a file that is missing, changed, or in no index', async () => {
    const [entry] = written.leaf.blocks;
    if (entry === undefined) throw new Error('no block');
    const path = blockPath(ROUTE, entry);
    write(path, 'x'.repeat(entry.bytes));
    expect((await wrong())[0]).toBe(`${path}: not the file ${ROUTE}.leaf.json says it is`);
    rmSync(join(web, path));
    expect((await wrong())[0]).toBe(`${path}: not here, and ${ROUTE}.leaf.json names it`);
    lit(SCENE, 'leaf');
    write(`public/light/${ROUTE}/9_9.0123456789ab.light`, 'x');
    write('public/light/another/0_0.0123456789ab.light', 'x');
    write('public/light/another/LICENCE.txt', licenceText());
    expect(await wrong()).toEqual([
      'public/light/another/0_0.0123456789ab.light: in no index',
      'public/light/another/LICENCE.txt: in no index',
      `public/light/${ROUTE}/9_9.0123456789ab.light: in no index`,
    ]);
  });

  it('finds an index of another name or no licence, and a notice that is not there', async () => {
    const said = JSON.parse(
      indexText(SCENE, 'leaf', [], 'Blender 0', madeFromNow(ROUTE, web)),
    ) as object;
    rmSync(join(web, 'src/game/light-data'), { recursive: true });
    rmSync(join(web, 'public/light'), { recursive: true });
    write('src/game/light-data/other.leaf.json', JSON.stringify(said));
    write(indexPath(ROUTE, 'leaf'), JSON.stringify({ ...said, licence: undefined }));
    expect(await wrong()).toEqual([
      `${ROUTE}.leaf.json: does not say it is under the ODbL`,
      'other.leaf.json: not an index the app reads by that name',
      `public/light/${ROUTE}/LICENCE.txt: not the notice`,
    ]);
  });

  it('holds nothing at all to be right, as before any route was lit', async () => {
    rmSync(join(web, 'src'), { recursive: true });
    rmSync(join(web, 'public'), { recursive: true });
    expect(await shippedLight(web)).toEqual({ sets: [], wrong: [] });
  });
});

describe('what stands beside the route now, held to a set’s files', () => {
  it('is the same in every square of either set, whatever its trees wear', async () => {
    expect(await squaresApart(SCENE, written.leaf, web)).toBe(0);
    expect(await squaresApart(SCENE, written.bare, web)).toBe(0);
  });

  it('is not once a plant has moved, a building has gone, or the road is another', async () => {
    const [first, second] = SCENE.crowns as ReturnType<typeof plant>[];
    if (first === undefined || second === undefined) throw new Error('nothing is planted');
    const house = standingPlan(340, 300);
    expect(await squaresApart(sceneOf([first], [house]), written.leaf, web)).toBe(1);
    const moved = sceneOf([first, { ...second, x: second.x + 4 }], [house]);
    expect(await squaresApart(moved, written.bare, web)).toBe(1);
    expect(await squaresApart(sceneOf([first, second], []), written.leaf, web)).toBeGreaterThan(0);
    const on = { ...SCENE, land: { road: [{ x: 300, z: 700 }] } } as unknown as LightScene;
    expect(await squaresApart(on, written.leaf, web)).toBeGreaterThan(10);
    // Nor where the route goes on past the last file, and all there is is as it was.
    const longer = {
      ...SCENE,
      land: { road: [...SCENE.land.road, { x: 300, z: 700 }] },
    } as unknown as LightScene;
    expect(await squaresApart(longer, written.leaf, web)).toBeGreaterThan(10);
  });
});

describe('light:bake -- --stands, whose exit code is all the nightly step goes by', () => {
  const OTHER = 'another';
  const other = { ...SCENE, route: OTHER };
  /** Either route with a plant gone since. */
  const changed = (route: string): LightScene => ({
    ...sceneOf([plant(290, 300)], [standingPlan(340, 300)]),
    route,
  });

  let asked: string[] = [];
  /** Runs the command over `web`, where the routes stand as `now`. */
  const run = (now: readonly LightScene[], ...args: readonly string[]): Promise<number> =>
    main([...args, '--stands'], {
      web,
      gather: (route) => {
        asked.push(route);
        const scene = now.find((each) => each.route === route);
        return scene === undefined
          ? Promise.reject(new Error(`asked of ${route}`))
          : Promise.resolve(scene);
      },
    });

  beforeEach(() => {
    asked = [];
    lit(other, 'leaf');
    lit(other, 'bare');
    const quiet = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error')];
    for (const each of quiet) each.mockImplementation(() => undefined);
    return () => {
      for (const each of quiet) each.mockRestore();
    };
  });

  it('is 0 where every route with light stands as it did', async () => {
    expect(await run([SCENE, other])).toBe(0);
    expect(asked).toEqual([OTHER, ROUTE]);
  });

  it.each([
    ['first', [changed(OTHER), SCENE]],
    ['last', [other, changed(ROUTE)]],
  ])('is 1 where only the %s route asked has changed, and asks them all', async (_, now) => {
    expect(await run(now)).toBe(1);
    expect(asked).toEqual([OTHER, ROUTE]);
  });

  it('is 1 where the first route cannot be asked at all, and still asks the next', async () => {
    expect(await run([SCENE])).toBe(1);
    expect(asked).toEqual([OTHER, ROUTE]);
  });

  it.each(['leaf', 'bare'] as const)('is 1 where only the %s set is stale', async (trees) => {
    lit(changed(ROUTE), trees);
    expect(await run([SCENE], ROUTE)).toBe(1);
    expect(asked).toEqual([ROUTE]);
  });

  it.each([
    ['is twice as wide', { across: 4 }],
    ['is taller by a metre', { height: 9 }],
    ['stands twenty centimetres east', { x: 310.2 }],
    ['stands twenty centimetres south', { z: 330.2 }],
    ['stands half a metre lower', { y: -0.5 }],
    ['keeps its leaves in winter', { bare: 1 }],
  ])('is 1 where a plant in the same two metres %s — #4907', async (_, change) => {
    const [first, second] = SCENE.crowns as ReturnType<typeof plant>[];
    if (first === undefined || second === undefined) throw new Error('nothing is planted');
    const now = sceneOf([first, { ...second, ...change }], [standingPlan(340, 300)]);
    // The marks alone do not tell.
    expect(await squaresApart(now, written.leaf, web)).toBe(0);
    expect(await run([now], ROUTE)).toBe(1);
    expect(await run([SCENE], ROUTE)).toBe(0);
  });

  it('is 0 for a plant moved by the last bit of its arithmetic, and 1 for an index with no digest', async () => {
    const [first, second] = SCENE.crowns as ReturnType<typeof plant>[];
    if (first === undefined || second === undefined) throw new Error('nothing is planted');
    const now = sceneOf([{ ...first, y: -1e-12 }, second], [standingPlan(340, 300)]);
    expect(await run([now], ROUTE)).toBe(0);
    const path = join(web, indexPath(ROUTE, 'bare'));
    const said = JSON.parse(readFileSync(path, 'utf8')) as object;
    writeFileSync(path, JSON.stringify({ ...said, crowns: undefined }));
    expect(await run([SCENE], ROUTE)).toBe(1);
  });

  it('is 0 with no light at all, and 1 for a route named that has none', async () => {
    rmSync(join(web, 'src'), { recursive: true });
    expect(await run([])).toBe(0);
    expect(asked).toEqual([]);
    expect(await run([SCENE], ROUTE)).toBe(1);
  });
});
