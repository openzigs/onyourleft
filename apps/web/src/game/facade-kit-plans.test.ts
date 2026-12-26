// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The plans a ride makes of a street the downtown kit wraps — #3334.
 *
 * One synthetic street, planned once for every urban class: a terrace of
 * houses on residential land, and a retail strip, a shop and an office on
 * commercial land, on a road that climbs. The plans are read as the belt
 * reads them — each wrap written by `three-renderer.ts` §`writeKitWrap` from
 * the committed GLB's pieces (`facade-kit-testing.ts`) — so what is held is
 * where the drawn triangles stand, and not only what the plan says of itself.
 */

import type { BuildingFeature } from '@onyourleft/map-features';
import { describe, expect, it } from 'vitest';

import { FOUNDATION_METRES } from './buildings';
import { MAPPED_PALETTE, mappedPaintEntry, type Rgb } from './building-paint';
import {
  bayCount,
  KIT_BRICK_PICTURE,
  KIT_BRICK_SHADES,
  KIT_HUNG,
  KIT_PIECES,
  KIT_RUN_FLOATS,
  KIT_STONE_PAINTS,
  kitPaletteOf,
  kitPieceIndex,
  kitPlacedPoint,
  type KitKind,
  type KitPiece,
} from './facade-kit';
import { committedKit } from './facade-kit-testing';
import {
  FOOTPRINT_ROLES,
  FOOTPRINT_VERTEX_FLOATS,
  footprintPlans,
  PARAPET_METRES,
  type FootprintPlan,
  type FootprintPlanOptions,
} from './footprint-buildings';
import {
  buildingBeside,
  overItsLowerPart,
  landBeside,
  planFingerprint,
  rectangleBeside,
  richmondStreetFixture,
  terraceStreetFixture,
} from './footprint-fixtures-testing';
import { landClassMask, type LandClassMask } from './land-class';
import { terrainHeightAt } from './landform';
import { REALISTIC_KIT_WRAP_TRIANGLES, REALISTIC_TRIANGLES } from './realistic-budget';
import { nearestOnRoadSegments, roadSegmentsNear, type BesideTheRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin } from './terrain';
import { writeKitWrap, type RealisticKit } from './three-renderer';
import type { UrbanClass, UrbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

/** Every kind a footprint is wrapped as. */
const KIT_KINDS: readonly KitKind[] = ['retail', 'shop', 'office', 'townhouse'];

/** A wrap drawn in no colour of its own: the atlas as it is. */
const UNPAINTED = { wall: [1, 1, 1], trim: [1, 1, 1], accent: [1, 1, 1] } as const;

/** Level to 1 000 m, then climbing at 6 %: the street stands on the climb. */
const road = northRoute(3_000, (along) => (along <= 1_000 ? 10 : 10 + (along - 1_000) * 0.06));
const origin = corridorOrigin(road);

/** Every stretch of the route `urban`. */
const everywhere = (urban: UrbanClass): UrbanClassMap => ({ classAt: () => urban });

/** Every urban class a stretch of route may have (`urban-class.ts`). */
const URBAN_CLASSES: readonly UrbanClass[] = ['unknown', 'rural', 'village', 'town', 'city-centre'];

/** A rectangle from `along` for `length` metres, from `near` to `far` out from the road. */
const box = (
  along: number,
  length: number,
  near: number,
  far: number,
): readonly (readonly [number, number])[] =>
  rectangleBeside(along + length / 2, (near + far) / 2, length, far - near);

/** The terrace: six houses sharing their side walls, two to four storeys. */
const TERRACE: readonly (readonly [width: number, height: number])[] = [
  [6, 9],
  [7, 9],
  [6, 12],
  [8, 9],
  [6, 6],
  [7, 9],
];

/** What each footprint of {@link street} is wrapped as beside a town's or a city centre's stretch. */
const WRAPPED: readonly KitKind[] = [
  ...TERRACE.map((): KitKind => 'townhouse'),
  'retail',
  'shop',
  'office',
];

/** The street's footprints: the terrace on one side, and the strip, the shop and the office on the other. */
function street(): readonly BuildingFeature[] {
  const buildings: BuildingFeature[] = [];
  let along = 1_100;
  for (const [width, height] of TERRACE) {
    buildings.push(buildingBeside(road, origin, [box(along, width, 14, 26)], height));
    along += width;
  }
  // One storey, three, and six.
  buildings.push(buildingBeside(road, origin, [box(1_200, 24, -26, -14)], 3.5));
  buildings.push(buildingBeside(road, origin, [box(1_230, 10, -26, -14)], 9));
  buildings.push(buildingBeside(road, origin, [box(1_246, 18, -32, -14)], 18));
  return buildings;
}

function corridorOf(
  buildings: readonly BuildingFeature[],
  commercial = 'commercial',
): WorldCorridor {
  return {
    routeId: 'facade-kit',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
    landUse: [
      landBeside(road, origin, 'landuse', 'residential', 1_050, 1_180, -70, 70),
      landBeside(road, origin, 'landuse', commercial, 1_180, 1_300, -70, 70),
    ],
    buildings: [...buildings],
    paths: [],
    streets: [],
  };
}

function plansOf(
  urban: UrbanClass,
  options: FootprintPlanOptions = {},
  corridor: WorldCorridor = corridorOf(street()),
): { readonly plans: readonly FootprintPlan[]; readonly land: LandClassMask } {
  const land = landClassMask(corridor);
  const { plans, verdicts } = footprintPlans(
    corridor,
    land,
    road,
    origin,
    undefined,
    everywhere(urban),
    options,
  );
  expect(verdicts.kept).toBe(corridor.buildings.length);
  return { plans, land };
}

/** The committed kit, as the belt is handed it; no test here reads its atlas. */
const kit: RealisticKit = { ...committedKit(), atlas: undefined as never };

/** A wrap's vertices as the belt writes them: `x, y, z` a vertex. */
function drawn(plan: FootprintPlan): Float32Array {
  const wrap = plan.kit;
  if (wrap === undefined) throw new Error('the plan is not wrapped');
  const vertices = wrap.triangles * 3;
  const into = {
    position: new Float32Array(vertices * 3),
    normal: new Float32Array(vertices * 3),
    uv: new Float32Array(vertices * 2),
    colour: new Float32Array(vertices * 3),
    tint: new Float32Array(vertices),
  };
  // The belt's writer fills exactly the triangles the plan was priced at.
  expect(writeKitWrap(kit, wrap, UNPAINTED, 0, into, 0)).toBe(vertices);
  return into.position;
}

/** How far outside `ring` the point `(x, z)` is, metres; 0 inside it. */
function outside(ring: Float32Array, x: number, z: number): number {
  let within = false;
  let nearest = Number.POSITIVE_INFINITY;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = ring[i * 2] as number;
    const zi = ring[i * 2 + 1] as number;
    const xj = ring[j * 2] as number;
    const zj = ring[j * 2 + 1] as number;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) within = !within;
    const dx = xi - xj;
    const dz = zi - zj;
    const t = Math.min(1, Math.max(0, ((x - xj) * dx + (z - zj) * dz) / (dx * dx + dz * dz)));
    nearest = Math.min(nearest, Math.hypot(xj + dx * t - x, zj + dz * t - z));
  }
  return within ? 0 : nearest;
}

