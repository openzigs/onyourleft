// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The field life's shapes and its belt — #3286 (`field-life-shapes.ts`,
 * `three-renderer.ts` §`FieldLifeBelt`), built since the owner's ruling of
 * 2026-11-28 on #3384 from the COMMITTED shapes — since #4387 the cow, the
 * sheep and the bale the pipeline models (`realistic-assets.ts` §`REALISTIC_FIELD_LIFE`,
 * read off disk by `realistic-bytes-testing.ts`) — and read back off the one
 * mesh the belt fills:
 *
 * - every shape the file must carry, and nothing else, each inside its
 *   class's ceiling (`realistic-budget.ts` §`REALISTIC_TRIANGLES`' `animal`,
 *   `animal-far` and `bale`), the far level a fraction of the near;
 * - ONE mesh, so one draw call, hidden on a frame with none;
 * - the frame's worst inside §`REALISTIC_FIELD_LIFE_TRIANGLES`;
 * - a piece drawn where the frame says, facing its heading, standing on the
 *   ground it is given;
 * - the bales only in the season clock's late summer and autumn, as the view
 *   was told it through `port.ts` §`GameView.setSeason`.
 *
 * jsdom, for `threeGameRenderer.create`'s canvas; no WebGL, so nothing here
 * renders a frame. Nothing here imports three (`three-seam.test.ts`): the
 * loader's scene is made from the file's own nodes, as
 * `parked-car-belt.test.ts` makes the cars'.
 */

import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FIELD_ANIMALS_MAX,
  FIELD_ANIMALS_NEAR_MAX,
  FIELD_BALES_MAX,
  NO_FIELD_LIFE,
  balesInSeason,
  type FieldLife,
  type FieldLifeInView,
  type FieldLifeKind,
  type FieldLifeLevel,
  type FieldLifePose,
} from './field-life';
import {
  BALE_SIZE,
  FIELD_LIFE_LENGTH_METRES,
  FIELD_LIFE_NODES,
  fieldLifeNodeName,
  fieldLifeNodeOf,
  type FieldLifeShape,
  type FieldLifeShapes,
} from './field-life-shapes';
import { REALISTIC_FIELD_LIFE } from './realistic-assets';
import { qualitySettings } from './quality';
import {
  REALISTIC_FIELD_LIFE_DRAW_CALLS,
  REALISTIC_FIELD_LIFE_TRIANGLES,
  REALISTIC_TRIANGLES,
} from './realistic-budget';
import { fieldLifeFacts } from './realistic-bytes-testing';
import { NO_SEASON, seasonOn, type CalendarDay, type Season } from './season';
import {
  FieldLifeBelt,
  fieldLifeShapesOf,
  fieldLifeWorstTriangles,
  seasonOf,
  threeGameRenderer,
} from './three-renderer';

const SHIPPED = join(import.meta.dirname, '../../public/realistic/');
const FACTS = fieldLifeFacts(join(SHIPPED, REALISTIC_FIELD_LIFE));

/** A three-like attribute over a flat array, as `meshGeometryOf` reads one. */
function attribute(array: Float32Array, itemSize: number): unknown {
  return {
    array,
    itemSize,
    count: array.length / itemSize,
    getX: (at: number) => array[at * itemSize],
    getY: (at: number) => array[at * itemSize + 1],
    getZ: (at: number) => array[at * itemSize + 2],
  };
}

/** The loader's scene, made from the committed file's own nodes, `leaving` one out. */
function sceneOf(leaving?: string): never {
  const meshes = [...FACTS.shapes]
    .filter(([name]) => name !== leaving)
    .map(([name, shape]) => {
      const attributes: Record<string, unknown> = {
        position: attribute(shape.position, 3),
        normal: attribute(shape.normal, 3),
        color: attribute(shape.colour, 3),
      };
      return {
        isMesh: true,
        name,
        geometry: { index: null, getAttribute: (each: string) => attributes[each] },
      };
    });
  return {
    traverse: (visit: (each: unknown) => void): void => {
      visit({ isMesh: false, name: 'scene' });
      for (const mesh of meshes) visit(mesh);
    },
  } as never;
}

/** The committed shapes, as the realistic world's loader hands them to the view. */
const SHAPES = fieldLifeShapesOf(sceneOf()) as FieldLifeShapes;

/** One committed shape, by its node. */
function shape(
  kind: FieldLifeKind,
  pose: FieldLifePose,
  level: FieldLifeLevel,
  coat = 0,
): FieldLifeShape {
  const found = SHAPES.get(fieldLifeNodeOf({ kind, pose, level, look: coat }));
  if (found === undefined) throw new Error(`no ${kind} ${pose} ${level}`);
  return found;
}

