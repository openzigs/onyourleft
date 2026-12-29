// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What light reaches a rider and what they do with it — #4644: the arithmetic
 * of `rider-light.ts`, and the GLSL three is handed held to it. That every part
 * of a rider is taught it is `realistic-textures.test.ts`'s, and what the GPU
 * then draws `game.browser.spec.ts`'s.
 */

import { describe, expect, it } from 'vitest';

import { ASPHALT_MEAN } from '../../browser/realistic-surfaces-fixture';
import { GlslProgram, type GlslNumbers } from './glsl-program-testing';
import { glslFunction } from './glsl-testing';
import { REALISTIC_EXPOSURE, realisticExposureShareIn } from './realistic-light';
import { agxToneMapped, realisticSharesIn } from './realistic-look';
import {
  BOUNCE_ROAD_SHARE,
  bounceShare,
  CLOTH_LEAST_ROUGHNESS,
  CLOTH_NAP,
  clothNap,
  clothRoughness,
  CONTACT_GLSL,
  contactOcclusion,
  creasedNormals,
  FOLD_SLOPE,
  foldSlope,
  groundBounce,
  HELMET_CREASE_RADIANS,
  mirroredGround,
  RIDER_CLOTH_GLSL,
  RIDER_EDGE_GLSL,
  riderEdge,
  RIDER_FLECK,
  RIDER_LIGHT_FRAGMENT,
  RIDER_LIGHT_GLSL,
  RIDER_LIGHT_VERTEX,
  RIDER_LIGHT_VERTEX_PARS,
  ROAD_UNDER_RIDER,
  shadowAlpha,
  shadowDarkness,
  SKIN_WRAP,
  skinBleed,
} from './rider-light';
import {
  SHADE_COVER_SHEEN,
  shadeEdge,
  SHADE_FLECK_FLOOR,
  SHADE_RECEIVER_GLSL,
  shadeLit,
  shadeSky,
} from './shade-window';
import { indirectLight, LIGHT_NEAR_METRES } from './stored-light';
import { riderShadowIn, shadowShareIn, weatheredWorld } from './weather-look';
import { SUN_AMBIENT_SHARE, type WorldStyle } from './world';

/** A clear day's light on a horizontal surface, and what it is drawn at. */
const OPEN = { sky: 0.312, sun: 0.9 };
const EXPOSURE = 1.06;
const ROAD = ROAD_UNDER_RIDER[1];

