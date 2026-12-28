// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where the realistic riders meet their road bike — #5037. Both committed
 * bodies on the committed bicycle, posed by the belt that draws them and
 * skinned by three as the GPU skins them, all the way round a stroke: every
 * vertex of the body against every triangle of the bicycle.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import { AERO_PEDAL_ACROSS_METRES } from './aero-bike';
import {
  bikeGap,
  bikeTriangles,
  committedBicycle,
  type BikePoint,
  type BikeTriangle,
} from './aero-bike-testing';
import { REALISTIC_RIDER_BODIES, REALISTIC_RIDER_MAP_NAMES } from './realistic-assets';
import * as renderer from './three-renderer';

type Belt = InstanceType<typeof renderer.RealisticRiderBelt>;
type Scene = Parameters<Belt['addBody']>[1];
const BODIES = ['male', 'female'] as const;
const STEPS = 12;
/** As far as a gap is measured: anything further apart is not touching. */
const REACH = 0.05;

let riders: Belt;
let shapes: Awaited<ReturnType<typeof committedBicycle>>['shapes'];

async function rider(file: string): Promise<Scene> {
  const path = fileURLToPath(new URL(`../../public/realistic/${file}`, import.meta.url));
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Uint8Array(readFileSync(path)))));
  vi.stubGlobal('ProgressEvent', Event);
  vi.stubGlobal('self', globalThis);
  const loaders = renderer.compressedRealisticLoaders({ has: () => false, get: () => null });
  try {
    return await loaders.model(`http://rider.test/${file}`);
  } finally {
    loaders.dispose();
    vi.unstubAllGlobals();
  }
}

beforeAll(async () => {
  const bicycle = await committedBicycle(renderer);
  ({ shapes } = bicycle);
  const maps = Object.fromEntries(
    REALISTIC_RIDER_MAP_NAMES.map((name) => [name, { isTexture: true, name }]),
  );
  riders = new renderer.RealisticRiderBelt(
    await rider(REALISTIC_RIDER_BODIES.male),
    bicycle,
    maps as never,
    { otherBodies: new Map() },
  );
  riders.addBody('female', await rider(REALISTIC_RIDER_BODIES.female));
});

/** One frame of `body` pedalling, in the bicycle's own frame. */
interface Posed {
  readonly points: readonly { readonly at: BikePoint; readonly bone: string }[];
  readonly knees: readonly BikePoint[];
  readonly bicycle: readonly BikeTriangle[];
}

function posed(body: (typeof BODIES)[number], step: number): Posed {
  const crank = (step / STEPS) * 2 * Math.PI;
  // Long enough for the body to be where this crank angle puts it.
  for (let frame = 0; frame < 6; frame += 1) {
    riders.place([
      {
        kind: 'rider',
        body,
        x: 0,
        y: 0,
        z: 0,
        headingX: 0,
        headingZ: 1,
        lean: 0,
        bodyLean: 0,
        pedalling: 1,
        crankAngle: crank,
        rideSeconds: step + frame / 30,
      },
    ]);
  }
  riders.group.updateMatrixWorld(true);
  const { parts, at } = riders.bicycleIn(0);
  const placed = parts.instanceMatrix.array;
  const stroke = parts.geometry.getAttribute('oylBicycleStroke');
  /** Out of the world: the bicycle's matrix is a turn and a move. */
  const inBicycle = (p: { x: number; y: number; z: number }): BikePoint => {
    const d = [
      p.x - (placed[at * 16 + 12] ?? 0),
      p.y - (placed[at * 16 + 13] ?? 0),
      p.z - (placed[at * 16 + 14] ?? 0),
    ];
    return [0, 1, 2].map((column) =>
      [0, 1, 2].reduce(
        (sum, row) => sum + (placed[at * 16 + column * 4 + row] ?? 0) * (d[row] ?? 0),
        0,
      ),
    ) as unknown as BikePoint;
  };
  const skinned = riders.bodiesOf(body)[0];
  if (skinned === undefined) throw new Error(`no ${body}`);
  const carried = skinned.geometry.getAttribute('skinIndex');
  const weights = skinned.geometry.getAttribute('skinWeight');
  const vertex = skinned.position.clone();
  const boneOf = (name: string): BikePoint => {
    const bone = skinned.skeleton.bones.find((each) => each.name === name);
    if (bone === undefined) throw new Error(`no ${name}`);
    return inBicycle(bone.getWorldPosition(vertex));
  };
  return {
    points: Array.from({ length: carried.count }, (_, each) => {
      let most = 0;
      let bone = -1;
      for (const slot of [0, 1, 2, 3]) {
        if (weights.getComponent(each, slot) <= most) continue;
        most = weights.getComponent(each, slot);
        bone = carried.getComponent(each, slot);
      }
      skinned.getVertexPosition(each, vertex).applyMatrix4(skinned.matrixWorld);
      return { at: inBicycle(vertex), bone: skinned.skeleton.bones[bone]?.name ?? '' };
    }),
    knees: ['lowerleg01L', 'lowerleg01R'].map(boneOf),
    bicycle: bikeTriangles(shapes, {
      steer: 0,
      wheel: 0,
      crank,
      pedals: [stroke.getX(at), stroke.getY(at)],
    }),
  };
}

