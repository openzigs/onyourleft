// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The world a route implies — #241.
 *
 * ⚠️ **These assertions are about properties, not about hues.** A test that
 * pinned `skyColour` to a literal would go red the moment somebody adjusted a
 * colour and would say nothing at all about whether the world is derived from
 * the route — which is the only claim #240 actually makes. So what is asserted
 * here is: the function is pure, two different places produce two different
 * worlds, the sky reads as sky everywhere on both axes, the ground brightens
 * monotonically as a route climbs out of the trees, and the fog is dense enough
 * to hide the corridor's cut end and thin enough to leave the road under the
 * rider alone.
 *
 * `relativeLuminance` comes from `design/contrast.ts` — the same WCAG formula
 * the accessibility gate uses — because "brighter" needs a definition that is
 * not a reviewer's eye.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { relativeLuminance } from '../design/contrast';
import { CAMERA_BEHIND_METRES } from './camera';
import { loadBuiltInPresets } from './presets/presets';
import { CLEAR_DAY_LIGHT } from './realistic-look';
import { VIEW_AHEAD_METRES, localGroundPosition } from './terrain';
import {
  CLEAREST_FOG_SHARE,
  FOG_OCCLUSION_AT_VIEW_END,
  HORIZON_HAZE,
  MINIMUM_VIEW_END_OCCLUSION,
  NEAR_FOG_LIMIT,
  PEAK_IRRADIANCE,
  SNOW_BAND_METRES,
  SUN_AMBIENT_SHARE,
  SUN_AZIMUTH_DEGREES,
  SUN_ELEVATION_AT_EQUATOR_DEGREES,
  SUN_ELEVATION_AT_POLE_DEGREES,
  TREE_LINE_AT_EQUATOR_METRES,
  WORLD_HIGHEST_LAND_METRES,
  WORLD_SAMPLE_LIMIT,
  fogFactor,
  grassInSeason,
  groundColourIn,
  groundNowIn,
  irradianceOn,
  roofSnowIn,
  routeHemisphere,
  routeLatitudeMagnitude,
  snowCoverIn,
  thinnedFogDensity,
  treeLineMetres,
  worldStyle,
} from './world';
import { natureOn, type CalendarDay } from './season';

/**
 * A straight route at a latitude and an altitude, of a given length.
 *
 * ⚠️ It runs **east**, along a parallel, so every point carries exactly the
 * latitude asked for. A north-running fixture would make the mean latitude a
 * function of the route's length, and the two tests below that compare a long
 * route against a short one at "the same place" would be comparing two
 * different places without saying so.
 */
function routeAt(options: {
  readonly latitude: number;
  readonly altitude: number;
  readonly points?: number;
}): RouteProfile {
  const count = options.points ?? 60;
  const metresPerDegreeLongitude = 111_320 * Math.cos((options.latitude * Math.PI) / 180);
  const points: RoutePoint[] = [];
  for (let index = 0; index <= count; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(options.latitude),
        degreesLongitude((index * 10) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(options.altitude),
    });
  }
  return routeProfile(points);
}

/** `0x7fb4e0` → `'#7fb4e0'`, which is what `design/contrast.ts` parses. */
function hex(packed: number): string {
  return `#${packed.toString(16).padStart(6, '0')}`;
}

function channels(packed: number): { r: number; g: number; b: number } {
  return { r: (packed >> 16) & 0xff, g: (packed >> 8) & 0xff, b: packed & 0xff };
}

/** How far apart two packed colours are, per channel. */
function distance(a: number, b: number): number {
  const from = channels(a);
  const to = channels(b);
  return Math.hypot(from.r - to.r, from.g - to.g, from.b - to.b);
}

describe('worldStyle is a pure function of the route', () => {
  it('returns the same world for the same profile, twice', () => {
    const profile = routeAt({ latitude: 46, altitude: 1200 });

    expect(worldStyle(profile)).toEqual(worldStyle(profile));
  });

  it('returns the same world for a second, structurally identical profile', () => {
    // Stronger than calling twice with one object: this also fails if the
    // result were ever memoised on identity, or carried a value from outside
    // the profile — a clock, a counter, a random seed.
    expect(worldStyle(routeAt({ latitude: 46, altitude: 1200 }))).toEqual(
      worldStyle(routeAt({ latitude: 46, altitude: 1200 })),
    );
  });

  it('gives a sea-level coastal route and an alpine one different colours', () => {
    // #240's own example, and the criterion a constant fails: "a sea-level
    // coastal route and a 2,000 m alpine route must not look identical, and the
    // difference must come from the route".
    const coastal = worldStyle(routeAt({ latitude: 5, altitude: 0 }));
    const alpine = worldStyle(routeAt({ latitude: 46, altitude: 2000 }));

    expect(coastal.skyColour).not.toBe(alpine.skyColour);
    expect(coastal.groundColour).not.toBe(alpine.groundColour);
    expect(coastal.horizonColour).not.toBe(alpine.horizonColour);
  });

  it('moves the sky on latitude alone, at one altitude', () => {
    // Separated from the test above so that an implementation which read only
    // the altitude could not pass by accident.
    expect(worldStyle(routeAt({ latitude: 5, altitude: 0 })).skyColour).not.toBe(
      worldStyle(routeAt({ latitude: 60, altitude: 0 })).skyColour,
    );
  });

  it('moves the sky on altitude alone, at one latitude', () => {
    expect(worldStyle(routeAt({ latitude: 46, altitude: 0 })).skyColour).not.toBe(
      worldStyle(routeAt({ latitude: 46, altitude: 2000 })).skyColour,
    );
  });

  it('moves the ground on latitude alone, at one altitude', () => {
    expect(worldStyle(routeAt({ latitude: 5, altitude: 0 })).groundColour).not.toBe(
      worldStyle(routeAt({ latitude: 60, altitude: 0 })).groundColour,
    );
  });
});

