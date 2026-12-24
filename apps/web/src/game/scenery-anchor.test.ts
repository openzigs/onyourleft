// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where an open-world ride's scenery is keyed, and that a route's is not —
 * #3055 (`scenery-anchor.ts`).
 *
 * ⚠️ **The route seeds below were read on `main` before a line of #3055 was
 * written**, from the same three profiles, and committed unchanged: a route
 * ride's scenery is a function of its seed and its grid, so a seed that moved
 * would move every tree on every route. `arrangement-unchanged.test.ts`' digest
 * is the same guard one layer up, over everything a frame places.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RouteProfile,
} from '@onyourleft/domain';

import { billboardsAt } from './billboards';
import { sideRoadsAt } from './cross-streets';
import { footprintPlans } from './footprint-buildings';
import { coverCards, writeCover } from './ground-cover';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { FIELD_SPAN_METRES, fieldSpanMetres } from './landform';
import {
  SCATTER_CELL_METRES,
  cellSpanMetres,
  routeSeed,
  scatterSeed,
  type ScatterItem,
} from './scatter';
import {
  anchorScenery,
  elevationBand,
  sceneryAnchor,
  sceneryGrid,
  wrappedCell,
} from './scenery-anchor';
import { townAt } from './scenery-cyclists';
import {
  NO_MAPPED_TOWN,
  SETTLEMENT_SPACING_METRES,
  lotSpacing,
  lotsAt,
  siteAt,
  siteSpacing,
} from './settlements';
import { streetsAt } from './streets';
import { corridorOrigin, type CorridorOrigin } from './terrain';
import { censusFrame } from './trees-on-surfaces-testing';
import { NO_URBAN_CLASS, type UrbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

const METRES_PER_DEGREE_LATITUDE = 111_320;

/** A straight route north from `latitude`, `metres` long, a point every 10 m, climbing at 1 %. */
function northRoute(latitude: number, longitude: number, metres: number): RouteProfile {
  const points = [];
  for (let along = 0; along <= metres; along += 10) {
    points.push({
      position: geographicPosition(
        degreesLatitude(latitude + along / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(longitude),
      ),
      elevation: altitudeMetres(100 + along * 0.01),
    });
  }
  return routeProfile(points);
}

/**
 * A straight road east along 51.5° N, climbing at 1 %, from `from` to `to`
 * metres along it. East, so that every view's local metres are to one scale:
 * a view's projection is scaled by the cosine of its own first point's
 * latitude (`terrain.ts` §`localGroundPosition`), which a road north changes.
 */
function eastRoad(from: number, to: number): RouteProfile {
  const scale = METRES_PER_DEGREE_LATITUDE * Math.cos((51.5 * Math.PI) / 180);
  const points = [];
  for (let along = from; along <= to; along += 10) {
    points.push({
      position: geographicPosition(degreesLatitude(51.5), degreesLongitude(-1 + along / scale)),
      elevation: altitudeMetres(100 + along * 0.01),
    });
  }
  return routeProfile(points);
}

describe('a route is keyed as it was before #3055', () => {
  it('is seeded from its first point and its length, to the values main gave', () => {
    expect(scatterSeed(northRoute(51.5, -0.12, 3_000))).toBe(ROUTE_SEEDS[0]);
    expect(scatterSeed(northRoute(45, 7, 1_230))).toBe(ROUTE_SEEDS[1]);
    expect(scatterSeed(northRoute(-33.9, 151.2, 12_340))).toBe(ROUTE_SEEDS[2]);
  });

  it('is placed on grids stretched to divide it evenly, counted from its start', () => {
    const profile = northRoute(51.5, -0.12, 3_005);
    const total = profile.totalDistance as number;
    expect(sceneryAnchor(profile)).toBeUndefined();
    expect(cellSpanMetres(profile)).toBe(total / Math.round(total / SCATTER_CELL_METRES));
    expect(fieldSpanMetres(profile)).toBe(total / Math.round(total / FIELD_SPAN_METRES));
    const sites = siteSpacing(profile);
    expect(sites.sites).toBe(Math.round(total / SETTLEMENT_SPACING_METRES));
    expect(sites.span).toBe(total / sites.sites);
    expect(sites.shift).toBe(0);
    expect([sites.first, sites.last]).toEqual([0, sites.sites - 1]);
  });

  it('wraps a cell onto a lap of the route', () => {
    const grid = sceneryGrid(northRoute(51.5, -0.12, 1_200), 100);
    expect(grid.count).toBe(12);
    expect(wrappedCell(grid, 13)).toBe(1);
    expect(wrappedCell(grid, -1)).toBe(11);
  });
});

describe('an anchored view is keyed on its ride — #3055', () => {
  it('is seeded from the ride, whatever its own first point and length', () => {
    const profile = northRoute(51.5, -0.12, 3_000);
    anchorScenery(profile, { seed: 12_345, origin: 4_210, band: elevationBand(profile) });
    expect(scatterSeed(profile)).toBe(12_345);
    // The route's own seed is still there for the ride to be seeded from.
    expect(routeSeed(profile)).toBe(ROUTE_SEEDS[0]);
  });

  it('is placed on the nominal grids, counted in ride distance', () => {
    const profile = northRoute(51.5, -0.12, 3_005);
    anchorScenery(profile, { seed: 1, origin: 4_210, band: elevationBand(profile) });
    expect(cellSpanMetres(profile)).toBe(SCATTER_CELL_METRES);
    expect(fieldSpanMetres(profile)).toBe(FIELD_SPAN_METRES);
    const grid = sceneryGrid(profile, 100);
    // Ride distance 4 210 to 7 215: cells 42 to 72, which nothing wraps.
    expect(grid).toEqual({
      span: 100,
      shift: 4_210,
      count: 31,
      first: 42,
      last: 72,
      anchored: true,
    });
    expect(wrappedCell(grid, 72)).toBe(72);
    const sites = siteSpacing(profile);
    expect(sites.span).toBe(SETTLEMENT_SPACING_METRES);
    expect([sites.first, sites.last]).toEqual([6, 10]);
  });

  it('is the profile object that is anchored, not one like it', () => {
    const anchored = northRoute(51.5, -0.12, 3_000);
    anchorScenery(anchored, { seed: 1, origin: 10, band: elevationBand(anchored) });
    expect(sceneryAnchor(northRoute(51.5, -0.12, 3_000))).toBeUndefined();
  });
});

describe('every generator reads an anchored view in ride distance — #3055', () => {
  // One road, 12 km east, as two views of one ride: the whole of it, and the
  // last 5 km of it, after the trim behind moved the first point 7 km on.
  // The late view's origin is measured, not 7 000: the fixture's metres are
  // not quite the geodesy's.
  // A seed whose four billboards and three villages fall in the stretch compared.
  const seed = 2;
  const whole = eastRoad(0, 12_000);
  const late = eastRoad(7_000, 12_000);
  const trimmed = (whole.totalDistance as number) - (late.totalDistance as number);
  // The ride's range is its first view's, on both (#3065); #3094: and one
  // frame its places are read in, the first view's, as `open-world/road.ts`
  // keys every view of a ride.
  const band = elevationBand(whole);
  const rideFrame = corridorOrigin(whole);
  anchorScenery(whole, { seed, origin: 0, frame: rideFrame, band });
  anchorScenery(late, { seed, origin: trimmed, frame: rideFrame, band });
  const views = [
    { profile: whole, shift: 0, origin: corridorOrigin(whole) },
    { profile: late, shift: trimmed, origin: corridorOrigin(late) },
  ] as const;
  // Ride distance, well clear of the late view's first point, whose grade window is cut short.
  const from = 7_600;
  const to = 11_400;
  const fixed = views[0].origin;

  /** Where an item stands, in metres east and north of `fixed`, and how high. */
  const placed = (origin: CorridorOrigin, item: { x: number; y: number; z: number }) => {
    const own = METRES_PER_DEGREE_LATITUDE * Math.cos((origin.latitude * Math.PI) / 180);
    const longitude = origin.longitude - item.x / own;
    const latitude = origin.latitude + item.z / METRES_PER_DEGREE_LATITUDE;
    const scale = METRES_PER_DEGREE_LATITUDE * Math.cos((fixed.latitude * Math.PI) / 180);
    return [
      Math.round((longitude - fixed.longitude) * scale * 1_000) / 1_000,
      Math.round((latitude - fixed.latitude) * METRES_PER_DEGREE_LATITUDE * 1_000) / 1_000,
      Math.round((item.y + origin.elevation - fixed.elevation) * 1_000) / 1_000,
    ];
  };

  it('puts every settlement at the same ride distance on both', () => {
    const grid = siteSpacing(late);
    const found = [];
    for (let site = Math.floor(from / grid.span); site <= Math.floor(to / grid.span); site += 1) {
      const [a, b] = views.map(({ profile, shift }) => {
        const each = siteAt(profile, seed, site);
        return each === undefined
          ? undefined
          : { kind: each.kind, centre: each.centre + shift, side: each.side };
      });
      expect(b, `site ${site}`).toEqual(a);
      if (a !== undefined) found.push(a);
    }
    expect(found.length).toBeGreaterThan(0);
  });

  it('puts every village street at the same ride distance on both', () => {
    const [a, b] = views.map(({ profile, shift, origin }) =>
      streetsAt(profile, origin, seed, from - shift, to - shift).map((street) => ({
        site: street.wrappedSite,
        from: Math.round((street.from + shift) * 1_000) / 1_000,
        to: Math.round((street.to + shift) * 1_000) / 1_000,
      })),
    );
    expect(a?.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('puts every village crossroads at the same ride distance on both', () => {
    const [a, b] = views.map(({ profile, shift, origin }) =>
      sideRoadsAt(profile, origin, seed, from - shift, to - shift, from - shift)
        .map((road) => Math.round((road.junction.along + shift) * 1_000) / 1_000)
        .sort((x, y) => x - y),
    );
    expect(a?.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('tells the cyclists where the villages are, the same on both', () => {
    const [a, b] = views.map(({ profile, shift }) => {
      const town = townAt(profile, seed, NO_URBAN_CLASS);
      const towns: number[] = [];
      for (let at = from; at < to; at += 10) if (town(at - shift)) towns.push(at);
      return towns;
    });
    expect(a?.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('puts every billboard at the same ride distance on both', () => {
    const [a, b] = views.map(({ profile, shift, origin }) =>
      billboardsAt(profile, origin, seed, from - shift, to - shift).map((board) => ({
        along: Math.round((board.along + shift) * 1_000) / 1_000,
        side: board.side,
      })),
    );
    expect(a?.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('lays every piece of ground cover in the same place on both — #4642', () => {
    // Off the frame, at one ride distance clear of the villages, whose ground carries none.
    let compared = 0;
    for (const at of [8_001.5, 9_203, 10_402.7]) {
      const [a, b] = views.map(({ profile, shift, origin }) => {
        const cover = censusFrame({ profile, origin, groundCover: true }, at - shift).groundCover;
        if (cover === undefined) throw new Error('the frame carries no ground cover');
        // The card's own distance and the rider's, as the belt takes them, are
        // short numbers in one distance: the view's.
        const cards = coverCards();
        writeCover(cover.list, { autumn: 0, winter: 0 }, 0, [0.1, 0.2, 0.05], cards);
        cards.pieces.forEach((piece, card) => {
          expect(piece.along).toBeCloseTo(cards.base + (cards.place[card * 4 + 2] as number), 4);
        });
        if (cards.pieces.length > 0) {
          expect(Math.abs(cover.riderAlong - cards.base)).toBeLessThan(10);
        }
        return cover.list.pieces.map((piece) => ({
          along: piece.along + shift,
          place: placed(origin, { x: piece.x, y: 0, z: piece.z }).slice(0, 2),
          is: [piece.lateral, piece.family, piece.width, piece.height, piece.reach, piece.roll],
        }));
      });
      expect(b?.length).toBe(a?.length);
      a?.forEach((piece, index) => {
        const other = b?.[index];
        expect(other?.is).toEqual(piece.is);
        expect(other?.along).toBeCloseTo(piece.along, 6);
        expect(other?.place[0]).toBeCloseTo(piece.place[0] as number, 2);
        expect(other?.place[1]).toBeCloseTo(piece.place[1] as number, 2);
        compared += 1;
      });
    }
    expect(compared).toBeGreaterThan(600);
  });

  it('builds every lot of a built-up road in the same place on both', () => {
    // Built-up everywhere: every lot whose share is drawn stands.
    const town: LandClassMask = {
      ...NO_LAND_CLASS,
      classAt: () => 'built-up',
      covered: () => true,
      bytes: 1,
    };
    const [a, b] = views.map(({ profile, shift, origin }) => {
      const found: ScatterItem[] = [];
      lotsAt(profile, origin, seed, from - shift, to - shift, town, NO_MAPPED_TOWN, found);
      return found.map((item) => [item.kind, ...placed(origin, item)]);
    });
    expect(a?.length).toBeGreaterThan(20);
    expect(b).toEqual(a);
  });

  /** A city centre's terraced blocks on `profile`, where `urban` says, with nothing mapped. */
  const terracesOn = (profile: RouteProfile, origin: CorridorOrigin, urban: UrbanClassMap) => {
    // Built-up everywhere: every block a city centre plans stands.
    const town: LandClassMask = {
      ...NO_LAND_CLASS,
      classAt: () => 'built-up',
      covered: () => true,
      bytes: 1,
    };
    const corridor: WorldCorridor = {
      routeId: 'scenery-anchor',
      origin,
      covered: () => true,
      coveredBoxes: [],
      landUse: [],
      buildings: [],
      paths: [],
      streets: [],
    };
    return footprintPlans(corridor, town, profile, origin, undefined, urban, {
      nearbyStreets: false,
    }).plans;
  };

  it('builds every terraced block of a city centre in the same place on both', () => {
    // A city centre's lots are #1637's terraced blocks (`footprint-buildings.ts`
    // §`terracePlans`), read off `lotSpacing` as `lotsAt` is: one grid for both.
    const [a, b] = views.map(({ profile, shift, origin }) =>
      // A city centre from ride distance 8 000 m to 9 000 m, whichever view reads it.
      terracesOn(profile, origin, {
        classAt: (along) =>
          along + shift >= 8_000 && along + shift < 9_000 ? 'city-centre' : 'unknown',
      }).map((plan) => [
        plan.storeys,
        ...placed(origin, { x: plan.centroid.x, y: plan.base, z: plan.centroid.z }),
      ]),
    );
    expect(a?.length).toBeGreaterThan(40);
    expect(b?.length).toBe(a?.length);
    // A plan's ring is a `Float32Array`, so its centroid is good to a millimetre or so.
    for (const [index, block] of (a ?? []).entries()) {
      const other = b?.[index] ?? [];
      expect(other[0], `block ${index}`).toBe(block[0]);
      for (let at = 1; at < block.length; at += 1) {
        expect(other[at], `block ${index}`).toBeCloseTo(block[at] as number, 2);
      }
    }
  });

  it('builds no terraced block a view’s end cuts short', () => {
    // The late view starts and ends part-way through a plot: a block there is
    // a whole plot, or it waits for the view that holds all of it.
    const { span, shift } = lotSpacing(late);
    expect(shift % span).toBeGreaterThan(0.5);
    const blocks = terracesOn(late, views[1].origin, { classAt: () => 'city-centre' });
    expect(blocks.length).toBeGreaterThan(400);
    for (const plan of blocks) {
      // The road runs east, so a block's front is its reach in `x`.
      const xs = Array.from(plan.footprint).filter((_, index) => index % 2 === 0);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(span, 1);
    }
  });
});

/** @see this file's header: read on `main`, before #3055. */
const ROUTE_SEEDS = [3_314_101_050, 1_744_695_870, 2_504_797_947] as const;