const luminance = ([r, g, b]: readonly [number, number, number]): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('the light off the ground — #4644', () => {
  it('gives back the road’s and the ground’s own colours, in proportion to the light on them', () => {
    const got = [0, 0, 0];
    const into = {
      set: (x: number, y: number, z: number): void => {
        got.splice(0, 3, x, y, z);
      },
    };
    const road = { r: 0.1, g: 0.1, b: 0.08 };
    const snow = { r: 0.8, g: 0.8, b: 0.9 };
    const white = { r: 1, g: 1, b: 1 };
    groundBounce(road, snow, white, 1, into);
    expect(got[0]).toBeCloseTo(0.1 * BOUNCE_ROAD_SHARE + 0.8 * (1 - BOUNCE_ROAD_SHARE), 12);
    expect(got[2]).toBeCloseTo(0.08 * BOUNCE_ROAD_SHARE + 0.9 * (1 - BOUNCE_ROAD_SHARE), 12);
    const [once] = got;
    groundBounce(road, snow, { r: 0.5, g: 1, b: 1 }, 2, into);
    expect(got[0]).toBeCloseTo(once ?? 0, 12);
    groundBounce(road, snow, white, 0, into);
    expect(got).toEqual([0, 0, 0]);
  });

  it('reaches a face turned down whole, one on its side half, and one turned up not at all', () => {
    const drawn = glslFunction(RIDER_LIGHT_GLSL, 'oylBounceShare');
    expect(bounceShare(-1)).toBe(1);
    expect(bounceShare(0)).toBe(0.5);
    expect(bounceShare(1)).toBe(0);
    for (const up of [-1, -0.4, 0, 0.3, 1]) expect(drawn(up)).toBeCloseTo(bounceShare(up), 12);
  });

  describe('on metal, which has no colour of its own to give it back — #5037', () => {
    const LOOK = { rough: 0.27, metal: 1, up: -0.4 };
    /** A photograph's brown field, and a road and a verge that are not grey either. */
    const FIELD = [0.12, 0.075, 0.045];
    const BACK = [0.09, 0.085, 0.06];
    const DFG = [0.9, 0.05];
    const GREY = 0.5;

    /** What a grey metal mirrors, run from the shader's own text. */
    const mirrored = (look: Partial<typeof LOOK>, sheen = 1): readonly number[] => {
      const { rough, metal, up } = { ...LOOK, ...look };
      const block = /#ifdef USE_METALNESSMAP\n([\s\S]*?)#endif/.exec(RIDER_LIGHT_FRAGMENT)?.[1];
      if (block === undefined) throw new Error('metal is told nothing of the ground');
      const vec = (all: readonly number[]): string => `vec${String(all.length)}(${all.join(', ')})`;
      const named = block
        .replace('reflectedLight.indirectSpecular +=', 'found +=')
        .replace(
          /dot\( reflect\( - geometryViewDir, geometryNormal \), viewMatrix\[ 1 \]\.xyz \)/,
          'up',
        )
        .replace(/material\.(\w+)(?!\w)(?:\.([xy]))?/g, (_, name: string, part?: string) =>
          part === undefined ? name : `${name}.${part}`,
        );
      const program = new GlslProgram(`${RIDER_LIGHT_GLSL}
const float up = ${String(up)};
const float metalness = ${String(metal)};
const float roughness = ${String(rough)};
const vec3 diffuseColor = ${vec([GREY, GREY, GREY])};
const vec2 dfg = ${vec(DFG)};
const vec3 radiance = ${vec(FIELD)};
const vec4 vOylRiderBounce = ${vec([...BACK, sheen])};
vec3 mirrored() {
  vec3 found = radiance * ${String((GREY * (DFG[0] ?? 0) + (DFG[1] ?? 0)) * metal * sheen)};
  ${named}
  return found;
}`);
      return program.call('mirrored') as readonly number[];
    };

    it('mirrors the drawn ground’s brightness below the horizon, and keeps the metal’s own hue', () => {
      const share = GREY * 0.9 + 0.05;
      const bright = luminance(BACK as unknown as readonly [number, number, number]) * share;
      for (const sheen of [1, 0.6])
        for (const each of mirrored({}, sheen)) expect(each).toBeCloseTo(bright, 12);
      // The sky above it, and whatever is not metal, are as three had them.
      mirrored({ up: 0.4 }).forEach((each, at) => {
        expect(each).toBeCloseTo((FIELD[at] ?? 0) * share, 12);
      });
      for (const each of mirrored({ metal: 0 })) expect(each).toBe(0);
    });

    it('is half ground at the horizon, over a wider band the rougher the metal', () => {
      const drawn = glslFunction(RIDER_LIGHT_GLSL, 'oylMirroredGround');
      for (const rough of [0.05, 0.3, 0.7]) {
        expect(mirroredGround(0, rough)).toBe(0.5);
        for (const up of [-1, -0.1, -0.02, 0, 0.02, 0.1, 1])
          expect(drawn(up, rough)).toBeCloseTo(mirroredGround(up, rough), 12);
      }
      expect(mirroredGround(-1, 0.7)).toBe(1);
      expect(mirroredGround(1, 0.7)).toBe(0);
      expect(mirroredGround(0.1, 0.7)).toBeGreaterThan(mirroredGround(0.1, 0.3));
    });
  });

  it('knows the road under a rider as the photograph’s hue at the level road’s luminance', () => {
    // `terrain.ts` §`ROAD_COLOUR`, 0x3f4a5a, linear.
    expect(luminance(ROAD_UNDER_RIDER)).toBeCloseTo(
      0.2126 * 0.0497 + 0.7152 * 0.0685 + 0.0722 * 0.1022,
      6,
    );
    expect(ROAD_UNDER_RIDER[0] / ROAD_UNDER_RIDER[2]).toBeCloseTo(
      ASPHALT_MEAN[0] / ASPHALT_MEAN[2],
      9,
    );
  });
});