describe('the colours are ones a renderer can use', () => {
  const places = [
    { latitude: 0, altitude: 0 },
    { latitude: 5, altitude: 300 },
    { latitude: 46, altitude: 2000 },
    { latitude: 68, altitude: 50 },
    { latitude: 89, altitude: 0 },
    { latitude: 31, altitude: -400 },
    { latitude: 28, altitude: WORLD_HIGHEST_LAND_METRES },
  ] as const;

  it.each(places)('packs three whole bytes at %j', (place) => {
    const style = worldStyle(routeAt(place));

    for (const colour of [style.skyColour, style.groundColour, style.horizonColour]) {
      expect(Number.isInteger(colour)).toBe(true);
      expect(colour).toBeGreaterThanOrEqual(0);
      expect(colour).toBeLessThanOrEqual(0xff_ff_ff);
    }
  });

  it.each(places)('keeps the sky blue-dominant at %j', (place) => {
    // The property that has to survive being blended on two axes at once: a
    // blend of blue-dominant endpoints is blue-dominant, so the sky reads as
    // sky everywhere. A fourth endpoint added without this property would go
    // red here rather than in a reviewer's eye.
    const { r, g, b } = channels(worldStyle(routeAt(place)).skyColour);

    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
  });

  it('brightens the ground monotonically as a route climbs out of the trees', () => {
    const at = (altitude: number): number =>
      relativeLuminance(hex(worldStyle(routeAt({ latitude: 0, altitude })).groundColour));

    const valley = at(0);
    const treeLine = at(TREE_LINE_AT_EQUATOR_METRES);
    const snow = at(TREE_LINE_AT_EQUATOR_METRES + SNOW_BAND_METRES);

    expect(treeLine).toBeGreaterThan(valley);
    expect(snow).toBeGreaterThan(treeLine);
  });

  it('reads the tree line off the latitude, not off a single altitude', () => {
    // 2 000 m is deep in the forest at the equator and well above it at 60°.
    // An implementation with one global tree-line threshold gives these two the
    // same ground and fails here.
    const equatorial = worldStyle(routeAt({ latitude: 0, altitude: 2000 })).groundColour;
    const northern = worldStyle(routeAt({ latitude: 60, altitude: 2000 })).groundColour;

    expect(relativeLuminance(hex(northern))).toBeGreaterThan(relativeLuminance(hex(equatorial)));
  });

  it('draws a horizon band that is not simply the sky', () => {
    // Without this there is nothing for the fogged ground to fade into and no
    // horizon at all: the distant road would meet the sky at its own colour.
    const sea = worldStyle(routeAt({ latitude: 46, altitude: 0 }));

    expect(sea.horizonColour).not.toBe(sea.skyColour);
  });

  it('moves the horizon from the haze towards the sky as the air thins', () => {
    // Measured as a fraction of the whole haze-to-sky span, because the sky
    // itself moves a long way on the altitude axis: the absolute gap can widen
    // while the horizon is unambiguously closer to its own sky.
    const towardsSky = (style: { horizonColour: number; skyColour: number }): number =>
      distance(style.horizonColour, style.skyColour) / distance(HORIZON_HAZE, style.skyColour);

    expect(towardsSky(worldStyle(routeAt({ latitude: 46, altitude: 4000 })))).toBeLessThan(
      towardsSky(worldStyle(routeAt({ latitude: 46, altitude: 0 }))),
    );
  });
});

