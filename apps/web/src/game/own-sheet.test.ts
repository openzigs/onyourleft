// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * On a tight bend a frame may draw two or three sheets of ground over one
 * place, each another leg's of the road, and which of them is the highest
 * changes as the rider moves. What stands there stands on its own — #4894:
 * `landform.ts` §`sheetNearest` for the trees, shrubs, posts and rocks of an
 * open-world view, and §`ownGround` for a wall, hedge or fence (#4882). A
 * route's plants have one height for the ride (`settled-ground.test.ts`).
 *
 * What is read back is what the renderer draws, `sceneFrame(...).scatter`, and
 * the triangles of the same frame, walked here one by one and not by the
 * lookup under test. Every road is arithmetic, and no real place.
 */

import { describe, expect, it, vi } from 'vitest';

import { inParts } from '../testing/in-parts';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature } from '@onyourleft/map-features';

import { buildingBeside, landBeside, rectangleBeside } from './footprint-fixtures-testing';
import { cameraRig } from './camera';
import { NO_LAND_CLASS } from './land-class';
import { standingOnGround, terrainCorridor, type TerrainMesh } from './landform';
import { rideScenerySteps, type RideScenery } from './late-scenery';
import { sceneryReach } from './near-field';
import { windingRoute } from './route-fixtures-testing';
import { SCATTER_KINDS, scatterAt, scatterSeed, type ScatterItem } from './scatter';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { BOUNDARY_RUNS } from './settlements';
import { atStartLine } from './simulation';
import { finished } from './steps';
import { corridorOrigin, drawnRoadFrame, drawnRoadPosition, roadCorridor } from './terrain';
import { townTreesAt } from './town-trees';

/**
 * The rows of ground slide with the rider wherever the road runs, as they did
 * before #4982 (`terrain.ts` §`roadCorridor`'s `slides`): no ride's do since
 * #4989, so the frames that need ground that moves ask for it here.
 */
const rows = vi.hoisted(() => ({ slide: false }));

vi.mock('./terrain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./terrain')>();
  return {
    ...actual,
    roadCorridor: (...[profile, origin, at, options]: Parameters<typeof actual.roadCorridor>) =>
      actual.roadCorridor(profile, origin, at, rows.slide ? { ...options, slides: true } : options),
  };
});

type Frame = ReturnType<typeof sceneFrame>;

/** With `slides`, on rows that slide with the rider wherever the road runs. @see rows */
function frameAt(
  profile: RouteProfile,
  along: number,
  scenery?: RideScenery,
  slides = false,
): Frame {
  const start = atStartLine(profile);
  rows.slide = slides;
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    scatterItems: Number.MAX_SAFE_INTEGER,
    ...(scenery === undefined
      ? {}
      : {
          worldCorridor: scenery.corridor,
          landClass: scenery.land,
          mappedBuildings: scenery.buildings,
          mappedTown: scenery.town,
        }),
  });
}

const placeOf = ({ kind, x, z }: ScatterItem): string => `${kind} ${x.toFixed(3)},${z.toFixed(3)}`;

const isPlant = ({ kind }: ScatterItem): boolean =>
  (SCATTER_KINDS as readonly string[]).includes(kind);

/** The height of every triangle of `mesh` over a point. */
function sheetsOver({ vertices, indices }: TerrainMesh, x: number, z: number): readonly number[] {
  const heights: number[] = [];
  const corner = (at: number): readonly [number, number, number] => {
    const vertex = (indices[at] as number) * 3;
    return [vertices[vertex], vertices[vertex + 1], vertices[vertex + 2]] as [
      number,
      number,
      number,
    ];
  };
  for (let at = 0; at < indices.length; at += 3) {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = [corner(at), corner(at + 1), corner(at + 2)];
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
    const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    heights.push(u * ay + v * by + (1 - u - v) * cy);
  }
  return heights;
}

/** `profile` as a view of an open-world ride. */
function asView(profile: RouteProfile): RouteProfile {
  anchorScenery(profile, { seed: scatterSeed(profile), origin: 0 });
  return profile;
}

/** The plants that rose or sank by over a metre between two frames, and those missing from one frame between two. */
interface Moves {
  readonly hops: readonly string[];
  readonly gone: readonly string[];
  /** How often the highest ground over one moved so: what stood on that would have. */
  readonly groundHops: number;
  readonly seen: number;
}

