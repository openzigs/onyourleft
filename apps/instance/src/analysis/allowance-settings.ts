// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The hosted instance's AI allowance, as its operator sets it** — #3513,
 * ADR 0105 D-3.3 and D-6.4, narrowed by its amendment of 2026-12-04.
 *
 * Every one of these is UNSET on a self-hosted instance, and unset means no
 * metering at all: ADR 0105 D-3.3, *"On a self-hosted instance every limit is
 * unset, which means none"*. The hosted instance's configuration
 * (`deploy/vps/compose.yaml`) sets them.
 *
 * | Variable | What it is |
 * |---|---|
 * | `OYL_INSTANCE_AI_SPEND_CEILING` | The monthly spend ceiling, in dollars, hosting plus model: `20`. Setting it turns metering on |
 * | `OYL_INSTANCE_HOSTING_BILL` | The month's hosting bill, in dollars; hosted AI may spend what is left of the ceiling after it. Unset: `0` |
 * | `OYL_INSTANCE_AI_INPUT_PRICE`, `OYL_INSTANCE_AI_OUTPUT_PRICE` | The provider's price, in dollars a million tokens. Unset while metering is on: every metered job is refused, since its worst case cannot be priced. `0` is a refusal to start: it would make the ceiling admit everything |
 * | `OYL_INSTANCE_AI_FREE_WRITE_UPS` | The write-ups a new account is given once (ADR 0106 D-2): `3` |
 * | `OYL_INSTANCE_AI_WRITE_UPS_PER_MONTH` | A paying rider's write-ups a month: `30` |
 * | `OYL_INSTANCE_AI_REPLANS_PER_MONTH` | Re-plans a month, any rider; still ADR 0105 Q5 |
 * | `OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH` | Minutes a month of riding with the AI pacer or AI bots on the project's key, each rider (#4004, ADR 0105's amendment of 2026-12-04, point 8). Unset or `0`: neither runs on it |
 *
 * ⚠️ **Once metering is on, an unset quota is ZERO, not unlimited** (the
 * review of #3506, on #3513): until Q5 sets a re-plan quota, re-plans on the
 * project's key are off, so one rider's re-plans cannot spend the shared
 * budget. A quota set while the ceiling is not is refused at start: it would
 * otherwise be silently ignored.
 *
 * Amounts are held in micro-dollars (a millionth of a dollar), and a price in
 * micro-dollars a million tokens, so every sum is a whole number.
 */

/** What `serve.ts` hands {@link readAllowanceSettings}, by variable. */
export interface RawAllowanceSettings {
  readonly aiSpendCeiling?: string | undefined;
  readonly hostingBill?: string | undefined;
  readonly aiInputPrice?: string | undefined;
  readonly aiOutputPrice?: string | undefined;
  readonly aiFreeWriteUps?: string | undefined;
  readonly aiWriteUpsPerMonth?: string | undefined;
  readonly aiReplansPerMonth?: string | undefined;
  readonly aiRideMinutesPerMonth?: string | undefined;
}

/** The allowance, on an instance that meters hosted AI. */
export interface AllowanceSettings {
  /** The whole month's ceiling, hosting plus model, in micro-dollars. */
  readonly ceiling: number;
  /** The month's hosting bill, in micro-dollars. */
  readonly hostingBill: number;
  /** Micro-dollars a million tokens, or `undefined` when the operator has not set them. */
  readonly price: { readonly input: number; readonly output: number } | undefined;
  readonly freeWriteUps: number;
  readonly writeUpsPerMonth: number;
  readonly replansPerMonth: number;
  /**
   * Minutes a month a rider may ride with the AI pacer or AI bots on the
   * project's key (#4004): a minute in which one of their calls was admitted
   * counts once, however many calls it held.
   */
  readonly rideMinutesPerMonth: number;
}

/** The most a dollar amount here may be: a guard against a typo, not a policy. */
export const MAXIMUM_DOLLARS = 1_000_000;

/** The most any quota may be. */
export const MAXIMUM_QUOTA = 100_000;

const DOLLARS = /^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,6})?$/;
const COUNT = /^(?:0|[1-9][0-9]{0,5})$/;

/** `"5.35"` as micro-dollars, or `undefined` for anything that is not a plain amount. */
export function microDollars(text: string): number | undefined {
  if (!DOLLARS.test(text)) return undefined;
  const [whole = '0', fraction = ''] = text.split('.');
  const value = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  return value <= MAXIMUM_DOLLARS * 1_000_000 ? value : undefined;
}

const set = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
};

/**
 * The allowance, or `undefined` when the instance meters nothing. A problem
 * is pushed onto `problems` (the instance refuses to start) and names the
 * variable and its rule, never the value.
 */
