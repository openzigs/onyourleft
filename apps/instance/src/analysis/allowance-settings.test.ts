// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted allowance's settings (#3513): unset on a self-hosted instance,
 * meaning nothing is metered; set, read to whole micro-dollars; and refused at
 * start, naming the variable and never the value, when they cannot be read.
 */

import { describe, expect, it } from 'vitest';

import { readConfig } from '../config.ts';
import {
  microDollars,
  readAllowanceSettings,
  MAXIMUM_SHARED_MODEL_REQUEST_LENGTH,
  readSharedModelRequest,
  readShareSettings,
  type RawAllowanceSettings,
  type RawShareSettings,
} from './allowance-settings.ts';
import { costOf, monthOf, worstCaseOf } from './allowance.ts';

function read(raw: RawAllowanceSettings) {
  const problems: string[] = [];
  const settings = readAllowanceSettings(raw, problems);
  return { settings, problems };
}

/** The hosted instance's configuration: compose.yaml's figures and an operator's .env. */
const HOSTED: RawAllowanceSettings = {
  aiSpendCeiling: '20',
  aiFreeWriteUps: '3',
  aiWriteUpsPerMonth: '30',
  hostingBill: '5.35',
  aiInputPrice: '0.15',
  aiOutputPrice: '0.6',
};

describe('the hosted allowance’s settings (#3513)', () => {
  it('meters nothing when every one is unset or empty, as on a self-hosted instance', () => {
    expect(read({})).toEqual({ settings: undefined, problems: [] });
    expect(read({ aiSpendCeiling: ' ', hostingBill: '' })).toEqual({
      settings: undefined,
      problems: [],
    });
  });

  it('reads the hosted configuration to whole micro-dollars', () => {
    expect(read(HOSTED)).toEqual({
      settings: {
        ceiling: 20_000_000,
        hostingBill: 5_350_000,
        price: { input: 150_000, output: 600_000 },
        freeWriteUps: 3,
        writeUpsPerMonth: 30,
        replansPerMonth: 0,
        rideMinutesPerMonth: 0,
      },
      problems: [],
    });
  });

  it('holds an unset quota at zero once the ceiling is set, and an unset bill at nothing', () => {
    expect(read({ aiSpendCeiling: '20' }).settings).toEqual({
      ceiling: 20_000_000,
      hostingBill: 0,
      price: undefined,
      freeWriteUps: 0,
      writeUpsPerMonth: 0,
      replansPerMonth: 0,
      rideMinutesPerMonth: 0,
    });
  });

  it('refuses a quota, a bill or a price set without a ceiling, which would be ignored', () => {
    const { settings, problems } = read({
      aiFreeWriteUps: '3',
      aiInputPrice: '1',
      aiOutputPrice: '4',
    });
    expect(settings).toBeUndefined();
    expect(problems).toEqual([
      'OYL_INSTANCE_AI_INPUT_PRICE, OYL_INSTANCE_AI_OUTPUT_PRICE, OYL_INSTANCE_AI_FREE_WRITE_UPS are read only with OYL_INSTANCE_AI_SPEND_CEILING: set the ceiling too, or empty them.',
    ]);
  });

  it.each([
    ['aiInputPrice', '0', 'OYL_INSTANCE_AI_INPUT_PRICE'],
    ['aiOutputPrice', '0.000', 'OYL_INSTANCE_AI_OUTPUT_PRICE'],
  ] as const)(
    'refuses to start on %s = %s, which would make the ceiling admit everything (the Fable review of #3976)',
    (field, value, name) => {
      const { settings, problems } = read({ ...HOSTED, [field]: value });
      expect(settings).toBeUndefined();
      expect(problems).toEqual([
        `${name} must be more than 0 while OYL_INSTANCE_AI_SPEND_CEILING is set: a price of 0 would let the ceiling admit everything. Leave it empty until the price is known.`,
      ]);
    },
  );

  it('refuses one price without the other', () => {
    expect(read({ ...HOSTED, aiOutputPrice: undefined }).problems).toEqual([
      'OYL_INSTANCE_AI_INPUT_PRICE and OYL_INSTANCE_AI_OUTPUT_PRICE are set together or not at all.',
    ]);
  });

  it.each([
    ['aiSpendCeiling', '-1', 'OYL_INSTANCE_AI_SPEND_CEILING'],
    ['aiSpendCeiling', '$20', 'OYL_INSTANCE_AI_SPEND_CEILING'],
    ['hostingBill', '5.1234567', 'OYL_INSTANCE_HOSTING_BILL'],
    ['aiInputPrice', '1e3', 'OYL_INSTANCE_AI_INPUT_PRICE'],
    ['aiFreeWriteUps', '2.5', 'OYL_INSTANCE_AI_FREE_WRITE_UPS'],
    ['aiWriteUpsPerMonth', '100001', 'OYL_INSTANCE_AI_WRITE_UPS_PER_MONTH'],
    ['aiReplansPerMonth', '01', 'OYL_INSTANCE_AI_REPLANS_PER_MONTH'],
    ['aiRideMinutesPerMonth', '30m', 'OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH'],
  ] as const)('refuses %s = %s, naming %s and never the value', (field, value, name) => {
    const { settings, problems } = read({ ...HOSTED, [field]: value });
    expect(settings).toBeUndefined();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
    expect(problems[0]).not.toContain(value);
  });

  it('reads the monthly minutes of the AI pacer and AI bots, zero while unset, and refuses them without a ceiling (#4004)', () => {
    expect(read({ ...HOSTED, aiRideMinutesPerMonth: '30' }).settings?.rideMinutesPerMonth).toBe(30);
    expect(read(HOSTED).settings?.rideMinutesPerMonth).toBe(0);
    expect(read({ aiRideMinutesPerMonth: '30' })).toEqual({
      settings: undefined,
      problems: [
        'OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH is read only with OYL_INSTANCE_AI_SPEND_CEILING: set the ceiling too, or empty it.',
      ],
    });
    const base = { commit: 'a'.repeat(40) };
    const configured = readConfig({ ...base, ...HOSTED, aiRideMinutesPerMonth: '45' });
    expect(configured.ok && configured.config.allowance?.rideMinutesPerMonth).toBe(45);
  });

  it('is a refusal to start through readConfig, and the allowance is on the config when set', () => {
    const base = { commit: 'a'.repeat(40) };
    const refused = readConfig({ ...base, aiSpendCeiling: 'twenty' });
    expect(refused.ok).toBe(false);
    const read = readConfig({ ...base, ...HOSTED });
    expect(read.ok && read.config.allowance?.ceiling).toBe(20_000_000);
    const unset = readConfig(base);
    expect(unset.ok && unset.config.allowance).toBeUndefined();
  });
});

