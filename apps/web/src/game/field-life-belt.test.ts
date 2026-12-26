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
 *   was told it through `port.ts` §`GameView.setSeason`;
 * - since #4388, the animals MOVED (`field-life-motion.ts`): the file's rigs
 *   and parts, still one mesh and one call, and each corner read back where
 *   the belt's bones draw it — the head down where the modelled grazing pose
 *   has it, parts moving on the ride's clock with nothing rebuilt, a stride
 *   walked, and everything held under reduced motion.
 *
 * jsdom, for `threeGameRenderer.create`'s canvas; no WebGL, so nothing here
 * renders a frame. Nothing here imports three (`three-seam.test.ts`): the
 * loader's scene is made from the file's own nodes, as
 * `parked-car-belt.test.ts` makes the cars'.
 */

import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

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
  FIELD_ANIMAL_BONES,
  FIELD_ANIMAL_PARTS,
  FIELD_ANIMAL_PART_STEPS,
  fieldAnimalMotion,
  fieldAnimalPlace,
  fieldAnimalRigOf,
  type FieldAnimalRig,
} from './field-life-motion';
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
  FIELD_LIFE_BONES,
  FieldLifeBelt,
  fieldLifeBeltFor,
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

/**
 * The loader's scene as three's glTF loader makes it of the committed file —
 * #4388: each colour with its fourth channel, and each node's `extras` as its
 * mesh's `userData`. `without` leaves the rigs out, or the fourth channel, or gives one corner
 * of each shape a part past the last.
 */
function riggedSceneOf(without?: 'rigs' | 'parts' | 'a part in range'): never {
  const meshes = [...FACTS.shapes].map(([name, shape]) => {
    const four = new Float32Array(shape.fourth.length * 4);
    shape.fourth.forEach((part, at) => {
      four.set(shape.colour.subarray(at * 3, at * 3 + 3), at * 4);
      four[at * 4 + 3] = part;
    });
    // One corner of every shape naming a part no animal has.
    if (without === 'a part in range') four[3] = 12 / 15;
    const colour =
      without === 'parts'
        ? attribute(shape.colour, 3)
        : { ...(attribute(four, 4) as object), getW: (at: number) => four[at * 4 + 3] };
    const attributes: Record<string, unknown> = {
      position: attribute(shape.position, 3),
      normal: attribute(shape.normal, 3),
      color: colour,
    };
    const extras = FACTS.nodes.find((node) => node.name === name)?.extras;
    return {
      isMesh: true,
      name,
      userData: without === 'rigs' ? {} : { ...extras },
      geometry: { index: null, getAttribute: (each: string) => attributes[each] },
    };
  });
  return {
    traverse: (visit: (each: unknown) => void): void => {
      for (const mesh of meshes) visit(mesh);
    },
  } as never;
}

/** The committed shapes with their rigs and parts, as the product loads them since #4388. */
const RIGGED = fieldLifeShapesOf(riggedSceneOf()) as FieldLifeShapes;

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