export function readAllowanceSettings(
  raw: RawAllowanceSettings,
  problems: string[],
): AllowanceSettings | undefined {
  const before = problems.length;
  const amount = (name: string, value: string | undefined): number | undefined => {
    const text = set(value);
    if (text === undefined) return undefined;
    const micros = microDollars(text);
    if (micros === undefined) {
      problems.push(
        `${name} must be an amount in dollars, such as 20 or 5.35, with at most six decimals and at most ${String(MAXIMUM_DOLLARS)}.`,
      );
    }
    return micros;
  };
  const count = (name: string, value: string | undefined): number | undefined => {
    const text = set(value);
    if (text === undefined) return undefined;
    if (!COUNT.test(text) || Number(text) > MAXIMUM_QUOTA) {
      problems.push(`${name} must be a whole number from 0 to ${String(MAXIMUM_QUOTA)}.`);
      return undefined;
    }
    return Number(text);
  };

  const ceiling = amount('OYL_INSTANCE_AI_SPEND_CEILING', raw.aiSpendCeiling);
  const hostingBill = amount('OYL_INSTANCE_HOSTING_BILL', raw.hostingBill);
  const input = amount('OYL_INSTANCE_AI_INPUT_PRICE', raw.aiInputPrice);
  const output = amount('OYL_INSTANCE_AI_OUTPUT_PRICE', raw.aiOutputPrice);
  const free = count('OYL_INSTANCE_AI_FREE_WRITE_UPS', raw.aiFreeWriteUps);
  const writeUps = count('OYL_INSTANCE_AI_WRITE_UPS_PER_MONTH', raw.aiWriteUpsPerMonth);
  const replans = count('OYL_INSTANCE_AI_REPLANS_PER_MONTH', raw.aiReplansPerMonth);
  const rideMinutes = count('OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH', raw.aiRideMinutesPerMonth);

  if ((input === undefined) !== (output === undefined) && problems.length === before) {
    problems.push(
      'OYL_INSTANCE_AI_INPUT_PRICE and OYL_INSTANCE_AI_OUTPUT_PRICE are set together or not at all.',
    );
  }
  if (set(raw.aiSpendCeiling) === undefined) {
    const stray = [
      ['OYL_INSTANCE_HOSTING_BILL', raw.hostingBill],
      ['OYL_INSTANCE_AI_INPUT_PRICE', raw.aiInputPrice],
      ['OYL_INSTANCE_AI_OUTPUT_PRICE', raw.aiOutputPrice],
      ['OYL_INSTANCE_AI_FREE_WRITE_UPS', raw.aiFreeWriteUps],
      ['OYL_INSTANCE_AI_WRITE_UPS_PER_MONTH', raw.aiWriteUpsPerMonth],
      ['OYL_INSTANCE_AI_REPLANS_PER_MONTH', raw.aiReplansPerMonth],
      ['OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH', raw.aiRideMinutesPerMonth],
    ].filter(([, value]) => set(value) !== undefined);
    if (stray.length > 0) {
      problems.push(
        `${stray.map(([name]) => name).join(', ')} ${stray.length === 1 ? 'is' : 'are'} read only with OYL_INSTANCE_AI_SPEND_CEILING: set the ceiling too, or empty ${stray.length === 1 ? 'it' : 'them'}.`,
      );
    }
    return undefined;
  }
  // A price of 0 prices every worst case at nothing, and the ceiling would
  // admit everything (the Fable review of #3976): refused, as a slip in `.env`.
  for (const [name, price] of [
    ['OYL_INSTANCE_AI_INPUT_PRICE', input],
    ['OYL_INSTANCE_AI_OUTPUT_PRICE', output],
  ] as const) {
    if (price === 0) {
      problems.push(
        `${name} must be more than 0 while OYL_INSTANCE_AI_SPEND_CEILING is set: a price of 0 would let the ceiling admit everything. Leave it empty until the price is known.`,
      );
    }
  }
  if (problems.length > before || ceiling === undefined) return undefined;
  return {
    ceiling,
    hostingBill: hostingBill ?? 0,
    price: input === undefined || output === undefined ? undefined : { input, output },
    freeWriteUps: free ?? 0,
    writeUpsPerMonth: writeUps ?? 0,
    replansPerMonth: replans ?? 0,
    rideMinutesPerMonth: rideMinutes ?? 0,
  };
}

/** What `serve.ts` hands {@link readShareSettings} (#3512). */
export interface RawShareSettings {
  /** `OYL_INSTANCE_HOSTED`: `true` declares this the project's hosted instance (ADR 0105 D-0). */
  readonly hosted?: string | undefined;
  /** `OYL_INSTANCE_SHARED_MODEL`: `on` offers the operator's key to other riders (D-6.1). */
  readonly shareModelKey?: string | undefined;
}

