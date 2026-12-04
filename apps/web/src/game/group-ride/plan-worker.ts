// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The group plan's worker** — #3614. `plan-solve.ts` says what it does and
 * why it is here: this file only hands each message to that module's
 * {@link groupPlanWorkerCore} and posts the reply. Nothing is fetched, stored
 * or logged, and nothing here reaches a trainer.
 *
 * @unwired A dedicated worker is a **second entry point**: Vite bundles it
 * from the `new Worker(new URL('./plan-worker.ts', import.meta.url))` in
 * `plan-solve.ts` §`realGroupPlanWorker`, and the page reaches it through that
 * URL rather than an import, so `check:wiring`'s walk from `index.html` can
 * never reach it (`docs/agents/wiring-gate.md` on `offline/sw.ts`). What it
 * runs is `groupPlanWorkerCore`, which `plan-solve.test.ts` drives through
 * this file's own handler.
 */

import { groupPlanWorkerCore, type GroupPlanReply } from './plan-solve';

/** The slice of a dedicated worker's scope this file uses. */
interface GroupPlanWorkerScope {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: GroupPlanReply): void;
}

const scope = globalThis as unknown as GroupPlanWorkerScope;

scope.onmessage = ({ data }) => {
  const reply = groupPlanWorkerCore(data);
  if (reply !== undefined) scope.postMessage(reply);
};
