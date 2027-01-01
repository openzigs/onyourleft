// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The one module that names the AI SDK** — #1096, ADR 0046 D-8.
 *
 * `ai` and `@ai-sdk/openai-compatible` are imported HERE and nowhere else in
 * the repository (`eslint.config.js` §`AI_SDK_IMPORT_PATTERNS`; its own test is
 * the one other file allowed, because the guard below can only be tested by
 * calling the SDK). It implements `model-turn.ts`'s {@link ModelConnection}
 * for an OpenAI-compatible server on the box — Ollama — at a local address,
 * and (#1097, {@link createHostedModel}) for the hosted service the instance
 * holds a key for, at an `https:` address and no other host.
 *
 * ## What every turn does, and why
 *
 * - **The gateway is unreachable** (#1092 comment ruling 2). A bare string
 *   model id resolves through the SDK's global default provider, which is the
 *   Vercel AI Gateway, a vendor default ADR 0031 D-4 forbids. So at this
 *   module's load the global default is set to {@link GATEWAY_REFUSED}, a
 *   provider that THROWS, and every call here passes a provider instance.
 *   `model.test.ts` calls the SDK with a string id and requires the throw with
 *   no request made.
 * - **The address is checked on every turn** (ADR 0040 D-6, built for the
 *   embedder in `history/address.ts`, reused, not copied): the configured name
 *   is resolved, every address must be local, and the request goes to the
 *   checked address — never the name, which a second lookup could send
 *   elsewhere. `redirect: 'error'`, so an answer cannot move it either.
 * - **One host.** The fetch handed to the provider refuses any URL that is not
 *   under the configured base URL, so nothing — telemetry, a gateway, a
 *   retry somewhere else — can leave for another host through it. Telemetry
 *   is never enabled, and warnings are not logged (`AI_SDK_LOG_WARNINGS`).
 * - **No retries** (`maxRetries: 0`): a failed turn is the agent's to count.
 * - **Errors are a closed enumeration** ({@link ModelFailure}). The server's
 *   error text never leaves this file: an `APICallError` is read for its
 *   status, and — for the one 400 that names a cause the agent acts on, "does
 *   not support tools" — matched, and then dropped.
 * - **The job's signal reaches the wire**: it is the request's abort signal,
 *   so a cancelled job closes the socket.
 * - **Tools are described, never executed by the SDK**: no tool has an
 *   `execute`, so one turn returns the calls the model made and the agent
 *   (`agent.ts`) validates and runs them, counting each against its budgets.
 *
 * ## A picture — #1106
 *
 * {@link createLocalPictureModel} and {@link createHostedPictureModel} show a
 * model ONE side-camera picture and a question fixed when the connection is
 * built (`camera/picture-model.ts`), through the same provider, the same
 * one-host fetch, no retries and no tools. The picture is in the one user
 * message and nowhere else, and nothing here keeps it: it is the argument of
 * one call. A server that says it takes no picture is `model-without-pictures`
 * ({@link pictureFailureOf}); its text is matched and dropped.
 */

import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  APICallError,
  generateText,
  jsonSchema,
  Output,
  tool,
  type ModelMessage,
  type ToolSet,
} from 'ai';

import type {
  PictureConnection,
  PictureFailure,
  PictureLook,
  PictureLookRequest,
  PictureQuestion,
} from '../camera/picture-model.ts';
import { localAddressesOnly, type Resolver } from '../history/address.ts';
import type { SharedModelRequest } from './allowance-settings.ts';
import type {
  AgentMessage,
  ModelConnection,
  ModelFailure,
  ModelTurn,
  ModelTurnRequest,
  ToolCallRequest,
  TurnFinish,
} from './model-turn.ts';

/** Thrown by the guard: a string model id reached the SDK's default provider. */
export class GatewayRefusedError extends Error {
  constructor() {
    super('A model was named by a string id; this instance never uses a default provider.');
    this.name = 'GatewayRefusedError';
  }
}

const refuse = (): never => {
  throw new GatewayRefusedError();
};

/**
 * The global default provider, set at load: every model kind throws. No
 * request is ever made through it.
 */
export const GATEWAY_REFUSED = {
  specificationVersion: 'v4',
  languageModel: refuse,
  embeddingModel: refuse,
  imageModel: refuse,
  transcriptionModel: refuse,
  speechModel: refuse,
  rerankingModel: refuse,
  videoModel: refuse,
} as unknown as NonNullable<typeof globalThis.AI_SDK_DEFAULT_PROVIDER>;

globalThis.AI_SDK_DEFAULT_PROVIDER = GATEWAY_REFUSED;
// A warning can quote a request; this instance logs only through `log.ts`.
globalThis.AI_SDK_LOG_WARNINGS = false;

/** What the agent's model is, and where. Built by `config.ts` §`readAnalysisModelSettings`. */
export interface AnalysisModelSettings {
  /** The OpenAI-compatible base URL: `http://ollama:11434/v1`. */
  readonly baseUrl: URL;
  readonly model: string;
  /** What the operator says a turn may spend reasoning (#1268), when they did. */
  readonly reasoningTokens?: number;
  /** The context the operator says the server loads the model with (#2840), when they did. */
  readonly contextTokens?: number;
}

export interface LocalModelOptions {
  readonly settings: AnalysisModelSettings;
  readonly resolve: Resolver;
  /** The platform's `fetch` unless a test hands its own. */
  readonly fetch?: typeof globalThis.fetch;
}

/** The base URL with its host replaced by a checked address. */
function atAddress(base: URL, address: string): string {
  const pinned = new URL(base.href);
  pinned.hostname = address.includes(':') ? `[${address}]` : address;
  return pinned.href.replace(/\/+$/, '');
}

/** The request's URL as text, whatever the SDK handed `fetch`. */
function urlOf(input: Parameters<typeof globalThis.fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

/** The agent's conversation as the SDK's messages. */
function sdkMessages(messages: readonly AgentMessage[]): ModelMessage[] {
  return messages.map((message): ModelMessage => {
    switch (message.role) {
      case 'user':
        return { role: 'user', content: message.text };
      case 'assistant':
        return {
          role: 'assistant',
          content: [
            ...(message.text === '' ? [] : [{ type: 'text' as const, text: message.text }]),
            ...message.calls.map((call) => ({
              type: 'tool-call' as const,
              toolCallId: call.callId,
              toolName: call.toolName,
              input: call.invalid === true ? {} : call.input,
            })),
          ],
        };
      case 'tool':
        return {
          role: 'tool',
          content: message.results.map((result) => ({
            type: 'tool-result' as const,
            toolCallId: result.callId,
            toolName: result.toolName,
            output: { type: 'text' as const, value: result.text },
          })),
        };
    }
  });
}

function finishOf(reason: string): TurnFinish {
  return reason === 'stop' || reason === 'tool-calls' || reason === 'length' ? reason : 'other';
}

/** The 400 Ollama answers for a model with no tool support, matched and dropped. */
const WITHOUT_TOOLS = /does not support tools/i;

/** Names of the SDK's errors for a reply it could not read. */
const UNREADABLE = new Set([
  'AI_JSONParseError',
  'AI_TypeValidationError',
  'AI_InvalidResponseDataError',
  'AI_NoContentGeneratedError',
  'AI_EmptyResponseBodyError',
]);

/**
 * Which closed failure an error from the SDK is. Never reads its message into
 * the result. `shared` says the call was on the project's key, where alone a
 * 402 is a failure of its own (#4002).
 */
export function failureOf(
  error: unknown,
  timedOut: boolean,
  aborted: boolean,
  shared = false,
): ModelFailure {
  if (aborted) return 'aborted';
  if (timedOut) return 'timed-out';
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === undefined) return 'unreachable';
    // An answer the SDK could not read as a completion.
    if (status < 300) return 'malformed';
    if (status === 400 && WITHOUT_TOOLS.test(error.responseBody ?? '')) {
      return 'model-without-tools';
    }
    if (status === 402 && shared) return 'no-credit';
    if (status >= 500) return 'server-error';
    return 'refused';
  }
  const name = (error as { name?: unknown } | null)?.name;
  if (typeof name === 'string' && UNREADABLE.has(name)) return 'malformed';
  return 'unreachable';
}

