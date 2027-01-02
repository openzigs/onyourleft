// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The split between the required job and the nightly one — #866.
 *
 * A nightly check cannot block a merge, so the one thing that must not happen
 * is a check leaving the required job WITHOUT anybody deciding it should:
 * a tag added to a safety gate's describe in passing, a `test:browser` that
 * stopped naming its projects, a nightly workflow that stopped running what
 * was moved to it. Each is a red case here rather than a green job that
 * checks less than it did. `check:test-split` is the Vitest half's own gate;
 * this is the browser half and the workflows.
 *
 * Since #1285 the required check is one job over several shards (five since
 * #1720, which split the browser gate in three by spec file; six since #2154,
 * which split the Vitest suite in two by project; eight since #2376, which
 * split the browser gate in five), and the same
 * thing must not happen there by another road: a shard the aggregating job
 * does not wait for, that job renamed, or its verdict weakened. Those are the
 * last describe in this file.
 *
 * ⚠️ **It reads the workflows as text, not as YAML.** There is no YAML parser
 * in this workspace and adding one for a test is not worth a dependency; the
 * assertions are about which commands a file names, which text answers.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import config, {
  CHROMIUM_PART_MS,
  CHROMIUM_WORKERS,
  GAME_PART_MS,
  GATE_BUDGET_MS,
  GATE_STEP_MS,
} from '../playwright.config';

import { R2_ARCHIVE_VARIABLES } from '../tools/demo/r2-archive';

import { NEAR_STOP } from './near-stop-reporter';
import { NIGHTLY, NIGHTLY_CHECKS } from './nightly';

const BROWSER = dirname(fileURLToPath(import.meta.url));
const ROOT = join(BROWSER, '..', '..', '..');
const read = (...path: string[]): string => readFileSync(join(...path), 'utf8');

const SPECS = readdirSync(BROWSER).filter((name) => name.endsWith('.browser.spec.ts'));

/** A workflow, or a job of one, with every comment line taken out: what runs, not what is said of it. */
const uncommented = (text: string): string => text.replace(/^\s*#.*\n/gm, '');

/**
 * Every command a workflow runs, one a line: each `run:` value, and each line
 * of a `run: |` block — #2209. Comment lines are out first.
 */
function runLines(workflow: string): string[] {
  const lines = uncommented(workflow).split('\n');
  const out: string[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const match = /^( *)(?:- )?run: (.*)$/.exec(lines[at] ?? '');
    if (match === null) continue;
    const value = String(match[2]).trim();
    if (!/^[|>][-+]?$/.test(value)) {
      out.push(value);
      continue;
    }
    const indent = String(match[1]).length;
    while (at + 1 < lines.length) {
      const line = lines[at + 1] ?? '';
      if (line.trim() !== '' && line.length - line.trimStart().length <= indent) break;
      at += 1;
      if (line.trim() !== '') out.push(line.trim());
    }
  }
  return out;
}

/**
 * A command that asks apt for something — #2207, #2209: Playwright's
 * `--with-deps` or `install-deps`, or `apt` or `apt-get` in any spelling
 * (`sudo apt -y install …`, `apt update`). Not a path through `/etc/apt/`,
 * which the step that drops the Chrome source names.
 */
const ASKS_APT = /--with-deps|\binstall-deps\b|\bapt(?:-get)?\b(?!\/)/;

/** Each browser install: the headless shell, with no `--with-deps` (#2207; nightly and demo, #2209). */
const BROWSER_INSTALL =
  'pnpm --filter @onyourleft/web exec playwright install --only-shell chromium';

type Project = NonNullable<typeof config.projects>[number];
const PROJECTS: readonly Project[] = config.projects ?? [];

const patternMatches = (pattern: Project['testMatch'], file: string): boolean => {
  if (pattern === undefined) return false;
  const all = Array.isArray(pattern) ? pattern : [pattern];
  return all.some((one) => (one instanceof RegExp ? one.test(file) : file.endsWith(one)));
};

/** Whether a project would run a test with this title in this spec file. */
function runs(project: Project, file: string, title: string): boolean {
  if (project.testMatch !== undefined && !patternMatches(project.testMatch, file)) return false;
  if (patternMatches(project.testIgnore, file)) return false;
  const matches = (grep: Project['grep']): boolean =>
    (Array.isArray(grep) ? grep : [grep]).some((one) => one?.test(title) === true);
  if (project.grep !== undefined && !matches(project.grep)) return false;
  if (project.grepInvert !== undefined && matches(project.grepInvert)) return false;
  return true;
}

/** A spec with its comments removed: only code counts. */
const codeOf = (spec: string): string =>
  read(BROWSER, spec)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');

/**
 * What drives the ride harness's page — #2376, #2394: its URL, or one of the
 * two helpers that open it. A spec drives it when its own code says so, or
 * the code of a local module it imports does (@see reachesRideHarness).
 */
const RIDE_HARNESS = /ride\.html|\bopenRide\b|\bsharedRide\b/;

/**
 * The local modules a browser file imports or re-exports for their values,
 * each `./name` resolved to the first of `name`, `name.ts` and `name.tsx` that
 * exists. `import type` brings no code to the page, so it is not followed.
 */
function localImports(code: string, exists: (name: string) => boolean): string[] {
  const named = [
    ...code.matchAll(
      /^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+'\.\/([\w.-]+)'|\bimport\(\s*'\.\/([\w.-]+)'\s*\)/gm,
    ),
  ].map((match) => String(match[1] ?? match[2]));
  return named
    .map((name) => [name, `${name}.ts`, `${name}.tsx`].find(exists))
    .filter((name): name is string => name !== undefined);
}

/**
 * Whether a spec drives the ride harness: its code, or that of any module it
 * reaches through local value imports, matches {@link RIDE_HARNESS}. Until
 * #2394 only the spec's own code was read, so a spec that opened the page
 * through a helper (`ride-corridor.ts`, `ai-pacer-line.ts`) was missed unless
 * it also named `./ride-stage`. ⚠️ It still misses a page name BUILT at run
 * time (`` `/${'ride'}.html` ``), which no reading of the text can see; a spec
 * written that way is out of what this holds.
 */
function reachesRideHarness(spec: string, moduleOf: (name: string) => string | undefined): boolean {
  const exists = (name: string): boolean => moduleOf(name) !== undefined;
  const seen = new Set<string>();
  const queue = [spec];
  while (queue.length > 0) {
    const file = queue.pop() ?? '';
    if (seen.has(file)) continue;
    seen.add(file);
    const code = moduleOf(file) ?? '';
    if (RIDE_HARNESS.test(code)) return true;
    queue.push(...localImports(code, exists));
  }
  return false;
}

/** A module of the browser directory by file name, comments out; undefined when there is none. */
const browserModule = (name: string): string | undefined =>
  existsSync(join(BROWSER, name)) && statSync(join(BROWSER, name)).isFile()
    ? codeOf(name)
    : undefined;

/** Every describe tagged nightly, as `spec › title`, read from the sources. */
function taggedDescribes(): string[] {
  const found: string[] = [];
  for (const spec of SPECS) {
    // Comments may name the tag in prose; only code counts.
    const source = codeOf(spec);
    const tagged = [...source.matchAll(/describe\(\s*'([^']+)',\s*\{\s*tag:\s*NIGHTLY\s*\}/g)];
    // Any other use of the tag — on a single test, spelt as a literal, or in a
    // form this pattern does not read — is refused rather than guessed at.
    const uses = source.split(/\bNIGHTLY\b/).length - 1;
    const imports = /import \{ NIGHTLY \} from '\.\/nightly';/.test(source) ? 1 : 0;
    expect(uses - imports, `${spec} uses NIGHTLY other than as a describe's tag`).toBe(
      tagged.length,
    );
    expect(source.includes(NIGHTLY), `${spec} spells ${NIGHTLY} as a literal`).toBe(false);
    found.push(...tagged.map((match) => `${spec} › ${String(match[1])}`));
  }
  return found.sort();
}

/**
 * The body of every describe tagged nightly, as `spec › title` → its code: from
 * the tag to the next top-level `test.describe(`, or to the end of the file.
 */
function taggedBodies(): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const spec of SPECS) {
    const source = codeOf(spec);
    for (const match of source.matchAll(/describe\(\s*'([^']+)',\s*\{\s*tag:\s*NIGHTLY\s*\}/g)) {
      const start = match.index + match[0].length;
      const next = source.indexOf('\ntest.describe(', start);
      bodies.set(
        `${spec} › ${String(match[1])}`,
        source.slice(start, next === -1 ? undefined : next),
      );
    }
  }
  return bodies;
}

/**
 * The jobs of a workflow, as `id → its lines`, with every comment line removed.
 * Text, not YAML (see the file header): a job is a key at two spaces under
 * `jobs:`, which is how both workflows are written.
 */
function jobsOf(workflow: string): Map<string, string> {
  const code = uncommented(workflow);
  const body = code.slice(code.indexOf('\njobs:\n') + '\njobs:\n'.length);
  const starts = [...body.matchAll(/^ {2}([A-Za-z_][\w-]*):\n/gm)];
  const jobs = new Map<string, string>();
  starts.forEach((match, index) => {
    jobs.set(String(match[1]), body.slice(match.index, starts[index + 1]?.index));
  });
  return jobs;
}

/** A job-level scalar: `name`, `if`, `needs`, `runs-on`, `timeout-minutes`. */
const jobField = (job: string, key: string): string | undefined =>
  new RegExp(`^ {4}${key}: (.+)$`, 'm').exec(job)?.[1]?.trim();

/**
 * Every call of `part` in a shell suite, as the name it passes — #4800: `part`
 * where a command may stand (`if part x && …; then`, indented, `part x || …`,
 * `! part x`, a case's arm), comments out. Not read: a call behind another word,
 * as `time part x`, `command part x` or `X=1 part x`. Its definition is no call, nor is
 * `--part`, nor the word in a string. A call whose name is not one plain word,
 * quoted or not, is given as `''`, which is no part's name.
 */
