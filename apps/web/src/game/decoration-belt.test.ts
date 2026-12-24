// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1624's renderer half: `three-renderer.ts` §`DecorationBelt` draws every
 * item on every village in reach as ONE mesh in one material, rebuilt only
 * when the set of villages in reach changes, with the glow spliced into the
 * same program and nothing about it changing from frame to frame.
 *
 * What jsdom cannot do — draw, and read a colour back — the browser gate
 * does: `decoration.browser.spec.ts` (the glow under a light turned away,
 * two frames a second apart, `renderer.info.render.calls` with and without
 * the belt) and `realistic-town.browser.spec.ts` (the owner's page, one call).
 */

import { describe, expect, it } from 'vitest';

import {
  ANCHOR_KINDS,
  decorationsFor,
  HOLIDAY_DECORATIONS,
  VILLAGE_TREE,
  type DecorationKind,
  type ItemTable,
} from './decorations';
import {
  COURSE_DRESSING_TRIANGLES,
  REALISTIC_DECORATION_TRIANGLES,
  REALISTIC_WINTER_LIGHTS_TRIANGLES,
} from './realistic-budget';
import { courseDressingAt, dressingParts, type DressingPiece } from './course-dressing';
import { northRoute, plannerCornerRoute } from './route-fixtures-testing';
import { FURNITURE_DRAW_METRES, streetsAt, type VillageStreet } from './streets';
import { corridorOrigin } from './terrain';
import { PEAK_IRRADIANCE } from './world';
import {
  DECORATION_GLOW_ATTRIBUTE,
  DECORATION_PART_TRIANGLES,
  DecorationBelt,
  decorationGeometry,
  decorationKindTriangles,
  decorationShapeTriangles,
} from './three-renderer';

/**
 * Two villages either side of a 150° corner, 111 m apart at their nearest —
 * found by searching seeds. On a straight road two villages are hardly ever
 * both in reach: `settlements.ts` §`siteAt` keeps a site's middle in the
 * middle 40 % of its 700 m, so two neighbours' streets are at least about
 * 224 m apart, against twice `FURNITURE_DRAW_METRES`' 120 — and no straight
 * fixture searched had a pair under 340 m. Where the road folds back, they are.
 */
const CORNER = plannerCornerRoute(150);
const STREETS = streetsAt(CORNER, corridorOrigin(CORNER), 2, 0, CORNER.totalDistance);

const PROBE: DecorationKind = {
  item: 'probe',
  anchors: ANCHOR_KINDS,
  chance: 1,
  radius: 0.15,
  parts: [
    { size: [0.3, 0.3, 0.3], at: [0, 0.15, 0], colour: 0xe07a1f, glows: false },
    { size: [0.1, 0.1, 0.1], at: [0, 0.4, 0], colour: 0xffd27a, glows: true },
  ],
};
const TABLE: ItemTable = { halloween: [PROBE] };

/** Whether a village is in reach of a point, as the belt decides it. */
function inReach(street: VillageStreet, at: { x: number; z: number }): boolean {
  return street.anchors.some(
    (anchor) => Math.hypot(anchor.x - at.x, anchor.z - at.z) <= FURNITURE_DRAW_METRES,
  );
}

/** A camera with exactly the villages `want` in reach — searched for, along the fixture's road. */
function cameraWith(want: number): { x: number; z: number } {
  for (const street of STREETS) {
    for (const anchor of street.anchors) {
      for (const lateral of [0, 20, -20]) {
        for (const along of [-150, -100, -50, 0, 50, 100, 150]) {
          const at = { x: anchor.x + lateral, z: anchor.z + along };
          if (STREETS.filter((each) => inReach(each, at)).length === want) return at;
        }
      }
    }
  }
  throw new Error(`no camera on the fixture has ${String(want)} villages in reach`);
}

describe('the decoration belt — #1624', () => {
  it('draws two villages’ items as ONE mesh, in one material', () => {
    const camera = cameraWith(2);
    const reached = STREETS.filter((street) => inReach(street, camera));
    expect(reached).toHaveLength(2);
    const anchors = reached.reduce((sum, street) => sum + street.anchors.length, 0);
    for (const world of ['stylised', 'realistic'] as const) {
      const belt = new DecorationBelt(world);
      belt.update(STREETS, camera, 'halloween', TABLE);
      expect(belt.mesh.visible).toBe(true);
      // One material, no groups: one draw call whatever it holds.
      expect(Array.isArray(belt.mesh.material)).toBe(false);
      expect(belt.mesh.geometry.groups).toEqual([]);
      expect(belt.triangles).toBe(anchors * PROBE.parts.length * DECORATION_PART_TRIANGLES);
      belt.dispose();
    }
  });

  it('carries an item’s attributes from its first frame, with nothing to draw, so the program built before the ride is the one an item is drawn with — #4721', () => {
    // `ThreeGameView.prepare` stages the ride's first frame and then builds the
    // programs, so what it compiles is the mesh as that frame's update left it.
    // #4721 probed this belt in the browser (`game-harness.ts`
    // §`streetArrivalProbe`): its first piece links no program, for this reason.
    const keyed = (belt: DecorationBelt): string[] =>
      Object.entries(belt.mesh.geometry.attributes)
        .map(([name, each]) => `${name}/${String(each.itemSize)}`)
        .sort();
    const camera = cameraWith(1);
    for (const world of ['stylised', 'realistic'] as const) {
      const belt = new DecorationBelt(world);
      // A ride's first frame: no holiday, no dressing.
      belt.update(STREETS, camera, undefined, TABLE);
      expect(belt.mesh.visible).toBe(false);
      expect(belt.mesh.geometry.getAttribute('position').count).toBe(0);
      const empty = keyed(belt);
      belt.update(STREETS, camera, 'halloween', TABLE);
      expect(belt.mesh.visible).toBe(true);
      expect(belt.triangles).toBeGreaterThan(0);
      expect(empty.length).toBeGreaterThan(2);
      expect(empty).toEqual(expect.arrayContaining(['position/3', 'normal/3', 'color/3']));
      expect(keyed(belt)).toEqual(empty);
      belt.dispose();
    }
  });

  it('is the same triangles in both worlds', () => {
    const camera = cameraWith(1);
    const stylised = new DecorationBelt('stylised');
    const realistic = new DecorationBelt('realistic');
    stylised.update(STREETS, camera, 'halloween', TABLE);
    realistic.update(STREETS, camera, 'halloween', TABLE);
    expect(stylised.triangles).toBeGreaterThan(0);
    expect(Array.from(realistic.mesh.geometry.getAttribute('position').array)).toEqual(
      Array.from(stylised.mesh.geometry.getAttribute('position').array),
    );
  });

  it('uploads nothing while the same villages are in reach, and rebuilds once when one comes into reach', () => {
    const camera = cameraWith(1);
    const belt = new DecorationBelt('stylised');
    belt.update(STREETS, camera, 'halloween', TABLE);
    const geometry = belt.mesh.geometry;
    const rebuilds = belt.rebuilds;
    const versions = (geometry.getAttribute('position') as { version: number }).version;
    // 100 frames riding forward a centimetre a frame, the same village in reach.
    for (let frame = 1; frame <= 100; frame += 1) {
      const at = { x: camera.x, z: camera.z + frame * 0.01 };
      expect(STREETS.filter((street) => inReach(street, at))).toHaveLength(1);
      belt.update(STREETS, at, 'halloween', TABLE);
    }
    expect(belt.rebuilds).toBe(rebuilds);
    expect(belt.mesh.geometry).toBe(geometry);
    expect((geometry.getAttribute('position') as { version: number }).version).toBe(versions);
    // A second village comes into reach: one rebuild, and then none again.
    const both = cameraWith(2);
    belt.update(STREETS, both, 'halloween', TABLE);
    expect(belt.rebuilds).toBe(rebuilds + 1);
    belt.update(STREETS, both, 'halloween', TABLE);
    expect(belt.rebuilds).toBe(rebuilds + 1);
  });

  it('is not drawn with no holiday, with the world hidden, or out of every village’s reach', () => {
    const camera = cameraWith(1);
    const belt = new DecorationBelt('stylised');
    belt.update(STREETS, camera, undefined, TABLE);
    expect(belt.mesh.visible).toBe(false);
    expect(belt.triangles).toBe(0);
    belt.update(STREETS, camera, 'halloween', TABLE);
    expect(belt.mesh.visible).toBe(true);
    // A holiday the table names nothing for.
    belt.update(STREETS, camera, 'winter-lights', TABLE);
    expect(belt.mesh.visible).toBe(false);
    belt.update(STREETS, camera, 'halloween', TABLE);
    belt.setShown(false);
    expect(belt.mesh.visible).toBe(false);
    belt.update(STREETS, camera, 'halloween', TABLE);
    expect(belt.mesh.visible).toBe(false);
    belt.setShown(true);
    belt.update(STREETS, { x: 1e6, z: 1e6 }, 'halloween', TABLE);
    expect(belt.mesh.visible).toBe(false);
  });

  it('marks the glowing parts’ vertices, and only theirs', () => {
    const camera = cameraWith(1);
    const belt = new DecorationBelt('stylised');
    belt.update(STREETS, camera, 'halloween', TABLE);
    const glow = Array.from(belt.mesh.geometry.getAttribute(DECORATION_GLOW_ATTRIBUTE).array);
    const perItem = PROBE.parts.length * DECORATION_PART_TRIANGLES * 3;
    expect(glow.length % perItem).toBe(0);
    for (let at = 0; at < glow.length; at += 1) {
      // Each item's first box is lit and its second glows.
      expect(glow[at]).toBe(at % perItem < DECORATION_PART_TRIANGLES * 3 ? 0 : 1);
    }
  });

  it('places no item past REALISTIC_DECORATION_TRIANGLES, and only whole items', () => {
    const heavy: DecorationKind = {
      ...PROBE,
      parts: Array.from({ length: 100 }, () => PROBE.parts[0] as DecorationKind['parts'][number]),
    };
    const camera = cameraWith(2);
    const belt = new DecorationBelt('stylised');
    belt.update(STREETS, camera, 'halloween', { halloween: [heavy] });
    const perItem = heavy.parts.length * DECORATION_PART_TRIANGLES;
    expect(belt.triangles).toBeGreaterThan(REALISTIC_DECORATION_TRIANGLES - perItem);
    expect(belt.triangles).toBeLessThanOrEqual(REALISTIC_DECORATION_TRIANGLES);
    expect(belt.triangles % perItem).toBe(0);
    // An item whose kind the table does not hold is not drawn at all.
    expect(decorationGeometry([], [PROBE]).getAttribute('position').count).toBe(0);
  });
});

describe('the belt’s Halloween set — #1625', () => {
  const halloween = HOLIDAY_DECORATIONS.halloween ?? [];

  it('builds each shape from its own triangles: a pumpkin 96, a stalk 10, a face 2', () => {
    expect(decorationShapeTriangles('box')).toBe(DECORATION_PART_TRIANGLES);
    expect(decorationShapeTriangles('pumpkin')).toBe(96);
    expect(decorationShapeTriangles('stalk')).toBe(10);
    expect(decorationShapeTriangles('face')).toBe(2);
    // A pumpkin and its stalk inside the issue's 80 to 140; a face adds 6.
    const plain = halloween.find((kind) => kind.item === 'pumpkin');
    const jack = halloween.find((kind) => kind.item === 'jack-o-lantern');
    if (plain === undefined || jack === undefined) throw new Error('no Halloween kinds');
    expect(decorationKindTriangles(plain)).toBe(106);
    expect(decorationKindTriangles(jack) - decorationKindTriangles(plain)).toBe(6);
  });

  it('stands each item on its base, its pumpkins’ feet exactly there', () => {
    const camera = cameraWith(2);
    const belt = new DecorationBelt('stylised');
    belt.update(STREETS, camera, 'halloween', HOLIDAY_DECORATIONS);
    expect(belt.triangles).toBeGreaterThan(0);
    // The belt's vertices, every one at or above some item's base, and the
    // lowest of all at the lowest base.
    const items = decorationsFor(
      STREETS.filter((street) => inReach(street, camera)),
      'halloween',
      HOLIDAY_DECORATIONS,
    );
    const position = belt.mesh.geometry.getAttribute('position');
    let lowest = Number.POSITIVE_INFINITY;
    for (let at = 0; at < position.count; at += 1) lowest = Math.min(lowest, position.getY(at));
    expect(lowest).toBeCloseTo(Math.min(...items.map((item) => item.base)), 4);
    // One item alone: its geometry's foot is its base, and not its anchor's
    // height, which is the front path's end, below the step.
    const one = items.find((item) => Math.abs(item.base - item.anchor.y) > 0.05);
    if (one === undefined) throw new Error('no item whose step stands off its path');
    const alone = decorationGeometry([one], halloween).getAttribute('position');
    let foot = Number.POSITIVE_INFINITY;
    for (let at = 0; at < alone.count; at += 1) foot = Math.min(foot, alone.getY(at));
    expect(foot).toBeCloseTo(one.base, 4);
    belt.dispose();
  });

  it('stays under REALISTIC_DECORATION_TRIANGLES with two villages in reach, at its heaviest on every house', () => {
    const camera = cameraWith(2);
    const reached = STREETS.filter((street) => inReach(street, camera));
    const belt = new DecorationBelt('realistic');
    belt.update(STREETS, camera, 'halloween', HOLIDAY_DECORATIONS);
    const items = decorationsFor(reached, 'halloween', HOLIDAY_DECORATIONS);
    const wanted = items.reduce((sum, item) => {
      const kind = halloween.find((each) => each.item === item.item);
      return sum + (kind === undefined ? 0 : decorationKindTriangles(kind));
    }, 0);
    // Every item drawn — none dropped at the ceiling — and under it.
    expect(belt.triangles).toBe(wanted);
    expect(belt.triangles).toBeGreaterThan(0);
    expect(belt.triangles).toBeLessThan(REALISTIC_DECORATION_TRIANGLES);
    // The worst a draw could do: the heaviest arrangement on every house step in reach.
    const houses = reached
      .flatMap((street) => street.anchors)
      .filter((anchor) => anchor.step?.building === 'building').length;
    const heaviest = Math.max(...halloween.map((kind) => decorationKindTriangles(kind)));
    expect(houses).toBeGreaterThan(5);
    expect(houses * heaviest).toBeLessThan(REALISTIC_DECORATION_TRIANGLES);
    belt.dispose();
  });
});

describe('the belt’s winter lights — #1626', () => {
  // The lights, the wreath and the bows: #1627's tree is its own share, below.
  const winter = (HOLIDAY_DECORATIONS['winter-lights'] ?? []).filter(
    (kind) => kind.item !== VILLAGE_TREE,
  );

  it('builds a bulb of 8 triangles and a wreath of 80', () => {
    expect(decorationShapeTriangles('bulb')).toBe(8);
    expect(decorationShapeTriangles('wreath')).toBe(80);
    // The issue's bulb is 2 to 8 triangles; a lamp post's twelve, 96.
    const post = winter.find((kind) => kind.item === 'post-lights');
    if (post === undefined) throw new Error('no post lights');
    expect(decorationKindTriangles(post)).toBe(12 * 8);
  });

  it('stays inside its share with two villages in reach at their heaviest, leaving #1627 its headroom', () => {
    const camera = cameraWith(2);
    const reached = STREETS.filter((street) => inReach(street, camera));
    // Every winter kind on every anchor it may take: the most a draw could place.
    const heaviest: ItemTable = {
      'winter-lights': winter.map((kind) => ({ ...kind, chance: 1 })),
    };
    const items = decorationsFor(reached, 'winter-lights', heaviest);
    const worst = items.reduce((sum, item) => {
      const kind = winter.find((each) => each.item === item.item);
      return sum + (kind === undefined ? 0 : decorationKindTriangles(kind));
    }, 0);
    expect(new Set(items.map((item) => item.item)).size).toBe(winter.length);
    expect(worst).toBeGreaterThan(REALISTIC_WINTER_LIGHTS_TRIANGLES / 2);
    expect(worst).toBeLessThanOrEqual(REALISTIC_WINTER_LIGHTS_TRIANGLES);
    // #1627's tree has the rest.
    expect(
      REALISTIC_DECORATION_TRIANGLES - REALISTIC_WINTER_LIGHTS_TRIANGLES,
    ).toBeGreaterThanOrEqual(4_000);
    // And the belt draws the product's own draw whole, in both worlds alike.
    const belt = new DecorationBelt('realistic');
    belt.update(STREETS, camera, 'winter-lights', HOLIDAY_DECORATIONS);
    expect(belt.triangles).toBeGreaterThan(0);
    // #1627: and the trees on top of the lights.
    const tree = (HOLIDAY_DECORATIONS['winter-lights'] ?? []).find(
      (kind) => kind.item === VILLAGE_TREE,
    );
    if (tree === undefined) throw new Error('no village-square tree');
    expect(belt.triangles).toBeLessThanOrEqual(worst + 2 * decorationKindTriangles(tree));
    belt.dispose();
  });
});

describe('the belt’s village-square tree — #1627', () => {
  const winter = HOLIDAY_DECORATIONS['winter-lights'] ?? [];
  const tree = winter.find((kind) => kind.item === VILLAGE_TREE) as DecorationKind;

  it('stays under REALISTIC_DECORATION_TRIANGLES with the winter lights at their heaviest, both villages in reach', () => {
    const camera = cameraWith(2);
    const reached = STREETS.filter((street) => inReach(street, camera));
    const heaviest: ItemTable = {
      'winter-lights': winter.map((kind) => ({ ...kind, chance: 1 })),
    };
    const items = decorationsFor(reached, 'winter-lights', heaviest);
    // Non-vacuity: a tree in each village in reach, among every other kind.
    expect(items.filter((item) => item.item === VILLAGE_TREE)).toHaveLength(2);
    expect(new Set(items.map((item) => item.item)).size).toBe(winter.length);
    const worst = items.reduce((sum, item) => {
      const kind = winter.find((each) => each.item === item.item);
      return sum + (kind === undefined ? 0 : decorationKindTriangles(kind));
    }, 0);
    expect(decorationKindTriangles(tree)).toBe(272);
    expect(worst).toBeLessThanOrEqual(REALISTIC_DECORATION_TRIANGLES);
    // So the belt keeps every one of them, the trees with the rest.
    const belt = new DecorationBelt('realistic');
    belt.update(STREETS, camera, 'winter-lights', heaviest);
    expect(belt.triangles).toBe(worst);
    expect(belt.itemsDrawn(VILLAGE_TREE)).toBe(2);
    belt.dispose();
  });

  it('counts the trees it draws, and none where it is not drawn', () => {
    const camera = cameraWith(1);
    const belt = new DecorationBelt('stylised');
    belt.update(STREETS, camera, 'winter-lights', HOLIDAY_DECORATIONS);
    expect(belt.itemsDrawn(VILLAGE_TREE)).toBe(1);
    belt.update(STREETS, camera, 'halloween', HOLIDAY_DECORATIONS);
    expect(belt.itemsDrawn(VILLAGE_TREE)).toBe(0);
    belt.update(STREETS, camera, 'winter-lights', HOLIDAY_DECORATIONS);
    expect(belt.itemsDrawn(VILLAGE_TREE)).toBe(1);
    // Hidden, before the next frame rebuilds it: not drawn, so none counted.
    belt.setShown(false);
    expect(belt.itemsDrawn(VILLAGE_TREE)).toBe(0);
    belt.update(STREETS, camera, 'winter-lights', HOLIDAY_DECORATIONS);
    expect(belt.itemsDrawn(VILLAGE_TREE)).toBe(0);
    belt.dispose();
  });
});

/** A material as the belt holds it: what the suite calls on it. @see compiled */
interface Compilable {
  onBeforeCompile(shader: unknown, renderer: unknown): void;
  customProgramCacheKey(): string;
  readonly version: number;
}

/**
 * Runs a material's `onBeforeCompile` over a shader holding every chunk the
 * belt's splices and the realistic air's look for, as the renderer would —
 * the shape `road-wear.test.ts` uses, since nothing here may import three.
 */
function compiled(material: Compilable): {
  readonly vertexShader: string;
  readonly fragmentShader: string;
  readonly uniforms: Record<string, { value: unknown }>;
} {
  const shader = {
    vertexShader: [
      '#include <common>',
      '#include <fog_pars_vertex>',
      'void main() {',
      '#include <color_vertex>',
      '#include <fog_vertex>',
      '}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>',
      '#include <fog_pars_fragment>',
      'void main() {',
      '#include <opaque_fragment>',
      '#include <fog_fragment>',
      '}',
    ].join('\n'),
    uniforms: {} as Record<string, { value: unknown }>,
    defines: {},
  };
  material.onBeforeCompile(shader, undefined);
  return shader;
}

describe('the decorations’ glow — #1624', () => {
  for (const world of ['stylised', 'realistic'] as const) {
    it(`is spliced into the ${world} world’s lit program, and adds no uniform that could change it`, () => {
      const belt = new DecorationBelt(world);
      const material = belt.mesh.material as unknown as Compilable;
      const shader = compiled(material);
      expect(shader.vertexShader).toContain(`attribute float ${DECORATION_GLOW_ATTRIBUTE};`);
      expect(shader.vertexShader).toContain(`vOylGlow = ${DECORATION_GLOW_ATTRIBUTE};`);
      // After the lit colour is written out, so it overrides the lighting.
      const fragment = shader.fragmentShader;
      const glow = fragment.indexOf(
        'gl_FragColor.rgb = mix(gl_FragColor.rgb, diffuseColor.rgb, vOylGlow);',
      );
      expect(glow).toBeGreaterThan(fragment.indexOf('#include <opaque_fragment>'));
      // Steady (WCAG 2.3.1): the glow brings no uniform at all — no time, no
      // pulse. The realistic world's material brings only its air's, which
      // `withAtmosphere` adds to every realistic material and nothing animates
      // per material.
      const added = Object.keys(shader.uniforms);
      if (world === 'stylised') expect(added).toEqual([]);
      else for (const name of added) expect(name, name).toMatch(/^oyl(Fog|Sky|Valley)/);
      expect(material.customProgramCacheKey()).toContain('oyl-decoration-glow');
    });
  }

  it('changes nothing about its material from frame to frame', () => {
    const camera = cameraWith(1);
    const belt = new DecorationBelt('stylised');
    const material = belt.mesh.material as unknown as Compilable;
    belt.update(STREETS, camera, 'halloween', TABLE);
    const version = material.version;
    for (let frame = 0; frame < 100; frame += 1) belt.update(STREETS, camera, 'halloween', TABLE);
    expect(belt.mesh.material).toBe(material);
    expect(material.version).toBe(version);
  });
});

/** sRGB to linear, as `three-renderer.test.ts` §`toLinear` restates three's — this file may not import three. */
function toLinear(channel: number): number {
  const proportion = channel / 255;
  return proportion < 0.04045
    ? proportion * 0.0773993808
    : Math.pow(proportion * 0.9478672986 + 0.0521327014, 2.4);
}

/** A long straight's whole dressing, every kind and every palette among its seeds — #2389. */
const DRESSING_ROUTE = northRoute(8_000, () => 0);
const DRESSING: readonly DressingPiece[] = [1, 2, 3, 4, 5, 6].flatMap((seed) =>
  courseDressingAt(
    DRESSING_ROUTE,
    corridorOrigin(DRESSING_ROUTE),
    seed,
    0,
    DRESSING_ROUTE.totalDistance,
  ),
);

/** The triangles a piece of dressing is, by its own parts. */
function dressingTriangles(pieces: readonly DressingPiece[]): number {
  return pieces.reduce(
    (sum, piece) =>
      sum +
      dressingParts(piece).reduce((parts, part) => parts + decorationShapeTriangles(part.shape), 0),
    0,
  );
}

describe('the course dressing, in the belt’s one call — #2389', () => {
  const pieces = DRESSING.slice(0, 20);
  const away = { x: 1e6, z: 1e6 };

  it('draws the dressing as the belt’s ONE mesh with no holiday at all, and is hidden with none', () => {
    expect(new Set(DRESSING.map((piece) => piece.kind)).size).toBe(3);
    expect(new Set(DRESSING.map((piece) => piece.palette)).size).toBeGreaterThan(1);
    for (const world of ['stylised', 'realistic'] as const) {
      const belt = new DecorationBelt(world);
      belt.update([], away, undefined, TABLE, pieces);
      expect(belt.mesh.visible).toBe(true);
      expect(Array.isArray(belt.mesh.material)).toBe(false);
      expect(belt.mesh.geometry.groups).toEqual([]);
      expect(belt.triangles).toBe(dressingTriangles(pieces));
      expect(belt.dressingDrawn).toBe(pieces.length);
      belt.update([], away, undefined, TABLE, []);
      expect(belt.mesh.visible).toBe(false);
      expect(belt.dressingDrawn).toBe(0);
      belt.dispose();
    }
  });

  it('stands each piece where it is placed, turned by its yaw', () => {
    const arch = DRESSING.find((piece) => piece.kind === 'arch');
    if (arch === undefined) throw new Error('no arch');
    const belt = new DecorationBelt('stylised');
    belt.update([], away, undefined, TABLE, [arch]);
    const position = belt.mesh.geometry.getAttribute('position');
    let top = -Infinity;
    let bottom = Infinity;
    let across = 0;
    for (let at = 0; at < position.count; at += 1) {
      top = Math.max(top, position.getY(at));
      bottom = Math.min(bottom, position.getY(at));
      across = Math.max(across, Math.hypot(position.getX(at) - arch.x, position.getZ(at) - arch.z));
    }
    expect(bottom).toBeCloseTo(arch.y, 4);
    expect(top).toBeCloseTo(arch.y + arch.height, 4);
    // Its beam spans the road: its posts are 4.5 m either side of its middle.
    expect(across).toBeGreaterThan(4.5);
    expect(across).toBeLessThan(6);
    belt.dispose();
  });

  it('adds the dressing to the holiday’s items in the same mesh', () => {
    const camera = cameraWith(2);
    const holiday = new DecorationBelt('stylised');
    holiday.update(STREETS, camera, 'halloween', TABLE);
    const both = new DecorationBelt('stylised');
    both.update(STREETS, camera, 'halloween', TABLE, pieces);
    expect(holiday.triangles).toBeGreaterThan(0);
    expect(both.triangles).toBe(holiday.triangles + dressingTriangles(pieces));
    expect(both.itemsDrawn('probe')).toBe(holiday.itemsDrawn('probe'));
    expect(both.dressingDrawn).toBe(pieces.length);
    holiday.dispose();
    both.dispose();
  });

  it('uploads nothing while the frame carries the same pieces, and rebuilds once when they change', () => {
    const belt = new DecorationBelt('stylised');
    belt.update([], away, undefined, TABLE, pieces);
    const rebuilds = belt.rebuilds;
    const geometry = belt.mesh.geometry;
    // Every frame a new list of the same pieces, as the scene hands it.
    for (let frame = 0; frame < 50; frame += 1) {
      belt.update([], away, undefined, TABLE, [...pieces]);
    }
    expect(belt.rebuilds).toBe(rebuilds);
    expect(belt.mesh.geometry).toBe(geometry);
    belt.update([], away, undefined, TABLE, pieces.slice(1));
    expect(belt.rebuilds).toBe(rebuilds + 1);
    expect(belt.dressingDrawn).toBe(pieces.length - 1);
    belt.update([], away, undefined, TABLE, pieces.slice(1));
    expect(belt.rebuilds).toBe(rebuilds + 1);
    belt.dispose();
  });

  it('draws none with the world hidden', () => {
    const belt = new DecorationBelt('stylised');
    belt.setShown(false);
    belt.update([], away, undefined, TABLE, pieces);
    expect(belt.mesh.visible).toBe(false);
    expect(belt.dressingDrawn).toBe(0);
    belt.setShown(true);
    belt.update([], away, undefined, TABLE, pieces);
    expect(belt.dressingDrawn).toBe(pieces.length);
    belt.dispose();
  });

  it('draws whole pieces only, never past COURSE_DRESSING_TRIANGLES nor the belt’s whole', () => {
    const arch = DRESSING.find((piece) => piece.kind === 'arch');
    if (arch === undefined) throw new Error('no arch');
    const flood = Array.from({ length: 100 }, (_, at) => ({ ...arch, along: arch.along + at }));
    const belt = new DecorationBelt('stylised');
    belt.update([], away, undefined, TABLE, flood);
    expect(belt.triangles).toBe(COURSE_DRESSING_TRIANGLES);
    expect(belt.dressingDrawn).toBe(COURSE_DRESSING_TRIANGLES / 60);
    // A holiday that fills the belt leaves no room past its whole.
    const heavy: DecorationKind = {
      ...PROBE,
      parts: Array.from({ length: 100 }, () => PROBE.parts[0] as DecorationKind['parts'][number]),
    };
    belt.update(STREETS, cameraWith(2), 'halloween', { halloween: [heavy] }, flood);
    expect(belt.triangles).toBeLessThanOrEqual(REALISTIC_DECORATION_TRIANGLES);
    belt.dispose();
  });

  it('leaves the heaviest holiday and the heaviest dressing room in the belt together', () => {
    // The winter lights' share, a village-square tree in each of two villages,
    // and the dressing's share: the most the belt is ever asked for at once.
    const tree = (HOLIDAY_DECORATIONS['winter-lights'] ?? []).find(
      (kind) => kind.item === VILLAGE_TREE,
    );
    if (tree === undefined) throw new Error('no village-square tree');
    expect(
      REALISTIC_WINTER_LIGHTS_TRIANGLES +
        2 * decorationKindTriangles(tree) +
        COURSE_DRESSING_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_DECORATION_TRIANGLES);
    // And the product's own winter set beside a frame's worth of dressing keeps every piece.
    const belt = new DecorationBelt('realistic');
    belt.update(
      STREETS,
      cameraWith(2),
      'winter-lights',
      HOLIDAY_DECORATIONS,
      DRESSING.slice(0, 48),
    );
    expect(belt.dressingDrawn).toBe(48);
    belt.dispose();
  });
});

describe('the decorations and “lights no colour past white” — #1624', () => {
  it('holds every LIT part to it, and leaves the glowing parts out of it', () => {
    // `three-renderer.test.ts` §"lights no colour past white" sweeps the
    // product's style tables, which the decorations are not in. Their lit
    // parts are held to the same bound here; a GLOWING part is excluded by
    // design — it leaves the lighting with its own colour, so the sun's
    // `PEAK_IRRADIANCE` never multiplies it, and an sRGB colour is never past
    // white. The product's table is empty until #1625 to #1627, so the probe
    // is swept too, so the sweep is not vacuous.
    const kinds = [...Object.values(HOLIDAY_DECORATIONS).flatMap((each) => each ?? []), PROBE];
    // #2389: and the course dressing's, every piece of every palette, in the same belt.
    const lit = [
      ...kinds.flatMap((kind) => kind.parts),
      ...DRESSING.flatMap((piece) => dressingParts(piece)),
    ].filter((part) => !part.glows);
    expect(lit.length).toBeGreaterThan(0);
    for (const part of lit) {
      for (const shift of [16, 8, 0]) {
        expect(toLinear((part.colour >> shift) & 0xff) * PEAK_IRRADIANCE).toBeLessThanOrEqual(1);
      }
    }
  });
});
