// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The analysis job engine** — #1095, ADR 0046 D-11.
 *
 * A device asks its instance to write a ride up; the work is a ROW, not a
 * request (D-11: *"Creating one answers at once, well inside Cloudflare's
 * 125 s timeout"*):
 *
 * 1. `start` checks the body (`job-input.ts`: no picture, the input's exact
 *    shape), counts the request against the athlete's start limit, and queues
 *    the job — refused `job_running` while the athlete has one queued or
 *    running, in the same transaction as the insert. A hosted start names the
 *    service the device showed beside its press (`endpoint`, #1796), and is
 *    refused unless that is the origin the rider's recorded consent names.
 * 2. **One worker** claims the oldest queued job of any athlete and hands it to
 *    the {@link AnalysisEngine} — a port: in production the agent
 *    (`engine.ts`, #1098), in tests a scripted engine. Every event the engine
 *    emits is appended to the job's stream, in order, while the job is
 *    RUNNING; then the job ends with one `result` event.
 * 3. **The stream** (`events`) replays every event after `Last-Event-ID`,
 *    then follows the job live, and ends after the `result` — so a device that
 *    lost its connection reconnects and gets the rest, with no duplicate and
 *    no gap. A comment (`: hb`) goes out at most every
 *    {@link DEFAULT_HEARTBEAT_MS} so the tunnel never sees an idle stream
 *    (Cloudflare's proxy read timeout is 125 s).
 * 4. **Cancel** aborts the engine's signal AND ends the job `cancelled` at
 *    once, so nothing the engine says after the cancel is kept: the store
 *    appends only to a running job.
 * 5. **Ack**: the device saved the write-up; the job's events go. The
 *    write-up itself is KEPT (ADR 0046 D-12), with its job row, for the
 *    athlete's other devices and the account export. A job's events — and the
 *    whole job, when it holds no write-up — are deleted
 *    {@link DEFAULT_RETENTION_MS} after it ended (the owner's Q5 ruling, 7 days)
 *    by {@link AnalysisJobs.sweep}. A job that did not succeed keeps no
 *    section's text. One worker serves every athlete, so a job can wait
 *    behind another athlete's for up to the agent's run budget.
 * 6. **Restart**: a job a stopped instance left `queued` or `running` ends
 *    `failed`, `interrupted`, at the next start ({@link AnalysisJobs.recover}),
 *    and is never run again: a write-up the rider is no longer waiting for is
 *    not one to spend a model on, and a half-run agent cannot be resumed.
 *
 * ## The second job type: a re-plan during the ride (#1243, ADR 0048)
 *
 * `startReplan` queues a job in the same table, read, streamed, cancelled and
 * acknowledged through the same routes. What differs:
 *
 * - **It is told apart by its template**: the row's `template_version` is the
 *   re-plan template's (`replan-template.ts`), and the worker reads its input
 *   with `readReplanInput` and hands it to the {@link ReplanEngine}.
 * - **Its `result` carries a proposal and no text**: `{ status: 'succeeded',
 *   proposal }`, where `proposal` is one `Proposal` of `@onyourleft/domain`
 *   or `null` when the model answered that the workout should stay as it is.
 *   Any other ending is `failed` with its cause, and carries no proposal. Its
 *   stream holds `progress` and `result` only, and it keeps no write-up, so
 *   the row goes with its events at the end of the retention.
 * - **Its own start limit** ({@link DEFAULT_REPLAN_STARTS}), so a ride's
 *   re-plans never spend the write-up's twelve an hour.
 * - **Its budget counts from when it was queued**: the engine is told how long
 *   the job waited (`replan-agent.ts`).
 *
 * ⚠️ `job_running` is shared: an athlete has ONE job open of either type.
 * Nothing on the instance starts a re-plan; only a device's request does.
 *
 * ## Held while a model race runs (#2709, ADR 0071 D-6)
 *
 * While {@link AnalysisJobsOptions.hold} is on, the worker claims re-plans
 * only: a write-up stays `queued` — not failed — and is claimed when the hold
 * ends. Its agent's ten-minute budget counts from its run, so the wait is not
 * spent from it. A write-up already running is left to finish.
 *
 * ## What is never in it
 *
 * - **No event carries a tool's arguments or its results**: progress names a
 *   tool by name alone, and only a name of the tool-name shape
 *   ({@link TOOL_NAME}). A section is screened text, and nothing else is text.
 * - **Nothing about a job is logged but its status and failure code**, and
 *   on a write-up's last line what its run came to (#2840): turns, tool calls,
 *   how many tools it used, tokens in and out, and time, whole numbers all.
 *   Every line goes through `log.ts` §`redacted`, and a job's input, id,
 *   write-up and tool names are never handed to it (`jobs.test.ts` plants
 *   markers).
 * - **The athlete is always the session's** (ADR 0040 D-3): every store call
 *   names the caller's athlete, so another athlete's job is `not_found`.
 */

import {
  ANALYSIS_AGENT_TEMPLATE_V1,
  type RideAnalysisInput,
  type ScreenedWriteUp,
  type ScreenReason,
} from '@onyourleft/analysis';
import type { Proposal } from '@onyourleft/domain';

import type { Caller, Outcome } from '../auth/identity.ts';
import { RIDE_ID, rideStarts } from '../history/history.ts';
import type { RateLimit, RateLimiters } from '../auth/rate-limit.ts';
import { HOSTED_TURNED_OFF, type FieldProblem } from '../errors.ts';
import { logEvent, type LogSink } from '../log.ts';
import type {
  AnalysisEvent,
  AnalysisJob,
  AnalysisJobEnding,
  AnalysisJobStatus,
  SqlStore,
} from '../store/sql-store.ts';
import type { AgentEvent, AgentFailure, AgentUsage } from './agent.ts';
import type { AllowanceKind, JobAllowance, JobSpend } from './allowance.ts';
import { pictureFaults, readRideInput } from './job-input.ts';
import type { ReplanFailure } from './replan-agent.ts';
import { readReplanInput, type ReplanInput } from './replan-input.ts';
import type { TokenCount } from './model-turn.ts';
import { REPLAN_TEMPLATE } from './replan-template.ts';
import { parseSentRequest, type SentRequest } from './sent-log.ts';
import { hostedOriginOf } from './hosted-key.ts';
import type { AnalysisSource, SourceFailure } from './source.ts';
import type { RaceHold } from './tactics-hold.ts';

/** How often a quiet stream writes a heartbeat: the room socket's 25 s ping (ADR 0046 D-11). */
export const DEFAULT_HEARTBEAT_MS = 25_000;

/** The slowest heartbeat `OYL_INSTANCE_ANALYSIS_HEARTBEAT_MS` may set: well under the tunnel's 100–125 s. */
export const MAXIMUM_HEARTBEAT_MS = 60_000;

/** How long an ended job and its events are kept: 7 days, the owner's Q5 ruling (ADR 0046 D-12). */
export const DEFAULT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How many jobs one athlete may START an hour: twelve. A write-up takes a
 * model minutes, so a rider who asks again after a failure, a cancel or a
 * second ride is well inside it; a client in a loop is stopped after twelve.
 * Every request counts, a refused one included, before its body is read.
 */
export const DEFAULT_ANALYSIS_STARTS: RateLimit = { limit: 12, windowMs: 60 * 60 * 1000 };

/**
 * How often the instance runs {@link AnalysisJobs.sweep}: every hour, on the
 * hour — the start limit's window, so each window's athlete ids are forgotten
 * when it ends; and a job is then deleted within an hour of its seven days.
 */
export const ANALYSIS_SWEEP_PERIOD_MS = DEFAULT_ANALYSIS_STARTS.windowMs;

/**
 * How many re-plans one athlete may START an hour: twenty-four (#1243). A
 * device asks at a block boundary, or at most every 3 minutes (ADR 0048
 * D-10), which is twenty an hour; a client in a loop is stopped after
 * twenty-four. Counted apart from {@link DEFAULT_ANALYSIS_STARTS}.
 */
export const DEFAULT_REPLAN_STARTS: RateLimit = { limit: 24, windowMs: 60 * 60 * 1000 };

/**
 * How many warm-ups an athlete may ask for (#2841): one a workout ride, and
 * six an hour is more rides than an hour holds. Each is one model call, so it
 * has a limit of its own rather than one of the hour's re-plans.
 */
export const DEFAULT_REPLAN_WARMS: RateLimit = { limit: 6, windowMs: 60 * 60 * 1000 };

/** How many events a stream reads from the store at once. */
const EVENT_PAGE = 100;

/** A tool's name as progress may carry it: the shape of the agent's own names. */
export const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/** Why a job failed. Closed: the sentences live with the client (#1102). */
export type JobFailure =
  AgentFailure | ReplanFailure | SourceFailure | 'interrupted' | 'engine-error';

/** Every {@link JobFailure}, for the specification and the client. */
export const JOB_FAILURES: readonly JobFailure[] = [
  'out-of-steps',
  'out-of-tool-calls',
  'out-of-time',
  'out-of-tokens',
  'out-of-context',
  'model-without-tools',
  'model-not-local',
  'model-unreachable',
  'model-refused',
  'model-error',
  'model-cut-off',
  'model-no-answer',
  'model-malformed',
  'not-a-proposal',
  'local_unavailable',
  'hosted_unavailable',
  'interrupted',
  'engine-error',
];

/** The job, as an engine runs it: the session's athlete and the checked input. */
export interface EngineJob {
  /** The job's own id: what a reservation on the project's key is held under (#3513). */
  readonly id: string;
  readonly athleteId: string;
  readonly input: RideAnalysisInput;
  readonly source: AnalysisSource;
  /**
   * The synced ride it writes up, by its own id, when the device named one
   * and it was the athlete's at the start (#1229): the agent's `rideId`, which
   * the history tool dates the other rides against.
   */
  readonly rideId?: string;
}

/** A re-plan job, as its engine runs it (#1243): the session's athlete and the checked input. */
export interface ReplanEngineJob {
  /** The job's own id (#3513), as {@link EngineJob.id}. */
  readonly id: string;
  readonly athleteId: string;
  readonly input: ReplanInput;
  readonly source: AnalysisSource;
  /** How long the job was queued before a worker took it, which its budget includes. */
  readonly waitedMilliseconds: number;
}

/** How an engine's run ended. `AgentOutcome` (`agent.ts`) is one. */
export type EngineEnding =
  | {
      readonly kind: 'written';
      readonly writeUp: ScreenedWriteUp;
      /**
       * The template the run used (#2932), whose version the `result` names
       * so that the device records the one that wrote it, not its own.
       */
      readonly template?: { readonly id: string; readonly version: string };
    }
  /** A re-plan's: one proposal, or `null` when the model kept the workout as it is. */
  | { readonly kind: 'proposed'; readonly proposal: Proposal | null }
  | { readonly kind: 'withheld'; readonly reasons: readonly ScreenReason[] }
  /** `unbilled` (#4002): sent, and refused by the service for no credit before anything was billed. */
  | { readonly kind: 'failed'; readonly why: JobFailure; readonly unbilled?: true }
  | { readonly kind: 'cancelled' };

/** How a write-up's run ended: never a proposal. */
export type WriteUpEnding = Exclude<EngineEnding, { readonly kind: 'proposed' }>;

/** What runs a job: the agent in production (`engine.ts`), a script in a test. */
export interface AnalysisEngine {
  run(
    job: EngineJob,
    signal: AbortSignal,
    emit: (event: AgentEvent) => void,
    /** Told what the run came to, numbers only, for the job's log line (#2840). */
    report?: (usage: AgentUsage) => void,
  ): Promise<WriteUpEnding>;
}

/** How a re-plan's run ended: a proposal or none. Never text. */
export type ReplanEnding = Extract<
  EngineEnding,
  { readonly kind: 'proposed' | 'failed' | 'cancelled' }
>;

/** What runs a re-plan job (#1243): the re-plan agent in production (`engine.ts`). */
export interface ReplanEngine {
  run(
    job: ReplanEngineJob,
    signal: AbortSignal,
    emit: (event: Extract<AgentEvent, { readonly type: 'progress' }>) => void,
    /** Told once, the most the run can have been billed (#5167). */
    report?: (most: TokenCount) => void,
  ): Promise<ReplanEnding>;
  /**
   * Load the athlete's local model for the re-plans of a ride starting now
   * (#2841): `false` when there is none to load. Never throws for a model's
   * doing; nothing it hears is kept.
   */
  warm?(athleteId: string, signal: AbortSignal): Promise<boolean>;
}

/** Timers the heartbeat runs on: the platform's unless a test's fake clock. */
export interface JobTimers {
  setTimeout(run: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The platform's timers, each `unref`'d so none holds the process open. */
export const PLATFORM_TIMERS: JobTimers = {
  setTimeout: (run, delayMs) => {
    const handle = setTimeout(run, delayMs) as unknown as { unref?: () => void };
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => {
    clearTimeout(handle as Parameters<typeof clearTimeout>[0]);
  },
};

/** The store, as far as jobs are concerned. */
export type JobStore = Pick<
  SqlStore,
  | 'createAnalysisJob'
  | 'getAnalysisJob'
  | 'listAnalysisEvents'
  | 'claimAnalysisJob'
  | 'appendAnalysisEvent'
  | 'endAnalysisJob'
  | 'acknowledgeAnalysisJob'
  | 'interruptAnalysisJobs'
  | 'pruneAnalysisJobs'
  | 'listActivityRecords'
  | 'listAnalysisSent'
>;

export interface AnalysisJobsOptions {
  readonly store: JobStore;
  readonly engine: AnalysisEngine;
  /** What runs a re-plan (#1243). Absent, `startReplan` answers `analysis_off`. */
  readonly replan?: ReplanEngine;
  /** {@link DEFAULT_REPLAN_STARTS} unless a test says otherwise. */
  readonly replanStarts?: RateLimit;
  /**
   * Whether this instance has a model source at all (#1096, #1097): `false`,
   * every start is `analysis_off` and nothing is queued.
   */
  readonly available: () => boolean | Promise<boolean>;
  /**
   * Whether `source` is offered to `athleteId` now (#2609): the operator's
   * settings — the local model offered, and the switch for other riders on
   * for anybody but the operator; hosted offered. `false`, the start is
   * refused `local_unavailable` or `hosted_unavailable` and nothing is
   * queued — for a hosted start before its consent is read. Absent, every
   * source is offered; the run's own gate (`source.ts`) checks again.
   */
  readonly offered?: (athleteId: string, source: AnalysisSource) => Promise<boolean>;
  /**
   * The origin `athleteId`'s own recorded hosted consent names, or `undefined`
   * when they have none (#1796): `source.ts` §`SourceOptions.recordedConsent`,
   * the same function, so the start and the run read one consent. A hosted
   * start naming another service is refused. Absent, no consent is read and a
   * hosted start is checked only for its shape; the run's own gate still
   * refuses a job with no consent.
   */
  readonly hostedConsent?: (athleteId: string) => Promise<string | undefined>;
  /**
   * `OYL_INSTANCE_REFUSE_HOSTED_REPLANS` (#3992): `true`, a re-plan or its
   * warm-up naming `instance-hosted` is refused `hosted_unavailable` at the
   * start, before the operator's settings, a consent or a key is read, and
   * nothing is queued — on the rider's own key as on any other, whichever
   * client asks. A write-up is not touched. Absent or `false`, as before.
   */
  readonly refuseHostedReplans?: boolean;
  /** Unix milliseconds. */
  readonly now: () => number;
  readonly log?: LogSink;
  /**
   * The model slot (#2709, ADR 0071 D-6): while a model race holds it, no
   * write-up is claimed — re-plans still are — and when it ends the worker
   * looks again. Absent, nothing is ever held.
   */
  readonly hold?: RaceHold;
  /**
   * The hosted instance's allowance (#3513, `allowance.ts`): a job on the
   * project's key is admitted against its rider's quota and the month's
   * ceiling before it is queued, and settled when it ends. Absent, nothing
   * is metered.
   */
  readonly allowance?: JobAllowance;
  /** {@link DEFAULT_HEARTBEAT_MS} unless the operator sets another; 0 sends none. */
  readonly heartbeatMs?: number;
  readonly timers?: JobTimers;
  readonly starts?: RateLimit;
  /**
   * The set this makes its limiters in, which the caller sweeps (#4469): a
   * limiter's athlete ids go when its window ends, not on its next use.
   */
  readonly limiters: RateLimiters;
  readonly retentionMs?: number;
}

/** What `GET /v1/analysis/jobs/{jobId}` answers. */
export interface JobView {
  readonly status: AnalysisJobStatus;
  readonly createdAt: number;
  readonly endedAt: number | null;
  readonly failure: string | null;
}

/**
 * What a job sent a hosted service (#1741): its source, and each request in
 * order, as it was recorded (`sent-log.ts`). A job on the instance's own
 * model sent nothing, and says so with no request.
 */
export interface SentView {
  readonly source: AnalysisSource;
  readonly requests: readonly { readonly at: number; readonly request: SentRequest }[];
}

export interface AnalysisJobs {
  /** Queue a job for the caller; `{ jobId }`, or why not. */
  start(
    caller: Caller,
    body: Readonly<Record<string, unknown>>,
  ): Promise<Outcome<{ jobId: string }>>;
  /** Queue a re-plan for the caller (#1243); `{ jobId }`, or why not. */
  startReplan(
    caller: Caller,
    body: Readonly<Record<string, unknown>>,
  ): Promise<Outcome<{ jobId: string }>>;
  /**
   * A workout ride with re-plans on is starting (#2841): load the caller's
   * local model, in the background, for its first re-plan. `{ warming }` says
   * a call went out; it is answered before the model is loaded.
   */
  warmReplan(
    caller: Caller,
    body: Readonly<Record<string, unknown>>,
  ): Promise<Outcome<{ warming: boolean }>>;
  /** The caller's job, or `undefined`. */
  read(caller: Caller, jobId: string): Promise<JobView | undefined>;
  /** What the caller's job sent a hosted service (#1741), or `undefined` when it is not theirs. */
  sent(caller: Caller, jobId: string): Promise<SentView | undefined>;
  /** The caller's job's stream after `lastEventId`, or `undefined` when it is not theirs. */
  events(caller: Caller, jobId: string, lastEventId: string | null): Promise<Response | undefined>;
  /** Cancel the caller's job: its status afterwards, or `undefined` when it is not theirs. */
  cancel(caller: Caller, jobId: string): Promise<AnalysisJobStatus | undefined>;
  /** The device saved the write-up. */
  acknowledge(caller: Caller, jobId: string): Promise<'acknowledged' | 'job_running' | 'not_found'>;
  /** At start: every job a stopped instance left unended is failed `interrupted`. */
  recover(): Promise<number>;
  /** Delete what has outlived its retention, and forget ended rate-limit windows. */
  sweep(): Promise<number>;
  /** Resolves once the worker has nothing left to run. */
  idle(): Promise<void>;
  /** Abort every running job, end every stream, and run nothing more. */
  stop(): Promise<void>;
}

const OPEN: ReadonlySet<AnalysisJobStatus> = new Set(['queued', 'running']);

/** A job id: 128 random bits, as hex — inside the router's path-parameter shape. */
function jobId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The SSE `Last-Event-ID` a device sends, as a sequence number: 0 for none or nonsense. */
export function resumeAfter(lastEventId: string | null): number {
  return lastEventId !== null && /^[0-9]{1,15}$/.test(lastEventId) ? Number(lastEventId) : 0;
}

/** An agent event, as the stream stores it. Never a raw token, never a tool's arguments. */
function recorded(event: AgentEvent): readonly ['progress' | 'section' | 'withdrawn', string] {
  switch (event.type) {
    case 'progress':
      return [
        'progress',
        JSON.stringify({
          step: event.step,
          ...(event.tool !== undefined && TOOL_NAME.test(event.tool) ? { tool: event.tool } : {}),
        }),
      ];
    case 'section':
      return ['section', JSON.stringify({ index: event.index, text: event.text })];
    case 'withdrawn':
      return ['withdrawn', '{}'];
  }
}

/** How a run's ending is stored: the job's status, and its `result` event. */
function ending(outcome: EngineEnding, at: number): AnalysisJobEnding {
  switch (outcome.kind) {
    case 'written':
      return {
        status: 'succeeded',
        failure: null,
        candidate: outcome.writeUp,
        data: JSON.stringify({
          status: 'succeeded',
          writeUp: outcome.writeUp,
          ...(outcome.template === undefined ? {} : { templateVersion: outcome.template.version }),
        }),
        at,
      };
    case 'proposed':
      return {
        status: 'succeeded',
        failure: null,
        candidate: null,
        data: JSON.stringify({ status: 'succeeded', proposal: outcome.proposal }),
        at,
      };
    case 'withheld':
      return {
        status: 'withheld',
        failure: null,
        candidate: null,
        data: JSON.stringify({ status: 'withheld', reasons: [...outcome.reasons] }),
        at,
      };
    case 'failed':
      return {
        status: 'failed',
        failure: outcome.why,
        candidate: null,
        data: JSON.stringify({ status: 'failed', failure: outcome.why }),
        at,
      };
    case 'cancelled':
      return {
        status: 'cancelled',
        failure: null,
        candidate: null,
        data: JSON.stringify({ status: 'cancelled' }),
        at,
      };
  }
}

const refused = (fields: readonly FieldProblem[]): Outcome<never> => ({
  ok: false,
  code: 'validation_failed',
  fields,
});

const BODY_KEYS = ['input', 'templateVersion', 'source', 'rideId', 'endpoint'] as const;

/** #1229's refusal of a `rideId` that is not one of the caller's synced rides — the history route's own words. */
const NOT_A_SYNCED_RIDE: FieldProblem = {
  field: 'rideId',
  problem: 'must be the synced id of one of your rides',
};

/**
 * #1796's refusal of a hosted start that does not name the service the
 * rider's recorded consent names — missing, not an `https:` origin, or
 * another one. The device reads the `endpoint` field and says the service
 * changed (`apps/web` §`instance-job.ts` §`startJob`). It names no origin:
 * the rider's settings say which service it is.
 */
const NOT_THE_SERVICE: FieldProblem = {
  field: 'endpoint',
  problem: 'must be the service your recorded consent names',
};

/**
 * What a start's `endpoint` makes of it (#1796), or `undefined` when it may
 * go on. A local job names none. A hosted one names the origin the device
 * showed beside its press, and it must be the consent's: a key replaced on
 * another device moves the consent with it, and this ride must not go to a
 * service the page that sent it did not name. With no consent recorded the
 * start is let through to the run's own gate (`source.ts`), which refuses it
 * `hosted_unavailable` as before.
 */
async function endpointProblem(
  source: AnalysisSource,
  endpoint: unknown,
  consent: (() => Promise<string | undefined>) | undefined,
): Promise<FieldProblem | undefined> {
  if (source === 'instance-local') {
    return endpoint === undefined
      ? undefined
      : { field: 'endpoint', problem: 'is not a field of a job on this instance’s own model' };
  }
  const named = typeof endpoint === 'string' ? hostedOriginOf(endpoint) : undefined;
  if (named === undefined) return NOT_THE_SERVICE;
  const recorded = consent === undefined ? undefined : await consent();
  const consented = recorded === undefined ? undefined : hostedOriginOf(recorded);
  return consented === undefined || consented === named ? undefined : NOT_THE_SERVICE;
}
const SOURCES: readonly AnalysisSource[] = ['instance-local', 'instance-hosted'];
const REPLAN_BODY_KEYS = ['input', 'templateVersion', 'source'] as const;

export function createAnalysisJobs(options: AnalysisJobsOptions): AnalysisJobs {
  const { store, engine, now } = options;
  const log = options.log ?? (() => undefined);
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const timers = options.timers ?? PLATFORM_TIMERS;
  const retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;
  const starts = options.limiters.make(options.starts ?? DEFAULT_ANALYSIS_STARTS);
  const replanStarts = options.limiters.make(options.replanStarts ?? DEFAULT_REPLAN_STARTS);
  const replanWarms = options.limiters.make(DEFAULT_REPLAN_WARMS);
  /** The athletes whose warm-up is in flight, and how to stop each: one at a time an athlete. */
  const warming = new Map<string, AbortController>();

  /** Who is waiting on each job's stream. */
  const listeners = new Map<string, Set<() => void>>();
  /** The running jobs' abort controllers. */
  const running = new Map<string, AbortController>();
  /**
   * The jobs whose engine was started (#3513): a cancel releases a job's
   * reservation only when its engine never was, since then nothing was sent.
   */
  const engineStarted = new Set<string>();
  /** Every open stream's way of ending itself, for `stop`. */
  const streams = new Set<() => void>();
  let working: Promise<void> | undefined;
  let wanted = false;
  /** `recover`'s pass: a job is queued only after it, so a new job is never taken for a stopped one. */
  let recovering: Promise<unknown> = Promise.resolve();
  let stopping = false;

  const notify = (id: string): void => {
    for (const listener of [...(listeners.get(id) ?? [])]) listener();
  };

  const logged = (status: AnalysisJobStatus, failure?: string | null, usage?: AgentUsage): void => {
    logEvent(log, 'analysis-job', {
      state: status,
      ...(failure === null || failure === undefined ? {} : { code: failure }),
      // What a write-up's run came to (#2840): numbers only, never a tool's name or the model's text.
      ...(usage === undefined
        ? {}
        : {
            turns: usage.turns,
            toolCalls: usage.toolCalls,
            toolsUsed: usage.toolsUsed,
            tokensIn: usage.tokensIn,
            tokensOut: usage.tokensOut,
            ms: usage.milliseconds,
          }),
    });
  };

  /** What a run that may have been billed came to, for its settlement (#3513, #5167). */
  function spendOf(
    usage: AgentUsage | undefined,
    replanMost: TokenCount | undefined,
    cancelled: boolean,
  ): JobSpend {
    const most = usage?.most ?? usage ?? replanMost;
    if (most === undefined) return 'unknown';
    const { tokensIn, tokensOut } = most;
    // #5167: no call of it was billed (each was refused with no work done), so
    // nought is its figure and no estimate. Its count is kept.
    if (usage === undefined && !cancelled && tokensIn === 0 && tokensOut === 0) return most;
    return usage === undefined || usage.most !== undefined || cancelled
      ? { tokensIn, tokensOut, estimated: true }
      : { tokensIn, tokensOut };
  }

  /** Settle a job's reservation, if it has one (#3513). Never throws. */
  async function settle(job: Pick<AnalysisJob, 'athleteId' | 'id'>, spend: JobSpend) {
    await options.allowance?.settle(job.athleteId, job.id, spend).catch(() => undefined);
  }

  /**
   * Admit a job on the project's key (#3513), after `recover` has settled
   * what a stopped instance left open, and queue it; a refusal queues nothing,
   * and a reservation for a job that could not be queued is released.
   */
  async function admitAndCreate(
    caller: Caller,
    kind: AllowanceKind,
    row: Parameters<JobStore['createAnalysisJob']>[0],
  ): Promise<Outcome<{ jobId: string }>> {
    const refusal = await options.allowance?.admit(caller.athleteId, row.id, row.source, kind);
    if (refusal !== undefined) return { ok: false, code: refusal };
    const created = await store.createAnalysisJob(row);
    if (created === 'busy') {
      await settle({ athleteId: caller.athleteId, id: row.id }, 'nothing-sent');
      return { ok: false, code: 'job_running' };
    }
    logged('queued');
    schedule();
    return { ok: true, value: { jobId: row.id } };
  }

  async function runJob(job: AnalysisJob): Promise<void> {
    notify(job.id);
    logged('running');
    const controller = new AbortController();
    running.set(job.id, controller);
    // A cancel can land between the claim and the line above, when there was
    // no controller to abort: look again, and do not start an engine for a job
    // that has already ended. A cancel after this line finds the controller.
    const claimed = await store.getAnalysisJob(job.athleteId, job.id);
    if (claimed?.status !== 'running') {
      running.delete(job.id);
      // Ended before its engine started: nothing was sent (#3513).
      await settle(job, 'nothing-sent');
      notify(job.id);
      return;
    }
    engineStarted.add(job.id);
    let appended: Promise<void> = Promise.resolve();
    const emit = (event: AgentEvent): void => {
      const [kind, data] = recorded(event);
      appended = appended
        .then(async () => {
          const seq = await store.appendAnalysisEvent(job.athleteId, job.id, kind, data, now());
          if (seq !== undefined) notify(job.id);
        })
        .catch(() => undefined);
    };
    let outcome: EngineEnding;
    let usage: AgentUsage | undefined;
    let replanMost: TokenCount | undefined;
    try {
      // Read again on the way out of the table: what is stored is what was checked.
      const stored = JSON.parse(job.inputJson) as unknown;
      if (job.templateVersion === REPLAN_TEMPLATE.version) {
        const input = readReplanInput(stored);
        outcome =
          input.ok && options.replan !== undefined
            ? await options.replan.run(
                {
                  id: job.id,
                  athleteId: job.athleteId,
                  input: input.value,
                  source: job.source,
                  waitedMilliseconds: Math.max(0, now() - job.createdAt),
                },
                controller.signal,
                emit,
                (most) => {
                  replanMost = most;
                },
              )
            : { kind: 'failed', why: 'engine-error' };
      } else {
        const input = readRideInput(stored);
        outcome = input.ok
          ? await engine.run(
              {
                id: job.id,
                athleteId: job.athleteId,
                input: input.value,
                source: job.source,
                ...(job.rideId === null ? {} : { rideId: job.rideId }),
              },
              controller.signal,
              emit,
              (reported) => {
                usage = reported;
              },
            )
          : { kind: 'failed', why: 'engine-error' };
      }
    } catch {
      outcome = { kind: 'failed', why: 'engine-error' };
    }
    await appended;
    running.delete(job.id);
    // Stopped by the instance, not by the rider: left `running`, for the next
    // start to end `interrupted` (`recover`), never ended `cancelled` here —
    // and its reservation, if any, left for that start to settle (#3513).
    if (stopping) return;
    // #3513: what the run came to. Refused by its source's own gate, it sent
    // nothing, and (#4002) refused by the service for no credit before any turn
    // was billed, it cost nothing: both release it, and give the count back. A
    // run whose every turn gave its figures settles to them. Any other settles
    // to an estimate, never under its whole worst case: one with a turn that
    // was sent and gave none (#5167: a timeout, a dropped connection), one the
    // rider cancelled, a re-plan, and one that reported nothing at all.
    await settle(
      job,
      outcome.kind === 'failed' &&
        (outcome.why === 'hosted_unavailable' ||
          outcome.why === 'local_unavailable' ||
          outcome.unbilled === true)
        ? 'nothing-sent'
        : spendOf(usage, replanMost, controller.signal.aborted),
    );
    engineStarted.delete(job.id);
    const ended = ending(controller.signal.aborted ? { kind: 'cancelled' } : outcome, now());
    if ((await store.endAnalysisJob(job.athleteId, job.id, ended)) !== undefined) {
      logged(ended.status, ended.failure, usage);
    }
    notify(job.id);
  }

  async function work(): Promise<void> {
    for (;;) {
      if (stopping) return;
      // #2709 (ADR 0071 D-6.1, D-6.6): while a model race holds the slot, a
      // write-up stays queued and a re-plan does not.
      const job = await store.claimAnalysisJob(
        options.hold?.holding() === true ? { templateVersion: REPLAN_TEMPLATE.version } : undefined,
      );
      if (job === undefined) return;
      await runJob(job).catch(() => undefined);
    }
  }

  function schedule(): void {
    if (stopping) return;
    if (working !== undefined) {
      wanted = true;
      return;
    }
    working = work()
      .catch(() => undefined)
      .finally(() => {
        working = undefined;
        if (wanted) {
          wanted = false;
          schedule();
        }
      });
  }

  function stream(job: AnalysisJob, after: number): Response {
    const encoder = new TextEncoder();
    let cursor = after;
    let closed = false;
    let timer: unknown;
    let wake: (() => void) | undefined;
    const listener = (): void => {
      const woken = wake;
      wake = undefined;
      woken?.();
    };
    let finish = (): void => undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const set = listeners.get(job.id) ?? new Set();
        set.add(listener);
        listeners.set(job.id, set);
        const cleanUp = (): void => {
          closed = true;
          if (timer !== undefined) timers.clearTimeout(timer);
          timer = undefined;
          set.delete(listener);
          if (set.size === 0) listeners.delete(job.id);
          streams.delete(finish);
          listener();
        };
        finish = () => {
          if (closed) return;
          cleanUp();
          try {
            controller.close();
          } catch {
            // Already cancelled by the reader.
          }
        };
        streams.add(finish);
        const write = (text: string): void => {
          if (!closed) controller.enqueue(encoder.encode(text));
        };
        const beat = (): void => {
          timer = undefined;
          if (closed) return;
          write(': hb\n\n');
          timer = timers.setTimeout(beat, heartbeatMs);
        };
        if (heartbeatMs > 0) timer = timers.setTimeout(beat, heartbeatMs);
        void (async () => {
          for (;;) {
            if (closed) return;
            // Armed BEFORE the read, so an event appended during it still wakes the loop.
            const woken = new Promise<void>((resolve) => {
              wake = resolve;
            });
            const events: readonly AnalysisEvent[] = await store.listAnalysisEvents(
              job.athleteId,
              job.id,
              cursor,
              EVENT_PAGE,
            );
            for (const event of events) {
              write(`id: ${String(event.seq)}\nevent: ${event.kind}\ndata: ${event.data}\n\n`);
              cursor = event.seq;
              if (event.kind === 'result') {
                finish();
                return;
              }
            }
            if (events.length === EVENT_PAGE) continue;
            if (events.length === 0) {
              const current = await store.getAnalysisJob(job.athleteId, job.id);
              // Ended with nothing left to send (acknowledged, or resumed past
              // its result), or gone (erased, or past its retention).
              if (current === undefined || !OPEN.has(current.status)) {
                finish();
                return;
              }
            }
            await woken;
          }
        })().catch(() => {
          finish();
        });
      },
      cancel() {
        // The reader went away: stop the heartbeat and the loop, and close nothing more.
        if (closed) return;
        closed = true;
        if (timer !== undefined) timers.clearTimeout(timer);
        timer = undefined;
        listeners.get(job.id)?.delete(listener);
        if (listeners.get(job.id)?.size === 0) listeners.delete(job.id);
        streams.delete(finish);
        listener();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
    });
  }

  // #2709: a held write-up starts when the model race's hold ends, by any of its ways.
  options.hold?.onRelease(schedule);

  /** #2609: a source the operator's settings do not offer this athlete, refused at the start. */
  async function refusedSource(
    athleteId: string,
    source: AnalysisSource,
  ): Promise<Outcome<never> | undefined> {
    if (options.offered === undefined || (await options.offered(athleteId, source))) {
      return undefined;
    }
    return {
      ok: false,
      ...(source === 'instance-local'
        ? { code: 'local_unavailable' }
        : { code: 'hosted_unavailable', message: HOSTED_TURNED_OFF }),
    };
  }

  /** {@link refusedSource} for a re-plan, after #3992's refusal of every hosted one. */
  async function refusedReplanSource(
    athleteId: string,
    source: AnalysisSource,
  ): Promise<Outcome<never> | undefined> {
    if (source === 'instance-hosted' && options.refuseHostedReplans === true) {
      return { ok: false, code: 'hosted_unavailable', message: HOSTED_TURNED_OFF };
    }
    return refusedSource(athleteId, source);
  }

  return {
    async start(caller, body) {
      if (!(await options.available())) return { ok: false, code: 'analysis_off' };
      if (!starts.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      // #799, on the server path: a picture is refused for being one, before its shape is read.
      if (pictureFaults(body).length > 0) {
        return refused([{ field: 'body', problem: 'must not carry a picture' }]);
      }
      for (const key of Object.keys(body)) {
        if (!(BODY_KEYS as readonly string[]).includes(key)) {
          return refused([{ field: key, problem: 'is not a field of a job' }]);
        }
      }
      // Version 1's input, which the agent's version 2 reads unchanged (#2840, `agent.ts` §`AGENT_TEMPLATE`).
      if (body.templateVersion !== ANALYSIS_AGENT_TEMPLATE_V1.version) {
        return refused([
          { field: 'templateVersion', problem: 'must be a template version this instance runs' },
        ]);
      }
      if (
        typeof body.source !== 'string' ||
        !(SOURCES as readonly string[]).includes(body.source)
      ) {
        return refused([{ field: 'source', problem: 'must be instance-local or instance-hosted' }]);
      }
      const input = readRideInput(body.input);
      if (!input.ok) return refused(input.fields);
      const source = body.source as AnalysisSource;
      const notOffered = await refusedSource(caller.athleteId, source);
      if (notOffered !== undefined) return notOffered;
      const { hostedConsent } = options;
      const moved = await endpointProblem(
        source,
        body.endpoint,
        hostedConsent === undefined ? undefined : () => hostedConsent(caller.athleteId),
      );
      if (moved !== undefined) return refused([moved]);
      // #1229: a named ride must be one of the CALLER's live synced rides —
      // read from their own records, so another athlete's ride id, a deleted
      // ride and one never synced are each refused, and no other athlete's
      // ride is ever dated against.
      const { rideId } = body;
      if (rideId !== undefined) {
        if (typeof rideId !== 'string' || !RIDE_ID.test(rideId)) {
          return refused([NOT_A_SYNCED_RIDE]);
        }
        const records = await store.listActivityRecords(caller.athleteId);
        if (!rideStarts(records, new Set([rideId])).has(rideId)) {
          return refused([NOT_A_SYNCED_RIDE]);
        }
      }
      await recovering.catch(() => undefined);
      const id = jobId();
      return admitAndCreate(caller, 'write-up', {
        id,
        athleteId: caller.athleteId,
        source: body.source as AnalysisSource,
        templateVersion: ANALYSIS_AGENT_TEMPLATE_V1.version,
        inputJson: JSON.stringify(input.value),
        rideId: typeof rideId === 'string' ? rideId : null,
        createdAt: now(),
      });
    },

    async startReplan(caller, body) {
      if (options.replan === undefined || !(await options.available())) {
        return { ok: false, code: 'analysis_off' };
      }
      if (!replanStarts.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      if (pictureFaults(body).length > 0) {
        return refused([{ field: 'body', problem: 'must not carry a picture' }]);
      }
      for (const key of Object.keys(body)) {
        if (!(REPLAN_BODY_KEYS as readonly string[]).includes(key)) {
          return refused([{ field: key, problem: 'is not a field of a re-plan' }]);
        }
      }
      if (body.templateVersion !== REPLAN_TEMPLATE.version) {
        return refused([
          {
            field: 'templateVersion',
            problem: 'must be a re-plan template version this instance runs',
          },
        ]);
      }
      if (
        typeof body.source !== 'string' ||
        !(SOURCES as readonly string[]).includes(body.source)
      ) {
        return refused([{ field: 'source', problem: 'must be instance-local or instance-hosted' }]);
      }
      const notOffered = await refusedReplanSource(caller.athleteId, body.source as AnalysisSource);
      if (notOffered !== undefined) return notOffered;
      const input = readReplanInput(body.input);
      if (!input.ok) return refused(input.fields);
      await recovering.catch(() => undefined);
      const id = jobId();
      return admitAndCreate(caller, 're-plan', {
        id,
        athleteId: caller.athleteId,
        source: body.source as AnalysisSource,
        templateVersion: REPLAN_TEMPLATE.version,
        inputJson: JSON.stringify(input.value),
        createdAt: now(),
      });
    },

    async warmReplan(caller, body) {
      const engine = options.replan;
      if (engine === undefined || !(await options.available())) {
        return { ok: false, code: 'analysis_off' };
      }
      for (const key of Object.keys(body)) {
        if (key !== 'source')
          return refused([{ field: key, problem: 'is not a field of a warm-up' }]);
      }
      if (body.source !== 'instance-local' && body.source !== 'instance-hosted') {
        return refused([{ field: 'source', problem: 'must be instance-local or instance-hosted' }]);
      }
      const notOffered = await refusedReplanSource(caller.athleteId, body.source);
      if (notOffered !== undefined) return notOffered;
      // A hosted model is never loaded by anyone but its service; one in flight is enough.
      if (body.source !== 'instance-local' || engine.warm === undefined || stopping) {
        return { ok: true, value: { warming: false } };
      }
      if (warming.has(caller.athleteId)) return { ok: true, value: { warming: true } };
      if (!replanWarms.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      const controller = new AbortController();
      warming.set(caller.athleteId, controller);
      void engine
        .warm(caller.athleteId, controller.signal)
        .catch(() => false)
        .finally(() => {
          if (warming.get(caller.athleteId) === controller) warming.delete(caller.athleteId);
        });
      return { ok: true, value: { warming: true } };
    },

    async read(caller, id) {
      const job = await store.getAnalysisJob(caller.athleteId, id);
      return job === undefined
        ? undefined
        : {
            status: job.status,
            createdAt: job.createdAt,
            endedAt: job.endedAt,
            failure: job.failure,
          };
    },

    async sent(caller, id) {
      const job = await store.getAnalysisJob(caller.athleteId, id);
      // A re-plan's requests are not recorded (`sent-log.ts` §"Only a
      // write-up"), so it has no record to show, not an empty one.
      if (job === undefined || job.templateVersion === REPLAN_TEMPLATE.version) return undefined;
      const requests = (await store.listAnalysisSent(caller.athleteId, id)).flatMap((row) => {
        const request = parseSentRequest(row.body);
        return request === undefined ? [] : [{ at: row.at, request }];
      });
      return { source: job.source, requests };
    },

    async events(caller, id, lastEventId) {
      const job = await store.getAnalysisJob(caller.athleteId, id);
      return job === undefined ? undefined : stream(job, resumeAfter(lastEventId));
    },

    async cancel(caller, id) {
      const job = await store.getAnalysisJob(caller.athleteId, id);
      if (job === undefined) return undefined;
      if (!OPEN.has(job.status)) return job.status;
      running.get(id)?.abort();
      const cancelled = ending({ kind: 'cancelled' }, now());
      if ((await store.endAnalysisJob(caller.athleteId, id, cancelled)) !== undefined) {
        logged('cancelled');
      }
      // Again, after the end: a worker's claim can land between the read above
      // and the end, when there was no controller yet to abort.
      running.get(id)?.abort();
      // #3513: an engine that never started sent nothing, and its reservation
      // goes back whole; one that did settles when its run returns.
      if (!engineStarted.has(id)) await settle(job, 'nothing-sent');
      notify(id);
      return (await store.getAnalysisJob(caller.athleteId, id))?.status;
    },

    async acknowledge(caller, id) {
      const answer = await store.acknowledgeAnalysisJob(caller.athleteId, id);
      if (answer === 'acknowledged') notify(id);
      return answer;
    },

    async recover() {
      const interrupted = ending({ kind: 'failed', why: 'interrupted' }, now());
      const pass = store
        .interruptAnalysisJobs('interrupted', interrupted.data, interrupted.at)
        .then(async (ended) => {
          // #3513: what those jobs spent cannot be known, so each keeps its worst case.
          await options.allowance?.recover();
          return ended;
        });
      recovering = pass;
      const count = await pass;
      if (count > 0) logged('failed', 'interrupted');
      return count;
    },

    async sweep() {
      starts.sweep();
      replanStarts.sweep();
      return store.pruneAnalysisJobs(now() - retentionMs);
    },

    async idle() {
      while (working !== undefined) await working;
    },

    async stop() {
      stopping = true;
      for (const controller of running.values()) controller.abort();
      for (const controller of warming.values()) controller.abort();
      for (const finish of [...streams]) finish();
      while (working !== undefined) await working;
    },
  };
}
