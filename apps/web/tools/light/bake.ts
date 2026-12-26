// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A scene's light, worked out by Blender** — #4641: hands `scene.ts`' scene
 * to `blender/bake_light.py` and reads the planes back.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIGHT_AIR_HEIGHTS_METRES,
  LIGHT_COVER_HEIGHTS_METRES,
  LIGHT_SQUARE_METRES,
  type LightTrees,
} from '../../src/game/light-file';
import {
  boxPlacement,
  CROWN_LUMPS,
  crownPlacement,
  SHADE_PLACEMENT_FLOATS,
} from '../../src/game/shade-window';
import { PINNED_BLENDER } from '../realistic/sources';

import type { LightScene } from './scene';

const BLENDER_FROM_ENV = process.env.BLENDER;
export const BLENDER =
  BLENDER_FROM_ENV !== undefined && BLENDER_FROM_ENV !== ''
    ? BLENDER_FROM_ENV
    : '/Applications/Blender.app/Contents/MacOS/Blender';
const SCRIPT = fileURLToPath(new URL('./blender/bake_light.py', import.meta.url));

/** Light is worked out this far from the road's middle, metres, and is faded to none by there. */
export const LIGHT_REACH_METRES = 160;

/** The ground sheet's grid, metres. */
const GROUND_STEP_METRES = 4;

/** How wide the sun is taken to be, degrees: half a degree in the sky, and softened as a picture is. */
const SUN_ACROSS_DEGREES = 2;

/** Which part of the scene a plane is lit by and what throws shade in it. */
export interface LightPlane {
  readonly name: string;
  readonly texelMetres: number;
  readonly height: number;
  readonly down: boolean;
  readonly plants: boolean;
  readonly walls: boolean;
  /** The sun's strength, scaled so that open level ground receives this much; likewise the sky's. */
  readonly sun: number;
  readonly sky: number;
  readonly pass: 'DIRECT' | 'INDIRECT';
  readonly samples: number;
}

const SUN_ALONE = { sun: 1, sky: 0, pass: 'DIRECT', plants: true, walls: true } as const;
const SKY_ALONE = { sun: 0, sky: 1, pass: 'DIRECT' } as const;

/** The planes worked out. The shares of sun and sky are the clear day's own, from its `SunStyle`. */
export function lightPlanes(sun: LightScene['sun']): readonly LightPlane[] {
  const level = sun.direct * sun.y;
  const share = { sun: level / (level + sun.ambient), sky: sun.ambient / (level + sun.ambient) };
  const low = { height: 0.1, down: false } as const;
  return [
    { name: 'ground-sun', texelMetres: 0.5, samples: 16, ...low, ...SUN_ALONE },
    {
      name: 'canopy',
      texelMetres: 2,
      samples: 64,
      ...low,
      ...SKY_ALONE,
      plants: true,
      walls: false,
    },
    {
      name: 'walls',
      texelMetres: 2,
      samples: 64,
      ...low,
      ...SKY_ALONE,
      plants: false,
      walls: true,
    },
    {
      name: 'bounce',
      texelMetres: 2,
      samples: 96,
      ...low,
      ...share,
      pass: 'INDIRECT',
      plants: true,
      walls: true,
    },
    ...LIGHT_AIR_HEIGHTS_METRES.map((height) => ({
      name: `air-sun-${String(height)}`,
      texelMetres: 4,
      samples: 32,
      height,
      down: false,
      ...SUN_ALONE,
    })),
    ...LIGHT_COVER_HEIGHTS_METRES.map((height, at) => ({
      name: at === 0 ? 'air-cover-low' : 'air-cover-high',
      texelMetres: 4,
      samples: 64,
      height,
      down: false,
      ...SKY_ALONE,
      plants: true,
      walls: true,
    })),
    {
      name: 'air-floor',
      texelMetres: 4,
      samples: 64,
      height: 2,
      down: true,
      ...share,
      pass: 'INDIRECT',
      plants: true,
      walls: true,
    },
  ];
}

/**
 * How much of the light on it each kind of surface gives back. Grey, because
 * a file carries how MUCH bounces and the shader its colour: near enough the
 * mean of the app's own leaf, twig (`bare-trees.ts` §`BARE_LOOKS`), wall and
 * grass pictures.
 */
const ALBEDO = { leaf: 0.12, twig: 0.18, wall: 0.4, ground: 0.18 } as const;

/** What a surface facing down over an open field in the sun and the sky receives of them: the field's own share. */
export const FLOOR_LIGHT_OPEN = ALBEDO.ground;