/** Statuses a service refuses a request with before it runs anything: the key, the balance, a block, the rate. */
const REFUSED_UNRUN: ReadonlySet<number> = new Set([401, 402, 403, 429]);

/** What a connection that was never made fails with: refused, or a name that does not resolve. */
const NEVER_CONNECTED: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

/**
 * Whether the service certainly did no work for a request that failed with
 * `error` (#5167), so that it is settled at nothing. ⚠️ **Anything unclear is
 * no**: a 400, a 5xx, a dropped connection, a timeout and an abort may each
 * have been billed.
 */
export function didNoWork(error: unknown): boolean {
  if (APICallError.isInstance(error) && error.statusCode !== undefined) {
    return REFUSED_UNRUN.has(error.statusCode);
  }
  // `fetch` gives the socket's error as a cause, and the SDK may wrap it again.
  let at = error;
  for (let depth = 0; depth < 4 && typeof at === 'object' && at !== null; depth += 1) {
    if (NEVER_CONNECTED.has((at as { code?: unknown }).code)) return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * A 4xx body that says the model, or the service, takes no picture: a
 * statement about what the MODEL can do, never one about the picture.
 * Matched and dropped, as {@link WITHOUT_TOOLS} is.
 *
 * ⚠️ **Until 2026-10-12 this was `/image|vision|multi-?modal/`, and two real
 * models that DO take pictures showed it wrong** (spike 0025 §8, #1106's
 * review). Sent bytes they could not decode, Ollama's `gemma3:4b` answered
 * 400 *"Failed to load image or audio file"* and DeepSeek's `deepseek-flash`
 * answered 400 *"You have uploaded an unsupported image. Please make sure
 * your image is valid and has one of the following formats …"*. Both name an
 * image, so both were read as *"this model takes no pictures"*, and the app
 * would have stopped for the session and told the rider to choose another
 * model. Each is one failed picture, and is `refused` now.
 *
 * ## Provenance
 *
 * - **Observed, 2026-10-12**: one sentence, which the first pattern takes,
 *   from Ollama 400ing `qwen2.5:3b`, which takes no picture: *"Multimodal
 *   data provided, but model does not support multimodal requests."*
 * - ⚠️ **Not observed, the author's reading of what other servers say**:
 *   every other wording, the first pattern's other forms included. Each
 *   pattern is written to stop where a statement about the PICTURE would go
 *   on (a size, a format, a URL scheme): `model.test.ts` lists both kinds. A server whose words for it are none of these is one failed
 *   picture at a time, and three in a row stop the session with *"gave no
 *   usable answer"*: the wrong sentence, and no picture sent on regardless.
 */
const WITHOUT_PICTURES: readonly RegExp[] = [
  // "…does not support multimodal requests." / "doesn't support images" — and the clause ends
  // there, so "does not support images larger than 20 MB" is about the picture and is not this.
  /(?:does not|doesn['’]?t|do not|don['’]?t) support (?:multi-?modal|images?|vision)(?: inputs?| requests| data)?\s*(?:$|[."'\\!,;)])/i,
  /is not a (?:multi-?modal|vision) model/i,
  // "Image inputs are not supported…", opening its clause: "webp images are not supported" is not this.
  /(?<=^|[.:;,"'\\]\s*|\b(?:but|and) )(?:image inputs?|images?|vision|multi-?modal(?: inputs?)?) (?:is|are) not supported/i,
  // "…only supported by certain models"; "only supported with https or data URLs" is about the picture.
  /image_url is only supported by/i,
  /unknown variant .?image_url/i,
  /missing data required for image input/i,
];

/** The statuses a server refuses a request's SHAPE with: the three a picture it cannot take gets. */
const SHAPE_REFUSALS: ReadonlySet<number> = new Set([400, 415, 422]);

/** Whether a refusal's words say the model takes no picture. Exported for `model.test.ts`. */
export function saysWithoutPictures(responseBody: string): boolean {
  return WITHOUT_PICTURES.some((pattern) => pattern.test(responseBody));
}

/** Which closed failure an error from a look is. Never reads its message into the result. */
export function pictureFailureOf(
  error: unknown,
  timedOut: boolean,
  aborted: boolean,
): PictureFailure {
  if (
    !aborted &&
    !timedOut &&
    APICallError.isInstance(error) &&
    error.statusCode !== undefined &&
    SHAPE_REFUSALS.has(error.statusCode) &&
    saysWithoutPictures(error.responseBody ?? '')
  ) {
    return 'model-without-pictures';
  }
  const failure = failureOf(error, timedOut, aborted);
  // No tool is ever sent with a picture, and no picture on the project's key, so
  // neither can be the answer; each is a refusal.
  return failure === 'model-without-tools' || failure === 'no-credit' ? 'refused' : failure;
}

/**
 * A fetch that sends only under `base`, and never follows a redirect. Exported
 * for `model.test.ts` alone, which hands it a foreign URL directly: the SDK
 * only ever calls `baseURL`, so no run through it can show the guard works.
 */
export function pinnedTo(base: string, send: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init) => {
    const url = urlOf(input);
    if (url !== base && !url.startsWith(`${base}/`)) {
      return Promise.reject(new TypeError('A request left for a host it was not given.'));
    }
    return send(url, { ...init, redirect: 'error' });
  };
}

/** A model on the rider's own box, one turn at a time. @see the file comment. */
export function createLocalModel(options: LocalModelOptions): ModelConnection {
  const { settings, resolve } = options;
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  return {
    ...(settings.reasoningTokens === undefined
      ? {}
      : { reasoningTokens: settings.reasoningTokens }),
    ...(settings.contextTokens === undefined ? {} : { contextTokens: settings.contextTokens }),
    async turn(request: ModelTurnRequest): Promise<ModelTurn> {
      if (request.signal.aborted) return { ok: false, failure: 'aborted' };
      const checked = await localAddressesOnly(settings.baseUrl.hostname, resolve);
      if (!checked.ok) return { ok: false, failure: checked.why };
      const base = atAddress(settings.baseUrl, checked.address);
      const provider = createOpenAICompatible({
        name: 'local',
        baseURL: base,
        fetch: pinnedTo(base, send),
        // Ollama's `/v1` holds an answer to a JSON Schema (`response_format`, #2841).
        supportsStructuredOutputs: true,
      });
      return oneTurn(provider, settings.model, request, true);
    },
  };
}

/**
 * What a local turn sends for {@link ModelTurnRequest.thinking} `'off'`
 * (#2840): `reasoning_effort: "none"`, which Ollama's `/v1` reads as
 * `think: false`. Measured on the owner's box (Ollama 0.40.16, 2026-11-19):
 * the same two-sentence question to a Gemma model reasoned for 1 520
 * characters and 437 tokens without it, and for none, in 50 tokens, with it.
 */
const LOCAL_THINKING_OFF = { local: { reasoningEffort: 'none' } } as const;

/** The hosted service the instance holds a key for (#1097): `analysis/hosted-key.ts`. */
export interface HostedModelOptions {
  /** The service's OpenAI-compatible base URL. **`https:` only**: anything else throws. */
  readonly baseUrl: URL;
  readonly model: string;
  /** The opened key. Sent as a bearer token to `baseUrl` and nowhere else. */
  readonly apiKey: string;
  /** The rider's standing allowance for reasoning (#1268), when they set one. */
  readonly reasoningTokens?: number;
  /** The job's reservation pays for its calls (`model-turn.ts` §`ModelConnection.metered`). */
  readonly metered?: true;
  /** The platform's `fetch` unless a test hands its own. */
  readonly fetch?: typeof globalThis.fetch;
}

/** What a call on the PROJECT's shared key does that no other call does (#4002). */
export interface SharedKeyCall {
  /** The operator's extra request fields (`allowance-settings.ts` §`readSharedModelRequest`). */
  readonly request?: SharedModelRequest;
  /** Told each time the service answers. */
  readonly answered?: () => void;
  /** Told each time it answers 402: no credit left. */
  readonly noCredit?: () => void;
}

/**
 * A hosted model on a key the instance holds (#1097, ADR 0046 D-9): the
 * second OpenAI-compatible endpoint, with the same guard, the same one-host
 * fetch, no retries and the same closed failures as the local one. It is NOT
 * held to the local-address rule — it is hosted by definition — so what
 * bounds it instead is that `baseUrl` is `https:` and is the only host it can
 * reach.
 *
 * ⚠️ **Built only behind the masking** (#1101): `hosted.ts`
 * §`hostedBehindMasking` is the one module that may call this
 * (`hosted-seam.test.ts`), and only with the athlete's guard. Until a recorded
 * consent naming the endpoint exists (ADR 0046 Q10, the operator's included,
 * #1199) and the job engine calls it (#1095), a job asking for the hosted
 * source fails `hosted_unavailable` and sends nothing.
 *
 * `shared` is given for the project's key alone (#4002, `hosted.ts`): every
 * request then carries the operator's extra fields, and a 402 is `no-credit`.
 * What the SDK built wins over a field of the same name, so the setting can
 * replace nothing even if its own check of the names were wrong.
 */
export function createHostedModel(
  options: HostedModelOptions & { readonly shared?: SharedKeyCall | undefined },
): ModelConnection {
  if (options.baseUrl.protocol !== 'https:') {
    throw new TypeError('A hosted model is reached over https: only.');
  }
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = options.baseUrl.href.replace(/\/+$/, '');
  const { shared } = options;
  const fields = shared?.request;
  const provider = createOpenAICompatible({
    name: 'hosted',
    baseURL: base,
    apiKey: options.apiKey,
    fetch: pinnedTo(base, send),
    ...(fields === undefined
      ? {}
      : { transformRequestBody: (body: Record<string, unknown>) => ({ ...fields, ...body }) }),
  });
  return {
    ...(options.reasoningTokens === undefined ? {} : { reasoningTokens: options.reasoningTokens }),
    ...(options.metered === undefined ? {} : { metered: options.metered }),
    async turn(request: ModelTurnRequest): Promise<ModelTurn> {
      if (request.signal.aborted) return { ok: false, failure: 'aborted', sent: false };
      const turn = await oneTurn(provider, options.model, request, false, shared !== undefined);
      if (turn.ok) shared?.answered?.();
      else if (turn.failure === 'no-credit') shared?.noCredit?.();
      return turn;
    },
  };
}

/** The tools a held answer may call by name (#2841): those that take no argument. */
function lookable(request: ModelTurnRequest): readonly string[] {
  return request.tools
    .filter((spec) => {
      const properties = spec.parameters.properties;
      return (
        typeof properties !== 'object' ||
        properties === null ||
        Object.keys(properties).length === 0
      );
    })
    .map((spec) => spec.name);
}

/**
 * The schema a local turn's answer is held to (#2841): the request's own, or
 * `{"look":"<a tool's name>"}` for a tool it may still call. Exported for
 * `model.test.ts`.
 */
export function heldAnswerSchema(
  answer: Readonly<Record<string, unknown>>,
  tools: readonly string[],
): Readonly<Record<string, unknown>> {
  if (tools.length === 0) return answer;
  return {
    anyOf: [
      answer,
      {
        type: 'object',
        properties: { look: { type: 'string', enum: [...tools] } },
        required: ['look'],
        additionalProperties: false,
      },
    ],
  };
}

/** A held answer that names a tool to call: the tool's name, or `undefined`. */
function lookedUp(text: string, tools: readonly string[]): string | undefined {
  let answer: unknown;
  try {
    answer = JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return undefined;
  const keys = Object.keys(answer);
  const look = (answer as { look?: unknown }).look;
  return keys.length === 1 && typeof look === 'string' && tools.includes(look) ? look : undefined;
}

/**
 * One model step through `provider`, with every rule the file comment states.
 * `local` says the connection is to the rider's own box, which alone is sent
 * a request's `thinking: 'off'` and `answerSchema`; `shared`, that it is on the
 * project's key (#4002).
 */
async function oneTurn(
  provider: ReturnType<typeof createOpenAICompatible>,
  model: string,
  request: ModelTurnRequest,
  local: boolean,
  shared = false,
): Promise<ModelTurn> {
  const held = local && request.answerSchema !== undefined;
  const looks = held ? lookable(request) : [];
  const tools: ToolSet = Object.fromEntries(
    request.tools.map((spec) => [
      spec.name,
      tool({
        description: spec.description,
        inputSchema: jsonSchema(spec.parameters as Parameters<typeof jsonSchema>[0]),
      }),
    ]),
  );
  const timeout = AbortSignal.timeout(Math.max(1, request.timeoutMilliseconds));
  try {
    const result = await generateText({
      model: provider.chatModel(model),
      system: request.system,
      messages: sdkMessages(request.messages),
      // A held answer is offered no tools: the grammar would admit none of their calls.
      ...(request.tools.length === 0 || held ? {} : { tools }),
      ...(held
        ? {
            output: {
              ...Output.text(),
              responseFormat: Promise.resolve({
                type: 'json' as const,
                schema: heldAnswerSchema(request.answerSchema ?? {}, looks),
              }),
            },
          }
        : {}),
      maxOutputTokens: request.maxOutputTokens,
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      ...(request.thinking === 'off' && local ? { providerOptions: LOCAL_THINKING_OFF } : {}),
      maxRetries: 0,
      abortSignal: AbortSignal.any([request.signal, timeout]),
    });
    // A held answer that names a tool is that tool's call, with no argument.
    const look = held ? lookedUp(result.text, looks) : undefined;
    const calls: ToolCallRequest[] = result.toolCalls.map((call) =>
      call.dynamic === true && call.invalid === true
        ? { callId: call.toolCallId, toolName: call.toolName, invalid: true }
        : {
            callId: call.toolCallId,
            toolName: call.toolName,
            // Untrusted and unvalidated: the agent checks it against the tool's schema.
            input: call.input as unknown,
          },
    );
    // Whether the model reasoned, and for how many tokens where the server
    // says (#1268). DeepSeek and OpenAI count them; Ollama sends the reasoning
    // beside the answer and counts nothing apart. The text is read for being
    // there and dropped.
    const reasoningTokens = result.usage.outputTokenDetails.reasoningTokens ?? 0;
    const reasoned = reasoningTokens > 0 || (result.reasoningText ?? '') !== '';
    if (look !== undefined) {
      calls.push({ callId: `look-${String(request.messages.length)}`, toolName: look, input: {} });
    }
    return {
      ok: true,
      text: look === undefined ? result.text : '',
      calls,
      finish: look === undefined ? finishOf(result.finishReason) : 'tool-calls',
      usage: {
        ...(result.usage.inputTokens === undefined
          ? {}
          : { inputTokens: result.usage.inputTokens }),
        ...(result.usage.outputTokens === undefined
          ? {}
          : { outputTokens: result.usage.outputTokens }),
      },
      ...(reasoned ? { reasoning: reasoningTokens > 0 ? { tokens: reasoningTokens } : {} } : {}),
    };
  } catch (error) {
    const gaveUp = timeout.aborted || request.signal.aborted;
    return {
      ok: false,
      failure: failureOf(error, timeout.aborted, request.signal.aborted, shared),
      ...(!local && !gaveUp && didNoWork(error) ? { unbilled: true } : {}),
    };
  }
}

/** What a picture connection is built with beyond its model: the fixed question. */
export interface PictureModelExtras {
  readonly question: PictureQuestion;
}

/**
 * The model on the rider's own box that takes pictures (#1106): the local
 * server of {@link createLocalModel}, held to the same address rule on every
 * look, and the model the operator named for pictures.
 */
export function createLocalPictureModel(
  options: LocalModelOptions & PictureModelExtras,
): PictureConnection {
  const { settings, resolve, question } = options;
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  return {
    async look(request: PictureLookRequest): Promise<PictureLook> {
      if (request.signal.aborted) return { ok: false, failure: 'aborted' };
      const checked = await localAddressesOnly(settings.baseUrl.hostname, resolve);
      if (!checked.ok) return { ok: false, failure: checked.why };
      const base = atAddress(settings.baseUrl, checked.address);
      const provider = createOpenAICompatible({
        name: 'local',
        baseURL: base,
        fetch: pinnedTo(base, send),
      });
      return oneLook(provider, settings.model, question, settings.reasoningTokens, request);
    },
  };
}

/**
 * A hosted model on the rider's OWN key, shown a picture (#1106, the owner's
 * ruling of 2026-10-12): `https:` only, one host, the same closed failures.
 *
 * ⚠️ **Built in one place** — `camera/hosted-pictures.ts`, which
 * `camera/hosted-pictures-seam.test.ts` holds every other shipped module out
 * of — and only for a rider whose own picture consent names the origin
 * (`camera/side-pose.ts`). What leaves is the picture and
 * {@link PictureModelExtras.question}: no athlete id, no session, no ride.
 */
export function createHostedPictureModel(
  options: HostedModelOptions & PictureModelExtras,
): PictureConnection {
  if (options.baseUrl.protocol !== 'https:') {
    throw new TypeError('A hosted model is reached over https: only.');
  }
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = options.baseUrl.href.replace(/\/+$/, '');
  const provider = createOpenAICompatible({
    name: 'hosted',
    baseURL: base,
    apiKey: options.apiKey,
    fetch: pinnedTo(base, send),
  });
  return {
    async look(request: PictureLookRequest): Promise<PictureLook> {
      if (request.signal.aborted) return { ok: false, failure: 'aborted' };
      return oneLook(provider, options.model, options.question, options.reasoningTokens, request);
    },
  };
}

/** One picture through `provider`: the fixed question and the picture, in one user message. */
async function oneLook(
  provider: ReturnType<typeof createOpenAICompatible>,
  model: string,
  question: PictureQuestion,
  reasoningTokens: number | undefined,
  request: PictureLookRequest,
): Promise<PictureLook> {
  const timeout = AbortSignal.timeout(Math.max(1, request.timeoutMilliseconds));
  try {
    const result = await generateText({
      model: provider.chatModel(model),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: question.question },
            { type: 'image', image: request.picture, mediaType: 'image/jpeg' },
          ],
        },
      ],
      // A model that reasons spends its allowance before it answers (#1268).
      maxOutputTokens: question.maxOutputTokens + (reasoningTokens ?? 0),
      maxRetries: 0,
      abortSignal: AbortSignal.any([request.signal, timeout]),
    });
    return { ok: true, text: result.text };
  } catch (error) {
    return {
      ok: false,
      failure: pictureFailureOf(error, timeout.aborted, request.signal.aborted),
    };
  }
}
