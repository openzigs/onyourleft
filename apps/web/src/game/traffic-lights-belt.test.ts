// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The traffic lights' belt — #4365 (`three-renderer.ts` §`SignalPostBelt`):
 * one instanced mesh, built in code, each light standing where the frame
 * says, and its lamps a fixed look — the green lit, the red and amber dark —
 * that never changes from frame to frame. Since the owner's ride of
 * 2026-12-14 the light is modelled as a signal is built: a round pole on its
 * base, a head on a backplate, three round lenses and a visor over each.
 */

import { describe, expect, it } from 'vitest';

import { REALISTIC_TRAFFIC_LIGHT_DRAW_CALLS } from './realistic-budget';
import {
  DECORATION_GLOW_ATTRIBUTE,
  TRAFFIC_LIGHT_COLOURS,
  SignalPostBelt,
  signalPostBeltFor,
  signalPostGeometry,
} from './three-renderer';
import { SIDE_ROAD_STRUCTURE_MARGIN_METRES } from './cross-streets';
import { ROAD_WIDTH_METRES } from './terrain';
import {
  TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES,
  TRAFFIC_LIGHT_BASE,
  TRAFFIC_LIGHT_BRACKET,
  TRAFFIC_LIGHT_CAP_METRES,
  TRAFFIC_LIGHT_FOOTING_METRES,
  TRAFFIC_LIGHT_FOOTPRINT,
  TRAFFIC_LIGHT_HEAD,
  TRAFFIC_LIGHT_HEAD_DEPTHS,
  TRAFFIC_LIGHT_LAMP_METRES,
  TRAFFIC_LIGHT_MODEL_OVERHANG,
  TRAFFIC_LIGHT_POLE_METRES,
  TRAFFIC_LIGHT_ROAD_CLEAR_METRES,
  TRAFFIC_LIGHT_TOP_METRES,
  TRAFFIC_LIGHT_VISOR,
  TRAFFIC_LIGHTS_PER_FRAME,
  type SignalPost,
} from './traffic-lights';

const light: SignalPost = { x: -3.85, y: 10, z: 990, rotation: Math.PI, along: 990 };
const other: SignalPost = { x: 12, y: 11.5, z: 1_400, rotation: 0.6, along: 1_410 };

/** An sRGB hex as three's linear working colour, written out independently. */
function linear(hex: number): readonly [number, number, number] {
  const channel = (value: number): number => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  return [channel((hex >> 16) & 0xff), channel((hex >> 8) & 0xff), channel(hex & 0xff)];
}

