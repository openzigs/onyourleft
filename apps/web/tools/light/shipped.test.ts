// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `shipped.ts` — #4846: that the stored light in this build is still its
 * route's own, and that the check which says so can say no. The light here is
 * made up, over files made in a directory of the test's own.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import type { FootprintPlan } from '../../src/game/footprint-buildings';
import type { LightTrees, StoredIndex, StoredSquare } from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { mappedBuildingsOf } from '../../src/game/mapped-buildings';
import { standingPlan, STORED_SUN, storedSquare } from '../../src/game/stored-light-testing';

import { squaresOf } from './bake';
import { indexText } from './main';
import { lightBlocks, marksOf } from './pack';
import type { LightScene } from './scene';
import {
  blockPath,
  indexPath,
  licenceText,
  madeFromNow,
  shippedLight,
  squaresApart,
  type MadeFrom,
} from './shipped';

const ROUTE = 'made-up';
const LINE = `src/game/presets/data/${ROUTE}.json`;
const PLANTING = `src/game/composed/data/${ROUTE}.json`;

const plant = (x: number, z: number) => ({ x, y: 0, z, across: 2, height: 8, bare: 0.4 });

/** A road of one place among `plans`, with `crowns` beside it: what {@link marksOf} and `squaresOf` read of a scene. */
const sceneOf = (
  crowns: readonly ReturnType<typeof plant>[],
  plans: readonly FootprintPlan[],
): LightScene =>
  ({
    route: ROUTE,
    sun: STORED_SUN,
    archiveIdentity: 'an-archive',
    crowns,
    houses: [],
    buildings: mappedBuildingsOf(plans),
    land: { road: [{ x: 300, z: 300 }] },
  }) as unknown as LightScene;

const SCENE = sceneOf([plant(290, 300), plant(310, 330)], [standingPlan(340, 300)]);

/** The squares of `scene`'s light, every one shaded by `sun`. */
const squaresIn = (scene: LightScene, sun: number): readonly StoredSquare[] => {
  const marks = marksOf(scene);
  return squaresOf(scene).map(([ix, iz]) => {
    const { buildings, witness } = marks(ix, iz);
    const square = storedSquare(ix, iz, { sun }, 0, buildings);
    square.planes.witness.set(witness);
    return square;
  });
};

let web = '';
let written: { readonly leaf: StoredIndex; readonly bare: StoredIndex };

const write = (path: string, content: string | Uint8Array): void => {
  mkdirSync(dirname(join(web, path)), { recursive: true });
  writeFileSync(join(web, path), content);
};

/** Writes one set of `scene`'s light, as `light:bake` does, and says its index. */
const lit = (scene: LightScene, trees: LightTrees, from?: Partial<MadeFrom>): StoredIndex => {
  const files = lightBlocks(squaresIn(scene, trees === 'leaf' ? 15 : 6));
  const text = indexText(scene, trees, files, 'Blender 0', { ...madeFromNow(ROUTE, web), ...from });
  write(indexPath(ROUTE, trees), text);
  const index = lightIndexOf(JSON.parse(text));
  if (index === undefined) throw new Error('not an index');
  index.blocks.forEach((entry, at) => {
    write(blockPath(ROUTE, entry), files[at]?.bytes ?? '');
  });
  return index;
};

const wrong = async (): Promise<readonly string[]> => (await shippedLight(web)).wrong;

beforeEach(() => {
  web = mkdtempSync(join(tmpdir(), 'oyl-shipped-light-'));
  write(LINE, '{"line":1}');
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
    expect(await wrong()).toEqual([
      'public/light/another/0_0.0123456789ab.light: in no index',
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

  it('holds nothing at all to be right, which is what the repository has until a route is lit', async () => {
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
