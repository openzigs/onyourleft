// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `light:bake` without Blender — #4641: what it is asked, what it gathers from
 * a made-up route, how Blender's planes become a ride's files, and what the
 * files say of their licence. That Blender's own light is the same on a second
 * run is `light:bake -- <route> --check`, run by hand. `shipped.test.ts` has
 * the check that a set is still its route's own.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { presetRouteId } from '@onyourleft/store';

import { rideFrame } from '../../browser/realistic/frame';
import { compositionFor } from '../../src/game/composed/compositions';
import { parseComposition } from '../../src/game/composed/composition-file';
import {
  fixtureCompositionFile,
  fixtureLamps,
  fixtureRow,
} from '../../src/game/composed/fixture-testing';
import type { FootprintPlan } from '../../src/game/footprint-buildings';
import { neighbourhoodFixture } from '../../src/game/footprint-fixtures-testing';
import {
  LIGHT_AIR_HEIGHTS_METRES,
  LIGHT_BOUNCE_FULL,
  LIGHT_PLANES,
  LIGHT_SQUARE_METRES,
  readStoredBlock,
} from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { agreement, LIGHT_NEAR_METRES, StoredPlan } from '../../src/game/stored-light';
import { BARE_SHADE } from '../../src/game/bare-trees';
import { blobCasters } from '../../src/game/ground-blob';
import { buildingsMark } from '../../src/game/light-witness';
import { rideScenerySteps } from '../../src/game/late-scenery';
import { mappedBuildingsOf, type MappedBuildings } from '../../src/game/mapped-buildings';
import { REALISTIC_LADDER, type QualitySettings } from '../../src/game/quality';
import type { ScatterItem } from '../../src/game/scatter';
import { standingPlan } from '../../src/game/stored-light-testing';
import type { WorldCorridor } from '../../src/game/world-data/corridor';
import { finished } from '../../src/game/steps';
import { ODBL_LICENCE_URL, ODBL_NOTICE } from '../../src/map/basemap';
import { PINNED_BLENDER } from '../realistic/sources';

import {
  crownsStop,
  FLOOR_LIGHT_OPEN,
  LIGHT_REACH_METRES,
  lightPlanes,
  squaresOf,
  type Baked,
  type Raster,
} from './bake';
import { indexText, lightAsked, madeLight, main } from './main';
import { loadShapes, withoutPictures } from './models';
import { lightBlocks, lightFade, lightSquares, meanOver } from './pack';
import { COMPOSITIONS, lightScene, near, type LightScene } from './scene';
import { blockPath, indexPath, licenceText, madeFromNow } from './shipped';

const MADE_FROM = madeFromNow('central-park');

describe('what the command is asked', () => {
  it('takes any route by its file’s name, and no other argument is a route', () => {
    expect(lightAsked(['some-loop'])).toEqual({
      route: 'some-loop',
      metres: undefined,
      threads: 4,
      check: false,
      stands: false,
    });
    expect(lightAsked(['a-climb', '--metres', '600', '--threads', '2', '--check'])).toEqual({
      route: 'a-climb',
      metres: 600,
      threads: 2,
      check: true,
      stands: false,
    });
    expect(lightAsked(['a-climb', '--stands'])).toMatchObject({ check: false, stands: true });
    // Every route with light here, which is what the nightly run asks.
    expect(lightAsked(['--stands'])).toMatchObject({ route: undefined, stands: true });
  });

  it.each([
    [[]],
    [['--check']],
    [['../elsewhere', '--stands']],
    [['../elsewhere']],
    [['one', 'two']],
    [['one', '--metres', '0']],
    [['one', '--metres', 'far']],
    [['one', '--threads', '1.5']],
    [['one', '--quality', 'high']],
    [['one', '--check', '--stands']],
  ])('refuses %j', (args) => {
    expect(lightAsked(args)).toBeUndefined();
  });
});

