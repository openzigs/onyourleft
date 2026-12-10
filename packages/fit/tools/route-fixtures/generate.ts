// SPDX-License-Identifier: Apache-2.0

/**
 * Write the route course fixtures to `src/route/fixtures/` — #2740.
 *
 *     pnpm --filter @onyourleft/fit run route-fixtures:generate
 *
 * Adds and overwrites; never deletes, for `tools/fixture-corpus/generate.ts`'s
 * reason: a file in that directory nobody generated may be a real ride file
 * (ADR 0004 decision G), and `course-fixtures.test.ts` names it rather than this
 * tidying it away. A changed `.fit` file also needs its SHA-256 updated in
 * `ASSETS.toml`, which this prints.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildRouteFixtures, ROUTE_FIXTURES_DIRECTORY } from './course-fixtures';

mkdirSync(ROUTE_FIXTURES_DIRECTORY, { recursive: true });
const lines: string[] = [];
for (const fixture of buildRouteFixtures()) {
  writeFileSync(join(ROUTE_FIXTURES_DIRECTORY, fixture.name), fixture.bytes);
  const sha256 = createHash('sha256').update(fixture.bytes).digest('hex');
  lines.push(`${fixture.name}  ${String(fixture.bytes.length)} bytes  sha256 ${sha256}`);
}
process.stdout.write(`${lines.join('\n')}\n`);