describe('the fog is derived, and is bounded at both ends', () => {
  it('is thinner where the air is thinner', () => {
    // The clear-day / hazy-day pair. The argument is physical rather than
    // decorative: `@onyourleft/physics`'s ISO 2533 model says there is 26 %
    // less air at 2 500 m, and there is correspondingly less to see through.
    const hazy = worldStyle(routeAt({ latitude: 46, altitude: 0 })).fogDensity;
    const clear = worldStyle(routeAt({ latitude: 46, altitude: 2500 })).fogDensity;

    expect(clear).toBeLessThan(hazy);
  });

  it('is never negative, anywhere on earth', () => {
    for (const altitude of [-430, 0, 1000, 4000, WORLD_HIGHEST_LAND_METRES]) {
      expect(worldStyle(routeAt({ latitude: 46, altitude })).fogDensity).toBeGreaterThan(0);
    }
  });

  it('leaves the road under the rider alone', () => {
    // #241's stated bound, at zero depth and at the distance the chase camera
    // actually sits from the rider's own marker.
    //
    // ⚠️ **The zero-depth line cannot fail, and is here because the criterion
    // asks for it in those literal words.** `fogFactor(d, 0)` is
    // `1 − exp(−(d·0)²)` = 0 for every density, `Infinity` included, so it
    // pins the shape of the formula and nothing about this world. The line
    // under it is the one doing the work: it has about a 15× margin against
    // `NEAR_FOG_LIMIT` and goes red if the density rises to meet it.
    const densest = worldStyle(routeAt({ latitude: 46, altitude: -430 })).fogDensity;

    expect(fogFactor(densest, 0)).toBeLessThan(NEAR_FOG_LIMIT);
    expect(fogFactor(densest, CAMERA_BEHIND_METRES)).toBeLessThan(NEAR_FOG_LIMIT);
  });

  it('hides the cut end of the corridor at sea level', () => {
    // The reason to prefer fog to a longer corridor at all. Solved from
    // `FOG_OCCLUSION_AT_VIEW_END` and `terrain.ts`'s own view distance, so this
    // goes red if either moves without the other.
    const style = worldStyle(routeAt({ latitude: 46, altitude: 0 }));

    expect(fogFactor(style.fogDensity, VIEW_AHEAD_METRES)).toBeCloseTo(
      FOG_OCCLUSION_AT_VIEW_END,
      5,
    );
  });

  it('still hides the cut end on the highest land there is', () => {
    // Thinner air means a longer visual range, which is correct and is also the
    // case where the cut end would stop being hidden. The floor is what stops
    // that, and without it this reads 0.36 rather than 0.75.
    const style = worldStyle(routeAt({ latitude: 28, altitude: WORLD_HIGHEST_LAND_METRES }));

    expect(fogFactor(style.fogDensity, VIEW_AHEAD_METRES)).toBeGreaterThanOrEqual(
      MINIMUM_VIEW_END_OCCLUSION,
    );
  });

  it.each([-430, 0, 1000, 2500, 4000, WORLD_HIGHEST_LAND_METRES])(
    'thins a realistic clear day’s haze at %s m, and still hides the cut end by the floor — #4639',
    (altitude) => {
      const { fogDensity } = worldStyle(routeAt({ latitude: 46, altitude }));
      const drawn = thinnedFogDensity(fogDensity, CLEAR_DAY_LIGHT.fog);

      expect(drawn).toBeLessThanOrEqual(fogDensity);
      expect(fogFactor(drawn, VIEW_AHEAD_METRES)).toBeGreaterThanOrEqual(
        MINIMUM_VIEW_END_OCCLUSION - 1e-9,
      );
    },
  );

  it('thins the haze to its floor at sea level, never thickens a thinner one, and leaves a whole share alone — #4639', () => {
    const { fogDensity } = worldStyle(routeAt({ latitude: 46, altitude: 0 }));
    // The share is the floor's own: derived from the two occlusions, so the
    // cut end at sea level is exactly as faded as the floor asks.
    expect(CLEAREST_FOG_SHARE).toBeCloseTo(0.6803, 4);
    expect(CLEAR_DAY_LIGHT.fog).toBe(CLEAREST_FOG_SHARE);
    expect(
      fogFactor(thinnedFogDensity(fogDensity, CLEAREST_FOG_SHARE), VIEW_AHEAD_METRES),
    ).toBeCloseTo(MINIMUM_VIEW_END_OCCLUSION, 9);
    // The weather's frames, whose share is 1, are drawn in the route's own haze.
    expect(thinnedFogDensity(fogDensity, 1)).toBe(fogDensity);
    expect(thinnedFogDensity(0.001, 0.5)).toBe(0.001);
  });

  it('never thickens the fog as a route climbs', () => {
    // The floor must not invert the derivation it bounds: it caps how thin the
    // fog gets and never makes a higher route hazier than a lower one.
    const densities = [-430, 0, 1000, 2500, 4000, WORLD_HIGHEST_LAND_METRES].map(
      (altitude) => worldStyle(routeAt({ latitude: 46, altitude })).fogDensity,
    );

    expect(densities).toEqual([...densities].sort((a, b) => b - a));
  });

  it('survives an elevation no place on earth has', () => {
    // A GPX is user-supplied input. The ISO 2533 model refuses an altitude
    // above the troposphere, and an unclamped mean would throw on the render
    // path — a blank screen mid-ride from a bad import.
    const absurd = routeProfile([
      {
        position: geographicPosition(degreesLatitude(46), degreesLongitude(2)),
        elevation: altitudeMetres(50_000),
      },
      {
        position: geographicPosition(degreesLatitude(46.01), degreesLongitude(2)),
        elevation: altitudeMetres(50_000),
      },
    ]);

    const style = worldStyle(absurd);

    expect(Number.isFinite(style.fogDensity)).toBe(true);
    expect(style.fogDensity).toBeGreaterThan(0);
    expect(Number.isInteger(style.skyColour)).toBe(true);
  });
});