/** How much of a ride one case rides, in metres. */
const PART_METRES = 100;

/** What the plants of `of` `within` so many metres of the rider do from `from` to `to`, a frame a metre. */
function ridden(
  profile: RouteProfile,
  from: number,
  to: number,
  of: (item: ScatterItem) => boolean,
  {
    within = 100,
    scenery,
    slides,
  }: {
    readonly within?: number;
    readonly scenery?: RideScenery;
    readonly slides?: boolean;
  } = {},
): Moves {
  const steps = riddenSteps(profile, from, to, of, { within, scenery, slides });
  let step = steps.next();
  while (step.done !== true) step = steps.next();
  return step.value;
}

/** {@link ridden}, stopping every {@link PART_METRES} of it: a case a stop, for time (#5173). */
function* riddenSteps(
  profile: RouteProfile,
  from: number,
  to: number,
  of: (item: ScatterItem) => boolean,
  {
    within = 100,
    scenery,
    slides,
  }: {
    readonly within?: number;
    readonly scenery?: RideScenery | undefined;
    readonly slides?: boolean | undefined;
  },
): Generator<undefined, Moves, undefined> {
  const last = new Map<string, { along: number; y: number; ground: number }>();
  const [hops, gone]: [string[], string[]] = [[], []];
  let [groundHops, seen] = [0, 0];
  for (let along = from; along <= to; along += 1) {
    if (along > from && (along - from) % PART_METRES === 0) yield;
    const frame = frameAt(profile, along, scenery, slides);
    const rider = drawnRoadPosition(profile, corridorOrigin(profile), along);
    const near = frame.scatter.filter(
      (item) => of(item) && Math.hypot(item.x - rider.x, item.z - rider.z) < within,
    );
    const highest = standingOnGround(near, frame.terrain.mesh);
    near.forEach((item, at) => {
      seen += 1;
      const ground = highest[at]?.y ?? Number.NaN;
      const was = last.get(placeOf(item));
      last.set(placeOf(item), { along, y: item.y, ground });
      if (was === undefined) return;
      const where = `${placeOf(item)} at ${String(along)} m`;
      if (along - was.along === 2) gone.push(where);
      if (was.along !== along - 1) return;
      if (Math.abs(was.y - item.y) > 1) hops.push(where);
      if (Math.abs(was.ground - ground) > 1) groundHops += 1;
    });
  }
  return { hops, gone, groundHops, seen };
}

