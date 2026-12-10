// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A write-up job on the rider's instance, as the wire carries it** —
 * [#1102](https://github.com/openzigs/onyourleft/issues/1102),
 * [ADR 0046](../../../../docs/adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md)
 * D-6 and D-11, over #1095's routes.
 *
 * What a job request carries ({@link analysisJobRequest}), the four calls on a
 * job — start, follow its event stream, cancel, acknowledge — and the reading
 * of each event. Nothing here decides anything about a write-up: the
 * controller (`instance-analysis.ts`) screens and saves.
 *
 * ## No network primitive here
 *
 * Every call goes through a {@link JobChannel}, which production fills with
 * `instance/instance-transport.ts` §`sealedInstance` — the ONE module the
 * client reaches an instance through (#777, ADR 0036 D-3 (a)), and the one
 * `privacy/no-network.test.ts` admits. The event stream is read there, with
 * `fetch` and a `ReadableStream` body, never an `EventSource`; each event is
 * sealed to this device (ADR 0047). This module names neither.
 *
 * ## What leaves: the request, and nothing else
 *
 * {@link analysisJobRequest} is the ONE builder of a start's body: the ride's
 * input as `@onyourleft/analysis` §`rideAnalysisInput` built it (#809 — no
 * coordinate, no absolute altitude, no date, no name, no id), the template
 * version and the source — and, since #1229, the ride's own id when the ride
 * is already synced with this instance, which the instance then holds anyway,
 * so its history tool can date the rider's other rides against this one; and,
 * since #1796, on a hosted job, the origin of the service the press named,
 * which the instance holds already (the rider's consent names it) and refuses
 * the job unless it still does. No other key. It is a `departing` boundary (`privacy/boundaries.test.ts`), and
 * `camera/no-picture-reachable.test.ts` walks this module and holds the body
 * to carrying no picture.
 *
 * ## What arrives is untrusted
 *
 * A `section`'s text and a `result`'s write-up are a model's words that the
 * instance screened. This module reads them as plain strings and hands them
 * on unscreened — the device screens them again before a word renders or is
 * kept (ADR 0046 D-3, D-11).
 */

import type { RideAnalysisInput } from '@onyourleft/analysis';

import type { HeldSealedSession } from '../instance/instance-port';
import type {
  SealedCallOptions,
  SealedInstanceAnswer,
  SealedStreamOptions,
  SealedStreamResult,
} from '../instance/instance-transport';

/** Where the instance runs the job (#1095, ADR 0046 D-9). */
export type InstanceJobSource = 'instance-local' | 'instance-hosted';

/** A start's body: exactly these keys (`apps/instance` §`analysis/jobs.ts` §`start`). */
export interface AnalysisJobRequest {
  readonly input: RideAnalysisInput;
  readonly templateVersion: string;
  readonly source: InstanceJobSource;
  /**
   * The ride's own id — only for a ride this device has synced with the
   * instance (#1229), which refuses any other as `validation_failed`.
   */
  readonly rideId?: string;
  /**
   * On a hosted job only: the origin of the service the press named (#1796).
   * The instance refuses the job unless the rider's recorded consent names
   * it, so a key replaced on another device sends this ride nowhere this
   * page did not say.
   */
  readonly endpoint?: string;
}

/**
 * The ONE builder of a job request — see the file comment. A new key is a
 * change here, and the instance refuses any key it does not name.
 */
export function analysisJobRequest(
  input: RideAnalysisInput,
  templateVersion: string,
  source: InstanceJobSource,
  syncedRideId?: string,
  hostedEndpoint?: string,
): AnalysisJobRequest {
  return {
    input,
    templateVersion,
    source,
    ...(syncedRideId === undefined ? {} : { rideId: syncedRideId }),
    ...(source === 'instance-hosted' && hostedEndpoint !== undefined
      ? { endpoint: hostedEndpoint }
      : {}),
  };
}

/** What a job's calls go through: a sealed instance and its session, in production. */
export interface JobChannel {
  call(
    method: 'GET' | 'POST',
    path: string,
    options: SealedCallOptions,
  ): Promise<Pick<SealedInstanceAnswer, 'status' | 'body'>>;
  stream(path: string, options: SealedStreamOptions): Promise<SealedStreamResult>;
}

/** The session a job runs under, or why there is none now — with the sentence to show. */
export type JobSession =
  | { readonly kind: 'open'; readonly channel: JobChannel; readonly token: string }
  | {
      readonly kind: 'closed';
      readonly text: string;
      /**
       * Nobody answered as the session was opened (#2104): a fact that may
       * pass, where every other closed session is one that will not.
       */
      readonly unreachable?: true;
    };

/**
 * The sealed session this device holds (`instance-port.ts` §`heldSealedSession`)
 * as a job runs under it: the sealed instance and its token, or the sentence
 * that says why there is none now — no sign-in, a copy of the app loaded from
 * a website (ADR 0047 D-11), keys that do not verify.
 */
export function jobSessionOf(held: HeldSealedSession): JobSession {
  return held.kind === 'open'
    ? { kind: 'open', channel: held.sealed, token: held.token }
    : {
        kind: 'closed',
        text: held.text,
        ...(held.why === 'unreachable' ? { unreachable: true } : {}),
      };
}

/** One event of a job's stream, read. Text in it is the instance's and is not yet screened here. */
export type JobEvent =
  | { readonly kind: 'progress'; readonly step: number }
  | { readonly kind: 'section'; readonly index: number; readonly text: string }
  | { readonly kind: 'withdrawn' }
  | {
      readonly kind: 'result';
      readonly status: 'succeeded' | 'failed' | 'cancelled' | 'withheld';
      readonly failure?: string;
      readonly writeUp?: string;
      /**
       * The version of the template the instance ran (#2932), which the saved
       * write-up records; absent from an instance older than #2932.
       */
      readonly templateVersion?: string;
    };

const RESULT_STATUSES = ['succeeded', 'failed', 'cancelled', 'withheld'] as const;

/** A job id the instance writes: a path segment and nothing else. */
const JOB_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * A template version the instance names: what the store keeps of one
 * (`@onyourleft/store` §`rideWriteUpProblem`). Anything else is read as none.
 */
const TEMPLATE_VERSION = /^[A-Za-z0-9._-]{1,64}$/;

/** A failure code the instance names: a short identifier. Anything else is read as no code. */
const CODE = /^[a-z][a-z0-9_-]{0,63}$/;

function record(data: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const parsed = JSON.parse(data) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A whole number from one upward, or `undefined`. */
function counted(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;
}

/**
 * One stream event, read; `undefined` for one this build does not know or
 * cannot read, which the caller skips. A tool's name, when progress carries
 * one, is dropped: the page says the step and nothing about it.
 */
export function readJobEvent(kind: string, data: string): JobEvent | undefined {
  const body = record(data);
  if (body === undefined) return undefined;
  switch (kind) {
    case 'progress': {
      const step = counted(body.step);
      return step === undefined ? undefined : { kind: 'progress', step };
    }
    case 'section': {
      const index = counted(body.index);
      return index === undefined || typeof body.text !== 'string'
        ? undefined
        : { kind: 'section', index, text: body.text };
    }
    case 'withdrawn':
      return { kind: 'withdrawn' };
    case 'result': {
      const status = RESULT_STATUSES.find((each) => each === body.status);
      if (status === undefined) return undefined;
      return {
        kind: 'result',
        status,
        ...(typeof body.failure === 'string' && CODE.test(body.failure)
          ? { failure: body.failure }
          : {}),
        ...(typeof body.writeUp === 'string' ? { writeUp: body.writeUp } : {}),
        ...(typeof body.templateVersion === 'string' && TEMPLATE_VERSION.test(body.templateVersion)
          ? { templateVersion: body.templateVersion }
          : {}),
      };
    }
    default:
      return undefined;
  }
}

/** The error code of a refusal, when it names one this module can read. */
function codeOf(body: unknown): string | undefined {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'string' && CODE.test(code) ? code : undefined;
}

/** How a start went. */
export type StartedJob =
  | { readonly kind: 'started'; readonly jobId: string }
  /**
   * The instance refused; `code` is its error code, when it named one, and
   * `rideRefused` that the refusal named the ride id (#1229) — a ride the
   * instance no longer holds, though this device's sync base says it was
   * synced.
   */
  | {
      readonly kind: 'refused';
      readonly code?: string;
      readonly rideRefused?: true;
      /**
       * The refusal named the service (#1796): the rider's consent on the
       * instance now names another than the one this device showed. Only the
       * instance's own words for that ({@link NOT_THE_SERVICE}); any other
       * refusal of `endpoint` is an ordinary `validation_failed`.
       */
      readonly serviceMoved?: true;
      /**
       * The instance does not know the `endpoint` field at all (#1796): one
       * older than #1796 refuses every key it does not know with these exact
       * words. Such an instance makes no check of the service, and the start
       * may be sent again without the field, as an app before #1796 sent it.
       * An instance that knows the field never answers this of `endpoint`, so
       * a refusal of the service itself is never sent again.
       */
      readonly endpointUnknown?: true;
    }
  /** No answer: nothing is known to have been queued. */
  | { readonly kind: 'unreachable' };

/** `POST /v1/analysis/jobs`. Settles; never rejects. */
export async function startJob(
  session: Extract<JobSession, { kind: 'open' }>,
  request: AnalysisJobRequest,
): Promise<StartedJob> {
  let answer: Pick<SealedInstanceAnswer, 'status' | 'body'>;
  try {
    answer = await session.channel.call('POST', '/v1/analysis/jobs', {
      token: session.token,
      body: { ...request },
    });
  } catch {
    return { kind: 'unreachable' };
  }
  const jobId = (answer.body as { jobId?: unknown } | null)?.jobId;
  if (answer.status === 202 && typeof jobId === 'string' && JOB_ID.test(jobId)) {
    return { kind: 'started', jobId };
  }
  const code = codeOf(answer.body);
  return {
    kind: 'refused',
    ...(code === undefined ? {} : { code }),
    ...(refusesField(answer.body, 'rideId') ? { rideRefused: true } : {}),
    ...(refusesField(answer.body, 'endpoint', NOT_THE_SERVICE) ? { serviceMoved: true } : {}),
    ...(refusesField(answer.body, 'endpoint', NOT_A_FIELD) ? { endpointUnknown: true } : {}),
  };
}

/**
 * `apps/instance` §`jobs.ts` §`NOT_THE_SERVICE`'s problem: the rider's
 * recorded consent names another service than the start's `endpoint` (#1796).
 */
const NOT_THE_SERVICE = 'must be the service your recorded consent names';

/**
 * `apps/instance` §`jobs.ts`'s problem for a body key it does not know — what
 * an instance older than #1796 answers of `endpoint`.
 */
const NOT_A_FIELD = 'is not a field of a job';

/**
 * Whether a `validation_failed` refusal names `field` among its fields: the
 * ride id (#1229), the service (#1796) — with exactly `problem`, when given.
 */
function refusesField(body: unknown, field: 'rideId' | 'endpoint', problem?: string): boolean {
  const error = (body as { error?: { code?: unknown; fields?: unknown } } | null)?.error;
  return (
    error?.code === 'validation_failed' &&
    Array.isArray(error.fields) &&
    error.fields.some((each) => {
      const named = each as { field?: unknown; problem?: unknown } | null;
      return named?.field === field && (problem === undefined || named.problem === problem);
    })
  );
}

/** How following a job's stream ended. */
export type Followed =
  /** The `result` event arrived, and was handed on. */
  | { readonly kind: 'ended' }
  /** The stream dropped before its result: resume after `lastEventId`. */
  | { readonly kind: 'cut'; readonly lastEventId?: string }
  /** The instance has no such job of this rider's (`not_found`): it expired or was never theirs. */
  | { readonly kind: 'gone' }
  /** The instance refused to stream it for another reason — a session it no longer accepts. */
  | { readonly kind: 'refused' };

/**
 * `GET /v1/analysis/jobs/{jobId}/events`, after `lastEventId` when there is
 * one (`Last-Event-ID`, inside the seal). Each event is read and handed to
 * `onEvent` in order; an event this build cannot read is skipped, its id
 * still counted, so a resume never asks for it again. Settles; never rejects.
 */
export async function followJob(
  session: Extract<JobSession, { kind: 'open' }>,
  jobId: string,
  lastEventId: string | undefined,
  onEvent: (id: string, event: JobEvent) => void,
  signal: AbortSignal,
): Promise<Followed> {
  if (!JOB_ID.test(jobId)) return { kind: 'gone' };
  let sawResult = false;
  let seen = lastEventId;
  let streamed: SealedStreamResult;
  try {
    streamed = await session.channel.stream(`/v1/analysis/jobs/${jobId}/events`, {
      token: session.token,
      signal,
      ...(lastEventId === undefined ? {} : { lastEventId }),
      onEvent: ({ id, kind, data }) => {
        if (sawResult) return;
        seen = id;
        const event = readJobEvent(kind, data);
        if (event === undefined) return;
        if (event.kind === 'result') sawResult = true;
        onEvent(id, event);
      },
    });
  } catch {
    if (sawResult) return { kind: 'ended' };
    return seen === undefined ? { kind: 'cut' } : { kind: 'cut', lastEventId: seen };
  }
  if (sawResult) return { kind: 'ended' };
  // A 5xx is the instance being unwell for now, and worth another try.
  if (streamed.refused !== undefined && streamed.refused.status < 500) {
    return streamed.refused.status === 404 ? { kind: 'gone' } : { kind: 'refused' };
  }
  return seen === undefined ? { kind: 'cut' } : { kind: 'cut', lastEventId: seen };
}

/** `POST /v1/analysis/jobs/{jobId}/cancel`. Whether the instance took it. Never rejects. */
export async function cancelJob(
  session: Extract<JobSession, { kind: 'open' }>,
  jobId: string,
): Promise<boolean> {
  if (!JOB_ID.test(jobId)) return false;
  try {
    const answer = await session.channel.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, {
      token: session.token,
    });
    return answer.status === 202;
  } catch {
    return false;
  }
}

/**
 * `POST /v1/analysis/jobs/{jobId}/ack`: this device has saved the write-up,
 * so the instance may drop the job's events (ADR 0046 D-12). Whether it took
 * it; a failure costs nothing but the events' keep, which the instance's own
 * retention ends. Never rejects.
 */
export async function acknowledgeJob(
  session: Extract<JobSession, { kind: 'open' }>,
  jobId: string,
): Promise<boolean> {
  if (!JOB_ID.test(jobId)) return false;
  try {
    const answer = await session.channel.call('POST', `/v1/analysis/jobs/${jobId}/ack`, {
      token: session.token,
    });
    return answer.status === 204;
  } catch {
    return false;
  }
}

/** One part of a request a job sent (#1741), as the page shows it: who it is from, and plain text. */
export interface SentPart {
  /** The instructions the app gives the model, a message of the rider's ride, the model's own, or a tool's answer. */
  readonly from: 'instructions' | 'ride' | 'model' | 'tool';
  /** For a tool's answer, or the model's call of one: the tool's name. */
  readonly tool?: string;
  readonly text: string;
}

/** One request a job sent a hosted service, in order. */
export interface SentRequestView {
  /** Unix milliseconds, by the instance's clock. */
  readonly at: number;
  readonly parts: readonly SentPart[];
}

/** What `GET /v1/analysis/jobs/{jobId}/sent` answered. */
export type SentRecord =
  | {
      readonly kind: 'record';
      readonly source: InstanceJobSource;
      /** Empty when nothing was sent to a hosted service. */
      readonly requests: readonly SentRequestView[];
    }
  /** The instance keeps no such job of this rider's: deleted, erased, or never theirs. */
  | { readonly kind: 'gone' }
  /** No answer, or one this device cannot read. */
  | { readonly kind: 'unreadable' };

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** One recorded message's parts. A part that is not plain text is left out, never shown raw. */
function partsOf(message: unknown): SentPart[] {
  if (typeof message !== 'object' || message === null) return [];
  const each = message as Record<string, unknown>;
  switch (each.role) {
    case 'user': {
      const said = text(each.text);
      return said === undefined ? [] : [{ from: 'ride', text: said }];
    }
    case 'assistant': {
      const said = text(each.text);
      const calls = Array.isArray(each.calls) ? (each.calls as unknown[]) : [];
      return [
        ...(said === undefined || said === '' ? [] : [{ from: 'model' as const, text: said }]),
        ...calls.flatMap((call): SentPart[] => {
          const named =
            typeof call === 'object' && call !== null ? (call as Record<string, unknown>) : {};
          const tool = text(named.toolName);
          if (tool === undefined) return [];
          let input = '';
          try {
            input = named.input === undefined ? '' : JSON.stringify(named.input);
          } catch {
            input = '';
          }
          return [{ from: 'model', tool, text: input }];
        }),
      ];
    }
    case 'tool': {
      const results = Array.isArray(each.results) ? (each.results as unknown[]) : [];
      return results.flatMap((result): SentPart[] => {
        const named =
          typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : {};
        const tool = text(named.toolName);
        const said = text(named.text);
        return tool === undefined || said === undefined ? [] : [{ from: 'tool', tool, text: said }];
      });
    }
    default:
      return [];
  }
}

/**
 * `GET /v1/analysis/jobs/{jobId}/sent` (#1741): what the rider's job sent a
 * hosted service, read over the sealed channel. Settles; never rejects.
 */
export async function readSentRecord(
  session: Extract<JobSession, { kind: 'open' }>,
  jobId: string,
): Promise<SentRecord> {
  if (!JOB_ID.test(jobId)) return { kind: 'gone' };
  let answer: Pick<SealedInstanceAnswer, 'status' | 'body'>;
  try {
    answer = await session.channel.call('GET', `/v1/analysis/jobs/${jobId}/sent`, {
      token: session.token,
    });
  } catch {
    return { kind: 'unreadable' };
  }
  if (answer.status === 404) return { kind: 'gone' };
  const body = answer.body as { source?: unknown; requests?: unknown } | null;
  if (
    answer.status !== 200 ||
    (body?.source !== 'instance-local' && body?.source !== 'instance-hosted') ||
    !Array.isArray(body.requests)
  ) {
    return { kind: 'unreadable' };
  }
  const requests = (body.requests as unknown[]).flatMap((request): SentRequestView[] => {
    if (typeof request !== 'object' || request === null) return [];
    const each = request as Record<string, unknown>;
    const system = text(each.system);
    if (typeof each.at !== 'number' || system === undefined || !Array.isArray(each.messages)) {
      return [];
    }
    return [
      {
        at: each.at,
        parts: [
          { from: 'instructions', text: system },
          ...(each.messages as unknown[]).flatMap(partsOf),
        ],
      },
    ];
  });
  return { kind: 'record', source: body.source, requests };
}