describe('the shade over a rider — #4644', () => {
  it('takes the ground’s own shade arithmetic, at the flecks’ mean, with no noise in it', () => {
    const lit = glslFunction(SHADE_RECEIVER_GLSL, 'oylShadeLit');
    // In the open all of the sun, and deep in shade what the ground there keeps on average.
    expect(shadeLit(0, RIDER_FLECK, 1)).toBe(1);
    expect(lit(1, RIDER_FLECK, 1)).toBeCloseTo(shadeLit(1, RIDER_FLECK, 1), 12);
    expect(shadeLit(1, RIDER_FLECK, 1)).toBeLessThan(0.5);
    expect(RIDER_LIGHT_VERTEX).toContain('oylShadeLit( oylShade, 0.5, oylShadeShare )');
    expect(RIDER_LIGHT_VERTEX).not.toMatch(/noise/i);
  });

  it('reads the shade at the posed and placed vertex, on an instance and on a body alike', () => {
    expect(RIDER_LIGHT_VERTEX).toContain('vec4( transformed, 1.0 )');
    expect(RIDER_LIGHT_VERTEX).toMatch(
      /#ifdef USE_INSTANCING\s+oylRiderAt = instanceMatrix \* oylRiderAt;/,
    );
    expect(RIDER_LIGHT_VERTEX).toContain('modelMatrix * oylRiderAt');
  });

  it('takes a window’s shade as the ground does, whole inside it and none at its edge or past it', () => {
    const drawn = glslFunction(RIDER_EDGE_GLSL, 'oylRiderEdge');
    for (const [u, v] of [
      [0.5, 0.5],
      [0.07, 0.6],
      [0.5, 0.93],
      [0, 0.5],
      [0.4, 1],
      [1.2, 0.5],
      [0.5, -3],
    ] as const) {
      expect(riderEdge(u, v), `${String(u)}, ${String(v)}`).toBe(shadeEdge(u, v));
    }
    for (let u = -0.1; u < 1.1; u += 0.013) {
      expect(Math.abs(riderEdge(u, 0.5) - shadeEdge(u, 0.5))).toBeLessThan(0.1);
      expect(drawn(u, 0.3)).toBeCloseTo(riderEdge(u, 0.3), 12);
      expect(drawn(0.6, u)).toBeCloseTo(riderEdge(0.6, u), 12);
    }
  });

  it('cuts all four sums of the light, and lets the ground’s in before the occlusion map', () => {
    for (const sum of ['directDiffuse *=', 'directSpecular *=', 'indirectSpecular *=']) {
      expect(RIDER_LIGHT_FRAGMENT).toContain(`reflectedLight.${sum}`);
    }
    expect(RIDER_LIGHT_FRAGMENT).toMatch(
      /indirectDiffuse = reflectedLight\.indirectDiffuse \* vOylRiderLight\.rgb \+ /,
    );
  });
});

