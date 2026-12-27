// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `buildings.ts` — doors, windows, eaves, chimneys and a second proportion for
 * every building, #500.
 *
 * Every claim #500 makes a criterion of is asserted against the TRIANGLES the
 * plan builds, not against the table of openings it also returns: a table can
 * say a window is recessed while the geometry draws it flush with the wall,
 * and the geometry is what a rider sees. The table is read only to say WHERE
 * to look.
 */

import { describe, expect, it } from 'vitest';

import {
  BUILDING_ROLES,
  BUILDING_VARIANTS,
  BUILT_KINDS,
  DOOR,
  FIRST_FLOOR_METRES,
  FRAME_PROJECTION_METRES,
  FRAME_WIDTH_METRES,
  LOT_PORCH,
  OPENING_RECESS_METRES,
  PLINTH_TOP_METRES,
  SILL_HEIGHTS,
  SILL_PROJECTION_METRES,
  WINDOW,
  buildingPlan,
  doorFlight,
  DOOR_FLIGHT,
  planTriangles,
  type BuildingPlan,
  type BuildingRole,
  type BuiltKind,
  type PlannedOpening,
  type Point,
} from './buildings';
import { HOUSE_DOOR_RISE_METRES } from './house-footing';
import { FRONT_PORCH, porchTriangleCount } from './porch';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import {
  LOT_PORCH_FOOTPRINT,
  LOT_PORCH_VARIANT,
  STRUCTURE_FOOTPRINTS,
  footingOnWay,
  structuresAt,
} from './settlements';
import { corridorOrigin } from './terrain';

const VARIANTS = Array.from({ length: BUILDING_VARIANTS }, (_, variant) => variant);

/** Every plan there is: each built kind in each of its shapes. */
const PLANS: readonly BuildingPlan[] = BUILT_KINDS.flatMap((kind) =>
  VARIANTS.map((variant) => buildingPlan(kind, variant)),
);

/** A plan's triangles in one role, as corner triples. */
function trianglesOf(plan: BuildingPlan, role: BuildingRole): (readonly [Point, Point, Point])[] {
  const flat = plan.triangles[role];
  const found: (readonly [Point, Point, Point])[] = [];
  for (let at = 0; at + 8 < flat.length; at += 9) {
    const corner = (offset: number): Point => [
      flat[at + offset] as number,
      flat[at + offset + 1] as number,
      flat[at + offset + 2] as number,
    ];
    found.push([corner(0), corner(3), corner(6)]);
  }
  return found;
}

/** A triangle's normal, from its winding — the side a back-face-culling material draws. */
function normalOf([a, b, c]: readonly [Point, Point, Point]): Point {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const n: Point = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const length = Math.hypot(...n);
  return [n[0] / length, n[1] / length, n[2] / length];
}

const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A point in an opening's face's own coordinates: along it, up it, and out from it. */
function inFace(opening: PlannedOpening, point: Point): { u: number; v: number; w: number } {
  const offset: Point = [
    point[0] - opening.face.origin[0],
    point[1] - opening.face.origin[1],
    point[2] - opening.face.origin[2],
  ];
  return { u: dot(offset, opening.face.right), v: offset[1], w: dot(offset, opening.face.normal) };
}

/** The rectangle an opening's outline stands in. */
function boundsOf(opening: PlannedOpening): { u0: number; u1: number; v0: number; v1: number } {
  const us = opening.outline.map(([u]) => u);
  const vs = opening.outline.map(([, v]) => v);
  return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}

/** Every vertex of a role that lies over an opening — inside its outline's rectangle, near its wall. */
function verticesOver(
  plan: BuildingPlan,
  role: BuildingRole,
  opening: PlannedOpening,
  margin = 0,
): { u: number; v: number; w: number }[] {
  const bounds = boundsOf(opening);
  const eps = 1e-6;
  return trianglesOf(plan, role)
    .flat()
    .map((point) => inFace(opening, point))
    .filter(
      ({ u, v, w }) =>
        u >= bounds.u0 - margin - eps &&
        u <= bounds.u1 + margin + eps &&
        v >= bounds.v0 - margin - eps &&
        v <= bounds.v1 + margin + eps &&
        Math.abs(w) < 0.4,
    );
}

const FRONT: Point = [0, 0, 1];
const facesFront = (opening: PlannedOpening): boolean => dot(opening.face.normal, FRONT) > 0.999;

