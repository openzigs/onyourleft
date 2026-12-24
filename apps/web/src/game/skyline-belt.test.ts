// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`SkylineBelt` — #4643: the town in the distance as the
 * GPU is handed it. What is chosen and written is `skyline.test.ts`'; that it
 * keeps to the structures' own term is held in `realistic-textures.test.ts`,
 * through the drawing a view builds.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { footprintPlans, type FootprintPlan } from './footprint-buildings';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import { PHOTOGRAPHIC_STRUCTURE_SURFACES } from './realistic-assets';
import {
  MAPPED_BUILDING_TRIANGLES,
  MAPPED_CHUNK_METRES,
  REALISTIC_SKYLINE_DRAW_CALLS,
  REALISTIC_SKYLINE_TRIANGLES,
  REALISTIC_STRUCTURE_ITEMS,
} from './realistic-budget';
import {
  SKYLINE_FACTS_A_FRAME,
  SKYLINE_HANDOVER_METRES,
  SKYLINE_LEAVES_METRES,
  skylineCover,
  SkylineShapes,
} from './skyline';
import { drawnRoadPosition } from './terrain';
import { cityCentreFixture, skylineFixture } from './testing/urban-fixtures';
import {
  breathesTheAir,
  breathesTheFarAir,
  HorizonRing,
  MappedBuildingBelt,
  refillMappedBuildings,
  SkylineBelt,
} from './three-renderer';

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

describe('nothing pops where the belt is refilled — #4643', () => {
  /** What is seen of one building in one frame: the shape's cover, and whether the belt draws it. */
  interface Seen {
    readonly cover: number;
    readonly own: boolean;
  }
  const NOTHING: Seen = { cover: 0, own: false };

  /** As `skyline.test.ts`' `GENTLE`: the most a cover may change over a metre ridden. */
  const GENTLE = 0.17;

  // Into a city from the country, and through the thick of one, where the
  // reach is short and the belt has no room for most of what is near.
  it.each([
    { name: 'into a city', town: skylineFixture(), from: 1_080, to: 1_560 },
    { name: 'through a city centre', town: cityCentreFixture(), from: 560, to: 920 },
  ])(
    'as a rider rides $name, refill after refill of the product’s own belt',
    ({ town, from, to }) => {
      const buildings = mappedBuildingsOf(
        footprintPlans(town.corridor, landClassMask(town.corridor), town.profile, town.origin)
          .plans,
      );
      const at = (along: number) => drawnRoadPosition(town.profile, town.origin, along);
      const belt = kept(new MappedBuildingBelt(buildings, textures));
      const shapes = new SkylineShapes(() => [1, 1, 1]);
      let refill = -1;
      let before: Map<string, Seen> | undefined;
      let takenUp = 0;
      let letGo = 0;
      let gentlest = 0;
      const steps: string[] = [];
      for (let along = from; along < to; along += 1) {
        const { x, z } = at(along);
        const ahead = new Float32Array(
          Array.from({ length: 17 }, (_, step) => at(along + step * 25)).flatMap((on) => [
            on.x,
            on.z,
          ]),
        );
        const chunk = Math.floor(along / MAPPED_CHUNK_METRES);
        refillMappedBuildings(
          belt,
          { buildings, chunk, x, z, ahead },
          [],
          0,
          REALISTIC_STRUCTURE_ITEMS,
        );
        const own = new Set(belt.drawnPlans());
        if (belt.refills !== refill || shapes.due(buildings, x, z)) {
          refill = belt.refills;
          shapes.choose(buildings, own, x, z, MAPPED_BUILDING_TRIANGLES - belt.stats.triangles);
        }
        shapes.ride(x, z);
        const now = new Map<string, Seen>();
        const drawn = new Set<string>();
        for (const index of own) {
          const { centroid } = buildings.plans[index] as (typeof buildings.plans)[number];
          const place = `${String(Math.fround(centroid.x))},${String(Math.fround(centroid.z))}`;
          drawn.add(place);
          now.set(place, { cover: 0, own: true });
        }
        let last = -1;
        for (let vertex = 0; vertex < shapes.vertices; vertex += 3) {
          // Once a building: its triangles are written one after another.
          if (
            last >= 0 &&
            shapes.place[vertex * 4] === shapes.place[last * 4] &&
            shapes.place[vertex * 4 + 2] === shapes.place[last * 4 + 2]
          ) {
            continue;
          }
          last = vertex;
          const [px, , pz, tallness] = shapes.place.subarray(
            vertex * 4,
            vertex * 4 + 4,
          ) as unknown as [number, number, number, number];
          const place = `${String(px)},${String(pz)}`;
          now.set(place, {
            cover: skylineCover(
              Math.hypot(px - x, pz - z),
              Math.abs(tallness),
              shapes.reach,
              shapes.furthest,
              tallness < 0,
              shapes.ridden - (shapes.seed[vertex * 2 + 1] as number),
            ),
            own: drawn.has(place),
          });
        }
        for (const place of new Set([...(before?.keys() ?? []), ...now.keys()])) {
          if (before === undefined) break;
          const was = before.get(place) ?? NOTHING;
          const is = now.get(place) ?? NOTHING;
          const step = Math.abs(is.cover - was.cover);
          const label = `${place} at ${String(along)} m`;
          const [px, pz] = place.split(',').map(Number) as [number, number];
          if (was.own && !is.own) {
            // The belt let it go in this frame, so its shape is there in this
            // frame: whole, wherever a shape is ever drawn.
            if (Math.hypot(px - x, pz - z) < SKYLINE_LEAVES_METRES[0]) continue;
            letGo += 1;
            if (is.cover <= 1 - GENTLE) steps.push(label);
          } else {
            if (is.own && !was.own && was.cover > 0.5) takenUp += 1;
            gentlest = Math.max(gentlest, step);
            if (step >= GENTLE) steps.push(label);
          }
        }
        before = now;
      }
      expect(steps).toEqual([]);
      // Not vacuous: buildings whose shape stood there were taken up, and some let go.
      expect(takenUp).toBeGreaterThan(5);
      expect(letGo).toBeGreaterThan(5);
      expect(gentlest).toBeGreaterThan(0.01);
    },
  );
});

