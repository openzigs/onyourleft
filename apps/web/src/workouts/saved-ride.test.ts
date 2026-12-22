// SPDX-License-Identifier: AGPL-3.0-or-later

/** *Ride it*'s address for a saved workout, both ways — #3667. */

import { BUILT_IN_WORKOUTS } from '@onyourleft/domain';
import { workoutId } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { matchHash } from '../shell/routes';
import { builtInRideFromQuery, hrefForRidingBuiltIn } from './built-in-ride';
import { hrefForRidingSaved, savedRideFromQuery } from './saved-ride';
import { EMPTY_TAILOR_DRAFT } from './tailor';

describe('a saved workout’s ride address — #3667', () => {
  it('opens the Ride screen and reads back as the same id, whatever it holds', () => {
    // The app's own ids are `workout-` and a UUID; an id is any non-blank text.
    for (const id of ['workout-6f1c0f4e-9b1e-4d0b-8f43-1d6a3c1f2b77', 'a b&c=d#e/ü%']) {
      const match = matchHash(hrefForRidingSaved(workoutId(id)));
      expect(match.route.id).toBe('ride');
      expect(savedRideFromQuery(match.query)).toBe(id);
    }
  });

  it('is never a built-in’s address, and a built-in’s is never a saved workout’s', () => {
    const saved = matchHash(hrefForRidingSaved(workoutId('workout-1'))).query;
    expect(builtInRideFromQuery(saved)).toBeUndefined();
    const template = BUILT_IN_WORKOUTS[0];
    if (template === undefined) throw new Error('no built-in workouts');
    const builtIn = matchHash(hrefForRidingBuiltIn(template, EMPTY_TAILOR_DRAFT)).query;
    expect(builtInRideFromQuery(builtIn)?.template).toBe(template);
    expect(savedRideFromQuery(builtIn)).toBeUndefined();
  });

  it('reads anything else as no workout, never an error', () => {
    for (const query of [
      undefined,
      '',
      'length=45',
      'workout=',
      'workout=saved-',
      'workout=saved-%20%20',
      'workout=workout-1',
      'other=saved-workout-1',
    ]) {
      expect(savedRideFromQuery(query), String(query)).toBeUndefined();
    }
  });
});