describe('which light shades a rider — #4644, #4641', () => {
  /** What every read finds, and where the rider is: 300 m along, a metre up, in the sun of both lights. */
  const HANDED = {
    oylAt: [300, 1, 40],
    oylShadeSun: [0, 0, 0, 0],
    oylShadeAbove: [0, 0, 0, 0],
    oylShadeSunU: [1, 0, 0],
    oylShadeSunV: [0, 0, 1],
    oylShadeSunFrame: [200, -60, 0.005, 0.005],
    oylShadeAboveFrame: [200, -60, 0.005, 0.005],
    oylShadeShare: 1,
    oylBounceSun: [0.09, 0.08, 0.06],
    oylBounceSky: [0.02, 0.03, 0.04],
    oylStoredAir: [0, 0, 0, 0],
    oylStoredCover: [0, 0, 0, 0],
    oylStoredShare: [0, 0],
    oylStoredRider: [300, 40],
  } satisfies Record<string, GlslNumbers>;

  /** The rider's own block, from where it knows its place, run as the GPU runs it: a texture is the texel read. */
  const shaded = (
    handed: Partial<Record<keyof typeof HANDED, GlslNumbers>>,
  ): { readonly light: readonly number[]; readonly bounce: readonly number[] } => {
    const consts = Object.entries({ ...HANDED, ...handed }).map(([name, value]) => {
      const list: readonly number[] = typeof value === 'number' ? [value] : value;
      const type = list.length === 1 ? 'float' : `vec${String(list.length)}`;
      return `const ${type} ${name} = ${type}(${list.map(String).join(', ')});`;
    });
    const functions = RIDER_LIGHT_VERTEX_PARS.split('\n').filter(
      (line) => !/^(?:uniform|varying)/.test(line),
    );
    const from = 'vec3 oylAt = ( modelMatrix * oylRiderAt ).xyz;';
    expect(RIDER_LIGHT_VERTEX).toContain(from);
    const block = RIDER_LIGHT_VERTEX.slice(RIDER_LIGHT_VERTEX.indexOf(from) + from.length, -1);
    const run = (name: string): string =>
      `vec4 ${name}() {\nvec4 vOylRiderLight = vec4(0.0);\nvec4 vOylRiderBounce = vec4(0.0);\n${block}\nreturn ${name};\n}`;
    const program = new GlslProgram(
      [
        'vec4 textureLod(vec4 texel, vec2 uv, float level) { return texel; }',
        ...consts,
        ...functions,
        run('vOylRiderLight'),
        run('vOylRiderBounce'),
      ].join('\n'),
    );
    return {
      light: program.call('vOylRiderLight') as readonly number[],
      bounce: program.call('vOylRiderBounce') as readonly number[],
    };
  };
  const near = (found: readonly number[], wanted: readonly number[]): void => {
    expect(found).toHaveLength(wanted.length);
    found.forEach((each, at) => expect(each).toBeCloseTo(wanted[at] as number, 9));
  };
  const { oylBounceSun: SUN, oylBounceSky: SKY } = HANDED;
  const both = (sun: number, sky: readonly number[]): readonly number[] =>
    SKY.map((each, at) => each * (sky[at] as number) + (SUN[at] as number) * sun);

  /** A whole shade by the device's window, and all of the sky covered by leaves. */
  const DEVICE = { oylShadeSun: [1, 0, 0, 0], oylShadeAbove: [1, 0, 0, 0] } as const;
  /** The same by stored light, over ground that has lost all of its own. */
  const STORED = { oylStoredAir: [1, 1, 1, 1], oylStoredCover: [0, 1, 1, 1] } as const;
  const deep = shadeLit(1, RIDER_FLECK, 1);

  it('reads the device’s window alone where no light is stored, whatever its textures hold', () => {
    const open = shaded({});
    near(open.light, [1, 1, 1, 1]);
    near(open.bounce, [...both(1, [1, 1, 1]), 1]);
    const under = shaded({ ...DEVICE, ...STORED });
    near(under.light, [...shadeSky(1, 0), deep]);
    near(under.bounce, [...both(deep, shadeSky(1, 0)), 1 - SHADE_COVER_SHEEN]);
  });

  it('reads stored light alone where all of it is drawn, and never both: the window is not baked then', () => {
    const [sky, ground] = [indirectLight(1, 1, 1), indirectLight(1, 1, -1)];
    const lit = shaded({ ...DEVICE, oylStoredShare: [1, 1] });
    near(lit.light, [1, 1, 1, 1]);
    near(lit.bounce, [...both(1, [1, 1, 1]), 1]);
    for (const device of [{}, DEVICE]) {
      const under = shaded({ ...device, ...STORED, oylStoredShare: [1, 1] });
      near(under.light, [sky, sky, sky, deep]);
      // What the ground has lost is of the sun's light and the sky's together.
      near(under.bounce, [
        ...both(1, [1, 1, 1]).map((each) => each * ground),
        1 - SHADE_COVER_SHEEN,
      ]);
    }
    expect(sky).toBeLessThan(0.6);
    expect(ground).toBeLessThan(0.5);
  });

  it('shades as much as the road does while the light turns from one to the other', () => {
    // The same whole shade in both: it is whole all the way through the turn.
    for (const share of [0.1, 0.5, 0.9]) {
      const turning = shaded({ ...DEVICE, ...STORED, oylStoredShare: [share, share] });
      expect(turning.light[3]).toBeCloseTo(deep, 9);
    }
    // In one alone, by its own share, as `SHADE_RECEIVER_SAMPLES` mixes the ground's.
    const quarter = { oylStoredShare: [0.25, 0.25] } as const;
    near(shaded({ ...DEVICE, ...quarter }).light.slice(0, 3), shadeSky(0.75, 0));
    expect(shaded({ ...STORED, ...quarter }).light[0]).toBeCloseTo(
      1 - 0.25 * (1 - indirectLight(1, 1, 1)),
      9,
    );
    expect(shaded({ ...DEVICE, ...quarter }).light[3]).toBeCloseTo(
      shadeLit(0.75, RIDER_FLECK, 1),
      9,
    );
    expect(shaded({ ...STORED, ...quarter }).light[3]).toBeCloseTo(
      shadeLit(0.25, RIDER_FLECK, 1),
      9,
    );
  });

  it('takes the sun’s shade off the window and the sky’s off the stored light under another sky', () => {
    // As at dusk, whose sun is not the stored one: `StoredPlan.step`.
    const { light } = shaded({
      oylShadeSun: DEVICE.oylShadeSun,
      ...STORED,
      oylStoredAir: [0, 0, 0, 0],
      oylStoredShare: [1, 0],
    });
    near(light, [...Array<number>(3).fill(indirectLight(1, 1, 1)), deep]);
  });

  it('fades the stored light out on a rider toward its reach, and draws none past it', () => {
    const [from, end] = LIGHT_NEAR_METRES;
    const far = (metres: number) =>
      shaded({ ...STORED, oylStoredRider: [300 - metres, 40], oylStoredShare: [1, 1] });
    near(far(end).light, [1, 1, 1, 1]);
    const { light, bounce } = far((from + end) / 2);
    const half = 1 - 0.5 * (1 - indirectLight(1, 1, 1));
    near(light, [half, half, half, shadeLit(0.5, RIDER_FLECK, 1)]);
    expect(bounce[3]).toBeCloseTo(1 - 0.5 * SHADE_COVER_SHEEN, 9);
  });
});

