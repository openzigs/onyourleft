// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The client of `apps/instance/deploy/vps/smoke.sh` (#3729). Not a test and
 * not a gate on its own: `smoke.sh` runs it inside the instance image, on the
 * VPS deploy's network, through Caddy, one step per container.
 *
 *     node tools/vps-smoke.ts keys --count <n> --out <file>
 *     node tools/vps-smoke.ts requests --url https://… --path /health \
 *       [--method POST] [--count 1] [--challenge] [--header 'Name: value']… \
 *       [--read <response header>]…
 *     node tools/vps-smoke.ts joins --url https://… --keys <file> --tries <n>
 *     node tools/vps-smoke.ts ride --url https://… --room <id> --keys <file> \
 *       --seconds <n> [--report] [--mark-after <seconds>] [--ready-file <file>]
 *     node tools/vps-smoke.ts refused --url https://… --room <id>
 *
 * Each prints ONE JSON object of counts and booleans, never a token, a key
 * or an address. `keys` prints the public keys, one a line, for the
 * operator's `load-accounts add`; the private keys stay in `<file>`.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';

import { resolveExtensionless } from '../src/node-imports.ts';

registerHooks({ resolve: resolveExtensionless });

const { newRiderKeys } = await import('./race-load-run.ts');
const { challengeBody, joins, refusedSocket, requests, ride } = await import('./vps-smoke-run.ts');

const args = process.argv.slice(3);

function arg(name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

function all(name: string): string[] {
  return args.flatMap((value, index) => (value === name ? [args[index + 1] ?? ''] : []));
}

function need(name: string): string {
  const value = arg(name);
  if (value === undefined) {
    process.stderr.write(`vps-smoke: ${name} is required\n`);
    process.exit(2);
  }
  return value;
}

function count(name: string, fallback: number): number {
  const value = Number(arg(name) ?? fallback);
  if (!Number.isInteger(value) || value < 0) {
    process.stderr.write(`vps-smoke: ${name} must be a whole number\n`);
    process.exit(2);
  }
  return value;
}

async function keysFrom(file: string): Promise<{ publicKey: string; privateKey: string }[]> {
  return JSON.parse(await readFile(file, 'utf8')) as { publicKey: string; privateKey: string }[];
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

switch (process.argv[2]) {
  case 'keys': {
    const keys = await newRiderKeys(count('--count', 1));
    await writeFile(need('--out'), `${JSON.stringify(keys)}\n`, { mode: 0o600, flag: 'wx' });
    process.stdout.write(`${keys.map((key) => key.publicKey).join('\n')}\n`);
    break;
  }
  case 'requests': {
    const headers: Record<string, string> = {};
    for (const header of all('--header')) {
      const colon = header.indexOf(':');
      if (colon > 0) headers[header.slice(0, colon).trim()] = header.slice(colon + 1).trim();
    }
    print(
      await requests({
        url: need('--url'),
        path: need('--path'),
        method: arg('--method') === 'POST' ? 'POST' : 'GET',
        count: count('--count', 1),
        headers,
        read: all('--read'),
        ...(args.includes('--challenge') ? { body: challengeBody } : {}),
      }),
    );
    break;
  }
  case 'joins':
    print(
      await joins({
        url: need('--url'),
        keys: await keysFrom(need('--keys')),
        tries: count('--tries', 1),
      }),
    );
    break;
  case 'ride': {
    const readyFile = arg('--ready-file');
    print(
      await ride({
        url: need('--url'),
        roomId: need('--room'),
        keys: await keysFrom(need('--keys')),
        seconds: count('--seconds', 30),
        report: args.includes('--report'),
        markAfterSeconds: count('--mark-after', 0),
        onWelcomed: () => {
          process.stderr.write('vps-smoke: every rider is in\n');
          if (readyFile !== undefined) void writeFile(readyFile, 'in\n');
        },
      }),
    );
    break;
  }
  case 'refused':
    print(await refusedSocket({ url: need('--url'), roomId: need('--room') }));
    break;
  default:
    process.stderr.write(
      'usage: node tools/vps-smoke.ts keys|requests|joins|ride|refused … (the file header says each)\n',
    );
    process.exit(2);
}
