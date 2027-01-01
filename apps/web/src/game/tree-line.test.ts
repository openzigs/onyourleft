// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where trees stop — #5214: the rule against published tree lines, its coast
 * against the published places furthest from the sea, and the built-in
 * climbs, read back off the trees a frame of them carries.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
} from '@onyourleft/domain';
import { beforeAll, describe, expect, it } from 'vitest';

import { treeLineHeight } from './ground-blend';
import { loadBuiltInPresets } from './presets/presets';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, roadCorridor } from './terrain';
import { coastKilometres, TREE_LINE_MOST_METRES, treesStopMetres } from './tree-line';
import { treeLineMetres } from './world';

import type { RouteProfile } from '@onyourleft/domain';
import type { ScatterItem } from './scatter';

const stopsAt = (latitude: number, longitude: number): number =>
  treesStopMetres(Math.abs(latitude), { latitude, longitude });

describe('the height trees stop at — #5214', () => {
  it.each([
    // Wikipedia, "Tree line", its table.
    ['the Front Range of Colorado', 40.3, -105.7, 3550],
    // National Park Service, Rocky Mountain: 11 200 to 11 500 feet.
    ['the same, by the park', 39.7, -105.6, 3460],
    ['the west of the Sierra Nevada', 37.85, -119.5, 3200],
    ['the Swiss Alps', 46.8, 8.5, 2200],
    // National Park Service, Olympic: 5 000 to 6 000 feet.
    ['the Olympic Mountains', 47.9, -123.5, 1676],
    // Cogbill and White, 1991.
    ['the White Mountains', 44, -71.3, 1480],
    ['the far end of the Appalachians', 55, -63, 550],
  ])('is within 200 m of the published one in %s', (_, latitude, longitude, published) => {
    expect(Math.abs(stopsAt(latitude, longitude) - published)).toBeLessThan(200);
  });

  it.each([
    // Wikipedia, "Tree line", its table: the south beyond 20° S.
    ['the Sierra de Córdoba', -31, -64.8, 2000],
    ['the Australian Alps', -36, 148.3, 1800],
    ['Laguna del Laja in Chile', -37, -71.3, 1600],
    ['Mount Taranaki', -39, 174, 1500],
    ['the north-east of Tasmania', -41, 148, 1200],
    ['the south-west of Tasmania', -43, 146, 750],
    ['Fiordland', -45, 167.5, 950],
    ['Lago Argentino', -50, -73, 1000],
    ['the Torres del Paine', -51, -73, 950],
    ['Navarino Island', -55, -67.6, 600],
    // And an island far out at sea.
    ['Hawaii', 20, -155.8, 3000],
  ])(
    'is no further from the published one in %s than the old line was',
    (_, latitude, longitude, published) => {
      const line = stopsAt(latitude, longitude);
      expect(line).toBe(treeLineMetres(Math.abs(latitude)));
      expect(Math.abs(line - published)).toBeLessThan(800);
    },
  );

  it('is level to 20° S, and has no step on the way to the south’s', () => {
    // Wikipedia's table: the Andes of Peru.
    expect(Math.abs(stopsAt(-11, -75) - 3900)).toBeLessThan(200);
    for (let latitude = -5; latitude > -35; latitude -= 0.25) {
      const step = stopsAt(latitude, 134) - stopsAt(latitude - 0.25, 134);
      expect(Math.abs(step), String(latitude)).toBeLessThan(110);
    }
  });

  it('is the eastern mountains’ own from the Gulf coast to the Ozarks and Quebec, and no step at their edges', () => {
    const cogbill = (latitude: number): number => 1480 - ((1480 - 550) / 11) * (latitude - 44);
    for (const [latitude, longitude] of [
      [34.9, -83.8],
      [35.5, -85],
      [35.8, -93.5],
      [58, -64],
    ] as const) {
      expect(stopsAt(latitude, longitude)).toBeCloseTo(cogbill(latitude), 6);
    }
    for (const latitude of [32, 40, 50, 60]) {
      for (let longitude = -108; longitude < -85; longitude += 0.25) {
        const step = stopsAt(latitude, longitude) - stopsAt(latitude, longitude + 0.25);
        expect(Math.abs(step), `${String(latitude)}, ${String(longitude)}`).toBeLessThan(110);
      }
    }
    for (let latitude = 20; latitude < 75; latitude += 0.25) {
      const step = stopsAt(latitude, -90) - stopsAt(latitude + 0.25, -90);
      expect(Math.abs(step), String(latitude)).toBeLessThan(110);
    }
  });

  it('takes no place to be nearer the sea than its coast can tell', () => {
    // On the shore, and 50 km from it: one line, 167 m under the latitude's mean.
    const shore = stopsAt(45, -124);
    expect(coastKilometres({ latitude: 45, longitude: -124 })).toBeLessThan(20);
    expect(shore).toBeCloseTo(20 * 75 + 5 * 130 + 554 * Math.log10(0.5), 6);
  });

  it('is over the highest forest of southern Arizona, where no mountain has a tree line', () => {
    // Nearest with one, 300 km north: the San Francisco Peaks, forest to 3 505 m
    // (Arizona Game and Fish Department). The rule is 300 m over it.
    expect(stopsAt(32.4, -110.75)).toBeGreaterThan(3505);
    expect(Math.abs(stopsAt(35.3, -111.7) - 3505)).toBeLessThan(320);
  });

  it('is higher inland, never over the most nor under the sea, and nothing from 70° on', () => {
    expect(stopsAt(47, 75)).toBeGreaterThan(stopsAt(47, -2) + 600);
    for (let latitude = -90; latitude <= 90; latitude += 3) {
      for (let longitude = -180; longitude < 180; longitude += 15) {
        const line = stopsAt(latitude, longitude);
        expect(line).toBeGreaterThanOrEqual(0);
        expect(line).toBeLessThanOrEqual(TREE_LINE_MOST_METRES);
        if (Math.abs(latitude) >= 70) expect(line).toBe(0);
      }
    }
  });

  it.each([
    // D. Garcia-Castellanos and U. Lombardo, Poles of inaccessibility, 2007.
    ['Eurasia', 46.28, 86.67, 2645],
    ['North America', 43.36, -101.97, 1650],
    ['South America', -14.05, -56.85, 1504],
    ['Africa', 5.65, 26.17, 1814],
    ['Australia', -23.17, 132.27, 920],
  ])(
    'has the coast where %s’s furthest place from the sea puts it',
    (_, latitude, longitude, away) => {
      const drawn = coastKilometres({ latitude, longitude });
      expect(Math.abs(drawn - away) / away).toBeLessThan(0.1);
    },
  );

  it('knows the sea is near on either side of the date line', () => {
    expect(coastKilometres({ latitude: 66, longitude: -170 })).toBeLessThan(200);
    expect(coastKilometres({ latitude: 66, longitude: 190 })).toBeLessThan(200);
  });
});