describe('how dark a rider’s shadow is — #4644', () => {
  const drawnAt = (light: number): number => {
    const linear = agxToneMapped([ROAD * light, ROAD * light, ROAD * light], EXPOSURE, true)[1];
    return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  };

  it('leaves the road under it as bright as a tree’s shadow leaves it', () => {
    for (const share of [1, 0.5, 0.3]) {
      const { sun } = shadowDarkness(OPEN, share, ROAD, EXPOSURE);
      const underTree = OPEN.sky + OPEN.sun * (1 - SHADE_FLECK_FLOOR * share);
      expect((1 - sun) * drawnAt(OPEN.sky + OPEN.sun)).toBeCloseTo(drawnAt(underTree), 9);
    }
  });

  it('is lighter under cloud, and nothing where there is no sun to take', () => {
    const clear = shadowDarkness(OPEN, 1, ROAD, EXPOSURE).sun;
    expect(shadowDarkness(OPEN, 0.5, ROAD, EXPOSURE).sun).toBeLessThan(clear);
    expect(shadowDarkness({ sky: 0.3, sun: 0 }, 1, ROAD, EXPOSURE).sun).toBe(0);
    expect(shadowAlpha(ROAD, 0, 0, EXPOSURE)).toBe(0);
  });

  // The figures `weather-look.ts` states: it was 0.45, 0.45, 0.225 and 0.135.
  // Dusk's is the owner's of 2026-11-28 and no other weather's is touched by
  // it: worked out from dusk's light it would be 0.18. Under a sun 62° up by day.
  it.each([
    ['a clear day', undefined, 0.48],
    ['dusk', { rain: false, dusk: true }, 0.45],
    ['an overcast', { rain: false, dusk: false, overcast: true }, 0.14],
    ['rain', { rain: true, dusk: false }, 0.085],
  ] as const)('is as dark as stated in %s', (_, weather, stated) => {
    const up = Math.sin((62 * Math.PI) / 180);
    const day = {
      groundColour: 0x4f6b3a,
      sun: {
        x: 0,
        y: up,
        z: Math.sqrt(1 - up * up),
        ambient: SUN_AMBIENT_SHARE,
        direct: (1 - SUN_AMBIENT_SHARE) / up,
      },
    } as WorldStyle;
    const { sun } = weather === undefined ? day : weatheredWorld(day, weather);
    const light = realisticSharesIn(weather);
    const { sun: alpha } = shadowDarkness(
      { sky: sun.ambient * light.sky, sun: sun.direct * sun.y * light.sun },
      shadowShareIn(weather),
      ROAD,
      REALISTIC_EXPOSURE * realisticExposureShareIn(weather) * light.exposure,
      riderShadowIn(weather),
    );
    expect(Math.abs(alpha - stated)).toBeLessThan(0.006);
  });

  it('is the approved one at dusk alone: cloud and rain take it as their light makes it, by night too', () => {
    expect(riderShadowIn({ rain: false, dusk: true })).toBe(0.45);
    expect(riderShadowIn()).toBeUndefined();
    expect(riderShadowIn({ rain: false, dusk: false })).toBeUndefined();
    expect(riderShadowIn({ rain: true, dusk: true })).toBeUndefined();
    expect(riderShadowIn({ rain: false, dusk: true, overcast: true })).toBeUndefined();
    // The contact at the tyres is the light's own either way.
    const [approved, own] = [0.45, undefined].map((each) =>
      shadowDarkness(OPEN, 1, ROAD, EXPOSURE, each),
    );
    expect(approved).toEqual({ ...own, sun: 0.45 });
  });

  it('has the sky’s absence show more in shade than in the sun, which is what grounds a tyre there', () => {
    const { occludedOpen, occludedShade } = shadowDarkness(OPEN, 1, ROAD, EXPOSURE);
    expect(occludedOpen).toBeGreaterThan(0.05);
    expect(occludedShade).toBeGreaterThan(2 * occludedOpen);
    expect(occludedShade).toBeLessThan(1);
  });
});

