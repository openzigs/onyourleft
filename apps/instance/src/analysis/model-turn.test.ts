// SPDX-License-Identifier: AGPL-3.0-or-later

/** What a run can have been billed, counted before each turn is sent (#5167). */

import { describe, expect, it } from 'vitest';

import { createRunBill, type ModelTurnRequest } from './model-turn.ts';

const asked = (parts: Partial<ModelTurnRequest>) => ({
  system: '',
  messages: [],
  tools: [],
  maxOutputTokens: 1,
  ...parts,
});

describe('the most a turn with no figure can have read', () => {
  it('is the bytes of its text, not its characters: a script of three bytes a character', () => {
    const bill = createRunBill();
    bill.sending(asked({ messages: [{ role: 'user', text: '山'.repeat(1_000) }] }));
    expect(bill.most().tokensIn).toBeGreaterThanOrEqual(3_000);
  });

  it('counts the tools it is offered', () => {
    const bill = createRunBill();
    bill.sending(
      asked({ tools: [{ name: 'goals', description: 'x'.repeat(2_000), parameters: {} }] }),
    );
    expect(bill.most().tokensIn).toBeGreaterThanOrEqual(2_000);
  });
});
