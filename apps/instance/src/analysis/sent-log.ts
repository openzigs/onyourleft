// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a hosted write-up sent, kept with its job** — #1741, ADR 0046 D-10
 * ("a log of what was actually sent after it") and D-12.
 *
 * ## Read through the masking's own path
 *
 * A record is made in `hosted.ts` §`maskedConnection`, from the very request
 * object that connection hands the hosted service, after every message of it
 * was masked — never rebuilt from the job's input, which would show what the
 * instance MEANT to send and not what it sent. It is written BEFORE the
 * request goes: a request that could not be recorded is not sent, so the log
 * cannot miss one that left.
 *
 * ## What a record holds
 *
 * The system prompt, every message — the ride's figures, each tool result the
 * model was shown, the model's own earlier tool calls by the tool's name
 * alone (the words of its replies and the arguments of its calls are not kept:
 * {@link MODEL_TEXT_NOT_KEPT}), each rewrite instruction — and the names of the tools it
 * was offered (their descriptions are this app's own constants). Never the
 * key, the address or anything the service answered: what came back is not
 * what was sent, and an unscreened model reply is never kept (D-11).
 *
 * ## Except the side camera's figures (ADR 0046 Q2)
 *
 * The owner ruled that the stored log *"records only that one was sent"*: the
 * line of the first message that carries the pose summary's numbers
 * (`@onyourleft/analysis` §`SIDE_CAMERA_FIGURES_LEAD`) is kept as its lead and
 * {@link SIDE_CAMERA_FIGURES_NOT_KEPT}, and nothing more of it.
 *
 * ## Only a write-up
 *
 * The engine hands a recorder to a write-up job alone (`engine.ts`
 * §`agentEngine`). The test question carries nothing of the rider's, and the
 * AI pacer and bots, and a re-plan, keep their own rules in the privacy policy.
 */

import { maskForHosted, SIDE_CAMERA_FIGURES_LEAD, type MaskingGuard } from '@onyourleft/analysis';

import type { ModelTurnRequest } from './model-turn.ts';

/**
 * One message as it is recorded. A tool call keeps its tool's name and no
 * arguments: they are the model's own words, which the screen has not seen.
 */
export type SentMessage =
  | { readonly role: 'user'; readonly text: string }
  | {
      readonly role: 'assistant';
      readonly text: string;
      readonly calls: readonly { readonly callId: string; readonly toolName: string }[];
    }
  | {
      readonly role: 'tool';
      readonly results: readonly {
        readonly callId: string;
        readonly toolName: string;
        readonly text: string;
      }[];
    };

/** One request as it is recorded: what the hosted service was handed. */
export interface SentRequest {
  readonly system: string;
  readonly messages: readonly SentMessage[];
  /** The tools it was offered, by name. */
  readonly tools: readonly string[];
}

/**
 * What stands in a record for the model's own words (ADR 0046 D-11, D-12): a
 * reply the screen withheld is sent back to the model to be rewritten, and
 * its text is never kept, so any assistant text is recorded as this.
 */
export const MODEL_TEXT_NOT_KEPT = '(sent back to the model; not kept in this record)';

/**
 * What stands in a record for the name of a tool the model called that was not
 * one of those offered, and so is the model's own text (ADR 0046 D-11).
 */
export const TOOL_NAME_NOT_KEPT = '(not a tool offered; not kept in this record)';

/** What stands in a record for the side camera's figures (ADR 0046 Q2). */
export const SIDE_CAMERA_FIGURES_NOT_KEPT = '(sent; not kept in this record)';

/**
 * `text` with the side camera's figures line, where there is one, kept as its
 * lead only. The request is masked by then, and masking changes the app's own
 * lead when the rider lists a word in it, so the lead is looked for as it
 * stands and as it reads once masked under `guard`.
 */
function withoutPoseFigures(text: string, guard?: MaskingGuard): string {
  const leads = [SIDE_CAMERA_FIGURES_LEAD];
  if (guard !== undefined) leads.push(maskForHosted(SIDE_CAMERA_FIGURES_LEAD, guard));
  return text
    .split('\n')
    .map((line) => {
      const lead = leads.find((each) => line.startsWith(each));
      return lead === undefined ? line : `${lead}${SIDE_CAMERA_FIGURES_NOT_KEPT}`;
    })
    .join('\n');
}

/**
 * The record of `request`, which is the request the service is handed. What
 * the model wrote is not kept (ADR 0046 D-11: no unscreened text is shown): its
 * words, its call ids and its calls' arguments go, and a call keeps the name of
 * a tool only when that is one of the tools offered.
 */
export function sentRequestOf(request: ModelTurnRequest, guard?: MaskingGuard): SentRequest {
  const offered = new Set(request.tools.map((tool) => tool.name));
  const nameOf = (toolName: string): string =>
    offered.has(toolName) ? toolName : TOOL_NAME_NOT_KEPT;
  const ids = new Map<string, string>();
  const idOf = (callId: string): string => {
    let kept = ids.get(callId);
    if (kept === undefined) {
      kept = `call-${String(ids.size + 1)}`;
      ids.set(callId, kept);
    }
    return kept;
  };
  return {
    system: request.system,
    messages: request.messages.map((message): SentMessage => {
      switch (message.role) {
        case 'user':
          return { role: 'user', text: withoutPoseFigures(message.text, guard) };
        case 'assistant':
          return {
            role: 'assistant',
            text: message.text === '' ? '' : MODEL_TEXT_NOT_KEPT,
            calls: message.calls.map((call) => ({
              callId: idOf(call.callId),
              toolName: nameOf(call.toolName),
            })),
          };
        case 'tool':
          return {
            role: 'tool',
            results: message.results.map((result) => ({
              callId: idOf(result.callId),
              toolName: nameOf(result.toolName),
              text: result.text,
            })),
          };
      }
    }),
    tools: request.tools.map((tool) => tool.name),
  };
}

/**
 * Records one request before it is sent: `true` once it is kept, `false` when
 * it was not (the job is no longer running), and then nothing is sent.
 */
export type SentRecorder = (request: SentRequest) => Promise<boolean>;

/** The one write the recorder needs. `SqlStore` satisfies it. */
export interface SentLogWrites {
  appendAnalysisSent(
    athleteId: string,
    jobId: string,
    body: string,
    at: number,
  ): Promise<number | undefined>;
}

/** A recorder for `athleteId`'s job `jobId`, writing to `store` at `now()`. */
export function sentRecorder(
  store: SentLogWrites,
  athleteId: string,
  jobId: string,
  now: () => number,
): SentRecorder {
  return async (request) =>
    (await store.appendAnalysisSent(athleteId, jobId, JSON.stringify(request), now())) !==
    undefined;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A kept record read back, or `undefined` for one that is not a {@link SentRequest}. */
export function parseSentRequest(body: string): SentRequest | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (
    !isObject(parsed) ||
    typeof parsed.system !== 'string' ||
    !Array.isArray(parsed.messages) ||
    !Array.isArray(parsed.tools) ||
    !parsed.tools.every((name) => typeof name === 'string')
  ) {
    return undefined;
  }
  return parsed as unknown as SentRequest;
}