/** The drawn ground under `(x, z)`, by the stretch of road it is nearest. */
function groundUnder(land: LandClassMask, x: number, z: number): number {
  const segments: number[] = [];
  const near = roadSegmentsNear(road, origin, x, z, 600, segments);
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  if (!nearestOnRoadSegments(near, segments, x, z, beside)) throw new Error('no road near');
  return terrainHeightAt(road, origin, scatterSeed(road), beside.along, beside.lateral, land);
}

describe('a street planned for each urban class — #3334', () => {
  it.each(URBAN_CLASSES)(
    'wraps the terrace, the strip, the shop and the office beside a town’s or a city centre’s stretch only: %s',
    (urban) => {
      const { plans } = plansOf(urban);
      const modern = urban === 'town' || urban === 'city-centre';
      // The mapped footprints are planned first, in the map's order.
      expect(plans.slice(0, WRAPPED.length).map((plan) => plan.kit?.kind)).toEqual(
        modern ? WRAPPED : WRAPPED.map(() => undefined),
      );
      // Beside any other stretch no plan at all is wrapped.
      if (!modern) expect(plans.every((plan) => plan.kit === undefined)).toBe(true);
      // A city centre's own lots (#1637), which no footprint was mapped for, are planned
      // after the mapped ones, and since the maintainer's ruling on PR #3343 are wrapped as
      // a mapped shop is: three storeys a shop, four an office.
      const lots = plans.slice(WRAPPED.length);
      expect(lots.length > 0).toBe(urban === 'city-centre');
      for (const lot of lots) {
        expect(lot.kit?.kind, String(lot.storeys)).toBe(lot.storeys <= 3 ? 'shop' : 'office');
        expect(lot.kit?.triangles).toBeLessThanOrEqual(REALISTIC_KIT_WRAP_TRIANGLES);
      }
      if (lots.length > 0) {
        // Each its own: more than one look between them, and none with the lever off.
        expect(
          new Set(lots.map((lot) => `${lot.kit?.window ?? ''} ${lot.kit?.cornice ?? ''}`)).size,
        ).toBeGreaterThan(1);
        const off = plansOf(urban, { facadeKit: false }).plans.slice(WRAPPED.length);
        expect(off.length).toBe(lots.length);
        for (const lot of off) expect(lot.kit).toBeUndefined();
      }
      // Its storeys are the map's, whatever it is drawn as.
      expect(plans.slice(TERRACE.length, WRAPPED.length).map((plan) => plan.storeys)).toEqual([
        1, 3, 6,
      ]);
    },
  );

  it('draws every kind the kit has on the town’s street', () => {
    const kinds = new Set(plansOf('town').plans.map((plan) => plan.kit?.kind));
    for (const kind of KIT_KINDS) expect(kinds.has(kind), kind).toBe(true);
  });

  it('gives a shop’s side the ground-floor windows it had none of, but in no bay the next shop stands against — #4824', () => {
    // Two shops side by side, the second 8 m further back: 4 m of their side walls is shared,
    // a third of each, so neither side is a party wall.
    const { plans } = plansOf(
      'town',
      {},
      corridorOf([
        buildingBeside(road, origin, [box(1_200, 10, -26, -14)], 9),
        buildingBeside(road, origin, [box(1_210, 10, -34, -22)], 9),
      ]),
    );
    expect(plans.map((plan) => plan.kit?.kind)).toEqual(['shop', 'shop']);
    plans.forEach((plan, at) => {
      const wrap = plan.kit;
      const next = plans[1 - at];
      if (wrap === undefined || next === undefined) throw new Error('two wrapped shops');
      let covered = 0;
      let open = 0;
      for (let run = 0; run < wrap.runs.length; run += KIT_RUN_FLOATS) {
        // The ground floor: three storeys of 3 m under the eaves.
        if (Math.abs((wrap.runs[run + 3] as number) - (plan.eaves - 9)) > 1e-3) continue;
        const facing = [-(wrap.runs[run + 6] as number), wrap.runs[run + 5] as number] as const;
        const street = facing[0] * wrap.facing[0] + facing[1] * wrap.facing[1];
        if (street > Math.SQRT1_2) continue;
        const piece = KIT_PIECES[wrap.runs[run] as number] as KitPiece;
        for (let bay = 0; bay < (wrap.runs[run + 9] as number); bay += 1) {
          // Ten centimetres out of the wall, a little in from either end of the bay.
          const against = [-0.95, 0.95].some((x) => {
            const [px, , pz] = kitPlacedPoint(wrap.runs, run, bay, x, 0, 0.1);
            return outside(next.footprint, px, pz) === 0;
          });
          if (against) covered += 1;
          else open += 1;
          expect(piece.glass === undefined, piece.id).toBe(against);
        }
      }
      expect(covered).toBe(2);
      // Four more on that side, six on the other and five on the back.
      expect(open).toBe(4 + 6 + 5);
    });
  });

  it('wraps nothing on farmland, though its street is a town’s', () => {
    const { plans } = plansOf('town', {}, corridorOf(street(), 'farmland'));
    // The terrace's land is still residential, and still wrapped: the control.
    expect(plans.slice(0, TERRACE.length).map((plan) => plan.kit?.kind)).toEqual(
      TERRACE.map(() => 'townhouse'),
    );
    for (const plan of plans.slice(TERRACE.length)) expect(plan.kit).toBeUndefined();
  });

  it('wraps nothing with the lever off, and plans every extrusion as it does with it on', () => {
    const on = plansOf('town').plans;
    const off = plansOf('town', { facadeKit: false }).plans;
    expect(on.some((plan) => plan.kit !== undefined)).toBe(true);
    expect(off.every((plan) => plan.kit === undefined)).toBe(true);
    // The wrap adds to a plan and changes nothing else of it: its far level is the same bytes.
    expect(planFingerprint(off)).toBe(planFingerprint(on));
  });
});

