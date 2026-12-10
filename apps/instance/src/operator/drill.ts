// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerHooks } from 'node:module';

import { resolveExtensionless } from '../node-imports.ts';

/**
 * `node src/operator/drill.ts <command> …` — the restore drill's client
 * (#3731): `keygen`, `enroll`, `confirm` (#3910), `read-back` and `room` (#3862).
 * `drill-client.ts` says what each does. `restore-drill.sh` runs `read-back`
 * and `room` in the instance's own image, against the restored instance. The resolve hook goes first, as in `cli.ts`.
 */

registerHooks({ resolve: resolveExtensionless });

const { runDrill } = await import('./drill-client.ts');

async function readStandardInput(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Uint8Array[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Uint8Array);
  return new TextDecoder().decode(Buffer.concat(chunks));
}

process.exitCode = await runDrill(process.argv.slice(2), {
  out: { line: (text) => process.stdout.write(`${text}\n`) },
  stdin: readStandardInput,
});
