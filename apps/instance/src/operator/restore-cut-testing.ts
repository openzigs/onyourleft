// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A restore that is cut short** (#5164): loaded into the operator's own
 * process with `node --import`, before the CLI, it numbers every change the
 * command makes to files through `node:fs/promises` and, at the one it is
 * told, kills the process or makes that change fail.
 *
 * A kill is a real one (`SIGKILL`): no `catch` and no `finally` of the command
 * runs, as when a box loses its power or a container is stopped. A copy is
 * killed with half of its file written.
 *
 * It is told by the query of its own address, so that no environment variable is:
 *
 * - `steps`: a file each step's name is added to, one a line.
 * - `kill`: the number of the step to be killed at, from 1.
 * - `fail`: the number of the step that fails with `EACCES`.
 * - `fail-from`: the number of the step from which all of them do,
 *   for a rename, which the command tries again.
 * - `mount`: a path that the system's list of mounts then holds.
 */

import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

const told = new URL(import.meta.url).searchParams;
const killAt = Number(told.get('kill') ?? 0);
const failAt = Number(told.get('fail') ?? 0);
const failFrom = Number(told.get('fail-from') ?? Infinity);
const steps = told.get('steps');
let count = 0;

/** Count a step, and end or fail here if it is the one. `half` is what a kill leaves done. */
function step(name: string, half: () => void = () => undefined): void {
  count += 1;
  if (steps !== null) appendFileSync(steps, `${name}\n`);
  if (count === killAt) {
    half();
    process.kill(process.pid, 'SIGKILL');
  }
  if (count === failAt || count >= failFrom) {
    throw Object.assign(new Error('EACCES: refused by the test'), { code: 'EACCES' });
  }
}

const { cp, open, readFile, rename, rm } = promises;

const mount = told.get('mount');
if (mount !== null) {
  promises.readFile = ((path: string, options: BufferEncoding) =>
    path === '/proc/self/mountinfo'
      ? Promise.resolve(
          `1 0 8:1 / / rw - ext4 a rw\n2 1 8:1 /v ${mount.replaceAll(' ', String.raw`\040`)} rw - ext4 a rw\n`,
        )
      : readFile(path, options)) as typeof promises.readFile;
}

promises.rm = async (path, options) => {
  step(`rm ${basename(String(path))}`);
  await rm(path, options);
};
promises.rename = async (from, to) => {
  step(`rename ${basename(String(from))} to ${basename(String(to))}`);
  await rename(from, to);
};
promises.cp = async (from, to, options) => {
  step(`cp to ${basename(String(to))}`, () => {
    if (!statSync(from).isFile()) return;
    const whole = readFileSync(from);
    writeFileSync(String(to), whole.subarray(0, Math.floor(whole.length / 2)));
  });
  await cp(from, to, options);
};
promises.open = async (path, flags, mode) => {
  const file = await open(path, flags, mode);
  const sync = file.sync.bind(file);
  file.sync = async () => {
    // A blob, and the folders of blobs, are named by a hash.
    const name = basename(String(path));
    step(`sync ${/^[0-9a-f]{2,}$/.test(name) ? 'blobs' : name}`);
    await sync();
  };
  return file;
};
syncBuiltinESMExports();
