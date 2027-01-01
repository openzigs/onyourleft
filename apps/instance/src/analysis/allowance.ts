// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Admission to the project's key: per-rider quotas and a monthly spend
 * ceiling** — #3513, ADR 0105 D-6.4 (the ceiling narrowed to $20 for the beta
 * by its amendment of 2026-12-04), ADR 0106 D-2's free write-ups.
 *
 * A job that would run on the PROJECT's key — the operator's one key, which
 * the project pays for — is admitted here before it is queued, and so before
 * any key is read. A job on a rider's own key, or on the instance's own local
 * model, costs the project nothing and is not metered. On an instance whose
 * operator set no ceiling ({@link AllowanceSettings} absent), nothing is.
 *
 * ## Admission reserves the worst case
 *
 * Whether a job will pass the ceiling cannot be known before it runs, and two
 * jobs admitted near the ceiling could each pass a check and overshoot it
 * together. So admitting a job **reserves its worst case** — its type's token
 * wall (`agent.ts` §`AGENT_TOKEN_BUDGET`, ADR 0046 D-7's 40,000; a re-plan's
 * own `replan-agent.ts` §`REPLAN_TOKEN_BUDGET`) with every token at the higher
 * of the input and output prices — against the month's spend AND counts it in
 * the rider's quota, in ONE transaction (`sql-store.ts` §`reserveHostedAi`). A
 * reservation that would pass either is refused and nothing is written. When
 * the job ends, finished or not, the reservation **settles** to the tokens its
 * run reported, at the configured price, and the rest is released; a job that
 * sent nothing (cancelled while queued, or refused by its source's own gate)
 * releases all of it and gives the quota back. A job whose spend cannot be
 * known — one with a call that was sent and gave no figure (#5167: a timeout,
 * a dropped connection), a re-plan, one a restart interrupted, or one the
 * rider cancelled after its engine started — keeps its whole worst case, or
 * the most its calls can have been billed where that is more
 * (`model-turn.ts` §`createRunBill`). The month counts those sums apart too
 * (`hosted_ai_month.estimated`), so the operator can see how much of the spend
 * is one. A call the service did no work for (`model.ts` §`didNoWork`: 401,
 * 402, 403, 429, or never connected) costs nothing, and the rider's count is
 * kept, so refusals made on purpose are bounded by it.
 *
 * The ceiling is then a bound, not a count kept afterwards, **for every job
 * whose calls gave their figures**. Where a service leaves them out, a run
 * stops once what it may have been billed reaches its wall (`model-turn.ts`
 * §`reachedReservation`), so each job open at the ceiling can be recorded
 * above its reservation by one call at most. The provider's prepaid balance
 * stays a second, hard cap.
 *
 * ## Who may use what
 *
 * - **A write-up**: a rider holding the paid entitlement (ADR 0106 D-4) counts
 *   in the month's write-up quota; anybody else in a new account's free
 *   write-ups, given once. ⚠️ **No entitlement exists yet** (#3517; checkout
 *   stays closed, ADR 0105's amendment of 2026-12-04, point 2), so
 *   {@link HostedAllowanceOptions.entitled} is `false` for everyone unless a
 *   test says otherwise.
 * - **A re-plan**: the month's re-plan quota, which is zero while unset.
 * - **A call of the AI pacer or AI bots** (#4004, `tactics.ts`): the month's
 *   minutes, which are zero while unset. Each call is admitted on its own,
 *   reserving its own worst case ({@link RIDE_AI_TOKEN_WALL}), and settled as
 *   soon as it answers; it counts the minute it falls in, once (`sql-store.ts`
 *   §`reserveHostedAi`). ⚠️ **Unlike a job, a ride call is never run
 *   unmetered**: where nothing is metered, or the call would not run on the
 *   project's key, it is refused `hosted_unavailable`, so the pacer and the
 *   bots reach a hosted service only on the project's key and only counted.
 */

import type { ErrorCode } from '../errors.ts';
import { logEvent, type LogSink } from '../log.ts';
import type { HostedAiCounter, SqlStore } from '../store/sql-store.ts';
import { AGENT_TOKEN_BUDGET } from './agent.ts';
import type { AllowanceSettings } from './allowance-settings.ts';
import { MAXIMUM_REASONING_TOKENS, type TokenCount } from './model-turn.ts';
import { PACER_MOST_TOKENS } from './pacer-prompt.ts';
import { REPLAN_TOKEN_BUDGET } from './replan-agent.ts';
import { TACTICS_MOST_TOKENS } from './tactics-prompt.ts';
import type { SharedCredit } from './shared-credit.ts';
import type { AnalysisSource } from './source.ts';

/** The two kinds of job the project's key runs, and (#4004) one call of the AI pacer or AI bots. */
export type AllowanceKind = 'write-up' | 're-plan' | 'ride-ai';

/** What a job's run came to, for its settlement. */
export type JobSpend =
  /** Nothing was sent to a model, or (#4002) nothing was billed: release it all, and give the quota back. */
  | 'nothing-sent'
  /** Unknown: keep the whole worst case. */
  | 'unknown'
  | {
      readonly tokensIn: number;
      readonly tokensOut: number;
      /** #5167: the most it can have been, not what was reported. Settled at no less than the worst case. */
      readonly estimated?: true;
    };

/** The job engine's port (`jobs.ts` §`AnalysisJobsOptions.allowance`). */
export interface JobAllowance {
  /** Reserve the job's worst case if it is metered; the refusal's code, or `undefined` when it may go on. */
  admit(
    athleteId: string,
    jobId: string,
    source: AnalysisSource,
    kind: AllowanceKind,
  ): Promise<ErrorCode | undefined>;
  /** Settle the job's reservation, if it has one. Never throws. */
  settle(athleteId: string, jobId: string, spend: JobSpend): Promise<void>;
  /** At start: every reservation a stopped instance left open keeps its worst case. */
  recover(): Promise<number>;
}

/** One counter a rider can read: how many it holds, and how many are used. */
export interface AllowanceCount {
  readonly limit: number;
  readonly used: number;
}

/**
 * What a rider may read of their hosted allowance (#3513: *"The rider sees
 * their remaining quota in the app"*). Never another rider's, and never a
 * dollar figure: the month's spend is the operator's.
 */
export interface AllowanceStatus {
  /** A new account's free write-ups, given once. */
  readonly freeWriteUps: AllowanceCount;
  /** This month's write-ups, for a rider holding the paid entitlement; `null` for anybody else. */
  readonly writeUps: AllowanceCount | null;
  /** This month's re-plans. */
  readonly rePlans: AllowanceCount;
  /** This month's minutes of the AI pacer and AI bots (#4004). */
  readonly rideMinutes: AllowanceCount;
  /** Whether the month's ceiling has no room for one more write-up now: everything is refused until next month. */
  readonly ceilingReached: boolean;
}

/** The month's figures for `/metrics`, in dollars. No rider is in them. */
export interface SpendNumbers {
  readonly ceiling: number;
  readonly hostingBill: number;
  readonly spent: number;
  /** How much of {@link spent} is an estimate (#5167). */
  readonly estimated: number;
  readonly reserved: number;
  /** Whether the month has no room for one more write-up's worst case: the ceiling refuses now. */
  readonly ceilingReached: boolean;
  /** How many calls on the shared key the service refused for no credit since the start (#4002): in Share mode only. */
  readonly noCredit?: number;
}

export interface HostedAllowance extends JobAllowance {
  /**
   * A job admitted on the project's key runs on a key the rider stored since
   * (#3513, `hosted-key.ts` §`jobHostedKeyState`): release its reservation
   * now, and give the count back. A release that fails (#3991) is logged
   * `hosted-ai-release-failed`, with nothing of the rider's or the job's, and
   * the job's own settlement then settles it at zero, whatever its run
   * reported: those tokens were the rider's to pay. Never throws.
   */
  release(athleteId: string, jobId: string): Promise<void>;
  /** `athleteId`'s allowance now, or `null` where nothing is metered or their jobs are not on the project's key. */
  status(athleteId: string): Promise<AllowanceStatus | null>;
  /** This month's spend for `/metrics`, or `undefined` where nothing is metered. */
  numbers(): Promise<SpendNumbers | undefined>;
}

export interface HostedAllowanceOptions {
  /** The operator's settings; absent, nothing is metered. */
  readonly settings: AllowanceSettings | undefined;
  readonly store: Pick<
    SqlStore,
    | 'reserveHostedAi'
    | 'settleHostedAi'
    | 'settleOpenHostedAi'
    | 'hostedAiMonth'
    | 'hostedAiMonthEstimated'
    | 'hostedAiUsage'
  >;
  /**
   * Whether `athleteId`'s hosted job would run on the project's key — the
   * operator's one key — rather than a key of their own. Read before any key
   * is opened: only whether one is held.
   */
  readonly onProjectKey: (athleteId: string) => Promise<boolean>;
  /** ADR 0106 D-4's paid entitlement. Absent: nobody holds it (#3517 builds it). */
  readonly entitled?: (athleteId: string) => Promise<boolean>;
  /** The shared key's credit (#4002, `shared-credit.ts`), in Share mode only: a kind it pauses is refused, and nothing reserved. */
  readonly credit?: Pick<SharedCredit, 'paused' | 'admit' | 'ended'>;
  /** Where a failed release is said (#3991); absent, nowhere. */
  readonly log?: LogSink;
  /** Unix milliseconds. */
  readonly now: () => number;
}

/**
 * The most one call of the AI pacer or AI bots may READ, tokens (#4004):
 * **16,384**.
 *
 * ## Provenance — a bound, not a measurement
 *
 * A token is at least one byte of text, so a call reads no more tokens than
 * the UTF-8 bytes of its system prompt and its one user message, and a few for
 * the chat template. The longer of the two system prompts, the pacer's, is
 * 5,672 bytes, and the device's state is capped at 4,096 characters
 * (`@onyourleft/domain` §`MODEL_TACTICS_INPUT_MOST_CHARACTERS`; the pacer's at
 * 2,048) of numbers and closed words, one byte each, which the instance writes
 * out again with a story line; masking may lengthen a word it replaces.
 * 16,384 leaves room over a system prompt and half as much again as the
 * largest state (`allowance.test.ts` holds it there). #4004's measurement
 * records what a call reads in practice.
 */
export const RIDE_AI_INPUT_TOKENS = 16_384;

/**
 * One call's wall (#4004): what it may read, and what it may write — the
 * longer of the two prompts' answers, and the most a hosted key may say a turn
 * spends reasoning (`model-turn.ts` §`MAXIMUM_REASONING_TOKENS`), which the
 * call adds to its answer's bound and no more.
 */
export const RIDE_AI_TOKEN_WALL =
  RIDE_AI_INPUT_TOKENS +
  Math.max(TACTICS_MOST_TOKENS, PACER_MOST_TOKENS) +
  MAXIMUM_REASONING_TOKENS;

/** The token wall each kind of job runs under (ADR 0046 D-7; ADR 0048's re-plan budget). */
export const TOKEN_WALL: Readonly<Record<AllowanceKind, number>> = {
  'write-up': AGENT_TOKEN_BUDGET,
  're-plan': REPLAN_TOKEN_BUDGET,
  'ride-ai': RIDE_AI_TOKEN_WALL,
};

/** The UTC month of `ms`, `2026-12`. */
export function monthOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/** `tokens` at `pricePerMillion` micro-dollars a million, rounded up to a whole micro-dollar. */
export function costOf(tokens: number, pricePerMillion: number): number {
  return Math.ceil((Math.max(0, tokens) * pricePerMillion) / 1_000_000);
}

/** A job's worst case: its wall, every token at the higher of the two prices. */
export function worstCaseOf(
  kind: AllowanceKind,
  price: { readonly input: number; readonly output: number },
): number {
  return costOf(TOKEN_WALL[kind], Math.max(price.input, price.output));
}

const cost = (
  tokens: TokenCount,
  price: { readonly input: number; readonly output: number },
): number => costOf(tokens.tokensIn, price.input) + costOf(tokens.tokensOut, price.output);

const dollars = (micros: number): number => micros / 1_000_000;

export function createHostedAllowance(options: HostedAllowanceOptions): HostedAllowance {
  const { settings, store, now } = options;
  const entitled = options.entitled ?? (() => Promise.resolve(false));
  const budget = settings === undefined ? 0 : Math.max(0, settings.ceiling - settings.hostingBill);
  const log = options.log ?? (() => undefined);
  /**
   * #3991: jobs running on the rider's own key whose release failed, so their
   * reservation is still open; their own settlement settles it at zero.
   * In memory: at a restart an open reservation keeps its worst case, as
   * every one a stopped instance left does.
   */
  const onOwnKey = new Set<string>();
  const jobOf = (athleteId: string, jobId: string): string => `${athleteId}\n${jobId}`;

  /** No room for one more write-up's worst case, or no price to reserve one at. */
  function full(spend: { readonly reserved: number; readonly spent: number }): boolean {
    if (settings?.price === undefined) return true;
    return budget - spend.reserved - spend.spent < worstCaseOf('write-up', settings.price);
  }

  async function counterFor(
    athleteId: string,
    kind: AllowanceKind,
    s: AllowanceSettings,
  ): Promise<{ readonly counter: HostedAiCounter; readonly limit: number }> {
    if (kind === 're-plan') return { counter: 're-plans', limit: s.replansPerMonth };
    if (kind === 'ride-ai') return { counter: 'ride-minutes', limit: s.rideMinutesPerMonth };
    return (await entitled(athleteId))
      ? { counter: 'write-ups', limit: s.writeUpsPerMonth }
      : { counter: 'free-write-ups', limit: s.freeWriteUps };
  }

  return {
    async admit(athleteId, jobId, source, kind) {
      // #4004: a ride call is metered on the project's key or not run at all.
      const unmetered = kind === 'ride-ai' ? 'hosted_unavailable' : undefined;
      if (settings === undefined || source !== 'instance-hosted') return unmetered;
      if (!(await options.onProjectKey(athleteId))) return unmetered;
      // Metered, and no price to reserve a worst case at: refused, never run unpriced.
      if (settings.price === undefined) return 'hosted_unavailable';
      const { counter, limit } = await counterFor(athleteId, kind, settings);
      // #4002: paused for no credit. Nothing is counted or sent.
      if (options.credit?.paused(kind) === true) return 'hosted_unavailable';
      const at = now();
      const admitted = await store.reserveHostedAi({
        jobId,
        athleteId,
        month: monthOf(at),
        counter,
        limit,
        amount: worstCaseOf(kind, settings.price),
        budget,
        at,
      });
      switch (admitted) {
        case 'reserved':
          // #5167: the trial after a pause only now, so that a refused
          // reservation never holds the kind. One that another call beat to
          // it, or that the pause began under, gives its reservation back.
          if (options.credit?.admit(kind, jobId) === false) {
            try {
              await store.settleHostedAi(athleteId, jobId, 'released');
            } catch {
              // Left open, it keeps its worst case until the next start.
              logEvent(log, 'hosted-ai-release-failed');
            }
            return 'hosted_unavailable';
          }
          return undefined;
        case 'quota':
          return 'hosted_quota_used';
        case 'ceiling':
          return 'hosted_ceiling_reached';
        case 'no-athlete':
          return 'not_found';
      }
    },

    async release(athleteId, jobId) {
      if (settings === undefined) return;
      try {
        await store.settleHostedAi(athleteId, jobId, 'released');
      } catch {
        logEvent(log, 'hosted-ai-release-failed');
        onOwnKey.add(jobOf(athleteId, jobId));
      }
    },

    async settle(athleteId, jobId, spend) {
      if (settings === undefined) return;
      const price = settings.price;
      // #3991: run on the rider's own key, with its release failed: at zero.
      const ownKey = onOwnKey.delete(jobOf(athleteId, jobId));
      try {
        await store.settleHostedAi(
          athleteId,
          jobId,
          spend === 'nothing-sent' || ownKey
            ? 'released'
            : spend === 'unknown' || price === undefined
              ? 'worst-case'
              : spend.estimated === true
                ? { estimated: cost(spend, price) }
                : { spent: cost(spend, price) },
        );
      } catch {
        // Left open, it keeps its worst case and settles so at the next start.
      }
      options.credit?.ended(jobId);
    },

    async recover() {
      return settings === undefined ? 0 : store.settleOpenHostedAi();
    },

    async status(athleteId) {
      if (settings === undefined) return null;
      // Only a rider whose jobs run on the project's key has an allowance on
      // it to read, the month's state of the ceiling included (the Fable
      // review of #3976): anybody else's is `null`, as on an unmetered instance.
      if (!(await options.onProjectKey(athleteId))) return null;
      const at = now();
      const month = monthOf(at);
      const used = await store.hostedAiUsage(athleteId, month);
      const spend = await store.hostedAiMonth(month);
      return {
        freeWriteUps: { limit: settings.freeWriteUps, used: used.freeWriteUps },
        writeUps: (await entitled(athleteId))
          ? { limit: settings.writeUpsPerMonth, used: used.writeUps }
          : null,
        rePlans: { limit: settings.replansPerMonth, used: used.rePlans },
        rideMinutes: { limit: settings.rideMinutesPerMonth, used: used.rideMinutes },
        ceilingReached: full(spend),
      };
    },

    async numbers() {
      if (settings === undefined) return undefined;
      const month = monthOf(now());
      const spend = await store.hostedAiMonth(month);
      return {
        ceiling: dollars(settings.ceiling),
        hostingBill: dollars(settings.hostingBill),
        spent: dollars(spend.spent),
        estimated: dollars(await store.hostedAiMonthEstimated(month)),
        reserved: dollars(spend.reserved),
        ceilingReached: full(spend),
      };
    },
  };
}