describe('light at a distance from the road', () => {
  it('is whole for 120 metres and gone at the reach, with no step between', () => {
    expect(lightFade(0)).toBe(1);
    expect(lightFade(120)).toBe(1);
    expect(lightFade(140)).toBeCloseTo(0.5, 12);
    expect(lightFade(LIGHT_REACH_METRES)).toBe(0);
    expect(lightFade(1_000)).toBe(0);
    for (let at = 119; at < LIGHT_REACH_METRES; at += 1) {
      expect(lightFade(at) - lightFade(at + 1)).toBeLessThan(0.04);
      expect(lightFade(at)).toBeGreaterThanOrEqual(lightFade(at + 1));
    }
  });

  it('is the mean of the texels about a place, those with no light left out', () => {
    const raster: Raster = {
      texelMetres: 2,
      left: 10,
      near: -4,
      wide: 3,
      deep: 2,
      values: Float32Array.of(1, 2, 3, 4, Number.NaN, 6),
    };
    expect(meanOver(raster, 11, -3, 2)).toBe(1);
    expect(meanOver(raster, 12, -2, 4)).toBeCloseTo((1 + 2 + 4) / 3, 6);
    expect(meanOver(raster, 13, -1, 2)).toBeNaN();
    expect(meanOver(raster, 500, 0, 2)).toBeNaN();
  });
});

describe('a model with its pictures taken out', () => {
  it('keeps its geometry and names no texture', () => {
    const said = JSON.stringify({
      images: [{ uri: 'a.ktx2' }],
      textures: [{}],
      samplers: [{}],
      extensionsUsed: ['KHR_texture_basisu', 'EXT_meshopt_compression'],
      extensionsRequired: ['KHR_texture_basisu'],
      materials: [{ name: 'bark', normalTexture: { index: 0 }, pbr: { baseColorTexture: {} } }],
      meshes: [{ name: 'trunk' }],
    });
    const text = new TextEncoder().encode(said.padEnd(Math.ceil(said.length / 4) * 4));
    const glb = new Uint8Array(20 + text.length + 4);
    const view = new DataView(glb.buffer);
    [0x46546c67, 2, glb.length, text.length, 0x4e4f534a].forEach((each, at) =>
      view.setUint32(at * 4, each, true),
    );
    glb.set(text, 20);
    glb.set([1, 2, 3, 4], 20 + text.length);
    const out = withoutPictures(glb);
    const read = new DataView(out.buffer);
    expect(read.getUint32(8, true)).toBe(out.length);
    const length = read.getUint32(12, true);
    expect(JSON.parse(new TextDecoder().decode(out.subarray(20, 20 + length)))).toEqual({
      extensionsUsed: ['EXT_meshopt_compression'],
      extensionsRequired: [],
      materials: [{ name: 'bark', pbr: {} }],
      meshes: [{ name: 'trunk' }],
    });
    expect([...out.subarray(20 + length)]).toEqual([1, 2, 3, 4]);
    expect(() => withoutPictures(new Uint8Array(24))).toThrow('not a GLB');
  });
});