describe('a plant beside an open-world road keeps the ground it stands on — #4894', () => {
  const roads = (
    [
      ['bends of 14 m', windingRoute(1_500, 60, 160), 1_000, 1_200, false],
      ['bends of 14 m, under rows that slide', windingRoute(1_500, 60, 160), 1_000, 1_200, true],
      ['wider ones that come back nearer', windingRoute(1_500, 80, 200), 1_400, 1_700, false],
      ['the wider ones, under rows that slide', windingRoute(1_500, 80, 200), 1_400, 1_700, true],
    ] as const
  ).map(([name, road, from, to, slides]) => {
    const walk = inParts(() => riddenSteps(asView(road), from, to, isPlant, { slides }));
    return [name, walk, (to - from) / PART_METRES, slides] as const;
  });

  // Each road's cases together, so no other road's frames come between its own.
  describe.each(roads)('on %s', (_name, walk, parts, slides) => {
    it.each(Array.from({ length: parts - 1 }, (_, part) => part + 1))('rides part %i', (part) => {
      walk.to(part);
    });

    it('so none near the rider hops onto another leg’s and off again', () => {
      const { hops, gone, groundHops, seen } = walk.end();
      expect(hops).toStrictEqual([]);
      expect(gone).toStrictEqual([]);
      expect(seen).toBeGreaterThan(5_000);
      // The control: the highest ground over them did, and they stood on that. Less often
      // on a ride, whose rows stand still between two steps of the grid (#4982).
      expect(groundHops).toBeGreaterThan(slides ? 20 : 10);
    });
  });

  it.each([
    // Under other legs' sheets, and over them.
    ['under', windingRoute(1_500, 60, 160), 1_000, 1_200],
    ['over', windingRoute(1_500, 70, 160), 1_000, 1_400],
  ] as const)(
    'which is the sheet nearest the height it was planned at, %s another leg’s',
    (which, road, from, to) => {
      const profile = asView(road);
      const planned = new Map(
        scatterAt(
          profile,
          corridorOrigin(profile),
          scatterSeed(profile),
          0,
          profile.totalDistance,
          {
            maxItems: Number.MAX_SAFE_INTEGER,
            riderMetres: 0,
          },
        ).map((item) => [placeOf(item), item.y]),
      );
      let [covered, over] = [0, 0];
      for (let along = from; along <= to; along += 40) {
        const { scatter, terrain } = frameAt(profile, along);
        for (const item of scatter.filter(isPlant)) {
          const height = planned.get(placeOf(item));
          if (height === undefined) throw new Error(`${placeOf(item)} was never planned`);
          const sheets = sheetsOver(terrain.mesh, item.x, item.z);
          const nearest = sheets.reduce((a, b) =>
            Math.abs(b - height) < Math.abs(a - height) ? b : a,
          );
          // Two sheets within a hand of each other are one (`landform.ts` §`END_SHEET_METRES`).
          expect(Math.abs(item.y - nearest), placeOf(item)).toBeLessThan(0.1);
          if (Math.max(...sheets) - item.y > 1) covered += 1;
          if (item.y - Math.min(...sheets) > 1) over += 1;
        }
      }
      // The control: neither the highest nor the lowest would do on both roads.
      expect(which === 'under' ? covered : over).toBeGreaterThan(50);
    },
  );

  // The price, accepted by the maintainer on #4894 as it stood: a low plant on
  // its own ground is hidden while another leg's lies over it. On the highest
  // sheet none was. They are 356 and 111. ⚠️ A count over a bound is more plants gone from a rider's
  // view: it is for the maintainer to accept, and not for the bound to follow.
  it.each([
    ['bends of 14 m', windingRoute(1_500, 60, 160), 950, 1_200, 360],
    ['wider ones that come back nearer', windingRoute(1_500, 80, 200), 1_900, 2_150, 115],
  ] as const)(
    'and no more of them than now lie whole under another leg’s ground in view, on %s',
    (_name, road, from, to, most) => {
      const profile = asView(road);
      let [covered, seen] = [0, 0];
      for (let along = from; along <= to; along += 5) {
        const { scatter, terrain, camera } = frameAt(profile, along);
        const { eye } = cameraRig(camera);
        for (const item of scatter.filter(isPlant)) {
          const [x, z] = [item.x - eye.x, item.z - eye.z];
          const away = Math.hypot(x, z);
          // Near, and within 40° of the middle of the view.
          if (away > 100) continue;
          if (x * camera.headingX + z * camera.headingZ < away * Math.cos((40 * Math.PI) / 180)) {
            continue;
          }
          seen += 1;
          const top = item.y + sceneryReach(item.kind, 'stylised').top * item.scale;
          if (top < Math.max(...sheetsOver(terrain.mesh, item.x, item.z))) covered += 1;
        }
      }
      expect(seen).toBeGreaterThan(1_000);
      expect(covered).toBeLessThanOrEqual(most);
      // The control: this does see one that is.
      expect(covered).toBeGreaterThan(0);
    },
  );

  // The ground of these two stretches all but stands still on a ride since #4982, so the rows that
  // slide are the control, the highest ground over a tree going up and down there.
  const rides = [
    ['on a ride', false],
    ['under rows that slide', true],
  ] as const;

  it.each(rides)('and so does a tree on a mapped town’s verge, %s', (_name, slides) => {
    const profile = asView(windingRoute(1_500, 60, 170));
    const origin = corridorOrigin(profile);
    const landUse: LandUseFeature[] = [];
    const buildings: BuildingFeature[] = [];
    for (let along = 40; along < profile.totalDistance - 200; along += 40) {
      landUse.push(landBeside(profile, origin, 'landuse', 'residential', along, along + 38, 6, 40));
      const house = rectangleBeside(along + 19, 22, 10, 8);
      buildings.push(buildingBeside(profile, origin, [house], 6));
    }
    const scenery = finished(
      rideScenerySteps(
        {
          routeId: 'town',
          origin,
          covered: () => true,
          coveredBoxes: [{ minX: -8_000, maxX: 8_000, minZ: -8_000, maxZ: 8_000 }],
          landUse,
          buildings,
          streets: [],
          paths: [],
        },
        profile,
        { facadeKit: false, streetNames: false },
      ),
    );
    const town = new Set(
      townTreesAt(
        profile,
        origin,
        scatterSeed(profile),
        scenery.land,
        scenery.buildings,
        undefined,
        0,
        profile.totalDistance,
      ).map(placeOf),
    );
    const { hops, groundHops, seen } = ridden(
      profile,
      2_200,
      2_300,
      (item) => town.has(placeOf(item)),
      {
        within: Number.POSITIVE_INFINITY,
        scenery,
        slides,
      },
    );
    expect(hops).toStrictEqual([]);
    expect(seen).toBeGreaterThan(1_000);
    if (slides) expect(groundHops).toBeGreaterThan(5);
  });

  it.each(rides)('and a tree along a village street, %s', (_name, slides) => {
    const { hops, groundHops, seen } = ridden(
      asView(windingRoute(1_500, 60, 170)),
      800,
      900,
      (item) => item.setting === 'street',
      { within: Number.POSITIVE_INFINITY, slides },
    );
    expect(hops).toStrictEqual([]);
    expect(seen).toBeGreaterThan(500);
    if (slides) expect(groundHops).toBeGreaterThan(5);
  });

  it('whichever of three sheets that is', () => {
    const profile = windingRoute(1_500, 80, 200);
    const origin = corridorOrigin(profile);
    let third = 0;
    for (let along = 260; along <= 340; along += 40) {
      const corridor = roadCorridor(profile, origin, along);
      const seed = scatterSeed(profile);
      const mesh = terrainCorridor(profile, origin, corridor, seed, NO_LAND_CLASS);
      const rider = drawnRoadPosition(profile, origin, along);
      for (let x = rider.x - 150; x <= rider.x + 150; x += 15) {
        for (let z = rider.z - 50; z <= rider.z + 250; z += 15) {
          const sheets = [...sheetsOver(mesh, x, z)].sort((a, b) => b - a);
          // Nothing within a hand of another, which is the edge two triangles share.
          const apart = sheets.filter((y, at) => at === 0 || (sheets[at - 1] as number) - y > 0.1);
          apart.forEach((y, at) => {
            const [stood] = standingOnGround([{ x, y, z }], mesh, undefined, () => 'planned');
            expect(Math.abs((stood?.y ?? Number.NaN) - y)).toBeLessThan(0.1);
            if (at >= 2) third += 1;
          });
        }
      }
    }
    expect(third).toBeGreaterThan(5);
  });
});

