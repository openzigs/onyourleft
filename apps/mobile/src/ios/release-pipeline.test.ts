// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS release workflow, `.github/workflows/ios-release.yml` (#1778), read
 * and executed in the style of `../android/release-pipeline.test.ts`.
 *
 * ⚠️ **The workflow is run by hand and is not a required check**, so nothing
 * but this file looks at it between runs. Two halves:
 *
 * 1. **Read as text.** {@link workflowProblems} is every way the file is not
 *    the workflow #1778 asked for: a trigger other than `workflow_dispatch`, a
 *    runner other than exactly `macos-latest`, an action not pinned to a
 *    commit, `pull_request_target` anywhere, a secret a `run:` step prints, no
 *    selected Xcode, the Xcode floor after the archive, the key left on disk
 *    when a step fails, anything published, and the signed product not read
 *    back. It is empty for the committed file, and each case below feeds it
 *    an altered copy and expects exactly the one problem the change makes.
 * 2. **Executed.** The version check, the key step, the export step, the key
 *    removal and the web build are lifted out of the workflow and run under
 *    the shell the runner uses, against throwaway trees and stub tools, so
 *    each refusal is seen to fire rather than read as an `exit 1` that may be
 *    unreachable.
 *
 * ⚠️ **What this cannot say**: whether Apple signs the app. That is the
 * workflow's own run on `main`, which `apps/mobile/RELEASE.md` §14 records.
 * The read-back of the signed `.ipa` is `tools/ios-ci.mjs signed-ipa`, and its
 * decisions are tested in `tools/ios-ci.test.mjs`.
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** The repository root, resolved from this file rather than from `cwd`. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf8');

const WORKFLOW = read('.github', 'workflows', 'ios-release.yml');
const RULES = read('.github', 'workflows', 'rules.yml');
const PBXPROJ = read('apps', 'mobile', 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');

/** The workflow with every comment line taken out, so prose cannot satisfy a check. */
const uncommented = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

/** One step of the `build` job: its lines, and its `name:` or `uses:` if it has one. */
interface Step {
  readonly name: string | undefined;
  readonly uses: string | undefined;
  readonly lines: readonly string[];
}

/** Every step, in order: each begins at a `      - ` line under `steps:`. */
function stepsOf(workflow: string): Step[] {
  const lines = uncommented(workflow).split('\n');
  const steps: Step[] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    if (/^ {6}- /.test(line)) {
      current = [line];
      steps.push({ name: undefined, uses: undefined, lines: current });
    } else if (current !== null && (line.trim() === '' || /^ {8,}/.test(line))) {
      current.push(line);
    } else {
      current = null;
    }
  }
  return steps.map((step) => {
    const text = step.lines.join('\n');
    return {
      name: /^ {6}- name: (.+)$|^ {8}name: (.+)$/m.exec(text)?.slice(1).find(Boolean)?.trim(),
      uses: /^ {6}- uses: (\S+)$|^ {8}uses: (\S+)$/m.exec(text)?.slice(1).find(Boolean),
      lines: step.lines,
    };
  });
}

/** A step's `run:` script: the literal block, or the one line. Empty when it has none. */
function scriptOf(step: Step): string {
  const runAt = step.lines.findIndex((line) => /^ {6,8}(- )?run: /.test(line));
  if (runAt === -1) return '';
  const runLine = step.lines[runAt] ?? '';
  if (!/run: \|\s*$/.test(runLine)) return runLine.replace(/^.*?run: /, '');
  const indent = runLine.length - runLine.trimStart().length;
  const body: string[] = [];
  for (const line of step.lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.length - line.trimStart().length <= indent) break;
    body.push(line.slice(indent + 2));
  }
  return body.join('\n');
}

/** The environment variables a step maps from `secrets`. */
function secretVariables(step: Step): string[] {
  return step.lines.flatMap((line) => {
    const match = /^ {10}(\w+): \$\{\{ secrets\.\w+ \}\}\s*$/.exec(line);
    return match?.[1] === undefined ? [] : [match[1]];
  });
}

/** The file the key is written to, as the key step names it. */
const KEY_FILE = '${RUNNER_TEMP}/AuthKey.p8';

