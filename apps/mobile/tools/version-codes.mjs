#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No release takes a `versionCode` that is spent** (#5101). Google Play refuses
 * an upload whose code it has already seen, and it says so only once the signed
 * bundle is made.
 *
 *   node apps/mobile/tools/version-codes.mjs [remote]
 *
 * Reads the code and name `build.gradle` declares, then every `v*` tag's own
 * `build.gradle`, and exits 1 where another version already has the code: a
 * tag's, or one {@link VERSION_CODES} keeps for a version with no tag. It also
 * exits 1 where the pair has no row of its own there.
 *
 * ⚠️ **It asks the remote for the tags** (`origin` unless one is named) and reads
 * them in a throwaway clone. CI's checkout is one commit deep and has no tags,
 * and a developer's clone has whichever it last fetched, so neither is evidence.
 * What it cannot see is a failure: no remote, no `v*` tag, a tag with no code to
 * read, or a release of the list whose tag is missing.
 *
 * It does not ask whether the code is the HIGHEST: a release branch may be
 * tagged above `main`, and `main` is right until its own next version.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GRADLE = 'apps/mobile/android/app/build.gradle';

/**
 * Every `versionCode` a version was given, lowest first (#4809). **Add a row,
 * never edit one whose build was uploaded.** A second upload of the same version
 * is a second row with the next code. `reserved` is a code kept for a version
 * that has no tag: nothing else may take it.
 *
 * @type {readonly { readonly name: string; readonly code: number; readonly reserved?: true }[]}
 */
export const VERSION_CODES = [
  { name: '0.9.0', code: 1 },
  { name: '0.10.0', code: 2 },
  // `release/0.10.1` (#5081): a fallback, not tagged and not sent out.
  { name: '0.10.1', code: 3, reserved: true },
  { name: '0.11.0', code: 4 },
  { name: '0.11.1', code: 5 },
];

/**
 * The version a `build.gradle` declares, or `undefined` when it does not state
 * exactly one code and one name.
 *
 * @param {string} gradle
 * @returns {{ name: string; code: number } | undefined}
 */
export function declaredVersion(gradle) {
  const codes = [...gradle.matchAll(/^\s*versionCode\s+(\d+)\s*$/gm)];
  const names = [...gradle.matchAll(/^\s*versionName\s+"([^"]+)"\s*$/gm)];
  if (codes.length !== 1 || names.length !== 1) return undefined;
  return { name: names[0][1], code: Number(codes[0][1]) };
}

/**
 * What is wrong with `current`, given the tags' own versions. Empty when nothing is.
 *
 * @param {{ name: string; code: number }} current
 * @param {readonly { tag: string; name: string; code: number }[]} tags
 * @param {typeof VERSION_CODES} recorded
 * @returns {string[]}
 */
export function versionCodeFaults(current, tags, recorded = VERSION_CODES) {
  const faults = [];
  if (!recorded.some(({ name, code }) => name === current.name && code === current.code)) {
    faults.push(
      `${current.name} with versionCode ${current.code} has no row in VERSION_CODES. Add it, with a code no other row has.`,
    );
  }
  for (const { name, code, reserved } of recorded) {
    if (code === current.code && name !== current.name) {
      faults.push(
        `versionCode ${code} is ${reserved ? 'kept for' : 'in the list as'} ${name}, and build.gradle gives it to ${current.name}.`,
      );
    }
    if (!reserved && name !== current.name && !tags.some((each) => each.tag === `v${name}`)) {
      faults.push(
        `The tag v${name} was not found, so the codes in use are not all known. If ${name} was never sent out, mark its row in VERSION_CODES reserved.`,
      );
    }
  }
  for (const { tag, name, code } of tags) {
    if (code === current.code && name !== current.name) {
      faults.push(
        `versionCode ${code} was used by the tag ${tag}, and build.gradle gives it to ${current.name}.`,
      );
    }
  }
  return faults;
}

/** Git's output, or a throw with what it said. */
function git(args, cwd) {
  const run = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    // A remote that wants a password is one this cannot read, not one to wait for.
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (run.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${(run.stderr || String(run.error ?? '')).trim()}`);
  }
  return run.stdout;
}

/**
 * The version each `v*` tag of `url` declares. Throws where it cannot tell.
 *
 * @param {string} url
 * @returns {{ tag: string; name: string; code: number }[]}
 */
export function taggedVersions(url) {
  const tags = git(['ls-remote', '--tags', '--refs', url, 'refs/tags/v*'], ROOT)
    .split('\n')
    .map((line) => line.split('\t')[1]?.slice('refs/tags/'.length))
    .filter((tag) => tag !== undefined && /^v\d/.test(tag));
  if (tags.length === 0) {
    throw new Error('the remote has no v* tag, so no used versionCode can be seen.');
  }
  const clone = mkdtempSync(join(tmpdir(), 'oyl-version-codes-'));
  try {
    git(['init', '--quiet', '--bare'], clone);
    git(['remote', 'add', 'origin', url], clone);
    const refs = tags.map((tag) => `refs/tags/${tag}:refs/tags/${tag}`);
    // No file contents but the ones `git show` then asks for.
    git(
      ['fetch', '--quiet', '--no-tags', '--depth=1', '--filter=blob:none', 'origin', ...refs],
      clone,
    );
    return tags.map((tag) => {
      const version = declaredVersion(git(['show', `refs/tags/${tag}:${GRADLE}`], clone));
      if (version === undefined) {
        throw new Error(`the tag ${tag} states no one versionCode and versionName.`);
      }
      return { tag, ...version };
    });
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

/**
 * @param {string} gradle
 * @param {string} url
 * @param {typeof VERSION_CODES} recorded
 * @returns {{ status: number; lines: string[] }}
 */
export function check(gradle, url, recorded = VERSION_CODES) {
  try {
    const current = declaredVersion(gradle);
    if (current === undefined) {
      throw new Error('build.gradle states no one versionCode and versionName.');
    }
    const tags = taggedVersions(url);
    const faults = versionCodeFaults(current, tags, recorded);
    if (faults.length > 0) return { status: 1, lines: faults };
    const seen = tags.map(({ tag, code }) => `${tag} (${code})`).join(', ');
    return {
      status: 0,
      lines: [`${current.name} has versionCode ${current.code}. Tags read: ${seen}.`],
    };
  } catch (error) {
    return { status: 1, lines: [`Cannot check the versionCode: ${error.message}`] };
  }
}

// ⚠️ Not a comparison of `process.argv[1]` with this file's URL: through a symlink
// the two differ, and the check would print nothing and pass.
if (import.meta.main) {
  let url = process.argv[2] ?? 'origin';
  try {
    url = git(['remote', 'get-url', url], ROOT).trim();
  } catch {
    // Not a remote's name: a URL or a path, which `ls-remote` then answers for.
  }
  const { status, lines } = check(readFileSync(join(ROOT, GRADLE), 'utf8'), url);
  for (const line of lines) {
    console.log(`${status === 0 ? '' : '::error::'}version-codes: ${line}`);
  }
  process.exitCode = status;
}