describe('a wrapped building on sloping ground — #3334', () => {
  it('is never a tower on more of a slope than a house may stand on — #4870', () => {
    // The wrap draws nothing in the storeys below a ground floor.
    const block = (long: number): BuildingFeature =>
      buildingBeside(road, origin, [box(1_200, long, -26, -14)], 60);
    const [level, steep] = [24, 48].map(
      (long) => plansOf('city-centre', {}, corridorOf([block(long)])).plans[0],
    );
    expect(level?.kit?.kind).toBe('office');
    expect(steep?.kit).toBeUndefined();
    expect(steep?.triangles.plinth).toHaveLength(0);
  });

  it.each(KIT_KINDS)(
    'fits the mapped footprint, stands in the ground and reaches its eaves: %s',
    (kind) => {
      const { plans, land } = plansOf('town');
      const wrappedAs = plans.filter((plan) => plan.kit?.kind === kind);
      expect(wrappedAs.length).toBeGreaterThan(0);
      let rise = 0;
      for (const plan of wrappedAs) {
        const position = drawn(plan);
        let lowest = Infinity;
        let highest = -Infinity;
        let farthest = 0;
        for (let at = 0; at < position.length; at += 3) {
          lowest = Math.min(lowest, position[at + 1] as number);
          highest = Math.max(highest, position[at + 1] as number);
          farthest = Math.max(
            farthest,
            outside(plan.footprint, position[at] as number, position[at + 2] as number),
          );
        }
        // It fits: no vertex stands further outside the mapped outline than what hangs
        // furthest off any wall, a fire escape's landing of a metre; and with nothing hung
        // on it, than the deepest relief of any bay, the moulded cornice's 53 cm.
        const hung = Array.from(
          { length: (plan.kit?.runs.length ?? 0) / KIT_RUN_FLOATS },
          (_, run) => KIT_PIECES[plan.kit?.runs[run * KIT_RUN_FLOATS] as number]?.id,
        ).some((id) => id !== undefined && KIT_HUNG.has(id));
        expect(farthest).toBeLessThanOrEqual(hung ? 1.01 : 0.54);
        // And it fills it: every corner of the outline has a vertex of the wrap on it.
        for (let corner = 0; corner < plan.footprint.length; corner += 2) {
          let nearest = Infinity;
          for (let at = 0; at < position.length; at += 3) {
            nearest = Math.min(
              nearest,
              Math.hypot(
                (position[at] as number) - (plan.footprint[corner] as number),
                (position[at + 2] as number) - (plan.footprint[corner + 1] as number),
              ),
            );
          }
          expect(nearest).toBeLessThanOrEqual(0.11);
        }
        // It stands in the ground: its foot is the plan's, at or under the ground at every
        // corner, never floating and never deep.
        expect(lowest).toBeCloseTo(plan.base, 3);
        const grounds: number[] = [];
        for (let corner = 0; corner < plan.footprint.length; corner += 2) {
          const ground = groundUnder(
            land,
            plan.footprint[corner] as number,
            plan.footprint[corner + 1] as number,
          );
          grounds.push(ground);
          expect(lowest).toBeLessThanOrEqual(ground + 1e-3);
          expect(ground - lowest).toBeLessThanOrEqual(FOUNDATION_METRES + 2.5 + 1e-3);
        }
        rise = Math.max(rise, Math.max(...grounds) - Math.min(...grounds));
        // It is as tall as the extrusion it replaces, which is its far level: its top is the
        // parapet's, and the extrusion's own highest vertex.
        expect(highest).toBeCloseTo(plan.eaves + PARAPET_METRES, 3);
        let extruded = -Infinity;
        for (const role of FOOTPRINT_ROLES) {
          const floats = plan.triangles[role];
          for (let at = 0; at < floats.length; at += FOOTPRINT_VERTEX_FLOATS) {
            extruded = Math.max(extruded, floats[at + 1] as number);
          }
        }
        expect(Math.abs(highest - extruded)).toBeLessThanOrEqual(0.05);
      }
      // Control: the ground really falls away under them.
      expect(rise).toBeGreaterThan(0.3);
    },
  );

  it('gives every wrap a building’s 3 000 triangles, and spends them: none is held to a structure’s 640', () => {
    expect(REALISTIC_KIT_WRAP_TRIANGLES).toBe(3_000);
    for (const urban of ['town', 'city-centre'] as const) {
      const mapped = plansOf(urban).plans.slice(0, WRAPPED.length);
      expect(mapped.length).toBe(WRAPPED.length);
      for (const plan of mapped) {
        expect(plan.kit?.triangles).toBeLessThanOrEqual(REALISTIC_KIT_WRAP_TRIANGLES);
        // More of the kit's own geometry than the structure class's ceiling ever held.
        expect(plan.kit?.triangles).toBeGreaterThan(REALISTIC_TRIANGLES.structure);
        expect(plan.kit?.relief).toBeGreaterThan(0);
      }
      // The terrace's houses, 6 to 8 m wide: every bay of every street front is real geometry.
      for (const plan of mapped.slice(0, TERRACE.length)) {
        expect(plan.kit?.front.relief).toBe(plan.kit?.front.bays);
      }
    }
  });
});