const ANIMALS = ['cow', 'sheep'] as const;
const POSES: readonly FieldLifePose[] = ['grazing', 'head-up'];
const LEVELS: readonly FieldLifeLevel[] = ['near', 'far'];

/** Each axis of a shape's corners, as an array. */
function along(position: Float32Array, axis: number): readonly number[] {
  return [...position.filter((_, at) => at % 3 === axis)];
}

/** One piece, where `more` says. */
function piece(more: Partial<FieldLife> = {}): FieldLife {
  return {
    kind: 'cow',
    pose: 'grazing',
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    level: 'near',
    look: 0,
    ...more,
  };
}

/** The belt's one mesh's geometry's attribute, as a flat array. */
function attributeOf(belt: FieldLifeBelt, name: string): Float32Array {
  const attribute = belt.mesh.geometry.getAttribute(name);
  return attribute.array as Float32Array;
}

/** The season a northern route at 50° has on `day`, as `GameView` works it out. */
function northernSeason(day: CalendarDay): Season {
  return seasonOn(day, 'north', 50, true);
}

/** The season a view holds once it has been told the one on `day`. @see GameView.setSeason */
function toldThrough(day: CalendarDay): Season {
  const view = threeGameRenderer.create(document.createElement('canvas'), qualitySettings(0));
  try {
    view.setSeason(northernSeason(day));
    const held = seasonOf(view);
    if (held === undefined) throw new Error('the view holds no season');
    return held;
  } finally {
    view.destroy();
  }
}

const SEPTEMBER_20 = { year: 2026, month: 9, day: 20 };
const OCTOBER_25 = { year: 2026, month: 10, day: 25 };
const JANUARY_20 = { year: 2027, month: 1, day: 20 };
const APRIL_20 = { year: 2026, month: 4, day: 20 };
const JULY_1 = { year: 2026, month: 7, day: 1 };