describe('the cost of a frame does not grow with the length of the route', () => {
  it('reads at most WORLD_SAMPLE_LIMIT points however long the route is', () => {
    let reads = 0;
    const long = routeAt({ latitude: 46, altitude: 500, points: 4000 });
    const counted: RouteProfile = {
      ...long,
      positions: new Proxy(long.positions, {
        get(target, key, receiver): unknown {
          if (typeof key === 'string' && /^\d+$/.test(key)) {
            reads += 1;
          }
          return Reflect.get(target, key, receiver) as unknown;
        },
      }),
    };

    worldStyle(counted);

    expect(long.positions.length).toBeGreaterThan(WORLD_SAMPLE_LIMIT);
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(WORLD_SAMPLE_LIMIT);
  });

  it('still describes the same place when it strides', () => {
    // Striding must not change the answer for a route that is uniform, which is
    // what says the bound is a sampling decision and not a different function.
    expect(worldStyle(routeAt({ latitude: 46, altitude: 500, points: 4000 }))).toEqual(
      worldStyle(routeAt({ latitude: 46, altitude: 500, points: 60 })),
    );
  });
});

/**
 * The world has one light direction — #286.
 *
 * ⚠️ **Properties, not numbers, and each one is a constant that could
 * otherwise be set to zero with the suite still green.** That is #241's own
 * lesson quoted back by #286: `fog.density = 0` left all nineteen browser
 * tests passing, and the three constants added here — the ambient share, the
 * two ends of the elevation band — are exactly the same shape. So every
 * assertion below is written so that zeroing the constant it rests on turns it
 * red, and the mutation list in the pull request says which.
 *
 * The arithmetic is {@link irradianceOn}, which is `@unwired` on purpose: it
 * is this file's copy of the Lambert term three's own shader computes, exactly
 * as {@link fogFactor} is its copy of `FogExp2`. What the *renderer* does with
 * the two intensities is `three-renderer.test.ts`'s claim, and what reaches a
 * real drawing buffer is `game.browser.spec.ts`'s.
 */