describe('the contact at the tyres — #4644', () => {
  const drawn = glslFunction(CONTACT_GLSL, 'oylContact');

  it('is darkest where each tyre stands, and gone half a metre to the side', () => {
    const rear = contactOcclusion(0, -0.5, -0.5, 0.52);
    const front = contactOcclusion(0, 0.52, -0.5, 0.52);
    const middle = contactOcclusion(0, 0.01, -0.5, 0.52);
    expect(rear).toBeGreaterThan(0.85);
    expect(front).toBeCloseTo(rear, 3);
    expect(middle).toBeLessThan(0.4);
    expect(middle).toBeGreaterThan(0.2);
    expect(contactOcclusion(0.6, 0.01, -0.5, 0.52)).toBe(0);
    expect(contactOcclusion(0, 2, -0.5, 0.52)).toBe(0);
  });

  it('is the shader’s own', () => {
    for (const across of [-0.3, 0, 0.04, 0.2]) {
      for (const along of [-0.7, -0.5, 0, 0.52, 1]) {
        expect(drawn(across, along, -0.5, 0.52)).toBeCloseTo(
          contactOcclusion(across, along, -0.5, 0.52),
          9,
        );
      }
    }
  });
});

describe('cloth and skin — #4644', () => {
  it('keeps cloth from shining, and leaves shoes, zips and skin their own gloss', () => {
    expect(clothRoughness(0.46, 1)).toBe(CLOTH_LEAST_ROUGHNESS);
    expect(clothRoughness(0.78, 1)).toBe(0.78);
    expect(clothRoughness(0.34, 0)).toBe(0.34);
    expect(clothRoughness(0.52, 0)).toBe(0.52);
  });

  it('shows cloth’s nap at its edge and not face on, and none on skin', () => {
    expect(clothNap(1, 1)).toBe(0);
    expect(clothNap(0, 1)).toBeCloseTo(CLOTH_NAP, 12);
    expect(clothNap(0.5, 1)).toBeLessThan(CLOTH_NAP / 4);
    expect(clothNap(0, 0)).toBe(0);
  });

  it('bleeds the sun past skin’s terminator, and adds nothing facing it or turned away', () => {
    expect(skinBleed(1)).toBeCloseTo(0, 12);
    expect(skinBleed(-SKIN_WRAP)).toBeCloseTo(0, 12);
    expect(skinBleed(-1)).toBe(0);
    for (const cosine of [-0.2, 0.3, 0.7]) {
      expect(skinBleed(0)).toBeGreaterThan(skinBleed(cosine));
      expect(skinBleed(cosine)).toBeGreaterThan(0);
    }
  });

  it('is the shader’s own', () => {
    const rough = glslFunction(RIDER_CLOTH_GLSL, 'oylClothRoughness');
    const bleed = glslFunction(RIDER_CLOTH_GLSL, 'oylSkinBleed');
    const nap = glslFunction(RIDER_CLOTH_GLSL, 'oylClothNap');
    for (const at of [-1, -0.3, 0, 0.46, 1]) {
      expect(rough(Math.abs(at), 0.6)).toBeCloseTo(clothRoughness(Math.abs(at), 0.6), 12);
      expect(bleed(at)).toBeCloseTo(skinBleed(at), 12);
      expect(nap(at, 0.7)).toBeCloseTo(clothNap(at, 0.7), 12);
    }
  });
});

