// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * PR #3409, the owner's ruling of 2026-11-28 on #3281's looks: in rain the
 * road is wet in both worlds — the stylised road's unlit fragment mixes toward
 * the sky at a grazing look (`three-renderer.ts` §`withWetSheen`), and the
 * realistic road's photograph is darker and glossier (§`wettened`). What the
 * view writes into them each frame is the browser gate's:
 * `delivery.browser.spec.ts` §"#3281" reads it back off a real frame.
 */

import { describe, expect, it } from 'vitest';

import {
  PHOTOGRAPHIC_ROAD_ROUGHNESS,
  photographicRoadMaterial,
  stylisedRoadMaterial,
  wettened,
  type WetSheen,
} from './three-renderer';
import { WET_ROAD_ROUGHNESS, WET_ROAD_SHADE } from './weather-look';

/** The includes three's `meshbasic` shaders hold where the road's splices go. */
function basicShader(): {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, unknown>;
} {
  return {
    vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
    fragmentShader:
      '#include <common>\nvoid main() {\n#include <color_fragment>\n#include <opaque_fragment>\n#include <fog_fragment>\n}',
    uniforms: {},
  };
}

function sheenOf(): WetSheen {
  // The colour is never read here: only that the uniform IS the view's object.
  return { oylWetSheen: { value: 0 }, oylWetSky: { value: {} as WetSheen['oylWetSky']['value'] } };
}

describe('the stylised road’s wet sheen — PR #3409', () => {
  it('mixes the sky into the lit colour at a grazing look, before the fog, by the uniform the view writes', () => {
    const sheen = sheenOf();
    const material = stylisedRoadMaterial(sheen);
    const shader = basicShader();
    (
      material as unknown as { onBeforeCompile: (s: typeof shader, r: unknown) => void }
    ).onBeforeCompile(shader, undefined);
    // The same objects the view writes each frame, so a compile reads today's rain.
    expect(shader.uniforms['oylWetSheen']).toBe(sheen.oylWetSheen);
    expect(shader.uniforms['oylWetSky']).toBe(sheen.oylWetSky);
    const fragment = shader.fragmentShader;
    expect(fragment).toContain('uniform float oylWetSheen;');
    expect(fragment).toContain('uniform vec3 oylWetSky;');
    expect(fragment).toContain(
      'gl_FragColor.rgb = mix(gl_FragColor.rgb, oylWetSky, oylWetSheen * oylGraze * oylGraze);',
    );
    // From the view's direction against the road's up, at the surface's own world position.
    expect(fragment).toContain('1.0 - abs(normalize(cameraPosition - vDetailWorld).y)');
    // Over the lit colour `opaque_fragment` writes out, and before the fog.
    const mixAt = fragment.indexOf('gl_FragColor.rgb = mix(');
    expect(mixAt).toBeGreaterThan(fragment.indexOf('#include <opaque_fragment>'));
    expect(mixAt).toBeLessThan(fragment.indexOf('#include <fog_fragment>'));
    // The grain's world position is still declared for it: the two splices compose.
    expect(fragment).toContain('varying vec3 vDetailWorld;');
    // And a program of its own, so it never shares one compiled without the sheen.
    expect(material.customProgramCacheKey()).toContain('oyl-wet-sheen');
    expect(material.customProgramCacheKey()).toContain('oyl-surface-detail-road');
    material.dispose();
  });

  it('throws rather than draw a dry road where three moved the include', () => {
    const material = stylisedRoadMaterial(sheenOf());
    const shader = basicShader();
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', '');
    expect(() =>
      (
        material as unknown as { onBeforeCompile: (s: typeof shader, r: unknown) => void }
      ).onBeforeCompile(shader, undefined),
    ).toThrow(/opaque_fragment/);
    material.dispose();
  });
});

describe('the realistic road, wet — PR #3409', () => {
  it('is darker and glossier wet, and its own photograph dry again', () => {
    const fake = {} as Parameters<typeof photographicRoadMaterial>[0];
    const road = photographicRoadMaterial(fake, fake, false);
    expect(road.roughness).toBe(PHOTOGRAPHIC_ROAD_ROUGHNESS);
    expect(road.color.toArray()).toEqual([1, 1, 1]);
    expect(wettened(road, true)).toBe(road);
    expect(road.color.toArray()).toEqual([WET_ROAD_SHADE, WET_ROAD_SHADE, WET_ROAD_SHADE]);
    expect(road.roughness).toBe(WET_ROAD_ROUGHNESS);
    expect(WET_ROAD_ROUGHNESS).toBeLessThan(PHOTOGRAPHIC_ROAD_ROUGHNESS);
    wettened(road, false);
    expect(road.color.toArray()).toEqual([1, 1, 1]);
    expect(road.roughness).toBe(PHOTOGRAPHIC_ROAD_ROUGHNESS);
    road.dispose();
  });
});