describe('one light’s geometry — #4365', () => {
  const geometry = signalPostGeometry();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const colours = geometry.getAttribute('color');
  const glow = geometry.getAttribute(DECORATION_GLOW_ATTRIBUTE);
  const count = positions.count;
  const point = (at: number): readonly [number, number, number] => [
    positions.getX(at),
    positions.getY(at),
    positions.getZ(at),
  ];
  const paintOf = (at: number): string =>
    [colours.getX(at), colours.getY(at), colours.getZ(at)].map((v) => v.toFixed(4)).join();
  const paint = (hex: number): string =>
    linear(hex)
      .map((v) => v.toFixed(4))
      .join();
  /** Every vertex painted `hex`. */
  const painted = (hex: number): number[] => {
    const found: number[] = [];
    for (let at = 0; at < count; at += 1) if (paintOf(at) === paint(hex)) found.push(at);
    return found;
  };

  // Where the head's parts are, from the kit's own dimensions.
  const headTop = TRAFFIC_LIGHT_TOP_METRES - TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES;
  const face =
    TRAFFIC_LIGHT_POLE_METRES / 2 +
    TRAFFIC_LIGHT_HEAD_DEPTHS.standoff +
    TRAFFIC_LIGHT_HEAD_DEPTHS.housing;
  const section = TRAFFIC_LIGHT_HEAD.height / 3;

  /**
   * The lenses, read off the geometry and not off its paint: every triangle
   * that lies flat a hair in front of the housing's face, grouped by the
   * section of the head it is in, the top one first.
   */
  const lenses = ((): number[][] => {
    const bySection: number[][] = [[], [], []];
    for (let first = 0; first < count; first += 3) {
      const corners = [first, first + 1, first + 2];
      const flat = corners.every((at) => {
        const z = positions.getZ(at);
        return z > face + 0.001 && z < face + 0.01;
      });
      if (!flat) continue;
      const middle = corners.reduce((sum, at) => sum + positions.getY(at), 0) / 3;
      bySection[Math.floor((headTop - middle) / section)]?.push(...corners);
    }
    return bySection;
  })();

  it('is 208 triangles, standing on its footing and no taller than its top', () => {
    expect(count / 3).toBe(208);
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let at = 0; at < count; at += 1) {
      low = Math.min(low, positions.getY(at));
      high = Math.max(high, positions.getY(at));
    }
    expect(low).toBeCloseTo(-TRAFFIC_LIGHT_FOOTING_METRES, 6);
    expect(high).toBeCloseTo(TRAFFIC_LIGHT_TOP_METRES, 6);
  });

  it('has three round lenses in a column on the housing’s face: red over amber over green', () => {
    const order = [
      [TRAFFIC_LIGHT_COLOURS.red],
      [TRAFFIC_LIGHT_COLOURS.amber],
      [TRAFFIC_LIGHT_COLOURS.green, TRAFFIC_LIGHT_COLOURS.greenCore],
    ];
    expect(lenses.map((lens) => lens.length / 3)).toEqual([12, 12, 12]);
    lenses.forEach((lens, index) => {
      const y = headTop - section * (index + 0.5);
      const allowed = (order[index] ?? []).map(paint);
      let rim = 0;
      for (const at of lens) {
        expect(allowed).toContain(paintOf(at));
        // Facing the rider.
        expect([normals.getX(at), normals.getY(at), normals.getZ(at)]).toEqual([0, 0, 1]);
        // Round: each corner is the lens's middle or on its rim.
        const [x, py] = point(at);
        const out = Math.hypot(x, py - y);
        if (out > 1e-6) {
          expect(out).toBeCloseTo(TRAFFIC_LIGHT_LAMP_METRES / 2, 5);
          rim += 1;
        }
      }
      // Twelve triangles, two rim corners each.
      expect(rim).toBe(24);
    });
  });

  it('lights the green lens alone, at the foot of the head, brighter at its middle', () => {
    const lit: number[] = [];
    for (let at = 0; at < count; at += 1) if (glow.getX(at) !== 0) lit.push(at);
    // The whole of the lowest lens, fully lit, and nothing else at all.
    expect([...lit].sort((a, b) => a - b)).toEqual([...(lenses[2] ?? [])].sort((a, b) => a - b));
    expect(lit).toHaveLength(36);
    const y = headTop - section * 2.5;
    for (const at of lit) {
      expect(glow.getX(at)).toBe(1);
      const [x, py] = point(at);
      const middle = Math.hypot(x, py - y) < 1e-6;
      expect(paintOf(at)).toBe(
        paint(middle ? TRAFFIC_LIGHT_COLOURS.greenCore : TRAFFIC_LIGHT_COLOURS.green),
      );
    }
    // The red and amber are there, dark: their own colours, and not lit.
    for (const hex of [TRAFFIC_LIGHT_COLOURS.red, TRAFFIC_LIGHT_COLOURS.amber]) {
      const dark = painted(hex);
      expect(dark).toHaveLength(36);
      for (const at of dark) expect(glow.getX(at)).toBe(0);
    }
  });

  it('hoods each lens with a visor, drawn inside and out, that stays inside the footprint', () => {
    // A visor is everything in front of the lenses' plane.
    const hood = TRAFFIC_LIGHT_LAMP_METRES / 2 + TRAFFIC_LIGHT_VISOR.clearance;
    const tips: number[] = [];
    for (let at = 0; at < count; at += 1) if (positions.getZ(at) > face + 0.01) tips.push(at);
    const outside = tips.filter((at) => paintOf(at) === paint(TRAFFIC_LIGHT_COLOURS.housing));
    const inside = tips.filter((at) => paintOf(at) === paint(TRAFFIC_LIGHT_COLOURS.visorInside));
    expect(outside.length).toBeGreaterThan(0);
    expect(inside.length).toBe(outside.length);
    expect(inside.length + outside.length).toBe(tips.length);
    let reach = 0;
    [0, 1, 2].forEach((index) => {
      const y = headTop - section * (index + 0.5);
      const own = tips.filter((at) => Math.abs(positions.getY(at) - y) < section / 2);
      // Bent round its own lens, clear of the glass, and over its top.
      expect(own.length).toBeGreaterThan(0);
      let highest = Number.NEGATIVE_INFINITY;
      for (const at of own) {
        const [x, py, z] = point(at);
        expect(Math.hypot(x, py - y)).toBeCloseTo(hood, 5);
        highest = Math.max(highest, py - y);
        reach = Math.max(reach, z);
      }
      expect(highest).toBeCloseTo(hood, 5);
    });
    // Its longest reach is the head's depth, the footprint's front, and no further.
    expect(reach).toBeCloseTo(TRAFFIC_LIGHT_FOOTPRINT.front, 6);
    expect(
      TRAFFIC_LIGHT_HEAD_DEPTHS.standoff +
        TRAFFIC_LIGHT_HEAD_DEPTHS.housing +
        TRAFFIC_LIGHT_HEAD_DEPTHS.visor,
    ).toBeCloseTo(TRAFFIC_LIGHT_HEAD.depth, 9);
  });

  it('faces each visor’s outside away from its lens and its inside toward it, cut away to its shortest at the lens’s middle', () => {
    const hood = TRAFFIC_LIGHT_LAMP_METRES / 2 + TRAFFIC_LIGHT_VISOR.clearance;
    const inside = paint(TRAFFIC_LIGHT_COLOURS.visorInside);
    const outside = paint(TRAFFIC_LIGHT_COLOURS.housing);
    let inward = 0;
    let outward = 0;
    let shortest = Number.POSITIVE_INFINITY;
    for (let first = 0; first < count; first += 3) {
      const corners = [first, first + 1, first + 2];
      // A visor's triangle is one that reaches in front of the lenses' plane.
      if (!corners.some((at) => positions.getZ(at) > face + 0.01)) continue;
      for (const at of corners) {
        const [x, y, z] = point(at);
        // Its own lens's axis runs through the middle of its section of the head.
        const index = Math.floor((headTop - y) / section + 1e-9);
        const middle = headTop - section * (Math.min(2, Math.max(0, index)) + 0.5);
        // How far the normal points away from that axis, a unit at most.
        const away = (normals.getX(at) * x + normals.getY(at) * (y - middle)) / hood;
        expect(normals.getZ(at)).toBe(0);
        if (paintOf(at) === inside) {
          expect(away).toBeCloseTo(-1, 5);
          inward += 1;
        } else {
          expect(paintOf(at)).toBe(outside);
          expect(away).toBeCloseTo(1, 5);
          outward += 1;
        }
        if (z > face + 0.01) shortest = Math.min(shortest, z - face);
      }
    }
    // Three visors of six strips, two triangles a side.
    expect(inward).toBe(3 * 6 * 2 * 3);
    expect(outward).toBe(inward);
    expect(shortest).toBeCloseTo(TRAFFIC_LIGHT_HEAD_DEPTHS.visor * TRAFFIC_LIGHT_VISOR.least, 6);
  });

  it('holds every part of the model to the footprint, give or take its stated overhang', () => {
    const { across, back, front } = TRAFFIC_LIGHT_MODEL_OVERHANG;
    let widest = 0;
    let rearmost = 0;
    let foremost = 0;
    for (let at = 0; at < count; at += 1) {
      const [x, , z] = point(at);
      widest = Math.max(widest, Math.abs(x));
      rearmost = Math.min(rearmost, z);
      foremost = Math.max(foremost, z);
    }
    // The model reaches each limit and passes none: the backplate across, the
    // base behind the pole, the visors' tips in front.
    expect(widest).toBeCloseTo(TRAFFIC_LIGHT_FOOTPRINT.x + across, 6);
    expect(rearmost).toBeCloseTo(TRAFFIC_LIGHT_FOOTPRINT.back - back, 6);
    expect(foremost).toBeCloseTo(TRAFFIC_LIGHT_FOOTPRINT.front + front, 6);
    // And each overhang is inside every margin a footprint rule keeps.
    for (const overhang of [across, back, front]) {
      expect(overhang).toBeLessThan(TRAFFIC_LIGHT_ROAD_CLEAR_METRES - ROAD_WIDTH_METRES / 2);
      expect(overhang).toBeLessThan(SIDE_ROAD_STRUCTURE_MARGIN_METRES);
    }
  });

  it('holds the head off the pole on two brackets, each its inset from an end of the housing', () => {
    const pole = painted(TRAFFIC_LIGHT_COLOURS.pole);
    const back = TRAFFIC_LIGHT_POLE_METRES / 2 + TRAFFIC_LIGHT_HEAD_DEPTHS.standoff;
    const headFoot = headTop - TRAFFIC_LIGHT_HEAD.height;
    // A bracket's corners are the pole-coloured ones at the housing's back.
    const heights = new Set<string>();
    for (const at of pole) {
      const [x, y, z] = point(at);
      if (Math.abs(z - back) > 1e-6) continue;
      expect(Math.abs(x)).toBeCloseTo(TRAFFIC_LIGHT_BRACKET.half, 6);
      heights.add(y.toFixed(4));
    }
    const { half, inset } = TRAFFIC_LIGHT_BRACKET;
    expect([...heights].sort()).toEqual(
      [
        headFoot + inset - half,
        headFoot + inset + half,
        headTop - inset - half,
        headTop - inset + half,
      ].map((y) => y.toFixed(4)),
    );
  });

  it('stands the head on a backplate with a yellow border that stays behind the kerb', () => {
    const border = painted(TRAFFIC_LIGHT_COLOURS.border);
    // Four mitred strips on the plate's front.
    expect(border).toHaveLength(24);
    const edge = TRAFFIC_LIGHT_HEAD.width / 2 + TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES;
    let widest = 0;
    let highest = Number.NEGATIVE_INFINITY;
    let lowest = Number.POSITIVE_INFINITY;
    for (const at of border) {
      const [x, y] = point(at);
      widest = Math.max(widest, Math.abs(x));
      highest = Math.max(highest, y);
      lowest = Math.min(lowest, y);
      expect(normals.getZ(at)).toBe(1);
    }
    expect(widest).toBeCloseTo(edge, 6);
    expect(highest).toBeCloseTo(TRAFFIC_LIGHT_TOP_METRES, 6);
    expect(lowest).toBeCloseTo(
      TRAFFIC_LIGHT_TOP_METRES -
        TRAFFIC_LIGHT_HEAD.height -
        2 * TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES,
      6,
    );
    // Nothing of the light is wider than its plate …
    for (let at = 0; at < count; at += 1) {
      expect(Math.abs(positions.getX(at))).toBeLessThanOrEqual(edge + 1e-6);
    }
    // … and the plate's border is inside the gap the placement keeps between
    // the footprint and the kerb, so the plate overhangs no kerb.
    expect(TRAFFIC_LIGHT_FOOTPRINT.x).toBe(TRAFFIC_LIGHT_HEAD.width / 2);
    expect(TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES).toBeLessThan(
      TRAFFIC_LIGHT_ROAD_CLEAR_METRES - ROAD_WIDTH_METRES / 2,
    );
  });

  it('is a round pole on a wider base, narrower across than the housing', () => {
    const pole = painted(TRAFFIC_LIGHT_COLOURS.pole);
    /** The pole's corners at one height: how far out each is, and the directions they stand in. */
    const ring = (height: number): { readonly radii: string[]; readonly sides: number } => {
      const radii = new Set<string>();
      const corners = new Set<string>();
      for (const at of pole) {
        const [x, y, z] = point(at);
        if (Math.abs(y - height) > 1e-6) continue;
        radii.add(Math.hypot(x, z).toFixed(4));
        corners.add(`${(x + 1).toFixed(4)} ${(z + 1).toFixed(4)}`);
      }
      return { radii: [...radii], sides: corners.size };
    };
    const shaft = (TRAFFIC_LIGHT_POLE_METRES / 2).toFixed(4);
    const base = TRAFFIC_LIGHT_BASE.radius.toFixed(4);
    // The base, from the footing to its shoulder, then drawn in to the shaft,
    // which is one radius up to its cap: eight sides all the way.
    expect(ring(-TRAFFIC_LIGHT_FOOTING_METRES)).toEqual({ radii: [base], sides: 8 });
    expect(ring(TRAFFIC_LIGHT_BASE.shoulder)).toEqual({ radii: [base], sides: 8 });
    expect(ring(TRAFFIC_LIGHT_BASE.neck)).toEqual({ radii: [shaft], sides: 8 });
    expect(ring(TRAFFIC_LIGHT_TOP_METRES - TRAFFIC_LIGHT_CAP_METRES)).toEqual({
      radii: [shaft],
      sides: 8,
    });
    // Capped at a point, at the light's top.
    expect(ring(TRAFFIC_LIGHT_TOP_METRES).radii).toEqual(['0.0000']);
    expect(TRAFFIC_LIGHT_BASE.radius).toBeGreaterThan(TRAFFIC_LIGHT_POLE_METRES / 2);
    expect(TRAFFIC_LIGHT_BASE.radius).toBeLessThan(TRAFFIC_LIGHT_FOOTPRINT.x);
  });

  it('winds every triangle to face the way its normals point, each normal a unit long', () => {
    for (let first = 0; first < count; first += 3) {
      const [a, b, c] = [point(first), point(first + 1), point(first + 2)];
      const wound = [
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
        (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      ] as const;
      // No triangle is a sliver with no face.
      expect(Math.hypot(...wound)).toBeGreaterThan(1e-7);
      for (const at of [first, first + 1, first + 2]) {
        const normal = [normals.getX(at), normals.getY(at), normals.getZ(at)] as const;
        expect(Math.hypot(...normal)).toBeCloseTo(1, 5);
        expect(wound[0] * normal[0] + wound[1] * normal[1] + wound[2] * normal[2]).toBeGreaterThan(
          0,
        );
      }
    }
  });
});

