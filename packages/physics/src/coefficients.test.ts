// SPDX-License-Identifier: Apache-2.0

/**
 * `withDefaultCoefficients`: the defaults under a caller's overrides, and a
 * set it already filled handed back as it is (#1688).
 */

import { describe, expect, it } from 'vitest';

import {
  gradePercent,
  kilograms,
  metres,
  metresPerSecond,
  seconds,
  watts,
} from '@onyourleft/domain';

import {
  DEFAULT_COEFFICIENTS,
  withDefaultCoefficients,
  withDragArea,
  type PhysicsCoefficients,
} from './coefficients';
import { advance } from './simulate';
import { resistiveForces } from './terms';

describe('withDefaultCoefficients', () => {
  it('is the defaults when no set is given', () => {
    expect(withDefaultCoefficients(undefined)).toEqual(DEFAULT_COEFFICIENTS);
  });

  it('puts each override over the defaults and keeps every other default', () => {
    const overrides: readonly Partial<PhysicsCoefficients>[] = [
      {},
      { rollingResistanceCoefficient: 0.005 },
      withDragArea(0.264),
      { drivetrainLossFraction: 0.03, wheelRadiusMetres: 0.335 },
      { ...DEFAULT_COEFFICIENTS, bearingFrictionConstantNewtons: 0.2 },
    ];
    for (const each of overrides) {
      expect(withDefaultCoefficients(each)).toStrictEqual({ ...DEFAULT_COEFFICIENTS, ...each });
    }
  });

  it('hands back a set it filled, unchanged, rather than filling it again — #1688', () => {
    const filled = withDefaultCoefficients({ rollingResistanceCoefficient: 0.005 });
    const again = withDefaultCoefficients(filled);
    expect(again).toBe(filled);
    expect(again).toStrictEqual({ ...DEFAULT_COEFFICIENTS, rollingResistanceCoefficient: 0.005 });
    expect(withDefaultCoefficients(DEFAULT_COEFFICIENTS)).toBe(DEFAULT_COEFFICIENTS);
  });

  it('fills a partial set afresh each time it is handed one, so an override is never lost', () => {
    const partial = { dragCoefficient: 1, frontalAreaSquareMetres: 0.25 };
    const first = withDefaultCoefficients(partial);
    expect(first).not.toBe(partial);
    expect(first.spokeDragAreaSquareMetres).toBe(DEFAULT_COEFFICIENTS.spokeDragAreaSquareMetres);
    expect(withDefaultCoefficients(partial)).toStrictEqual(first);
  });

  it('gives a ride the same forces and the same step with a filled set as with the overrides it was filled from', () => {
    const overrides = { rollingResistanceCoefficient: 0.006, ...withDragArea(0.3) };
    const at = {
      groundSpeed: metresPerSecond(9),
      totalMass: kilograms(85),
      grade: gradePercent(3),
      airDensityKilogramsPerCubicMetre: 1.2,
    };
    expect(
      resistiveForces({ ...at, coefficients: withDefaultCoefficients(overrides) }),
    ).toStrictEqual(resistiveForces({ ...at, coefficients: overrides }));
    const step = { power: watts(250), grade: gradePercent(3), duration: seconds(1) };
    const conditions = {
      totalMass: kilograms(85),
      airDensityKilogramsPerCubicMetre: 1.2,
    };
    const state = { speed: metresPerSecond(8), distance: metres(0) };
    expect(
      advance(state, step, { ...conditions, coefficients: withDefaultCoefficients(overrides) }),
    ).toStrictEqual(advance(state, step, { ...conditions, coefficients: overrides }));
  });
});
