// SPDX-License-Identifier: Apache-2.0

/**
 * #1688: `advance` and `powerRequired` fill their coefficient set once and
 * evaluate the force balance on that set, rather than having every force term
 * fill it again. Counted here through the real `withDefaultCoefficients`, only
 * watched, and checked for the same forces either way.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  gradePercent,
  kilograms,
  metres,
  metresPerSecond,
  seconds,
  watts,
} from '@onyourleft/domain';

import { withDefaultCoefficients, withDragArea } from './coefficients';
import { powerRequired } from './power';
import { advance } from './simulate';
import {
  aerodynamicDragForceNewtons,
  airSpeedMetresPerSecond,
  bearingFrictionForceNewtons,
  resistiveForces,
  resistiveForcesFilled,
  rollingResistanceForceNewtons,
} from './terms';

vi.mock('./coefficients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./coefficients')>();
  return { ...actual, withDefaultCoefficients: vi.fn(actual.withDefaultCoefficients) };
});

const fills = vi.mocked(withDefaultCoefficients);

const OVERRIDES = { rollingResistanceCoefficient: 0.006, ...withDragArea(0.3) };

const AT = {
  groundSpeed: metresPerSecond(9),
  headwindMetresPerSecond: 2,
  totalMass: kilograms(85),
  grade: gradePercent(3),
  airDensityKilogramsPerCubicMetre: 1.2,
};

/** How many times one `advance` of a second at `integrationStepSeconds` fills a set. */
function fillsInOneAdvance(integrationStepSeconds: number): number {
  fills.mockClear();
  advance(
    { speed: metresPerSecond(8), distance: metres(0) },
    { power: watts(250), grade: gradePercent(3), duration: seconds(1) },
    {
      totalMass: kilograms(85),
      airDensityKilogramsPerCubicMetre: 1.2,
      coefficients: OVERRIDES,
      integrationStepSeconds,
    },
  );
  return fills.mock.calls.length;
}

describe('a coefficient set filled once a step — #1688', () => {
  beforeEach(() => {
    fills.mockClear();
  });

  it('fills as often in an advance of a hundred sub-steps as in one of a single sub-step', () => {
    const single = fillsInOneAdvance(1);
    expect(fillsInOneAdvance(0.01)).toBe(single);
    // The set itself, and the effective mass: nothing a sub-step does.
    expect(single).toBeLessThanOrEqual(2);
  });

  it('fills once for the power a trial requires', () => {
    powerRequired({ ...AT, coefficients: OVERRIDES });
    expect(fills).toHaveBeenCalledTimes(1);
  });

  it('gives the same forces on a filled set as resistiveForces gives on the overrides', () => {
    for (const coefficients of [
      undefined,
      {},
      OVERRIDES,
      { bearingFrictionConstantNewtons: 0.2 },
    ]) {
      expect(resistiveForcesFilled(AT, withDefaultCoefficients(coefficients))).toStrictEqual(
        resistiveForces({ ...AT, coefficients }),
      );
    }
  });

  it('gives each term on its own the force the balance gives, with the term’s own override', () => {
    const coefficients = {
      ...OVERRIDES,
      bearingFrictionConstantNewtons: 0.2,
      spokeDragAreaSquareMetres: 0.01,
    };
    const balance = resistiveForces({ ...AT, coefficients });
    const plain = resistiveForces(AT);
    const terms = {
      aerodynamicNewtons: aerodynamicDragForceNewtons({
        airSpeedMetresPerSecond: airSpeedMetresPerSecond(
          AT.groundSpeed,
          AT.headwindMetresPerSecond,
        ),
        airDensityKilogramsPerCubicMetre: AT.airDensityKilogramsPerCubicMetre,
        coefficients,
      }),
      rollingResistanceNewtons: rollingResistanceForceNewtons({ ...AT, coefficients }),
      bearingFrictionNewtons: bearingFrictionForceNewtons({ ...AT, coefficients }),
    };
    for (const [name, force] of Object.entries(terms)) {
      const key = name as keyof typeof terms;
      expect(force, name).toBe(balance[key]);
      expect(force, `${name} moved by its override`).not.toBe(plain[key]);
    }
  });

  it('reads the filled set it is handed, not the input’s own', () => {
    expect(
      resistiveForcesFilled(
        { ...AT, coefficients: { rollingResistanceCoefficient: 0.5 } },
        withDefaultCoefficients(OVERRIDES),
      ),
    ).toStrictEqual(resistiveForces({ ...AT, coefficients: OVERRIDES }));
  });
});
