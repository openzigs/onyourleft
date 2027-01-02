// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The engine a running instance hands its jobs to** — #1095 over #1098's
 * agent and #1097's sources.
 *
 * A job names its source; {@link modelForSource} answers the model for it or
 * the closed reason there is none (`local_unavailable`, `hosted_unavailable`),
 * and the agent runs over that model with the instance's store as its one
 * read (`tools/reads.ts`). Nothing here falls from one source to the other,
 * and nothing here saves: the job engine (`jobs.ts`) keeps what the agent
 * returns.
 */

import { runAnalysisAgent, type AgentClock } from './agent.ts';
import type { AnalysisEngine, ReplanEngine } from './jobs.ts';
import { runReplanAgent, warmReplanModel } from './replan-agent.ts';
import type { SentRecorder } from './sent-log.ts';
import { modelForSource, type SourceOptions } from './source.ts';
import type { AnalysisHistory, AnalysisReads } from './tools/reads.ts';

export interface AgentEngineOptions {
  readonly reads: AnalysisReads;
  /**
   * The history index (#835) the agent's `history_search` reads, or
   * `undefined` when the instance has none — which the tool then says. ⚠️
   * Until #1229 a running instance handed none, so the tool answered
   * "unavailable" on every job whatever the index held.
   */
  readonly history?: AnalysisHistory | undefined;
  readonly sources: SourceOptions;
  readonly clock: AgentClock;
  /**
   * A write-up job's record of what its hosted requests send (#1741,
   * `sent-log.ts` §`sentRecorder`). Absent, nothing is recorded.
   */
  readonly sentLog?: (athleteId: string, jobId: string) => SentRecorder;
}

export function agentEngine(options: AgentEngineOptions): AnalysisEngine {
  return {
    async run(job, signal, emit, report) {
      const chosen = await modelForSource(
        job.source,
        job.athleteId,
        options.sources,
        job.id,
        options.sentLog?.(job.athleteId, job.id),
      );
      if (!chosen.ok) return { kind: 'failed', why: chosen.failure };
      return runAnalysisAgent({
        job: {
          athleteId: job.athleteId,
          input: job.input,
          ...(job.rideId === undefined ? {} : { rideId: job.rideId }),
        },
        model: chosen.model,
        reads: options.reads,
        history: options.history,
        clock: options.clock,
        signal,
        emit,
        ...(report === undefined ? {} : { report }),
      });
    },
  };
}

/**
 * The engine a re-plan job is handed to (#1243, ADR 0048 D-11): the same two
 * sources, chosen the same way, so a hosted re-plan runs only on the rider's
 * OWN key, under their recorded consent naming the endpoint, with everything
 * it is sent masked (`source.ts`) — the owner's ruling on #1233 Q5. A rider
 * with neither a local model nor a key of their own gets no proposal, and
 * the operator's key is never used for them. Two exceptions, each admitted
 * on the project's key first (`jobs.ts`, `allowance.ts`): the operator's own
 * re-plan on their key (#3513), and, in Share mode on the hosted instance,
 * another rider's re-plan on the shared key under their own consent (#3512,
 * 2026-12-08). Both are off while the re-plan quota is unset. On the hosted
 * deploy no hosted re-plan reaches here at all: `deploy/vps/compose.yaml` sets
 * `OYL_INSTANCE_REFUSE_HOSTED_REPLANS: 'on'` (#3992), so every re-plan naming
 * `instance-hosted` is refused at its start (`jobs.ts`), on any key, as the
 * hosted privacy pages say a re-plan never goes to a hosted service (#4032).
 */
export function replanEngine(
  options: Pick<AgentEngineOptions, 'reads' | 'sources' | 'clock'>,
): ReplanEngine {
  return {
    async run(job, signal, emit, report) {
      const chosen = await modelForSource(job.source, job.athleteId, options.sources, job.id);
      if (!chosen.ok) return { kind: 'failed', why: chosen.failure };
      const outcome = await runReplanAgent({
        job: { athleteId: job.athleteId, input: job.input },
        model: chosen.model,
        reads: options.reads,
        clock: options.clock,
        signal,
        emit,
        waitedMilliseconds: job.waitedMilliseconds,
        ...(report === undefined ? {} : { report }),
      });
      return outcome.kind === 'kept' ? { kind: 'proposed', proposal: null } : outcome;
    },
    // #2841: the rider's own local model only, as a re-plan from them would ask it.
    async warm(athleteId, signal) {
      const chosen = await modelForSource('instance-local', athleteId, options.sources);
      if (!chosen.ok) return false;
      await warmReplanModel(chosen.model, signal);
      return true;
    },
  };
}