describe('the sun', () => {
  /** Straight up, which is the ground plane's and the road's own normal. */
  const UP = [0, 1, 0] as const;

  it('points somewhere real, as a unit vector', () => {
    for (const latitude of [0, 23, 46, 68, 89]) {
      const { sun } = worldStyle(routeAt({ latitude, altitude: 300 }));

      expect(Math.hypot(sun.x, sun.y, sun.z)).toBeCloseTo(1, 12);
      // Above the horizon on every route there is: a sun at or below it lights
      // nothing a rider is looking at, and `direct` would diverge.
      expect(sun.y).toBeGreaterThan(0);
    }
  });

  it('is not straight overhead, so a vertical face has a lit side', () => {
    // The flatness #286 exists to remove is a *vertical* face with no lit
    // side, which is exactly what a sun at the zenith gives every tree on the
    // route. So the sun keeps a horizontal component everywhere.
    for (const latitude of [0, 45, 89]) {
      const { sun } = worldStyle(routeAt({ latitude, altitude: 0 }));

      expect(Math.hypot(sun.x, sun.z)).toBeGreaterThan(0.3);
    }
  });

  it('sinks toward the horizon as the route moves toward a pole', () => {
    // The one fact in this file's sun that is not a choice — the same one
    // `warmth` already rests on. Asserted as a monotone fall rather than as
    // two numbers, so it survives the band being retuned.
    const elevations = [0, 20, 40, 60, 80, 89].map(
      (latitude) => worldStyle(routeAt({ latitude, altitude: 0 })).sun.y,
    );

    for (let index = 1; index < elevations.length; index += 1) {
      expect(elevations[index] as number).toBeLessThan(elevations[index - 1] as number);
    }
  });

  it('stays inside the band both ends of it were chosen for', () => {
    const radians = (degrees: number) => Math.sin((degrees * Math.PI) / 180);

    for (const latitude of [0, 31, 62, 89]) {
      const { sun } = worldStyle(routeAt({ latitude, altitude: 1200 }));

      expect(sun.y).toBeGreaterThanOrEqual(radians(SUN_ELEVATION_AT_POLE_DEGREES) - 1e-12);
      expect(sun.y).toBeLessThanOrEqual(radians(SUN_ELEVATION_AT_EQUATOR_DEGREES) + 1e-12);
    }
  });

  it('leaves a horizontal surface at exactly the light it would have unlit', () => {
    // ⚠️ **The property the whole change rests on.** The ground plane and the
    // road stay `MeshBasicMaterial`, which draws a colour with no light on it
    // at all; everything standing on them is lit. The two only agree because
    // `direct` is *solved* from this identity rather than written down, and a
    // hand-written pair of intensities would put the scenery at a different
    // brightness from the ground under it on every route but one.
    for (const latitude of [0, 12, 37, 55, 74, 89]) {
      for (const altitude of [-430, 0, 900, 3400, 8849]) {
        const { sun } = worldStyle(routeAt({ latitude, altitude }));

        expect(irradianceOn(sun, UP[0], UP[1], UP[2])).toBeCloseTo(1, 12);
      }
    }
  });

  it('leaves a shaded face readable rather than black', () => {
    // The lower bound on `SUN_AMBIENT_SHARE`. Set it to 0 and a face turned
    // away from the sun receives nothing at all, and the scenery reads as
    // silhouettes — which on a phone in sunlight is worse than the flat scene
    // #286 replaced, not better.
    const { sun } = worldStyle(routeAt({ latitude: 51, altitude: 100 }));
    const away = irradianceOn(sun, -sun.x, -sun.y, -sun.z);

    expect(away).toBe(SUN_AMBIENT_SHARE);
    expect(away).toBeGreaterThan(0.2);
  });

  it('gives a sunward face a real lead over a shaded one', () => {
    // The upper bound on `SUN_AMBIENT_SHARE`, and #286's first criterion in
    // arithmetic: *a form-giving difference between a lit and an unlit face*.
    // Set the share to 1 and `direct` is 0, every face receives the same
    // light, and the scene is exactly as flat as it was before #286 — with a
    // shading pass paid for and nothing bought.
    for (const latitude of [0, 45, 89]) {
      const { sun } = worldStyle(routeAt({ latitude, altitude: 0 }));
      // A vertical face turned to the sun's own compass bearing, which is the
      // brightest a tree trunk or a building wall ever gets.
      const across = Math.hypot(sun.x, sun.z);
      const lit = irradianceOn(sun, sun.x / across, 0, sun.z / across);
      const shaded = irradianceOn(sun, -sun.x / across, 0, -sun.z / across);

      expect(shaded).toBe(SUN_AMBIENT_SHARE);
      expect(lit / shaded).toBeGreaterThan(1.4);
    }
  });

  it('never lights anything harder than PEAK_IRRADIANCE says', () => {
    // What `three-renderer.test.ts` multiplies through the palette. A face
    // square-on to the sun is the worst case by construction, and the worst
    // route is the one with the lowest sun — so this states the bound over
    // both, in this file, where the colours are invisible.
    for (const latitude of [0, 28, 59, 89]) {
      const { sun } = worldStyle(routeAt({ latitude, altitude: 0 }));

      expect(irradianceOn(sun, sun.x, sun.y, sun.z)).toBeLessThanOrEqual(PEAK_IRRADIANCE + 1e-12);
    }
    // And it is above 1, or a horizontal surface could not be at exactly 1.
    expect(PEAK_IRRADIANCE).toBeGreaterThan(1);
  });

  it('stands where the azimuth says, not on an axis of the corridor', () => {
    // A sun on the corridor's own x or z axis lights a road running that way
    // head-on and gives its two verges the same shade. Both components are
    // therefore required to be real, which is what `SUN_AZIMUTH_DEGREES` is
    // for — and setting it to 0 or 90 turns this red.
    const { sun } = worldStyle(routeAt({ latitude: 51, altitude: 0 }));
    const across = Math.hypot(sun.x, sun.z);

    expect(Math.abs(sun.x) / across).toBeGreaterThan(0.2);
    expect(Math.abs(sun.z) / across).toBeGreaterThan(0.2);
    // And it is the azimuth this file names rather than some other bearing:
    // atan2(east, north), which is a compass bearing clockwise from north.
    //
    // ⚠️ **East and north are read off the PROJECTION, not assumed**, since
    // #583: until then this took east as `+x`, which was true of a world drawn
    // as a mirror of its map, and a sun stated in the compass has to move with
    // the projection or it lights every route from the mirrored side.
    const origin = { latitude: 51, longitude: -0.12, elevation: 0 };
    const east = localGroundPosition(
      origin,
      geographicPosition(degreesLatitude(51), degreesLongitude(-0.119)),
    );
    const north = localGroundPosition(
      origin,
      geographicPosition(degreesLatitude(51.001), degreesLongitude(-0.12)),
    );
    const onto = (axis: { x: number; z: number }): number =>
      (sun.x * axis.x + sun.z * axis.z) / Math.hypot(axis.x, axis.z);
    const bearing = (Math.atan2(onto(east), onto(north)) * 180) / Math.PI;
    expect(((bearing % 360) + 360) % 360).toBeCloseTo(SUN_AZIMUTH_DEGREES, 9);
  });

  it('is a function of the route like everything else here', () => {
    // #240's FR-2: the world is derived from the rider's own GPX and from
    // nothing else, so two routes in different places get different suns and
    // the same route twice gets the same one.
    const alpine = worldStyle(routeAt({ latitude: 46, altitude: 1800 })).sun;
    const tropical = worldStyle(routeAt({ latitude: 2, altitude: 40 })).sun;

    expect(alpine.y).not.toBeCloseTo(tropical.y, 3);
    expect(worldStyle(routeAt({ latitude: 46, altitude: 1800 })).sun).toEqual(alpine);
  });
});

/**
 * Snow by the route's real season — #1623. Every colour here is read from
 * `groundColourIn`, the function the realistic world's ground mesh is drawn
 * in (`three-renderer.ts` §`#stage`), with the winter `season.ts` §`natureOn`
 * gives the route's own hemisphere and latitude, as `GameView` hands it.
 */
