// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The many-rooms load run (#792): many rooms of mixed size and kind, ridden at
 * once through the instance's public address with the real protocol, and the
 * instance's own `/metrics` read beside them. Not a test and not a gate, and
 * not run in CI (#771): it needs a running instance, its rooms and its load
 * accounts. `load-run.ts` holds the code.
 *
 *     pnpm --filter @onyourleft/instance run load -- plan --rooms 20 --riders 5 [--kind ride]
 *     pnpm --filter @onyourleft/instance run load -- plan --mix 20x5:ride,2x50:race [--minutes 60]
 *     pnpm --filter @onyourleft/instance run load -- keys --riders <total> --out <file>
 *     pnpm --filter @onyourleft/instance run load -- --rooms 20 --riders 5 --minutes 60 \
 *       --url https://… --keys <file> [--kind ride] [--metrics-token-file <file>] \
 *       [--metrics-url http://127.0.0.1:<port>] [--out <file>]
 *
 * **`plan`** prints, for the same `--rooms/--riders/--mix/--kind/--minutes`,
 * the total riders and the operator's `room-open` lines to run ON the box.
 * **`keys`** writes that many device keys (mode 600) and prints their public
 * keys for `load-accounts add`; run `load-accounts erase` after, and check it
 * prints `remaining: 0`. **The run** (no sub-command, or `ride`) rides every
 * room for `--minutes` (a race room ends sooner only if a rider reaches the
 * line, which `plan`'s length prevents) and reads `/metrics` at 5, 20 and 60
 * minutes and at the end when given the operator's token in a file. A hosted
 * instance answers `/metrics` 404 on its public address: forward its port over
 * SSH and give `--metrics-url`, which only `/metrics` is read from.
 *
 * Prints ONE JSON object, and writes it to `--out` too. It carries no token,
 * no athlete id, no display name, no coordinate and no address.
 */

import { open, readFile, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';

import { resolveExtensionless } from '../src/node-imports.ts';

registerHooks({ resolve: resolveExtensionless });

const { newRiderKeys } = await import('./race-load-run.ts');
const {
  loadRun,
  parseMix,
  planRooms,
  raceLengthMetres,
  ridersIn,
  roomOpenCommands,
  sampleTimesMs,
} = await import('./load-run.ts');

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

const USAGE =
  'usage: node tools/load.ts plan (--rooms <n> --riders <m> | --mix 20x5:ride,2x50:race) [--kind race|ride] [--minutes 60]\n' +
  '       node tools/load.ts keys --riders <total> --out <file>\n' +
  '       node tools/load.ts [ride] (--rooms <n> --riders <m> | --mix …) --minutes <t> --url https://… --keys <file>\n' +
  '                          [--kind race|ride] [--metrics-token-file <file> [--metrics-url http://127.0.0.1:<port>]]\n' +
  '                          [--name Load] [--out <file>]\n';

function fail(message: string): never {
  process.stderr.write(`${message}\n${USAGE}`);
  process.exit(2);
}

/** The plan from `--mix`, or from `--rooms` and `--riders`. */
function plan() {
  const kind = arg('--kind') ?? 'race';
  if (kind !== 'race' && kind !== 'ride') fail('--kind is race or ride');
  const mix = arg('--mix');
  try {
    const groups =
      mix !== undefined
        ? parseMix(mix, kind)
        : parseMix(`${arg('--rooms') ?? ''}x${arg('--riders') ?? ''}`, kind);
    return planRooms(groups, arg('--prefix') ?? 'load');
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

function minutes(fallback?: number): number {
  const text = arg('--minutes');
  const value = text === undefined ? fallback : Number(text);
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    fail('--minutes must be a positive number');
  }
  return value;
}

// `pnpm run load -- …` may pass the `--` itself on.
if (process.argv[2] === '--') process.argv.splice(2, 1);
const command = process.argv[2] ?? '';
if (command === 'plan') {
  const rooms = plan();
  const length = raceLengthMetres(minutes(60));
  process.stdout.write(
    `# ${String(rooms.length)} rooms, ${String(ridersIn(rooms))} riders. Run on the box:\n` +
      `${roomOpenCommands(rooms, length).join('\n')}\n`,
  );
} else if (command === 'keys') {
  const riders = Number(arg('--riders'));
  const out = arg('--out');
  if (!Number.isInteger(riders) || riders < 1 || out === undefined)
    fail('keys needs --riders and --out');
  const keys = await newRiderKeys(riders);
  await writeFile(out, `${JSON.stringify(keys)}\n`, { mode: 0o600, flag: 'wx' });
  process.stdout.write(`${keys.map((key) => key.publicKey).join('\n')}\n`);
} else if (command === 'ride' || command.startsWith('--')) {
  const rooms = plan();
  const url = arg('--url');
  const keysFile = arg('--keys');
  if (url === undefined || keysFile === undefined) fail('the run needs --url and --keys');
  const length = minutes();
  const keys: unknown = JSON.parse(await readFile(keysFile, 'utf8'));
  if (
    !Array.isArray(keys) ||
    !keys.every(
      (key: unknown) =>
        typeof key === 'object' &&
        key !== null &&
        typeof (key as { publicKey?: unknown }).publicKey === 'string' &&
        typeof (key as { privateKey?: unknown }).privateKey === 'string',
    )
  ) {
    fail('the keys file must hold an array of { publicKey, privateKey }');
  }
  const tokenFile = arg('--metrics-token-file');
  const metricsToken =
    tokenFile === undefined ? undefined : (await readFile(tokenFile, 'utf8')).trim();
  const maximumMs = length * 60_000;
  // Claimed before the run: an existing file must not cost an hour's result.
  const out = arg('--out');
  const outFile = out === undefined ? undefined : await open(out, 'wx');
  const metricsUrl = arg('--metrics-url');
  const report = await loadRun({
    url,
    plan: rooms,
    keys: keys as { publicKey: string; privateKey: string }[],
    namePrefix: arg('--name') ?? 'Load',
    maximumMs,
    ...(metricsToken === undefined ? {} : { metricsToken }),
    ...(metricsUrl === undefined ? {} : { metricsUrl }),
    sampleAtMs: sampleTimesMs(maximumMs),
  });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  process.stdout.write(text);
  await outFile?.writeFile(text);
  await outFile?.close();
} else {
  fail(command === '' ? 'name a sub-command, or start with --rooms' : `no sub-command ${command}`);
}