describe('the shapes — #3286, the modelled cow and sheep since #4387', () => {
  it('carries every shape the view draws, and nothing else, each where its mesh is, with no picture', () => {
    expect([...FACTS.shapes.keys()].sort()).toEqual(
      FIELD_LIFE_NODES.map((node) => node.name).sort(),
    );
    for (const node of FACTS.nodes) expect(node.identity, node.name).toBe(true);
    for (const [name, each] of FACTS.shapes) {
      expect(each.attributes, name).toEqual(['COLOR_0', 'NORMAL', 'POSITION']);
      expect(each.materials).toBe(0);
      expect(each.images).toBe(0);
    }
    // The loader takes every one, and a file short of one is no field life.
    expect(SHAPES.size).toBe(FIELD_LIFE_NODES.length);
    expect(
      fieldLifeShapesOf(sceneOf(fieldLifeNodeName('sheep', 'fleece', 'grazing', 'far'))),
    ).toBeUndefined();
  });

  it('holds every kind, coat, pose and level to its class’s ceiling, the far level a fraction of the near', () => {
    for (const node of FIELD_LIFE_NODES) {
      const each = SHAPES.get(node.name) as FieldLifeShape;
      const ceiling =
        node.kind === 'bale'
          ? REALISTIC_TRIANGLES.bale
          : node.level === 'near'
            ? REALISTIC_TRIANGLES.animal
            : REALISTIC_TRIANGLES['animal-far'];
      expect(each.triangles, node.name).toBeLessThanOrEqual(ceiling);
      // Non-vacuity: a real shape, every corner written.
      expect(each.triangles, node.name).toBeGreaterThanOrEqual(40);
      expect(each.position).toHaveLength(each.triangles * 9);
      expect(each.normal).toHaveLength(each.triangles * 9);
      expect(each.colour).toHaveLength(each.triangles * 9);
    }
    // #4387's ceilings: raised from 600 and 60 for the modelled animals.
    expect(REALISTIC_TRIANGLES.animal).toBe(1200);
    expect(REALISTIC_TRIANGLES['animal-far']).toBe(150);
    expect(REALISTIC_TRIANGLES.bale).toBe(60);
    // Two levels, not one shape twice: each animal's near level is more than five times its far.
    for (const kind of ANIMALS) {
      expect(shape(kind, 'grazing', 'near').triangles).toBeGreaterThan(
        5 * shape(kind, 'grazing', 'far').triangles,
      );
    }
  });

  it('stands every shape on the ground, nose to rump its length along +z, its head down at the grass when grazing', () => {
    for (const kind of ANIMALS) {
      for (const pose of POSES) {
        for (const level of LEVELS) {
          const { position } = shape(kind, pose, level);
          expect(Math.min(...along(position, 1)), `${kind} ${pose} ${level}`).toBeCloseTo(0, 4);
          const z = along(position, 2);
          // Its length is its REST pose's (head up); grazing, it is shorter.
          const length = Math.max(...z) - Math.min(...z);
          if (pose === 'head-up') {
            // The far level loses a few centimetres to its cut.
            expect(
              Math.abs(length - FIELD_LIFE_LENGTH_METRES[kind]),
              `${kind} ${level}`,
            ).toBeLessThan(level === 'near' ? 0.02 : 0.05);
          } else {
            expect(length, `${kind} ${level}`).toBeLessThan(FIELD_LIFE_LENGTH_METRES[kind]);
          }
        }
      }
    }
    // The head is at +z, the way `field-life.ts`' heading points: the front
    // fifth of a grazing animal reaches the grass, and the same fifth of one
    // with its head up stands at its full height.
    const front = (kind: (typeof ANIMALS)[number], pose: FieldLifePose): readonly number[] => {
      const { position } = shape(kind, pose, 'near');
      const reach = FIELD_LIFE_LENGTH_METRES[kind] * 0.3;
      const heights: number[] = [];
      for (let at = 0; at < position.length; at += 3) {
        if ((position[at + 2] as number) > reach) heights.push(position[at + 1] as number);
      }
      return heights;
    };
    for (const kind of ANIMALS) {
      expect(Math.min(...front(kind, 'grazing')), kind).toBeLessThan(0.2);
      expect(Math.min(...front(kind, 'head-up')), kind).toBeGreaterThan(0.3);
      expect(Math.max(...front(kind, 'head-up'))).toBeGreaterThan(
        Math.max(...front(kind, 'grazing')),
      );
    }
  });

  it('is one animal’s size in either pose: as wide across its body, which no pose moves — #3384’s review', () => {
    // Each pose was once scaled on its own to the same nose-to-rump length,
    // and a grazing animal, shorter nose to rump, came out 8–13 % bigger:
    // 13 % wider for the cow, 8 % for the sheep. The pose turns the neck and
    // head about the animal's own left-right axis, so its width is its size.
    const width = (kind: (typeof ANIMALS)[number], pose: FieldLifePose): number => {
      const x = along(shape(kind, pose, 'near').position, 0);
      return Math.max(...x) - Math.min(...x);
    };
    for (const kind of ANIMALS) {
      const up = width(kind, 'head-up');
      expect(up, kind).toBeGreaterThan(0.3);
      expect(Math.abs(width(kind, 'grazing') - up) / up, kind).toBeLessThan(0.01);
    }
  });

  it('wears each cow coat in its own colours on the same body, and draws a lying animal with its head up', () => {
    const holstein = shape('cow', 'grazing', 'near', 0);
    const brown = shape('cow', 'grazing', 'near', 1);
    expect(brown.position).toStrictEqual(holstein.position);
    expect(brown.colour).not.toStrictEqual(holstein.colour);
    expect(fieldLifeNodeOf({ kind: 'cow', pose: 'grazing', level: 'near', look: 3 })).toBe(
      'cow-brown-grazing-near',
    );
    expect(fieldLifeNodeOf({ kind: 'sheep', pose: 'lying', level: 'far', look: 3 })).toBe(
      'sheep-fleece-head-up-far',
    );
    expect(fieldLifeNodeOf({ kind: 'bale', pose: 'lying', level: 'far', look: 3 })).toBe('bale');
  });

  it('winds every triangle to face the way its normal says, so none is culled from outside', () => {
    for (const [name, each] of SHAPES) {
      const { position, normal, triangles } = each;
      for (let t = 0; t < triangles; t += 1) {
        const p = (corner: number, axis: number): number =>
          position[(t * 3 + corner) * 3 + axis] as number;
        const u = [0, 1, 2].map((axis) => p(1, axis) - p(0, axis));
        const v = [0, 1, 2].map((axis) => p(2, axis) - p(0, axis));
        const cross = [
          (u[1] as number) * (v[2] as number) - (u[2] as number) * (v[1] as number),
          (u[2] as number) * (v[0] as number) - (u[0] as number) * (v[2] as number),
          (u[0] as number) * (v[1] as number) - (u[1] as number) * (v[0] as number),
        ];
        const facing = cross.reduce(
          (sum, value, axis) => sum + value * (normal[t * 9 + axis] as number),
          0,
        );
        expect(facing, `${name} triangle ${String(t)}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('rolls a bale on its side: 1.5 m across, 1.2 m wide along its axis', () => {
    const { position } = shape('bale', 'lying', 'far');
    const span = (axis: number): number =>
      Math.max(...along(position, axis)) - Math.min(...along(position, axis));
    expect(span(1)).toBeCloseTo(BALE_SIZE.diameter, 4);
    expect(span(0)).toBeCloseTo(BALE_SIZE.width, 4);
    expect(Math.min(...along(position, 1))).toBeCloseTo(0, 4);
  });
});

describe('the belt — #3286', () => {
  it('is one mesh, so one draw call, and hidden until a frame carries a piece', () => {
    const belt = new FieldLifeBelt(SHAPES);
    const added: unknown[] = [];
    belt.addTo({ add: (mesh: unknown) => added.push(mesh) } as never);
    expect(added).toHaveLength(REALISTIC_FIELD_LIFE_DRAW_CALLS);
    expect(REALISTIC_FIELD_LIFE_DRAW_CALLS).toBe(1);
    expect(belt.mesh.visible).toBe(false);
    belt.update(NO_FIELD_LIFE, NO_SEASON);
    expect(belt.mesh.visible).toBe(false);
    belt.update({ pieces: [piece(), piece({ kind: 'sheep', x: 5 })] }, NO_SEASON);
    expect(belt.mesh.visible).toBe(true);
    expect(belt.stats.animals).toBe(2);
    belt.update(undefined, NO_SEASON);
    expect(belt.mesh.visible).toBe(false);
    belt.dispose();
  });

  it('holds its worst frame inside REALISTIC_FIELD_LIFE_TRIANGLES, whatever it is handed', () => {
    const worst = fieldLifeWorstTriangles(SHAPES);
    expect(worst).toBeLessThanOrEqual(REALISTIC_FIELD_LIFE_TRIANGLES);
    // The ceiling is the caps at their classes' ceilings, exactly.
    expect(REALISTIC_FIELD_LIFE_TRIANGLES).toBe(
      FIELD_ANIMALS_NEAR_MAX * REALISTIC_TRIANGLES.animal +
        (FIELD_ANIMALS_MAX - FIELD_ANIMALS_NEAR_MAX) * REALISTIC_TRIANGLES['animal-far'] +
        FIELD_BALES_MAX * REALISTIC_TRIANGLES.bale,
    );
    // Handed far more than the caps, every one near and every bale in season,
    // it draws no more than the worst.
    const belt = new FieldLifeBelt(SHAPES);
    const flood: FieldLife[] = [];
    for (let at = 0; at < 200; at += 1) {
      flood.push(piece({ x: at * 3, kind: at % 2 === 0 ? 'cow' : 'sheep', pose: 'head-up' }));
      flood.push(piece({ x: at * 3, z: 50, kind: 'bale', pose: 'lying' }));
    }
    belt.update({ pieces: flood }, northernSeason(OCTOBER_25));
    expect(belt.stats.animals).toBe(FIELD_ANIMALS_MAX);
    expect(belt.stats.near).toBe(FIELD_ANIMALS_NEAR_MAX);
    expect(belt.stats.bales).toBe(FIELD_BALES_MAX);
    expect(belt.stats.triangles).toBe(attributeOf(belt, 'position').length / 9);
    expect(belt.stats.triangles).toBeLessThanOrEqual(worst);
    // Non-vacuity: the flood filled the caps, so the count is a real frame's.
    expect(belt.stats.triangles).toBeGreaterThan(worst / 2);
    belt.dispose();
  });

  it('stands each piece where the frame says, turned to its heading, on the ground it is given', () => {
    const belt = new FieldLifeBelt(SHAPES);
    const alone = shape('cow', 'head-up', 'near');
    belt.update(
      { pieces: [piece({ pose: 'head-up', x: 30, y: 4, z: -12, heading: Math.PI / 2 })] },
      NO_SEASON,
    );
    const position = attributeOf(belt, 'position');
    expect(position).toHaveLength(alone.position.length);
    let lowest = Number.POSITIVE_INFINITY;
    let top = Number.NEGATIVE_INFINITY;
    let topAt = 0;
    for (let at = 0; at < position.length; at += 3) {
      lowest = Math.min(lowest, position[at + 1] as number);
      if ((position[at + 1] as number) > top) {
        top = position[at + 1] as number;
        topAt = (position[at] as number) - 30;
      }
      expect(Math.abs((position[at] as number) - 30)).toBeLessThanOrEqual(1.2 + 1e-4);
      expect(Math.abs((position[at + 2] as number) + 12)).toBeLessThan(0.5);
    }
    expect(lowest).toBeCloseTo(4, 5);
    // A quarter turn: its nose, +z in its own frame, points along +x, and its
    // head, held up, is the highest of it.
    expect(topAt).toBeGreaterThan(0.6);
    // In the shape's own colours, a corner at a time.
    expect(attributeOf(belt, 'color')).toStrictEqual(alone.colour);
    belt.dispose();
  });

  it('draws an animal past the near cap at its far level, whatever the list says', () => {
    const belt = new FieldLifeBelt(SHAPES);
    const many = Array.from({ length: FIELD_ANIMALS_NEAR_MAX + 3 }, (_, at) =>
      piece({ x: at * 4 }),
    );
    belt.update({ pieces: many }, NO_SEASON);
    const near = shape('cow', 'grazing', 'near').triangles;
    const far = shape('cow', 'grazing', 'far').triangles;
    expect(belt.stats.near).toBe(FIELD_ANIMALS_NEAR_MAX);
    expect(belt.stats.triangles).toBe(FIELD_ANIMALS_NEAR_MAX * near + 3 * far);
    belt.dispose();
  });

  it('rebuilds its mesh only when the pieces are not the last frame’s, or the bales’ season turns', () => {
    const belt = new FieldLifeBelt(SHAPES);
    const view: FieldLifeInView = {
      pieces: [piece(), piece({ kind: 'bale', pose: 'lying', x: 9 })],
    };
    belt.update(view, NO_SEASON);
    expect(belt.stats.rebuilds).toBe(1);
    belt.update(view, NO_SEASON);
    belt.update(view, northernSeason(APRIL_20));
    expect(belt.stats.rebuilds).toBe(1);
    belt.update(view, northernSeason(OCTOBER_25));
    expect(belt.stats.rebuilds).toBe(2);
    belt.update({ pieces: [...view.pieces] }, northernSeason(OCTOBER_25));
    expect(belt.stats.rebuilds).toBe(3);
    belt.dispose();
  });
});

describe('the bales by the season clock — #3286, through GameView.setSeason', () => {
  const baled: FieldLifeInView = {
    pieces: [
      piece({ kind: 'sheep', x: -20 }),
      ...Array.from({ length: 5 }, (_, at) => piece({ kind: 'bale', pose: 'lying', x: at * 4 })),
    ],
  };
  const balesDrawnOn = (day: CalendarDay): number => {
    const belt = new FieldLifeBelt(SHAPES);
    try {
      belt.update(baled, toldThrough(day));
      // The sheep whatever the season.
      expect(belt.stats.animals).toBe(1);
      return belt.stats.bales;
    } finally {
      belt.dispose();
    }
  };

  it('draws the bales in late summer and autumn', () => {
    expect(balesDrawnOn(SEPTEMBER_20)).toBe(5);
    expect(balesDrawnOn(OCTOBER_25)).toBe(5);
    // The clock's first day of autumn colour, 1 September, is late summer; the
    // day before it has none, and no bale.
    expect(balesInSeason(northernSeason({ year: 2026, month: 9, day: 1 }))).toBe(true);
    expect(balesInSeason(northernSeason({ year: 2026, month: 8, day: 31 }))).toBe(false);
  });

  it('draws none in winter, in spring or in high summer', () => {
    expect(balesDrawnOn(JANUARY_20)).toBe(0);
    expect(balesDrawnOn(APRIL_20)).toBe(0);
    expect(balesDrawnOn(JULY_1)).toBe(0);
    // Winter has begun by late November, autumn colour or not.
    expect(balesInSeason(northernSeason({ year: 2026, month: 11, day: 25 }))).toBe(false);
  });

  it('follows the route’s hemisphere, and draws none where the clock has no season', () => {
    // 25 October is spring on a southern route; 20 March is its autumn.
    expect(balesInSeason(seasonOn(OCTOBER_25, 'south', 40, true))).toBe(false);
    expect(balesInSeason(seasonOn({ year: 2026, month: 3, day: 20 }, 'south', 40, true))).toBe(
      true,
    );
    expect(balesInSeason(seasonOn(OCTOBER_25, 'north', 10, true))).toBe(false);
    expect(balesInSeason(seasonOn(OCTOBER_25, 'unknown', 50, true))).toBe(false);
    expect(balesInSeason(NO_SEASON)).toBe(false);
    // The decorations switch is the holiday's, never the fields'.
    expect(balesInSeason(seasonOn(OCTOBER_25, 'north', 50, false))).toBe(true);
  });
});
