// SPDX-License-Identifier: Apache-2.0

/**
 * **A ride on a built-in course keeps the course's id, and reads back** —
 * #4351, ADR 0112 D-8.2: "a ride on a preset records like any other ride …
 * and names the preset by its stable id".
 *
 * A built-in circuit, Delivery level or preset has no `RouteRecord`, and its
 * id is in a namespace `routeId` refuses (`ids.ts` §`CIRCUIT_ROUTE_PREFIX`,
 * §`LEVEL_ROUTE_PREFIX`, §`PRESET_ROUTE_PREFIX`). The ride keeps it in
 * `ActivityRecord.routeId` all the same, under the same `[athleteId+routeId]`
 * index a saved route's rides are found by: the namespaces cannot collide
 * with a saved route's id, so a ride on a preset is never an attempt of a
 * saved route, nor the other way round. Until #4351 the decode re-branded the
 * field through `routeId` and so refused to read such a ride back at all.
 *
 * Each case writes, closes every connection, and reads on a fresh one
 * (`docs/agents/store-harness.md`).
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  activityId,
  circuitRouteId,
  levelRouteId,
  presetRouteId,
  ridableRouteId,
  routeId,
  type RouteId,
} from './ids';
import { StoreValidationError } from './errors';
import { ATHLETE_A, ATHLETE_B, createStoreHarness, seedAthletes, seedRide } from './testing';
import type { StoreHarness } from './testing';

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const BUILT_IN: readonly (readonly [string, RouteId])[] = [
  ['a preset', presetRouteId('fixture-climb')],
  ['a preset’s trainer segment', presetRouteId('fixture-climb/the-wall')],
  ['a circuit', circuitRouteId('fixture-loop')],
  ['a Delivery level', levelRouteId('fixture-round')],
];

describe('a ride linked to a built-in course reads back with its id — #4351', () => {
  it.each(BUILT_IN)(
    'keeps %s’s id on the ride, found by its rider’s attempts alone',
    async (_what, course) => {
      harness = createStoreHarness();
      await seedAthletes(harness);
      await seedRide(harness, ATHLETE_A, { id: activityId('mine'), routeId: course });
      await seedRide(harness, ATHLETE_B, { id: activityId('theirs'), routeId: course });
      // A saved route whose id is the course's own key, which is not the course.
      await seedRide(harness, ATHLETE_A, {
        id: activityId('a-saved-route'),
        routeId: routeId(course.slice(course.indexOf(':') + 1).replace('/', '-')),
      });

      const { ride, attempts } = await harness.read(async (store) => ({
        ride: await store.getActivity(ATHLETE_A, activityId('mine')),
        attempts: await store.listRouteAttempts(ATHLETE_A, course),
      }));

      expect(ride?.routeId).toBe(course);
      expect(attempts.map((each) => each.id)).toStrictEqual(['mine']);
      expect(attempts[0]?.routeId).toBe(course);
    },
  );

  it('keeps a saved route’s id as it always did', async () => {
    harness = createStoreHarness();
    await seedAthletes(harness);
    const route = routeId('route-hill');
    await seedRide(harness, ATHLETE_A, { id: activityId('on-the-hill'), routeId: route });
    const attempts = await harness.read(async (store) => store.listRouteAttempts(ATHLETE_A, route));
    expect(attempts.map((each) => each.routeId)).toStrictEqual([route]);
  });
});

describe('ridableRouteId — #4351', () => {
  it('re-brands a saved route’s id and a built-in course’s, each as its own constructor makes it', () => {
    expect(ridableRouteId('route-hill')).toBe(routeId('route-hill'));
    for (const [, course] of BUILT_IN) expect(ridableRouteId(course)).toBe(course);
  });

  it('refuses what no constructor makes', () => {
    for (const bad of [
      '',
      '   ',
      'preset:',
      'circuit:',
      'level:',
      'level:preset:x',
      'preset:circuit:x',
    ]) {
      expect(() => ridableRouteId(bad)).toThrow(StoreValidationError);
    }
  });
});