/**
 * The snow above the tree line goes in summer — #5026, by the days and the
 * heights the two Front Range stations `season.ts` §`SNOW_GOES_FROM_DAY` names
 * have had it, and the built-in climb they stand beside.
 */
describe('the snow above the tree line through the year — #5026', () => {
  const on = (month: number, day: number): CalendarDay => ({ year: 2026, month, day });
  const coverOn = (profile: RouteProfile, day: CalendarDay): number => {
    const nature = natureOn(day, routeHemisphere(profile), routeLatitudeMagnitude(profile));
    return snowCoverIn(worldStyle(profile), nature.winter, nature.snowMelted);
  };

  it('lies at Echo Lake and Loveland Basin when the stations there have it', () => {
    const echoLake = routeAt({ latitude: 39.66, altitude: 3249 });
    const lovelandBasin = routeAt({ latitude: 39.67, altitude: 3478 });
    for (const station of [echoLake, lovelandBasin]) {
      for (const day of [on(1, 15), on(3, 1), on(4, 15)]) expect(coverOn(station, day)).toBe(1);
      for (const day of [on(6, 15), on(7, 15), on(8, 15), on(9, 30)]) {
        expect(coverOn(station, day)).toBe(0);
      }
      expect(coverOn(station, on(11, 1))).toBeGreaterThan(0.5);
    }
    expect(coverOn(echoLake, on(5, 1))).toBeGreaterThan(0.95);
    expect(coverOn(echoLake, on(6, 1))).toBe(0);
    expect(coverOn(lovelandBasin, on(6, 1))).toBeGreaterThan(0);
  });

  it('leaves Mount Blue Sky bare in July and white in January, its climb and its segment', async () => {
    const climbs = (await loadBuiltInPresets()).filter((card) =>
      card.route.id.startsWith('preset:mount-blue-sky'),
    );
    expect(climbs).toHaveLength(2);
    for (const { route } of climbs) {
      expect(coverOn(route.profile, on(7, 15))).toBe(0);
      expect(coverOn(route.profile, on(1, 15))).toBe(1);
      // And by part on the way, where its patches are (`snow-patches.ts`).
      const may = coverOn(route.profile, on(5, 20));
      expect(may).toBeGreaterThan(0);
      expect(may).toBeLessThan(1);
    }
  });

  it('keeps what lies all year, and never raises a start under the tree line', () => {
    // A glacier's height in the Alps, in the Himalaya and on the equator.
    for (const [latitude, altitude] of [
      [46.5, 4200],
      [30, 6800],
      [0.5, 5600],
    ] as const) {
      expect(coverOn(routeAt({ latitude, altitude }), on(7, 15))).toBe(1);
    }
    for (let latitude = 0; latitude <= 89; latitude += 1) {
      const { summerRaisingMetres } = worldStyle(routeAt({ latitude, altitude: 0 })).snow;
      expect(summerRaisingMetres).toBeGreaterThan(0);
    }
    // Under the tree line nothing of this is drawn, on any day.
    const valley = routeAt({ latitude: 46, altitude: 900 });
    for (let month = 1; month <= 12; month += 1) {
      const nature = natureOn(on(month, 15), 'north', 46);
      expect(coverOn(valley, on(month, 15))).toBe(snowCoverIn(worldStyle(valley), nature.winter));
    }
  });

  it('gives the ground, the grass and what is bare their colours with what has melted', () => {
    const alpine = worldStyle(routeAt({ latitude: 40, altitude: 3200 }));
    const july = groundNowIn(alpine, 0, 0, 0, 1);
    expect(july).toEqual({
      snowCover: 0,
      drawn: alpine.snow.bareColour,
      grass: alpine.snow.bareColour,
      bare: alpine.snow.bareColour,
    });
    const may = groundNowIn(alpine, 0, 0, 0, 0.5);
    expect(may.drawn).toBe(groundColourIn(alpine, 0, 0.5));
    expect(may.grass).toBe(may.drawn);
    expect(may.drawn).not.toBe(alpine.groundColour);
    expect(may.drawn).not.toBe(alpine.snow.bareColour);
  });
});

