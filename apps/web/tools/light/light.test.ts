// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `light:bake` without Blender — #4641: what it is asked, what it gathers from
 * a made-up route, how Blender's planes become a ride's files, and what the
 * files say of their licence. That Blender's own light is the same on a second
 * run is `light:bake -- <route> --check`, run by hand.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { neighbourhoodFixture } from '../../src/game/footprint-fixtures-testing';
import {
  LIGHT_AIR_HEIGHTS_METRES,
  LIGHT_BOUNCE_FULL,
  LIGHT_PLANES,
  LIGHT_SQUARE_METRES,
  readStoredBlock,
} from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { agreement, LIGHT_NEAR_METRES } from '../../src/game/stored-light';
import { blobCasters } from '../../src/game/ground-blob';
import { ODBL_NOTICE } from '../../src/map/basemap';

import {
  FLOOR_LIGHT_OPEN,
  LIGHT_REACH_METRES,
  lightPlanes,
  squaresOf,
  type Baked,
  type Raster,
} from './bake';
import { indexText, licenceText, lightAsked } from './main';
import { loadShapes, withoutPictures } from './models';
import { lightBlocks, lightFade, lightSquares, meanOver } from './pack';
import { lightScene, near, type LightScene } from './scene';

describe('what the command is asked', () => {
  it('takes any route by its file’s name, and no other argument is a route', () => {
    expect(lightAsked(['some-loop'])).toEqual({
      route: 'some-loop',
      metres: undefined,
      threads: 4,
      check: false,
    });
    expect(lightAsked(['a-climb', '--metres', '600', '--threads', '2', '--check'])).toEqual({
      route: 'a-climb',
      metres: 600,
      threads: 2,
      check: true,
    });
  });

  it.each([
    [[]],
    [['../elsewhere']],
    [['one', 'two']],
    [['one', '--metres', '0']],
    [['one', '--metres', 'far']],
    [['one', '--threads', '1.5']],
    [['one', '--quality', 'high']],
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
      expect(Math.abs((scene.land.at(crown.x, crown.z)?.height ?? NaN) - crown.y)).toBeLessThan(1);
    }
    expect(beside).toBeGreaterThan(3);
    expect(near({ x: LIGHT_NEAR_METRES[1], z: 0 }, { x: 0, z: 0 })).toBe(true);
    expect(near({ x: LIGHT_NEAR_METRES[1] + 1, z: 0 }, { x: 0, z: 0 })).toBe(false);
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
    const share = agreement(first, plants, (ix, iz) =>
      blocks.get(`${String(Math.floor(ix / 8))},${String(Math.floor(iz / 8))}`)?.at(ix, iz),
    );
    expect(share).toBe(1);
  });

  it('says whose data they are worked out from, and is an index the app reads', () => {
    const files = lightBlocks(
      lightSquares(
        scene,
        planes(() => 0.4),
      ),
    );
    const text = indexText(scene, files, 'Blender 0');
    const said = JSON.parse(text) as Record<string, unknown>;
    expect(said.licence).toBe('ODbL-1.0');
    expect(said.notice).toBe(ODBL_NOTICE);
    expect(said.archiveIdentity).toBe('an-archive');
    const index = lightIndexOf(said);
    expect(index?.sun).toEqual({ x: scene.sun.x, y: scene.sun.y, z: scene.sun.z });
    expect(index?.blocks.map(({ digest }) => digest)).toEqual(
      files.map(({ sha256 }) => sha256.slice(0, 12)),
    );
    const notice = licenceText('made-up');
    expect(notice).toContain('© OpenStreetMap contributors');
    expect(notice).toContain('Open Database License 1.0');
    expect(notice).toContain('light:bake');
  });
});
