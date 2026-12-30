// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The files a page of an earlier release may still ask for** — #5059, ADR
 * 0123 D-6.
 *
 * A static host replaces the whole site at once. A page opened before that,
 * whose worker had not finished its first install, still asks for its own
 * chunks by name, and a file that has gone is a view that never opens. So a
 * release is published with every file of the releases before it that it does
 * not have itself:
 *
 *     pnpm --filter @onyourleft/web run web-app:carry-over -- \
 *       --from <an earlier release's output> --into <this release's output>
 *
 * Run once for each earlier release. A file both have is this release's: the
 * document, the worker and the icons keep their names and are meant to change.
 * ⚠️ **A file named by its contents must not differ** — two releases with one
 * name for two sets of bytes would break whichever page asks for the other's,
 * so that stops the publication.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { filesUnder, namedByContents } from './web-app-build';

/** Copy into `into` what `from` has and it has not. Returns the names copied. */
export function carryOver(from: string, into: string): string[] {
  for (const directory of [from, into]) {
    if (!existsSync(join(directory, '_headers')) || !existsSync(join(directory, 'index.html'))) {
      throw new Error(`web-app:carry-over: ${directory} is not a build of the browser copy`);
    }
  }
  const missing: string[] = [];
  for (const name of filesUnder(from)) {
    const kept = join(into, name);
    if (!existsSync(kept)) {
      missing.push(name);
    } else if (
      namedByContents(name) &&
      Buffer.compare(readFileSync(join(from, name)), readFileSync(kept)) !== 0
    ) {
      throw new Error(`web-app:carry-over: ${name} is two different files in the two releases`);
    }
  }
  // Only once nothing was refused, so a refusal leaves `into` as it was.
  for (const name of missing) {
    mkdirSync(dirname(join(into, name)), { recursive: true });
    copyFileSync(join(from, name), join(into, name));
  }
  return missing;
}

/** `argv` after the script's own path; a bare `--` (pnpm's separator) is skipped. */
export function parseCarryOver(argv: readonly string[]): {
  readonly from: string;
  readonly into: string;
} {
  const values = new Map<string, string>();
  const words = argv.filter((word) => word !== '--');
  for (let at = 0; at < words.length; at += 2) {
    const flag = words[at] ?? '';
    const value = words[at + 1];
    if (flag !== '--from' && flag !== '--into') {
      throw new Error(`web-app:carry-over: unknown argument ${flag}`);
    }
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`web-app:carry-over: ${flag} needs a directory`);
    }
    values.set(flag, resolve(value));
  }
  const from = values.get('--from');
  const into = values.get('--into');
  if (from === undefined || into === undefined) {
    throw new Error('web-app:carry-over: --from and --into are both required');
  }
  return { from, into };
}

if (process.argv[1]?.endsWith('carry-over.ts') === true) {
  try {
    const { from, into } = parseCarryOver(process.argv.slice(2));
    console.log(
      `web-app:carry-over: ${String(carryOver(from, into).length)} files kept from ${from}`,
    );
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
