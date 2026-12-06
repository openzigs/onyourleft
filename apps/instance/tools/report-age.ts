// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Report age at the tick, and race fairness over distance (#3751): races of
 * identical riders through the shipped room core on a virtual clock, with a
 * network delay added per rider. Not a test and not a gate, and it needs no
 * instance, no network and no account: `report-age-run.ts` says what is
 * modelled and what is the room's own.
 *
 *     node tools/report-age.ts [--rtt 10,100,250] [--races 20] [--seed 1]
 *       [--race-seconds 1200] [--sprint-on clock|frame] [--jitter 10]
 *       [--no-drafting] [--backdate 0,0,300] [--delay 300 --delay-on mapped|sent]
 *
 * **`--rtt`** is each rider's round trip in milliseconds, one rider a figure.
 * **`--delay`** puts the proposed uniform input delay in front of the room
 * (a model: nothing in the room is changed), by the report's mapped time or
 * by the instant it was truly sent. **`--backdate`** makes a rider a modified
 * client that stamps its reports that much older than they are.
 *
 * Prints ONE JSON object: the inputs, each rider's report age at the tick,
 * and every pair's finish gaps. It carries nothing of any person or machine.
 */

import { registerHooks } from 'node:module';

import { resolveExtensionless } from '../src/node-imports.ts';

registerHooks({ resolve: resolveExtensionless });

const { fairnessArguments, fairnessRun, USAGE } = await import('./report-age-run.ts');

try {
  const report = fairnessRun(fairnessArguments(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'the run failed'}\n${USAGE}`);
  process.exit(2);
}