describe('the sums (#3513)', () => {
  it('reads dollars exactly, to six decimals', () => {
    expect(microDollars('0')).toBe(0);
    expect(microDollars('0.000001')).toBe(1);
    expect(microDollars('5.35')).toBe(5_350_000);
    expect(microDollars('1000000')).toBe(1_000_000_000_000);
    expect(microDollars('1000000.01')).toBeUndefined();
  });

  it('prices a write-up’s worst case at its 40,000-token wall and the higher price', () => {
    // 40,000 tokens at $0.60 a million: $0.024.
    expect(worstCaseOf('write-up', { input: 150_000, output: 600_000 })).toBe(24_000);
    expect(worstCaseOf('write-up', { input: 900_000, output: 600_000 })).toBe(36_000);
    // A re-plan's own wall is 16,000 tokens.
    expect(worstCaseOf('re-plan', { input: 150_000, output: 600_000 })).toBe(9_600);
  });

  it('rounds a cost up to the whole micro-dollar, never down', () => {
    expect(costOf(1, 150_000)).toBe(1);
    expect(costOf(0, 150_000)).toBe(0);
    expect(costOf(10, 150_000)).toBe(2);
  });

  it('names the UTC month', () => {
    expect(monthOf(Date.UTC(2026, 11, 31, 23, 59))).toBe('2026-12');
    expect(monthOf(Date.UTC(2027, 0, 1, 0, 0))).toBe('2027-01');
  });
});

describe('Share mode, on the hosted instance only (#3512, ADR 0105 D-6.7)', () => {
  const METERED = read(HOSTED).settings;

  function share(raw: RawShareSettings, metered: 'metered' | 'unmetered' = 'metered') {
    const problems: string[] = [];
    const allowance = metered === 'metered' ? METERED : undefined;
    return { ...readShareSettings(raw, allowance, problems), problems };
  }

  it('is off, with nothing to say, on a self-hosted instance that sets neither', () => {
    expect(share({}, 'unmetered')).toEqual({ hosted: false, shareModelKey: false, problems: [] });
    expect(share({ shareModelKey: 'off' }, 'unmetered')).toMatchObject({
      shareModelKey: false,
      problems: [],
    });
  });

  it('is on only where the configuration declares the hosted instance, under the allowance', () => {
    expect(share({ hosted: 'true', shareModelKey: 'on' })).toEqual({
      hosted: true,
      shareModelKey: true,
      problems: [],
    });
  });

  it('refuses to start with Share mode on an instance not declared the hosted one', () => {
    const result = share({ shareModelKey: 'on' });
    expect(result.shareModelKey).toBe(false);
    expect(result.problems).toEqual([
      'OYL_INSTANCE_SHARED_MODEL is read only on the project’s hosted instance (OYL_INSTANCE_HOSTED=true, ADR 0105 D-6.7): empty it.',
    ]);
    expect(share({ hosted: 'false', shareModelKey: 'on' }).shareModelKey).toBe(false);
  });

  it('refuses to start with Share mode and no spend ceiling', () => {
    const result = share({ hosted: 'true', shareModelKey: 'on' }, 'unmetered');
    expect(result.shareModelKey).toBe(false);
    expect(result.problems[0]).toContain('OYL_INSTANCE_AI_SPEND_CEILING');
  });

  it('refuses a value that is not one of its words', () => {
    expect(share({ hosted: 'yes' }).problems).toEqual([
      'OYL_INSTANCE_HOSTED must be true or false.',
    ]);
    expect(share({ hosted: 'true', shareModelKey: 'true' }).problems).toEqual([
      'OYL_INSTANCE_SHARED_MODEL must be on or off.',
    ]);
  });

  it('reaches the config through readConfig, and only when every condition holds', () => {
    const base = { commit: 'a'.repeat(40), ...HOSTED };
    const on = readConfig({ ...base, hosted: 'true', shareModelKey: 'on' });
    expect(on.ok && on.config.shareModelKey).toBe(true);
    expect(readConfig({ ...base, shareModelKey: 'on' }).ok).toBe(false);
    const off = readConfig({ ...base, hosted: 'true' });
    expect(off.ok && off.config.shareModelKey).toBeUndefined();
  });
});

