// SPDX-License-Identifier: Apache-2.0

/**
 * The line at its real length (#3633): the spacing, the open road between two
 * wheels, and the group ride's wrapper over the one draft call. The draft
 * here is a stand-in with two steps, so every number below can be read off by
 * hand; `packages/physics/src/group-ride.test.ts` runs the wrapper over the
 * real model.
 */

import { describe, expect, it } from 'vitest';

import { BOT_TACTIC_WHEEL_GAP_METRES } from '../lap-race/tactics';
import {
  GROUP_BIKE_LENGTH_METRES,
  GROUP_DRAFT_TOUCHING_METRES,
  GROUP_LINE_SPACING_METRES,
  groupDraftFactors,
  groupWheelGapM,
} from './spacing';
import spacingSource from './spacing.ts?raw';

/** On a wheel within a metre, 0.6; within 30 m, 0.8; else, and level, 1. */
function stepped(distancesMetres: readonly number[]): readonly number[] {
  return distancesMetres.map((here) => {
    const ahead = distancesMetres
      .map((there) => there - here)
      .filter((gap) => gap >= GROUP_DRAFT_TOUCHING_METRES);
    const nearest = Math.min(...ahead);
    if (nearest <= 1) return 0.6;
    if (nearest <= 30) return 0.8;
    return 1;
  });
}

/** `stepped`, recording what it was handed. */
function recording(): {
  readonly calls: (readonly number[])[];
  readonly model: (distancesMetres: readonly number[]) => readonly number[];
} {
  const calls: (readonly number[])[] = [];
  return {
    calls,
    model: (distancesMetres) => {
      calls.push([...distancesMetres]);
      return stepped(distancesMetres);
    },
  };
}

describe('the line’s spacing', () => {
  it('is a bike length and the bots’ wheel gap: 1.75 + 0.65 = 2.4 m', () => {
    expect(GROUP_BIKE_LENGTH_METRES).toBe(1.75);
    expect(GROUP_LINE_SPACING_METRES).toBe(GROUP_BIKE_LENGTH_METRES + BOT_TACTIC_WHEEL_GAP_METRES);
    expect(GROUP_LINE_SPACING_METRES).toBeCloseTo(2.4, 12);
  });

  it('reads the open road from the front wheel behind to the back wheel ahead', () => {
    expect(groupWheelGapM(10, 10 - GROUP_LINE_SPACING_METRES)).toBeCloseTo(
      BOT_TACTIC_WHEEL_GAP_METRES,
      12,
    );
    expect(groupWheelGapM(10, 8.25)).toBe(0);
    // Overlapping, and level: a bike length under zero.
    expect(groupWheelGapM(10, 9)).toBeCloseTo(-0.75, 12);
    expect(groupWheelGapM(10, 10)).toBe(-GROUP_BIKE_LENGTH_METRES);
  });
});