/**
 * Every line of a `run:` script that would put a secret in the log.
 *
 * A line leaks when it prints (`echo`, `printf`, `cat`, `tee`) a variable the
 * step maps from `secrets` and does not send it to a file under
 * `${RUNNER_TEMP}`; when a heredoc that goes to the log carries one; when it
 * prints the key file; and anywhere `set -x` traces the script. ⚠️ Line-based:
 * a secret laundered through a second variable is beyond it, which is why the
 * steps also reach the secrets only through `env:`.
 */
function leaks(script: string, secrets: readonly string[]): string[] {
  const found: string[] = [];
  const refers = (line: string): boolean =>
    /\$\{!/.test(line) || secrets.some((name) => new RegExp(`\\$\\{?${name}\\b`).test(line));
  const prints = (line: string): boolean => /\b(echo|printf|cat|tee)\b/.test(line);
  const toTempFile = (line: string): boolean => /(^|[^0-9&>])>\s*"\$\{RUNNER_TEMP\}\//.test(line);
  let heredoc: { readonly end: string; readonly toLog: boolean } | null = null;
  for (const line of script.split('\n')) {
    if (heredoc !== null) {
      if (line.trim() === heredoc.end) heredoc = null;
      else if (heredoc.toLog && refers(line)) found.push(line.trim());
      continue;
    }
    if (/\bset\s+(-\w*x|-o\s+xtrace)\b/.test(line)) found.push(line.trim());
    const opener = /<<-?\s*'?(\w+)'?/.exec(line);
    if (opener?.[1] !== undefined) {
      heredoc = { end: opener[1], toLog: prints(line) && !toTempFile(line) };
    }
    if (prints(line) && refers(line) && !toTempFile(line)) found.push(line.trim());
    if (
      line.includes(KEY_FILE) &&
      (/\b(cat|tee|head|tail|base64|xxd|od|strings)\b/.test(line) ||
        (/\bgrep\b/.test(line) && !/\bgrep -q\b/.test(line)))
    ) {
      found.push(line.trim());
    }
  }
  return found;
}

/** The line DEVELOPER_DIR is set on in a job, or undefined. */
const developerDir = (text: string): string | undefined =>
  /^ {6}DEVELOPER_DIR: (\S+)$/m.exec(uncommented(text))?.[1];

/** The action names this workflow may use. Anything else could publish. */
const ALLOWED_ACTIONS = ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact'];

/** Commands that send a build somewhere, which this workflow must never run. */
const PUBLISHERS = [
  /\bgh release\b/,
  /\baltool\b/,
  /\bnotarytool\b/,
  /\biTMSTransporter\b/,
  /\bfastlane\b/,
  /<string>upload<\/string>/,
];

const VERSION_STEP = "Check the release tag names the app's version";
const KEY_STEP = 'Write the App Store Connect key';
const EXPORT_STEP = 'Export the signed .ipa';
const REMOVE_STEP = 'Remove the App Store Connect key';

/**
 * Every reason the workflow is not the one #1778 asked for. Empty on the
 * committed file.
 */
function workflowProblems(workflow: string): string[] {
  const problems: string[] = [];
  const code = uncommented(workflow);

  // The trigger: the `on:` block's keys, exactly `workflow_dispatch`.
  const on = /^on:\n((?:[ \t]+[^\n]*\n|\n)+)/m.exec(code)?.[1] ?? '';
  const triggers = [...on.matchAll(/^ {2}([\w-]+):/gm)].map((match) => match[1]);
  if (triggers.join(',') !== 'workflow_dispatch') {
    problems.push(`the triggers are [${triggers.join(', ')}], not workflow_dispatch alone`);
  }

  // `pull_request_target` anywhere at all, comments included.
  if (workflow.includes('pull_request_target')) problems.push('pull_request_target appears');

  const permissions = (/^permissions:\n((?:[ \t]+\S[^\n]*\n)+)/m.exec(code)?.[1] ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (permissions.join(',') !== 'contents: read') {
    problems.push(`the permissions are [${permissions.join(', ')}], not contents: read`);
  }

  const runners = [...code.matchAll(/^\s+runs-on:\s*(.+)$/gm)].map((match) => match[1]?.trim());
  if (runners.length === 0) problems.push('no job names a runner');
  for (const runner of runners) {
    if (runner !== 'macos-latest') problems.push(`runs-on is ${String(runner)}, not macos-latest`);
  }

  const uses = [...code.matchAll(/^\s+(?:- )?uses:\s*(\S+)\s*$/gm)].map((match) => match[1] ?? '');
  if (uses.length === 0) problems.push('the workflow uses no action at all');
  for (const action of uses) {
    if (!/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/.test(action)) {
      problems.push(`${action} is not pinned to a commit`);
    }
    const name = action.split('@')[0] ?? '';
    if (!ALLOWED_ACTIONS.includes(name)) problems.push(`${name} is not an action this may use`);
  }

  const selected = developerDir(workflow);
  if (selected === undefined) problems.push('the job selects no Xcode through DEVELOPER_DIR');
  else if (selected !== developerDir(RULES)) {
    problems.push(`the job selects ${selected}, not rules.yml's ${String(developerDir(RULES))}`);
  }

  const steps = stepsOf(workflow);
  const index = (predicate: (step: Step) => boolean): number => steps.findIndex(predicate);
  const named = (name: string): number => index((step) => step.name === name);
  const running = (needle: string): number => index((step) => scriptOf(step).includes(needle));

  for (const step of steps) {
    const script = scriptOf(step);
    if (script.includes('${{ secrets.')) {
      problems.push(`the ${String(step.name)} step pastes a secret into its script`);
    }
    for (const line of leaks(script, secretVariables(step))) {
      problems.push(`the ${String(step.name)} step prints a secret: ${line}`);
    }
    for (const publisher of PUBLISHERS) {
      if (publisher.test(script)) problems.push(`the ${String(step.name)} step publishes`);
    }
  }

  const xcode = running('node apps/mobile/tools/ios-ci.mjs xcode');
  const archive = running(' archive');
  const write = named(KEY_STEP);
  const exportAt = named(EXPORT_STEP);
  const remove = named(REMOVE_STEP);
  const readBack = running('node apps/mobile/tools/ios-ci.mjs signed-ipa ');
  const upload = index((step) => step.uses?.startsWith('actions/upload-artifact@') === true);

  if (archive === -1) problems.push('nothing archives the app');
  if (xcode === -1 || (archive !== -1 && xcode > archive)) {
    problems.push('the Xcode floor is not checked before the archive');
  }
  if (
    !/CODE_SIGNING_ALLOWED=NO/.test(scriptOf(steps[archive] ?? { name: '', uses: '', lines: [] }))
  ) {
    problems.push('the archive is not built unsigned');
  }
  if (write === -1 || exportAt !== write + 1) {
    problems.push('the key is not written immediately before the export');
  }
  const removal = steps[remove];
  if (removal === undefined || remove !== exportAt + 1) {
    problems.push('the key is not removed immediately after the export');
  } else {
    if (!removal.lines.some((line) => /^ {8}if: always\(\)\s*$/.test(line))) {
      problems.push('the key removal does not run when a step before it fails');
    }
    if (!scriptOf(removal).includes(`rm -f "${KEY_FILE}"`)) {
      problems.push('the key removal does not remove the file the key is written to');
    }
  }
  if (!scriptOf(steps[write] ?? { name: '', uses: '', lines: [] }).includes(`> "${KEY_FILE}"`)) {
    problems.push('the key step does not write the key file');
  }
  if (readBack === -1 || readBack < exportAt || (upload !== -1 && readBack > upload)) {
    problems.push('the signed product is not read back between the export and the upload');
  }
  const uploaded = steps[upload]?.lines.find((line) => /^ {10}path: /.test(line))?.trim();
  if (uploaded === undefined || !uploaded.endsWith('/export/App.ipa')) {
    problems.push(`the artefact is ${String(uploaded)}, not the exported .ipa`);
  }
  const readPath = /ios-ci\.mjs signed-ipa "([^"]+)"/.exec(code)?.[1];
  if (readPath !== '${RUNNER_TEMP}/export/App.ipa') {
    problems.push(`the read-back reads ${String(readPath)}, which the export does not write`);
  }
  return problems;
}

