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
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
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
  SKYLINE_VERTEX_PARS_GLSL,
  skylineCover,
  SkylineShapes,
} from './skyline';
import { drawnRoadPosition } from './terrain';
import { FreeRide } from './testing/free-ride-town';
import { skylineCovers, skylinePlace } from './testing/skyline-covers';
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

/** A made-up town, its buildings planned and its road to ride. */
function townOf(fixture: ReturnType<typeof skylineFixture>) {
  const { corridor, profile, origin } = fixture;
  return {
    buildings: mappedBuildingsOf(
      footprintPlans(corridor, landClassMask(corridor), profile, origin).plans,
    ),
    at: (along: number) => drawnRoadPosition(profile, origin, along),
    /** #4829: what a free ride from the start of the road has of it, planned as it is ridden. */
    ridden: (from: number): ((along: number) => MappedBuildings) => {
      const ride = new FreeRide(fixture);
      for (let along = 0; along < from; along += 1) ride.rideTo(along, 1);
      return (along) => {
        ride.rideTo(along, 1);
        if (ride.buildings === undefined) throw new Error('nothing planned');
        return ride.buildings;
      };
    },
  };
}
const country = townOf(skylineFixture());
const centre = townOf(cityCentreFixture());
const { buildings, at } = country;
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

/** The town's buildings over again until there are `count` of them, a set of its own every time. */
function planned(count: number): typeof buildings {
  return mappedBuildingsOf(
    Array.from(
      { length: count },
      (_, index) => buildings.plans[index % buildings.plans.length] as FootprintPlan,
    ),
  );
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
  /** As `skyline.test.ts`' `GENTLE`: the most a cover may change over a metre ridden. */
  const GENTLE = 0.17;

  // Into a city from the country, and through the thick of one, where the
  // reach is short and the belt has no room for most of what is near.
  it.each([
    { name: 'into a city', town: country, from: 1_080, to: 1_560, free: false },
    { name: 'through a city centre', town: centre, from: 560, to: 920, free: false },
    // #4829: and as the buildings are planned while they ride, set after set.
    { name: 'freely into a city', town: country, from: 1_080, to: 1_560, free: true },
    { name: 'freely through a city centre', town: centre, from: 560, to: 920, free: true },
  ])(
    'as a rider rides $name, refill after refill of the product’s own belt',
    ({ town, from, to, free }) => {
      const { at } = town;
      const held = free ? town.ridden(from) : () => town.buildings;
      let buildings = held(from);
      const belt = kept(new MappedBuildingBelt(buildings, textures));
      const shapes = new SkylineShapes(() => [1, 1, 1]);
      let refill = -1;
      let sets = 0;
      let coversBefore = new Map<number, number>();
      let ownBefore = new Map<number, FootprintPlan>();
      let takenUp = 0;
      let letGo = 0;
      let gentlest = 0;
      const steps: string[] = [];
      for (let along = from; along < to; along += 1) {
        const { x, z } = at(along);
        const now = held(along);
        if (now !== buildings) {
          sets += 1;
          belt.rebind(now);
          buildings = now;
        }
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
        const covers = skylineCovers(shapes, x, z);
        // Each building the belt draws, and its plan.
        const drawn = new Map(
          [...own].map((index) => {
            const plan = buildings.plans[index] as FootprintPlan;
            return [skylinePlace(plan.centroid.x, plan.centroid.z), plan];
          }),
        );
        const seen = new Set([...coversBefore.keys(), ...covers.keys(), ...drawn.keys()]);
        for (const place of along === from ? [] : seen) {
          const was = coversBefore.get(place) ?? 0;
          const is = covers.get(place) ?? 0;
          if (drawn.has(place) && !ownBefore.has(place) && was > 0.5) takenUp += 1;
          gentlest = Math.max(gentlest, Math.abs(is - was));
          if (Math.abs(is - was) >= GENTLE && (drawn.has(place) || !ownBefore.has(place))) {
            steps.push(`${String(was)} to ${String(is)} at ${String(along)} m`);
          }
        }
        for (const [place, { centroid }] of ownBefore) {
          if (drawn.has(place)) continue;
          // The belt let it go in this frame, so its shape is there in this
          // frame: whole, wherever a shape is ever drawn. In the thick of a
          // city, as whole as any building that far off: a short reach fades
          // over its last fifth, on a route as on a free ride, and only the
          // free ride here has one let go in it.
          const away = Math.hypot(centroid.x - x, centroid.z - z);
          if (away < SKYLINE_LEAVES_METRES[0]) continue;
          letGo += 1;
          const is = covers.get(place) ?? 0;
          const owed = free ? skylineCover(away, 1, shapes.reach, shapes.furthest, false) : 1;
          if (is <= owed - GENTLE) steps.push(`let go and ${String(is)} at ${String(along)} m`);
        }
        coversBefore = covers;
        ownBefore = drawn;
      }
      expect(steps).toEqual([]);
      // Not vacuous: buildings whose shape stood there were taken up, and some let go.
      expect(takenUp).toBeGreaterThan(5);
      expect(letGo).toBeGreaterThan(5);
      expect(gentlest).toBeGreaterThan(0.01);
      if (free) expect(sets).toBeGreaterThan(1);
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
      /#ifdef OYL_FAR_AIR\s+float oylDepth = oylFogEased\(vFogDepth, oylFogEase\);/,
    );
    expect(fog.match(/oylFogColour, (.*)\);/g)).toEqual(['oylFogColour, fogFactor);']);
    expect(shader.uniforms).toHaveProperty('oylFogEase');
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

  it('hands the GPU every number its shader reads, a vertex at a time', () => {
    const { skyline } = seenFrom(300);
    const read = [...SKYLINE_VERTEX_PARS_GLSL.matchAll(/attribute vec(\d) (\w+);/g)];
    expect(read.length).toBeGreaterThan(3);
    for (const [, size, name] of read) {
      const attribute = skyline.mesh.geometry.getAttribute(name as string);
      expect(attribute?.itemSize, name).toBe(Number(size));
      expect(attribute.count).toBe(skyline.mesh.geometry.getAttribute('position').count);
    }
  });

  it('is hidden, in the scene for its program to be compiled, until there is a town to draw', () => {
    const skyline = kept(new SkylineBelt());
    expect(skyline.mesh.visible).toBe(false);
    expect(skyline.triangles).toBe(0);
    const belt = kept(new MappedBuildingBelt(mappedBuildingsOf([]), textures));
    skyline.update(belt, 0, 0, room);
    expect(skyline.mesh.visible).toBe(false);
  });

  it('is hidden while a ride’s first city of thousands is still being read, and drawn in the frame after', () => {
    const belt = kept(new MappedBuildingBelt(planned(2 * SKYLINE_FACTS_A_FRAME), textures));
    const skyline = kept(new SkylineBelt());
    const { x, z } = at(900);
    skyline.update(belt, x, z, room);
    expect(skyline.mesh.visible).toBe(false);
    skyline.update(belt, x, z, room);
    expect(skyline.triangles).toBeGreaterThan(1_000);
  });

  // A free ride through a dense city: every 150 m a new set of the same buildings.
  it.each([1_600, 3_200])('stays drawn while a new plan of %i buildings is read', (count) => {
    const belt = kept(new MappedBuildingBelt(planned(count), textures));
    const skyline = kept(new SkylineBelt());
    const { x, z } = at(900);
    for (let frame = 0; frame < 4; frame += 1) skyline.update(belt, x, z, room);
    const before = skyline.triangles;
    expect(before).toBeGreaterThan(1_000);
    belt.rebind(planned(count));
    const drawn = [1, 2, 3, 4].map(() => {
      skyline.update(belt, x, z, room);
      return skyline.triangles;
    });
    expect(drawn).toEqual([before, before, before, before]);
  });

  it('keeps to the frame’s room while a new plan is read, the nearest of the town drawn, and stays hidden where it was', () => {
    const belt = kept(new MappedBuildingBelt(planned(3_200), textures));
    const skyline = kept(new SkylineBelt());
    const { x, z } = at(900);
    for (let frame = 0; frame < 4; frame += 1) skyline.update(belt, x, z, room);
    const { drawRange } = skyline.mesh.geometry;
    const all = drawRange.count;
    belt.rebind(planned(3_200));
    skyline.update(belt, x, z, 500.5);
    // They are written furthest first, so the nearest are the last of them.
    expect(skyline.triangles).toBe(500);
    expect(drawRange.start + drawRange.count).toBe(all);
    skyline.hide();
    skyline.update(belt, x, z, room);
    expect(skyline.triangles).toBe(0);
    skyline.update(belt, x, z, room);
    expect(drawRange).toMatchObject({ start: 0, count: all });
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