describe('the ground under the route’s own winter — #1623', () => {
  const on = (month: number, day: number): CalendarDay => ({ year: 2026, month, day });
  const winterOf = (profile: RouteProfile, day: CalendarDay): number =>
    natureOn(day, routeHemisphere(profile), routeLatitudeMagnitude(profile)).winter;
  /** The ground a route is drawn on, on a day. */
  const groundOn = (profile: RouteProfile, day: CalendarDay): number =>
    groundColourIn(worldStyle(profile), winterOf(profile, day));
  const coverOn = (profile: RouteProfile, day: CalendarDay): number =>
    snowCoverIn(worldStyle(profile), winterOf(profile, day));
  const everyFortnight: readonly CalendarDay[] = Array.from({ length: 24 }, (_, index) =>
    on(Math.floor(index / 2) + 1, index % 2 === 0 ? 1 : 15),
  );
  /** Snow, as this file paints the ground a kilometre above the tree line. */
  const snow = worldStyle(routeAt({ latitude: 46, altitude: 5000 })).groundColour;

  it('draws a sea-level route near the equator with no snow on any day', () => {
    const tropical = routeAt({ latitude: 5, altitude: 0 });
    for (const day of everyFortnight) {
      expect(coverOn(tropical, day)).toBe(0);
      expect(groundOn(tropical, day)).toBe(worldStyle(tropical).groundColour);
    }
  });

  it('covers a sea-level route at 60° N in mid-January, and not in mid-July', () => {
    const north = routeAt({ latitude: 60, altitude: 0 });
    expect(coverOn(north, on(1, 15))).toBe(1);
    expect(groundOn(north, on(1, 15))).toBe(snow);
    expect(coverOn(north, on(7, 15))).toBe(0);
    expect(groundOn(north, on(7, 15))).toBe(worldStyle(north).groundColour);
    expect(worldStyle(north).groundColour).not.toBe(snow);
  });

  it('covers the mirrored southern route in mid-July, and not in mid-January', () => {
    const south = routeAt({ latitude: -60, altitude: 0 });
    expect(routeHemisphere(south)).toBe('south');
    expect(coverOn(south, on(7, 15))).toBe(1);
    expect(groundOn(south, on(7, 15))).toBe(snow);
    expect(coverOn(south, on(1, 15))).toBe(0);
    expect(groundOn(south, on(1, 15))).toBe(worldStyle(south).groundColour);
  });

  it('is plausible, not festive: a sea-level route at 50° N stays green in mid-January', () => {
    // The North Sea's south and the Channel: a winter there does not lie to the coast.
    expect(coverOn(routeAt({ latitude: 50, altitude: 0 }), on(1, 15))).toBe(0);
    // But the same winter whitens its hills: the line coming down, not a switch.
    const hills = routeAt({ latitude: 50, altitude: 700 });
    expect(coverOn(hills, on(1, 15))).toBeGreaterThan(0.3);
    expect(coverOn(hills, on(7, 15))).toBe(0);
  });

  it('brings the snow down by the header’s own table, and never up', () => {
    // §"How far a winter brings the snow down", row by row, to the metre.
    const rows: readonly (readonly [number, number])[] = [
      [40, 0],
      [45, 443],
      [50, 914],
      [55, 1386],
      [60, 1857],
      [65, 2329],
    ];
    for (const [latitude, lowering] of rows) {
      const world = worldStyle(routeAt({ latitude, altitude: 0 }));
      expect(Math.round(world.snow.winterLoweringMetres)).toBe(lowering);
      expect(world.snow.aboveSnowMetres).toBeCloseTo(-treeLineMetres(latitude), 6);
    }
    // Every depth of winter covers at least what a shallower one does.
    const alpine = worldStyle(routeAt({ latitude: 46, altitude: 1500 }));
    let previous = snowCoverIn(alpine, 0);
    expect(previous).toBeGreaterThan(0);
    for (const winter of [0.2, 0.4, 0.6, 0.8, 1]) {
      const cover = snowCoverIn(alpine, winter);
      expect(cover).toBeGreaterThanOrEqual(previous);
      previous = cover;
    }
    expect(previous).toBeGreaterThan(snowCoverIn(alpine, 0));
  });

  it('turns the ground towards straw in autumn, still a green, and leaves it alone the rest of the year — #4865', () => {
    const july = worldStyle(routeAt({ latitude: 46, altitude: 0 })).groundColour;
    const channels = (packed: number): readonly [number, number, number] => [
      (packed >> 16) & 0xff,
      (packed >> 8) & 0xff,
      packed & 0xff,
    ];
    expect(grassInSeason(july, 0, 0)).toBe(july);
    const [red, green, blue] = channels(july);
    const [turnedRed, turnedGreen, turnedBlue] = channels(grassInSeason(july, 1, 0));
    // Redder and less blue, the two shares its straw is: and green leads yet.
    expect(turnedRed / turnedGreen).toBeGreaterThan((red / green) * 1.08);
    expect(turnedBlue / turnedGreen).toBeLessThan((blue / green) * 0.92);
    expect(turnedGreen).toBeGreaterThan(turnedRed);
    // By degrees as the season comes on.
    const [halfRed] = channels(grassInSeason(july, 0.5, 0));
    expect(halfRed).toBeGreaterThan(red);
    expect(halfRed).toBeLessThan(turnedRed);
    // A channel that has no further to go stays a channel.
    expect(grassInSeason(0xffffff, 1, 0) >> 16).toBe(0xff);
  });

  it('works a frame’s ground out in one place: drawn, under no snow, and between patches of it — #4837', () => {
    const world = worldStyle(routeAt({ latitude: 51.5, altitude: 0 }));
    const july = groundNowIn(world, 0, 0, 0);
    expect(july).toEqual({
      snowCover: snowCoverIn(world, 0),
      drawn: world.groundColour,
      grass: world.groundColour,
      bare: world.snow.bareColour,
    });
    // Every one of them turns with the season, and none with another's share of it.
    const autumn = groundNowIn(world, 0.7, 0, 0);
    expect(autumn.drawn).toBe(grassInSeason(world.groundColour, 0.7, 0));
    expect(autumn.grass).toBe(autumn.drawn);
    expect(autumn.bare).toBe(grassInSeason(world.snow.bareColour, 0.7, 0));
    // Under part snow what is drawn turns by what shows out of it, and the other two in full.
    const cold = worldStyle(routeAt({ latitude: 58, altitude: 0 }));
    const winter = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8].find((each) => {
      const cover = snowCoverIn(cold, each);
      return cover > 0.1 && cover < 0.9;
    });
    if (winter === undefined) throw new Error('no winter lays part snow here');
    const now = groundNowIn(cold, 0.4, winter, 0.8);
    const shows = 1 - now.snowCover;
    expect(now.snowCover).toBe(snowCoverIn(cold, winter));
    expect(now.drawn).toBe(grassInSeason(groundColourIn(cold, winter), 0.4 * shows, 0.8 * shows));
    expect(now.grass).toBe(grassInSeason(cold.groundColour, 0.4, 0.8));
    expect(now.bare).toBe(grassInSeason(cold.snow.bareColour, 0.4, 0.8));
  });

  it('turns no stone with the season: a high route’s ground is as grey in winter as in July — #5026', () => {
    const high = worldStyle(routeAt({ latitude: 40, altitude: 3200 })).snow.bareColour;
    expect(grassInSeason(high, 1, 0)).toBe(high);
    expect(grassInSeason(high, 0, 1)).toBe(high);
    // Half way up to stone it is still grass enough to turn, and less than in the valley.
    const shift = (altitude: number): number => {
      const july = worldStyle(routeAt({ latitude: 40, altitude })).snow.bareColour;
      return (grassInSeason(july, 0, 1) >> 16) / (july >> 16);
    };
    expect(shift(0)).toBeGreaterThan(1.07);
    expect(shift(1000)).toBeGreaterThan(1.02);
    expect(shift(1000)).toBeLessThan(1.065);
  });

  it('dulls the grass under bare trees and yellows it a little, and never browns it — #4886', () => {
    for (const latitude of [30, 41, 51.5, 60]) {
      const july = worldStyle(routeAt({ latitude, altitude: 0 })).groundColour;
      const channels = (packed: number): readonly [number, number, number] => [
        (packed >> 16) & 0xff,
        (packed >> 8) & 0xff,
        packed & 0xff,
      ];
      /** How far a colour is from grey, and how far its red has come up to its green. */
      const read = (packed: number) => {
        const [red, green, blue] = channels(packed);
        return { strong: (green - Math.min(red, blue)) / green, yellow: red / green, green };
      };
      const [before, winter] = [read(july), read(grassInSeason(july, 0, 1))];
      expect(winter.green).toBeLessThan(before.green);
      expect(winter.strong).toBeLessThan(before.strong);
      expect(winter.yellow).toBeGreaterThan(before.yellow * 1.08);
      // Red level with green is where a dull yellow is a brown.
      expect(winter.yellow).toBeLessThan(0.93);
      // By degrees, as the leaves come down.
      const half = read(grassInSeason(july, 0, 0.5));
      expect(half.yellow).toBeGreaterThan(before.yellow);
      expect(half.yellow).toBeLessThan(winter.yellow);
      // Deep in winter none of the autumn's straw is left in it.
      expect(grassInSeason(july, 1, 1)).toBe(grassInSeason(july, 0, 1));
      expect(grassInSeason(july, 0.5, 0.5)).not.toBe(grassInSeason(july, 0, 0.5));
    }
  });

  it('draws exactly today’s ground with no winter, and for a route with no positions', () => {
    for (const latitude of [0, 23, 46, 60, 75]) {
      for (const altitude of [-430, 0, 700, 1600, 3000, 8849]) {
        const world = worldStyle(routeAt({ latitude, altitude }));
        expect(groundColourIn(world, 0)).toBe(world.groundColour);
        expect(roofSnowIn(world, 0)).toBe(0);
      }
    }
    // A profile may carry no positions: its hemisphere is unknown, and it has no season.
    const placeless: RouteProfile = { ...routeAt({ latitude: 60, altitude: 0 }), positions: [] };
    expect(routeHemisphere(placeless)).toBe('unknown');
    for (const day of everyFortnight) {
      expect(groundOn(placeless, day)).toBe(worldStyle(placeless).groundColour);
    }
  });

  it('puts snow on a roof only in a winter, as deep as the ground’s', () => {
    const north = worldStyle(routeAt({ latitude: 60, altitude: 0 }));
    expect(roofSnowIn(north, 0.93)).toBeCloseTo(0.93, 6);
    // Above the tree line the ground is snow in July, and a roof is bare.
    const alpine = worldStyle(routeAt({ latitude: 46, altitude: 3000 }));
    expect(snowCoverIn(alpine, 0)).toBeGreaterThan(0.5);
    expect(roofSnowIn(alpine, 0)).toBe(0);
    expect(roofSnowIn(alpine, 1)).toBe(1);
  });
});