/**
 * **Whether the operator's key is offered to other riders** — #3512, ADR
 * 0105 D-6.1 and D-6.7: ADR 0046 D-9's Share mode, on the project's hosted
 * instance only.
 *
 * `OYL_INSTANCE_SHARED_MODEL=on` is honoured only where
 * `OYL_INSTANCE_HOSTED=true` declares this the hosted instance (D-6.7: *"the
 * setting that offers the operator's key to other riders is read only where
 * the instance's configuration declares itself the hosted instance"*).
 * Anywhere else it is a refusal to start (ADR 0105 Q3 is still open), and is
 * never told it is on when it is not. No template declares it: the VPS
 * compose reads `OYL_INSTANCE_HOSTED` from `.env`, empty unless the project's
 * own box sets it, and the home compose does not pass it at all. A
 * self-hoster who sets it by hand makes a deliberate false declaration, which
 * no variable here can prevent. It also needs the allowance: a shared key with no
 * ceiling and no quota would let any rider spend the project's money.
 */
export function readShareSettings(
  raw: RawShareSettings,
  allowance: AllowanceSettings | undefined,
  problems: string[],
): { readonly hosted: boolean; readonly shareModelKey: boolean } {
  const hostedText = set(raw.hosted);
  const shareText = set(raw.shareModelKey);
  let hosted = false;
  if (hostedText !== undefined) {
    if (hostedText !== 'true' && hostedText !== 'false') {
      problems.push('OYL_INSTANCE_HOSTED must be true or false.');
    }
    hosted = hostedText === 'true';
  }
  if (shareText === undefined || shareText === 'off') return { hosted, shareModelKey: false };
  if (shareText !== 'on') {
    problems.push('OYL_INSTANCE_SHARED_MODEL must be on or off.');
    return { hosted, shareModelKey: false };
  }
  if (!hosted) {
    problems.push(
      'OYL_INSTANCE_SHARED_MODEL is read only on the project’s hosted instance (OYL_INSTANCE_HOSTED=true, ADR 0105 D-6.7): empty it.',
    );
    return { hosted, shareModelKey: false };
  }
  if (allowance === undefined) {
    problems.push(
      'OYL_INSTANCE_SHARED_MODEL=on needs OYL_INSTANCE_AI_SPEND_CEILING: the operator’s key is shared only under a spend ceiling and per-rider quotas.',
    );
    return { hosted, shareModelKey: false };
  }
  return { hosted, shareModelKey: true };
}

/** What `serve.ts` hands {@link readSharedModelRequest} (#4002). */
export interface RawSharedModelRequest {
  /** `OYL_INSTANCE_SHARED_MODEL_REQUEST`: a JSON object of extra request fields. */
  readonly sharedModelRequest?: string | undefined;
}

/** The only fields the setting may add to a request. Neither is one the instance sends itself. */
export const SHARED_MODEL_REQUEST_KEYS = ['provider', 'reasoning'] as const;

/** The longest setting accepted, characters: a guard against a slip, well over a few fields. */
export const MAXIMUM_SHARED_MODEL_REQUEST_LENGTH = 2_048;

/** Extra fields of every request on the project's shared key, each sent as the operator wrote it. */
export type SharedModelRequest = Readonly<
  Partial<Record<(typeof SHARED_MODEL_REQUEST_KEYS)[number], Readonly<Record<string, unknown>>>>
>;

const isJsonObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `OYL_INSTANCE_SHARED_MODEL_REQUEST` (#4002): the extra fields a model
 * service takes to say where a request may be run and how much the model may
 * reason, which the hosted instance's operator sets for its own service. This
 * repository names no service (ADR 0105 D-6.6), so it checks which fields are
 * there and never what is in them.
 *
 * Only `provider` and `reasoning`, each a JSON object: the model, the messages,
 * the tools, the token limit and the key are other fields, and cannot be set
 * here. Anything else is a refusal to start, naming the variable and the
 * reason and never what it held. So is setting it while the key is not shared:
 * it would otherwise be ignored without a word.
 */
export function readSharedModelRequest(
  raw: RawSharedModelRequest,
  shareModelKey: boolean,
  problems: string[],
): SharedModelRequest | undefined {
  const NAME = 'OYL_INSTANCE_SHARED_MODEL_REQUEST';
  const text = set(raw.sharedModelRequest);
  if (text === undefined) return undefined;
  const refuse = (reason: string): undefined => {
    problems.push(`${NAME} ${reason}`);
    return undefined;
  };
  if (!shareModelKey) {
    return refuse('is read only with OYL_INSTANCE_SHARED_MODEL=on: empty it.');
  }
  if (text.length > MAXIMUM_SHARED_MODEL_REQUEST_LENGTH) {
    return refuse(`must be at most ${String(MAXIMUM_SHARED_MODEL_REQUEST_LENGTH)} characters.`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return refuse('must be one JSON object, and is not JSON.');
  }
  if (!isJsonObject(value)) return refuse('must be one JSON object.');
  const keys = Object.keys(value);
  const allowed: readonly string[] = SHARED_MODEL_REQUEST_KEYS;
  if (keys.length === 0 || keys.some((key) => !allowed.includes(key))) {
    return refuse('must hold provider, reasoning or both, and no other field.');
  }
  if (keys.some((key) => !isJsonObject(value[key]))) {
    return refuse('must give each of its fields a JSON object.');
  }
  return value;
}