describe('a made-up route’s light, from its scene to a ride’s files', () => {
  const place = neighbourhoodFixture(undefined, { heading: 0, length: 2_200 });
  const ride = finished(
    rideScenerySteps(place.corridor, place.profile, { facadeKit: true, streetNames: true }),
  );
  let scene: LightScene;

  beforeAll(async () => {
    // The committed models, once: `lightScene` loads them again and finds them loaded.
    await loadShapes(new URL('../../public/', import.meta.url).pathname);
  });

  beforeAll(async () => {
    scene = await lightScene('made-up', place.profile, place.corridor, 'an-archive', 120);
  });

  it('gathers what the app draws near the rider, and nothing it draws only from afar', () => {
    expect(scene.crowns.length).toBeGreaterThan(5);
    expect(scene.prisms.length).toBeGreaterThan(5);
    expect(scene.sun.y).toBeGreaterThan(0);
    // The trial's own length, which its index says, and not the route's.
    expect(scene.metres).toBe(120);
    const road = scene.land.road;
    let beside = 0;
    for (const crown of scene.crowns) {
      expect(crown.height).toBeGreaterThan(0.2);
      const far = road.map((at) => Math.hypot(at.x - crown.x, at.z - crown.z));
      const from = Math.min(...far);
      expect(from).toBeLessThanOrEqual(LIGHT_NEAR_METRES[1]);
      // Past the trial's last cross-section the land is only that section's.
      if (far.indexOf(from) === road.length - 1) continue;
      beside += 1;
    }
    expect(beside).toBeGreaterThan(3);
    expect(near({ x: LIGHT_NEAR_METRES[1], z: 0 }, { x: 0, z: 0 })).toBe(true);
    expect(near({ x: LIGHT_NEAR_METRES[1] + 1, z: 0 }, { x: 0, z: 0 })).toBe(false);
  });

  it('stands everything that throws shade on the ground the light is laid on, which is the ride’s beside the rider', () => {
    for (const { x, y, z } of [...scene.crowns, ...scene.boxes]) {
      expect(y).toBe(scene.land.at(x, z)?.height);
    }
    const { scatter, camera } = rideFrame({
      profile: place.profile,
      origin: place.origin,
      distance: 60,
      elapsed: 0,
      rung: REALISTIC_LADDER[0] as QualitySettings,
      town: {
        corridor: place.corridor,
        land: ride.land,
        buildings: ride.buildings,
        lots: ride.town,
      },
    });
    const beside = scatter.filter(
      ({ kind, x, z }) => kind.startsWith('tree') && Math.hypot(x - camera.x, z - camera.z) < 50,
    );
    expect(beside.length).toBeGreaterThan(2);
    for (const { x, y, z } of beside) {
      expect(Math.abs((scene.land.at(x, z)?.height ?? NaN) - y)).toBeLessThan(1);
    }
  });

  it('is one scene for both sets: bare, a crown that sheds stops less of the light, and one that keeps its leaves all — #4846', () => {
    expect(crownsStop(scene, 'leaf')).toEqual(scene.crowns.map(() => 1));
    const bare = crownsStop(scene, 'bare');
    expect([...new Set(bare)].sort()).toEqual([BARE_SHADE, 1]);
    // Each crown its own, in the order Blender is handed them.
    expect(bare).toEqual(scene.crowns.map((crown) => crown.bare));
  });

  describe('handed to a stand-in for Blender, which hides the sky by what it is told the crowns stop — #4846', () => {
    /** Reads `scene.json` and writes `baked.json` and every plane, as `bake_light.py` does; `stops` is its crowns'. */
    const standIn = (stops: string): string => {
      const path = join(work, 'blender.mjs');
      writeFileSync(
        path,
        `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
if (process.argv[2] === '--version') {
  console.log(${JSON.stringify(PINNED_BLENDER)});
  process.exit(0);
}
const work = process.argv.at(-1);
const { squares, squareMetres, crownsStop, planes } = JSON.parse(readFileSync(work + '/scene.json', 'utf8'));
const stops = ${stops};
const of = (at) => squares.map((each) => each[at]);
const [left, near] = [Math.min(...of(0)), Math.min(...of(1))];
const [wide, deep] = [Math.max(...of(0)) - left + 1, Math.max(...of(1)) - near + 1];
writeFileSync(work + '/baked.json', JSON.stringify({ left, near, wide, deep }));
for (const { name, texelMetres } of planes) {
  const per = squareMetres / texelMetres;
  const open = name === 'canopy' ? 1 - 0.8 * stops : 0.4;
  writeFileSync(work + '/' + name + '.f32', new Uint8Array(new Float32Array(wide * deep * per * per).fill(open).buffer));
}
`,
        { mode: 0o755 },
      );
      return path;
    };
    const MEAN = 'crownsStop.reduce((sum, each) => sum + each, 0) / crownsStop.length';
    const make = (stops: string): ReturnType<typeof madeLight> =>
      madeLight(scene, {
        from: MADE_FROM,
        tool: 'a stand-in',
        threads: 1,
        blender: standIn(stops),
      });
    let work = '';

    beforeAll(() => {
      work = mkdtempSync(join(tmpdir(), 'oyl-light-test-'));
      return () => {
        rmSync(work, { recursive: true, force: true });
      };
    });

    it('works each set out under its own trees, the bare one the more open to the sky', async () => {
      const { written, sets, wrong } = await make(MEAN);
      expect(wrong).toEqual([]);
      expect(sets.map(({ trees }) => trees)).toEqual(['leaf', 'bare']);
      const { x, z } = scene.land.road[10] as { x: number; z: number };
      const [ix, iz] = [Math.floor(x / LIGHT_SQUARE_METRES), Math.floor(z / LIGHT_SQUARE_METRES)];
      /** How much of the sky the plants hide over the road in the set an index names. */
      const hidden = async (trees: 'leaf' | 'bare'): Promise<number> => {
        const said = JSON.parse(String(written.get(indexPath('made-up', trees)))) as object;
        const index = lightIndexOf(said);
        expect(index?.trees).toBe(trees);
        expect(said).toMatchObject({ metres: 120 });
        const entry = index?.blocks.find(
          (each) => each.bx === Math.floor(ix / 8) && each.bz === Math.floor(iz / 8),
        );
        if (entry === undefined) throw new Error('the road is in no block');
        const bytes = written.get(blockPath('made-up', entry)) as Uint8Array;
        const square = (await readStoredBlock(new Uint8Array(bytes)))?.at(ix, iz);
        const canopy = square?.planes.canopy ?? [];
        return Math.max(...canopy) / LIGHT_PLANES.canopy.levels;
      };
      const bare = crownsStop(scene, 'bare');
      const share = bare.reduce((sum, each) => sum + each, 0) / bare.length;
      expect(share).toBeLessThan(0.9);
      expect(await hidden('leaf')).toBeCloseTo(0.8, 1);
      expect(await hidden('bare')).toBeCloseTo(0.8 * share, 1);
    });

    it('refuses to have made a bare set from trees in leaf', async () => {
      expect((await make('1')).wrong).toEqual([
        'made-up: the two sets are the same files, so one is of the other’s trees',
      ]);
    });

    describe('and run as the command', () => {
      let web = '';
      const files = (): Readonly<Record<string, string>> =>
        Object.fromEntries(
          readdirSync(web, { recursive: true, withFileTypes: true })
            .filter((each) => each.isFile())
            .map((each) => join(each.parentPath, each.name))
            .sort()
            .map((path) => [path, readFileSync(path, 'base64')]),
        );
      const bake = (stops: string): Promise<number> =>
        main(['made-up'], { web, gather: () => Promise.resolve(scene), blender: standIn(stops) });

      beforeEach(() => {
        web = mkdtempSync(join(work, 'web-'));
        const quiet = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error')];
        for (const each of quiet) each.mockImplementation(() => undefined);
        return () => {
          for (const each of quiet) each.mockRestore();
        };
      });

      it('writes two sets that are right', async () => {
        expect(await bake(MEAN)).toBe(0);
        const right = files();
        for (const trees of ['leaf', 'bare'] as const) {
          expect(right[join(web, indexPath('made-up', trees))]).toBeDefined();
        }
      });

      it('writes nothing of a pair it refuses, and leaves what was there as it was', async () => {
        const block = join(web, 'public/light/made-up/0_0.0123456789ab.light');
        const index = join(web, indexPath('made-up', 'leaf'));
        for (const path of [block, index]) {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, 'as it was');
        }
        const before = files();
        expect(Object.keys(before)).toHaveLength(2);
        expect(await bake('1')).toBe(1);
        expect(files()).toEqual(before);
      });
    });
  });

  /** Blender's planes, made up: every one `value` everywhere, and none where the route has no square. */
  const planes = (value: (name: string) => number): Baked => {
    const squares = squaresOf(scene);
    const left = Math.min(...squares.map(([ix]) => ix)) * LIGHT_SQUARE_METRES;
    const from = Math.min(...squares.map(([, iz]) => iz)) * LIGHT_SQUARE_METRES;
    const right = (Math.max(...squares.map(([ix]) => ix)) + 1) * LIGHT_SQUARE_METRES;
    const to = (Math.max(...squares.map(([, iz]) => iz)) + 1) * LIGHT_SQUARE_METRES;
    return new Map(
      lightPlanes(scene.sun).map(({ name, texelMetres }) => {
        const [wide, deep] = [(right - left) / texelMetres, (to - from) / texelMetres];
        const values = new Float32Array(wide * deep).fill(value(name));
        return [name, { texelMetres, left, near: from, wide, deep, values }];
      }),
    );
  };

  it('works out every square within reach of the road, and only those', () => {
    const squares = squaresOf(scene);
    const held = new Set(squares.map(([ix, iz]) => `${String(ix)},${String(iz)}`));
    expect(held.size).toBe(squares.length);
    for (const { x, z } of scene.land.road) {
      for (const off of [-LIGHT_REACH_METRES + 1, 0, LIGHT_REACH_METRES - 1]) {
        const at = [
          Math.floor((x + off) / LIGHT_SQUARE_METRES),
          Math.floor(z / LIGHT_SQUARE_METRES),
        ];
        expect(held.has(at.join(','))).toBe(true);
      }
    }
    expect(held.has('100,100')).toBe(false);
  });

  it('stores nothing at all of an open field, so that what is not stored is one', () => {
    const open = planes((name) =>
      name === 'bounce' ? 0 : name === 'air-floor' ? FLOOR_LIGHT_OPEN : 1,
    );
    for (const { planes: held } of lightSquares(scene, open)) {
      for (const [name, plane] of Object.entries(held)) {
        if (name !== 'witness')
          expect(
            plane.every((each) => each === 0),
            name,
          ).toBe(true);
      }
    }
  });

  it('puts each plane where the ride reads it, a share of what is missing', async () => {
    const answers: Record<string, number> = {
      'ground-sun': 0,
      canopy: 0.5,
      walls: 0.9,
      bounce: LIGHT_BOUNCE_FULL,
      'air-cover-low': 0,
      'air-cover-high': 1,
      'air-floor': 0,
    };
    LIGHT_AIR_HEIGHTS_METRES.forEach((height, at) => {
      answers[`air-sun-${String(height)}`] = 1 - at / 3;
    });
    const files = lightBlocks(
      lightSquares(
        scene,
        planes((name) => answers[name] as number),
      ),
    );
    const { x, z } = scene.land.road[10] as { x: number; z: number };
    const [ix, iz] = [Math.floor(x / LIGHT_SQUARE_METRES), Math.floor(z / LIGHT_SQUARE_METRES)];
    const file = files.find(
      (each) => each.bx === Math.floor(ix / 8) && each.bz === Math.floor(iz / 8),
    );
    const square = (await readStoredBlock(new Uint8Array(file?.bytes ?? [])))?.at(ix, iz);
    if (square === undefined) throw new Error('the road is in no square');
    const at = (name: keyof typeof LIGHT_PLANES): number =>
      (square.planes[name][0] as number) / LIGHT_PLANES[name].levels;
    expect(at('sun')).toBe(1);
    expect(at('canopy')).toBeCloseTo(0.5, 1);
    expect(at('walls')).toBeCloseTo(0.1, 1);
    expect(at('bounce')).toBe(1);
    expect([at('air0'), at('air1'), at('air2'), at('air3')]).toEqual([
      0,
      expect.closeTo(1 / 3, 1),
      expect.closeTo(2 / 3, 1),
      1,
    ]);
    expect([at('coverLow'), at('coverHigh'), at('floorLight')]).toEqual([1, 0, 1]);
  });

  it('writes the same bytes from the same light, and says in them what is planted', async () => {
    const light = planes(() => 0.4);
    const files = lightBlocks(lightSquares(scene, light));
    expect(lightBlocks(lightSquares(scene, light))).toEqual(files);
    // Whatever machine wrote it: no system's name, and no time, in a file.
    for (const { bytes } of files) expect([...bytes.slice(4, 10)]).toEqual([0, 0, 0, 0, 2, 255]);
    const blocks = new Map(
      await Promise.all(
        files.map(
          async (file) =>
            [
              `${String(file.bx)},${String(file.bz)}`,
              await readStoredBlock(new Uint8Array(file.bytes)),
            ] as const,
        ),
      ),
    );
    const [first] = scene.crowns;
    if (first === undefined) throw new Error('nothing is planted');
    const plants = blobCasters(scene.crowns.length);
    scene.crowns.forEach(({ x, z }, at) => Object.assign(plants.casters[at] as object, { x, z }));
    plants.count = scene.crowns.length;
    const seen = agreement(first, plants, [], (ix, iz) =>
      blocks.get(`${String(Math.floor(ix / 8))},${String(Math.floor(iz / 8))}`)?.at(ix, iz),
    );
    expect(seen.both).toBeGreaterThan(3);
    expect(seen).toEqual({ both: seen.either, either: seen.either, houses: true });
  });

  it('gathers a composed route’s own planting and none the app would have made up — #4645', async () => {
    const file = {
      ...fixtureCompositionFile({
        lengthMetres: 2_200,
        covers: [[0, 2_200]],
        plants: [fixtureRow({ to: 2_200, every: 9, tall: [8, 9] })],
        furniture: [
          fixtureLamps({ to: 2_200 }),
          fixtureLamps({ name: 'benches', kind: 'bench', to: 2_200, near: 3 }),
        ],
      }),
      route: 'made-up',
    };
    const composed = await lightScene('made-up', place.profile, place.corridor, 'an-archive', 120, {
      './data/made-up.json': () => Promise.resolve(file),
    });
    const { scatter, setOut } = rideFrame({
      profile: place.profile,
      origin: place.origin,
      distance: 60,
      elapsed: 0,
      rung: REALISTIC_LADDER[0] as QualitySettings,
      composition: parseComposition(file),
      town: {
        corridor: place.corridor,
        land: ride.land,
        buildings: ride.buildings,
        lots: ride.town,
      },
    });
    const at = ({ x, z }: { x: number; z: number }): string => `${x.toFixed(2)} ${z.toFixed(2)}`;
    const planted = new Set(composed.crowns.map(at));
    const rider = scene.land.road[10] as { x: number; z: number };
    const beside = scatter.filter(
      (item) => item.carried !== undefined && Math.hypot(item.x - rider.x, item.z - rider.z) < 60,
    );
    // What the ride draws ahead of it is in the scene, and nothing of the uncomposed scene is.
    expect(beside.length).toBeGreaterThan(8);
    expect(beside.filter((item) => !planted.has(at(item)))).toEqual([]);
    expect(scene.crowns.filter((crown) => planted.has(at(crown)))).toEqual([]);
    // The lamps and the benches it sets out are in neither world's shade, and since
    // #4876 the made-up hedges, which are all the boxes the other scene has, are not in this one.
    expect(setOut?.length).toBeGreaterThan(3);
    expect(scene.boxes.length).toBeGreaterThan(5);
    expect(composed.boxes).toEqual([]);
  });

  it('finds the shipped compositions without importing one, which the command cannot — #4645', async () => {
    const files = Object.keys(COMPOSITIONS);
    expect(files).toContain('./data/central-park.json');
    const shipped = await compositionFor(presetRouteId('central-park'));
    expect(shipped).toBeDefined();
    expect(await compositionFor(presetRouteId('central-park'), COMPOSITIONS)).toEqual(shipped);
  });

  it('marks a square’s buildings as a ride that plans its own does — #4845', () => {
    expect(scene.buildings.plans.length).toBe(scene.prisms.length);
    // Another plan of them. ⚠️ Not `not.toBe`, which compares the two whole.
    expect(ride.buildings === scene.buildings).toBe(false);
    let shaded = 0;
    // Along the town, which begins past the end of the trial.
    for (const { centroid } of scene.buildings.plans) {
      const [ix, iz] = [
        Math.floor(centroid.x / LIGHT_SQUARE_METRES),
        Math.floor(centroid.z / LIGHT_SQUARE_METRES),
      ];
      const mark = buildingsMark(scene.buildings, scene.sun, ix, iz);
      expect(buildingsMark(ride.buildings, scene.sun, ix, iz)).toBe(mark);
      if (mark !== 0) shaded += 1;
    }
    expect(shaded).toBe(scene.buildings.plans.length);
  });

  it('writes those marks in a ride’s files, which a changed building does not match — #4845', async () => {
    const { x, z } = scene.land.road[10] as { x: number; z: number };
    const among = (...plans: FootprintPlan[]): MappedBuildings => mappedBuildingsOf(plans);
    const [here, next] = [standingPlan(x + 60, z, 12), standingPlan(x - 70, z + 20, 9)];
    const lit = { ...scene, buildings: among(here, next) };
    const files = lightBlocks(
      lightSquares(
        lit,
        planes(() => 0.4),
      ),
    );
    const index = lightIndexOf(JSON.parse(indexText(lit, 'leaf', files, 'Blender 0', MADE_FROM)));
    if (index === undefined) throw new Error('not an index');
    const blocks = await Promise.all(
      files.map((file) => readStoredBlock(new Uint8Array(file.bytes))),
    );
    const covered = (buildings: MappedBuildings | undefined): boolean => {
      const plan = new StoredPlan(index);
      plan.drawnWith(buildings);
      for (const entry of plan.toRead({ x, z })) {
        plan.read(entry, blocks[index.blocks.indexOf(entry)]);
      }
      while (plan.toWrite({ x, z }) !== undefined);
      return plan.covers({ x, z });
    };
    expect(covered(among(here, next))).toBe(true);
    expect(covered(among(here))).toBe(false);
    expect(covered(among(here, standingPlan(x - 70, z + 20, 12)))).toBe(false);
    expect(covered(among(here, next, standingPlan(x + 60, z + 40)))).toBe(false);
    expect(covered(undefined)).toBe(false);
  });

  it('gathers the houses the frames place, and a ride without them is another scene — #4845', async () => {
    // The same road where the map says nothing: a village of the app's own, 240 metres on.
    const bare: WorldCorridor = {
      ...place.corridor,
      covered: () => false,
      coveredBoxes: [],
      landUse: [],
      buildings: [],
      paths: [],
      streets: [],
    };
    const village = await lightScene('made-up', place.profile, bare, 'an-archive', 120);
    const [house] = village.houses;
    if (house === undefined) throw new Error('no frame places a house');
    const squares = lightSquares(
      { ...scene, houses: village.houses },
      planes(() => 0.4),
    );
    const nothing = blobCasters(1);
    const among = (items: readonly ScatterItem[]): boolean =>
      agreement(house, nothing, items, (ix, iz) =>
        squares.find((square) => square.ix === ix && square.iz === iz),
      ).houses;
    expect(among([])).toBe(false);
    const { scatter } = rideFrame({
      profile: place.profile,
      origin: place.origin,
      // Beside the house, which the scene was gathered from no nearer than 120 metres to.
      distance: 240,
      elapsed: 0,
      rung: REALISTIC_LADDER[0] as QualitySettings,
    });
    expect(among(scatter)).toBe(true);
  });

  it('writes a mark where each house a frame places stands, over a plant’s in the same two metres — #4845', () => {
    const [crown] = scene.crowns;
    if (crown === undefined) throw new Error('nothing is planted');
    const houses = [{ x: crown.x, z: crown.z, mark: 77 }];
    const [ix, iz] = [
      Math.floor(crown.x / LIGHT_SQUARE_METRES),
      Math.floor(crown.z / LIGHT_SQUARE_METRES),
    ];
    const marks = (each: LightScene): Uint8Array | undefined =>
      lightSquares(
        each,
        planes(() => 0.4),
      ).find((square) => square.ix === ix && square.iz === iz)?.planes.witness;
    const cell =
      Math.floor((crown.z - iz * LIGHT_SQUARE_METRES) / 2) * 32 +
      Math.floor((crown.x - ix * LIGHT_SQUARE_METRES) / 2);
    expect(marks({ ...scene, houses: [] })?.[cell]).toBe(1);
    expect(marks({ ...scene, houses })?.[cell]).toBe(77);
  });

  it('says whose data they are worked out from, and is an index the app reads', () => {
    const files = lightBlocks(
      lightSquares(
        scene,
        planes(() => 0.4),
      ),
    );
    const text = indexText(scene, 'bare', files, 'Blender 0', MADE_FROM);
    const said = JSON.parse(text) as Record<string, unknown>;
    expect(said.from).toEqual(MADE_FROM);
    expect(said.licence).toBe('ODbL-1.0');
    expect(said.notice).toBe(ODBL_NOTICE);
    expect(said.archiveIdentity).toBe('an-archive');
    const index = lightIndexOf(said);
    expect(index?.trees).toBe('bare');
    expect(index?.sun).toEqual({ x: scene.sun.x, y: scene.sun.y, z: scene.sun.z });
    expect(index?.blocks.map(({ digest }) => digest)).toEqual(
      files.map(({ sha256 }) => sha256.slice(0, 12)),
    );
    // One notice for either set: the one the credits open.
    const notice = licenceText();
    expect(notice.replace(/\s+/g, ' ')).toContain(ODBL_NOTICE);
    expect(notice).toContain(ODBL_LICENCE_URL);
    expect(notice).toContain('© OpenStreetMap contributors');
    expect(notice).toContain('https://www.openstreetmap.org/copyright');
    expect(notice).toContain('light:bake');
    expect(notice).toContain('<route>.leaf.json');
    expect(notice).toContain('<route>.bare.json');
  });
});
