// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4369's review: the frame hands the lights' clearance check exactly what it
 * draws beside the road — each of its six lists, the very list the view gets.
 *
 * `traffic-lights.test.ts` shows a frame dropping a light inside a road sign,
 * a piece of street furniture, a marker post, a guard rail and a scenery
 * item. A parked car cannot be shown that way: every car a frame can draw
 * within a metre of a light's pole stands on a driveway or an apron, which
 * drops the light first, and a car at a side street's kerb is held more than
 * a metre from it. So this reads the call itself, for every kind.
 */

import { describe, expect, it, vi } from 'vitest';

import { metres } from '@onyourleft/domain';

import { FOOTPRINT_MAX_VERTICES, footprintPlans, mappedTown } from './footprint-buildings';
import { commercialStreetFixture } from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { drawnRoadFrame } from './terrain';
import * as TrafficLightsModule from './traffic-lights';
import { trafficLightsClearOf } from './traffic-lights';
import { urbanClassMap } from './urban-class';

vi.mock('./traffic-lights', async (importOriginal) => {
  const actual = await importOriginal<typeof TrafficLightsModule>();
  return { ...actual, trafficLightsClearOf: vi.fn(actual.trafficLightsClearOf) };
});
const clearOf = vi.mocked(trafficLightsClearOf);

describe('the frame hands the lights what it draws beside the road — #4369’s review', () => {
  it('checks each light against the frame’s own signs, furniture, posts, rails, cars and scenery', () => {
    const { profile, origin, corridor } = commercialStreetFixture();
    const land = landClassMask(corridor);
    const urban = urbanClassMap(corridor, land, profile);
    const { plans } = footprintPlans(
      corridor,
      land,
      profile,
      origin,
      FOOTPRINT_MAX_VERTICES,
      urban,
    );
    const road = drawnRoadFrame(profile, origin, 1_300);
    if (road === undefined) throw new Error('no road');
    const start = atStartLine(profile);
    clearOf.mockClear();
    const frame = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(1_199) } },
      worldCorridor: { ...corridor, signals: [{ kind: 'traffic_signals', x: road.x, z: road.z }] },
      landClass: land,
      mappedBuildings: mappedBuildingsOf(plans),
      mappedTown: mappedTown(corridor, plans, urban),
      parkedCars: true,
    });
    expect(clearOf).toHaveBeenCalledTimes(1);
    const beside = clearOf.mock.calls[0]?.[4];
    // And the rider's place, so it checks the nearest lights first.
    expect(clearOf.mock.calls[0]?.[5]).toBe(1_199);
    // Non-vacuity: the frame draws cars and scenery here.
    expect(frame.parkedCars?.cars.length).toBeGreaterThan(0);
    expect(frame.scatter.length).toBeGreaterThan(0);
    expect(beside?.signs).toBe(frame.signs);
    expect(beside?.streets).toBe(frame.streets);
    expect(beside?.markerPosts).toBe(frame.markerPosts);
    expect(beside?.guardRails).toBe(frame.guardRails);
    expect(beside?.parkedCars).toBe(frame.parkedCars?.cars);
    // The scenery the frame draws, stood on its ground — not what it placed before that.
    expect(beside?.scatter).toBe(frame.scatter);
  });
});