describe('each building its own — #3334, the look check on PR #3343', () => {
  const { plans } = plansOf('town');
  const mapped = plans.slice(0, WRAPPED.length);

  it('walls a wrap in what its extrusion is walled in, in the extrusion’s own paint', () => {
    for (const plan of mapped) {
      const wrap = plan.kit;
      const wall = plan.surfaces.wall;
      if (wrap?.kind !== 'office') {
        expect(wrap?.style.skin, wall).toBe(
          wall === 'brick' ? 'brick' : wall === 'stone' || wall === 'concrete' ? 'stone' : 'render',
        );
      }
      // An awning on the wrap where the extrusion has one, and never on a house.
      expect(wrap?.style.sign === 'awning').toBe(plan.shop.awning && wrap?.kind !== 'office');
    }
    // `paintTown` keeps two neighbours' paints apart, and so their wraps' colours.
    const terrace = mapped.slice(0, TERRACE.length);
    for (let at = 1; at < terrace.length; at += 1) {
      const [before, here] = [terrace[at - 1], terrace[at]] as [FootprintPlan, FootprintPlan];
      if (before.kit?.style.skin !== here.kit?.style.skin) continue;
      expect(kitPaletteOf(here.kit?.style.skin ?? 'brick', here.paint).wall).not.toEqual(
        kitPaletteOf(before.kit?.style.skin ?? 'brick', before.paint).wall,
      );
    }
  });

  it('builds a terrace of six houses as more than one house six times', () => {
    const terrace = mapped.slice(0, TERRACE.length).map((plan) => plan.kit);
    const looks = new Set(
      terrace.map((wrap) =>
        [wrap?.style.skin, wrap?.window, wrap?.door, wrap?.cornice, wrap?.style.pilasters].join(),
      ),
    );
    expect(looks.size).toBeGreaterThanOrEqual(4);
    // And the same six on every load.
    const again = plansOf('town').plans.slice(0, TERRACE.length);
    expect(again.map((plan) => plan.kit?.window)).toEqual(terrace.map((wrap) => wrap?.window));
    expect(again.map((plan) => plan.kit?.style)).toEqual(terrace.map((wrap) => wrap?.style));
  });
});

