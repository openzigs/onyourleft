// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: S5, the near-road models composed along the
 * Central Park stretch.
 *
 * - **Lamp posts**: Poly Haven's `street_lamp_01` (CC0-1.0), the file the
 *   realistic world already ships (`public/realistic/street_lamp_01.glb`) for
 *   a village street, stood along the drive.
 * - **Benches**: Poly Haven's `painted_wooden_bench` (CC0-1.0, by Kirill
 *   Sannikov), the one NEW asset of the spike, fetched by
 *   `tools/spike-4618/fetch-models.sh` and never committed; unprocessed, so
 *   its bytes and its texture memory are an upper bound.
 *
 * Each model is one `InstancedMesh` a part, holding only the instances near
 * the rider, so a frame's triangles do not grow with the length of the route.
 */

import type { RouteProfile } from '@onyourleft/domain';
import { InstancedMesh, Matrix4, type Mesh, Quaternion, type Scene, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { drawnRoadFrame, type CorridorOrigin } from '../../src/game/terrain';

interface Placed {
  readonly along: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Yaw that turns the model's +Z toward the road. */
  readonly yaw: number;
}

/** How many of one model a frame draws: those from 40 m behind the rider to 180 m ahead. */
const MOST = 20;
const BEHIND_METRES = 40;
const AHEAD_METRES = 180;

function placedAlong(
  profile: RouteProfile,
  origin: CorridorOrigin,
  groundAt: (x: number, z: number) => number,
  from: number,
  to: number,
  spacing: number,
  lateral: (index: number) => number,
): Placed[] {
  const placed: Placed[] = [];
  let index = 0;
  for (let along = from; along <= to; along += spacing) {
    index += 1;
    const frame = drawnRoadFrame(profile, origin, Math.max(0, along));
    if (frame === undefined) continue;
    const off = lateral(index);
    const x = frame.x + frame.normalX * off;
    const z = frame.z + frame.normalZ * off;
    const y = groundAt(x, z);
    if (!Number.isFinite(y)) continue;
    const toward = -Math.sign(off);
    placed.push({
      along,
      x,
      y,
      z,
      yaw: Math.atan2(frame.normalX * toward, frame.normalZ * toward),
    });
  }
  return placed;
}

/** Where the lamp posts and the benches stand, by eye: lamps both sides, staggered; a bench every 55 m. */
export function composedFurniture(
  profile: RouteProfile,
  origin: CorridorOrigin,
  groundAt: (x: number, z: number) => number,
): { readonly lamps: readonly Placed[]; readonly benches: readonly Placed[] } {
  return {
    lamps: placedAlong(profile, origin, groundAt, 10, 2460, 24, (index) =>
      index % 2 === 0 ? 4.7 : -4.7,
    ),
    // The bench's seat is on the model's −Z side, so it is turned half round to face the road.
    benches: placedAlong(profile, origin, groundAt, 32, 2460, 55, (index) =>
      index % 3 === 0 ? -5.4 : 5.4,
    ).map((each) => ({ ...each, yaw: each.yaw + Math.PI })),
  };
}

export interface SpikeModels {
  /** Move the instances to the placements near `distance`. */
  update(distance: number): void;
  readonly placed: number;
}

async function instancesOf(scene: Scene, url: string, scale: number): Promise<InstancedMesh[]> {
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const made: InstancedMesh[] = [];
  gltf.scene.traverse((node) => {
    const mesh = node as Partial<Mesh>;
    if (mesh.isMesh !== true || mesh.geometry === undefined || mesh.material === undefined) return;
    const geometry = mesh.geometry
      .clone()
      .applyMatrix4(node.matrixWorld)
      .scale(scale, scale, scale);
    const instanced = new InstancedMesh(geometry, mesh.material, MOST);
    instanced.count = 0;
    instanced.frustumCulled = false;
    scene.add(instanced);
    made.push(instanced);
  });
  return made;
}

export async function loadSpikeModels(
  scene: Scene,
  furniture: ReturnType<typeof composedFurniture>,
): Promise<SpikeModels> {
  const [lamps, benches] = await Promise.all([
    instancesOf(scene, '/realistic/street_lamp_01.glb', 1),
    instancesOf(scene, '/spike-4618/models/painted_wooden_bench_1k.gltf', 1.45),
  ]);
  const matrix = new Matrix4();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const one = new Vector3(1, 1, 1);
  let last = Number.NaN;
  const fill = (meshes: readonly InstancedMesh[], placed: readonly Placed[], at: number): void => {
    const near = placed
      .filter((each) => each.along > at - BEHIND_METRES && each.along < at + AHEAD_METRES)
      .slice(0, MOST);
    for (const mesh of meshes) {
      near.forEach((each, index) => {
        turn.setFromAxisAngle(up, each.yaw);
        matrix.compose(new Vector3(each.x, each.y, each.z), turn, one);
        mesh.setMatrixAt(index, matrix);
      });
      mesh.count = near.length;
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
  return {
    placed: furniture.lamps.length + furniture.benches.length,
    update(distance) {
      // Refilled every 10 m of road, not every frame.
      const at = Math.floor(distance / 10) * 10;
      if (at === last) return;
      last = at;
      fill(lamps, furniture.lamps, at);
      fill(benches, furniture.benches, at);
    },
  };
}