describe('groupDraftFactors', () => {
  it('makes one call of the model, each rider at the open road behind the one ahead', () => {
    const { calls, model } = recording();
    // Given out of road order: the place is the odometer's, the answer in the order given.
    const factors = groupDraftFactors(model, [7.6, 10, 2]);
    expect(calls).toHaveLength(1);
    const placed = calls[0] as readonly number[];
    expect(placed[1]).toBe(10);
    expect(placed[0]).toBeCloseTo(10 - 0.65, 12);
    expect(placed[2]).toBeCloseTo(10 - 0.65 - 3.85, 12);
    expect(factors).toEqual([0.6, 1, 0.8]);
  });

  it('hands a rider at or inside the wheel’s touch to the model just past its nearest gap, never level', () => {
    const { calls, model } = recording();
    // Touching, and overlapping by half a wheel.
    groupDraftFactors(model, [10, 10 - GROUP_BIKE_LENGTH_METRES]);
    groupDraftFactors(model, [10, 10 - GROUP_BIKE_LENGTH_METRES / 2]);
    for (const placed of calls) {
      const gap = (placed[0] as number) - (placed[1] as number);
      expect(gap).toBeGreaterThan(GROUP_DRAFT_TOUCHING_METRES);
      expect(gap).toBeLessThan(GROUP_DRAFT_TOUCHING_METRES + 1e-5);
    }
  });

  it('fades an overlapping rider’s shelter in a straight line: all of it touching, none of it level', () => {
    const k = (behindM: number): number => groupDraftFactors(stepped, [10, behindM])[1] as number;
    expect(k(10 - GROUP_BIKE_LENGTH_METRES)).toBe(0.6);
    // A quarter, half and three quarters of a wheel past the touch.
    expect(k(10 - 0.75 * GROUP_BIKE_LENGTH_METRES)).toBeCloseTo(0.7, 12);
    expect(k(10 - 0.5 * GROUP_BIKE_LENGTH_METRES)).toBeCloseTo(0.8, 12);
    expect(k(10 - 0.25 * GROUP_BIKE_LENGTH_METRES)).toBeCloseTo(0.9, 12);
    expect(k(10)).toBe(1);
    // Touching anywhere on the road: 2.4 m less 0.05 m rounds to under 0.05 m
    // apart, which the model would read as level, so no shelter at all.
    for (const frontM of [2.4, 2.6]) {
      expect(frontM - (frontM - GROUP_DRAFT_TOUCHING_METRES)).toBeLessThan(
        GROUP_DRAFT_TOUCHING_METRES,
      );
      expect(groupDraftFactors(stepped, [frontM, frontM - GROUP_BIKE_LENGTH_METRES])[1]).toBe(0.6);
    }
    // Past the touch the wheel's own, from the model.
    expect(k(10 - GROUP_BIKE_LENGTH_METRES - 0.3)).toBe(0.6);
  });

  it('in the line, gives a rider beside another the better of the two, so nothing steps as one comes past', () => {
    // b is on a's wheel at 0.6; c comes up beside b.
    const k = (cM: number): number =>
      groupDraftFactors(stepped, [10, 10 - GROUP_LINE_SPACING_METRES, cM])[2] as number;
    const bM = 10 - GROUP_LINE_SPACING_METRES;
    expect(k(bM - GROUP_BIKE_LENGTH_METRES)).toBe(0.6);
    // Half a wheel: either way 0.8. Three quarters: b's own fading back, 0.7.
    expect(k(bM - 0.5 * GROUP_BIKE_LENGTH_METRES)).toBeCloseTo(0.8, 12);
    expect(k(bM - 0.25 * GROUP_BIKE_LENGTH_METRES)).toBeCloseTo(0.7, 12);
    // Level with b, b's own; and a hair ahead of b, on a's wheel, the same.
    expect(k(bM)).toBeCloseTo(0.6, 12);
    const passing = groupDraftFactors(stepped, [10, bM, bM + 1e-9]);
    expect(passing[2]).toBe(0.6);
    expect(passing[1]).toBeCloseTo(0.6, 9);
  });

  it('breaks a tie on the odometer by the order given', () => {
    expect(groupDraftFactors(stepped, [5, 10, 10])).toEqual([0.8, 1, 1]);
    const { calls, model } = recording();
    groupDraftFactors(model, [5, 10, 10]);
    const placed = calls[0] as readonly number[];
    // The second of the two is behind the first, in the chain at the touch.
    expect(placed[1]).toBe(10);
    expect((placed[1] as number) - (placed[2] as number)).toBeGreaterThan(
      GROUP_DRAFT_TOUCHING_METRES,
    );
  });

  describe('a rider aside', () => {
    const LINE = [10, 10 - GROUP_LINE_SPACING_METRES, 10 - 2 * GROUP_LINE_SPACING_METRES];

    it('changes nobody’s shelter in the line, wherever they are beside it', () => {
      const alone = groupDraftFactors(stepped, LINE);
      for (const asideM of [10.5, 10, 9, 8.8, 7.6, 6, 5.2]) {
        const factors = groupDraftFactors(stepped, [...LINE, asideM], 3);
        expect(factors.slice(0, 3)).toEqual(alone);
      }
    });

    it('has the shelter of the two riders they are between, in proportion to where their front wheel is', () => {
      const [front, second, third] = groupDraftFactors(stepped, LINE) as [number, number, number];
      expect([front, second, third]).toEqual([1, 0.6, 0.6]);
      const aside = (asideM: number): number =>
        groupDraftFactors(stepped, [...LINE, asideM], 3)[3] as number;
      expect(aside(10)).toBe(front);
      expect(aside(10 - GROUP_LINE_SPACING_METRES / 2)).toBeCloseTo((front + second) / 2, 12);
      expect(aside(10 - GROUP_LINE_SPACING_METRES / 4)).toBeCloseTo(
        front + (second - front) / 4,
        12,
      );
      expect(aside(10 - GROUP_LINE_SPACING_METRES)).toBe(second);
      // Ahead of the front, beside nobody: the front's.
      expect(aside(11)).toBe(front);
    });

    it('is handed to the model level with the rider of the line nearest behind them', () => {
      const { calls, model } = recording();
      groupDraftFactors(model, [...LINE, 9], 3);
      const placed = calls[0] as readonly number[];
      expect(calls).toHaveLength(1);
      expect(placed[3]).toBe(placed[1]);
    });

    it('behind the line’s last front wheel, is on its back and read as anyone behind it is', () => {
      const last = LINE[2] as number;
      // Overlapping the last wheel by half: the fade, from its touch.
      const half = groupDraftFactors(stepped, [...LINE, last - GROUP_BIKE_LENGTH_METRES / 2], 3);
      expect(half[3]).toBeCloseTo(0.6 + 0.4 * 0.5, 12);
      // Clear of it, on its wheel.
      expect(groupDraftFactors(stepped, [...LINE, last - 2.4], 3)[3]).toBe(0.6);
      expect(groupDraftFactors(stepped, [...LINE, last - 10], 3)[3]).toBe(0.8);
    });
  });

  it('names no clock, no random draw and no Math member but min and max (ADR 0067 D-5.2)', () => {
    const code = spacingSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\bDate\b|performance\.|\*\*|setTimeout|setInterval/);
    const members = [...code.matchAll(/Math\.(\w+)/g)].map((match) => match[1]);
    expect(members.length).toBeGreaterThan(0);
    for (const member of members) expect(['min', 'max']).toContain(member);
  });
});