describe('every building has openings on its road-facing side — #500', () => {
  const front = (kind: BuiltKind, variant: number): readonly PlannedOpening[] =>
    buildingPlan(kind, variant).openings.filter(facesFront);

  it('gives a house a door and windows on its front, in both its shapes', () => {
    for (const variant of VARIANTS) {
      const openings = front('building', variant);
      expect(
        openings.filter((each) => each.kind === 'door'),
        String(variant),
      ).toHaveLength(1);
      expect(
        openings.filter((each) => each.kind === 'window').length,
        String(variant),
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('gives a barn a pair of great doors on its front', () => {
    for (const variant of VARIANTS) {
      const doors = front('barn', variant).filter((each) => each.kind === 'door');
      const widest = Math.max(...doors.map((each) => boundsOf(each).u1 - boundsOf(each).u0));
      expect(widest, String(variant)).toBeGreaterThanOrEqual(3);
    }
  });

  it('gives a church a tall arched window on its front', () => {
    for (const variant of VARIANTS) {
      const tall = front('church', variant).filter((each) => {
        const bounds = boundsOf(each);
        return (
          each.kind === 'window' &&
          each.arched &&
          bounds.v1 - bounds.v0 >= 2 * (bounds.u1 - bounds.u0)
        );
      });
      expect(tall.length, String(variant)).toBeGreaterThan(0);
    }
  });

  it('gives a row of shops a shopfront: a wide pane at ground level', () => {
    for (const variant of VARIANTS) {
      const shopfronts = front('shop-row', variant).filter((each) => {
        const bounds = boundsOf(each);
        return each.kind === 'window' && bounds.v0 < 1.2 && bounds.u1 - bounds.u0 >= 3;
      });
      expect(shopfronts.length, String(variant)).toBeGreaterThanOrEqual(2);
    }
  });

  it('leaves the shed plain, as decided', () => {
    // #500 allows it, stated as a decision in `buildings.ts` §`shed`: a field
    // shed is open on the side away from the road. Pinned, so a door that
    // arrives on one arrives on purpose.
    for (const variant of VARIANTS) {
      expect(buildingPlan('shed', variant).openings).toEqual([]);
    }
  });

  it('draws that glass and those doors facing the road, in the triangles themselves', () => {
    // The table above says an opening is there; this says something is DRAWN
    // there, facing +z, so a culling material shows it to the road.
    for (const kind of ['building', 'church', 'shop-row'] as const) {
      for (const variant of VARIANTS) {
        const plan = buildingPlan(kind, variant);
        const facing = trianglesOf(plan, 'glass').filter(
          (triangle) => dot(normalOf(triangle), FRONT) > 0.999,
        );
        expect(facing.length, `${kind} ${String(variant)}`).toBeGreaterThan(0);
      }
    }
    for (const variant of VARIANTS) {
      const doors = trianglesOf(buildingPlan('barn', variant), 'door').filter(
        (triangle) => dot(normalOf(triangle), FRONT) > 0.999,
      );
      expect(doors.length, String(variant)).toBeGreaterThan(0);
    }
  });
});

describe('openings are recessed and framed — #500', () => {
  it('sets every pane and every door leaf behind its wall, by the recess, facing out', () => {
    let checked = 0;
    for (const plan of PLANS) {
      for (const opening of plan.openings) {
        const role = opening.kind === 'window' ? 'glass' : 'door';
        const leaf = verticesOver(plan, role, opening).filter(({ w }) => w < 0.2);
        expect(leaf.length, `${plan.kind} ${opening.kind}`).toBeGreaterThanOrEqual(3);
        for (const { w } of leaf) {
          expect(w, `${plan.kind} ${opening.kind}`).toBeCloseTo(-OPENING_RECESS_METRES, 6);
        }
        checked += 1;
      }
      for (const triangle of [...trianglesOf(plan, 'glass'), ...trianglesOf(plan, 'door')]) {
        // Facing out of its wall, so a culling material draws it to the road.
        expect(
          plan.openings.some((opening) => dot(normalOf(triangle), opening.face.normal) > 0.999),
          plan.kind,
        ).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(40);
    // #500: "recessed about 8–10 cm". A pane at zero is a decal.
    expect(OPENING_RECESS_METRES).toBeGreaterThanOrEqual(0.08);
    expect(OPENING_RECESS_METRES).toBeLessThanOrEqual(0.1);
  });

  it('lines every opening with a reveal from the frame back to the pane', () => {
    for (const plan of PLANS) {
      for (const opening of plan.openings) {
        const reveal = verticesOver(plan, 'wall', opening).filter(
          ({ w }) => w < -OPENING_RECESS_METRES / 2,
        );
        expect(reveal.length, `${plan.kind} ${opening.kind}`).toBeGreaterThan(0);
      }
    }
  });

  it('stands every frame proud of its wall, and every window’s sill further', () => {
    for (const plan of PLANS) {
      for (const opening of plan.openings) {
        const bounds = boundsOf(opening);
        const label = `${plan.kind} ${String(plan.variant)} ${opening.kind}`;
        const near = (point: Point): boolean => {
          const { u, v } = inFace(opening, point);
          const reach = FRAME_WIDTH_METRES + 0.1;
          return (
            u > bounds.u0 - reach &&
            u < bounds.u1 + reach &&
            v > bounds.v0 - reach &&
            v < bounds.v1 + reach
          );
        };
        const joinery = trianglesOf(plan, 'joinery').filter((triangle) => triangle.every(near));
        // The frame's FACE: joinery facing out of the wall, every corner at the
        // projection, around the sides and the head — at least two triangles an edge.
        const face = joinery.filter(
          (triangle) =>
            dot(normalOf(triangle), opening.face.normal) > 0.999 &&
            triangle.every(
              (point) =>
                Math.abs(inFace(opening, point).w - FRAME_PROJECTION_METRES) < 1e-6 &&
                inFace(opening, point).v > bounds.v0 - 1e-6,
            ),
        );
        expect(face.length, label).toBeGreaterThanOrEqual(2 * 3);
        if (opening.kind === 'window') {
          // The sill: a face below the opening, facing out, further out than the frame.
          const sill = joinery.filter(
            (triangle) =>
              dot(normalOf(triangle), opening.face.normal) > 0.999 &&
              triangle.every(
                (point) =>
                  Math.abs(inFace(opening, point).w - SILL_PROJECTION_METRES) < 1e-6 &&
                  inFace(opening, point).v <= bounds.v0 + 1e-6,
              ),
          );
          expect(sill.length, label).toBeGreaterThanOrEqual(2);
        }
      }
    }
    expect(FRAME_PROJECTION_METRES).toBeGreaterThan(0);
    expect(SILL_PROJECTION_METRES).toBeGreaterThan(FRAME_PROJECTION_METRES);
    expect(SILL_PROJECTION_METRES).toBeCloseTo(0.05, 6);
  });

  it('cuts the wall where the opening is, rather than drawing a window over it', () => {
    // A decal in its other form: the pane recessed, and the wall still drawn
    // across its front. No wall triangle in the wall's own face may cover the
    // middle of an opening.
    for (const plan of PLANS) {
      for (const opening of plan.openings) {
        const bounds = boundsOf(opening);
        const middle = { u: (bounds.u0 + bounds.u1) / 2, v: (bounds.v0 + bounds.v1) / 2 };
        expect(coveredBy(plan, opening, middle), `${plan.kind} ${opening.kind}`).toBe(false);
      }
    }
  });
});

/** Whether a wall triangle in an opening's own face covers a point of that face. */
function coveredBy(
  plan: BuildingPlan,
  opening: PlannedOpening,
  at: { readonly u: number; readonly v: number },
): boolean {
  return trianglesOf(plan, 'wall').some((triangle) => {
    const [a, b, c] = triangle.map((point) => inFace(opening, point)) as [
      ReturnType<typeof inFace>,
      ReturnType<typeof inFace>,
      ReturnType<typeof inFace>,
    ];
    if (![a, b, c].every(({ w }) => Math.abs(w) < 1e-6)) return false;
    const side = (p: typeof a, q: typeof a): number =>
      (q.u - p.u) * (at.v - p.v) - (q.v - p.v) * (at.u - p.u);
    const [ab, bc, ca] = [side(a, b), side(b, c), side(c, a)];
    return (ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0);
  });
}

describe('openings are laid out in metres — #500', () => {
  it('gives every house window the same size, and one sill height a storey', () => {
    const windows = VARIANTS.flatMap((variant) =>
      buildingPlan('building', variant).openings.filter((each) => each.kind === 'window'),
    );
    expect(windows.length).toBeGreaterThan(10);
    for (const opening of windows) {
      const bounds = boundsOf(opening);
      expect(bounds.u1 - bounds.u0).toBeCloseTo(WINDOW.width, 6);
      expect(bounds.v1 - bounds.v0).toBeCloseTo(WINDOW.height, 6);
      expect(
        SILL_HEIGHTS.some((sill) => Math.abs(bounds.v0 - sill) < 1e-6),
        String(bounds.v0),
      ).toBe(true);
    }
    // Both storeys are used, so "one sill height a storey" is not one storey.
    expect(new Set(windows.map((each) => boundsOf(each).v0.toFixed(3))).size).toBe(2);
    for (const opening of VARIANTS.flatMap((variant) =>
      buildingPlan('building', variant).openings.filter((each) => each.kind === 'door'),
    )) {
      const bounds = boundsOf(opening);
      expect(bounds.u1 - bounds.u0).toBeCloseTo(DOOR.width, 6);
      expect(bounds.v0).toBeCloseTo(PLINTH_TOP_METRES, 6);
    }
    expect(FIRST_FLOOR_METRES).toBeGreaterThan(SILL_HEIGHTS[0] + WINDOW.height);
    expect(FIRST_FLOOR_METRES).toBeLessThan(SILL_HEIGHTS[1]);
  });

  it('keeps every opening and its frame inside its wall, off the ground and clear of every floor', () => {
    let checked = 0;
    for (const plan of PLANS) {
      for (const opening of plan.openings) {
        const bounds = boundsOf(opening);
        const label = `${plan.kind} ${String(plan.variant)} ${opening.kind} at ${bounds.u0.toFixed(2)}`;
        const below = opening.kind === 'window' ? 0.07 : 0;
        expect(bounds.u0 - FRAME_WIDTH_METRES, label).toBeGreaterThanOrEqual(opening.wall.uMin);
        expect(bounds.u1 + FRAME_WIDTH_METRES, label).toBeLessThanOrEqual(opening.wall.uMax);
        expect(bounds.v1 + FRAME_WIDTH_METRES, label).toBeLessThanOrEqual(opening.wall.vMax);
        expect(bounds.v0 - below, label).toBeGreaterThanOrEqual(opening.wall.vMin);
        expect(bounds.v0, label).toBeGreaterThanOrEqual(PLINTH_TOP_METRES);
        for (const floor of opening.floors) {
          const crosses = bounds.v0 - below < floor && bounds.v1 + FRAME_WIDTH_METRES > floor;
          expect(crosses, `${label} crosses the floor at ${String(floor)}`).toBe(false);
        }
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  it('never lets two openings on one wall run into each other, frames included', () => {
    for (const plan of PLANS) {
      plan.openings.forEach((first, index) => {
        for (const second of plan.openings.slice(index + 1)) {
          if (dot(first.face.normal, second.face.normal) < 0.999) continue;
          if (
            Math.abs(
              dot(first.face.origin, first.face.normal) -
                dot(second.face.origin, second.face.normal),
            ) > 1e-6
          )
            continue;
          const a = boundsOf(first);
          const b = boundsOf(second);
          const shift = inFace(first, second.face.origin).u;
          const gap = FRAME_WIDTH_METRES * 2;
          const apart =
            a.u1 + gap <= b.u0 + shift ||
            b.u1 + shift + gap <= a.u0 ||
            a.v1 + gap <= b.v0 ||
            b.v1 + gap <= a.v0;
          expect(apart, `${plan.kind} ${String(plan.variant)}`).toBe(true);
        }
      });
    }
  });
});

describe('which windows a house has is seeded and stateless — #500', () => {
  it('builds the same shape every time it is asked', () => {
    for (const kind of BUILT_KINDS) {
      for (const variant of VARIANTS) {
        expect(buildingPlan(kind, variant)).toEqual(buildingPlan(kind, variant));
      }
    }
  });

  it('reads a variant past its shapes as a belt does, modulo them', () => {
    // `settlements.ts` draws a variant from six slots; a belt folds it onto the
    // shapes it has, and so does the plan.
    for (let slot = 0; slot < 6; slot += 1) {
      expect(buildingPlan('building', slot)).toEqual({
        ...buildingPlan('building', slot % BUILDING_VARIANTS),
        variant: slot % BUILDING_VARIANTS,
      });
    }
  });

  it('gives a house the same shape on every build of the world, and both shapes across a village', () => {
    // The variant is `settlements.ts`' own, drawn from `seeded.ts` on a stream
    // of its own; the shape a house wears is that variant, so it is a function
    // of where the house stands.
    const LONG = 20_000;
    const farmland = northRoute(LONG, () => 50);
    const houses = (): readonly ScatterItem[] =>
      structuresAt(farmland, corridorOrigin(farmland), scatterSeed(farmland), 0, LONG, {
        maxItems: 1_000_000,
        riderMetres: 0,
      }).filter((item) => item.kind === 'building');
    const first = houses();
    const again = houses();
    expect(first.length).toBeGreaterThan(20);
    expect(again.map((item) => item.variant)).toEqual(first.map((item) => item.variant));
    const shapes = new Set(first.map((item) => item.variant % BUILDING_VARIANTS));
    expect(shapes.size).toBe(BUILDING_VARIANTS);
  });
});

describe('detail beyond the openings — #500', () => {
  /** A role's extent, building-local. */
  const extentOf = (plan: BuildingPlan, roles: readonly BuildingRole[]) => {
    const points = roles.flatMap((role) => trianglesOf(plan, role).flat());
    const along = (axis: 0 | 1 | 2) => points.map((point) => point[axis]);
    return {
      x: [Math.min(...along(0)), Math.max(...along(0))] as const,
      y: [Math.min(...along(1)), Math.max(...along(1))] as const,
      z: [Math.min(...along(2)), Math.max(...along(2))] as const,
    };
  };

  it('overhangs the walls with the roof, by more than the lid it used to be', () => {
    // #500: "The roof currently overhangs the walls by only 0.3 m, which reads
    // as a lid on a box." Measured at the eaves along z, where the rain runs
    // off, on every pitched roof.
    for (const plan of PLANS) {
      const walls = extentOf(plan, ['wall']);
      const roof = extentOf(plan, ['roof']);
      const over = Math.max(walls.z[0] - roof.z[0], roof.z[1] - walls.z[1]);
      expect(over, `${plan.kind} ${String(plan.variant)}`).toBeGreaterThanOrEqual(0.2);
    }
    for (const variant of VARIANTS) {
      const house = buildingPlan('building', variant);
      const walls = extentOf(house, ['wall']);
      const roof = extentOf(house, ['roof']);
      expect(roof.z[1] - walls.z[1]).toBeGreaterThanOrEqual(0.45);
      // At the verge, less the 3 cm a side window's reveal stands out with its frame.
      expect(roof.x[1] - walls.x[1]).toBeGreaterThanOrEqual(0.35);
    }
  });

  it('puts a chimney on every house, standing above its ridge', () => {
    for (const variant of VARIANTS) {
      const house = buildingPlan('building', variant);
      expect(house.triangles.chimney.length).toBeGreaterThan(0);
      expect(extentOf(house, ['chimney']).y[1]).toBeGreaterThan(extentOf(house, ['ridge']).y[1]);
    }
  });

  it('caps every pitched roof with a ridge, and stands every building on a plinth', () => {
    for (const plan of PLANS) {
      const label = `${plan.kind} ${String(plan.variant)}`;
      expect(plan.triangles.plinth.length, label).toBeGreaterThan(0);
      const plinth = extentOf(plan, ['plinth']);
      expect(plinth.y[1], label).toBeCloseTo(PLINTH_TOP_METRES, 6);
      // A shed's roof is a single pitch, which has no ridge to cap.
      if (plan.kind !== 'shed') expect(plan.triangles.ridge.length, label).toBeGreaterThan(0);
    }
  });

  it('gives every kind two proportions, so a farmstead is not one house repeated', () => {
    for (const kind of BUILT_KINDS) {
      const [first, second] = VARIANTS.map((variant) =>
        extentOf(buildingPlan(kind, variant), BUILDING_ROLES),
      );
      const differs = (['x', 'y', 'z'] as const).some(
        (axis) =>
          Math.abs(
            (first?.[axis][1] ?? 0) -
              (first?.[axis][0] ?? 0) -
              ((second?.[axis][1] ?? 0) - (second?.[axis][0] ?? 0)),
          ) >= 0.5,
      );
      expect(differs, kind).toBe(true);
    }
  });
});

describe('what the detail may cost, and where it may stand — #500', () => {
  it('keeps every vertex of every shape inside the footprint `settlements.ts` keeps clear', () => {
    // Which is why the arrangement does not move: a shape that outgrew its
    // footprint would stand its eaves over ground the placement never checked.
    for (const plan of PLANS) {
      for (const role of BUILDING_ROLES) {
        // #1589: a lot's porch reaches its own, wider footprint, which `lotsAt` checks for it.
        const porch = role === 'porch' || role === 'porch-roof';
        const footprint = porch ? LOT_PORCH_FOOTPRINT : STRUCTURE_FOOTPRINTS[plan.kind];
        for (const [x, y, z] of trianglesOf(plan, role).flat()) {
          const label = `${plan.kind} ${String(plan.variant)} ${role}`;
          // #4810: the way up to a door the base has raised goes down past the front, under its floor.
          if (role === 'plinth' && plan.kind === 'building' && y < 0 && z > footprint.front) {
            expect(z, label).toBeLessThan(6);
            expect(Math.abs(x), label).toBeLessThan(2);
            continue;
          }
          expect(Math.abs(x), label).toBeLessThanOrEqual(footprint.x + 1e-9);
          expect(z, label).toBeGreaterThanOrEqual(footprint.back - 1e-9);
          expect(z, label).toBeLessThanOrEqual(footprint.front + 1e-9);
        }
      }
    }
  });

  it('draws no triangle with no area', () => {
    for (const plan of PLANS) {
      for (const role of BUILDING_ROLES) {
        for (const triangle of trianglesOf(plan, role)) {
          expect(Number.isFinite(normalOf(triangle)[0]), `${plan.kind} ${role}`).toBe(true);
        }
      }
    }
  });

  it('counts its own triangles', () => {
    for (const plan of PLANS) {
      expect(planTriangles(plan)).toBe(
        BUILDING_ROLES.reduce((sum, role) => sum + trianglesOf(plan, role).length, 0),
      );
    }
  });
});

describe('the same shapes with no openings — the browser gate’s control', () => {
  it('draws no pane, no door and no opening, and a whole wall where the windows were', () => {
    for (const kind of BUILT_KINDS) {
      for (const variant of VARIANTS) {
        const plain = buildingPlan(kind, variant, { openings: false });
        expect(plain.openings).toEqual([]);
        expect(plain.triangles.glass).toEqual([]);
        expect(plain.triangles.door).toEqual([]);
        // Where the first opening was, the plain wall is drawn.
        const cut = buildingPlan(kind, variant).openings[0];
        if (cut === undefined) continue;
        const bounds = boundsOf(cut);
        const covered = coveredBy(plain, cut, {
          u: (bounds.u0 + bounds.u1) / 2,
          v: (bounds.v0 + bounds.v1) / 2,
        });
        expect(covered, `${kind} ${String(variant)}`).toBe(true);
      }
    }
  });
});

/**
 * The supporting geometry #505's review found no test would miss: the wall
 * back over an arch, the door hood, the door step, the shop sign and the
 * barn door's batten. A footprint or an extent test passes whether each is
 * there or not, so each is looked for where it has to be.
 */
describe('the supporting detail, each where it has to be — #500', () => {
  /** Whether a face point is strictly inside a convex, counter-clockwise outline. */
  const insideOutline = (outline: readonly (readonly [number, number])[], u: number, v: number) =>
    outline.every(([pu, pv], index) => {
      const [qu, qv] = outline[(index + 1) % outline.length] as readonly [number, number];
      return (qu - pu) * (v - pv) - (qv - pv) * (u - pu) > 1e-6;
    });

  // ⚠️ **12 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice
  // for this case: under coverage on CI it took 1.5 s to 3.9 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36387309239 (the slower of the two
  // runners, a job over 1 000 s) — 78 % of that default. 12 s is about three times the slowest, so
  // a slow-down is red. It is not a hang guard: this case is synchronous and Vitest cannot
  // interrupt one, so a genuine hang is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('closes the wall over an arch, and leaves the arch itself open', () => {
    // An arched opening is cut as its rectangle and the two corners above the
    // arch filled back in. Without the fill, each corner is a hole through
    // the wall that the frame, 8 cm wide, does not cover.
    const STEPS = 24;
    let corners = 0;
    let arched = 0;
    for (const plan of PLANS) {
      for (const opening of plan.openings) {
        const bounds = boundsOf(opening);
        const label = `${plan.kind} ${String(plan.variant)} ${opening.kind}`;
        for (let i = 1; i < STEPS; i += 1) {
          for (let j = 1; j < STEPS; j += 1) {
            const u = bounds.u0 + ((bounds.u1 - bounds.u0) * i) / STEPS;
            const v = bounds.v0 + ((bounds.v1 - bounds.v0) * j) / STEPS;
            const inside = insideOutline(opening.outline, u, v);
            const outside = !inside && !insideOutline(opening.outline, u, v - 0.02);
            if (inside) {
              expect(coveredBy(plan, opening, { u, v }), `${label} open at ${u},${v}`).toBe(false);
            } else if (outside) {
              expect(coveredBy(plan, opening, { u, v }), `${label} wall at ${u},${v}`).toBe(true);
              corners += 1;
            }
          }
        }
        if (opening.arched) arched += 1;
      }
    }
    // Non-vacuity: the churches' arches are there, and so are their corners.
    expect(arched).toBeGreaterThanOrEqual(8);
    expect(corners).toBeGreaterThan(8 * 4);
  }, 12_000);

  it('puts a step before every door, reaching out past the plinth at its threshold', () => {
    let doors = 0;
    for (const plan of PLANS) {
      for (const opening of plan.openings.filter((each) => each.kind === 'door')) {
        const bounds = boundsOf(opening);
        const label = `${plan.kind} ${String(plan.variant)} door at ${bounds.u0.toFixed(2)}`;
        const tread = trianglesOf(plan, 'joinery')
          .filter((triangle) => normalOf(triangle)[1] > 0.999)
          .map((triangle) => triangle.map((point) => inFace(opening, point)))
          .filter((corners) => corners.every(({ v }) => Math.abs(v - bounds.v0) < 1e-6))
          .filter((corners) => corners.every(({ w }) => w >= -1e-6 && w <= 0.5))
          .filter((corners) => corners.some(({ u }) => u > bounds.u0 - 0.5 && u < bounds.u1 + 0.5))
          .flat();
        expect(tread.length, label).toBeGreaterThanOrEqual(6);
        expect(Math.min(...tread.map(({ u }) => u)), label).toBeLessThanOrEqual(bounds.u0);
        expect(Math.max(...tread.map(({ u }) => u)), label).toBeGreaterThanOrEqual(bounds.u1);
        expect(Math.max(...tread.map(({ w }) => w)), label).toBeGreaterThanOrEqual(0.3);
        doors += 1;
      }
    }
    expect(doors).toBeGreaterThanOrEqual(10);
  });

  it('hangs a hood over the cottage’s door, clear of the door and across it', () => {
    const cottage = buildingPlan('building', 1);
    const door = cottage.openings.find((each) => each.kind === 'door' && facesFront(each));
    expect(door).toBeDefined();
    if (door === undefined) return;
    const bounds = boundsOf(door);
    // The main roof's eaves reach 0.5 m past the wall; the hood is what stands further out.
    const hood = trianglesOf(cottage, 'roof')
      .flat()
      .map((point) => inFace(door, point))
      .filter(({ w, u }) => w > 0.6 && u > bounds.u0 - 1.5 && u < bounds.u1 + 1.5);
    expect(hood.length).toBeGreaterThan(0);
    expect(Math.min(...hood.map(({ u }) => u))).toBeLessThanOrEqual(bounds.u0);
    expect(Math.max(...hood.map(({ u }) => u))).toBeGreaterThanOrEqual(bounds.u1);
    expect(Math.max(...hood.map(({ w }) => w))).toBeGreaterThanOrEqual(0.8);
    // Over the door, not across it: every part of the hood is above its head.
    for (const { v } of hood) expect(v).toBeGreaterThan(bounds.v1);
    // And the control: the farmhouse, which has no hood, has nothing out there.
    const farmhouse = buildingPlan('building', 0);
    const farmDoor = farmhouse.openings.find((each) => each.kind === 'door' && facesFront(each));
    if (farmDoor === undefined) throw new Error('the farmhouse has no front door');
    expect(
      trianglesOf(farmhouse, 'roof')
        .flat()
        .filter((point) => inFace(farmDoor, point).w > 0.6),
    ).toEqual([]);
  });

  it('hangs a sign board across each shop’s frontage, between its openings and the first floor', () => {
    for (const variant of VARIANTS) {
      const plan = buildingPlan('shop-row', variant);
      const ground = plan.openings.filter((each) => facesFront(each) && boundsOf(each).v0 < 1.2);
      expect(ground.length, String(variant)).toBeGreaterThanOrEqual(4);
      for (const opening of ground) {
        const bounds = boundsOf(opening);
        const label = `${String(variant)} ${opening.kind} at ${bounds.u0.toFixed(2)}`;
        const floor = Math.min(...opening.floors.filter((each) => each > bounds.v1));
        const board = trianglesOf(plan, 'joinery')
          .filter((triangle) => dot(normalOf(triangle), opening.face.normal) > 0.999)
          .map((triangle) => triangle.map((point) => inFace(opening, point)))
          .filter((corners) =>
            corners.every(
              ({ v, w }) =>
                v > bounds.v1 + FRAME_WIDTH_METRES && v < floor && w > FRAME_PROJECTION_METRES,
            ),
          )
          .filter((corners) => corners.some(({ u }) => u >= bounds.u0 - 1 && u <= bounds.u1 + 1))
          .flat();
        expect(board.length, label).toBeGreaterThanOrEqual(6);
        expect(Math.min(...board.map(({ u }) => u)), label).toBeLessThanOrEqual(bounds.u0);
        expect(Math.max(...board.map(({ u }) => u)), label).toBeGreaterThanOrEqual(bounds.u1);
      }
    }
  });

  it('divides a barn’s great doors into two leaves with a batten, in both its shapes', () => {
    for (const variant of VARIANTS) {
      const plan = buildingPlan('barn', variant);
      const great = plan.openings.filter(
        (each) => facesFront(each) && boundsOf(each).u1 - boundsOf(each).u0 >= 3,
      );
      expect(great, String(variant)).toHaveLength(1);
      for (const opening of great) {
        const bounds = boundsOf(opening);
        const middle = (bounds.u0 + bounds.u1) / 2;
        const batten = trianglesOf(plan, 'joinery')
          .filter((triangle) => dot(normalOf(triangle), opening.face.normal) > 0.999)
          .map((triangle) => triangle.map((point) => inFace(opening, point)))
          .filter((corners) =>
            corners.every(
              ({ u, w }) =>
                Math.abs(u - middle) < 0.1 && w > -OPENING_RECESS_METRES + 1e-6 && w < 0,
            ),
          )
          .flat();
        expect(batten.length, String(variant)).toBeGreaterThanOrEqual(3);
        expect(Math.min(...batten.map(({ v }) => v))).toBeLessThanOrEqual(bounds.v0 + 1e-6);
        expect(Math.max(...batten.map(({ v }) => v))).toBeGreaterThanOrEqual(bounds.v1 - 1e-6);
      }
    }
  });
});

describe('the way up to a raised house’s door — #4810', () => {
  it.each([0, 1])(
    'slopes from the door’s step to as far down as its flight of steps does, variant %d',
    (variant) => {
      const plan = buildingPlan('building', variant);
      const front = STRUCTURE_FOOTPRINTS.building.front;
      const out = trianglesOf(plan, 'plinth')
        .flat()
        .filter(([, y, z]) => y < 0 && z > front);
      expect(out.length).toBeGreaterThan(0);
      for (const [, y, z] of out) {
        // As far out as the near plane is told a structure's front comes, and no further.
        expect(z).toBeCloseTo(5.95, 9);
        expect(y).toBeCloseTo(-HOUSE_DOOR_RISE_METRES, 9);
      }
    },
  );

  /**
   * Whether a ray from outside meets a face of the plan that faces it, before it
   * has gone `within` metres: what a back-face-culling material stops it at.
   */
  const stopped = (plan: BuildingPlan, from: Point, along: Point, within: number): boolean =>
    BUILDING_ROLES.flatMap((role) => trianglesOf(plan, role)).some((triangle) => {
      const [a, b, c] = triangle;
      const normal = normalOf(triangle);
      const towards = dot(normal, along);
      if (towards > -1e-9) return false;
      const far = dot(normal, [a[0] - from[0], a[1] - from[1], a[2] - from[2]]) / towards;
      if (far < 0 || far > within) return false;
      const at = [0, 1, 2].map(
        (axis) => (from[axis] as number) + far * (along[axis] as number),
      ) as unknown as Point;
      return [
        [a, b],
        [b, c],
        [c, a],
      ].every(([p, q]) => {
        const [edge, to] = [p, at].map((end, which) =>
          [0, 1, 2].map((axis) =>
            which === 0
              ? ((q as Point)[axis] as number) - ((p as Point)[axis] as number)
              : (end as Point)[axis]! - ((p as Point)[axis] as number),
          ),
        ) as [number[], number[]];
        const turned: Point = [
          edge[1]! * to[2]! - edge[2]! * to[1]!,
          edge[2]! * to[0]! - edge[0]! * to[2]!,
          edge[0]! * to[1]! - edge[1]! * to[0]!,
        ];
        return dot(turned, normal) >= -1e-9;
      });
    });

  it.each([0, 1])(
    'is closed from the house’s base out, on each side and under its step, variant %d — #4949',
    (variant) => {
      const built = buildingPlan('building', variant);
      // Without a lot's front porch, which stands round the way up and hides it where one is drawn.
      const plan = { ...built, triangles: { ...built.triangles, porch: [], 'porch-roof': [] } };
      const door = plan.openings.find((each) => each.kind === 'door' && facesFront(each));
      if (door === undefined) throw new Error('no door');
      const { u0, u1 } = boundsOf(door);
      const middle = (u0 + u1) / 2;
      const wall = door.face.origin[2];
      const [half, edge] = [0.65, wall + 0.35];
      const [foot, slope] = [-HOUSE_DOOR_RISE_METRES, 2.4 / (5.95 - edge)];
      let asked = 0;
      for (let z = wall + 0.045; z < 5.9; z += 0.03) {
        const top = z < edge ? 0.29 : -0.05 - (z - edge) * slope;
        for (let y = foot + 0.01; y < top - 0.01; y += 0.04) {
          asked += 1;
          for (const side of [-1, 1]) {
            // From 1 m off that side, and stopped at that side and not the far one's back.
            const from: Point = [middle + side * (half + 1), y, z];
            expect(stopped(plan, from, [-side, 0, 0], 1.02), `${String(z)} ${String(y)}`).toBe(
              true,
            );
          }
        }
      }
      expect(asked).toBeGreaterThan(1_000);
      // And from before it: nothing open between the foot of the step and the slope.
      for (let y = foot + 0.01; y < 0.3; y += 0.01) {
        const on = y < -0.05 ? edge + (-0.05 - y) / slope : edge;
        expect(stopped(plan, [middle, y, 7], [0, 0, -1], 7 - on + 1e-6), String(y)).toBe(true);
      }
      // The control: beside it is open as far as the base, over the slope as far as the step.
      expect(stopped(plan, [middle + half + 0.5, -1, 7], [0, 0, -1], 7 - edge)).toBe(false);
      expect(stopped(plan, [middle + half + 1, -0.5, 5], [-1, 0, 0], 2)).toBe(false);
    },
  );
});

describe('the base under a building and a house’s steps — #4949, #4928', () => {
  it.each([
    ['building', 0],
    ['building', 1],
    ['shop-row', 0],
    ['shop-row', 1],
    ['barn', 0],
    ['barn', 1],
    ['church', 0],
    ['church', 1],
    ['shed', 0],
    ['shed', 1],
  ] as const)('goes 4 m down on every side of a %s, variant %d', (kind, variant) => {
    const plan = buildingPlan(kind, variant);
    const plinth = trianglesOf(plan, 'plinth');
    for (const side of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
    ] as const satisfies readonly Point[]) {
      const wall = plinth.filter((triangle) => dot(normalOf(triangle), side) > 0.999).flat();
      expect(Math.min(...wall.map(([, y]) => y))).toBe(-4);
      expect(Math.max(...wall.map(([, y]) => y))).toBe(PLINTH_TOP_METRES);
    }
  });

  it('carries a lot’s front porch down as far as the house’s base, on every side of its deck and its steps', () => {
    const porch = trianglesOf(buildingPlan('building', LOT_PORCH_VARIANT), 'porch');
    const facing = (side: Point): Point[][] =>
      porch
        .filter((triangle) => dot(normalOf(triangle), side) > 0.999)
        .map((triangle) => [...triangle]);
    const lowest = (points: readonly Point[]): number => Math.min(...points.map(([, y]) => y));
    /** Whether a face down to the base stands across `at` along `axis`, facing `side`. */
    const reaches = (side: Point, axis: 0 | 2, at: number): boolean =>
      facing(side).some(
        (face) => Math.abs((face[0] as Point)[axis] - at) < 1e-9 && lowest(face) === -4,
      );
    const wall = 3.3;
    const { from, to, depth, steps, stepsAt } = LOT_PORCH;
    // The deck's front and its two ends, and the front and the sides of the last step.
    expect(reaches([0, 0, 1], 2, wall + depth)).toBe(true);
    expect(reaches([-1, 0, 0], 0, from)).toBe(true);
    expect(reaches([1, 0, 0], 0, to)).toBe(true);
    const { tread, width } = FRONT_PORCH.step;
    expect(reaches([0, 0, 1], 2, wall + depth + steps * tread)).toBe(true);
    expect(reaches([-1, 0, 0], 0, stepsAt - width / 2)).toBe(true);
    expect(reaches([1, 0, 0], 0, stepsAt + width / 2)).toBe(true);
    // Nothing of it ends between the ground and the base, which would show under a raised floor.
    const ends = porch.flat().map(([, y]) => y);
    expect(ends.filter((y) => y < 0 && y !== -4)).toEqual([]);
    // The same faces as when it ended 0.3 m down: longer ones, and no more of them.
    const roof = trianglesOf(buildingPlan('building', LOT_PORCH_VARIANT), 'porch-roof');
    expect(porch.length + roof.length).toBe(92);
    expect(porchTriangleCount(LOT_PORCH)).toBe(92);
  });

  it('gives a barn the doorstep behind that a door in its back wall needs', () => {
    // Its joinery and its door stand on the plinth in the back wall of the one variant.
    const back = trianglesOf(buildingPlan('barn', 0), 'door')
      .flat()
      .filter(([, , z]) => z < 0);
    expect(Math.min(...back.map(([, y]) => y))).toBeCloseTo(PLINTH_TOP_METRES, 9);
    const barn = { kind: 'barn', x: 0, y: 0, z: 0, rotation: 0, scale: 1, variant: 0 } as const;
    expect(footingOnWay(barn)?.cutBehind).toBeLessThanOrEqual(PLINTH_TOP_METRES);
    // The control: a shed, with no such door, may stand further in.
    expect(footingOnWay({ ...barn, kind: 'shed' })?.cutBehind).toBeGreaterThan(PLINTH_TOP_METRES);
  });

  it('closes a flight of steps under every step’s edge, on each side', () => {
    const [from, to, depth] = [-0.7, 0.7, 4];
    const { steps, rise, tread, first } = DOOR_FLIGHT;
    const faces = doorFlight(from, to, depth);
    for (const across of [from, to]) {
      const side = faces.filter(({ facing }) => facing[2] === Math.sign(across));
      expect(side.length).toBeGreaterThan(0);
      for (const { corners } of side) {
        for (const corner of corners) {
          expect(corner[2]).toBe(across);
          // No higher than the first step: nothing stands over the flight at its head.
          expect(corner[1]).toBeLessThanOrEqual(-first);
        }
      }
      /** Whether some face of the side holds the point `(out, up)`. */
      const closedAt = (out: number, up: number): boolean =>
        side.some(({ corners }) => {
          const turns = corners.map(([o, u], at) => {
            const [nextOut, nextUp] = corners[(at + 1) % corners.length] as readonly number[];
            return ((nextOut as number) - o) * (up - u) - ((nextUp as number) - u) * (out - o);
          });
          return turns.every((turn) => turn >= -1e-9) || turns.every((turn) => turn <= 1e-9);
        });
      for (let step = 0; step < steps; step += 1) {
        const top = -first - step * rise;
        for (let place = 0.01; place < 1; place += 0.07) {
          for (let up = top - 0.001; up > -depth; up -= 0.03) {
            expect(closedAt((step + place) * tread, up), `step ${String(step)}`).toBe(true);
          }
        }
      }
      // The control: past the last step there is nothing.
      expect(closedAt(steps * tread + 0.01, -3)).toBe(false);
    }
  });
});
