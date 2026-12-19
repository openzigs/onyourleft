// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { circuitRouteId, levelRouteId } from '@onyourleft/store';

import { levelCardChosen } from './level-card-chosen';

describe('whether a setup’s chosen card is the level’s, one answer for the chooser and the shell — #2395', () => {
  const level = levelRouteId('fixture');
  const cards = [{ id: 'saved-1' }, { id: circuitRouteId('ring') }];

  it('is the level’s with nothing picked, with the level picked, and with a pick no card is', () => {
    expect(levelCardChosen(level, undefined, cards)).toBe(true);
    expect(levelCardChosen(level, level, cards)).toBe(true);
    expect(levelCardChosen(level, 'gone', cards)).toBe(true);
  });

  it('is not the level’s with another card picked, or with no level at all', () => {
    expect(levelCardChosen(level, 'saved-1', cards)).toBe(false);
    expect(levelCardChosen(level, circuitRouteId('ring'), cards)).toBe(false);
    expect(levelCardChosen(undefined, undefined, cards)).toBe(false);
  });
});