describe('what a wrap is never drawn on — #3334', () => {
  it('leaves a footprint its house model: the brick shop stays where it fits', () => {
    const fixture = richmondStreetFixture();
    const land = landClassMask(fixture.corridor);
    const { plans } = footprintPlans(
      fixture.corridor,
      land,
      fixture.profile,
      fixture.origin,
      undefined,
      everywhere('town'),
    );
    const modelled = plans.filter((plan) => plan.model !== undefined);
    expect(modelled.length).toBeGreaterThan(0);
    for (const plan of modelled) expect(plan.kit).toBeUndefined();
    // Control: on the same street, a commercial footprint no model fits is wrapped.
    expect(plans.some((plan) => plan.model === undefined && plan.kit !== undefined)).toBe(true);
  });

  it('leaves a part, which stands on another building, and a footprint under a pitched roof', () => {
    const shop = box(1_230, 10, -26, -14);
    const one = (building: BuildingFeature): FootprintPlan | undefined =>
      plansOf('town', {}, corridorOf(overItsLowerPart(building))).plans[0];
    expect(one(buildingBeside(road, origin, [shop], 9))?.kit?.kind).toBe('shop');
    expect(
      one(buildingBeside(road, origin, [shop], 9, { minHeightMetres: 3 }))?.kit,
    ).toBeUndefined();
    const gabled = one({ ...buildingBeside(road, origin, [shop], 9), roofShape: 'gabled' });
    expect(gabled?.roof).toBe('gable');
    expect(gabled?.kit).toBeUndefined();
  });

  it('leaves a footprint round a courtyard its extrusion, whose roof keeps the courtyard open — #3350', () => {
    /** The area of `triangles` seen from above, m²: `x, ?, z` from each vertex's first floats. */
    const areaFromAbove = (triangles: Float32Array, stride: number): number => {
      let area = 0;
      for (let at = 0; at + 3 * stride <= triangles.length; at += 3 * stride) {
        const [ax, az] = [triangles[at] as number, triangles[at + 2] as number];
        const [bx, bz] = [triangles[at + stride] as number, triangles[at + stride + 2] as number];
        const [cx, cz] = [
          triangles[at + 2 * stride] as number,
          triangles[at + 2 * stride + 2] as number,
        ];
        area += Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
      }
      return area;
    };
    const one = (building: BuildingFeature): FootprintPlan => {
      const plan = plansOf('town', {}, corridorOf([building])).plans[0];
      if (plan === undefined) throw new Error('the footprint was not planned');
      return plan;
    };
    // The review's 16 m square shop, with and without a 6 m courtyard in its middle.
    const shop = box(1_230, 16, -30, -14);
    const courtyard = box(1_235, 6, -25, -19);
    const solid = one(buildingBeside(road, origin, [shop], 9));
    const holed = one(buildingBeside(road, origin, [shop, courtyard], 9));
    // The control: the solid shop is wrapped, and its wrap's roof is its extrusion's.
    expect(solid.kit?.kind).toBe('shop');
    const solidRoof = areaFromAbove(solid.triangles.roof, FOOTPRINT_VERTEX_FLOATS);
    expect(solidRoof).toBeCloseTo(256, 0);
    expect(areaFromAbove(solid.kit?.roof ?? new Float32Array(), 3)).toBeCloseTo(solidRoof, 1);
    // Its extrusion keeps the courtyard open: 36 m² less roof.
    const holedRoof = areaFromAbove(holed.triangles.roof, FOOTPRINT_VERTEX_FLOATS);
    expect(holedRoof).toBeCloseTo(256 - 36, 0);
    // So it is not wrapped: a wrap's roof is the outer ring's and would roof the courtyard over.
    expect(holed.kit).toBeUndefined();
    // And it is the same extrusion as with the lever off: the wrap is all that changed.
    const off = plansOf(
      'town',
      { facadeKit: false },
      corridorOf([buildingBeside(road, origin, [shop, courtyard], 9)]),
    );
    expect(planFingerprint([holed])).toBe(planFingerprint(off.plans.slice(0, 1)));
  });
});

