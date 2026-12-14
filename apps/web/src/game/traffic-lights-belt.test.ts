// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The traffic lights' belt — #4365 (`three-renderer.ts` §`SignalPostBelt`):
 * one instanced mesh, built in code, each light standing where the frame
 * says, and its lamps a fixed look — the green lit, the red and amber dark —
 * that never changes from frame to frame.
 */

import { describe, expect, it } from 'vitest';

import { REALISTIC_TRAFFIC_LIGHT_DRAW_CALLS } from './realistic-budget';
import {
  DECORATION_GLOW_ATTRIBUTE,
  TRAFFIC_LIGHT_COLOURS,
  SignalPostBelt,
  signalPostGeometry,
} from './three-renderer';
import {
  TRAFFIC_LIGHT_HEAD,
  TRAFFIC_LIGHT_TOP_METRES,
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
  const colours = geometry.getAttribute('color');
  const glow = geometry.getAttribute(DECORATION_GLOW_ATTRIBUTE);

  it('is 28 triangles, standing on its footing and no taller than its top', () => {
    expect(positions.count / 3).toBe(28);
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let at = 0; at < positions.count; at += 1) {
      low = Math.min(low, positions.getY(at));
      high = Math.max(high, positions.getY(at));
    }
    expect(low).toBeLessThan(0);
    expect(high).toBeCloseTo(TRAFFIC_LIGHT_TOP_METRES, 6);
  });

  it('lights the green lamp alone, at the foot of the head, facing +z', () => {
    const lit: number[] = [];
    for (let at = 0; at < glow.count; at += 1) if (glow.getX(at) === 1) lit.push(at);
    // One lamp: two triangles.
    expect(lit).toHaveLength(6);
    const green = linear(TRAFFIC_LIGHT_COLOURS.green);
    for (const at of lit) {
      expect(
        [colours.getX(at), colours.getY(at), colours.getZ(at)].map((v) => v.toFixed(4)),
      ).toEqual(green.map((v) => v.toFixed(4)));
      // In the head's lowest third, on its face.
      expect(positions.getY(at)).toBeLessThan(
        TRAFFIC_LIGHT_TOP_METRES - (2 * TRAFFIC_LIGHT_HEAD.height) / 3 + 1e-6,
      );
      expect(positions.getZ(at)).toBeGreaterThan(TRAFFIC_LIGHT_HEAD.depth);
    }
    // The red and amber are there, and dark: not lit, and painted their own dark colours.
    const painted = new Set<string>();
    for (let at = 0; at < colours.count; at += 1) {
      painted.add(
        [colours.getX(at), colours.getY(at), colours.getZ(at)].map((v) => v.toFixed(4)).join(),
      );
    }
    for (const hex of [TRAFFIC_LIGHT_COLOURS.red, TRAFFIC_LIGHT_COLOURS.amber]) {
      expect(
        painted.has(
          linear(hex)
            .map((v) => v.toFixed(4))
            .join(),
        ),
      ).toBe(true);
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