describe('the air both forms of a building stand in — #4643', () => {
  it('is the land’s, over the belt’s own walls, models and wraps and over the shapes past them', () => {
    const { belt, skyline } = seenFrom(1_050);
    const worn = [belt.mesh, belt.modelMesh, belt.kitMesh, skyline.mesh].flatMap(
      (mesh) => mesh.material,
    );
    expect(worn.length).toBeGreaterThan(3);
    for (const material of worn) {
      expect(breathesTheAir(material)).toBe(true);
      expect(breathesTheFarAir(material)).toBe(true);
    }
  });

  it('is that and nothing more over a shape: no cap of its own on the fog, and no mist', () => {
    // The first form of this lifted the fog off a far shape whatever the
    // weather, so in a round's rain a town was clear at 400 m and gone at 290.
    const material = kept(new SkylineBelt()).mesh.material as unknown as {
      onBeforeCompile: (shader: unknown, renderer: unknown) => void;
    };
    const shader = {
      uniforms: {},
      vertexShader:
        '#include <common>\n#include <begin_vertex>\n#include <fog_pars_vertex>\n#include <fog_vertex>',
      fragmentShader:
        '#include <common>\n#include <color_fragment>\n#include <fog_pars_fragment>\n#include <fog_fragment>',
    };
    material.onBeforeCompile(shader, undefined);
    const fog = shader.fragmentShader;
    expect(fog.match(/fogFactor =/g)).toHaveLength(2);
    expect(fog).toMatch(
      /#ifdef OYL_FAR_AIR\s+oylDensity \*= oylFarAir\(vFogDepth, oylFarAirEase\);/,
    );
    expect(fog.match(/oylFogColour, (.*)\);/g)).toEqual(['oylFogColour, fogFactor);']);
    expect(shader.uniforms).toHaveProperty('oylFarAirEase');
  });
});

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

  it('is hidden while a city of thousands is still being read, and drawn in the frame after', () => {
    const count = 2 * SKYLINE_FACTS_A_FRAME;
    const thousands = {
      ...buildings,
      plans: Array.from(
        { length: count },
        (_, index) => buildings.plans[index % buildings.plans.length] as FootprintPlan,
      ),
    };
    const belt = kept(new MappedBuildingBelt(thousands, textures));
    const skyline = kept(new SkylineBelt());
    const { x, z } = at(900);
    skyline.update(belt, x, z, room);
    expect(skyline.mesh.visible).toBe(false);
    skyline.update(belt, x, z, room);
    expect(skyline.triangles).toBeGreaterThan(1_000);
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