describe('the belt — #4365', () => {
  it('is one mesh, so one draw call, and hidden until a frame carries a light', () => {
    const belt = new SignalPostBelt();
    const added: unknown[] = [];
    belt.addTo({ add: (mesh: unknown) => added.push(mesh) } as never);
    expect(added).toEqual([belt.mesh]);
    expect(added).toHaveLength(REALISTIC_TRAFFIC_LIGHT_DRAW_CALLS);
    expect(belt.mesh.visible).toBe(false);
    belt.update(undefined);
    expect(belt.mesh.visible).toBe(false);
    belt.dispose();
  });

  it('stands each light where the frame says, turned to face the rider, and hides with none', () => {
    const belt = new SignalPostBelt();
    belt.update([light, other]);
    const mesh = belt.mesh;
    expect(mesh.visible).toBe(true);
    expect(mesh.count).toBe(2);
    const m = mesh.instanceMatrix.array;
    expect([m[12], m[13], m[14]]).toEqual([
      Math.fround(light.x),
      Math.fround(light.y),
      Math.fround(light.z),
    ]);
    // Its z axis is the way its lamps face: `(sin, cos)` of the yaw.
    expect(m[8]).toBeCloseTo(Math.sin(light.rotation), 6);
    expect(m[10]).toBeCloseTo(Math.cos(light.rotation), 6);
    expect([m[28], m[29], m[30]]).toEqual([
      Math.fround(other.x),
      Math.fround(other.y),
      Math.fround(other.z),
    ]);
    belt.update([]);
    expect(mesh.visible).toBe(false);
    expect(mesh.count).toBe(0);
    belt.update(undefined);
    expect(mesh.visible).toBe(false);
    belt.dispose();
  });

  it('draws no more than its room', () => {
    const belt = new SignalPostBelt();
    belt.update(Array.from({ length: TRAFFIC_LIGHTS_PER_FRAME + 5 }, () => light));
    expect(belt.mesh.count).toBe(TRAFFIC_LIGHTS_PER_FRAME);
    belt.dispose();
  });

  it('is built, and in the scene, before a frame carries a light — whatever the rung — #4779', () => {
    // `ThreeGameView.prepare` compiles what is in the scene when it runs, so
    // the belt has to be there on a frame that carries no light: a ride that
    // starts out of reach of every mapped signal, a rung that draws none
    // (the ladder may step up to one mid-ride). This is the condition the
    // view builds its belt by, and it is not asked what the frame carries.
    // What three keys a program on, of a mesh (`WebGLPrograms.js`): which
    // attributes its geometry carries, and whether it is instanced and
    // coloured an instance at a time.
    const keyed = (belt: SignalPostBelt): string[] => [
      ...Object.entries(belt.mesh.geometry.attributes)
        .map(([name, each]) => `${name}/${String(each.itemSize)}`)
        .sort(),
      belt.mesh.isInstancedMesh ? 'instanced' : 'single',
      belt.mesh.instanceColor === null ? 'one colour' : 'a colour an instance',
    ];
    const added: unknown[] = [];
    const scene = { add: (mesh: unknown) => added.push(mesh) } as never;
    const belt = signalPostBeltFor(scene, true);
    expect(belt).toBeInstanceOf(SignalPostBelt);
    expect(added).toStrictEqual([belt?.mesh]);
    expect(belt?.mesh.visible).toBe(false);
    // The frame the view then hands it: no light, or none at all on a rung that draws none.
    belt?.update([]);
    belt?.update(undefined);
    expect(belt?.mesh).toMatchObject({ visible: false, count: 0 });
    const empty = keyed(belt as SignalPostBelt);
    // And the ride's first light: drawn by the mesh `prepare` compiled, as
    // it was compiled.
    belt?.update([light]);
    expect(belt?.mesh).toMatchObject({ visible: true, count: 1 });
    expect(empty).toEqual([
      'color/3',
      'normal/3',
      `${DECORATION_GLOW_ATTRIBUTE}/1`,
      'position/3',
      'instanced',
      'one colour',
    ]);
    expect(keyed(belt as SignalPostBelt)).toEqual(empty);
    belt?.dispose();
    // And none where no realistic world is drawn.
    expect(signalPostBeltFor(scene, false)).toBeUndefined();
    expect(added).toHaveLength(1);
  });

  it('glows by the decorations’ own rule: the lit lamp keeps its colour whatever the light', () => {
    const belt = new SignalPostBelt();
    const material = belt.mesh.material as unknown as {
      onBeforeCompile: (shader: unknown, renderer: unknown) => void;
      customProgramCacheKey(): string;
      vertexColors: boolean;
    };
    expect(material.vertexColors).toBe(true);
    expect(material.customProgramCacheKey()).toContain('oyl-decoration-glow');
    belt.dispose();
  });
});