describe('the animals moved — #4388', () => {
  /** The near, head-up nodes: the ones a moving animal is drawn from. */
  const RESTS = FIELD_LIFE_NODES.filter((node) => node.pose === 'head-up' && node.level === 'near');

  /** Every corner the belt draws now, three numbers a corner. */
  const drawn = (belt: FieldLifeBelt): Float32Array => belt.drawnCorners();

  /** The furthest any corner of `a` is from the same corner of `b`, metres. */
  function furthest(a: Float32Array, b: Float32Array): number {
    expect(a).toHaveLength(b.length);
    let most = 0;
    for (let at = 0; at < a.length; at += 3) {
      most = Math.max(
        most,
        Math.hypot(
          (a[at] as number) - (b[at] as number),
          (a[at + 1] as number) - (b[at + 1] as number),
          (a[at + 2] as number) - (b[at + 2] as number),
        ),
      );
    }
    return most;
  }

  /** The corners of `shape` stood at `piece`'s place, turned to its heading: a still animal. */
  function stoodAt(
    shape: FieldLifeShape,
    piece: Pick<FieldLife, 'x' | 'y' | 'z' | 'heading'>,
  ): Float32Array {
    const out = new Float32Array(shape.position.length);
    const [sin, cos] = [Math.sin(piece.heading), Math.cos(piece.heading)];
    for (let at = 0; at < out.length; at += 3) {
      const [x, y, z] = [shape.position[at], shape.position[at + 1], shape.position[at + 2]] as [
        number,
        number,
        number,
      ];
      out[at] = piece.x + z * sin + x * cos;
      out[at + 1] = piece.y + y;
      out[at + 2] = piece.z + z * cos - x * sin;
    }
    return out;
  }

  /** A cow with a hash of its own, where `more` says. */
  const mover = (more: Partial<FieldLife> = {}): FieldLife =>
    piece({ x: 40, y: 3, z: -20, heading: 0.7, beat: 0x4388_0001, stride: 1, ...more });

  it('carries a rig on each near, head-up animal and on no other shape, and a part a corner', () => {
    for (const node of FACTS.nodes) {
      const rig = fieldAnimalRigOf(node.extras?.['rig']);
      const rest = RESTS.some((each) => each.name === node.name);
      expect(rig !== undefined, node.name).toBe(rest);
      expect(RIGGED.get(node.name)?.rig, node.name).toStrictEqual(rig);
      expect(RIGGED.get(node.name)?.part !== undefined, node.name).toBe(rest);
    }
    expect(RESTS).toHaveLength(3);
    for (const { name, kind } of RESTS) {
      const shape = RIGGED.get(name) as FieldLifeShape;
      const part = shape.part as Uint8Array;
      const rig = shape.rig as FieldAnimalRig;
      expect(part).toHaveLength(shape.triangles * 3);
      // Every part an animal has, and each triangle one part's.
      expect([...new Set(part)].sort((a, b) => a - b)).toEqual(
        FIELD_ANIMAL_PARTS.map((_, at) => at),
      );
      for (let at = 0; at < part.length; at += 3) {
        expect(part[at + 1]).toBe(part[at]);
        expect(part[at + 2]).toBe(part[at]);
      }
      // The fourth channel is the part's number in whole steps, exactly.
      const fourth = (FACTS.shapes.get(name) as { fourth: Float32Array }).fourth;
      fourth.forEach((each, at) =>
        expect(each * FIELD_ANIMAL_PART_STEPS).toBeCloseTo(part[at] as number, 6),
      );
      // Each part hangs where its corners are: a leg's top is above every corner of the leg,
      // the left ones to the animal's left, the poll ahead of the neck's root and above it.
      const of = (number: number, axis: number): number[] =>
        [...part.keys()]
          .filter((at) => part[at] === number)
          .map((at) => shape.position[at * 3 + axis] as number);
      for (const [number, top] of [
        [6, rig.frontLeft],
        [7, rig.frontRight],
        [8, rig.hindLeft],
        [9, rig.hindRight],
      ] as const) {
        expect(Math.max(...of(number, 1)), `${name} leg ${String(number)}`).toBeLessThan(
          top[1] + 0.25,
        );
        expect(Math.min(...of(number, 1))).toBeCloseTo(0, 3);
        expect(Math.sign(top[0])).toBe(number % 2 === 0 ? 1 : -1);
        const across = of(number, 0);
        expect(Math.sign(across.reduce((sum, each) => sum + each, 0))).toBe(Math.sign(top[0]));
      }
      expect(rig.frontLeft[2]).toBeGreaterThan(rig.hindLeft[2]);
      expect(rig.poll[1]).toBeGreaterThan(rig.neckRoot[1]);
      expect(rig.poll[2]).toBeGreaterThan(rig.neckRoot[2]);
      expect(Math.min(...of(3, 0))).toBeGreaterThan(0);
      expect(Math.max(...of(4, 0))).toBeLessThan(0);
      // The tail hangs from its root at the rump; the head is the front of the animal.
      expect(rig.tail[2]).toBeLessThan(-FIELD_LIFE_LENGTH_METRES[kind as 'cow' | 'sheep'] * 0.3);
      expect(Math.max(...of(5, 1))).toBeLessThan(rig.tail[1] + 0.1);
      expect(Math.max(...of(2, 2))).toBeCloseTo(Math.max(...along(shape.position, 2)), 6);
    }
    // No shape's corners, normals or colours moved for it: a file read without
    // the rigs or without the parts gives the same shapes, and still animals.
    for (const without of ['rigs', 'parts', 'a part in range'] as const) {
      const plain = fieldLifeShapesOf(riggedSceneOf(without)) as FieldLifeShapes;
      for (const [name, shape] of plain) {
        expect(shape.rig, name).toBeUndefined();
        expect(shape.part, name).toBeUndefined();
        expect(shape.position).toStrictEqual((RIGGED.get(name) as FieldLifeShape).position);
      }
    }
  });

  it('is still one mesh and one draw call, every corner on one bone of its own animal', () => {
    const belt = new FieldLifeBelt(RIGGED);
    const added: unknown[] = [];
    belt.addTo({ add: (mesh: unknown) => added.push(mesh) } as never);
    expect(added).toHaveLength(REALISTIC_FIELD_LIFE_DRAW_CALLS);
    expect((belt.mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh).toBe(true);
    // The shapes with no rig: a plain mesh, as before #4388.
    expect(
      (new FieldLifeBelt(SHAPES).mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh,
    ).toBeUndefined();
    const pieces = [
      mover(),
      mover({ kind: 'sheep', x: 50, beat: 2 }),
      mover({ level: 'far', x: 60, beat: 3 }),
      piece({ kind: 'bale', pose: 'lying', x: 70 }),
    ];
    belt.update({ pieces }, northernSeason(OCTOBER_25), 12);
    expect(belt.stats).toMatchObject({ animals: 3, near: 2, bales: 1, rigged: 2, rebuilds: 1 });
    const index = belt.mesh.geometry.getAttribute('skinIndex');
    const weight = belt.mesh.geometry.getAttribute('skinWeight');
    const corners = attributeOf(belt, 'position').length / 3;
    expect(index.count).toBe(corners);
    const cow = shape('cow', 'head-up', 'near').triangles * 3;
    const sheep = shape('sheep', 'head-up', 'near').triangles * 3;
    const far = shape('cow', 'grazing', 'far').triangles * 3;
    const firstFar = 1 + FIELD_ANIMALS_NEAR_MAX * FIELD_ANIMAL_BONES;
    for (let corner = 0; corner < corners; corner += 1) {
      const bone = index.getX(corner);
      // One bone, whole.
      expect([
        weight.getX(corner),
        weight.getY(corner),
        weight.getZ(corner),
        weight.getW(corner),
      ]).toEqual([1, 0, 0, 0]);
      expect(bone).toBeLessThan(FIELD_LIFE_BONES);
      if (corner < cow) {
        // The first near animal: its ten bones after the one that never moves.
        expect(bone).toBeGreaterThanOrEqual(1);
        expect(bone).toBeLessThan(1 + FIELD_ANIMAL_BONES);
      } else if (corner < cow + sheep) {
        expect(bone).toBeGreaterThanOrEqual(1 + FIELD_ANIMAL_BONES);
        expect(bone).toBeLessThan(1 + 2 * FIELD_ANIMAL_BONES);
      } else if (corner < cow + sheep + far) {
        // A far animal: one bone, past every near animal's.
        expect(bone).toBe(firstFar + 2);
      } else {
        // The bale: the bone that never moves.
        expect(bone).toBe(0);
      }
    }
    expect(FIELD_LIFE_BONES).toBe(
      1 + FIELD_ANIMALS_NEAR_MAX * FIELD_ANIMAL_BONES + FIELD_ANIMALS_MAX,
    );
    belt.dispose();
  });

  it('puts a grazing animal’s head down where the modelled grazing shape has it, every coat and kind', () => {
    for (const [kind, coat] of [
      ['cow', 0],
      ['cow', 1],
      ['sheep', 0],
    ] as const) {
      const belt = new FieldLifeBelt(RIGGED);
      const grazing = mover({ kind, look: coat, pose: 'grazing' });
      // Held still, as under reduced motion: the pose and nothing else.
      belt.update({ pieces: [grazing] }, NO_SEASON, 40, true);
      // The pipeline centres each shape's own footprint on its place, and a
      // grazing animal is shorter nose to rump: its rump is half the
      // difference further forward than the head-up shape's. A moving animal
      // keeps its body where its head-up shape has it, so the modelled pose is
      // read that half-difference back along its heading.
      const lengthOf = (of: FieldLifeShape): number =>
        Math.max(...along(of.position, 2)) - Math.min(...along(of.position, 2));
      const back =
        (lengthOf(shape(kind, 'head-up', 'near', coat)) -
          lengthOf(shape(kind, 'grazing', 'near', coat))) /
        2;
      expect(back).toBeGreaterThan(0);
      expect(back).toBeLessThan(0.15);
      const modelled = stoodAt(
        shape(kind, 'grazing', 'near', coat),
        fieldAnimalPlace(grazing, { ahead: -back, rise: 0, turn: 0 }),
      );
      // The bones bring the head-up shape onto the grazing one, corner for corner.
      expect(furthest(drawn(belt), modelled), `${kind} ${String(coat)}`).toBeLessThan(2e-4);
      // And without them it is the head-up shape that was baked: its head a metre away.
      expect(furthest(attributeOf(belt, 'position'), modelled)).toBeGreaterThan(0.5);
      // A head-up animal held still is the head-up shape, untouched.
      const up = mover({ kind, look: coat, pose: 'head-up' });
      belt.update({ pieces: [up] }, NO_SEASON, 40, true);
      expect(furthest(drawn(belt), stoodAt(shape(kind, 'head-up', 'near', coat), up))).toBeLessThan(
        2e-4,
      );
      belt.dispose();
    }
  });

  it('moves a near animal on the ride’s clock, its head between its two poses, and rebuilds nothing', () => {
    const belt = new FieldLifeBelt(RIGGED);
    const cow = mover({ stride: 0 });
    const view = { pieces: [cow] };
    const rest = RIGGED.get(fieldLifeNodeOf({ ...cow, pose: 'head-up' })) as FieldLifeShape;
    const part = rest.part as Uint8Array;
    const headUp = stoodAt(rest, cow);
    const lowestOf = (corners: Float32Array, number: number): number =>
      Math.min(
        ...[...part.keys()]
          .filter((at) => part[at] === number)
          .map((at) => corners[at * 3 + 1] as number),
      );
    let headMoved = 0;
    let tailMoved = 0;
    let earMoved = 0;
    let lowestMuzzle = Number.POSITIVE_INFINITY;
    let highestMuzzle = Number.NEGATIVE_INFINITY;
    let last: Float32Array | undefined;
    for (let seconds = 0; seconds < 120; seconds += 0.5) {
      belt.update(view, NO_SEASON, seconds);
      const now = drawn(belt);
      const motion = fieldAnimalMotion(seconds, cow);
      const muzzle = lowestOf(now, 2);
      lowestMuzzle = Math.min(lowestMuzzle, muzzle);
      highestMuzzle = Math.max(highestMuzzle, muzzle);
      // The muzzle never goes under the grass, and no hoof leaves it while the cow stands.
      expect(muzzle).toBeGreaterThan(cow.y);
      if (motion.turn === 0 || motion.turn === Math.PI) {
        for (const leg of [6, 7, 8, 9]) expect(lowestOf(now, leg)).toBeCloseTo(cow.y, 4);
      }
      if (last !== undefined) {
        const moved = (number: number): number => {
          let most = 0;
          for (const at of part.keys()) {
            if (part[at] !== number) continue;
            most = Math.max(
              most,
              Math.abs(
                (now[at * 3 + 1] as number) - ((last as Float32Array)[at * 3 + 1] as number),
              ) + Math.abs((now[at * 3] as number) - ((last as Float32Array)[at * 3] as number)),
            );
          }
          return most;
        };
        headMoved = Math.max(headMoved, moved(2));
        tailMoved = Math.max(tailMoved, moved(5));
        earMoved = Math.max(earMoved, moved(3), moved(4));
      }
      last = now;
    }
    // Its head went down to the grass and came right up, as the two shapes have it.
    expect(lowestMuzzle - cow.y).toBeLessThan(0.08);
    expect(highestMuzzle).toBeGreaterThan(lowestOf(headUp, 2) - 0.1);
    expect(headMoved).toBeGreaterThan(0.1);
    expect(tailMoved).toBeGreaterThan(0.02);
    expect(earMoved).toBeGreaterThan(0.02);
    // Two minutes of moving: one mesh built once, its baked corners the still animal's.
    expect(belt.stats.rebuilds).toBe(1);
    expect(furthest(attributeOf(belt, 'position'), headUp)).toBeLessThan(1e-4);
    belt.dispose();
  });

  it('walks an animal its stride and back and turns it round, near or far, and never moves a bale', () => {
    const belt = new FieldLifeBelt(RIGGED);
    const near = mover({ pose: 'head-up' });
    const far = mover({ level: 'far', x: 80, beat: 77, pose: 'head-up' });
    const bale = piece({ kind: 'bale', pose: 'lying', x: 120 });
    const view = { pieces: [near, far, bale] };
    const nearCorners = shape('cow', 'head-up', 'near').triangles * 3;
    const farShape = shape('cow', 'head-up', 'far');
    const farCorners = farShape.triangles * 3;
    const baleStood = stoodAt(shape('bale', 'lying', 'near'), bale);
    let stepped = { near: 0, far: 0 };
    let turned = false;
    for (let seconds = 0; seconds < 900; seconds += 2) {
      belt.update(view, northernSeason(OCTOBER_25), seconds);
      const now = drawn(belt);
      // The far animal is its still shape, moved whole to where it stands now.
      const farMotion = fieldAnimalMotion(seconds, far);
      const farPlace = fieldAnimalPlace(far, farMotion);
      expect(
        furthest(
          now.subarray(nearCorners * 3, (nearCorners + farCorners) * 3),
          stoodAt(farShape, farPlace),
        ),
      ).toBeLessThan(3e-4);
      stepped = {
        near: Math.max(stepped.near, fieldAnimalMotion(seconds, near).ahead),
        far: Math.max(stepped.far, farMotion.ahead),
      };
      turned ||= Math.abs(farMotion.turn - Math.PI) < 1e-9;
      // The near animal's body (its part 0) is where its place says too.
      const nearPlace = fieldAnimalPlace(near, fieldAnimalMotion(seconds, near));
      const body = stoodAt(RIGGED.get(fieldLifeNodeOf(near)) as FieldLifeShape, nearPlace);
      const part = (RIGGED.get(fieldLifeNodeOf(near)) as FieldLifeShape).part as Uint8Array;
      for (let at = 0; at < nearCorners; at += 97) {
        if (part[at] !== 0) continue;
        expect(Math.abs((now[at * 3] as number) - (body[at * 3] as number))).toBeLessThan(3e-4);
        expect(Math.abs((now[at * 3 + 2] as number) - (body[at * 3 + 2] as number))).toBeLessThan(
          3e-4,
        );
      }
      // The bale lies where it lay.
      expect(furthest(now.subarray((nearCorners + farCorners) * 3), baleStood)).toBeLessThan(1e-4);
    }
    expect(stepped).toEqual({ near: 1, far: 1 });
    expect(turned).toBe(true);
    expect(belt.stats.rebuilds).toBe(1);
    belt.dispose();
  });

  it('holds every animal as it was placed under reduced motion, whatever the clock says', () => {
    const belt = new FieldLifeBelt(RIGGED);
    const view = {
      pieces: [
        mover(),
        mover({ kind: 'sheep', x: 55, beat: 9, pose: 'head-up' }),
        mover({ level: 'far', x: 70, beat: 5 }),
      ],
    };
    // The rider's own setting, read where the delivery belt reads it (#2366).
    const media = vi.fn((query: string) => ({ matches: query.includes('reduce') }));
    vi.stubGlobal('matchMedia', media);
    let first: Float32Array;
    try {
      belt.update(view, NO_SEASON, 0);
      expect(media).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
      first = drawn(belt);
      for (const seconds of [3, 47.5, 600, 1_234]) {
        belt.update(view, NO_SEASON, seconds);
        expect(furthest(drawn(belt), first)).toBe(0);
        // And reports no moment it moved them to.
        expect(belt.stats.clock).toBeUndefined();
      }
    } finally {
      vi.unstubAllGlobals();
    }
    // The same animals with motion allowed are held otherwise at the same moments.
    belt.update(view, NO_SEASON, 47.5);
    expect(furthest(drawn(belt), first)).toBeGreaterThan(0.05);
    expect(belt.stats.clock).toBe(47.5);
    // And held again when the rider asks for reduced motion mid-ride.
    vi.stubGlobal('matchMedia', media);
    try {
      belt.update(view, NO_SEASON, 48);
      expect(furthest(drawn(belt), first)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
    belt.dispose();
  });

  it('asks the page for the rider’s setting once, and still hears it change mid-ride', () => {
    // Review of PR #4406: `matchMedia` was called on every frame, a new list
    // each time. One list is kept; its `matches` is live.
    const belt = new FieldLifeBelt(RIGGED);
    const view = { pieces: [mover(), mover({ level: 'far', x: 70, beat: 5 })] };
    const list = { matches: false };
    const media = vi.fn(() => list);
    vi.stubGlobal('matchMedia', media);
    try {
      for (let frame = 0; frame < 120; frame += 1) belt.update(view, NO_SEASON, frame / 60);
      expect(media).toHaveBeenCalledTimes(1);
      expect(media).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
      expect(belt.stats.clock).toBe(119 / 60);
      const moving = drawn(belt);
      // The rider turns reduced motion on: the same list says so.
      list.matches = true;
      belt.update(view, NO_SEASON, 2);
      expect(belt.stats.clock).toBeUndefined();
      expect(furthest(drawn(belt), moving)).toBeGreaterThan(0.01);
      // And off again.
      list.matches = false;
      belt.update(view, NO_SEASON, 119 / 60);
      expect(furthest(drawn(belt), moving)).toBe(0);
      expect(media).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
    belt.dispose();
  });

  it('is the mesh a program is compiled for before it has a piece: skinned, with every attribute', () => {
    // Review of PR #4406: three keys a program on the mesh being skinned and
    // on its geometry having a position and normals. A belt whose empty mesh
    // had none of them was compiled once empty and again, mid-ride, with its
    // first herd.
    const facts = (belt: FieldLifeBelt): unknown => ({
      skinned: (belt.mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh === true,
      attributes: Object.entries(belt.mesh.geometry.attributes)
        .map(([name, each]) => `${name}/${String(each.itemSize)}`)
        .sort(),
      material: belt.mesh.material,
    });
    for (const shapes of [RIGGED, SHAPES]) {
      const belt = new FieldLifeBelt(shapes);
      const empty = facts(belt);
      expect(belt.mesh.visible).toBe(false);
      // A frame of a rung that draws field life, with none in reach.
      belt.update(NO_FIELD_LIFE, NO_SEASON, 1);
      expect(facts(belt)).toStrictEqual(empty);
      expect(belt.mesh.visible).toBe(false);
      belt.update({ pieces: [mover(), mover({ level: 'far', x: 70, beat: 5 })] }, NO_SEASON, 2);
      expect(belt.mesh.visible).toBe(true);
      expect(facts(belt)).toStrictEqual(empty);
      belt.dispose();
    }
    const rigged = new FieldLifeBelt(RIGGED);
    expect(facts(rigged)).toMatchObject({
      skinned: true,
      attributes: ['color/3', 'normal/3', 'position/3', 'skinIndex/4', 'skinWeight/4'],
    });
    rigged.dispose();
  });

  it('is built, and in the scene, before a frame carries field life — whatever the rung', () => {
    // Re-review of PR #4406: `ThreeGameView.prepare` compiles what is in the
    // scene when it runs, so the belt has to be there on a frame with no
    // field life at all: a ride that starts in a town, a rung that draws
    // none (the ladder may step up to one mid-ride), a ride prepared before
    // it has a corridor. This is the condition the view builds its belt by,
    // and it is not asked what the frame carries.
    const added: unknown[] = [];
    const scene = { add: (mesh: unknown) => added.push(mesh) } as never;
    const belt = fieldLifeBeltFor(scene, RIGGED, true);
    expect(belt).toBeInstanceOf(FieldLifeBelt);
    expect(added).toStrictEqual([belt?.mesh]);
    expect((belt?.mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh).toBe(true);
    expect(belt?.mesh.visible).toBe(false);
    // The frame the view then hands it: none, as on a rung that draws none.
    belt?.update(undefined, NO_SEASON, 1);
    expect(belt?.mesh.visible).toBe(false);
    expect(belt?.stats).toMatchObject({ animals: 0, bales: 0, triangles: 0, rebuilds: 1 });
    belt?.dispose();
    // And none where there is nothing to build it from, or no realistic world drawn.
    expect(fieldLifeBeltFor(scene, undefined, true)).toBeUndefined();
    expect(fieldLifeBeltFor(scene, RIGGED, false)).toBeUndefined();
    expect(added).toHaveLength(1);
  });

  it('writes its empty list once, whether a frame has no field life’s view or an empty one — #4915', () => {
    const belt = new FieldLifeBelt(RIGGED);
    // No view (no corridor yet, or a rung that draws none), then a view of
    // none (`NO_FIELD_LIFE`, what the scene hands), and back.
    const rebuilds = [undefined, undefined, NO_FIELD_LIFE, NO_FIELD_LIFE, undefined].map((view) => {
      belt.update(view, NO_SEASON, 1);
      return belt.stats.rebuilds;
    });
    expect(rebuilds).toEqual([1, 1, 1, 1, 1]);
    belt.dispose();
  });

  it('moves no two of a herd alike: the same moment, the same coat, different heads', () => {
    const belt = new FieldLifeBelt(RIGGED);
    const herd = Array.from({ length: FIELD_ANIMALS_NEAR_MAX }, (_, at) =>
      mover({ x: at * 5, beat: 0x1000 + at * 7_919, stride: 0, heading: 0 }),
    );
    const rest = RIGGED.get(fieldLifeNodeOf({ ...mover(), pose: 'head-up' })) as FieldLifeShape;
    const corners = rest.triangles * 3;
    let alike = 0;
    let moments = 0;
    for (let seconds = 5; seconds < 125; seconds += 3) {
      belt.update({ pieces: herd }, NO_SEASON, seconds);
      const now = drawn(belt);
      // Each animal's corners in its own frame: its place taken off.
      const own = herd.map((each, at) =>
        now
          .subarray(at * corners * 3, (at + 1) * corners * 3)
          .map((value, axis) => (axis % 3 === 0 ? value - each.x : value)),
      );
      for (let a = 0; a < own.length; a += 1) {
        for (let b = a + 1; b < own.length; b += 1) {
          moments += 1;
          if (furthest(own[a] as Float32Array, own[b] as Float32Array) < 0.01) alike += 1;
        }
      }
    }
    expect(moments).toBeGreaterThan(500);
    // Two heads both down on the grass can pass within a centimetre of each
    // other's pose for a moment; a herd in step would be alike at every one.
    expect(alike).toBeLessThan(moments * 0.01);
    belt.dispose();
  });
});
