// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A worker for the group plan that answers **when the test says** — #3614.
 * jsdom has no `Worker`, so without one every suite here solves on its own
 * thread (`plan-solve.ts` §"Where there is no worker") and none can see a
 * plan being made. This stands where the platform's `Worker` does
 * (`vi.stubGlobal('Worker', HeldPlanWorker)`), keeps each request, and
 * answers one with the worker's own handler, on a **structured clone** each
 * way, as a real worker's messages are carried.
 *
 * ⚠️ A `-testing.ts` file, which `check-wiring.mjs` §`isTestSupport` reads as
 * test support rather than product code.
 */

import { groupPlanWorkerCore, type GroupPlanRequest, type GroupPlanWorkerLike } from './plan-solve';

export class HeldPlanWorker implements GroupPlanWorkerLike {
  /** Every worker made since {@link HeldPlanWorker.reset}, oldest first. */
  static made: HeldPlanWorker[] = [];

  /** How many solves workers have run: never on the page's own thread. */
  static solved = 0;

  static reset(): void {
    HeldPlanWorker.made = [];
    HeldPlanWorker.solved = 0;
  }

  /** The newest worker that has not been ended. */
  static live(): HeldPlanWorker | undefined {
    return HeldPlanWorker.made.findLast((worker) => !worker.ended);
  }

  /** Every request posted, oldest first, as the worker would receive it. */
  readonly asked: GroupPlanRequest[] = [];
  /** How many of {@link asked} have been answered. */
  answered = 0;
  ended = false;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor() {
    HeldPlanWorker.made.push(this);
  }

  postMessage(message: GroupPlanRequest): void {
    this.asked.push(structuredClone(message));
  }

  terminate(): void {
    this.ended = true;
  }

  /** Whether a request waits for its answer. */
  get waiting(): boolean {
    return this.answered < this.asked.length;
  }

  /**
   * Solve the oldest request not yet answered, and post its reply. As a
   * stopped worker's late message, where this worker was ended: the page's
   * side must take no notice.
   */
  answer(): void {
    const request = this.asked[this.answered];
    if (request === undefined) throw new Error('the worker was asked nothing more');
    this.answered += 1;
    HeldPlanWorker.solved += 1;
    const reply = groupPlanWorkerCore(request);
    this.onmessage?.({ data: structuredClone(reply) });
  }
}
