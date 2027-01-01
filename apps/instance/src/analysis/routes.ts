// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The analysis job routes (#1095, ADR 0046 D-11): start a job, read it,
 * follow its event stream, cancel it, and acknowledge its write-up. Since
 * #1243 a second route starts a job of the other type, a re-plan during the
 * ride (ADR 0048), which the same four routes read, follow, cancel and
 * acknowledge.
 *
 * Every one is `auth: 'session'` (the device-key session, #772) and
 * `reaches: 'own'`: the athlete is the session's, and no body or path names
 * one. Another athlete's job is `not_found`, the same answer as no job.
 *
 * ⚠️ **Every one is sealed-only** (ADR 0047 D-7, phase 1; #1192): job text is
 * among what never crosses Cloudflare's edge readable, so a plaintext request
 * is `sealed_required` before anything is read, on an instance that holds
 * keys. The stream is re-sealed event by event by `sealed/routes.ts`, and
 * its heartbeat comments go through as they are — they carry nothing.
 */

import { errorResponse } from '../errors.ts';
import { json, noContent, type Route, type RouteContext, type Schema } from '../route-kit.ts';
import {
  DEFAULT_ANALYSIS_STARTS,
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_REPLAN_STARTS,
  DEFAULT_REPLAN_WARMS,
  JOB_FAILURES,
} from './jobs.ts';
import { REPLAN_TEMPLATE } from './replan-template.ts';

const STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'withheld'];
const status: Schema = { type: 'string', enum: STATUSES };

/** The handler answers `unavailable` and `unauthenticated` before such a route is called without either. */
function ready(context: RouteContext) {
  const { analysis, caller } = context;
  return analysis === undefined || caller === undefined ? undefined : { analysis, caller };
}

export const ANALYSIS_ROUTES: readonly Route[] = [
  {
    method: 'POST',
    path: '/v1/analysis/jobs',
    sealed: 'only',
    operationId: 'startAnalysisJob',
    whileUnconfirmed: 'held',
    reaches: 'own',
    summary: `Queue a write-up of one ride, on a model this instance reaches (\`source\`: \`instance-local\` or \`instance-hosted\`, ADR 0046 D-9). \`input\` is the ride as \`@onyourleft/analysis\` builds it (#809): its exact shape and nothing else, no picture, at most 4 KiB. \`templateVersion\` is the agent template's. \`rideId\`, optional, is the synced id of the ride being written up — one of YOUR live synced rides, else \`validation_failed\` — and lets the history tool say how long before it each earlier ride it finds was; without it the write-up names no ride's age. \`endpoint\`, on a hosted job only and required there, is the service your device showed you beside its press, and \`validation_failed\` on \`endpoint\` unless it is the one your recorded consent names (#1796). Answers 202 at once with the job's id; the work is not done in the request. \`job_running\` while you have a job queued or running, \`rate_limited\` past ${String(DEFAULT_ANALYSIS_STARTS.limit)} starts an hour on an instance with the default limits, and \`analysis_off\` when this instance has no model at all. \`local_unavailable\` or \`hosted_unavailable\` (#2609) when its operator does not offer you that source now — the local model turned off, or not yet opened to riders other than the operator; hosted turned off — refused before any consent or key is read, and nothing is queued.`,
    identity: true,
    auth: 'session',
    analysis: true,
    accepted: true,
    request: {
      type: 'object',
      properties: {
        input: { type: 'object', description: 'A `RideAnalysisInput` (#809).' },
        templateVersion: { type: 'string' },
        source: { type: 'string', enum: ['instance-local', 'instance-hosted'] },
        rideId: { type: 'string' },
        endpoint: { type: 'string' },
      },
      required: ['input', 'templateVersion', 'source'],
      additionalProperties: false,
    },
    errors: [
      'unauthenticated',
      'account_unconfirmed',
      'validation_failed',
      'job_running',
      'rate_limited',
      'analysis_off',
      'local_unavailable',
      'hosted_unavailable',
      'unavailable',
    ],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: { jobId: { type: 'string' } },
        required: ['jobId'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const outcome = await got.analysis.start(got.caller, context.json);
      if (outcome.ok) return json(outcome.value, 202);
      return errorResponse(outcome.code, {
        ...(outcome.fields === undefined ? {} : { fields: outcome.fields }),
        ...(outcome.message === undefined ? {} : { message: outcome.message }),
      });
    },
  },
  {
    method: 'POST',
    path: '/v1/analysis/replans',
    sealed: 'only',
    operationId: 'startReplanJob',
    whileUnconfirmed: 'held',
    reaches: 'own',
    summary: `Queue a re-plan of the workout you are riding (ADR 0048), on a model this instance reaches (\`source\`: \`instance-local\`, or \`instance-hosted\` on your own key only). \`input\` is \`{ revision, summarySeq, currentBlock, goals, blocks, summaries }\`: the plan's revision and the summary's number, the block being ridden, your typed workout goals, the plan's blocks as shares of threshold power with no label, and one summary for each block ridden (seconds, heart rate, seconds in range, mean power as a share, cadence, rescues, an effort check-in). Its exact shape and nothing else, no picture, at most 8 KiB. \`templateVersion\` is \`${REPLAN_TEMPLATE.version}\`. Answers 202 at once with a job's id; read, follow, cancel and acknowledge it through the job routes. Its \`result\` event is \`{ status: "succeeded", proposal }\`, where \`proposal\` is one \`{ revision, summarySeq, move, reason }\` from the closed lists of moves and reasons, or \`null\` when the workout should stay as it is; or \`{ status: "failed", failure }\` with no proposal. It carries no text, and the instance changes nothing: your device decides whether to apply a proposal. \`job_running\` while you have a job of either kind queued or running, \`rate_limited\` past ${String(DEFAULT_REPLAN_STARTS.limit)} re-plans an hour on an instance with the default limits, and \`analysis_off\` when this instance has no model at all. \`local_unavailable\` or \`hosted_unavailable\` (#2609) when its operator does not offer you that source now, and nothing is queued: the plan stays as it is. \`hosted_unavailable\` too for \`instance-hosted\` on any key, before anything is read, on an instance whose operator refuses every hosted re-plan (#3992).`,
    identity: true,
    auth: 'session',
    analysis: true,
    accepted: true,
    request: {
      type: 'object',
      properties: {
        input: { type: 'object', description: 'A re-plan input (#1243).' },
        templateVersion: { type: 'string' },
        source: { type: 'string', enum: ['instance-local', 'instance-hosted'] },
      },
      required: ['input', 'templateVersion', 'source'],
      additionalProperties: false,
    },
    errors: [
      'unauthenticated',
      'account_unconfirmed',
      'validation_failed',
      'job_running',
      'rate_limited',
      'analysis_off',
      'local_unavailable',
      'hosted_unavailable',
      'unavailable',
    ],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: { jobId: { type: 'string' } },
        required: ['jobId'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const outcome = await got.analysis.startReplan(got.caller, context.json);
      if (outcome.ok) return json(outcome.value, 202);
      return errorResponse(outcome.code, {
        ...(outcome.fields === undefined ? {} : { fields: outcome.fields }),
        ...(outcome.message === undefined ? {} : { message: outcome.message }),
      });
    },
  },
  {
    method: 'POST',
    path: '/v1/analysis/replans/warm',
    sealed: 'only',
    operationId: 'warmReplanModel',
    whileUnconfirmed: 'held',
    reaches: 'own',
    summary: `A workout ride of yours with re-plans on is starting (#2841): load this instance's local model now, so the ride's first re-plan does not wait for it to load. \`source\` is the one your re-plans will name. Answers 202 at once, before the model is loaded; \`warming\` says one call went out — shaped as a re-plan's first, about a fixed workout nobody rode, with nothing of yours in it, its answer read by nothing. \`false\` for \`instance-hosted\`, which no instance loads. At most ${String(DEFAULT_REPLAN_WARMS.limit)} an hour (\`rate_limited\`), one at a time. \`analysis_off\`, \`local_unavailable\` and \`hosted_unavailable\` as for a re-plan (#3992 included), and nothing is sent.`,
    identity: true,
    auth: 'session',
    analysis: true,
    accepted: true,
    request: {
      type: 'object',
      properties: { source: { type: 'string', enum: ['instance-local', 'instance-hosted'] } },
      required: ['source'],
      additionalProperties: false,
    },
    errors: [
      'unauthenticated',
      'account_unconfirmed',
      'validation_failed',
      'rate_limited',
      'analysis_off',
      'local_unavailable',
      'hosted_unavailable',
      'unavailable',
    ],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: { warming: { type: 'boolean' } },
        required: ['warming'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const outcome = await got.analysis.warmReplan(got.caller, context.json);
      if (outcome.ok) return json(outcome.value, 202);
      return errorResponse(outcome.code, {
        ...(outcome.fields === undefined ? {} : { fields: outcome.fields }),
        ...(outcome.message === undefined ? {} : { message: outcome.message }),
      });
    },
  },
  {
    method: 'GET',
    path: '/v1/analysis/jobs/{jobId}',
    sealed: 'only',
    operationId: 'getAnalysisJob',
    reaches: 'own',
    summary: `Your job's status, when it was made and ended (Unix milliseconds), and — when it failed — why, one of ${JOB_FAILURES.map((each) => `\`${each}\``).join(', ')}.`,
    identity: true,
    auth: 'session',
    analysis: true,
    errors: ['unauthenticated', 'not_found', 'unavailable'],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          status,
          createdAt: { type: 'integer' },
          endedAt: { type: ['integer', 'null'] },
          failure: { type: ['string', 'null'] },
        },
        required: ['status', 'createdAt', 'endedAt', 'failure'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const view = await got.analysis.read(got.caller, context.params.jobId ?? '');
      return view === undefined ? errorResponse('not_found') : json(view);
    },
  },
  {
    method: 'GET',
    path: '/v1/analysis/jobs/{jobId}/sent',
    sealed: 'only',
    operationId: 'getAnalysisJobSent',
    reaches: 'own',
    summary:
      'What your write-up job sent a hosted service (#1741, ADR 0046 D-10): each request after masking, in order, with when it was handed to the service (Unix milliseconds). The side camera’s figures are left out of the record, which says they were sent. A job on the instance’s own model sent nothing, and answers no request. A re-plan’s job is `not_found`: its requests are not recorded.',
    identity: true,
    auth: 'session',
    analysis: true,
    errors: ['unauthenticated', 'not_found', 'unavailable'],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['instance-local', 'instance-hosted'] },
          requests: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                at: { type: 'integer' },
                system: { type: 'string' },
                messages: {
                  type: 'array',
                  items: {
                    type: 'object',
                    description:
                      'One message as it was sent, after masking: `{ role: "user", text }`, `{ role: "assistant", text, calls }` or `{ role: "tool", results }` (each result `{ callId, toolName, text }`). The model’s own words are not kept (ADR 0046 D-11): an assistant `text` is empty or a marker saying it was sent back and not kept, and each call is `{ callId, toolName }` with no arguments, its `toolName` the name of a tool offered or a marker for one the model named that was not. A `callId` is the record’s own (`call-1`, `call-2`, …), not the one the model sent.',
                  },
                },
                tools: { type: 'array', items: { type: 'string' } },
              },
              required: ['at', 'system', 'messages', 'tools'],
              additionalProperties: false,
            },
          },
        },
        required: ['source', 'requests'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const view = await got.analysis.sent(got.caller, context.params.jobId ?? '');
      return view === undefined
        ? errorResponse('not_found')
        : json({
            source: view.source,
            requests: view.requests.map(({ at, request }) => ({
              at,
              system: request.system,
              messages: request.messages,
              tools: request.tools,
            })),
          });
    },
  },
  {
    method: 'GET',
    path: '/v1/analysis/jobs/{jobId}/events',
    sealed: 'only',
    operationId: 'streamAnalysisJob',
    reaches: 'own',
    summary: `Your job's events as Server-Sent Events, every one after \`Last-Event-ID\` and then live, ending after \`result\`. A heartbeat comment at most every ${String(DEFAULT_HEARTBEAT_MS / 1000)} s on an instance with the default setting.`,
    identity: true,
    auth: 'session',
    analysis: true,
    errors: ['unauthenticated', 'not_found', 'unavailable'],
    response: {
      contentType: 'text/event-stream',
      description:
        'Each event: `id:` (1, 2, … per job), `event:` (`progress` `{ step, tool? }` — a tool by name only; `section` `{ index, text }` — screened text; `withdrawn` `{}` — every section so far is retracted; `result` `{ status, failure?, writeUp?, templateVersion?, reasons?, proposal? }` — `templateVersion` the version of the template a write-up ran under) and one `data:` line of JSON. No event carries a tool’s arguments or results. A re-plan’s stream holds `progress` and `result` only, and its `result` carries `proposal` and never text.',
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const stream = await got.analysis.events(
        got.caller,
        context.params.jobId ?? '',
        context.request.headers.get('last-event-id'),
      );
      return stream ?? errorResponse('not_found');
    },
  },
  {
    method: 'POST',
    path: '/v1/analysis/jobs/{jobId}/cancel',
    sealed: 'only',
    operationId: 'cancelAnalysisJob',
    whileUnconfirmed: 'open',
    reaches: 'own',
    summary:
      'Cancel your job: it ends `cancelled` at once and its engine is stopped at its next step; nothing it says afterwards is kept. 202 with the status afterwards — a job that had already ended keeps its own.',
    identity: true,
    auth: 'session',
    analysis: true,
    accepted: true,
    errors: ['unauthenticated', 'not_found', 'unavailable'],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: { status },
        required: ['status'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const after = await got.analysis.cancel(got.caller, context.params.jobId ?? '');
      return after === undefined ? errorResponse('not_found') : json({ status: after }, 202);
    },
  },
  {
    method: 'POST',
    path: '/v1/analysis/jobs/{jobId}/ack',
    sealed: 'only',
    operationId: 'acknowledgeAnalysisJob',
    whileUnconfirmed: 'open',
    reaches: 'own',
    summary:
      'Your device has saved the write-up: the instance deletes the job’s events and keeps the write-up (ADR 0046 D-12), beside the job row. `job_running` for a job that has not ended.',
    identity: true,
    auth: 'session',
    analysis: true,
    errors: ['unauthenticated', 'not_found', 'job_running', 'unavailable'],
    response: { contentType: 'none' },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const answer = await got.analysis.acknowledge(got.caller, context.params.jobId ?? '');
      return answer === 'acknowledged' ? noContent() : errorResponse(answer);
    },
  },
];
