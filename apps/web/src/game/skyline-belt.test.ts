// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`SkylineBelt` — #4643: the town in the distance as the
 * GPU is handed it. What is chosen and written is `skyline.test.ts`'; that it
 * keeps to the structures' own term is held in `realistic-textures.test.ts`,
 * through the drawing a view builds.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { footprintPlans } from './footprint-buildings';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import { PHOTOGRAPHIC_STRUCTURE_SURFACES } from './realistic-assets';
import {
  MAPPED_BUILDING_TRIANGLES,
  MAPPED_CHUNK_METRES,
  REALISTIC_SKYLINE_DRAW_CALLS,
  REALISTIC_SKYLINE_TRIANGLES,
} from './realistic-budget';
import { SKYLINE_HANDOVER_METRES } from './skyline';
import { drawnRoadPosition } from './terrain';
import { skylineFixture } from './testing/urban-fixtures';
import { breathesTheAir, HorizonRing, MappedBuildingBelt, SkylineBelt } from './three-renderer';

function aTexture(): never {
  return { image: { width: 512, height: 512 }, dispose: () => undefined } as never;
}
const textures = new Map(
  PHOTOGRAPHIC_STRUCTURE_SURFACES.map((surface) => [
    surface,
    { colour: aTexture(), normal: aTexture() },
  ]),
);

const city = skylineFixture();
const buildings = mappedBuildingsOf(
  footprintPlans(city.corridor, landClassMask(city.corridor), city.profile, city.origin).plans,
);
const at = (along: number) => drawnRoadPosition(city.profile, city.origin, along);
const room = REALISTIC_SKYLINE_TRIANGLES;

const made: { dispose(): void }[] = [];
function kept<Made extends { dispose(): void }>(each: Made): Made {
  made.push(each);
  return each;
}
afterEach(() => {
  for (const each of made.splice(0)) each.dispose();
});

/** The mapped buildings' belt refilled for a rider at `along`, and the skyline drawn past it. */
function seenFrom(along: number): {
  belt: MappedBuildingBelt;
  skyline: SkylineBelt;
} {
  const belt = kept(new MappedBuildingBelt(buildings, textures));
  const skyline = kept(new SkylineBelt());
  const { x, z } = at(along);
  belt.refill(x, z, MAPPED_BUILDING_TRIANGLES, Math.floor(along / MAPPED_CHUNK_METRES));
  skyline.update(belt, x, z, room);
  return { belt, skyline };
}

/** The places of the buildings a skyline draws, and whether each is marked as the belt's own too. */
function places(skyline: SkylineBelt): Map<string, boolean> {
  const place = skyline.mesh.geometry.getAttribute('oylSkyPlace');
  const found = new Map<string, boolean>();
  for (let vertex = 0; vertex < skyline.triangles * 3; vertex += 1) {
    found.set(
      `${String(place.getX(vertex))},${String(place.getZ(vertex))}`,
      place.getW(vertex) < 0,
    );
  }
  return found;
}

describe('the town in the distance as it is drawn — #4643', () => {
  it('is one mesh, so one draw call, whatever it draws', () => {
    const { skyline } = seenFrom(900);
    // Any object of three's holds others: the seam admits one importer of it.
    const scene = new HorizonRing().mesh;
    skyline.addTo(scene as unknown as Parameters<SkylineBelt['addTo']>[0]);
    expect(scene.children).toHaveLength(REALISTIC_SKYLINE_DRAW_CALLS);
    expect(Array.isArray(skyline.mesh.material)).toBe(false);
    expect(skyline.triangles).toBeGreaterThan(1_000);
    expect(skyline.mesh.geometry.drawRange.count).toBe(skyline.triangles * 3);
  });

  it('is hidden, in the scene for its program to be compiled, until there is a town to draw', () => {
    const skyline = kept(new SkylineBelt());
    expect(skyline.mesh.visible).toBe(false);
    expect(skyline.triangles).toBe(0);
    const belt = kept(new MappedBuildingBelt(mappedBuildingsOf([]), textures));
    skyline.update(belt, 0, 0, room);
    expect(skyline.mesh.visible).toBe(false);
  });

  it('lies over the hills and under nothing: after the sky, the ring and the world', () => {
    const { skyline, belt } = seenFrom(900);
    const ring = new HorizonRing();
    ring.setDrawnAfterSky(true);
    expect(skyline.mesh.renderOrder).toBeGreaterThan(ring.mesh.renderOrder);
    expect(skyline.mesh.renderOrder).toBeGreaterThan(belt.mesh.renderOrder);
    const material = skyline.mesh.material as Exclude<
      typeof skyline.mesh.material,
      readonly unknown[]
    >;
    // In the opaque list, tested against the world's depth and writing none.
    expect(material.transparent).toBe(false);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(breathesTheAir(material)).toBe(true);
  });

  it('marks exactly the buildings the mapped buildings’ belt draws, so each is handed over', () => {
    const { skyline, belt } = seenFrom(1_050);
    const eye = at(1_050);
    const own = new Set(
      belt.drawnPlans().flatMap((index) => {
        const centroid = buildings.plans[index]?.centroid;
        return centroid === undefined
          ? []
          : [`${String(Math.fround(centroid.x))},${String(Math.fround(centroid.z))}`];
      }),
    );
    const drawn = places(skyline);
    const marked = [...drawn].filter(([, whole]) => whole).map(([place]) => place);
    expect(marked.length).toBeGreaterThan(0);
    for (const [place, whole] of drawn) expect(whole, place).toBe(own.has(place));
    // And every one the belt draws at the far end of its reach is there to be handed over to.
    const handed = belt.drawnPlans().filter((index) => {
      const { x, z } = buildings.plans[index]?.centroid ?? eye;
      return Math.hypot(x - eye.x, z - eye.z) > SKYLINE_HANDOVER_METRES[0];
    });
    expect(handed.length).toBeGreaterThan(0);
    for (const index of handed) {
      const { x, z } = buildings.plans[index]?.centroid ?? eye;
      expect(drawn.get(`${String(Math.fround(x))},${String(Math.fround(z))}`)).toBe(true);
    }
  });

  it('is chosen again every stride, and at once where the belt draws other buildings or the frame has less room', () => {
    const { skyline, belt } = seenFrom(1_050);
    const { x, z } = at(1_050);
    const version = (): number =>
      (skyline.mesh.geometry.getAttribute('position') as unknown as { version: number }).version;
    const chosen = version();
    skyline.update(belt, x, z + 5, room);
    expect(version()).toBe(chosen);
    skyline.update(belt, x, z + 25, room);
    expect(version()).toBe(chosen + 1);
    belt.refill(x, z + 25, MAPPED_BUILDING_TRIANGLES, 1);
    skyline.update(belt, x, z + 26, room);
    expect(version()).toBe(chosen + 2);
    const less = skyline.triangles - 100;
    skyline.update(belt, x, z + 27, less);
    expect(version()).toBe(chosen + 3);
    expect(skyline.triangles).toBeLessThanOrEqual(less);
  });
});