describe('the iOS release workflow, read as text (#1778)', () => {
  it('is the workflow the issue asked for', () => {
    expect(workflowProblems(WORKFLOW)).toEqual([]);
  });

  /** Apply a change, insist it changed something, and return the problems. */
  const after = (change: (text: string) => string): string[] => {
    const altered = change(WORKFLOW);
    expect(altered, 'the change altered nothing').not.toBe(WORKFLOW);
    return workflowProblems(altered);
  };

  it('goes red on a trigger other than workflow_dispatch', () => {
    expect(after((text) => text.replace(/^on:\n/m, "on:\n  push:\n    tags: ['v*']\n"))).toEqual([
      'the triggers are [push, workflow_dispatch], not workflow_dispatch alone',
    ]);
  });

  it('goes red on any runner label but macos-latest, billed ones first', () => {
    for (const label of [
      'macos-latest-xlarge',
      'macos-latest-large',
      'macos-26',
      'ubuntu-latest',
    ]) {
      expect(
        after((text) => text.replace(/^ {4}runs-on: macos-latest$/m, `    runs-on: ${label}`)),
        label,
      ).toEqual([`runs-on is ${label}, not macos-latest`]);
    }
  });

  it('goes red on an action pinned to a tag', () => {
    expect(
      after((text) => text.replace(/(uses: actions\/setup-node@)[0-9a-f]{40}/, '$1v7')),
    ).toEqual(['actions/setup-node@v7 is not pinned to a commit']);
  });

  it('goes red on pull_request_target anywhere, a comment included', () => {
    expect(after((text) => text.replace(/^name: /m, '# pull_request_target\nname: '))).toEqual([
      'pull_request_target appears',
    ]);
  });

  it('goes red on a secret echoed by a run step', () => {
    expect(
      after((text) =>
        text.replace(
          '          if ! xcodebuild -exportArchive',
          '          echo "id ${ASC_KEY_ID}"\n          if ! xcodebuild -exportArchive',
        ),
      ),
    ).toEqual([`the ${EXPORT_STEP} step prints a secret: echo "id \${ASC_KEY_ID}"`]);
  });

  it('goes red on the key file printed, a secret pasted into a script, or a trace', () => {
    expect(after((text) => text.replace("grep -q 'PRIVATE KEY'", "grep 'PRIVATE KEY'"))).toEqual([
      `the ${KEY_STEP} step prints a secret: if ! grep 'PRIVATE KEY' "\${RUNNER_TEMP}/AuthKey.p8"; then`,
    ]);
    expect(
      after((text) =>
        text.replace(
          '-authenticationKeyID "${ASC_KEY_ID}"',
          '-authenticationKeyID "${{ secrets.ASC_KEY_ID }}"',
        ),
      ),
    ).toEqual([`the ${EXPORT_STEP} step pastes a secret into its script`]);
    expect(
      after((text) => text.replace('          umask 077', '          set -x\n          umask 077')),
    ).toEqual([`the ${KEY_STEP} step prints a secret: set -x`]);
  });

  it('goes red on a heredoc carrying a secret to the log', () => {
    expect(
      after((text) =>
        text.replace('cat > "${RUNNER_TEMP}/ExportOptions.plist" <<PLIST', 'cat <<PLIST'),
      ),
    ).toEqual([`the ${EXPORT_STEP} step prints a secret: <string>\${APPLE_TEAM_ID}</string>`]);
  });

  it('asks for read access and nothing else', () => {
    expect(after((text) => text.replace('  contents: read\n', '  contents: write\n'))).toEqual([
      'the permissions are [contents: write], not contents: read',
    ]);
  });

  it('selects the same Xcode as the pull-request build, and checks the floor before the archive', () => {
    expect(developerDir(WORKFLOW)).toMatch(
      /^\/Applications\/Xcode_\d+(\.\d+)*\.app\/Contents\/Developer$/,
    );
    expect(after((text) => text.replace(/^ {6}DEVELOPER_DIR: .*\n/m, ''))).toEqual([
      'the job selects no Xcode through DEVELOPER_DIR',
    ]);
    expect(after((text) => text.replace(/Xcode_[\d.]+\.app/, 'Xcode_26.0.app'))).toEqual([
      `the job selects /Applications/Xcode_26.0.app/Contents/Developer, not rules.yml's ${String(developerDir(RULES))}`,
    ]);
    expect(
      after((text) =>
        text.replace(
          /^ {8}run: node apps\/mobile\/tools\/ios-ci\.mjs xcode\n/m,
          '        run: echo skipped\n',
        ),
      ),
    ).toEqual(['the Xcode floor is not checked before the archive']);
  });

  it('deletes the key in a step that always runs, straight after the export', () => {
    expect(
      after((text) =>
        text.replace(/(- name: Remove the App Store Connect key\n) {8}if: always\(\)\n/, '$1'),
      ),
    ).toEqual(['the key removal does not run when a step before it fails']);
    expect(
      after((text) =>
        text.replace('rm -f "${RUNNER_TEMP}/AuthKey.p8"', 'rm -f "${RUNNER_TEMP}/Other.p8"'),
      ),
    ).toEqual(['the key removal does not remove the file the key is written to']);
  });

  it('publishes nothing: the .ipa is a workflow artefact only', () => {
    expect(
      after((text) => text.replace('<string>export</string>', '<string>upload</string>')),
    ).toEqual([`the ${EXPORT_STEP} step publishes`]);
    expect(
      after(
        (text) =>
          `${text}      - uses: softprops/action-gh-release@8a0cd651e5b2365bd640854a3fa5dfc70e4875f3\n`,
      ),
    ).toEqual(['softprops/action-gh-release is not an action this may use']);
  });

  it('reads the signed product back before the artefact is kept', () => {
    expect(
      after((text) =>
        text.replace(
          /^ {8}run: node apps\/mobile\/tools\/ios-ci\.mjs signed-ipa .*\n/m,
          '        run: echo skipped\n',
        ),
      ),
    ).toEqual([
      'the signed product is not read back between the export and the upload',
      'the read-back reads undefined, which the export does not write',
    ]);
  });
});