describe('the folds of a jersey — #4644', () => {
  const steepest = (from: number, to: number, x: number, z: number): number =>
    Math.max(
      ...Array.from({ length: 200 }, (_, at) =>
        Math.abs(foldSlope(x, from + ((to - from) * at) / 199, z)),
      ),
    );

  it('tip the cloth most at the waist and little under the logo', () => {
    const waist = steepest(0.1, 0.24, 0.05, -0.06);
    expect(waist).toBeGreaterThan(0.9 * FOLD_SLOPE);
    expect(waist).toBeLessThanOrEqual(FOLD_SLOPE);
    // The logo is on the back between the shoulders; the cloth beside it has folds.
    expect(steepest(0.29, 0.4, 0, -0.06)).toBeLessThan(0.15 * FOLD_SLOPE);
    expect(steepest(0.29, 0.4, 0.18, -0.06)).toBeGreaterThan(0.3 * FOLD_SLOPE);
  });

  it('are on cloth alone: none on the legs, the bare arms or the head', () => {
    expect(steepest(-0.82, -0.2, 0.1, 0)).toBe(0);
    expect(steepest(0, 0.4, 0.3, 0)).toBe(0);
    expect(steepest(0.5, 0.84, 0, 0)).toBe(0);
  });
});

describe('the helmet’s shell — #4644', () => {
  /** Two faces meeting along one edge, the second turned by `turn`: the normals at the edge. */
  const meeting = (turn: number): Float32Array =>
    creasedNormals(
      [0, 0, 0, 0, 0, 0, 1, 0, 0],
      [0, 1, 0, Math.sin(turn), Math.cos(turn), 0, 0, 1, 0],
      HELMET_CREASE_RADIANS,
    );

  it('gives two facets that nearly agree one normal where they meet', () => {
    const turn = Math.PI / 6;
    const smoothed = meeting(turn);
    expect(smoothed[0]).toBeCloseTo(Math.sin(turn / 2), 6);
    expect(smoothed[3]).toBeCloseTo(Math.sin(turn / 2), 6);
    // A vertex with nothing beside it keeps its own.
    expect([...smoothed.slice(6)]).toEqual([0, 1, 0]);
  });

  it('keeps an edge that turns further an edge', () => {
    const turn = Math.PI / 3;
    const kept = meeting(turn);
    expect(kept[0]).toBe(0);
    expect(kept[3]).toBeCloseTo(Math.sin(turn), 6);
  });
});
