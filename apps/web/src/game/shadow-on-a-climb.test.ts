// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The riders' shadows on a road that climbs — #5026. Each lay level through
 * the rider, so the road ahead rose through it and its depth cut the shadow
 * off along a straight line. Read back off the instances both belts draw,
 * from frames the game makes, against the road those frames draw.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { CONTACT_SHADOW_LIFT_METRES } from './contact-shadow';
import { DAY_RIM, DUSK_RIM, softenedSilhouette } from './rider-silhouette';
import { headedRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import { ContactShadowBelt, RiderSilhouetteBelt } from './three-renderer';

import type { RouteProfile } from '@onyourleft/domain';
import type { SceneFrame } from './port';

/** Uphill at 10 %, down at 8 % from 500 m, by the road's own run. */
const STEEP = (along: number): number =>
  along < 500 ? along * 0.1 : 50 - Math.max(0, along - 500) * 0.08;

/** A frame `along` a road that runs neither north nor east, with a pacer 30 m up it. */
function frameAt(profile: RouteProfile, along: number, centreline = false): SceneFrame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    botDistance: along + 30,
    centreline,
  });
}

/** The drawn road's height at a place on a straight one: by how far along it that is. */
function roadHeight(frame: SceneFrame, x: number, z: number): number {
  const { centre } = frame.corridor;
  let best = { off: Infinity, y: Number.NaN };
  for (let at = 0; at + 1 < centre.length; at += 1) {
    const from = centre[at] as (typeof centre)[number];
    const to = centre[at + 1] as (typeof centre)[number];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const share = ((x - from.x) * dx + (z - from.z) * dz) / (dx * dx + dz * dz);
    const off = Math.max(0, -share, share - 1);
    if (off < best.off) best = { off, y: from.y + (to.y - from.y) * share };
  }
  return best.y;
}

const belts = () => {
  const body = new Float32Array([0, 0, -0.8, 0, 0, 0.8, 0.2, 1.7, 0.5]);
  const silhouettes = new RiderSilhouetteBelt({
    day: softenedSilhouette(body, DAY_RIM),
    dusk: softenedSilhouette(body, DUSK_RIM),
  });
  silhouettes.setShown(true);
  // In the silhouette's own frame, metres from the marker; the blob's is its unit disc.
  return [
    { name: 'the silhouette', belt: silhouettes, reach: 1.5 },
    { name: 'the round blob', belt: new ContactShadowBelt(), reach: 1 },
  ] as const;
};

describe('a rider’s shadow on a climb — #5026', () => {
  for (const heading of [0, 40, 215]) {
    it(`lies on the road, up it and down it, for the rider and the pacer, heading ${String(heading)}°`, () => {
      const profile = headedRoute(1_000, STEEP, heading);
      for (const { name, belt, reach } of belts()) {
        for (const along of [200, 700]) {
          const frame = frameAt(profile, along);
          belt.place(frame.markers, frame.world.sun);
          expect(belt.mesh.count, name).toBe(2);
          const m = belt.mesh.instanceMatrix.array;
          for (let slot = 0; slot < 2; slot += 1) {
            const e = (at: number): number => m[slot * 16 + at] as number;
            for (const across of [-reach, 0, reach]) {
              for (const up of [-reach, 0, reach]) {
                const x = e(0) * across + e(8) * up + e(12);
                const y = e(1) * across + e(9) * up + e(13);
                const z = e(2) * across + e(10) * up + e(14);
                // Over the road by its lift, to half a centimetre: level, its
                // end was 15 cm under.
                expect(
                  Math.abs(y - roadHeight(frame, x, z) - CONTACT_SHADOW_LIFT_METRES),
                ).toBeLessThan(0.005);
              }
            }
          }
        }
        belt.dispose();
      }
    });
  }

  it('is raised by the road and not moved along it, and is as it was on a level one', () => {
    const level = frameAt(
      headedRoute(1_000, () => 20, 40),
      200,
    );
    const climb = frameAt(headedRoute(1_000, STEEP, 40), 200);
    for (const marker of level.markers) expect(marker.roadRise).toBeCloseTo(0, 9);
    for (const marker of climb.markers) expect(marker.roadRise).toBeCloseTo(0.1, 3);
    for (const { belt } of belts()) {
      const drawn = (frame: SceneFrame): number[] => {
        belt.place(frame.markers, level.world.sun);
        return [...belt.mesh.instanceMatrix.array.slice(0, 32)];
      };
      const flat = drawn(level);
      const steep = drawn(climb);
      const raw = drawn({
        ...climb,
        markers: climb.markers.map((marker) => ({ ...marker, roadRise: undefined })),
      });
      for (let at = 0; at < 32; at += 1) {
        // Everything but the heights, which are columns' second numbers.
        if (at % 4 === 1) continue;
        expect(steep[at]).toBe(raw[at]);
      }
      for (const at of [1, 9, 17, 25]) expect(flat[at]).toBeCloseTo(0, 9);
      belt.dispose();
    }
  });

  it('rises with the road for a rider with no drawn line too', () => {
    const profile = headedRoute(1_000, STEEP, 40);
    for (const [along, rise] of [
      [200, 0.1],
      [700, -0.08],
    ] as const) {
      for (const marker of frameAt(profile, along, true).markers) {
        expect(marker.roadRise).toBeCloseTo(rise, 3);
      }
    }
  });

  it('is no steeper in the tightest bend: the rise is over the metres ridden', () => {
    // Up 10 % for 300 m, half round at 2 m, and on up the other way.
    const bend = Math.PI * 2;
    const points = Array.from({ length: 600 }, (_, at) => {
      const turn = Math.min(Math.PI, Math.max(0, (at - 300) / 2));
      const north = Math.min(at, 300) + 2 * Math.sin(turn) - Math.max(0, at - 300 - bend);
      return {
        position: geographicPosition(
          degreesLatitude(north / 111_320),
          degreesLongitude((2 - 2 * Math.cos(turn)) / 111_320),
        ),
        elevation: altitudeMetres(at * 0.1),
      };
    });
    const profile = routeProfile(points, { loop: false });
    for (let along = 290; along < 316; along += 0.5) {
      for (const centreline of [false, true]) {
        const rider = frameAt(profile, along, centreline).markers.find(
          ({ kind }) => kind === 'rider',
        );
        expect(rider?.roadRise, String(along)).toBeGreaterThan(0.05);
        expect(rider?.roadRise, String(along)).toBeLessThan(0.15);
      }
    }
  });

  it('moves no road: the corridor and the heights a trainer’s grade is read from are as they were', () => {
    const profile = headedRoute(1_000, STEEP, 40);
    const heights = [...profile.elevations];
    const frame = frameAt(profile, 200);
    const road = [...frame.corridor.vertices];
    for (const { belt } of belts()) {
      belt.place(frame.markers, frame.world.sun);
      belt.dispose();
    }
    expect([...profile.elevations]).toStrictEqual(heights);
    expect([...frame.corridor.vertices]).toStrictEqual(road);
  });
});