// --- Executed -------------------------------------------------------------------

/** A step's script by name, failing rather than returning nothing. */
function stepScript(name: string): string {
  const step = stepsOf(WORKFLOW).find((candidate) => candidate.name === name);
  expect(step, `ios-release.yml has no step named ${name}`).toBeDefined();
  const script = scriptOf(step ?? { name: '', uses: '', lines: [] });
  expect(script.trim(), `extracted nothing from the ${name} step`).not.toBe('');
  return script;
}

interface Run {
  readonly status: number;
  readonly log: string;
}

/**
 * Run a step as the runner does: `bash --noprofile --norc -eo pipefail` is
 * GitHub's documented default for a `run:` step, from `cwd`, with `bin` ahead
 * of a fixed system PATH so a stub answers instead of any real tool.
 */
function runStep(
  name: string,
  cwd: string,
  bin: string,
  environment: Readonly<Record<string, string>>,
): Run {
  const script = join(cwd, 'step.sh');
  writeFileSync(script, stepScript(name));
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
    cwd,
    encoding: 'utf8',
    env: { ...environment, PATH: `${bin}:/usr/bin:/bin` },
  });
  return { status: result.status ?? -1, log: `${result.stdout}${result.stderr}` };
}

function stub(bin: string, name: string, body: string): void {
  writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
}