describe('a mapped wall colour on a wrap of brick or stone — #3352', () => {
  /** The entry of `list` nearest `colour`, each entry first taken through `drawn`; the lower on a tie. */
  const nearestOf = (list: readonly Rgb[], colour: Rgb, drawn: (each: Rgb) => Rgb): number => {
    let best = 0;
    let least = Infinity;
    list.forEach((each, at) => {
      const [r, g, b] = drawn(each);
      const distance = (r - colour[0]) ** 2 + (g - colour[1]) ** 2 + (b - colour[2]) ** 2;
      if (distance < least) {
        least = distance;
        best = at;
      }
    });
    return best;
  };
  /** A brick shade as it is drawn: times the kit's brick picture. */
  const asBrick = (shade: Rgb): Rgb => [
    shade[0] * KIT_BRICK_PICTURE[0],
    shade[1] * KIT_BRICK_PICTURE[1],
    shade[2] * KIT_BRICK_PICTURE[2],
  ];
  /** The review's shop, its walls tagged `material` and, where `colour` is a palette index, coloured. */
  const shopOf = (material: string, colour: number | null): FootprintPlan => {
    const building = {
      ...buildingBeside(road, origin, [box(1_230, 10, -26, -14)], 9),
      wallMaterial: material,
      wallColour: colour,
    } as BuildingFeature;
    const plan = plansOf('town', {}, corridorOf([building])).plans[0];
    if (plan?.kit === undefined) throw new Error('the shop was not wrapped');
    return plan;
  };
  const wallOf = (plan: FootprintPlan): readonly number[] => {
    const wrap = plan.kit;
    if (wrap === undefined) throw new Error('the plan is not wrapped');
    return kitPaletteOf(wrap.style.skin, plan.paint, wrap.wallShade).wall;
  };

  it('walls a brick shop in the kit’s brick shade nearest its mapped colour, for every colour of the palette', () => {
    let moved = 0;
    MAPPED_PALETTE.forEach((colour, index) => {
      const plan = shopOf('brick', index);
      const label = String(index);
      expect(plan.kit?.style.skin, label).toBe('brick');
      // The extrusion still wears its own nearest paint, of its own list.
      expect(plan.paint.wall, label).toBe(mappedPaintEntry('brick', false, index));
      const nearest = nearestOf(KIT_BRICK_SHADES, colour, asBrick);
      expect(wallOf(plan), label).toEqual(KIT_BRICK_SHADES[nearest]);
      // Not the shade the extrusion's entry indexes, where that is another.
      if (nearest !== plan.paint.wall % KIT_BRICK_SHADES.length) moved += 1;
    });
    // The review's case: a white brick shop is the palest shade, buff, and its extrusion's
    // entry would have walled it in the warm orange.
    const white = shopOf('brick', 0);
    expect(wallOf(white)).toEqual(KIT_BRICK_SHADES[1]);
    expect(KIT_BRICK_SHADES[white.paint.wall % KIT_BRICK_SHADES.length]).toEqual(
      KIT_BRICK_SHADES[3],
    );
    expect(moved).toBeGreaterThan(0);
    // The control: untagged, its wall is the shade its seeded entry indexes.
    const untagged = shopOf('brick', null);
    expect(untagged.kit?.wallShade).toBeUndefined();
    expect(wallOf(untagged)).toEqual(
      KIT_BRICK_SHADES[untagged.paint.wall % KIT_BRICK_SHADES.length],
    );
  });

  it('walls a stone shop (concrete, which the kit wraps in stone) in the stone nearest its mapped colour', () => {
    MAPPED_PALETTE.forEach((colour, index) => {
      const plan = shopOf('concrete', index);
      expect(plan.kit?.style.skin, String(index)).toBe('stone');
      const nearest = nearestOf(KIT_STONE_PAINTS, colour, (stone) => stone);
      const wall = wallOf(plan);
      // Over the neutral grey the pipeline bakes a stone at: the albedo the chart names.
      const stone = KIT_STONE_PAINTS[nearest] as Rgb;
      wall.forEach((channel, at) => {
        expect(channel * 0.8, String(index)).toBeCloseTo(stone[at] as number, 6);
      });
    });
  });

  it('keeps a mapped colour’s wrap apart from its neighbours’ wraps, as `paintTown` keeps their paints', () => {
    // Seven brick houses in a row, the middle one tagged each colour in turn.
    const widths = [6, 7, 6, 8, 6, 7, 6];
    for (let colour = 0; colour < MAPPED_PALETTE.length; colour += 1) {
      const buildings: BuildingFeature[] = [];
      let along = 1_100;
      widths.forEach((width, at) => {
        buildings.push({
          ...buildingBeside(road, origin, [box(along, width, 14, 26)], 9),
          wallMaterial: 'brick',
          wallColour: at === 3 ? colour : null,
        });
        along += width;
      });
      const houses = plansOf('town', {}, corridorOf(buildings)).plans.slice(0, widths.length);
      for (const plan of houses) expect(plan.kit?.style.skin).toBe('brick');
      expect(houses[3]?.kit?.wallShade).toBeDefined();
      // Within `paintTown`'s 30 m, no two wraps are walled alike: five shades, and at most
      // five houses within reach of any.
      for (let a = 0; a < houses.length; a += 1) {
        for (let b = a + 1; b < houses.length; b += 1) {
          const [one, two] = [houses[a], houses[b]] as [FootprintPlan, FootprintPlan];
          const apart = Math.hypot(
            one.centroid.x - two.centroid.x,
            one.centroid.z - two.centroid.z,
          );
          if (apart > 30) continue;
          expect(wallOf(one), `${String(colour)}: ${String(a)} and ${String(b)}`).not.toEqual(
            wallOf(two),
          );
        }
      }
      // And the extrusions' paints are what they are with the lever off: only the wraps moved.
      const off = plansOf('town', { facadeKit: false }, corridorOf(buildings)).plans;
      expect(houses.map((plan) => plan.paint)).toEqual(
        off.slice(0, widths.length).map((plan) => plan.paint),
      );
    }
  });
});

