// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **One turn of a model, as the analysis agent sees it** — the port between
 * the agent (`agent.ts`) and the one module that names the AI SDK
 * (`model.ts`), ADR 0046 D-8.
 *
 * The agent is written against this and a clock, never against the SDK, so
 * ADR 0037 D-2's Durable Object adapter is not foreclosed and every test of
 * the loop can script a model without a socket. One call is ONE model step:
 * the agent runs its own loop, so it — not the SDK — counts every step, tool
 * call and token against the budgets, and validates every tool call itself.
 *
 * ⚠️ **A failure is a closed enumeration** ({@link ModelFailure}). The model
 * server's own error text — which can say anything, and can echo what it was
 * sent — never crosses this port: not into a log line, a job event or a
 * response.
 */

/** A tool the model may call, as it is described to the model. */
export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  /** A JSON Schema object for the tool's arguments. */
  readonly parameters: Readonly<Record<string, unknown>>;
}

/** A tool call the model made. `input` is untrusted and unvalidated. */
export type ToolCallRequest =
  | {
      readonly callId: string;
      readonly toolName: string;
      readonly input: unknown;
      readonly invalid?: false;
    }
  /** Arguments that did not parse, or a tool the SDK could not match. */
  | { readonly callId: string; readonly toolName: string; readonly invalid: true };

/** What a tool answered, as the model is shown it. */
export interface ToolResultText {
  readonly callId: string;
  readonly toolName: string;
  readonly text: string;
}

/** One message of the conversation the agent keeps. */
export type AgentMessage =
  | { readonly role: 'user'; readonly text: string }
  | {
      readonly role: 'assistant';
      readonly text: string;
      readonly calls: readonly ToolCallRequest[];
    }
  | { readonly role: 'tool'; readonly results: readonly ToolResultText[] };

/** What one turn is asked. */
export interface ModelTurnRequest {
  readonly system: string;
  readonly messages: readonly AgentMessage[];
  readonly tools: readonly ToolSpec[];
  readonly maxOutputTokens: number;
  /** The sampling temperature, when the template sets one (#2840); the model's own default otherwise. */
  readonly temperature?: number;
  /**
   * `'off'` asks a model on the rider's own box not to reason before it
   * answers (#2840): Ollama's `reasoning_effort: "none"` on its `/v1`
   * address. A hosted connection sends nothing for it: a service's own
   * spelling of "do not reason" is its own, and none is assumed.
   */
  readonly thinking?: 'off';
  /**
   * The JSON Schema the answer is held to (#2841), on a model on the rider's
   * own box: Ollama's structured output admits nothing else. A grammar held
   * answer cannot also be a native tool call (measured on Ollama 0.40.16: with
   * a schema set, a model told to call a tool answered the schema instead), so
   * the local connection lets the model call any of `tools` that takes no
   * argument by answering `{"look":"<its name>"}`, and hands that back as the
   * tool call it is. A hosted connection sends nothing for it, and offers
   * `tools` as tools: whether a service holds an answer to a schema is its own.
   * The agent reads the answer again either way.
   */
  readonly answerSchema?: Readonly<Record<string, unknown>>;
  /** How long this turn may take before it is given up as `timed-out`. */
  readonly timeoutMilliseconds: number;
  /** The job's signal: an abort here aborts the request on the wire. */
  readonly signal: AbortSignal;
}

/** Why a turn gave no reply. Closed: nothing else ever crosses the port. */
export type ModelFailure =
  /** The configured name resolved outside the local ranges (ADR 0040 D-6). */
  | 'not-local'
  /** The configured name resolved to nothing. */
  | 'unresolved'
  /** No answer: refused, reset, or the connection failed. */
  | 'unreachable'
  /** The turn took longer than it was given. */
  | 'timed-out'
  /** The job's signal aborted the turn. */
  | 'aborted'
  /** The server said this model cannot take tools (#1092 Q5: say so and stop). */
  | 'model-without-tools'
  /**
   * The service answered 402 on the PROJECT's shared key (#4002): it has no
   * credit left, and ran nothing. Never said of a rider's own key or of a
   * local model, whose 402 is `refused` as any other 4xx.
   */
  | 'no-credit'
  /** Any other 4xx. */
  | 'refused'
  /** Any 5xx. */
  | 'server-error'
  /** A reply that is not a chat completion this agent can read. */
  | 'malformed';

/** Why a reply ended. `length` is a reply cut off by its token bound. */
export type TurnFinish = 'stop' | 'tool-calls' | 'length' | 'other';

export type ModelTurn =
  | {
      readonly ok: true;
      readonly text: string;
      readonly calls: readonly ToolCallRequest[];
      readonly finish: TurnFinish;
      /** What the server reported, when it did. `outputTokens` includes any reasoning. */
      readonly usage: { readonly inputTokens?: number; readonly outputTokens?: number };
      /**
       * Present when the model reasoned before it answered (#1268): the server
       * reported reasoning tokens, or sent reasoning beside the answer. `tokens`
       * is the count where it gave one. ⚠️ **Never the reasoning itself**: it is
       * model text no screen has read, and it stops at `model.ts`.
       */
      readonly reasoning?: { readonly tokens?: number };
    }
  | {
      readonly ok: false;
      readonly failure: ModelFailure;
      /** Said only where the request certainly never left the instance (#5167). */
      readonly sent?: false;
      /**
       * Said of a hosted call the service did no work for (#5167): refused with
       * 401, 402, 403 or 429, or never reached (`model.ts` §`didNoWork`). Every
       * other failure may have been billed.
       */
      readonly unbilled?: true;
    };