/** The nearest any of `points` comes to `triangles`, up to {@link REACH}. */
function nearest(points: readonly BikePoint[], triangles: readonly BikeTriangle[]): number {
  expect(points.length).toBeGreaterThan(0);
  expect(triangles.length).toBeGreaterThan(0);
  const gap = bikeGap(triangles, REACH)();
  return Math.min(...points.map((point) => gap(point).metres));
}

describe.each(BODIES)('the %s rider on the road bike, all round a stroke — #5037', (body) => {
  let stroke: readonly Posed[];
  beforeAll(() => {
    stroke = Array.from({ length: STEPS }, (_, step) => posed(body, step));
  });
  const skin = (frame: Posed, bones: readonly string[]): readonly BikePoint[] =>
    frame.points.filter((each) => bones.includes(each.bone)).map((each) => each.at);

  it('has each foot on its own pedal', () => {
    for (const [step, frame] of stroke.entries()) {
      for (const [bone, part] of [
        ['footL', 'pedalL'],
        ['footR', 'pedalR'],
      ] as const) {
        const pedal = frame.bicycle.filter((each) => each.part === part);
        expect(
          nearest(skin(frame, [bone]), pedal),
          `${bone} at ${String(step)}/${String(STEPS)}`,
        ).toBeLessThan(0.006);
      }
    }
  });

  it('has each shoe over the middle of its pedal, which is further out than the stylised one’s', () => {
    // Its forefoot is 107 mm wide, wider than a road shoe, so the arm's
    // end is inside its inner edge, as the bicycle before #5037's was: the
    // shoe and not the bicycle is what would change that.
    const ends = (points: readonly BikePoint[]): readonly [number, number] => {
      const across = points.map(([x]) => x);
      return [Math.min(...across), Math.max(...across)];
    };
    for (const frame of stroke) {
      for (const [bone, part] of [
        ['footL', 'pedalL'],
        ['footR', 'pedalR'],
      ] as const) {
        const pedal = frame.bicycle
          .filter((each) => each.part === part)
          .flatMap((each) => each.corners);
        const along = pedal.map(([, , z]) => z);
        const shoe = skin(frame, [bone]).filter(
          ([, , z]) => z > Math.min(...along) && z < Math.max(...along),
        );
        const [inner, outer] = ends(shoe);
        expect(Math.abs((inner + outer) / 2) - AERO_PEDAL_ACROSS_METRES, bone).toBeGreaterThan(
          -0.006,
        );
        expect(Math.abs((inner + outer) / 2) - AERO_PEDAL_ACROSS_METRES, bone).toBeLessThan(0.006);
      }
    }
  });

  it('holds the hoods with both hands and sits on the saddle', () => {
    for (const frame of stroke) {
      const bars = frame.bicycle.filter((each) => each.part === 'steer');
      for (const hand of ['wristL', 'wristR']) {
        expect(nearest(skin(frame, [hand]), bars), hand).toBeLessThan(0.002);
      }
      const saddle = frame.bicycle.filter(
        (each) =>
          each.part === 'frame' && each.corners.every(([, y, z]) => y > 0.88 && z < 0 && z > -0.45),
      );
      expect(nearest(skin(frame, ['pelvisL', 'pelvisR', 'spine05']), saddle)).toBeLessThan(0.004);
    }
  });

  it('keeps each knee clear of the top tube, and of everything else but the cranks', () => {
    let least = Infinity;
    for (const frame of stroke) {
      const still = frame.bicycle.filter((each) => each.part !== 'crank');
      const gap = bikeGap(still, REACH)();
      for (const knee of frame.knees) {
        const round = frame.points.filter(
          ({ at, bone }) =>
            /^(upper|lower)leg/.test(bone) &&
            Math.hypot(...at.map((value, axis) => value - (knee[axis] ?? 0))) < 0.12,
        );
        expect(round.length).toBeGreaterThan(20);
        for (const { at } of round) least = Math.min(least, gap(at).metres);
      }
    }
    // 14 mm at the least, his inner thigh as the other foot passes the top.
    expect(least).toBeGreaterThan(0.01);
  });
});