describe('the built-in routes’ trees — #5214', () => {
  const profiles = new Map<string, RouteProfile>();
  beforeAll(async () => {
    for (const card of await loadBuiltInPresets()) profiles.set(card.route.id, card.route.profile);
  });
  const profileOf = (route: string): RouteProfile =>
    profiles.get(`preset:${route}`) as RouteProfile;
  /** The first place on the climb over `height` metres. */
  const reaches = (profile: RouteProfile, height: number): number => {
    const at = [...profile.elevations].findIndex((each) => each >= height);
    return (profile.totalDistance * at) / (profile.elevations.length - 1);
  };
  const itemsAt = (profile: RouteProfile, along: number): readonly ScatterItem[] => {
    const start = atStartLine(profile);
    return sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    }).scatter;
  };
  const trees = (items: readonly ScatterItem[]): number =>
    items.filter(({ kind }) => kind === 'tree-conifer' || kind === 'tree-broadleaf').length;

  it('climbs through forest on Mount Blue Sky, and out of it over 3 500 m', () => {
    const profile = profileOf('mount-blue-sky');
    expect(trees(itemsAt(profile, 0))).toBeGreaterThan(20);
    expect(trees(itemsAt(profile, reaches(profile, 2900)))).toBeGreaterThan(20);
    expect(trees(itemsAt(profile, reaches(profile, 3700)))).toBe(0);
  });

  it('has the forest at the top of Mount Lemmon, which is under every tree line there', () => {
    const profile = profileOf('mount-lemmon');
    const top = itemsAt(profile, profile.totalDistance - 300);
    expect(trees(top)).toBeGreaterThan(20);
    // Pine and fir alone, as above the line `world.ts` keeps for it.
    expect(top.filter(({ kind }) => kind === 'tree-broadleaf')).toHaveLength(0);
  });

  it('puts the trees and the scree they give way to at one height', () => {
    for (const profile of profiles.values()) {
      const origin = corridorOrigin(profile);
      expect(treeLineHeight(origin) + origin.elevation).toBeCloseTo(
        stopsAt(origin.latitude, origin.longitude),
        6,
      );
    }
  });

  it('leaves every other route wholly under both lines, as it was', () => {
    for (const [id, profile] of profiles) {
      if (/blue-sky|lemmon|hurricane/u.test(id)) continue;
      const { latitude, longitude } = corridorOrigin(profile);
      const highest = Math.max(...profile.elevations);
      expect(highest, id).toBeLessThan(treeLineMetres(latitude));
      expect(highest, id).toBeLessThan(stopsAt(latitude, longitude));
    }
  });

  it('moves no road: one climb by the sea and far inland has other trees and the same road', () => {
    const climb = (longitude: number): RouteProfile =>
      routeProfile(
        Array.from({ length: 300 }, (_, at) => ({
          position: geographicPosition(
            degreesLatitude(40 + (at * 10) / 111_320),
            degreesLongitude(longitude),
          ),
          elevation: altitudeMetres(2800 + at / 2),
        })),
        { loop: false },
      );
    const sea = climb(-124);
    const inland = climb(-105);
    expect(trees(itemsAt(sea, 1_000))).toBe(0);
    expect(trees(itemsAt(inland, 1_000))).toBeGreaterThan(20);
    // What the trainer's grade is read from, and what the road is drawn from.
    expect([...inland.elevations]).toStrictEqual([...sea.elevations]);
    const roadOf = (profile: RouteProfile): readonly number[] => [
      ...roadCorridor(profile, corridorOrigin(profile), 1_000).vertices,
    ];
    const bySea = roadOf(sea);
    const far = roadOf(inland);
    expect(far).toHaveLength(bySea.length);
    far.forEach((each, at) => expect(each).toBeCloseTo(bySea[at] as number, 2));
  });
});