describe('a wrap’s door, where the plan’s front step is — #3351', () => {
  /**
   * The door's bay of `plan`'s wrap, read off its runs: where its middle is, the wall's
   * direction, and how wide it is, metres. `undefined` where no run is its door.
   */
  const doorBayOf = (
    plan: FootprintPlan,
  ): { x: number; z: number; ax: number; az: number; width: number } | undefined => {
    const wrap = plan.kit;
    if (wrap === undefined) return undefined;
    const door = kitPieceIndex(wrap.door);
    for (let run = 0; run < wrap.runs.length / KIT_RUN_FLOATS; run += 1) {
      const at = run * KIT_RUN_FLOATS;
      if (wrap.runs[at] !== door) continue;
      // A door is one bay: never a run of more than one.
      expect(wrap.runs[at + 9]).toBe(1);
      return {
        x: wrap.runs[at + 2] as number,
        z: wrap.runs[at + 4] as number,
        ax: wrap.runs[at + 5] as number,
        az: wrap.runs[at + 6] as number,
        width: (wrap.runs[at + 7] as number) * (KIT_PIECES[door] as { width: number }).width,
      };
    }
    return undefined;
  };

  /** How far along the wall the front step is from the middle of the door's bay, metres. */
  const stepFromDoor = (plan: FootprintPlan): { off: number; width: number } => {
    const step = plan.frontStep;
    const bay = doorBayOf(plan);
    if (step === undefined || bay === undefined) throw new Error('no front step or no door');
    return {
      off: Math.abs((step.x - bay.x) * bay.ax + (step.z - bay.z) * bay.az),
      width: bay.width,
    };
  };

  it('puts the door’s bay round the front step on a door’s wall of an odd and of an even number of bays', () => {
    // A terrace of fronts 6 to 12 m wide, which 2 m bays cut into 3, 4, 5, 6, 4, 5 and 6.
    const widths = [6, 8, 10, 12, 7, 9, 11];
    expect(new Set(widths.map((width) => bayCount(width) % 2))).toEqual(new Set([0, 1]));
    const buildings: BuildingFeature[] = [];
    let along = 1_100;
    for (const width of widths) {
      buildings.push(buildingBeside(road, origin, [box(along, width, 14, 26)], 9));
      along += width;
    }
    const { plans } = plansOf('town', {}, corridorOf(buildings));
    const houses = plans.slice(0, widths.length);
    houses.forEach((plan, at) => {
      const label = `${String(widths[at])} m`;
      expect(plan.kit?.kind, label).toBe('townhouse');
      const { off, width } = stepFromDoor(plan);
      // Inside the door's bay; and a doorstep, which is before the extrusion's door, on its
      // middle. A porch's steps may be off the door (`porch.ts` §`stepsAt`).
      expect(off, label).toBeLessThanOrEqual(width / 2);
      if (plan.frontStep?.kind === 'doorstep') expect(off, label).toBeLessThan(0.01);
    });
    // Both a doorstep and a porch's steps are among them.
    expect(new Set(houses.map((plan) => plan.frontStep?.kind))).toEqual(
      new Set(['doorstep', 'porch-step']),
    );
  });

  it('holds on every wrapped plan with a front step, on the terrace and the Richmond streets', () => {
    let seen = 0;
    for (const fixture of [terraceStreetFixture(), richmondStreetFixture()]) {
      const { plans } = footprintPlans(
        fixture.corridor,
        landClassMask(fixture.corridor),
        fixture.profile,
        fixture.origin,
        undefined,
        everywhere('town'),
      );
      for (const plan of plans) {
        if (plan.kit === undefined || plan.frontStep === undefined) continue;
        if (doorBayOf(plan) === undefined) continue;
        const { off, width } = stepFromDoor(plan);
        expect(off).toBeLessThanOrEqual(width / 2);
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(10);
  });
});
