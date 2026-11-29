// SPDX-License-Identifier: Apache-2.0

/**
 * What this package states that `@onyourleft/domain`'s group ride also states
 * — #3433, on `lap-race-agreement.test.ts`'s precedent.
 *
 * This package has no production dependency, so the line's phases, its roles
 * and its size are restated in `schema.ts`. `@onyourleft/domain` is a
 * **devDependency**, read only here, so a phase or a role added to the rules
 * is a red build rather than a wire that refuses a line the room's own rules
 * step into (ADR 0104 D-2.1: the room runs the solo mode's rules, not a copy).
 */

import { describe, expect, it } from 'vitest';

import {
  LINE_PHASES as DOMAIN_LINE_PHASES,
  RIDER_ROLES,
  ROTATION_LINE_LEAST,
  ROTATION_LINE_MOST,
} from '@onyourleft/domain';

import {
  LINE_PHASES,
  LINE_ROLES,
  MAXIMUM_LINE_MEMBERS,
  MESSAGE_FIELDS,
  MINIMUM_LINE_MEMBERS,
} from './schema';

describe('agreement with @onyourleft/domain’s group ride — #3433', () => {
  it('carries exactly the line’s phases', () => {
    expect([...LINE_PHASES]).toEqual([...DOMAIN_LINE_PHASES]);
  });

  it('carries exactly the roles a member can hold', () => {
    expect([...LINE_ROLES]).toEqual([...RIDER_ROLES]);
  });

  it('bounds a line at the rotation’s own size', () => {
    expect(MINIMUM_LINE_MEMBERS).toBe(ROTATION_LINE_LEAST);
    expect(MAXIMUM_LINE_MEMBERS).toBe(ROTATION_LINE_MOST);
    expect(MESSAGE_FIELDS.frame.line.shape.fields.order.shape.maximumLength).toBe(
      ROTATION_LINE_MOST,
    );
    expect(MESSAGE_FIELDS['line-order'].frontFirst.shape.maximumLength).toBe(ROTATION_LINE_MOST);
  });
});