const partCalls = (suite: string): string[] =>
  [
    ...uncommented(suite).matchAll(
      /(?:^|[;&|(){!]|\b(?:if|elif|while|until|then|do|else)\s)[^\S\n]*part(?=[\s;&|)]|$)(?:[^\S\n]+(["']?)([a-z0-9-]+)\1(?=[\s;&|)]|$))?/gm,
    ),
  ].map((match) => match[2] ?? '');

/** The name `main` requires a status check under. */
const REQUIRED_CHECK = 'Repository rules';

/** The condition `rules.yml`'s `ios` shard runs on since #3615: the filter said so. */
const IOS_CONDITION = "needs.changes.outputs.ios == 'true'";

/**
 * The condition the Vitest and browser shards run on since #4676: every event
 * but a pull request, whatever changed. The merge queue is where they gate.
 */
const WEB_CONDITION = "github.event_name != 'pull_request'";

/** The shards that condition gates: every Vitest shard and every browser shard. */
const WEB_SHARDS = [
  'tests-1',
  'tests-2',
  'tests-3',
  'tests-4',
  'browser-1',
  'browser-2',
  'browser-3',
  'browser-4',
  'browser-5',
  'browser-6',
  'browser-7',
];

/**
 * The shards as they were last measured — #1285 (the one job, until then:
 * #1280).
 *
 * ⚠️ **A measurement cannot be derived, and this is why the bounds below
 * still rest on recorded figures.** How long a job takes on GitHub's slower
 * runner is known only from the Actions API after a run; a Vitest case has no
 * network (and must not grow one), so nothing here can ask. What CAN be
 * derived is everything else: the stops come from the workflow and
 * `playwright.config.ts`, and the figures come from the ONE place they are
 * recorded — the table in `docs/agents/ci.md` between the two
 * `shard-measurements` markers — rather than from a second copy typed here.
 * Until #1280 this file held its own copies (835 s and 1 522 s), and #1279's
 * review found the record and the copy already apart. Now a row added to that
 * table moves every bound, and a cell that is not a number fails here rather
 * than being skipped.
 *
 * ⚠️ **It still cannot notice a shard that got slower since the last row.**
 * The one job grew about 21 s a day in the week to 2026-10-12; the table's
 * newest row is how old these bounds are.
 *
 * Since #1701 the nightly jobs' table too, between the two
 * `nightly-measurements` markers, read the same way; and since #4797 the
 * browser parts', between the two `browser-measurements` markers.
 */
function measuredShards(table = 'shard-measurements'): (column: string) => number[] {
  const doc = read(ROOT, 'docs', 'agents', 'ci.md');
  const block =
    new RegExp(`<!-- ${table}:start -->\\n([\\s\\S]*?)<!-- ${table}:end -->`).exec(doc)?.[1] ?? '';
  const cells = (line: string): string[] =>
    line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
  const [header = '', , ...rows] = block.trim().split('\n');
  return (name) => {
    const column = cells(header).indexOf(name);
    expect(column, `the table has a "${name}" column`).toBeGreaterThanOrEqual(0);
    // At least three runs, which is what #1285 asked to be measured.
    expect(rows.length, 'rows in the table').toBeGreaterThanOrEqual(3);
    return rows.map((row) => {
      const cell = cells(row)[column] ?? '';
      // Refused rather than skipped: a row this cannot read is a measurement
      // the bounds would silently leave out.
      expect(cell, `"${name}" in the row: ${row}`).toMatch(/^\d+$/);
      return Number(cell);
    });
  };
}

/**
 * What runs after the `Browser gate` step, in seconds. It was the two coverage
 * steps and the post steps until #1280 (4 s, #1128's review), then the Docker
 * logout and the post steps; since #1285 the gate's shard has only the post
 * steps after it. Kept at the larger, older figure: it is an allowance, and
 * #1280's margin criterion is written with it.
 */
const AFTER_GATE_S = 4;

/**
 * The scripts CI runs the required Vitest run as, one per Vitest shard —
 * #2154. `test:required:shard-1`, `test:required:shard-2`, …, in their order,
 * from the root package; `check:test-split` holds what each selects.
 */
function requiredShardScripts(): string[] {
  const { scripts } = JSON.parse(read(ROOT, 'package.json')) as { scripts: Record<string, string> };
  return Object.keys(scripts)
    .filter((name) => /^test:required:shard-\d+$/.test(name))
    .sort((a, b) => Number(a.split('-').pop()) - Number(b.split('-').pop()));
}

/**
 * The halves of the nightly coverage run, one per job — #2285.
 * `test:coverage:shard-1`, `…-2`, in their order, from the root package;
 * `check:test-split` (rule 6) holds what each selects and how it is written.
 */
function coverageShardScripts(): [name: string, script: string][] {
  const { scripts } = JSON.parse(read(ROOT, 'package.json')) as { scripts: Record<string, string> };
  return Object.entries(scripts)
    .filter(([name]) => /^test:coverage:shard-\d+$/.test(name))
    .sort(([a], [b]) => Number(a.split('-').pop()) - Number(b.split('-').pop()));
}

/** A job's steps, each as its own lines, comments out. */
const stepsOf = (job: string): string[] =>
  uncommented(job)
    .split(/^ {6}- /m)
    .slice(1);

/** The web package's scripts. */
const webScripts = (): Record<string, string> =>
  (JSON.parse(read(BROWSER, '..', 'package.json')) as { scripts: Record<string, string> }).scripts;

/** Every Playwright run a script makes, in order, as its arguments. */
const playwrightRuns = (script: string | undefined): string[] =>
  [...(script ?? '').matchAll(/playwright test ([^;&]+)/g)].map((match) => String(match[1]).trim());

/**
 * The scripts CI runs the required gate as, one per browser shard — #1362.
 * `test:browser:shard-1`, `test:browser:shard-2`, …, in their order.
 */
function shardScripts(): [name: string, script: string][] {
  return Object.entries(webScripts())
    .filter(([name]) => /^test:browser:shard-\d+$/.test(name))
    .sort(([a], [b]) => Number(a.split('-').pop()) - Number(b.split('-').pop()));
}

/**
 * The scripts CI runs the nightly browser checks as, one per nightly job —
 * #1675. `test:browser:nightly:shard-1`, `…-2`, …, in their order.
 */
function nightlyShardScripts(): [name: string, script: string][] {
  return Object.entries(webScripts())
    .filter(([name]) => /^test:browser:nightly:shard-\d+$/.test(name))
    .sort(([a], [b]) => Number(a.split('-').pop()) - Number(b.split('-').pop()));
}

/**
 * The slowest load of the owner's realistic page measured on a nightly
 * runner, in seconds — #1698. Run 40188796060, an AMD EPYC 7763: #1623's
 * autumn case took 143 s for its two loads and their screenshots, where the
 * page's other cases took 38 to 55 s a load. That run's one realistic job
 * reached its 840 s stop with all eight cases green, 17 loads in all.
 *
 * ⚠️ **A recorded figure, not a derived one**, for the reason
 * `measuredShards` gives: no Vitest case can ask the Actions API. A slower
 * load measured later is a new figure here.
 */
const SLOWEST_REALISTIC_LOAD_S = 72;

/** The most of its stop a nightly shard may fill: #1698's 40 % headroom. */
const NIGHTLY_SHARE = 0.6;

/**
 * A load of the realistic page in a spec's code: `realistic-ride.ts`'
 * `ride(page, …)`, or #1623's `ridden(page, …)`, which wraps it.
 */
const LOADS_OF_THE_PAGE = /\b(?:ride|ridden)\(\s*page\b/g;

/**
 * How often a spec's nightly describes load the page: each load in their own
 * code, and since #5173 one for each top-level helper they call that loads it
 * through `shared-load.ts`, which keeps the one page for every case that asks.
 */
function loadsOfThePage(spec: string, bodies: readonly string[]): number {
  const loads = (code: string): number => code.match(LOADS_OF_THE_PAGE)?.length ?? 0;
  const shared = codeOf(spec)
    .split(/^(?=(?:export )?(?:async )?(?:function|const) |test\.describe\()/m)
    .filter((code) => /\bsharedPage\(/.test(code) && !code.startsWith('test.describe('))
    .map((code) => ({ name: /(?:function|const) (\w+)/.exec(code)?.[1] ?? '', loads: loads(code) }))
    .filter(({ name }) => bodies.some((body) => new RegExp(`\\b${name}\\(`).test(body)));
  return [...bodies.map(loads), ...shared.map((helper) => helper.loads)].reduce(
    (sum, each) => sum + each,
    0,
  );
}

/**
 * Whether a positional argument of `playwright test` selects this spec — #1720.
 * As Playwright 1.63 reads one (`forceRegExp`, then `createFileMatcher`): a
 * `/…/flags` literal as written, anything else as a case-insensitive pattern,
 * tested against the file's absolute path.
 */
/** One browser launch written in a source file: which browser, and its options' text. */
interface Launch {
  readonly file: string;
  readonly browser: string;
  readonly options: string;
}

/**
 * Every `chromium.launch(…)`, `launchPersistentContext(…)` or `launchServer(…)`
 * — and the same of `firefox` or `webkit` — in the `.ts` files under `dirs`,
 * with the text of its arguments to the matching parenthesis — #2209.
 */
function launchesIn(dirs: readonly string[]): Launch[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === 'node_modules' || name === 'dist') continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) files.push(path);
    }
  };
  for (const dir of dirs) walk(dir);
  const launches: Launch[] = [];
  for (const file of files) {
    const source = read(file);
    for (const match of source.matchAll(
      /\b(chromium|firefox|webkit)\.(?:launch|launchPersistentContext|launchServer)\(/g,
    )) {
      let depth = 1;
      let at = match.index + match[0].length;
      while (at < source.length && depth > 0) {
        if (source[at] === '(') depth += 1;
        else if (source[at] === ')') depth -= 1;
        at += 1;
      }
      launches.push({
        file,
        browser: String(match[1]),
        options: source.slice(match.index + match[0].length, at - 1),
      });
    }
  }
  return launches;
}

function selects(filter: string, spec: string): boolean {
  const literal = /^\/(.*)\/([gi]*)$/.exec(filter);
  const pattern = literal
    ? new RegExp(String(literal[1]), String(literal[2]).replace('g', ''))
    : new RegExp(filter, 'i');
  return pattern.test(join(BROWSER, spec));
}

/** The command a browser shard's `Browser gate` step runs, wrapper and all. */
const gateCommand = (script: string): string =>
  `timeout --verbose --kill-after=10s ${String(GATE_STEP_MS / 1000)}s pnpm run ${script}`;

describe('the browser gate is split into a required run and a nightly one — #866', () => {
  const nightly = PROJECTS.filter((project) => project.name === 'nightly');
  const required = PROJECTS.filter((project) => project.name !== 'nightly');

  it('finds the specs and the projects it reasons about', () => {
    expect(SPECS.length).toBeGreaterThan(20);
    expect(SPECS).toContain('game.browser.spec.ts');
    expect(nightly).toHaveLength(1);
    expect(required.map((project) => project.name)).toEqual(['chromium', 'game']);
  });

  it('runs every test in exactly one project: the nightly one if it is tagged, else one required one', () => {
    for (const spec of SPECS) {
      for (const title of ['a check', `a check ${NIGHTLY}`]) {
        const taking = PROJECTS.filter((project) => runs(project, spec, title)).map(
          (project) => project.name,
        );
        const expected = title.includes(NIGHTLY)
          ? ['nightly']
          : taking.filter((n) => n !== 'nightly');
        expect(taking, `${spec}: "${title}"`).toEqual(expected);
        expect(taking, `${spec}: "${title}"`).toHaveLength(1);
      }
    }
  });

  it('moves exactly the reviewed describes, and every reviewed describe is moved', () => {
    const reviewed = NIGHTLY_CHECKS.map((check) => `${check.spec} › ${check.describe}`).sort();
    expect(taggedDescribes()).toEqual(reviewed);
    for (const check of NIGHTLY_CHECKS) {
      expect(check.why.length, check.describe).toBeGreaterThan(20);
      expect(check.seconds, check.describe).not.toBe('');
    }
  });

  it('reads no DEFAULT-world game load from a nightly describe, so the game every rider gets stays required — #878’s review', () => {
    // A nightly describe in `game.browser.spec.ts` is about the realistic
    // world (nightly.ts; the default-world entries there, #1076's and
    // #1137's, are other specs and owner's exceptions). One that reads the
    // plain load (`game.html` with no query) is asserting something about the
    // DEFAULT world's game, which then reaches main unchecked: #878's first
    // cut did exactly that with #501's shader-compile case and D-7's "the
    // default world fetches none of the realistic set". Those halves belong in
    // a required describe, where the plain load is already paid for.
    const bodies = taggedBodies();
    expect(bodies.size).toBe(NIGHTLY_CHECKS.length);
    for (const [describe, body] of bodies) {
      expect(body.length, describe).toBeGreaterThan(100);
      expect(body, `${describe} reads the plain load`).not.toMatch(/harnessRun\(\s*\)/);
      expect(body, `${describe} pays for the plain load`).not.toMatch(/paysForTheLoad\(\s*''/);
    }
  });

  it('keeps the gate’s own command to the required projects, and the nightly command to the nightly one', () => {
    const scripts = (
      JSON.parse(read(BROWSER, '..', 'package.json')) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    const projectsOf = (script: string | undefined): string[] =>
      [...(script ?? '').matchAll(/--project (\S+)/g)].map((match) => String(match[1])).sort();
    expect(scripts['test:browser']).toMatch(/playwright test --project/);
    expect(projectsOf(scripts['test:browser'])).toEqual(
      required.map((project) => String(project.name)).sort(),
    );
    expect(projectsOf(scripts['test:browser:nightly'])).toEqual(['nightly']);
    for (const [name] of nightlyShardScripts()) {
      expect(projectsOf(scripts[name]), name).toEqual(['nightly']);
    }
  });

  it('runs the chromium project on its workers and stop, then the game project alone on its stop, and fails if either fails — #1128', () => {
    const script = String(
      (JSON.parse(read(BROWSER, '..', 'package.json')) as { scripts: Record<string, string> })
        .scripts['test:browser'],
    );
    const runs = [...script.matchAll(/playwright test ([^;&]+)/g)].map((match) =>
      String(match[1]).trim(),
    );
    expect(runs).toEqual([
      `--project chromium --workers ${String(CHROMIUM_WORKERS)} --global-timeout ${String(CHROMIUM_PART_MS)}`,
      `--project game --global-timeout ${String(GAME_PART_MS)} --output browser/dist/test-results/game`,
    ]);
    // The two stops sit inside the config's own backstop (#1128's review: no
    // longer equal to it, because 840 s did not fit inside the job).
    expect(CHROMIUM_PART_MS + GAME_PART_MS).toBeLessThanOrEqual(GATE_BUDGET_MS);
    // A failed build ends the step before either run starts.
    expect(script).toMatch(
      /^vite build && vite build --config vite\.browser\.config\.ts && vite build --config vite\.demo\.config\.ts \|\| exit 1; playwright test --project chromium /,
    );
    // The game run is not skipped when the chromium run fails (`;`, not
    // `&&`), and the step fails when EITHER did.
    expect(script).toContain('; chromium=$?; playwright test --project game');
    expect(script).toMatch(/\[ \$chromium -eq 0 \] && \[ \$game -eq 0 \]$/);
  });

  it('bounds each browser shard’s gate step from outside, inside what its shard has left — #1128’s review, #1285, #1362', () => {
    const rules = read(ROOT, '.github', 'workflows', 'rules.yml');
    const seconds = GATE_STEP_MS / 1000;
    const latestStart = Math.max(...measuredShards('browser-measurements')('Gate starts'));
    const scripts = shardScripts();
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const [name] of scripts) {
      // The job is the shard that runs this script, found by its command
      // rather than by its name, and exactly one does.
      const shard = [...jobsOf(rules).values()].filter((job) => job.includes(`pnpm run ${name}\n`));
      expect(shard, name).toHaveLength(1);
      const jobText = shard[0] ?? '';
      const step = /^ +- name: Browser gate\n((?: {8}.+\n)+)/m.exec(jobText)?.[1] ?? '';
      expect(step, name).toContain(`run: ${gateCommand(name)}\n`);
      const minutes = Number(/^ +timeout-minutes: (\d+)$/m.exec(step)?.[1]);
      // The step's own stop is behind the wrapper and its kill, never in front.
      expect(minutes * 60, name).toBeGreaterThanOrEqual(seconds + 10);
      // ...and the step's stop ends at least THREE MINUTES inside its job's
      // (#1280's criterion; it was 115 s when #1279 merged), from the latest
      // start measured — read from docs/agents/ci.md, @see measuredShards —
      // with what runs after the gate.
      const job = Number(jobField(jobText, 'timeout-minutes'));
      expect(job * 60 - (latestStart + minutes * 60 + AFTER_GATE_S), name).toBeGreaterThanOrEqual(
        180,
      );
      // And with nothing measured at all: the browser install before it has a
      // stop of its own, so even an install that uses the whole of it leaves
      // the gate's stop inside the job's. 20 s is what the shard spends before
      // the install (the checkout, Node, pnpm and the frozen install; 11 s
      // measured).
      const install =
        /^ +- name: Install the pinned Chromium\n((?: {8}.+\n)+)/m.exec(jobText)?.[1] ?? '';
      const installStop = Number(/^ +timeout-minutes: (\d+)$/m.exec(install)?.[1]) * 60;
      expect(installStop, name).toBeGreaterThan(0);
      expect(20 + installStop + minutes * 60 + AFTER_GATE_S, name).toBeLessThanOrEqual(job * 60);
    }
    // The whole gate as one command is the LOCAL form (§4a); CI runs it only
    // as its shards, so a job running it as well would run every case twice.
    expect(rules).not.toContain('pnpm run test:browser\n');
  });

  it('divides the chromium run between the shard scripts by spec file, every spec in exactly one, and the game run in one — #1362, #1720', () => {
    const scripts = shardScripts();
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    const [chromium = '', game = ''] = playwrightRuns(webScripts()['test:browser']);
    const BUILD =
      /^vite build && vite build --config vite\.browser\.config\.ts && vite build --config vite\.demo\.config\.ts \|\| exit 1; playwright test /;
    const shardsWithGame: string[] = [];
    const filtersOf = new Map<string, string[]>();
    for (const [name, script] of scripts) {
      const runs = playwrightRuns(script);
      // The whole gate's chromium run, with this shard's spec files after it:
      // the same project, workers and stop, so a shard is never run under a
      // looser one, and no `--shard`, which would drop cases from a list.
      const run = String(runs[0]);
      expect(run.startsWith(`${chromium} `), name).toBe(true);
      const filters = run.slice(chromium.length).trim().split(/\s+/);
      for (const filter of filters) {
        // A file filter, not an option: `--grep` and the like would narrow
        // the run past what the lists below account for.
        expect(filter.startsWith('-'), `${name}: ${filter}`).toBe(false);
        // A stale entry names nothing, and hides a spec renamed out of it.
        expect(
          SPECS.filter((spec) => selects(filter, spec)),
          `${name}: ${filter} names no spec`,
        ).not.toEqual([]);
      }
      filtersOf.set(name, filters);
      // A failed build ends the step before any run starts.
      expect(script, name).toMatch(BUILD);
      if (runs.length === 2) {
        // The game run exactly as in the whole gate, after the chromium run
        // whatever its result, and the step fails when EITHER did.
        expect(runs[1], name).toBe(game);
        expect(script, name).toContain('; chromium=$?; playwright test --project game');
        expect(script, name).toMatch(/\[ \$chromium -eq 0 \] && \[ \$game -eq 0 \]$/);
        shardsWithGame.push(name);
      } else {
        // One run, and the script's status is that run's.
        expect(runs, name).toHaveLength(1);
        expect(script.endsWith(`playwright test ${run}`), name).toBe(true);
      }
    }
    // Every spec the chromium project reads is in exactly one shard's list: in
    // none, a new spec runs in no required job; in two, it runs twice.
    const project = PROJECTS.find((one) => one.name === 'chromium');
    expect(project).toBeDefined();
    const chromiumSpecs = SPECS.filter(
      (spec) => project !== undefined && runs(project, spec, 'a check'),
    );
    expect(chromiumSpecs.length).toBe(SPECS.length - 1);
    for (const spec of chromiumSpecs) {
      const homes = [...filtersOf]
        .filter(([, filters]) => filters.some((filter) => selects(filter, spec)))
        .map(([name]) => name);
      expect(homes, spec).toHaveLength(1);
    }
    // The game spec is the game run's, and in no chromium list.
    for (const [name, filters] of filtersOf) {
      expect(
        filters.filter((filter) => selects(filter, 'game.browser.spec.ts')),
        name,
      ).toEqual([]);
    }
    // The game run is in one shard: in none it leaves the gate, in two it
    // runs twice.
    expect(shardsWithGame).toHaveLength(1);
  });

  it('puts the demo spec in browser-3, the shard with the most room — #1648’s review, #1720', () => {
    // On run 40211206815, under `--shard 1/2`, `browser-1` (EPYC 7763) took
    // 678 s of CHROMIUM_PART_MS with the demo's eight cases in it, 1.06 times:
    // the demo spec's realistic-world climb is the costliest case it holds.
    // Since #1720 each shard names its spec files, so the file's name no
    // longer decides its shard and this list does. `browser-3` is the
    // lightest of the three (§4c §"Three browser shards — #1720": 3.1 to
    // 4.6 m of its 720 s on #1720's runs, against 6.1 to 6.5 m for
    // `browser-1`), so the demo spec is named there. Since #2376 the five
    // lists are drawn on measured time (§4c §"Five browser shards"), and
    // the demo spec's list is still `browser-3`'s; so it is in #4797's six
    // (§4c §"Six browser shards") and #5305's seven (§"Seven browser shards").
    const demo = SPECS.filter(
      (name) => /demo\.browser\.spec\.ts$/.test(name) && !name.startsWith('demo-'),
    );
    expect(demo).toEqual(['shell-demo.browser.spec.ts']);
    const homes = shardScripts()
      .filter(([, script]) => script.includes(' /shell-demo.browser.spec.ts'))
      .map(([name]) => name);
    expect(homes).toEqual(['test:browser:shard-3']);
  });

  it('keeps the demo’s realistic world out of every shard that opens the ride harness — #2376', () => {
    // The two demo specs draw the realistic world on the CPU. Beside one, a
    // ride harness case waiting its 10 s for the race standings ran out of
    // it on an EPYC 7763 twice while #2376 was measured: `ride-laps` (18.8 s)
    // and `ride-room` (16.4 s), each in the demo's shard (§4c §"Five browser
    // shards — #2376"). So the shard that holds them names no spec that
    // drives `ride.html`, read from the spec's own code rather than a list.
    const demos = ['shell-demo.browser.spec.ts', 'demo-world.browser.spec.ts'];
    const ridesHarness = (spec: string): boolean => reachesRideHarness(spec, browserModule);
    expect(SPECS.filter(ridesHarness).length).toBeGreaterThan(0);
    for (const demo of demos) {
      const homes = shardScripts().filter(([, script]) => script.includes(` /${demo}`));
      expect(homes, demo).toHaveLength(1);
      const [, script = ''] = homes[0] ?? [];
      const filters = (playwrightRuns(script)[0] ?? '')
        .split(/\s+/)
        .filter((one) => one.startsWith('/'));
      const riders = SPECS.filter(
        (spec) => filters.some((filter) => selects(filter, spec)) && ridesHarness(spec),
      );
      expect(riders, demo).toEqual([]);
    }
  });

  it('catches a spec that reaches the ride harness through a module it imports, and says what it misses — #2394', () => {
    // A synthetic browser directory, so each road is a case of its own.
    const files = new Map<string, string>([
      ['direct.browser.spec.ts', "await page.goto('/ride.html');"],
      ['opener.browser.spec.ts', "import { openRide } from './ride-harness-client';"],
      ['indirect.browser.spec.ts', "import { rideStage } from './stage';\nrideStage(page);"],
      [
        'stage.ts',
        "import { RIDE_URL } from './urls';\nexport const rideStage = (page) => page.goto(RIDE_URL);",
      ],
      ['urls.ts', "export const RIDE_URL = '/ride.html?room=1';"],
      ['looped.browser.spec.ts', "import { a } from './loop-a';"],
      ['loop-a.ts', "import { b } from './loop-b';"],
      ['loop-b.ts', "import { a } from './loop-a';"],
      ['typed.browser.spec.ts', "import type { Harness } from './urls';"],
      ['other.browser.spec.ts', "await page.goto('/rideview.html');"],
      // What it misses, by design: a name built at run time.
      ['built.browser.spec.ts', "await page.goto(`/${'ride'}.html`);"],
    ]);
    const lookup = (name: string): string | undefined => files.get(name);
    const caught = [...files.keys()]
      .filter((name) => name.endsWith('.spec.ts'))
      .filter((name) => reachesRideHarness(name, lookup));
    expect(caught.sort()).toEqual([
      'direct.browser.spec.ts',
      'indirect.browser.spec.ts',
      'opener.browser.spec.ts',
    ]);
    // And on the real directory: every spec importing a helper that drives
    // `ride.html` is caught, though its own code names none of the forms.
    const helpers = readdirSync(BROWSER).filter(
      (name) => /\.tsx?$/.test(name) && !name.includes('.spec.') && !name.includes('.test.'),
    );
    const driving = helpers.filter((name) => RIDE_HARNESS.test(codeOf(name)));
    expect(driving).toContain('ride-stage.ts');
    for (const spec of SPECS) {
      const imports = localImports(codeOf(spec), (name) => browserModule(name) !== undefined);
      if (imports.some((name) => driving.includes(name))) {
        expect(reachesRideHarness(spec, browserModule), spec).toBe(true);
      }
    }
  });

  it('holds both Playwright stops and the builds inside the step’s wrapper, so each stop names its own run — #651', () => {
    // Until #651 they summed to 815 s against a 765 s wrapper, and a `chromium`
    // run that used its 720 s left the game run 35 s of its 85. What the step
    // spends OUTSIDE the two runs is about 14 s on the runner, not the 10 s
    // first written here (#1279's review, run 38196648879 attempt 3): the two
    // `vite build`s about 5 s, Playwright's two web servers starting before it
    // prints its first line 11 s in, and 3 s between the `chromium` run ending
    // and the `game` run starting. So the wrapper holds both stops with 6 s to
    // spare, not 10.
    // ⚠️ 16 s since #1648, which added a third build (the demo, 0.55 s by its
    // own count and 0.75 s between the lines either side of it) and a third
    // web server: from the last build to Playwright's first line took 8.4 to
    // 8.7 s on an EPYC 7763 (#1648's runs 40204135405 and 40207767424) against
    // 7.2 s on `main` (40200968492), and 6.3 s on a 9V45 (40209448380) against
    // 5.4 s (40199437881). That is about 2 s more, and the wrapper now holds
    // both stops with 4 s to spare.
    const BUILDS_MS = 16_000;
    expect(CHROMIUM_PART_MS + GAME_PART_MS + BUILDS_MS).toBeLessThanOrEqual(GATE_STEP_MS);
  });
});

describe('the nightly and demo workflows install the browser as the gate does — #2209', () => {
  const nightly = read(ROOT, '.github', 'workflows', 'nightly.yml');
  const demo = read(ROOT, '.github', 'workflows', 'demo-video.yml');

  it('installs the headless shell in every nightly job that runs a browser, and asks apt for nothing', () => {
    // Five installs, each `--with-deps` until #2209: the slow Ubuntu mirror
    // #2207 measured could stall any of them, and their fonts made a nightly
    // frame differ from a required one.
    const installs = runLines(nightly).filter((line) => line.includes('playwright install'));
    expect(installs.length).toBeGreaterThanOrEqual(5);
    for (const install of installs) expect(install).toBe(BROWSER_INSTALL);
    expect(runLines(nightly).filter((line) => ASKS_APT.test(line))).toEqual([]);
  });

  it('installs the headless shell for the demo video, and asks apt for ffmpeg alone', () => {
    const installs = runLines(demo).filter((line) => line.includes('playwright install'));
    expect(installs).toHaveLength(2);
    for (const install of installs) expect(install).toBe(BROWSER_INSTALL);
    // ffmpeg is not on the image, and Playwright's own has no libx264: the
    // one thing apt is asked for, with no recommended packages (no fonts).
    expect([...new Set(runLines(demo).filter((line) => ASKS_APT.test(line)))].sort()).toEqual([
      'sudo apt-get install --yes --no-install-recommends ffmpeg',
      'sudo apt-get update',
    ]);
  });
});

describe('the nightly workflow runs what left the required job, and cannot pass for it — #866', () => {
  const rules = read(ROOT, '.github', 'workflows', 'rules.yml');
  const nightly = read(ROOT, '.github', 'workflows', 'nightly.yml');
  const runCommands = (workflow: string): string[] =>
    [...workflow.matchAll(/^\s+run: (.+)$/gm)].map((match) => String(match[1]).trim());

  it('runs the uninstrumented Vitest files with the preset-route archive check on, and the stored light’s, on main — #2268, #2275, #4846', () => {
    // Unset, `preset-bake-archive.test.ts` skips and the step is green over a
    // check that never ran. On `main` only: the R2 token's environment
    // deploys from `main`, and a pull request's run without it would read the
    // public URL and be answered 403.
    const onMain = (value: string): string =>
      `\${{ github.ref == 'refs/heads/main' && '${value}' || '' }}`;
    const step = /- name: Tests outside coverage\n((?: {8}.*\n)+)/.exec(uncommented(nightly))?.[1];
    const secrets = Object.values(R2_ARCHIVE_VARIABLES).map(
      (name) => `          ${name}: \${{ secrets.${name} }}\n`,
    );
    expect(step).toBe(
      '        env:\n' +
        `          OYL_DEMO_BAKE_ARCHIVE_CHECK: ${onMain('1')}\n` +
        secrets.join('') +
        '        run: pnpm run test:uninstrumented\n',
    );
    // The job takes the token's environment on `main` alone.
    expect(jobField(jobsOf(nightly).get('heavy') ?? '', 'environment')).toBe(
      onMain('basemap-archive'),
    );
    // The stored light's check (#4846) reads the same archive, on `main` alone,
    // whatever the checks before it said.
    const light = /- name: Stored light against what stands beside its route\n((?: {8}.*\n)+)/.exec(
      jobsOf(nightly).get('heavy') ?? '',
    )?.[1];
    expect(light).toBe(
      "        if: ${{ !cancelled() && github.ref == 'refs/heads/main' }}\n" +
        '        env:\n' +
        secrets.join('') +
        '        run: pnpm --filter @onyourleft/web run light:bake -- --stands\n',
    );
    // And no other step or job is handed a secret.
    expect(uncommented(nightly).match(/secrets\./g)).toHaveLength(2 * secrets.length);
  });

  it('runs the uninstrumented Vitest files, and each half of the nightly browser checks in a job of its own — #1675', () => {
    const commands = runCommands(nightly);
    expect(commands).toContain('pnpm run test:uninstrumented');
    // The whole set in one command is the LOCAL form: on one worker it reached
    // its 840 s stop with tests not run (#1675), and beside its halves it
    // would run every case twice.
    expect(commands).not.toContain('pnpm run test:browser:nightly');
    const shards = nightlyShardScripts();
    expect(shards.length).toBeGreaterThanOrEqual(2);
    const jobs = [...jobsOf(nightly)];
    const homes = shards.map(([name]) => {
      const where = jobs.filter(([, job]) => job.includes(`run: pnpm run ${name}\n`));
      expect(
        where.map(([id]) => id),
        name,
      ).toHaveLength(1);
      expect(
        commands.filter((command) => command === `pnpm run ${name}`),
        name,
      ).toHaveLength(1);
      return where[0]?.[0];
    });
    // A runner each: two halves on one runner would share its CPU, which is
    // the cost one worker exists to avoid (#651).
    expect(new Set(homes).size).toBe(shards.length);
  });

  it('divides the nightly checks between its halves by file, every nightly spec in exactly one — #1675', () => {
    const [whole = ''] = playwrightRuns(webScripts()['test:browser:nightly']);
    expect(whole).toBe('--project nightly --workers 1');
    const tagged = [...new Set(NIGHTLY_CHECKS.map((check) => check.spec))];
    const filtersOf = new Map(
      nightlyShardScripts().map(([name, script]) => {
        const runs = playwrightRuns(script);
        expect(runs, name).toHaveLength(1);
        const run = String(runs[0]);
        // The whole run's project and worker, with this half's files after it.
        expect(run.startsWith(`${whole} `), name).toBe(true);
        expect(script, name).toMatch(
          /^vite build && vite build --config vite\.browser\.config\.ts && vite build --config vite\.demo\.config\.ts && playwright test /,
        );
        const filters = run.slice(whole.length).trim().split(/\s+/);
        // Playwright reads a positional argument as a pattern over the path.
        for (const filter of filters) {
          expect(
            tagged.filter((spec) => new RegExp(filter).test(spec)),
            `${name}: ${filter} names no nightly spec`,
          ).not.toEqual([]);
        }
        return [name, filters] as const;
      }),
    );
    for (const spec of tagged) {
      const halves = [...filtersOf]
        .filter(([, filters]) => filters.some((filter) => new RegExp(filter).test(spec)))
        .map(([name]) => name);
      // In none, a new nightly spec runs nowhere; in two, it runs twice.
      expect(halves, spec).toHaveLength(1);
    }
  });

  it('runs on a pull request that changes it or what only it tests, and on no other — #3494, #4676', () => {
    // The `pull_request` trigger's `paths:`, as written: one path a line,
    // between the key and the next key at the trigger's indent.
    const trigger = /^ {2}pull_request:\n((?: {4}.*\n)+)/m.exec(uncommented(nightly))?.[1] ?? '';
    const paths = /^ {4}paths:\n((?: {6}- .*\n)+)/m.exec(trigger)?.[1] ?? '';
    const listed = [...paths.matchAll(/^ {6}- (.+)$/gm)].map((match) => String(match[1]).trim());
    // A spec is the nightly's alone when every top-level describe and test in
    // it is a tagged one. One with a required describe too is tested in the
    // merge queue, and running twelve jobs for it is what #4676 stopped.
    const only = [...new Set(NIGHTLY_CHECKS.map((check) => check.spec))].filter((spec) => {
      const source = codeOf(spec);
      const tagged =
        source.match(/^test\.describe\(\s*'[^']+',\s*\{\s*tag:\s*NIGHTLY\s*\}/gm) ?? [];
      const all =
        source.match(/^test(?:\.describe)?(?:\.(?:only|skip|fixme|serial|parallel))?\(/gm) ?? [];
      expect(tagged.length, spec).toBeGreaterThan(0);
      return tagged.length === all.length;
    });
    // The control: both kinds exist, so the division was made.
    expect(only.length).toBeGreaterThan(0);
    expect(only).not.toContain('list-detail.browser.spec.ts');
    // The Vitest files the required run leaves out, from the script that runs
    // them, but the archive check, which skips on every pull request (#2275).
    const { scripts } = JSON.parse(read(ROOT, 'package.json')) as {
      scripts: Record<string, string>;
    };
    const vitest = (scripts['test:uninstrumented'] ?? '')
      .split(' ')
      .filter((word) => word.endsWith('.test.ts'));
    expect(vitest).toContain('apps/web/tools/demo/preset-bake-archive.test.ts');
    expect([...listed].sort()).toEqual(
      [
        '.github/workflows/nightly.yml',
        'apps/web/browser/nightly.ts',
        ...only.map((spec) => `apps/web/browser/${spec}`),
        ...vitest.filter((file) => !file.endsWith('/preset-bake-archive.test.ts')),
      ].sort(),
    );
  });

  it('holds each nightly shard’s loads of the realistic page inside 60 % of its stop, at the slowest load measured — #1698', () => {
    const bodies = [...taggedBodies()];
    const loadsIn = (spec: string): number =>
      loadsOfThePage(
        spec,
        bodies.filter(([key]) => key.startsWith(`${spec} › `)).map(([, body]) => body),
      );
    // The control: every spec that loads the page through `realistic-ride.ts`
    // and has a nightly describe is counted at one load or more, so a helper
    // renamed past the pattern is a red case rather than a shard of nothing.
    const realistic = SPECS.filter(
      (spec) =>
        codeOf(spec).includes("from './realistic-ride'") &&
        bodies.some(([key]) => key.startsWith(`${spec} › `)),
    );
    expect(realistic.length).toBeGreaterThan(0);
    for (const spec of realistic) expect(loadsIn(spec), spec).toBeGreaterThan(0);
    // A load two cases share is one load, and is not missed for being in a helper (#5173).
    expect(loadsIn('realistic-delivery.browser.spec.ts')).toBe(2);

    const whole = '--project nightly --workers 1';
    const budget = NIGHTLY_SHARE * (GATE_BUDGET_MS / 1000);
    for (const [name, script] of nightlyShardScripts()) {
      const filters = String(playwrightRuns(script)[0]).slice(whole.length).trim().split(/\s+/);
      const loads = realistic
        .filter((spec) => filters.some((filter) => new RegExp(filter).test(spec)))
        .reduce((sum, spec) => sum + loadsIn(spec), 0);
      expect(
        loads * SLOWEST_REALISTIC_LOAD_S,
        `${name}: ${String(loads)} loads of the realistic page`,
      ).toBeLessThanOrEqual(budget);
    }
  });

  it('holds every nightly job’s slowest measured run inside 60 % of its own stop — #1701', () => {
    // #1701's acceptance, as #1698 holds each realistic shard's loads: `heavy`
    // reached 1 242 s of its 1 800 s stop with the coverage report in it (run
    // 40853930991). The figures are the table in docs/agents/ci.md §4c
    // §"Coverage in a job of its own — #1701", one column per job id, so a job
    // added without being measured is a red case. `report` runs only after a
    // red run, so it has no reading to hold.
    // `ios` (#3615) runs rules.yml's iOS steps, so it is held against the
    // iOS shard's own table, §"The iOS shard — #1756".
    const measured = measuredShards('nightly-measurements');
    const measuredIos = measuredShards('ios-measurements');
    for (const [id, job] of jobsOf(nightly)) {
      if (id === 'report') continue;
      const stop = Number(jobField(job, 'timeout-minutes')) * 60;
      const slowest = Math.max(...(id === 'ios' ? measuredIos(id) : measured(id)));
      // A figure under 20 s is a typo, not a job that installs: #2285's
      // `coverage` installs and merges the halves in 27 to 36 s, and every
      // other job runs a suite and takes minutes (a minute was the floor
      // until then).
      expect(slowest, id).toBeGreaterThan(20);
      expect(slowest, id).toBeLessThanOrEqual(NIGHTLY_SHARE * stop);
    }
  });

  it('runs every nightly job on the standard runner, on actions pinned to a commit — CLAUDE.md §8', () => {
    // `ios` (#3615) is the iOS build every night, on exactly the standard
    // macOS label, as in rules.yml.
    for (const [id, job] of jobsOf(nightly)) {
      expect(jobField(job, 'runs-on'), id).toBe(id === 'ios' ? 'macos-latest' : 'ubuntu-latest');
    }
    const uses = [...nightly.matchAll(/^ +uses: (\S+)/gm)].map((match) => String(match[1]));
    for (const action of uses) expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it('reports a red run of any job, the second browser half included — #1675', () => {
    const jobs = jobsOf(nightly);
    const report = jobs.get('report') ?? '';
    const needs = (jobField(report, 'needs') ?? '')
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((id) => id.trim());
    expect(needs.sort()).toEqual([...jobs.keys()].filter((id) => id !== 'report').sort());
    // Over every job it needs, not one named job's result.
    expect(report).toContain(
      "(contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') ||\n       contains(needs.*.result, 'abandoned'))",
    );
  });

  it('leaves the required shards running the gate and the suite, with no coverage — #1280', () => {
    const commands = runCommands(rules);
    expect(commands).toEqual(
      expect.arrayContaining([
        ...requiredShardScripts().map((name) => `pnpm run ${name}`),
        // Every browser shard's gate, read from the scripts so a fourth or a
        // fifth (#2376) cannot be left out of the required run unnoticed.
        ...shardScripts().map(([name]) => gateCommand(name)),
      ]),
    );
    expect(commands).not.toContain('pnpm run test:browser:nightly');
    // The owner's ruling of 2026-10-12: the instrumented run is nightly. Back
    // in the required job it is 106 to 133 s of the slower runner's margin,
    // spent twice over the same files.
    expect(commands.filter((command) => /test:coverage|--coverage/.test(command))).toEqual([]);
  });

  it('instruments nothing by default, so `test:required` cannot take coverage through the config — #1286’s review', () => {
    // The pin above is on the command. `coverage.enabled: true` in the root
    // config would instrument `vitest run` with no flag at all, and put back
    // the 106 to 133 s with nothing red; `test:coverage` passes `--coverage`.
    expect(read(ROOT, 'vitest.config.ts')).not.toMatch(/\benabled\b/);
  });

  it('takes the coverage report nightly and publishes it, so it moved rather than stopped — #1280', () => {
    // The ruling moved the report; it did not drop it. Each of the three is a
    // way it stops being reported with nothing red: the run, the table in the
    // run's summary, the HTML artefact. Since #2285 the run is its halves and
    // the report is their merge.
    const commands = runCommands(nightly);
    const halves = coverageShardScripts();
    expect(halves.length).toBeGreaterThanOrEqual(2);
    for (const [name] of halves) expect(commands).toContain(`pnpm run ${name}`);
    // The whole run beside its halves would run every file twice a night.
    expect(commands).not.toContain('pnpm run test:coverage');
    expect(commands).toContain('pnpm run test:coverage:merge');
    expect(commands).toContain(
      'node scripts/coverage-summary.mjs >> "$GITHUB_STEP_SUMMARY" || true',
    );
    const upload =
      /^ +- name: Upload the coverage report\n((?: {8}.+\n)+)/m.exec(nightly)?.[1] ?? '';
    expect(upload).toMatch(/^ +uses: actions\/upload-artifact@[0-9a-f]{40} /m);
    expect(upload).toMatch(/^ +path: coverage\/$/m);
    // After the merge that writes it, or it publishes yesterday's nothing.
    expect(commands.indexOf('pnpm run test:coverage:merge')).toBeLessThan(
      commands.indexOf('node scripts/coverage-summary.mjs >> "$GITHUB_STEP_SUMMARY" || true'),
    );
    expect(nightly.indexOf('run: pnpm run test:coverage:merge')).toBeLessThan(
      nightly.indexOf('- name: Upload the coverage report'),
    );
  });

  /** The step of a job that runs this root script. */
  const runningIn = (job: string, name: string): string =>
    stepsOf(job).find((step) => step.includes(`run: pnpm run ${name}\n`)) ?? '';

  it('takes each half of the coverage report in a job of its own, with no browser shard or other suite beside it — #1701, #2285', () => {
    // After browser shard 1 in `heavy` the report took that job to 1 242 s of
    // its 1 800 s stop (run 40853930991): a slow runner would have stopped the
    // job and cancelled shard 1's tests with it. As one job of its own it then
    // took up to 1 798 s (#2285), so it is two, each on a runner of its own.
    const jobs = [...jobsOf(nightly)];
    const suitesOf = (job: string): string[] =>
      [...job.matchAll(/^ +run: pnpm (?:run )?(\S+)/gm)].map((match) => String(match[1]));
    const homes = coverageShardScripts().map(([name]) => {
      const where = jobs.filter(([, job]) => job.includes(`run: pnpm run ${name}\n`));
      expect(
        where.map(([id]) => id),
        name,
      ).toHaveLength(1);
      const [id = '', job = ''] = where[0] ?? [];
      expect(suitesOf(job), id).toEqual(['install', name]);
      // Two workers for every part on the runner's two cores (#2285, #3341,
      // #5173): with Vitest's three, two share a core and its whole-ride
      // cases pass their own timeouts on the EPYC 7763.
      // docs/agents/ci.md §4c §"Six coverage jobs and one beside them — #5173".
      expect(runningIn(job, name), id).toMatch(/^ {10}VITEST_MAX_WORKERS: '2'$/m);
      return id;
    });
    expect(new Set(homes).size).toBe(homes.length);

    // The merge: one job, nothing else run in it, after every half and only
    // them, and run when a half went red so that night still has a report.
    const merges = jobs.filter(([, job]) => job.includes('run: pnpm run test:coverage:merge\n'));
    expect(merges).toHaveLength(1);
    const [, merge = ''] = merges[0] ?? [];
    expect(suitesOf(merge)).toEqual(['install', 'test:coverage:merge']);
    const needs = (jobField(merge, 'needs') ?? '')
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((id) => id.trim());
    expect(needs.sort()).toEqual([...homes].sort());
    expect(jobField(merge, 'if')).toBe('${{ !cancelled() }}');
  });

  it('runs what left the coverage parts in a job of its own every night, with two workers and no blob — #5173', () => {
    // `check:test-split` (rule 7) holds which files these are; this, that a
    // night runs them: with the job gone they would be in no nightly run.
    const jobs = [...jobsOf(nightly)].filter(([, job]) =>
      job.includes('run: pnpm run test:coverage:beside\n'),
    );
    expect(jobs).toHaveLength(1);
    const [, job = ''] = jobs[0] ?? [];
    expect(
      [...job.matchAll(/^ +run: pnpm (?:run )?(\S+)/gm)].map((match) => String(match[1])),
    ).toEqual(['install', 'test:coverage:beside']);
    expect(runningIn(job, 'test:coverage:beside')).toMatch(/^ {10}VITEST_MAX_WORKERS: '2'$/m);
    // The merge counts what the parts upload: a blob from here would add
    // cases to the report with no coverage of their own.
    expect(job).not.toContain('upload-artifact');
    expect(jobField(job, 'if')).toBeUndefined();
    expect(stepsOf(job).filter((step) => /^ {8}(?:if|continue-on-error):/m.test(step))).toEqual([]);
  });

  it('hands each half to the merge under its own name, and merges from where the halves write — #2285', () => {
    // Vitest writes a half's results and coverage as a blob, and the merge
    // reads every blob in one directory. Two halves under one artefact name or
    // one file name would leave the merge one of them: a report of half the
    // files, green.
    const jobs = [...jobsOf(nightly)];
    const { scripts } = JSON.parse(read(ROOT, 'package.json')) as {
      scripts: Record<string, string>;
    };
    const merge = scripts['test:coverage:merge'] ?? '';
    const directory = /^vitest run --merge-reports=(\S+) --coverage$/.exec(merge)?.[1] ?? '';
    expect(directory, merge).not.toBe('');
    const [, mergeJob = ''] =
      jobs.find(([, job]) => job.includes('run: pnpm run test:coverage:merge\n')) ?? [];
    const mergeSteps = stepsOf(mergeJob);
    const mergeAt = mergeSteps.findIndex((step) =>
      step.includes('run: pnpm run test:coverage:merge'),
    );
    // Each line of a step, trimmed: compared as text, not built into a pattern.
    const linesOf = (step: string | undefined): string[] =>
      (step ?? '').split('\n').map((line) => line.trim());
    const halves = coverageShardScripts();
    for (const [index, [name, script]] of halves.entries()) {
      const n = String(index + 1);
      const file = `${directory}/coverage-${n}.json`;
      expect(script.split(' ').at(-1), name).toBe(`--outputFile.blob=${file}`);
      const [, job = ''] = jobs.find(([, one]) => one.includes(`run: pnpm run ${name}\n`)) ?? [];
      const upload =
        stepsOf(job).find((step) => /^ +uses: actions\/upload-artifact@/m.test(step)) ?? '';
      expect(linesOf(upload), name).toContain(`name: coverage-blob-${n}`);
      expect(linesOf(upload), name).toContain(`path: ${file}`);
      // A red half still counts in the report; a half that wrote nothing is red.
      expect(upload, name).toMatch(/^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
      expect(upload, name).toMatch(/^ +if-no-files-found: error$/m);
      const downloadAt = mergeSteps.findIndex(
        (step) =>
          /^ +uses: actions\/download-artifact@[0-9a-f]{40} /m.test(step) &&
          linesOf(step).includes(`name: coverage-blob-${n}`),
      );
      expect(downloadAt, name).toBeGreaterThanOrEqual(0);
      expect(linesOf(mergeSteps[downloadAt]), name).toContain(`path: ${directory}`);
      // A download must not be skipped while the merge runs: the report would
      // be of the other half alone.
      expect(mergeSteps[downloadAt], name).not.toMatch(/^ {8}if:/m);
      expect(downloadAt, name).toBeLessThan(mergeAt);
    }
    // Exactly the halves: a download of an artefact no half uploads fails the
    // job every night.
    expect(
      mergeSteps.filter((step) => /uses: actions\/download-artifact@/.test(step)),
    ).toHaveLength(halves.length);
  });

  it('still publishes the report when a nightly step went red — #1286’s review, #2285', () => {
    // A step runs only if every step before it succeeded, unless it says
    // otherwise. Without these conditions one red case costs that night's
    // coverage table too: the merge replays a red half's cases and exits red.
    const [, merge = ''] =
      [...jobsOf(nightly)].find(([, job]) => job.includes('run: pnpm run test:coverage:merge\n')) ??
      [];
    for (const name of ['Publish the coverage summary', 'Upload the coverage report']) {
      const step = stepsOf(merge).find((one) => one.startsWith(`name: ${name}\n`)) ?? '';
      expect(step, name).toMatch(/^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
    }
  });

  it('names the step that failed in the issue a red nightly run opens — #1286’s review', () => {
    // One issue for every nightly failure, so its body has to say which step:
    // since #1280 a case that fails only under coverage arrives here too.
    const report = jobsOf(nightly).get('report') ?? '';
    expect(report).toContain(
      'gh api "repos/${GH_REPO}/actions/runs/${RUN_ID}/attempts/${RUN_ATTEMPT}/jobs"',
    );
    expect(report).toContain(
      `--jq 'def red: .conclusion == "failure" or .conclusion == "cancelled"; .jobs[] | .name as $job | [.steps[] | select(red)] as $steps | if ($steps | length) > 0 then $steps[] | "- \\($job): \\(.name) (\\(.conclusion))" elif red then "- \\($job): \\(.conclusion), with no step to name\\(if (.steps | length) == 0 then "; no runner took it, so none of it ran" else "" end)" else empty end'`,
    );
    // What it read is in the body it files, and a read that failed says so
    // rather than filing an issue that names nothing.
    expect(report).toContain('${steps:-(the steps could not be read; open the run)}');
  });

  it('builds the iOS app every night with the required shard’s own steps, whatever changed — #3615', () => {
    // The required shard runs only on a change that can affect the app, so
    // the night is where a change its filter did not foresee is seen. Built
    // here with no condition: an `if:` would make the night skip it too.
    const ios = jobsOf(nightly).get('ios') ?? '';
    const required = jobsOf(rules).get('ios') ?? '';
    expect(jobField(ios, 'runs-on')).toBe('macos-latest');
    expect(jobField(ios, 'if')).toBeUndefined();
    expect(jobField(ios, 'needs')).toBeUndefined();
    expect(jobField(ios, 'timeout-minutes')).toBe(jobField(required, 'timeout-minutes'));
    // Line for line, from the Xcode it selects to the launch: a step changed
    // in one and not the other is a night that proves something else.
    const fromEnv = (job: string): string => {
      const code = uncommented(job).replace(/\n+$/, '\n');
      return code.slice(code.indexOf('\n    env:\n'));
    };
    expect(fromEnv(required)).toContain('xcodebuild');
    expect(fromEnv(required)).toContain('ios-ci.mjs launch');
    expect(fromEnv(ios)).toBe(fromEnv(required));
  });

  it('does not run on the merge queue, where it could not block and would report as a red night — #2198', () => {
    // Not a required check, so a queue run of it decides nothing; and its
    // `report` job runs on every event but `pull_request`, so a red queue run
    // would open the nightly issue for a pull request that has not merged.
    expect(nightly).not.toMatch(/^ {2}merge_group:/m);
    expect(nightly).toMatch(/^ {2}pull_request:\s*$/m);
  });

  it('reports under a name that is not the required check, on a schedule', () => {
    expect(nightly).not.toMatch(/^\s*name: Repository rules\s*$/m);
    expect(nightly).toMatch(/^\s+schedule:\s*$/m);
    expect(nightly).toMatch(/^\s+- cron: '[^']+'/m);
    expect(nightly).toMatch(/^\s+workflow_dispatch:/m);
  });

  it('holds a read-only token, and issues: write only in the job that reports a red run', () => {
    const workflowLevel = /^permissions:\n((?: +.+\n)+)/m.exec(nightly)?.[1];
    expect(workflowLevel).toBe('  contents: read\n');
    const writes = [...nightly.matchAll(/^ +([\w-]+): write *$/gm)].map((m) => String(m[1]));
    expect(writes).toEqual(['issues']);
  });
});

describe('the required check is one job over every shard — #1285', () => {
  const workflow = read(ROOT, '.github', 'workflows', 'rules.yml');
  const jobs = jobsOf(workflow);
  const named = [...jobs].filter(([, job]) => jobField(job, 'name') === REQUIRED_CHECK);
  const aggregate = named[0]?.[1] ?? '';
  const shards = new Map([...jobs].filter(([, job]) => jobField(job, 'name') !== REQUIRED_CHECK));
  /**
   * #3615: the job that decides whether `ios` runs. It is in `needs:` like a
   * shard, so a filter that failed fails the check, but it installs nothing
   * and gates nothing of its own: the shards that do the work are the others.
   */
  const FILTER = 'changes';
  /**
   * The verdict's allowance, as the `rules` job writes it: `ios` when the
   * filter said `ios=false` (#3615), and the eleven web shards on a pull
   * request (#4676).
   */
  const SKIP_ALLOWED =
    "${{ format('{0} {1}', needs.changes.result == 'success' && needs.changes.outputs.ios == 'false' && 'ios' || '', github.event_name == 'pull_request' && needs.changes.result == 'success' && 'tests-1 tests-2 tests-3 tests-4 browser-1 browser-2 browser-3 browser-4 browser-5 browser-6 browser-7' || '') }}";
  /**
   * #3924: the lookup that names `ios` when GitHub abandoned it with no runner
   * on a merge-queue run, and the allowance the verdict reads it through.
   */
  const NEVER_ACQUIRED_LOOKUP = "bash scripts/never-acquired.sh ios 'iOS simulator build'";
  const NEVER_ACQUIRED = '${{ steps.acquired.outputs.shards }}';
  const working = new Map([...shards].filter(([id]) => id !== FILTER));
  /**
   * #3874: the shards that run bash and nothing else, so install nothing:
   * `check:repo`'s commands, and the hosted box's suites.
   */
  const NO_INSTALL = ['bare-clone', 'vps'];

  /** What a job runs: every `run:` line, with a concurrent step's commands unfolded. */
  const commandsOf = (job: string): string[] => {
    const lines = [...job.matchAll(/^ +run: (.+)$/gm)].map((match) => String(match[1]).trim());
    const folded =
      /^ +bash scripts\/run-concurrently\.sh\n((?: +'.+' '.+'\n)+)/m.exec(job)?.[1] ?? '';
    const concurrent = [...folded.matchAll(/^ +'[^']+' '(.+)'$/gm)].map((match) =>
      String(match[1]),
    );
    const block = [...job.matchAll(/^ +run: \|\n((?: {10}.+\n)+)/gm)].flatMap((match) =>
      String(match[1])
        .split('\n')
        .map((line) => line.trim()),
    );
    return [...lines, ...concurrent, ...block];
  };

  it('reports under the required name from exactly one job, and from the workflow', () => {
    // `main` requires a status check whose context is this string. Renamed,
    // the required check never reports and no pull request can merge; given
    // to a second job, a green shard could report it.
    expect(workflow).toMatch(new RegExp(`^name: ${REQUIRED_CHECK}$`, 'm'));
    expect(named).toHaveLength(1);
    expect(shards.size).toBeGreaterThanOrEqual(3);
  });

  it('triggers on every pull request: no path filter, and the event is present', () => {
    // A filter, or a missing event, makes the required check never report.
    const on = /^on:\n((?: {2}.+\n|\n)+)/m.exec(workflow)?.[1] ?? '';
    expect(on).toMatch(/^ {2}pull_request:\s*$/m);
    expect(on).not.toMatch(/paths(-ignore)?:|branches-ignore:/);
  });

  it('triggers on the merge queue too, with nothing that narrows it — #2198', () => {
    // The queue merges only once the required check has reported on its own
    // ref. Without the event it never reports there, and every queued pull
    // request waits until the queue times it out. Nothing under it either: a
    // `branches:` filter that left `main` out is the same failure, and the
    // bare event cannot be narrowed by mistake.
    const on = /^on:\n((?: {2}.+\n| *#.*\n|\n)+)/m.exec(workflow)?.[1] ?? '';
    expect(on).toMatch(/^ {2}merge_group:\s*$/m);
    expect(on).not.toMatch(/^ {2}merge_group:\s*\n {4}\S/m);
    // A queue run is never cancelled by the next one: cancelled, the required
    // check fails and the pull request leaves the queue.
    expect(workflow).toMatch(
      /^ {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
    );
    // Under `merge_group` the pull request's payload is absent, so a step that
    // read it would run on an empty value in the queue alone. One step is the
    // exception, by design (#3205): `Commit identity` must tell a fork's pull
    // request from this repository's, which only the payload says, and each of
    // its reads falls back to the queue's own field or sits behind an
    // event_name test -- the #3205 describe below holds that. `Secret paths
    // added in the range` (#3738) reads the same range the same way, and the
    // #3738 describe below holds that one. And the queue-commit guard (#4676)
    // reads the head, which its script asks for on a pull request alone.
    const withoutIdentity = workflow
      .replace(/^\s*#.*\n/gm, '')
      .replace(/^ {6}- name: Commit identity\n(?: {8}.*\n)+/m, '')
      .replace(/^ {6}- name: Secret paths added in the range\n(?: {8}.*\n)+/m, '')
      .replace(/^ {6}- name: The head is not a merge-queue commit\n(?: {8}.*\n)+/m, '');
    expect(withoutIdentity).not.toMatch(
      /github\.event\.pull_request|github\.(base|head)_ref|GITHUB_(BASE|HEAD)_REF/,
    );
  });

  it('runs on no push of its own: after-merge.yml calls it, with a group per commit — #4676', () => {
    const on = /^on:\n((?: {2}.+\n)+)/m.exec(uncommented(workflow))?.[1] ?? '';
    expect(on).not.toMatch(/^ {2}push:/m);
    expect(on).toMatch(/^ {2}workflow_call:$/m);
    // GitHub cancels a waiting run when a newer one joins its group, so the
    // branch's group would leave the older of two quick pushes untested.
    expect(workflow).toMatch(
      /^ {2}group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name == 'push' && github\.sha \|\| github\.ref \}\}$/m,
    );
  });

  it('waits for every shard: a job it does not need cannot block a merge', () => {
    const needs = (jobField(aggregate, 'needs') ?? '')
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '');
    expect(needs.sort()).toEqual([...shards.keys()].sort());
  });

  it('runs whatever the shards did, and passes only if every one succeeded', () => {
    // Skipped when a shard fails, without this — and GitHub counts a skipped
    // required check as passing.
    expect(jobField(aggregate, 'if')).toBe('always()');
    // The verdict is the checker over ALL of `needs`, so a shard added to
    // `needs:` is judged without a second edit; its suite holds that failure,
    // cancelled and skipped each fail, and so does no shard at all. Before it,
    // since #3924, the one lookup that may name an `abandoned` it then passes;
    // after it, since #4676, the guard that can only fail.
    expect(commandsOf(aggregate)).toEqual([
      NEVER_ACQUIRED_LOOKUP,
      'bash scripts/check-shard-results.sh',
      'bash scripts/not-queue-commit.sh',
    ]);
    expect(aggregate).toMatch(/^ {10}NEEDS: \$\{\{ toJSON\(needs\) \}\}$/m);
    expect([...shards.values()].flatMap(commandsOf)).toContain(
      'bash scripts/check-shard-results.test.sh',
    );
    // On a job, this reports a failure to `needs` as success; on a step, it
    // turns a red step green. Neither belongs in a gate.
    expect(uncommented(workflow)).not.toContain('continue-on-error');
    // The verdict step must run on every event and its exit must reach the
    // job. A step-level `if:` or a `shell:` override (`... || true`) switches
    // it off with every shard red, and the check would pass.
    const steps = uncommented(aggregate)
      .split(/^ {6}- /m)
      .slice(1);
    const verdict = steps.find((step) => step.includes('check-shard-results.sh')) ?? '';
    expect(verdict).not.toMatch(/^ +(if|shell|continue-on-error):/m);
    expect(uncommented(aggregate).match(/^ +(if|shell):/gm)).toHaveLength(1);
    // Across the file: the job-level `if:` above, the eleven web shards’
    // (#4676) and `ios`'s (#3615), the cases below, are the only conditions
    // (the Docker logout's `always()` left with the Docker Hub login, #1231).
    // Any step-level `if:` can skip a gate command in a shard and the shard
    // still succeeds.
    expect(
      uncommented(workflow)
        .match(/^ +if: .+$/gm)
        ?.map((line) => line.trim()),
    ).toEqual([
      ...WEB_SHARDS.map(() => `if: ${WEB_CONDITION}`),
      `if: ${IOS_CONDITION}`,
      'if: always()',
    ]);
    // Each a job-level one, on the job it is meant for.
    for (const [id, job] of shards) {
      const expected = WEB_SHARDS.includes(id)
        ? WEB_CONDITION
        : id === 'ios'
          ? IOS_CONDITION
          : undefined;
      expect(jobField(job, 'if'), id).toBe(expected);
    }
    expect(uncommented(workflow)).not.toMatch(/^ +shell:/m);
    // A stop of its own, so it cannot be what hangs the required check.
    expect(Number(jobField(aggregate, 'timeout-minutes'))).toBeLessThanOrEqual(5);
  });

  it('skips the iOS build only on the filter’s word, and passes that skip alone — #3615', () => {
    // The filter is a job of its own that `ios` waits for, and `ios` runs on
    // exactly 'true': any other output, an empty one included, is a skip.
    const filter = jobs.get(FILTER) ?? '';
    const ios = jobs.get('ios') ?? '';
    expect(jobField(ios, 'needs')).toBe(FILTER);
    expect(jobField(ios, 'if')).toBe(IOS_CONDITION);
    expect(commandsOf(filter)).toEqual(['bash scripts/ios-affected.sh']);
    expect(filter).toMatch(/^ {6}ios: \$\{\{ steps\.filter\.outputs\.ios \}\}$/m);
    // A pull request is read against the test merge's first parent, which a
    // checkout of one commit does not have.
    expect(filter).toMatch(/^ {10}fetch-depth: 2$/m);
    // Its bases are the queue's and the push's, never the pull request
    // payload's (#2198): under `merge_group` that payload is absent.
    expect(filter).toMatch(/^ {10}QUEUE_BASE: \$\{\{ github\.event\.merge_group\.base_sha \}\}$/m);
    expect(filter).toMatch(/^ {10}PUSH_BASE: \$\{\{ github\.event\.before \}\}$/m);
    expect(Number(jobField(filter, 'timeout-minutes'))).toBeLessThanOrEqual(5);
    // Its suite runs in a shard.
    expect([...working.values()].flatMap(commandsOf)).toContain(
      'bash scripts/ios-affected.test.sh',
    );
    // The verdict allows a skipped `ios` only when the filter SUCCEEDED and
    // said 'false'; check-shard-results.test.sh holds that the allowance
    // passes a skip and still fails a failure or a cancel.
    expect(aggregate).toContain(`          SKIP_ALLOWED: ${SKIP_ALLOWED}\n`);
    expect(uncommented(workflow).match(/SKIP_ALLOWED/g)).toHaveLength(1);
  });

  it('passes an abandoned iOS build only when no runner took it, in the queue — #3924', () => {
    // The lookup is a step of the required job, with no condition of its own
    // (the test above holds that), before the verdict that reads its output.
    const steps = stepsOf(aggregate);
    const lookupAt = steps.findIndex((step) => step.includes(NEVER_ACQUIRED_LOOKUP));
    const verdictAt = steps.findIndex((step) => step.includes('check-shard-results.sh'));
    expect(lookupAt).toBeGreaterThan(-1);
    expect(lookupAt).toBeLessThan(verdictAt);
    const lookup = steps[lookupAt] ?? '';
    // Its output is read by the id it is written under.
    expect(lookup).toMatch(/^ {8}id: acquired$/m);
    // It is told the event, so a pull request or a push is never looked up,
    // and the shard's own result, so only an `abandoned` one is.
    expect(lookup).toMatch(/^ {10}EVENT: \$\{\{ github\.event_name \}\}$/m);
    expect(lookup).toMatch(/^ {10}RESULT: \$\{\{ needs\.ios\.result \}\}$/m);
    // The job's own token, not a secret: the file holds one secret reference.
    expect(lookup).toMatch(/^ {10}GH_TOKEN: \$\{\{ github\.token \}\}$/m);
    // The job name it looks up is the `ios` shard's.
    expect(jobField(jobs.get('ios') ?? '', 'name')).toBe('iOS simulator build');
    // The verdict reads the allowance from that step and from nowhere else.
    const verdict = steps[verdictAt] ?? '';
    expect(verdict).toContain(`          NEVER_ACQUIRED: ${NEVER_ACQUIRED}\n`);
    expect(uncommented(workflow).match(/NEVER_ACQUIRED/g)).toHaveLength(1);
    // The lookup lists this run's jobs, so the required job, and only it, may
    // read Actions; nothing in the file writes.
    expect(/^ {4}permissions:\n((?: {6}.+\n)+)/m.exec(aggregate)?.[1]).toBe(
      '      contents: read\n      actions: read\n',
    );
    for (const [id, job] of shards) {
      expect(job, id).not.toMatch(/^ {4}permissions:/m);
    }
    expect(uncommented(workflow)).not.toMatch(/^ +[\w-]+: write *$/m);
    // Its suite runs in a shard.
    expect([...working.values()].flatMap(commandsOf)).toContain(
      'bash scripts/never-acquired.test.sh',
    );
  });

  it('runs the Vitest and browser shards on every event but a pull request, and passes their skip only there — #4676', () => {
    // Every Vitest shard and every browser shard, and nothing else: `checks`
    // carries the repository rules and the shell suites, and `lint` is lint.
    const gated = [...shards].filter(([, job]) => jobField(job, 'if') === WEB_CONDITION);
    expect(gated.map(([id]) => id).sort()).toEqual([...WEB_SHARDS].sort());
    expect([...shards.keys()].filter((id) => /^(tests|browser)-\d+$/.test(id)).sort()).toEqual(
      [...WEB_SHARDS].sort(),
    );
    // They wait for nothing: a job they needed that failed or was skipped
    // would skip them in the queue, where they are the gate.
    for (const id of WEB_SHARDS) {
      expect(jobField(jobs.get(id) ?? '', 'needs'), id).toBeUndefined();
    }
    // What a pull request still runs, whatever it changes.
    for (const id of ['checks', 'lint', 'bare-clone', 'vps', FILTER]) {
      expect(jobField(jobs.get(id) ?? '', 'if'), id).toBeUndefined();
      expect(jobField(jobs.get(id) ?? '', 'needs'), id).toBeUndefined();
    }
    // The verdict allows their skip only on a pull request whose `changes` job
    // succeeded: under merge_group and push that half is empty, so a skipped
    // test shard fails the required check there. The case above holds that
    // this is the line the workflow has.
    expect(SKIP_ALLOWED).toContain(
      `github.event_name == 'pull_request' && needs.changes.result == 'success' && '${WEB_SHARDS.join(' ')}' || ''`,
    );
  });

  it('refuses a pull request whose head is a merge-queue commit — #4676', () => {
    // The required check is matched by name on a commit, and a pull request's
    // has no tests behind it. The step has no condition (the case above counts
    // them), so it cannot be skipped; its suite holds what it refuses.
    const guard = stepsOf(aggregate).find((step) => step.includes('not-queue-commit.sh')) ?? '';
    expect(guard).toMatch(/^ {10}EVENT: \$\{\{ github\.event_name \}\}$/m);
    // Through `env`, never spliced into the shell; the head, not the merge.
    expect(guard).toMatch(/^ {10}HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m);
    expect(guard).toMatch(/^ {10}GH_TOKEN: \$\{\{ github\.token \}\}$/m);
    expect([...working.values()].flatMap(commandsOf)).toContain(
      'bash scripts/not-queue-commit.test.sh',
    );
  });

  it('runs the two files that pin these workflows on a pull request too, in `lint` — #4676', () => {
    const { scripts } = JSON.parse(read(ROOT, 'package.json')) as {
      scripts: Record<string, string>;
    };
    expect(scripts['test:workflows']).toBe(
      'vitest run apps/web/browser/nightly-split.test.ts apps/mobile/tools/ios-ci.test.mjs',
    );
    // `lint` has no condition (the case above), and runs nothing at the same
    // time as this step, so no case shares its CPU (#651).
    const lint = jobs.get('lint') ?? '';
    expect(commandsOf(lint).filter((one) => one === 'pnpm run test:workflows')).toHaveLength(1);
    expect(lint).not.toContain('run-concurrently');
  });

  it('runs every command the one job ran, each in exactly one shard — nothing left the required check', () => {
    // The whole of what `Repository rules` ran as one job at #1285's base
    // (af67cf98), less the two steps that gate nothing (the CPU line and the
    // Docker logout). A command that leaves this workflow, or lands in the
    // aggregating job where nothing waits for it, is a red case here; so is
    // one that runs in two shards.
    const required = [
      'bash scripts/run-concurrently.test.sh',
      'pnpm install --frozen-lockfile',
      'bash scripts/check-repo-rules.sh',
      'bash scripts/check-repo-rules.test.sh',
      'bash scripts/check-licence-hashes.sh',
      'bash scripts/check-licence-hashes.test.sh',
      'bash scripts/check-env-example.sh',
      'bash scripts/check-env-example.test.sh',
      'bash scripts/check-doc-links.sh',
      'bash scripts/check-doc-links.test.sh',
      'shellcheck --version && shellcheck scripts/*.sh',
      'pnpm run format:check',
      'pnpm run lint',
      // #2272: lint is a process per project, and its runner has a suite.
      'bash scripts/lint.test.sh',
      'pnpm run typecheck',
      'bash scripts/check-a11y-suite.test.sh',
      'pnpm run check:test-split',
      'bash scripts/check-test-split.test.sh',
      'pnpm run check:wiring',
      'bash scripts/check-wiring.test.sh',
      'pnpm run check:cost-model',
      'bash scripts/check-cost-model.test.sh',
      'bash scripts/coverage-summary.test.sh',
      'bash scripts/check-dependency-licences.test.sh',
      'pnpm run check:licences',
      'pnpm run build',
      'bash scripts/check-instance-image.sh',
      'bash scripts/check-instance-image.test.sh',
      'pnpm run check:a11y-suite',
      'pnpm run test:a11y',
      'pnpm run check:capacitor',
      'bash scripts/check-capacitor-generated.test.sh',
      'bash scripts/check-third-party-notices.test.sh',
      'pnpm run check:notices',
      // #3879: later than #1285's base, and pinned here too, so neither can
      // leave every shard: the pull-request text suite (#3726), until now
      // held only through `check:repo`, and the compose image checker and its
      // suite (#3729), held by nothing.
      'bash scripts/check-pr-text.test.sh',
      'bash scripts/check-compose-images.sh',
      'bash scripts/check-compose-images.test.sh',
      // #2154: the one Vitest command is a command per Vitest shard.
      ...requiredShardScripts().map((name) => `pnpm run ${name}`),
      // #2207: the headless shell and nothing from apt, @see the case below.
      BROWSER_INSTALL,
      // #1362: the one gate command is a command per browser shard.
      ...shardScripts().map(([name]) => gateCommand(name)),
    ];
    const ran = new Map([...working].map(([id, job]) => [id, commandsOf(job)]));
    for (const command of required) {
      const where = [...ran].filter(([, commands]) => commands.includes(command)).map(([id]) => id);
      // The install is each shard's own but the two that run bash and
      // nothing else (#3874), and the browser install each browser shard's
      // (#1362); everything else runs once.
      const expected =
        command === 'pnpm install --frozen-lockfile'
          ? working.size - NO_INSTALL.length
          : command.includes('playwright install')
            ? shardScripts().length
            : 1;
      expect(where, command).toHaveLength(expected);
    }
    // The Vitest runs `check:test-split` reasons about share a runner with
    // nothing that would slow a case past its timeout: no concurrent step and
    // no browser in a Vitest shard, one part of the required run to a shard,
    // and the accessibility gate beside one of them (#2154).
    const parts = requiredShardScripts().map((name) => `pnpm run ${name}`);
    expect(parts.length, 'parts of the required run').toBeGreaterThanOrEqual(2);
    const vitest = [...ran].filter(([, commands]) => parts.some((part) => commands.includes(part)));
    expect(vitest).toHaveLength(parts.length);
    for (const [id, commands] of vitest) {
      expect(
        commands.filter((command) => parts.includes(command)),
        id,
      ).toHaveLength(1);
      expect(commands.join('\n'), id).not.toMatch(/run-concurrently|playwright|test:browser/);
    }
    expect(vitest.filter(([, commands]) => commands.includes('pnpm run test:a11y'))).toHaveLength(
      1,
    );
  });

  it('runs bash and nothing else in the two shards with no install — #3874', () => {
    for (const id of NO_INSTALL) {
      const job = jobs.get(id) ?? '';
      expect(job, id).toMatch(/^ +bash scripts\/run-concurrently\.sh$/m);
      // The CPU line, and bash scripts through the concurrency runner: no
      // install, no Node, no build, nothing a missing toolchain would skip.
      expect(
        commandsOf(job).filter(
          (command) =>
            command !== '>-' &&
            !command.startsWith('lscpu ') &&
            !/^bash [\w./-]+\.sh( |$)/.test(command) &&
            command !== 'shellcheck apps/instance/deploy/vps/*.sh',
        ),
        id,
      ).toEqual([]);
      // #3879: and no action beyond the checkout and, in `vps`, the box-git
      // cache (#3884). A `uses:` step is no `run:` line, so the filter above
      // cannot see one: a setup action added here installs as surely.
      expect(
        [...uncommented(job).matchAll(/^ +(?:- )?uses: ([^@\s]+)@/gm)].map((match) =>
          String(match[1]),
        ),
        id,
      ).toEqual(id === 'vps' ? ['actions/checkout', 'actions/cache'] : ['actions/checkout']);
      // A shard like the others, with no condition: `rules` needs it (the case
      // above), and the concurrency runner's suite runs in `checks`, which
      // `rules` needs as well.
      expect(jobField(job, 'needs'), id).toBeUndefined();
      expect(jobField(job, 'if'), id).toBeUndefined();
    }
    expect(commandsOf(jobs.get('checks') ?? '')).toContain('bash scripts/run-concurrently.test.sh');
  });

  it('runs `check:repo` in the `bare-clone` shard, command for command — #3874', () => {
    // The bare-clone set is what a contributor runs as `pnpm run check:repo`;
    // read from package.json, so a command added there and not here, or here
    // and not there, is a red case.
    const { scripts } = JSON.parse(read(ROOT, 'package.json')) as {
      scripts: Record<string, string>;
    };
    const checkRepo = (scripts['check:repo'] ?? '').split(' && ');
    expect(checkRepo.length).toBeGreaterThanOrEqual(5);
    const bareClone = commandsOf(jobs.get('bare-clone') ?? '').filter((command) =>
      command.startsWith('bash '),
    );
    expect(bareClone.sort()).toEqual([...checkRepo].sort());
  });

  it('runs every suite of the hosted box in the `vps` shard, and none anywhere else — #3874', () => {
    // Each hosted-deploy suite was one more entry in `Checks, concurrently`
    // until that job was within a minute of its stop. The list is derived
    // from the directory, so a new suite there that is run nowhere, or run in
    // `checks` again, is a red case rather than a slower `checks`.
    const VPS = join(ROOT, 'apps', 'instance', 'deploy', 'vps');
    const suites = readdirSync(VPS)
      .filter((name) => name.endsWith('.test.sh'))
      .map((name) => `apps/instance/deploy/vps/${name}`);
    expect(suites.length).toBeGreaterThanOrEqual(5);
    // #3879: the whole command list, exactly. A prefix match let a suite run
    // as `bash …/deploy.test.sh || true`, or with an argument that selects no
    // case, and stay green. So each suite runs as `bash <suite>` and nothing
    // else, with two known forms: the checklist suite as its parts (#3731),
    // and the deploy and release suites under the box's own git (#3871) --
    // which pins the suites that may carry that wrapper, too.
    // #4786: the parts are the suite's own, one `if part <name>; then` block
    // each, not a list typed here. Typed, a block added to the suite and not
    // to the workflow was cases no job ran, with every count still green.
    // #4800: every call of `part` is counted, however it is written, since a
    // block spelt another way was that same hole.
    const BOX_GIT = 'bash scripts/with-box-git.sh ';
    const checklistParts = partCalls(read(VPS, 'check.test.sh'));
    expect(checklistParts, 'a call of `part` with no plain name').not.toContain('');
    expect(checklistParts.length).toBeGreaterThanOrEqual(5);
    expect(new Set(checklistParts).size, 'a block a part').toBe(checklistParts.length);
    const PARTS: Record<string, readonly string[]> = { 'check.test.sh': checklistParts };
    const UNDER_BOX_GIT = ['deploy.test.sh', 'oyl-release.test.sh'];
    for (const name of [...Object.keys(PARTS), ...UNDER_BOX_GIT]) {
      expect(suites, name).toContain(`apps/instance/deploy/vps/${name}`);
    }
    const expected = suites.flatMap((suite) => {
      const name = suite.slice(suite.lastIndexOf('/') + 1);
      const runs = (PARTS[name] ?? ['']).map((part) =>
        part === '' ? `bash ${suite}` : `bash ${suite} --part ${part}`,
      );
      return UNDER_BOX_GIT.includes(name) ? runs.map((run) => `${BOX_GIT}${run}`) : runs;
    });
    // The CPU line, and the folded `run: >-` whose commands are unfolded.
    const vps = commandsOf(jobs.get('vps') ?? '').filter(
      (command) => command !== '>-' && !command.startsWith('lscpu '),
    );
    expect(vps.sort()).toEqual(['shellcheck apps/instance/deploy/vps/*.sh', ...expected].sort());
    // And no other shard names the directory in a command.
    for (const [id, job] of working) {
      if (id === 'vps') continue;
      expect(
        commandsOf(job).filter((command) => command.includes('apps/instance/deploy/vps/')),
        id,
      ).toEqual([]);
    }
  });

  it('reads every spelling of a call of `part`, and nothing that only names it — #4800', () => {
    for (const call of [
      'if part next; then',
      '  if part next; then',
      'if  part next ; then',
      'if part "next"; then',
      "if part 'next'; then",
      'if part next && [ -n "${x}" ]; then',
      'if [ -n "${x}" ] && part next; then',
      'if ! part next; then',
      'elif part next; then',
      'part next && {',
      'part next || return',
      'if part next',
      'if (part next); then',
      // #4791: a case's arm, which the reader took and nothing here held.
      'case x in x) part next && : ;; esac',
    ]) {
      expect(partCalls(`x=1\n${call}\n`), call).toEqual(['next']);
    }
    expect(partCalls('if part a || part b; then')).toEqual(['a', 'b']);
    // A name this cannot read is a call all the same, and a red case above.
    for (const call of ['if part "${NAME}"; then', 'if part; then', 'part $1 && run']) {
      expect(partCalls(call), call).toEqual(['']);
    }
    for (const not of [
      'part() { [ -z "${PART}" ] || [ "${PART}" = "$1" ]; }',
      '# if part next; then',
      'if [ "${1:-}" = --part ]; then',
      "printf 'usage: check.test.sh [--part host]\\n' >&2",
      'expect "inside: a rule for part of the bucket only"',
      'if partial next; then',
    ]) {
      expect(partCalls(`${not}\n`), not).toEqual([]);
    }
  });

  it('caches the box’s git package in `vps`, keyed on its pin, and runs the wrapper’s suite in `checks` — #3884', () => {
    // The fetch from Ubuntu's archive failed two required runs on #3880.
    // with-box-git.sh verifies whatever the cache hands it (its suite holds
    // that); this holds that the cache is there to hand it anything: a step
    // keyed on the pin file and nothing broader, pinned to a commit, and the
    // directory named to the step that runs the wrapper.
    const vps = jobs.get('vps') ?? '';
    const cache =
      /^ {6}- name: .+\n {8}uses: actions\/cache@([0-9a-f]+) .*\n {8}with:\n((?: {10}.+\n)+)/m.exec(
        vps,
      );
    expect(cache?.[1]).toMatch(/^[0-9a-f]{40}$/);
    const settings = cache?.[2] ?? '';
    expect(settings).toMatch(/^ {10}path: \$\{\{ runner\.temp \}\}\/box-git$/m);
    expect(settings).toMatch(
      /^ {10}key: box-git-.*\$\{\{ hashFiles\('scripts\/with-box-git\.pin'\) \}\}$/m,
    );
    expect(settings).not.toMatch(/restore-keys/);
    const suites = /^ {6}- name: VPS suites, concurrently\n((?: {8}.+\n)+)/m.exec(vps)?.[1] ?? '';
    expect(suites).toContain('bash scripts/with-box-git.sh ');
    expect(suites).toMatch(/^ {10}WITH_BOX_GIT_CACHE: \$\{\{ runner\.temp \}\}\/box-git$/m);
    expect(vps.indexOf('uses: actions/cache@')).toBeLessThan(
      vps.indexOf('- name: VPS suites, concurrently'),
    );
    expect(commandsOf(jobs.get('checks') ?? '')).toContain('bash scripts/with-box-git.test.sh');
  });

  it('installs only the browser the gate launches, and nothing from Ubuntu’s archives — #2207', () => {
    // Every timed-out `Install the pinned Chromium` (three on 2026-11-05) spent
    // its ten minutes in apt: `--with-deps` downloads 21.9 MB of fonts the
    // runner image lacks from its Ubuntu mirror, at 30 to 40 kB/s on a bad
    // day, while Playwright's CDN served the browsers in about 6 s. The image
    // already carries every shared library a headless Chromium needs, so
    // the step asks apt for nothing, and a library the image ever drops is
    // Playwright's "Host system is missing dependencies" at launch, red and
    // named. docs/agents/ci.md section 4c "The browser install -- #2207".
    const browserShards = [...shards].filter(([, job]) => job.includes('playwright'));
    expect(browserShards).toHaveLength(shardScripts().length);
    for (const [id, job] of browserShards) {
      expect(
        commandsOf(job).filter((command) => command.includes('playwright install')),
        id,
      ).toEqual([BROWSER_INSTALL]);
    }
    expect(runLines(workflow).filter((line) => ASKS_APT.test(line))).toEqual([]);
  });

  it('reads every spelling of asking apt, and not a path through /etc/apt — #2209', () => {
    for (const asks of [
      'pnpm exec playwright install --with-deps chromium',
      'pnpm exec playwright install-deps chromium',
      'sudo apt-get install --yes fonts-liberation',
      'sudo apt -y install fonts-liberation',
      'sudo apt update',
      'apt install ffmpeg',
      '/usr/bin/apt install ffmpeg',
    ]) {
      expect(ASKS_APT.test(asks), asks).toBe(true);
    }
    for (const not of [
      'sudo rm -f /etc/apt/sources.list.d/google-chrome.list \\',
      BROWSER_INSTALL,
      'pnpm run adapt',
    ]) {
      expect(ASKS_APT.test(not), not).toBe(false);
    }
    // A `run: |` block is read line by line, and a comment is not a command.
    expect(
      runLines(
        '      - name: x\n        run: |\n          # apt update\n          sudo apt update\n',
      ),
    ).toEqual(['sudo apt update']);
  });

  it('launches only the browser the installs fetch: no channel, no headed run, in the config or in any spec or tool — #2207, #2209', () => {
    // `--only-shell` is the browser the gate launches: a headless run with no
    // `channel` is Playwright's headless shell. A project given a channel or a
    // headed run would launch a browser this step did not install.
    for (const use of [config.use, ...PROJECTS.map((project) => project.use)]) {
      expect(use?.channel).toBeUndefined();
      expect(use?.headless).not.toBe(false);
    }
    // #2209: and a launch a spec or a tool makes for itself, which no project
    // reaches: `offline.browser.spec.ts`' persistent contexts, and the demo's
    // `render-video.ts`. Every one passes its options inline.
    const launches = launchesIn([BROWSER, join(BROWSER, '..', 'tools')]);
    const where = launches.map((launch) => launch.file);
    expect(where.filter((file) => file.endsWith('offline.browser.spec.ts'))).toHaveLength(2);
    expect(where.filter((file) => file.endsWith('render-video.ts'))).toHaveLength(1);
    for (const launch of launches) {
      expect(launch.browser, launch.file).toBe('chromium');
      expect(launch.options, launch.file).not.toMatch(
        /\bchannel\s*:|\bheadless\s*:\s*false|\bexecutablePath\b/,
      );
    }
  });

  it('runs every job on the standard runner, on actions pinned to a commit — CLAUDE.md §8', () => {
    // The `ios` shard (#1756) is the one job a Linux runner cannot do, and it
    // is EXACTLY `macos-latest`: every `-large` / `-xlarge` label is billed
    // even on this public repository. apps/mobile/tools/ios-ci.test.mjs holds
    // the rest of that job.
    for (const [id, job] of jobs) {
      expect(jobField(job, 'runs-on'), id).toBe(id === 'ios' ? 'macos-latest' : 'ubuntu-latest');
    }
    expect(jobs.has('ios')).toBe(true);
    const uses = [...workflow.matchAll(/^ +uses: (\S+)/gm)].map((match) => String(match[1]));
    expect(uses.length).toBeGreaterThan(jobs.size);
    for (const action of uses) expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it('keeps every shard’s stop at least five minutes clear of its slowest measured run — #651, #1280', () => {
    // A stop has to be clear of what it stops. The figures are the table in
    // docs/agents/ci.md §4c §"Shards — #1285", one column per shard and named
    // for it — @see measuredShards — so a shard added without being measured
    // is a red case, and so is a new row that leaves a stop too close. When a
    // row turns this red the answer is that section's "what is next", not a
    // smaller number here.
    // `ios` (#1756) has the table of its own, §"The iOS shard — #1756": it
    // ran on three commits of its own, not on the rows of the shared table.
    // The change filter (#3615) does one diff in seconds and is held to a
    // five-minute stop in the case that pins it.
    // `vps` (#4786) has one too, §"The VPS shard's time — #4786": the shared
    // table's `vps` column stopped at 404 s while the job grew to 713 s of
    // its 720, and nothing here went red. #4800 took that column out. Of the
    // two bounds on `vps`, this one is the tighter; its own case is below.
    // So have the browser parts (#4797), §"Seven browser shards — #5305": their
    // lists were drawn again there, on runs of those jobs alone.
    const measured = measuredShards();
    const measuredIos = measuredShards('ios-measurements');
    const measuredVps = measuredShards('vps-measurements');
    const measuredBrowser = measuredShards('browser-measurements');
    const own: Record<string, (column: string) => number[]> = {
      ios: measuredIos,
      vps: measuredVps,
    };
    const tableOf = (id: string): ((column: string) => number[]) =>
      /^browser-\d+$/.test(id) ? measuredBrowser : (own[id] ?? measured);
    for (const [id, job] of working) {
      const stop = Number(jobField(job, 'timeout-minutes')) * 60;
      const slowest = Math.max(...tableOf(id)(id));
      // A figure under a minute is a typo, not a shard that installs.
      expect(slowest, id).toBeGreaterThan(60);
      expect(stop - slowest, id).toBeGreaterThanOrEqual(300);
    }
    // #4800: `ios` and `vps` have a table of their own and no column in the shared
    // one, where nothing would read it and a row added there would move no bound.
    for (const id of Object.keys(own)) {
      expect(() => measured(id), id).toThrow(`the table has a "${id}" column`);
    }
  });

  it('files a warning when the `vps` suites pass five minutes clear of the job’s stop — #4800', () => {
    // The two bounds on `vps` read a table somebody fills in by hand; this is
    // what says it between rows. run-concurrently.sh reads the variable and
    // files the annotation on a run that is still green, as
    // `near-stop-reporter.ts` does for the browser parts (#4797), and its own
    // suite holds that. The figure is the bound above, from the job's stop.
    const vps = jobs.get('vps') ?? '';
    const stop = Number(jobField(vps, 'timeout-minutes')) * 60;
    const suites = stepsOf(vps).find((step) => step.startsWith('name: VPS suites, concurrently\n'));
    expect(/^ {10}WARN_PAST_S: (\d+)$/m.exec(suites ?? '')?.[1]).toBe(String(stop - 300));
  });

  it('holds every browser part’s slowest measured `chromium` run inside 80 % of its stop — #4797', () => {
    // On 2026-12-24 `browser-5` reached its 720 s stop on an EPYC 7763 and put
    // an unrelated pull request out of the merge queue; its green runs before
    // that had taken 636 to 678 s there. So each part's `chromium` run is held
    // to the share `near-stop-reporter.ts` warns from, at the slowest reading
    // recorded for it in docs/agents/ci.md §4c §"Seven browser shards — #5305"
    // (Playwright's own figure, in seconds). A part with no column is a part
    // drawn without being measured, and is red here. When a new row turns
    // this red the answer is that section's "what is next": the lists drawn
    // again, a file divided or an eighth part. Not a longer stop, and not a
    // larger share here.
    const measuredBrowser = measuredShards('browser-measurements');
    const parts = [...working.keys()].filter((id) => /^browser-\d+$/.test(id));
    expect(parts).toHaveLength(shardScripts().length);
    for (const id of parts) {
      const slowest = Math.max(...measuredBrowser(`${id} chromium`));
      // A figure under a minute is a typo, not a part of the gate.
      expect(slowest, id).toBeGreaterThan(60);
      expect(slowest * 1000, id).toBeLessThanOrEqual(NEAR_STOP * CHROMIUM_PART_MS);
    }
  });

  it('keeps the slowest of the `vps` shard’s measured runs within two thirds of its stop — #4786', () => {
    // On 2026-12-24 the job was stopped at its twelve minutes with every
    // suite green, and put a pull request that touched none of them out of
    // the merge queue: it had taken 8.8 to 11.0 minutes in the four runs
    // before. #4786 asked for no reading of five, on the machines the runs
    // drew, above two thirds of the stop. At twelve minutes the five-minute
    // bound above is the tighter (420 s against 480 s), now that it reads
    // this table; this case is what holds the five readings, and the two
    // thirds should the stop ever be lowered. A row that breaks either is
    // answered by that section's "what is next", not by a longer stop (the
    // case below) or a row left out.
    const readings = measuredShards('vps-measurements')('vps');
    expect(readings.length, 'readings of the job').toBeGreaterThanOrEqual(5);
    const stop = Number(jobField(jobs.get('vps') ?? '', 'timeout-minutes')) * 60;
    expect(stop).toBeGreaterThan(0);
    expect(Math.max(...readings)).toBeLessThanOrEqual((stop * 2) / 3);
  });

  it('raises no stop: every job’s and step’s `timeout-minutes` at most what it is today — #3879', () => {
    // The case above is a lower bound only: a stop raised to clear a slow row
    // passes it. CLAUDE.md and the owner's rule of 2026-11-12 say a stop is
    // not raised to make a gate pass, so each is pinned here, in the order the
    // job states them (the job's own, then each step's). Lowering one is free;
    // raising one, or adding a job or a step stop, is a red case that names
    // the job. The answer to a red row is the "what is next" of
    // docs/agents/ci.md §4c, not a larger number here.
    const STOPS: Record<string, readonly number[]> = {
      checks: [12],
      lint: [12],
      'tests-1': [16],
      'tests-2': [16],
      'tests-3': [16],
      'tests-4': [16],
      'browser-1': [25, 10, 14],
      'browser-2': [25, 10, 14],
      'browser-3': [25, 10, 14],
      'browser-4': [25, 10, 14],
      'browser-5': [25, 10, 14],
      'browser-6': [25, 10, 14],
      'browser-7': [25, 10, 14],
      changes: [5],
      ios: [25, 10, 8],
      'bare-clone': [12],
      vps: [12],
      rules: [5],
    };
    expect([...jobs.keys()].sort()).toEqual(Object.keys(STOPS).sort());
    for (const [id, job] of jobs) {
      const stops = [...job.matchAll(/^ +timeout-minutes: (\d+)$/gm)].map((match) =>
        Number(match[1]),
      );
      const pinned = STOPS[id] ?? [];
      expect(stops, id).toHaveLength(pinned.length);
      stops.forEach((stop, at) => {
        expect(stop, `${id}, stop ${String(at + 1)}`).toBeLessThanOrEqual(pinned[at] ?? 0);
      });
    }
  });

  it('checks out with no persisted token, under a workflow token that only reads — #3879', () => {
    // Nothing in this workflow pushes, so no checkout leaves the token in
    // .git/config for a later step to reach; and the token itself is
    // `contents: read` for the whole workflow (the `rules` job adds
    // `actions: read` alone, held by the #3924 case above).
    expect(/^permissions:\n((?: {2}.+\n)+)/m.exec(uncommented(workflow))?.[1]).toBe(
      '  contents: read\n',
    );
    let checkouts = 0;
    for (const [id, job] of jobs) {
      for (const step of stepsOf(job).filter((one) => /uses: actions\/checkout@/.test(one))) {
        checkouts += 1;
        expect(step, id).toMatch(/^ {8}with:\n(?: {10}.+\n)*? {10}persist-credentials: false\n/m);
      }
    }
    expect(checkouts).toBeGreaterThanOrEqual(jobs.size);
  });

  it('reports inside fifteen minutes of the push on every run measured — #1285', () => {
    // The point of the shards: `Wall` is the run being created to the
    // required check completing, queueing included.
    expect(Math.max(...measuredShards()('Wall'))).toBeLessThan(900);
  });
});

describe('a push to main repeats nothing the merge queue passed — #4676', () => {
  const after = uncommented(read(ROOT, '.github', 'workflows', 'after-merge.yml'));
  const jobs = jobsOf(after);

  it('runs on every push to main, and on nothing else', () => {
    expect(/^on:\n((?: {2}.+\n)+)/m.exec(after)?.[1]).toBe('  push:\n    branches: [main]\n');
    // Its own group would be the called workflow's too, which then waits for
    // itself; and nothing here may be cancelled by the next merge.
    expect(after).not.toMatch(/^concurrency:/m);
    expect(after).not.toContain('continue-on-error');
    // Not the required check's name, which must report from one place.
    expect(after).not.toMatch(new RegExp(`name: ${REQUIRED_CHECK}\\s*$`, 'm'));
  });

  it('calls all of rules.yml unless the lookup said exactly true', () => {
    const everything = jobs.get('everything') ?? '';
    expect(jobField(everything, 'needs')).toBe('proved');
    // `always()`: a lookup that failed must run it, not skip it.
    expect(jobField(everything, 'if')).toBe("always() && needs.proved.outputs.proved != 'true'");
    expect(jobField(everything, 'uses')).toBe('./.github/workflows/rules.yml');
    expect(everything).toContain('      PRIVATE_TERMS: ${{ secrets.PRIVATE_TERMS }}\n');
    // The `rules` job of the called workflow asks for `actions: read`, and a
    // called workflow that asks for more than its caller grants does not start.
    expect(everything).toContain('    permissions:\n      contents: read\n      actions: read\n');
    const proved = jobs.get('proved') ?? '';
    expect(proved).toMatch(/^ {6}proved: \$\{\{ steps\.queue\.outputs\.proved \}\}$/m);
    expect(proved).toMatch(/^ {8}id: queue$/m);
    expect(proved).toMatch(/^ {10}SHA: \$\{\{ github\.sha \}\}$/m);
    expect(proved).toMatch(/^ {8}run: bash scripts\/queue-proved\.sh$/m);
    expect(jobField(proved, 'if')).toBeUndefined();
    expect(after).not.toMatch(/^ +[\w-]+: write *$/m);
    // Its suite runs in the shard every pull request runs.
    const checks = jobsOf(read(ROOT, '.github', 'workflows', 'rules.yml')).get('checks') ?? '';
    expect(checks).toContain("'bash scripts/queue-proved.test.sh'");
  });

  it('still saves from main the caches other branches restore', () => {
    const cacheOf = (job: string): string | undefined =>
      /^ {8}uses: actions\/cache@.*\n {8}with:\n(?: {10}.*\n)+/m.exec(job)?.[0];
    const rules = jobsOf(read(ROOT, '.github', 'workflows', 'rules.yml'));
    const nightly = jobsOf(read(ROOT, '.github', 'workflows', 'nightly.yml'));
    // Every cache in rules.yml, and the job that saves it from `main` whatever
    // the queue did: same action, path and key, so what one saves the other
    // finds. A third cache needs a job here, and is a red case until it has.
    const cached = [...rules].filter(([, job]) => job.includes('actions/cache@')).map(([id]) => id);
    expect(cached.sort()).toEqual(['ios', 'vps']);
    const boxGit = jobs.get('box-git') ?? '';
    expect(cacheOf(boxGit)).toBeDefined();
    expect(cacheOf(boxGit)).toBe(cacheOf(rules.get('vps') ?? ''));
    expect(cacheOf(nightly.get('ios') ?? '')).toBe(cacheOf(rules.get('ios') ?? ''));
    expect(jobField(boxGit, 'if')).toBeUndefined();
    expect(jobField(boxGit, 'needs')).toBeUndefined();
    // The wrapper writes the package where the step above saves it from.
    expect(boxGit).toMatch(/^ {10}WITH_BOX_GIT_CACHE: \$\{\{ runner\.temp \}\}\/box-git$/m);
    expect(boxGit).toMatch(/^ {8}run: bash scripts\/with-box-git\.sh git --version$/m);
  });
});

describe('the required check hands one secret to one step: the commit-identity list — #3205', () => {
  const rules = uncommented(read(ROOT, '.github', 'workflows', 'rules.yml'));

  it('references exactly one secret, in the `Commit identity` step of `checks`, before the install', () => {
    // A step's `env` reaches no other step, so where the reference is decides
    // who holds the list. A second reference -- the list in the concurrent
    // step, beside `build` and every dependency's code -- is a red case here.
    expect(rules.match(/secrets\./g)).toEqual(['secrets.']);
    const steps = stepsOf(jobsOf(rules).get('checks') ?? '');
    const at = steps.findIndex((step) => step.startsWith('name: Commit identity\n'));
    expect(at).toBeGreaterThan(-1);
    expect(steps[at]).toContain('          PRIVATE_TERMS: ${{ secrets.PRIVATE_TERMS }}\n');
    expect(steps[at]).toContain('node scripts/check-commit-identity.mjs ');
    const install = steps.findIndex((step) => step.startsWith('name: Install dependencies\n'));
    expect(install).toBeGreaterThan(at);
  });

  it('requires the list everywhere but a fork’s or Dependabot’s pull request', () => {
    const steps = stepsOf(jobsOf(rules).get('checks') ?? '');
    const step = steps.find((text) => text.startsWith('name: Commit identity\n')) ?? '';
    expect(step).toContain(
      "          REQUIRE_PRIVATE_TERMS: ${{ github.event_name != 'pull_request' || " +
        '(github.event.pull_request.head.repo.full_name == github.repository && ' +
        "github.actor != 'dependabot[bot]') }}\n",
    );
    // The range reads the pull request's payload, which is absent in the
    // merge queue (#2198), so each read falls back to the queue's own field.
    expect(step).toContain(
      '          RANGE_BASE: ${{ github.event.pull_request.base.sha || ' +
        'github.event.merge_group.base_sha || github.event.before }}\n',
    );
    expect(step).toContain(
      '          RANGE_HEAD: ${{ github.event.pull_request.head.sha || ' +
        'github.event.merge_group.head_sha || github.event.after }}\n',
    );
    // With the fork test above, the step's only reads of it.
    expect(step.match(/github\.event\.pull_request/g)).toHaveLength(3);
  });
});

describe('CI refuses a secret path that any commit of the range adds — #3738', () => {
  const rules = uncommented(read(ROOT, '.github', 'workflows', 'rules.yml'));
  const steps = stepsOf(jobsOf(rules).get('checks') ?? '');
  const at = steps.findIndex((step) => step.startsWith('name: Secret paths added in the range\n'));
  const step = steps[at] ?? '';

  it('runs in `checks`, after `Commit identity` has fetched the history', () => {
    expect(at).toBeGreaterThan(-1);
    const identity = steps.findIndex((text) => text.startsWith('name: Commit identity\n'));
    expect(at).toBeGreaterThan(identity);
    expect(step).toContain(
      'git fetch --no-tags --quiet --refetch --filter=blob:none origin "$RANGE_HEAD"\n',
    );
    expect(step).toContain(
      'bash scripts/check-secret-paths.sh range "$RANGE_BASE" "$RANGE_HEAD"\n',
    );
  });

  it('reads the range as `Commit identity` does, falling back to the queue’s own field', () => {
    expect(step).toContain(
      '          RANGE_BASE: ${{ github.event.pull_request.base.sha || ' +
        'github.event.merge_group.base_sha || github.event.before }}\n',
    );
    expect(step).toContain(
      '          RANGE_HEAD: ${{ github.event.pull_request.head.sha || ' +
        'github.event.merge_group.head_sha || github.event.after }}\n',
    );
    // Those two are its only reads of the pull request's payload, and it holds
    // no secret.
    expect(step.match(/github\.event\.pull_request/g)).toHaveLength(2);
    expect(step).not.toContain('secrets.');
  });
});