/** What a service can have billed for one turn (#5167). */
export type TurnBill =
  /** Nothing: never sent, or refused with no work done. */
  | 'nothing'
  /** Sent, and no figure for it: a timeout, a dropped connection, an error, or an answer that gave none. */
  | 'not-said'
  | { readonly tokensIn: number; readonly tokensOut: number };

/**
 * What `turn` can have been billed. ⚠️ **A figure of nought is no figure**: the
 * SDK reads a usage object with a missing count as 0, and every request holds
 * a system prompt and every billed answer a token.
 */
export function turnBill(turn: ModelTurn): TurnBill {
  if (!turn.ok) {
    return turn.failure === 'no-credit' || turn.sent === false || turn.unbilled === true
      ? 'nothing'
      : 'not-said';
  }
  const { inputTokens, outputTokens } = turn.usage;
  return isCounted(inputTokens) && isCounted(outputTokens)
    ? { tokensIn: inputTokens, tokensOut: outputTokens }
    : 'not-said';
}

const isCounted = (tokens: number | undefined): tokens is number =>
  tokens !== undefined && Number.isSafeInteger(tokens) && tokens >= 1;

/** Whether what a run may have been billed has reached `wall`, on a connection its reservation pays for. */
export function reachedReservation(
  model: Pick<ModelConnection, 'metered'>,
  bill: Pick<RunBill, 'most'>,
  wall: number,
): boolean {
  if (model.metered !== true) return false;
  const { tokensIn, tokensOut } = bill.most();
  return tokensIn + tokensOut >= wall;
}

/** Tokens read and written. */
export interface TokenCount {
  readonly tokensIn: number;
  readonly tokensOut: number;
}

/** The most a run of several turns can have been billed (#5167). */
export interface RunBill {
  /**
   * Count a turn BEFORE it is sent, at the most it can read and write; the
   * function answered replaces that with what the turn's own answer says. A
   * turn that never answers, or throws, so keeps the most.
   */
  readonly sending: (
    request: Pick<ModelTurnRequest, 'system' | 'messages' | 'tools' | 'maxOutputTokens'>,
  ) => (turn: ModelTurn) => void;
  /** Every turn so far: at its own figures where it gave them, at the most it can have been where not. */
  readonly most: () => TokenCount;
  /** Whether some turn gave no figure, so that {@link most} is an estimate. */
  readonly estimated: () => boolean;
}

/**
 * ⚠️ **The most a turn can read is its UTF-8 bytes**, not `agent.ts`
 * §`estimatedTokens`, which counts three characters a token and is under the
 * truth for text dense with figures or in another script. A token is at least
 * one byte of text, and the JSON the bytes are counted over is longer than the
 * text by more than a chat template adds.
 */
export function createRunBill(): RunBill {
  let tokensIn = 0;
  let tokensOut = 0;
  let notSaid = 0;
  return {
    sending(request) {
      const read = new TextEncoder().encode(
        JSON.stringify([request.system, request.messages, request.tools]),
      ).length;
      const written = request.maxOutputTokens;
      tokensIn += read;
      tokensOut += written;
      notSaid += 1;
      return (turn) => {
        const bill = turnBill(turn);
        if (bill === 'not-said') return;
        notSaid -= 1;
        tokensIn += (bill === 'nothing' ? 0 : bill.tokensIn) - read;
        tokensOut += (bill === 'nothing' ? 0 : bill.tokensOut) - written;
      };
    },
    most: () => ({ tokensIn, tokensOut }),
    estimated: () => notSaid > 0,
  };
}

/**
 * The most a rider or an operator may say a model needs to reason in one turn
 * (#1268). With the answer's own 1 024 it is a turn of 17 408 tokens, still
 * inside ADR 0046 D-7's 40 000 for one such turn; the agent checks the budget
 * before every turn, so a larger allowance reaches `out-of-tokens` sooner and
 * never spends past it.
 */
export const MAXIMUM_REASONING_TOKENS = 16_384;

/** Whether `value` is a whole number of tokens from 1 to {@link MAXIMUM_REASONING_TOKENS}. */
export function isReasoningTokens(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAXIMUM_REASONING_TOKENS
  );
}

/**
 * How a turn whose answer is a choice from closed lists is sampled (#2841,
 * the re-plan): at **0.2**, low because the answer is a pick and not prose,
 * and not nought, so a run asked again is not bound to the same pick; and,
 * on a model on the rider's own box, with no reasoning first. Here and not in
 * the re-plan's modules, which name no environment figure (spike 0022 R4,
 * `replan-input.test.ts`), and a sampling setting shares a word with one.
 *
 * ## Provenance — ⚠️ the author's figure; #2841's measurement ran at it and
 * at no other
 */
export const CLOSED_LIST_TURN = { temperature: 0.2, thinking: 'off' } as const;

/** A model, one turn at a time. */
export interface ModelConnection {
  /**
   * The job's reservation pays for this connection (#3513): a run stops once
   * what it may have been billed reaches its token wall, which is what was
   * reserved (#5167). So a service that leaves its figures out is recorded
   * above a job's reservation by one call at most. Absent: nothing is
   * reserved, and a run is held to its own count alone.
   */
  readonly metered?: true;
  /**
   * What a turn may spend reasoning, beside the answer's own bound, when the
   * rider (for their hosted key) or the operator (for the local model) said
   * this model reasons (#1268). Absent: the agent finds out from the reply.
   */
  readonly reasoningTokens?: number;
  /**
   * How many tokens the model reads at once — the context its server loads it
   * with — when the operator said (#2840). The agent stops a run before a
   * turn would pass it, because Ollama cuts the oldest text without saying
   * so. Absent: not known, and not checked.
   */
  readonly contextTokens?: number;
  turn(request: ModelTurnRequest): Promise<ModelTurn>;
}
