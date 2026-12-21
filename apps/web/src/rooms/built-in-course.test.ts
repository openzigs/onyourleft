// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A built-in course by the id a room names it with — #4590, ADR 0115: read
 * from the bundle, `undefined` for anything this app cannot ride a room on,
 * and every course the app SHIPS has an id a room may carry.
 */

import { describe, expect, it } from 'vitest';

import { isBuiltInCourseId } from '@onyourleft/protocol';
import { circuitRouteId } from '@onyourleft/store';

import { builtInRoomRoute } from './share';
import { loadBuiltInCourse, type BuiltInCourseSources } from './built-in-course';
import { loadBuiltInCircuits } from '../game/circuits/circuits';
import { fixtureClimbFile } from '../game/presets/fixture-testing';
import { parsePresetFile } from '../game/presets/preset-file';
import { loadBuiltInPresets, presetCards } from '../game/presets/presets';
import { circuitRoute } from '../game/route-fixtures-testing';

const CIRCUIT = {
  id: circuitRouteId('fixture'),
  name: 'Fixture Circuit',
  profile: circuitRoute(40),
  attempts: 0,
};
const CARDS = presetCards(parsePresetFile(fixtureClimbFile()));

function bundle(): BuiltInCourseSources & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    circuits: () => {
      asked.push('circuits');
      return Promise.resolve([CIRCUIT]);
    },
    presets: () => {
      asked.push('presets');
      return Promise.resolve(CARDS);
    },
  };
}

describe('a built-in course by its id — #4590, ADR 0115', () => {
  it('reads a circuit, a preset and a preset’s segment, each from its own files', async () => {
    const from = bundle();
    expect(await loadBuiltInCourse(CIRCUIT.id, from)).toBe(CIRCUIT.profile);
    expect(from.asked).toStrictEqual(['circuits']);
    expect(await loadBuiltInCourse('preset:fixture-climb', from)).toBe(CARDS[0]?.route.profile);
    expect(await loadBuiltInCourse('preset:fixture-climb/middle', from)).toBe(
      CARDS[1]?.route.profile,
    );
    expect(from.asked).toStrictEqual(['circuits', 'presets', 'presets']);
  });

  it.each([
    ['an id the bundle does not hold', 'circuit:another'],
    ['a segment the preset does not have', 'preset:fixture-climb/summit'],
    ['a Delivery level’s road (D-6)', 'level:fixture-town'],
  ])('answers nothing for %s', async (_, id) => {
    expect(await loadBuiltInCourse(id, bundle())).toBeUndefined();
  });

  it.each([['room:fixture'], ['own-route'], ['circuit:../fixture'], ['']])(
    'reads no file at all for %j, which is not an id',
    async (id) => {
      const from = bundle();
      expect(await loadBuiltInCourse(id, from)).toBeUndefined();
      expect(from.asked).toStrictEqual([]);
    },
  );

  it('answers nothing, and does not throw, when the bundle cannot deliver the files', async () => {
    const broken: BuiltInCourseSources = {
      circuits: () => Promise.reject(new Error('chunk missing')),
      presets: () => Promise.reject(new Error('chunk missing')),
    };
    expect(await loadBuiltInCourse(CIRCUIT.id, broken)).toBeUndefined();
    expect(await loadBuiltInCourse('preset:fixture-climb', broken)).toBeUndefined();
  });
});

describe('every course the app ships can be a room’s — #4590', () => {
  it('has an id a room may carry, is read back by it, and writes a digest', async () => {
    const shipped = [
      ...(await loadBuiltInCircuits()),
      ...(await loadBuiltInPresets()).map((card) => card.route),
    ];
    expect(shipped.length).toBeGreaterThan(10);
    for (const route of shipped) {
      expect(isBuiltInCourseId(route.id), route.id).toBe(true);
      const profile = await loadBuiltInCourse(route.id);
      expect(profile?.totalDistance, route.id).toBe(route.profile.totalDistance);
      expect(profile?.positions.length, route.id).toBe(route.profile.positions.length);
      const built = profile === undefined ? undefined : await builtInRoomRoute(profile);
      expect(built?.routeSha256, route.id).toMatch(/^[0-9a-f]{64}$/);
      expect(built?.loop, route.id).toBe(route.profile.loop);
    }
  });
});
