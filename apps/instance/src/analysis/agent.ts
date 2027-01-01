// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The analysis agent on the instance** — #1098, ADR 0046 D-7, D-11.
 *
 * A tool-calling loop in which **the model chooses its own tools**, inside
 * walls it cannot move:
 *
 * - **The tools** are `tools/tools.ts`' four, read-only and scoped to the
 *   job's athlete, offered on either source: what a hosted model is sent is
 *   masked by the connection it is handed (`hosted.ts`, #1101). A call to any other name — a `set_resistance`, say — is a
 *   tool error the model is shown; nothing a reply says adds a tool, widens a
 *   bound, moves the model's address or reaches a network path (the set is a
 *   constant, and `agent-safety.test.ts` walks the imports).
 * - **The budgets** ({@link AGENT_MODEL_CALLS}, {@link AGENT_TOOL_CALLS},
 *   {@link AGENT_RUN_MILLISECONDS}, {@link AGENT_TOKEN_BUDGET}): ADR 0046 D-7's
 *   figures, which the owner ruled stand until measurements replace them
 *   (Q4). Each limit ends the run `failed`, with its own closed reason, and
 *   keeps nothing.
 * - **A model that reasons before it answers** (#1268) spends its reasoning
 *   out of the turn's allowance. Once a turn of the run shows that — the
 *   server reports reasoning, or the turn ends on its limit with no answer and
 *   no call — every later turn is allowed {@link AGENT_TURN_REASONING_TOKENS}
 *   more, and the turn that showed it at its limit is asked again, once. The
 *   answer's own bound and the run's token budget are unchanged.
 * - **The screen** (`@onyourleft/analysis` §`screenWriteUp`, ADR 0035 D-4's one
 *   set of matchers) runs before a word is streamed or kept, with ONE rewrite.
 *   A second failure ends the run `withheld`, keeping nothing.
 * - **Streaming without unscreened text** (#1092 comment ruling 3): a reply is
 *   cut into its sections (paragraphs), each screened ALONE and streamed as a
 *   `section` event only once it passes; then the whole is screened (a rule
 *   such as the body moving across the bicycle can span two). If a later
 *   section, or the whole, fails, a `withdrawn` event retracts every section
 *   already streamed. No event ever carries text that failed the screen.
 * - **A model that cannot take tools** (#1092 comment ruling 4, *"say so and
 *   stop. There is no fixed-chain fallback"*) fails `model-without-tools`.
 * - **Cancel**: the job's signal is checked before every model turn and every
 *   tool call, and is the turn's abort signal, so a cancel lands within one
 *   step and closes the socket of a turn in flight.
 *
 * It names no SDK and no socket: the model is a `ModelConnection`
 * (`model-turn.ts`), time is a clock, and the tools read through
 * `AnalysisReads`. Nothing here saves anything: the outcome is returned, and
 * the job engine (#1095) keeps a `written` write-up and nothing else.
 */

import {
  ANALYSIS_AGENT_TEMPLATE_V2,
  fenceData,
  passedScreen,
  RUN_BUDGET_MILLISECONDS,
  screenWriteUp,
  type AgentTemplate,
  type RideAnalysisInput,
  type ScreenedWriteUp,
  type ScreenReason,
  type UntrustedText,
} from '@onyourleft/analysis';

import {
  createRunBill,
  reachedReservation,
  type AgentMessage,
  type ModelConnection,
  type ModelFailure,
  type ModelTurn,
  type RunBill,
  type TokenCount,
  type ToolCallRequest,
  type ToolResultText,
} from './model-turn.ts';
import type { AnalysisHistory, AnalysisReads } from './tools/reads.ts';
import { AGENT_TOOLS, type AgentTool, type ToolContext } from './tools/tools.ts';

/**
 * The template every write-up runs (#2840): version 2, which names all five
 * tools, gives one worked paragraph, and asks a low temperature and no
 * reasoning. Over #2840's scored set on the owner's box it wrote 12 of 12
 * rides in 3 to 13 s each, where version 1 wrote 8 of 12 in 16 to 98 s (the
 * other four reasoned to their limit before an answer was finished). ⚠️ **A job's
 * `templateVersion` is still `1`**: it names the request a device sends —
 * version 1's input, which version 2 reads unchanged (it sends version 1's
 * first message) — and a device that sends it is not refused.
 */
export const AGENT_TEMPLATE = ANALYSIS_AGENT_TEMPLATE_V2;

/** The most model turns one run may take (ADR 0046 D-7). */
export const AGENT_MODEL_CALLS = 24;

/** The most tool calls one run may make, malformed ones included (ADR 0046 D-7). */
export const AGENT_TOOL_CALLS = 16;

/** How long one run may take: the runner's ten minutes (ADR 0046 D-7). */
export const AGENT_RUN_MILLISECONDS = RUN_BUDGET_MILLISECONDS;

/**
 * The most tokens one run may spend (ADR 0046 D-7's 40 000, *"four times the
 * runner's budget, for tool results and history"*). ⚠️ **Read as what is SENT
 * as well as what is answered**, where the chain's `RUN_TOKEN_BUDGET` counts
 * only the `max_tokens` it asks for: every turn of a tool-calling run re-sends
 * the whole conversation, tool results included, and that — not the answers —
 * is what grows. So before a turn the run checks that what it has spent, the
 * pessimistic estimate of what it is about to send ({@link estimatedTokens})
 * and every token the turn may answer fit; after it, the turn is counted at
 * what the server reports (input and output), or, where it reports nothing,
 * at the estimate and the whole of `max_tokens`.
 */
export const AGENT_TOKEN_BUDGET = 40_000;

/** What one turn may answer: the chain's summary bound. */
export const AGENT_TURN_OUTPUT_TOKENS = 1_024;

/**
 * What one turn may spend reasoning, ON TOP of {@link AGENT_TURN_OUTPUT_TOKENS},
 * once the run's model has shown that it reasons (#1268). A server counts
 * reasoning and the answer against one `max_tokens`, so a reasoning model
 * given 1 024 spent 847 to all 1 024 of them before a word of its answer (the
 * issue's three measured calls). ⚠️ **A draft, not a measurement**: the three
 * calls were capped at 1 024, so how long that model reasons uncapped is not
 * known; three times the answer's bound is the author's figure.
 *
 * It moves no other wall. A run that never shows reasoning asks for 1 024 a
 * turn, exactly as before. The run's {@link AGENT_TOKEN_BUDGET} is checked
 * against whichever allowance the turn is given, so a reasoning model reaches
 * `out-of-tokens` sooner and never spends past it. And the answer keeps its
 * own bound: a turn given the larger allowance whose server reports more
 * answer tokens (output less reasoning) than {@link AGENT_TURN_OUTPUT_TOKENS}
 * fails `model-cut-off` and keeps nothing. Where the server reports no such
 * split, the screen's `MAXIMUM_WRITE_UP_CHARACTERS` is the answer's bound.
 */
export const AGENT_TURN_REASONING_TOKENS = 3_072;

/** The longest one turn may take, inside what is left of the run. */
export const AGENT_TURN_MILLISECONDS = 120_000;

/** How many times a write-up the screen withheld is sent back (ADR 0035 D-4). */
export const AGENT_REWRITES = 1;

/**
 * The owner's tool check (#2610, `tool-check.ts`): how long the whole check
 * may take, both of its turns included — the first asks Ollama for a model
 * it may have to load first, which is most of it. 50 s: inside the app's
 * longest wait for one sealed call, 60 s (`apps/web` §`MAXIMUM_SEALED_CALL_MILLISECONDS`),
 * so the owner is told the outcome rather than "no answer" while the check
 * goes on without them.
 *
 * ## Provenance — ⚠️ the author's choice, not a measurement
 */
export const TOOL_CHECK_MILLISECONDS = 50_000;

/**
 * What each of the check's two turns may answer: a tool call, then a short
 * sentence. A model the operator said reasons is given its allowance on top,
 * as a job's turn is (#1268).
 *
 * ## Provenance — ⚠️ the author's choice, not a measurement
 */
export const TOOL_CHECK_OUTPUT_TOKENS = 128;

/** Why a run kept nothing. Closed: no model text, address, model name or key. */
export type AgentFailure =
  | 'out-of-steps'
  | 'out-of-tool-calls'
  | 'out-of-time'
  | 'out-of-tokens'
  | 'out-of-context'
  | 'model-without-tools'
  | 'model-not-local'
  | 'model-unreachable'
  | 'model-refused'
  | 'model-error'
  | 'model-cut-off'
  | 'model-no-answer'
  | 'model-malformed';

/**
 * What a rider is told for each {@link AgentFailure} (#1102 shows it). Each
 * says nothing was kept, and none carries anything the model or its server
 * wrote.
 */
export const AGENT_FAILURE_TEXT: Readonly<Record<AgentFailure, string>> = {
  'out-of-steps':
    'The model took more steps than this app allows, so the write-up was stopped and nothing was kept.',
  'out-of-tool-calls':
    'The model asked for the rider’s records more times than this app allows, so the write-up was stopped and nothing was kept.',
  'out-of-time':
    'The model took too long, so the write-up was stopped and nothing was kept. A smaller or faster model may finish in time.',
  'out-of-tokens':
    'The write-up would have sent the model more text than this app allows, so it was stopped and nothing was kept.',
  'out-of-context':
    'The write-up would have given the model more than it can read at once, so it was stopped before any of it was lost and nothing was kept. Whoever runs the instance can give the model a longer context.',
  'model-without-tools':
    'The model on your instance cannot use tools, which this write-up needs, so nothing was written. Choose a model that supports tool calling.',
  'model-not-local':
    'The instance’s model address did not lead to this machine or its private network, so nothing was sent and nothing was kept.',
  'model-unreachable':
    'The instance could not reach its model, so nothing was kept. Check that the model server is running, then try again.',
  'model-refused': 'The model server refused the request, so nothing was kept.',
  'model-error': 'The model server had an error, so nothing was kept. Try again later.',
  'model-cut-off':
    'The model’s answer was cut off before it finished, so nothing was kept. A model with a larger context may do better.',
  'model-no-answer':
    'The model used up what it is allowed for one answer before it wrote any of it, so nothing was kept. A model that reasons before it answers can do this; one that reasons less may do better.',
  'model-malformed': 'The model server sent an answer this app cannot read, so nothing was kept.',
};

/** What the job engine is told as the run goes. Never a raw token. */
export type AgentEvent =
  /** A model turn, or a tool call by its name — and nothing else of it. */
  | { readonly type: 'progress'; readonly step: number; readonly tool?: string }
  /** A section that passed the screen, 1-based in the write-up's order. */
  | { readonly type: 'section'; readonly index: number; readonly text: ScreenedWriteUp }
  /** Every `section` streamed so far is retracted. */
  | { readonly type: 'withdrawn' };

/** How a run ended. Only `written` carries text, and only screened text. */
export type AgentOutcome =
  | {
      readonly kind: 'written';
      readonly writeUp: ScreenedWriteUp;
      readonly sections: readonly ScreenedWriteUp[];
      readonly template: { readonly id: string; readonly version: string };
    }
  | { readonly kind: 'withheld'; readonly reasons: readonly ScreenReason[] }
  | {
      readonly kind: 'failed';
      readonly why: AgentFailure;
      /** The service had no credit left and no turn before was billed (#4002): sent, and nothing to pay for. */
      readonly unbilled?: true;
    }
  | { readonly kind: 'cancelled' };

/** The job, as the agent runs it: the athlete from the job's session, and the device-built input. */
export interface AgentJob {
  readonly athleteId: string;
  readonly input: RideAnalysisInput;
  /** The synced activity id of the asked-about ride, when the job names one (#1099). */
  readonly rideId?: string;
}

/** Milliseconds on a clock that only moves forward. */
export interface AgentClock {
  now(): number;
}

export interface AgentOptions {
  readonly job: AgentJob;
  readonly model: ModelConnection;
  readonly reads: AnalysisReads;
  /** The history index (#1099), or `undefined` when the instance has none. */
  readonly history?: AnalysisHistory | undefined;
  readonly clock: AgentClock;
  /** The job's: aborting it cancels the run. */
  readonly signal: AbortSignal;
  readonly emit: (event: AgentEvent) => void;
  /** {@link AGENT_TEMPLATE} unless a test or a measurement says otherwise. */
  readonly template?: AgentTemplate;
  /**
   * ADR 0046 D-7's figures ({@link AGENT_BUDGETS}) unless a test lowers one —
   * which is how the step budget is shown to fire: with the shipped figures
   * the tool-call budget binds first (see {@link AGENT_BUDGETS}).
   */
  readonly budgets?: Partial<AgentBudgets>;
  /**
   * Told once, when the run ends however it ends, what it came to (#2840):
   * numbers only, for the job engine to log. Never the model's text.
   */
  readonly report?: (usage: AgentUsage) => void;
}

/**
 * What one run came to (#2840): its model turns, its tool calls and how many
 * of the tools it used, the tokens sent and answered (as the server reported
 * them, or the estimate where it reported none, as the budget counts them),
 * and its time. Numbers only: no tool's name, nothing the model wrote.
 */
export interface AgentUsage {
  readonly turns: number;
  readonly toolCalls: number;
  readonly toolsUsed: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly milliseconds: number;
  /**
   * The most the run can have been billed, said only when a turn of it was
   * sent and gave no figure (#5167): that turn at the most it can have read
   * and written, every other at its own figures.
   */
  readonly most?: TokenCount;
}

/** A run's walls. */
export interface AgentBudgets {
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly milliseconds: number;
  readonly tokens: number;
}

/**
 * The shipped budgets. ⚠️ **The step budget is a backstop under these
 * figures**: every turn but the last calls at least one tool, so 16 tool calls
 * allow at most 16 tool turns, the write-up and its one rewrite — 18 turns,
 * inside 24. It binds only if a later issue adds a turn that calls no tool.
 */
export const AGENT_BUDGETS: AgentBudgets = {
  modelCalls: AGENT_MODEL_CALLS,
  toolCalls: AGENT_TOOL_CALLS,
  milliseconds: AGENT_RUN_MILLISECONDS,
  tokens: AGENT_TOKEN_BUDGET,
};

/** A pessimistic count: three characters a token, as the chain's bounds were set (#810; the chain went in #1797). */
export function estimatedTokens(characters: number): number {
  return Math.ceil(characters / 3);
}

export function messageCharacters(message: AgentMessage): number {
  switch (message.role) {
    case 'user':
      return message.text.length;
    case 'assistant':
      return (
        message.text.length +
        message.calls.reduce(
          (sum, call) =>
            sum +
            call.toolName.length +
            (call.invalid === true ? 0 : JSON.stringify(call.input ?? null).length),
          0,
        )
      );
    case 'tool':
      return message.results.reduce((sum, result) => sum + result.text.length, 0);
  }
}

/**
 * Which failure a turn that gave no reply is. No credit on the project's key
 * (#4002) is a refusal like any other to the rider, whose request was sent; the
 * operator's log says why.
 */
export function turnFailure(failure: ModelFailure): AgentFailure | 'cancelled' {
  switch (failure) {
    case 'aborted':
      return 'cancelled';
    case 'timed-out':
      return 'out-of-time';
    case 'model-without-tools':
      return 'model-without-tools';
    case 'not-local':
      return 'model-not-local';
    case 'unresolved':
    case 'unreachable':
      return 'model-unreachable';
    case 'refused':
    case 'no-credit':
      return 'model-refused';
    case 'server-error':
      return 'model-error';
    case 'malformed':
      return 'model-malformed';
  }
}

/**
 * The tokens of a turn's answer alone: what the server counted, less what it
 * counted as reasoning. `undefined` where it cannot be told — the server
 * counted nothing, or the turn reasoned and its reasoning was not counted
 * apart (Ollama).
 */
function answerTokens(turn: Extract<ModelTurn, { ok: true }>): number | undefined {
  const { outputTokens } = turn.usage;
  if (outputTokens === undefined) return undefined;
  if (turn.reasoning === undefined) return outputTokens;
  return turn.reasoning.tokens === undefined ? undefined : outputTokens - turn.reasoning.tokens;
}

/** A reply's sections: its paragraphs, in order. */
function sectionsOf(text: string): readonly string[] {
  return text
    .split(/\r?\n[ \t]*\r?\n/)
    .map((section) => section.trim())
    .filter((section) => section !== '');
}

/** The result a tool call gets: its fenced data, or an error the model is shown. */
export async function runCall<C = ToolContext>(
  call: ToolCallRequest,
  tools: ReadonlyMap<string, AgentTool<Readonly<Record<string, unknown>>, C>>,
  context: C,
  called: Map<string, number>,
): Promise<{
  readonly text: string;
  readonly known: AgentTool<Readonly<Record<string, unknown>>, C> | undefined;
}> {
  const known = tools.get(call.toolName);
  const names = [...tools.keys()].join(', ');
  if (known === undefined) {
    return { text: `Error: there is no such tool. The tools are ${names}.`, known: undefined };
  }
  const times = (called.get(known.spec.name) ?? 0) + 1;
  called.set(known.spec.name, times);
  if (known.maximumCalls !== undefined && times > known.maximumCalls) {
    return {
      text: `Error: ${known.spec.name} may be called at most ${String(known.maximumCalls)} times in one write-up.`,
      known,
    };
  }
  if (call.invalid === true) {
    return { text: 'Error: the arguments were not one JSON object.', known };
  }
  const checked = known.validate(call.input ?? {});
  if (!checked.ok) return { text: `Error: ${checked.error}`, known };
  return { text: fenceData(await known.run(context, checked.args)), known };
}

/**
 * Run the agent over one job. Every way it can end is an {@link AgentOutcome};
 * it never throws for a model's doing.
 *
 * ⚠️ **It DOES reject for the instance's doing** (#1187): a tool's `run` whose
 * read rejects — a store error — is not caught here, because it is no answer a
 * model should be shown and no failure a rider can act on. It propagates, and
 * the job engine catches it (`jobs.ts` §`runJob`): the job ends `failed` with
 * `engine-error`, and the error's text is kept in no event, log line or row
 * (`jobs.test.ts` §"fails a job whose engine rejects"). A caller other than
 * the job engine must do the same.
 */
export async function runAnalysisAgent(options: AgentOptions): Promise<AgentOutcome> {
  const started = options.clock.now();
  const usage = {
    turns: 0,
    toolCalls: 0,
    tokensIn: 0,
    tokensOut: 0,
    used: new Set<string>(),
    bill: createRunBill(),
  };
  try {
    return await agentLoop(options, usage);
  } finally {
    options.report?.({
      turns: usage.turns,
      toolCalls: usage.toolCalls,
      toolsUsed: usage.used.size,
      tokensIn: usage.tokensIn,
      tokensOut: usage.tokensOut,
      milliseconds: Math.max(0, options.clock.now() - started),
      ...(usage.bill.estimated() ? { most: usage.bill.most() } : {}),
    });
  }
}

/** What {@link agentLoop} counts as it goes, for {@link AgentOptions.report}. */
interface RunCount {
  turns: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  readonly used: Set<string>;
  readonly bill: RunBill;
}

/**
 * Whether a turn of `sent` tokens and `allowance` more fits the model's
 * context (#2840). Ollama does not refuse a conversation longer than its
 * context: it drops the oldest text and says nothing (measured 2026-11-19,
 * Ollama 0.40.16: a 4 220-token prompt at a 1 024-token context was read as
 * 1 027 tokens, and the system prompt was gone). An answer that runs past it
 * is shifted the same way. So the whole turn must fit, counted pessimistically
 * ({@link estimatedTokens}), and a context that is not known is not checked.
 *
 * ⚠️ **Pessimistic only on text like the prompts measured so far.** Against
 * the committed v2 measurements (`tools/results/write-up/`), the server's
 * count over the estimate rose from 0.68 to 0.845 as a ride's figures grew,
 * and the marginal rate was about 1.09 real tokens per estimated one: text
 * dense with figures runs closer than three characters a token. The guard
 * holds there because the prose system prompt and tool specs give about 550
 * tokens of slack, so a conversation grown through JSON-heavy tool results
 * could pass it and still overrun (review of #2926).
 */
export function fitsContext(
  sent: number,
  allowance: number,
  contextTokens: number | undefined,
): boolean {
  return contextTokens === undefined || sent + allowance <= contextTokens;
}

async function agentLoop(options: AgentOptions, count: RunCount): Promise<AgentOutcome> {
  const { job, model, reads, history, clock, signal, emit } = options;
  const template = options.template ?? AGENT_TEMPLATE;
  const budgets: AgentBudgets = { ...AGENT_BUDGETS, ...options.budgets };
  const tools = new Map(AGENT_TOOLS.map((tool) => [tool.spec.name, tool] as const));
  const specs = AGENT_TOOLS.map((tool) => tool.spec);
  const context: ToolContext = {
    athleteId: job.athleteId,
    input: job.input,
    reads,
    history,
    rideId: job.rideId,
  };
  const called = new Map<string, number>();
  const started = clock.now();
  const messages: AgentMessage[] = [{ role: 'user', text: template.firstMessage(job.input) }];
  const fixedCharacters = template.system.length + JSON.stringify(specs).length;

  let modelCalls = 0;
  let toolCalls = 0;
  let tokens = 0;
  let rewritesLeft = AGENT_REWRITES;
  // Whether a turn of this run has shown that the model reasons (#1268).
  // ...or because the rider or the operator said so (`model.reasoningTokens`, #1268).
  let reasoningModel = model.reasoningTokens !== undefined;
  const reasoningAllowance = model.reasoningTokens ?? AGENT_TURN_REASONING_TOKENS;

  const failed = (why: AgentFailure): AgentOutcome => ({ kind: 'failed', why });

  for (;;) {
    if (signal.aborted) return { kind: 'cancelled' };
    const left = budgets.milliseconds - (clock.now() - started);
    if (left <= 0) return failed('out-of-time');
    if (modelCalls >= budgets.modelCalls) return failed('out-of-steps');
    const sent = estimatedTokens(
      fixedCharacters + messages.reduce((sum, message) => sum + messageCharacters(message), 0),
    );
    const allowance = AGENT_TURN_OUTPUT_TOKENS + (reasoningModel ? reasoningAllowance : 0);
    if (tokens + sent + allowance > budgets.tokens) return failed('out-of-tokens');
    if (reachedReservation(model, count.bill, budgets.tokens)) return failed('out-of-tokens');
    if (!fitsContext(sent, allowance, model.contextTokens)) return failed('out-of-context');

    modelCalls += 1;
    count.turns = modelCalls;
    emit({ type: 'progress', step: modelCalls });
    const asked = {
      system: template.system,
      messages: [...messages],
      tools: specs,
      maxOutputTokens: allowance,
    };
    const answered = count.bill.sending(asked);
    const turn = await model.turn({
      ...asked,
      ...(template.temperature === undefined ? {} : { temperature: template.temperature }),
      ...(template.thinking === undefined ? {} : { thinking: template.thinking }),
      timeoutMilliseconds: Math.min(AGENT_TURN_MILLISECONDS, left),
      signal,
    });
    answered(turn);
    if (!turn.ok) {
      const why = turnFailure(turn.failure);
      if (why === 'cancelled' || signal.aborted) return { kind: 'cancelled' };
      return turn.failure === 'no-credit' && modelCalls === 1
        ? { kind: 'failed', why, unbilled: true }
        : failed(why);
    }
    if (signal.aborted) return { kind: 'cancelled' };
    // What the turn cost, as the server reports it; where it reports nothing,
    // the estimate of what was sent and every token the turn could answer.
    count.tokensIn += turn.usage.inputTokens ?? sent;
    count.tokensOut += turn.usage.outputTokens ?? allowance;
    tokens += (turn.usage.inputTokens ?? sent) + (turn.usage.outputTokens ?? allowance);
    const allowedToReason = reasoningModel;
    if (turn.reasoning !== undefined) reasoningModel = true;

    // A turn that called tools: run each, in order, inside the budgets. Any
    // text beside the calls is neither screened nor shown, so it is not kept.
    if (turn.calls.length > 0) {
      messages.push({ role: 'assistant', text: '', calls: turn.calls });
      const results: ToolResultText[] = [];
      for (const call of turn.calls) {
        if (signal.aborted) return { kind: 'cancelled' };
        if (clock.now() - started >= budgets.milliseconds) return failed('out-of-time');
        if (toolCalls >= budgets.toolCalls) return failed('out-of-tool-calls');
        toolCalls += 1;
        count.toolCalls = toolCalls;
        const { text, known } = await runCall(call, tools, context, called);
        if (known !== undefined) count.used.add(known.spec.name);
        emit(
          known === undefined
            ? { type: 'progress', step: modelCalls }
            : { type: 'progress', step: modelCalls, tool: known.spec.name },
        );
        results.push({ callId: call.callId, toolName: call.toolName, text });
      }
      messages.push({ role: 'tool', results });
      continue;
    }

    if (turn.finish === 'length') {
      const noAnswer = turn.text.trim() === '';
      // The first sign that the model reasons, at the limit: ask again, once,
      // with room to reason. The spent turn stays counted and nothing of it is
      // kept. A limit reached with no answer and no call is such a sign even
      // where the server reports no reasoning: nothing else spends a turn's
      // whole allowance and writes nothing.
      if (!allowedToReason && (reasoningModel || noAnswer)) {
        reasoningModel = true;
        continue;
      }
      return failed(noAnswer ? 'model-no-answer' : 'model-cut-off');
    }
    // The answer's own bound, where the larger allowance could have let it past.
    if (allowedToReason && (answerTokens(turn) ?? 0) > AGENT_TURN_OUTPUT_TOKENS) {
      return failed('model-cut-off');
    }

    // The write-up: each section screened alone and streamed once it passes,
    // then the whole; any failure withdraws what was streamed.
    const streamed: ScreenedWriteUp[] = [];
    let reasons: readonly ScreenReason[] = [];
    const sections = sectionsOf(turn.text);
    for (const section of sections) {
      const screened = screenWriteUp(section as UntrustedText);
      if (!passedScreen(screened)) {
        reasons = screened.withheld;
        break;
      }
      streamed.push(screened);
      emit({ type: 'section', index: streamed.length, text: screened });
    }
    if (sections.length === 0) reasons = ['empty'];
    if (reasons.length === 0) {
      const whole = screenWriteUp(sections.join('\n\n') as UntrustedText);
      if (passedScreen(whole)) {
        return {
          kind: 'written',
          writeUp: whole,
          sections: streamed,
          template: { id: template.id, version: template.version },
        };
      }
      reasons = whole.withheld;
    }
    if (streamed.length > 0) emit({ type: 'withdrawn' });
    if (rewritesLeft === 0) return { kind: 'withheld', reasons };
    rewritesLeft -= 1;
    messages.push({ role: 'assistant', text: turn.text, calls: [] });
    messages.push({ role: 'user', text: template.rewrite(reasons) });
  }
}