/** The squares light is worked out for, in a fixed order: those that come within the reach of the road. */
export function squaresOf(scene: LightScene): readonly (readonly [number, number])[] {
  const held = new Map<string, readonly [number, number]>();
  const reach = Math.ceil(LIGHT_REACH_METRES / LIGHT_SQUARE_METRES);
  for (const { x, z } of scene.land.road) {
    const at = [Math.floor(x / LIGHT_SQUARE_METRES), Math.floor(z / LIGHT_SQUARE_METRES)] as const;
    for (let ix = at[0] - reach; ix <= at[0] + reach; ix += 1) {
      for (let iz = at[1] - reach; iz <= at[1] + reach; iz += 1) {
        const across = Math.max(
          ix * LIGHT_SQUARE_METRES - x,
          0,
          x - (ix + 1) * LIGHT_SQUARE_METRES,
        );
        const along = Math.max(iz * LIGHT_SQUARE_METRES - z, 0, z - (iz + 1) * LIGHT_SQUARE_METRES);
        if (Math.hypot(across, along) >= LIGHT_REACH_METRES) continue;
        held.set(`${String(ix)},${String(iz)}`, [ix, iz]);
      }
    }
  }
  return [...held.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** A plane as a raster over the whole route, `NaN` where no light was worked out. */
export interface Raster {
  readonly texelMetres: number;
  /** The first texel's corner, metres. */
  readonly left: number;
  readonly near: number;
  readonly wide: number;
  readonly deep: number;
  readonly values: Float32Array;
}

/** The planes of a scene, by name. */
export type Baked = ReadonlyMap<string, Raster>;

const placements = (
  casters: readonly Parameters<typeof crownPlacement>[0][],
  place: typeof crownPlacement,
): number[][] => {
  const into = new Float64Array(SHADE_PLACEMENT_FLOATS);
  return casters.map((caster) => {
    place(caster, into);
    return Array.from(into);
  });
};

/** What Blender answers to `--version`, refused if it is not the pinned one. */
export function blenderVersion(blender = BLENDER): string {
  const run = spawnSync(blender, ['--version'], { encoding: 'utf8' });
  const version = run.stdout?.split('\n')[0]?.trim();
  if (run.status !== 0 || version !== PINNED_BLENDER) {
    throw new Error(`light: this needs ${PINNED_BLENDER}, and found ${version ?? 'none'}`);
  }
  return version;
}

/** How much of the light on it each crown of `scene` stops, 0 to 1, with its `trees` in leaf or bare. */
export function crownsStop(scene: LightScene, trees: LightTrees): readonly number[] {
  return scene.crowns.map(({ bare }) => (trees === 'bare' ? bare : 1));
}

/**
 * Works out `scene`'s light under its `trees` in `work`, a directory of its
 * own, on `threads` cores at low priority. `blender` is the program that does
 * it: a test hands in one of its own, which reads and writes the same files.
 */
export function bakeLight(
  scene: LightScene,
  trees: LightTrees,
  work: string,
  threads: number,
  blender: string = BLENDER,
): Baked {
  mkdirSync(work, { recursive: true });
  const squares = squaresOf(scene);
  const side = LIGHT_SQUARE_METRES / GROUND_STEP_METRES + 1;
  const ground = new Float32Array(squares.length * side * side);
  let at = 0;
  for (const [ix, iz] of squares) {
    for (let row = 0; row < side; row += 1) {
      for (let column = 0; column < side; column += 1) {
        const place = scene.land.at(
          ix * LIGHT_SQUARE_METRES + column * GROUND_STEP_METRES,
          iz * LIGHT_SQUARE_METRES + row * GROUND_STEP_METRES,
        );
        if (place === undefined) throw new Error('light: a square is past the land that is drawn');
        ground[at] = place.height;
        at += 1;
      }
    }
  }
  writeFileSync(join(work, 'ground.f32'), new Uint8Array(ground.buffer));
  writeFileSync(
    join(work, 'scene.json'),
    JSON.stringify({
      squareMetres: LIGHT_SQUARE_METRES,
      groundStepMetres: GROUND_STEP_METRES,
      squares,
      sun: [scene.sun.x, scene.sun.y, scene.sun.z],
      sunAcrossDegrees: SUN_ACROSS_DEGREES,
      albedo: ALBEDO,
      threads,
      crownLumps: CROWN_LUMPS,
      crowns: placements(
        scene.crowns.map((crown) => ({
          ...crown,
          yaw: 0,
          halfAcross: crown.across,
          halfAlong: crown.across,
          centreAlong: 0,
          round: true,
        })) as never,
        crownPlacement,
      ),
      crownsStop: crownsStop(scene, trees),
      boxes: placements(
        scene.boxes.map((box) => ({ ...box, round: false })) as never,
        boxPlacement,
      ),
      prisms: scene.prisms,
      // The lamp's strength is what level ground receives of it: over pi, and by the sun's height.
      planes: lightPlanes(scene.sun).map((plane) => ({
        ...plane,
        sun: (plane.sun * Math.PI) / scene.sun.y,
      })),
    }),
  );
  const run = spawnSync(
    'nice',
    [
      '-n',
      '15',
      blender,
      '-b',
      '--factory-startup',
      '--python-exit-code',
      '1',
      '--python',
      SCRIPT,
      '--',
      work,
    ],
    { encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  if (run.status !== 0) throw new Error(`light: Blender failed\n${run.stdout}\n${run.stderr}`);
  const shape = JSON.parse(readFileSync(join(work, 'baked.json'), 'utf8')) as {
    left: number;
    near: number;
    wide: number;
    deep: number;
  };
  return new Map(
    lightPlanes(scene.sun).map((plane) => {
      const bytes = readFileSync(join(work, `${plane.name}.f32`));
      const per = LIGHT_SQUARE_METRES / plane.texelMetres;
      return [
        plane.name,
        {
          texelMetres: plane.texelMetres,
          left: shape.left * LIGHT_SQUARE_METRES,
          near: shape.near * LIGHT_SQUARE_METRES,
          wide: shape.wide * per,
          deep: shape.deep * per,
          values: new Float32Array(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
          ),
        },
      ];
    }),
  );
}