/** A throwaway directory with `bin/` and `temp/`, removed after `body`. */
function withTree<T>(body: (tree: { root: string; bin: string; temp: string }) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'oyl-ios-release-'));
  const bin = join(root, 'bin');
  const temp = join(root, 'temp');
  mkdirSync(bin);
  mkdirSync(temp);
  try {
    return body({ root, bin, temp });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('the app version (the revision on #1778)', () => {
  const marketingVersions = (text: string): string[] =>
    [...text.matchAll(/^\s*MARKETING_VERSION = ([^;]*);/gm)].map((match) => match[1] ?? '');

  const packageVersion = (): string => {
    const parsed = JSON.parse(read('apps', 'mobile', 'package.json')) as { version?: unknown };
    expect(typeof parsed.version).toBe('string');
    return parsed.version as string;
  };

  it('is the same in every build configuration of the iOS project and in apps/mobile/package.json', () => {
    const versions = marketingVersions(PBXPROJ);
    expect(versions.length, 'project.pbxproj declares no MARKETING_VERSION').toBeGreaterThan(0);
    for (const version of versions) expect(version).toBe(packageVersion());
  });

  const pbxproj = (debug: string, release = debug): string =>
    `\t\t\tbuildSettings = {\n\t\t\t\tMARKETING_VERSION = ${debug};\n\t\t\t};\n` +
    `\t\t\tbuildSettings = {\n\t\t\t\tMARKETING_VERSION = ${release};\n\t\t\t};\n`;
  const packageFile = (version: string): string =>
    `{\n  "name": "@onyourleft/mobile",\n  "version": "${version}",\n  "dependencies": { "x": "1.2.3" }\n}\n`;

  function runVersion(input: {
    readonly pbxproj: string;
    readonly pkg: string;
    readonly ref: string;
  }): Run {
    return withTree(({ root, bin }) => {
      const project = join(root, 'apps', 'mobile', 'ios', 'App', 'App.xcodeproj');
      mkdirSync(project, { recursive: true });
      writeFileSync(join(project, 'project.pbxproj'), input.pbxproj);
      writeFileSync(join(root, 'apps', 'mobile', 'package.json'), input.pkg);
      return runStep(VERSION_STEP, root, bin, {
        REF: input.ref,
        REF_NAME: input.ref.replace(/^refs\/(tags|heads)\//, ''),
      });
    });
  }

  it('lets a tag through when it is v plus the version both files state', () => {
    const run = runVersion({
      pbxproj: pbxproj('0.9.0'),
      pkg: packageFile('0.9.0'),
      ref: 'refs/tags/v0.9.0',
    });
    expect(run.status, run.log).toBe(0);
    expect(run.log).toContain('Version 0.9.0.');
  });

  it('refuses a tag that names a different version, or has no leading v', () => {
    for (const ref of ['refs/tags/v1.0.0', 'refs/tags/0.9.0']) {
      const run = runVersion({ pbxproj: pbxproj('0.9.0'), pkg: packageFile('0.9.0'), ref });
      expect(run.status, `${ref} was let through`).toBe(1);
      expect(run.log).toContain('expected v0.9.0');
    }
  });

  it('refuses a project and a package that disagree, on a tag and off it', () => {
    for (const ref of ['refs/tags/v0.9.0', 'refs/heads/main']) {
      const run = runVersion({ pbxproj: pbxproj('1.0'), pkg: packageFile('0.9.0'), ref });
      expect(run.status, `${ref}: the two disagreed and the step passed`).toBe(1);
      expect(run.log).toContain(
        'MARKETING_VERSION 1.0 in project.pbxproj disagrees with version 0.9.0',
      );
    }
  });

  it('refuses build configurations that disagree with each other', () => {
    const run = runVersion({
      pbxproj: pbxproj('0.9.0', '1.0'),
      pkg: packageFile('0.9.0'),
      ref: 'refs/heads/main',
    });
    expect(run.status, 'Debug and Release disagreed and the step passed').toBe(1);
    expect(run.log).toContain('disagree on MARKETING_VERSION: 0.9.0 1.0');
  });

  it('refuses a project it cannot read a MARKETING_VERSION from', () => {
    const run = runVersion({
      pbxproj: 'nothing here\n',
      pkg: packageFile('0.9.0'),
      ref: 'refs/heads/main',
    });
    expect(run.status, 'an unreadable version was treated as a match').toBe(1);
    expect(run.log).toContain('Could not read');
  });

  it('passes for the files this repository carries, under the tag it names', () => {
    const run = runVersion({
      pbxproj: PBXPROJ,
      pkg: read('apps', 'mobile', 'package.json'),
      ref: `refs/tags/v${packageVersion()}`,
    });
    expect(run.status, run.log).toBe(0);
  });

  it('runs before anything is installed or built', () => {
    const at = (needle: string): number => WORKFLOW.indexOf(needle);
    expect(at(`- name: ${VERSION_STEP}`)).toBeGreaterThan(-1);
    expect(at(`- name: ${VERSION_STEP}`)).toBeLessThan(at('- name: Install dependencies'));
  });
});

/** Fake secrets, made up here: none is a real key, and no PEM banner is ever committed. */
const FAKE = {
  ASC_API_KEY_P8: [
    '-----BEGIN',
    'PRIVATE KEY-----',
    'ZmFrZQ==',
    '-----END',
    'PRIVATE KEY-----',
  ].join(' '),
  ASC_KEY_ID: 'FAKEKEYID9',
  ASC_ISSUER_ID: '00000000-fake-issuer-0000-000000000000',
  APPLE_TEAM_ID: 'FAKETEAM42',
} as const;

describe('the key step, run under the shell the runner uses', () => {
  it('writes the key to the runner temporary directory, readable by the runner alone, and prints none of it', () => {
    withTree(({ root, bin, temp }) => {
      const run = runStep(KEY_STEP, root, bin, { ...FAKE, RUNNER_TEMP: temp });
      expect(run.status, run.log).toBe(0);
      const key = join(temp, 'AuthKey.p8');
      expect(readFileSync(key, 'utf8')).toBe(`${FAKE.ASC_API_KEY_P8}\n`);
      expect(statSync(key).mode & 0o777).toBe(0o600);
      for (const value of Object.values(FAKE)) expect(run.log).not.toContain(value);
    });
  });

  it('refuses each missing secret by name, and writes no key', () => {
    for (const name of Object.keys(FAKE)) {
      withTree(({ root, bin, temp }) => {
        const run = runStep(KEY_STEP, root, bin, { ...FAKE, [name]: '', RUNNER_TEMP: temp });
        expect(run.status, `${name} empty and the step passed`).toBe(1);
        expect(run.log).toContain(`::error::The ${name} secret is not set`);
        expect(existsSync(join(temp, 'AuthKey.p8'))).toBe(false);
      });
    }
  });

  it('refuses a secret that is not the .p8 file', () => {
    withTree(({ root, bin, temp }) => {
      const run = runStep(KEY_STEP, root, bin, {
        ...FAKE,
        ASC_API_KEY_P8: 'ZmFrZQ==',
        RUNNER_TEMP: temp,
      });
      expect(run.status).toBe(1);
      expect(run.log).toContain('does not hold the .p8 file');
      expect(run.log).not.toContain('ZmFrZQ==');
    });
  });
});

describe('the export step, against a stub xcodebuild', () => {
  /** Run the export with a stub that records its arguments and the options file. */
  function runExport(input: {
    readonly team?: string;
    readonly fails?: string;
  }): Run & { readonly args: string[]; readonly options: string } {
    return withTree(({ root, bin, temp }) => {
      const record = join(root, 'xcodebuild.args');
      const options = join(root, 'options.plist');
      stub(
        bin,
        'xcodebuild',
        [
          `printf '%s\\n' "$@" > '${record}'`,
          `previous=''; for arg in "$@"; do [ "$previous" = -exportOptionsPlist ] && cp "$arg" '${options}'; previous="$arg"; done`,
          input.fails === undefined
            ? 'echo "** EXPORT SUCCEEDED **"'
            : `echo '${input.fails}'; exit 70`,
        ].join('\n'),
      );
      const run = runStep(EXPORT_STEP, root, bin, {
        ...FAKE,
        APPLE_TEAM_ID: input.team ?? FAKE.APPLE_TEAM_ID,
        RUNNER_TEMP: temp,
      });
      return {
        ...run,
        args: existsSync(record) ? readFileSync(record, 'utf8').trim().split('\n') : [],
        options: existsSync(options) ? readFileSync(options, 'utf8') : '',
      };
    });
  }

  it('exports for the App Store with the authentication-key flags and the key the key step wrote', () => {
    const run = runExport({});
    expect(run.status, run.log).toBe(0);
    const after = (flag: string): string | undefined => run.args[run.args.indexOf(flag) + 1];
    expect(run.args[0]).toBe('-exportArchive');
    expect(run.args).toContain('-allowProvisioningUpdates');
    expect(after('-authenticationKeyPath')).toMatch(/\/temp\/AuthKey\.p8$/);
    expect(after('-authenticationKeyID')).toBe(FAKE.ASC_KEY_ID);
    expect(after('-authenticationKeyIssuerID')).toBe(FAKE.ASC_ISSUER_ID);
    expect(after('-archivePath')).toMatch(/\/temp\/App\.xcarchive$/);
    expect(after('-exportPath')).toMatch(/\/temp\/export$/);
    // The options file as xcodebuild read it.
    expect(run.options.startsWith('<?xml version="1.0"')).toBe(true);
    const value = (key: string): string | undefined =>
      new RegExp(`<key>${key}</key>\\s*<(?:string>([^<]*)</string|(true|false)/)>`)
        .exec(run.options)
        ?.slice(1)
        .find(Boolean);
    expect(value('method')).toBe('app-store-connect');
    expect(value('destination')).toBe('export');
    expect(value('signingStyle')).toBe('automatic');
    expect(value('teamID')).toBe(FAKE.APPLE_TEAM_ID);
    expect(value('manageAppVersionAndBuildNumber')).toBe('false');
    for (const secret of Object.values(FAKE)) expect(run.log).not.toContain(secret);
  });

  it('refuses a team ID that is not ten capitals and digits, before xcodebuild runs', () => {
    for (const team of ['fake', 'FAKETEAM4</string>', 'faketeam42']) {
      const run = runExport({ team });
      expect(run.status, `${team} was accepted`).toBe(1);
      expect(run.args).toEqual([]);
    }
  });

  it('names the fix when the key may not use cloud-managed distribution certificates', () => {
    const run = runExport({ fails: 'error: exportArchive: Cloud signing permission error' });
    expect(run.status).toBe(1);
    expect(run.log).toContain('it needs the Admin role');
  });

  it('fails, with the log, on any other export failure', () => {
    const run = runExport({ fails: 'error: exportArchive: No signing certificate' });
    expect(run.status).toBe(1);
    expect(run.log).toContain('No signing certificate');
    expect(run.log).not.toContain('Admin role');
  });
});

describe('the key removal, run', () => {
  it('removes the key and the options file', () => {
    withTree(({ root, bin, temp }) => {
      for (const file of ['AuthKey.p8', 'ExportOptions.plist'])
        writeFileSync(join(temp, file), 'x');
      const run = runStep(REMOVE_STEP, root, bin, { RUNNER_TEMP: temp });
      expect(run.status, run.log).toBe(0);
      expect(existsSync(join(temp, 'AuthKey.p8'))).toBe(false);
      expect(existsSync(join(temp, 'ExportOptions.plist'))).toBe(false);
    });
  });
});

describe('the release channel the build names (#3239)', () => {
  /** The choice input's options, read from the workflow. */
  const options = (): string[] => {
    const block = /^ {8}options:\n((?: {10}- .+\n)+)/m.exec(WORKFLOW)?.[1] ?? '';
    return [...block.matchAll(/- (\S+)/g)].map((match) => match[1] ?? '');
  };

  /** Run the web build with a stub `pnpm` that records the channel it was given. */
  function channelBuilt(channel: string): Run & { readonly built: string | null } {
    return withTree(({ root, bin }) => {
      const record = join(root, 'channel');
      stub(bin, 'pnpm', `printf '%s' "\${VITE_OYL_RELEASE_CHANNEL-unset}" > '${record}'`);
      const run = runStep('Build the web client', root, bin, { CHANNEL: channel });
      return { ...run, built: existsSync(record) ? readFileSync(record, 'utf8') : null };
    });
  }

  it('offers the two iOS channels, each of which the app reads back as itself', async () => {
    // Through the module the About page reads, by a path TypeScript does not
    // follow: it is apps/web's, typed against Vite's client types.
    const modulePath = join(ROOT, 'apps', 'web', 'src', 'support', 'release-channel.ts');
    const { readReleaseChannel } = (await import(/* @vite-ignore */ modulePath)) as {
      readReleaseChannel: (environment: {
        VITE_OYL_RELEASE_CHANNEL?: string;
      }) => string | undefined;
    };
    expect(options()).toEqual(['testflight', 'app-store']);
    for (const channel of options()) {
      const run = channelBuilt(channel);
      expect(run.status, run.log).toBe(0);
      expect(readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: run.built ?? undefined })).toBe(
        channel,
      );
    }
  });

  it('refuses a channel the input does not offer, before building', () => {
    for (const channel of ['play', '', 'App Store']) {
      const run = channelBuilt(channel);
      expect(run.status, `${channel} was built`).toBe(1);
      expect(run.built).toBeNull();
    }
  });
});