describe('on the line a frame’s ground starts on, under another leg’s edge — #4894', () => {
  // The road comes back by its own start, some 7 m lower: the first row's ground
  // ends in the air there, and a point on that line is read 2 cm further in too.
  const profile = windingRoute(1_500, 30, 160);
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, 59);
  const line = drawnRoadFrame(profile, origin, corridor.centre[0]?.along ?? Number.NaN);
  if (line === undefined) throw new Error('no road');

  // A fence there runs out along the line, square to the road.
  const along = Math.atan2(line.normalX, line.normalZ);

  it.each([-90, -80, -70])('a fence and a tree %d m out stand on the lower', (out) => {
    const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
    const at = { x: line.x + line.normalX * out, z: line.z + line.normalZ * out };
    const [highest] = standingOnGround([{ ...at, y: 0 }], mesh);
    const fence = { ...at, y: -0.5, kind: 'fence' as const, scale: 1, variant: 0, rotation: along };
    const [stood] = standingOnGround([fence], mesh, undefined, undefined, BOUNDARY_RUNS);
    expect(stood?.y).toBeCloseTo(-0.5, 0);
    expect(highest?.y).toBeGreaterThan((stood?.y ?? 0) + 5);
    const [tree] = standingOnGround([{ ...at, y: -0.5 }], mesh, undefined, () => 'planned');
    expect(tree?.y).toBeCloseTo(-0.5, 0);
  });
});