describe('extra request fields on the shared key (#4002)', () => {
  const NAME = 'OYL_INSTANCE_SHARED_MODEL_REQUEST';
  const BOTH = '{"provider":{"some_option":["value"]},"reasoning":{"another_option":false}}';

  function request(text: string | undefined, shared: 'shared' | 'not shared' = 'shared') {
    const problems: string[] = [];
    return {
      fields: readSharedModelRequest({ sharedModelRequest: text }, shared === 'shared', problems),
      problems,
    };
  }

  it('reads provider and reasoning as they are written, either or both, and nothing for an empty one', () => {
    expect(request(BOTH)).toEqual({
      fields: { provider: { some_option: ['value'] }, reasoning: { another_option: false } },
      problems: [],
    });
    expect(request(' {"reasoning":{}} ')).toEqual({ fields: { reasoning: {} }, problems: [] });
    for (const empty of [undefined, '', '  ']) {
      expect(request(empty)).toEqual({ fields: undefined, problems: [] });
      expect(request(empty, 'not shared')).toEqual({ fields: undefined, problems: [] });
    }
  });

  it.each<readonly [string, string, string]>([
    ['text that is not JSON', '{sk-secret-value', 'must be one JSON object, and is not JSON.'],
    ['a list', '["sk-secret-value"]', 'must be one JSON object.'],
    ['a string', '"sk-secret-value"', 'must be one JSON object.'],
    ['null', 'null', 'must be one JSON object.'],
    ...[
      '{}',
      ...['model', 'messages', 'tools', 'tool_choice', 'max_tokens', 'max_completion_tokens'],
      ...['api_key', 'headers', 'stream', 'models', '__proto__', 'Provider'],
    ].map(
      (key) =>
        [
          key === '{}' ? 'no field at all' : `the field ${key}`,
          key === '{}' ? key : `{"provider":{},"${key}":"sk-secret-value"}`,
          'must hold provider, reasoning or both, and no other field.',
        ] as const,
    ),
    [
      'a field that is not an object',
      '{"provider":"sk-secret-value"}',
      'must give each of its fields a JSON object.',
    ],
    ['a field that is a list', '{"reasoning":[]}', 'must give each of its fields a JSON object.'],
  ])('refuses %s, naming the setting and the reason and never the value', (_, text, reason) => {
    expect(request(text)).toEqual({ fields: undefined, problems: [`${NAME} ${reason}`] });
  });

  it('takes a value at the length bound, and refuses one character more', () => {
    const of = (length: number) => {
      const empty = '{"provider":{"o":""}}';
      return `{"provider":{"o":"${'x'.repeat(length - empty.length)}"}}`;
    };
    expect(request(of(MAXIMUM_SHARED_MODEL_REQUEST_LENGTH)).problems).toEqual([]);
    expect(request(of(MAXIMUM_SHARED_MODEL_REQUEST_LENGTH + 1))).toEqual({
      fields: undefined,
      problems: [`${NAME} must be at most 2048 characters.`],
    });
  });

  it('refuses it while the key is not shared, and reaches the config through readConfig when it is', () => {
    expect(request(BOTH, 'not shared').problems).toEqual([
      `${NAME} is read only with OYL_INSTANCE_SHARED_MODEL=on: empty it.`,
    ]);
    const base = { commit: 'a'.repeat(40), ...HOSTED, sharedModelRequest: BOTH };
    const on = readConfig({ ...base, hosted: 'true', shareModelKey: 'on' });
    expect(on.ok && on.config.sharedModelRequest).toEqual(JSON.parse(BOTH));
    expect(readConfig(base)).toMatchObject({ ok: false });
  });
});
