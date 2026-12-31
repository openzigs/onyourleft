#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Assert that splitting the Vitest run three ways drops no test file and runs
 * none twice (#852, #1076), and that the nightly coverage report is taken over
 * exactly the files the required job runs (#1280).
 *
 * ## Why the run is split at all
 *
 * Until #1280 the required CI job ran the suite under `--coverage`. Since the
 * owner's ruling of 2026-10-12 it runs `test:required` — the same files with
 * no coverage, 106 to 133 s less on the slower runner — and the NIGHTLY
 * workflow runs `test:coverage` and publishes the report. Both leave the same
 * files out, and some files spend a large share of the time:
 *
 * - the #545 near-field rides, the FIT decode fuzz and — since #1076 — the
 *   realistic world's texture checks (`realistic-textures.test.ts`). V8's
 *   coverage instrumentation slows the first two about three times, and the
 *   third is the opt-in realistic world, which the owner moved to the nightly
 *   job (#866's class). `test:required` and `test:coverage` leave them out
 *   with `--exclude`, and `test:uninstrumented` runs exactly them, with no
 *   coverage, NIGHTLY;
 * - since #1076, every `.a11y.test.` file. The `Accessibility` step runs them
 *   as `test:a11y`, under a name that says what broke, and until #1076
 *   `test:coverage` ran all fifty of them a second time. They now run once,
 *   in that step, and `test:required` and `test:coverage` exclude them.
 *
 * Coverage is REPORTED here, never gated (docs/agents/quality-gate.md §5). What changes is the
 * report — it stops counting what those files alone execute — not what fails.
 *
 * ## The failure this exists to stop
 *
 * Three lists of one set of files, in three scripts, can come apart, and every
 * way they come apart is a green run over fewer tests:
 *
 * - a file renamed: the `--exclude` stops matching, so it is back under
 *   coverage, and the uninstrumented filter matches nothing;
 * - an exclude widened (`**` + `/decode-fuzz.test.ts` also matches
 *   `packages/protocol`'s fuzz): a file is in NO run;
 * - an accessibility test outside the project `test:a11y` names: the exclude
 *   takes it out of coverage and the accessibility run never selects it;
 * - a filter added without its exclude: a file runs twice, which is the cost
 *   this split exists to remove;
 * - since #1280, an exclude added to one of `test:required` and
 *   `test:coverage` and not the other: the report is then of a different set
 *   of files from the one every pull request runs, and says nothing of it.
 *
 * ⚠️ An `--exclude` glob is matched against each Vitest PROJECT's root, not
 * the repository's — measured: `apps/web/src/game/near-field.test.ts` excludes
 * nothing, `src/game/near-field.test.ts` excludes it, and would exclude a file
 * of that name in every other project too. That is why this compares what
 * Vitest SELECTS rather than reading the globs.
 *
 * ## The rules
 *
 * 1. `test:required` is `vitest run` followed only by `--exclude <glob>`
 *    pairs, and `test:coverage` is the same script with `--coverage` after
 *    `run` — the same globs in the same order; `test:uninstrumented` is `vitest run` followed
 *    only by path filters; `test:a11y` is `vitest run --project <name>`
 *    followed only by filters. Anything else is a shape this cannot check, and
 *    fails — and so is a script holding anything the shell would read before
 *    Vitest does: a quote that does not enclose a whole word, a backslash, an
 *    unquoted glob, `$`, a separator (#864). A whole word in SINGLE quotes is
 *    read (#1076): `sh` expands nothing inside them, so the word is exactly
 *    what is between them, and an exclude glob needs them.
 * 2. The uninstrumented run selects at least one file, and every one of its
 *    filters selects exactly one. The accessibility run selects at least one.
 * 3. No file is in two runs.
 * 4. Every file the whole suite (`vitest run`) selects is in one of the three.
 * 5. Since #2154 the required run is divided between CI jobs, and each
 *    `test:required:shard-<n>` script is one job's part: `pnpm run
 *    test:required` followed only by `--project <pattern>` pairs, at least
 *    one, and — since #3019, which divided the `web` project between two
 *    jobs — path filters and `--exclude <glob>` pairs, so no part can take
 *    coverage or pass any other flag. A part's filters and excludes only
 *    NARROW what it selects from the required run, and the selections below
 *    are what catch a file they leave out. There are at least two, numbered
 *    from 1 with none missing; each selects at least one file, no file is in
 *    two, and every file the required run selects is in one. A Vitest project
 *    added to the workspace lands in whichever part its name matches — `!web`
 *    is every project but `web` — and a file in none is a red run here rather
 *    than a file CI never runs.
 * 6. Since #2285 the nightly coverage run is divided between jobs too, and
 *    `test:coverage:merge` merges what each wrote into one report. Each
 *    `test:coverage:shard-<n>` script is one half: `pnpm run test:coverage`
 *    followed only by path filters and `--exclude <glob>` pairs, at least one,
 *    and then the blob reporter writing `coverage-blobs/coverage-<n>.json` —
 *    its own number, so two halves cannot write one file and lose one when
 *    the merge job downloads them side by side. **Not `--project`**: with a
 *    project filter Vitest's v8 provider keeps only the selected projects'
 *    roots in the report (measured: `--project store --project domain` drops
 *    the domain lines the store tests run, 109 of 6 009 covered lines, where
 *    the same two packages selected by path keep them, and the merged halves
 *    equal the whole run file for file). The numbering rules are rule 5's; each
 *    half selects at least one file, no file is in two, and every file the
 *    coverage run selects is in one, so the merged report is of the run.
 * 7. Since #5173 some of those files run nightly in `test:coverage:beside`,
 *    with no coverage: the heaviest that reach nothing another file does not,
 *    so the report is the same without them (docs/agents/coverage.md has how
 *    that is measured). It is `pnpm run test:required` followed only by whole
 *    paths, each selecting exactly one file, and rule 6 counts it as a half:
 *    every file is in one coverage half or in it, and none is in both.
 *
 * ## The seam its own suite uses
 *
 * `--lists <dir>` reads the selections from `all.txt`,
 * `required.txt`, `uninstrumented.txt`, `a11y.txt`, one
 * `required-shard-<n>.txt` per part and one `coverage-shard-<n>.txt` per half
 * in that directory instead of asking Vitest, so `check-test-split.test.sh` can drive every rule
 * in milliseconds. CI runs this with no arguments, against Vitest itself.
 *
 * Usage: node scripts/check-test-split.mjs [--root <dir>] [--lists <dir>]
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The characters a script may hold, outside single quotes, for splitting it on
 * spaces to give the words `sh` would give (#864). pnpm runs a script through
 * `sh -c`, which reads quotes, backslashes, `$`, backticks, globs, `~`,
 * comments and command separators before Vitest sees an argument — so an
 * unquoted `*` names whatever files it matches in the directory the script
 * runs from. Rather than re-implement the shell's word splitting, a script
 * holding anything else is REFUSED: it fails closed, naming the characters,
 * and a path needing one is renamed.
 *
 * The one quoting read is a WHOLE word in single quotes (#1076): inside them
 * `sh` expands nothing and ends the word at nothing but the closing quote, so
 * the word is exactly the text between them. A quote that opens or closes
 * mid-word, a double quote, and an unclosed quote are still refused.
 */
const PLAIN_WORD = /^[A-Za-z0-9_./@:=+,%-]+$/;

/** The words of `script` as `sh` would split them. Throws if that is not certain. */
function shellWords(name, script) {
  const words = [];
  let rest = script.trim();
  let refused = false;
  while (rest !== '' && !refused) {
    const quoted = /^'([^']*)'(?= |$)/.exec(rest);
    const plain = /^([^ ]+)/.exec(rest);
    if (quoted !== null) {
      words.push(quoted[1]);
      rest = rest.slice(quoted[0].length).trimStart();
    } else if (plain !== null && PLAIN_WORD.test(plain[1])) {
      words.push(plain[1]);
      rest = rest.slice(plain[0].length).trimStart();
    } else {
      refused = true;
    }
  }
  if (refused) {
    const outsideQuotes = script.replace(/(^| )'[^']*'(?= |$)/g, '$1');
    const odd = [...new Set(outsideQuotes.replace(/[A-Za-z0-9_./@:=+,%\- ]/g, ''))]
      .map((character) => JSON.stringify(character))
      .join(' ');
    throw new Error(
      `\`${name}\` is \`${script}\`, which holds ${odd}: \`sh\` reads quoting, globs, ` +
        'variables and separators in a script before Vitest does, and this check splits on ' +
        'spaces and reads only a whole word in single quotes, so it refuses what it would ' +
        'read differently. Use plain paths, or single-quote the whole word.',
    );
  }
  return words;
}

/**
 * The `--exclude` globs a script passes after `lead`. Throws on any other shape.
 */
function excludesAfter(name, script, lead) {
  if (typeof script !== 'string' || script.trim() === '') {
    throw new Error(`package.json has no \`${name}\` script for this check to verify.`);
  }
  const tokens = shellWords(name, script);
  const shape =
    `\`${lead.join(' ')}\` followed only by \`--exclude <glob>\` pairs. ` +
    'Change this script and check-test-split.mjs together.';
  if (lead.some((word, index) => tokens[index] !== word)) {
    throw new Error(`\`${name}\` is \`${script}\`; this check expects ${shape}`);
  }
  const rest = tokens.slice(lead.length);
  const globs = [];
  for (let index = 0; index < rest.length; index += 2) {
    const glob = rest[index + 1];
    if (rest[index] !== '--exclude' || glob === undefined || glob.startsWith('-')) {
      throw new Error(`\`${name}\` is \`${script}\`; this check expects ${shape}`);
    }
    globs.push(glob);
  }
  return globs;
}

/**
 * The `--exclude` globs `test:required` passes — the required job's run
 * (#1280). Throws on any other shape, including `--coverage`: that would put
 * back the cost the owner's ruling of 2026-10-12 took out of the required job.
 */
export function requiredExcludesFrom(script) {
  return excludesAfter('test:required', script, ['vitest', 'run']);
}

/**
 * The `--exclude` globs `test:coverage` passes — the nightly report's run.
 * Throws on any other shape.
 */
export function excludesFrom(script) {
  return excludesAfter('test:coverage', script, ['vitest', 'run', '--coverage']);
}

/**
 * Why the nightly report is not of the files the required job runs, or
 * `undefined` when the two scripts leave out the same globs in the same order.
 */
export function reportDrift(required, coverage) {
  if (required.length === coverage.length && required.every((glob, i) => glob === coverage[i])) {
    return undefined;
  }
  return (
    `\`test:required\` excludes [${required.join(', ')}] and \`test:coverage\` excludes ` +
    `[${coverage.join(', ')}]. They must be the same globs in the same order: the nightly ` +
    'coverage report is of the files the required job runs (#1280), and a report over another ' +
    'set says nothing about them.'
  );
}

/**
 * The path filters `test:uninstrumented` passes. Throws on any other shape,
 * including a flag: `--coverage` there would put the cost back.
 */
export function filtersFrom(script) {
  if (typeof script !== 'string' || script.trim() === '') {
    throw new Error('package.json has no `test:uninstrumented` script for this check to verify.');
  }
  const tokens = shellWords('test:uninstrumented', script);
  const filters = tokens.slice(2);
  if (
    tokens[0] !== 'vitest' ||
    tokens[1] !== 'run' ||
    filters.length === 0 ||
    filters.some((token) => token.startsWith('-'))
  ) {
    throw new Error(
      `\`test:uninstrumented\` is \`${script}\`; this check expects \`vitest run\` followed ` +
        'only by the paths of the files it runs, and at least one. Change this script and ' +
        'check-test-split.mjs together.',
    );
  }
  return filters;
}

/**
 * The arguments `test:a11y` passes after `vitest run`: `--project <name>` and
 * at least one filter (#1076). Throws on any other shape — `--coverage` there
 * would put back the cost of running these files twice.
 */
export function a11yArgumentsFrom(script) {
  if (typeof script !== 'string' || script.trim() === '') {
    throw new Error('package.json has no `test:a11y` script for this check to verify.');
  }
  const tokens = shellWords('test:a11y', script);
  const filters = tokens.slice(4);
  if (
    tokens[0] !== 'vitest' ||
    tokens[1] !== 'run' ||
    tokens[2] !== '--project' ||
    tokens[3] === undefined ||
    tokens[3].startsWith('-') ||
    filters.length === 0 ||
    filters.some((token) => token.startsWith('-'))
  ) {
    throw new Error(
      `\`test:a11y\` is \`${script}\`; this check expects \`vitest run --project <name>\` ` +
        'followed only by filters, and at least one. Change this script and ' +
        'check-test-split.mjs together.',
    );
  }
  return tokens.slice(2);
}

/** What a part of the required run must be, after its script name. */
const SHARD_LEAD = ['pnpm', 'run', 'test:required'];

/**
 * The parts the required run is divided into between CI jobs — #2154: each
 * `test:required:shard-<n>` script's name and the arguments it adds to
 * `test:required` — `--project <pattern>` pairs, at least one, and since
 * #3019 path filters and `--exclude <glob>` pairs — in order of `<n>`. Throws
 * on fewer than two, on a gap in the numbering, and on any other shape: a
 * part that passed another flag could take coverage, or select in a way
 * `vitest list` does not show.
 */
export function requiredShardsFrom(scripts) {
  return numberedParts(scripts, 'test:required', 'required run', '#2154').map(([name, script]) => {
    const tokens = shellWords(name, script);
    const rest = tokens.slice(SHARD_LEAD.length);
    const shape =
      `\`${SHARD_LEAD.join(' ')}\` followed only by \`--project <pattern>\` pairs, at least ` +
      'one, path filters and `--exclude <glob>` pairs. Change this script and ' +
      'check-test-split.mjs together.';
    if (
      SHARD_LEAD.some((word, i) => tokens[i] !== word) ||
      !rest.includes('--project') ||
      !onlyFiltersAndPairs(rest, ['--project', '--exclude'])
    ) {
      throw new Error(`\`${name}\` is \`${script}\`; this check expects ${shape}`);
    }
    return [name, rest];
  });
}

/**
 * Whether `words` are only path filters and `<flag> <value>` pairs of the
 * `flags` given, and at least one word (rules 5 and 6).
 */
function onlyFiltersAndPairs(words, flags) {
  let at = 0;
  let wellFormed = words.length > 0;
  while (wellFormed && at < words.length) {
    if (flags.includes(words[at])) {
      const value = words[at + 1];
      wellFormed = value !== undefined && !value.startsWith('-');
      at += 2;
    } else {
      wellFormed = !words[at].startsWith('-');
      at += 1;
    }
  }
  return wellFormed;
}

/**
 * The `<family>:shard-<n>` scripts, as `[name, script]` in order of `<n>`.
 * Throws on fewer than two and on a gap in the numbering (rules 5 and 6).
 */
function numberedParts(scripts, family, run, issue) {
  const parts = Object.entries(scripts ?? {})
    .filter(([name]) => name.startsWith(`${family}:shard-`) && /^\d+$/.test(name.split('-').pop()))
    .map(([name, script]) => [Number(name.split('-').pop()), name, script])
    .sort(([a], [b]) => a - b);
  if (parts.length < 2) {
    throw new Error(
      `package.json has ${String(parts.length)} \`${family}:shard-<n>\` scripts where the ` +
        `${run} is divided between at least two CI jobs (${issue}).`,
    );
  }
  parts.forEach(([number, name], index) => {
    if (number !== index + 1) {
      throw new Error(
        `\`${name}\` follows \`${family}:shard-${String(index)}\`: the parts are numbered ` +
          'from 1 with none missing, so a job cannot be left running a part that is not there.',
      );
    }
  });
  return parts.map(([, name, script]) => [name, script]);
}

/** What a half of the nightly coverage run must be, after its script name — #2285. */
const COVERAGE_SHARD_LEAD = ['pnpm', 'run', 'test:coverage'];

/**
 * The words a half ends with: Vitest's blob of it, at the path of its own
 * number in the directory `test:coverage:merge` reads.
 */
const blobTail = (number) => [
  '--reporter=default',
  '--reporter=blob',
  `--outputFile.blob=coverage-blobs/coverage-${String(number)}.json`,
];

/**
 * The halves the nightly coverage run is divided into between jobs — #2285:
 * each `test:coverage:shard-<n>` script's name and the filters and
 * `--exclude` pairs it adds to `test:coverage`, in order of `<n>`. Throws on
 * any other shape, and on `--project` (rule 6 says why).
 */
export function coverageShardsFrom(scripts) {
  return numberedParts(scripts, 'test:coverage', 'nightly coverage run', '#2285').map(
    ([name, script], index) => {
      const tokens = shellWords(name, script);
      const tail = blobTail(index + 1);
      const shape =
        `\`${COVERAGE_SHARD_LEAD.join(' ')}\` followed only by path filters and ` +
        `\`--exclude <glob>\` pairs, at least one, and then \`${tail.join(' ')}\`. Change this ` +
        'script and check-test-split.mjs together.';
      const rest = tokens.slice(COVERAGE_SHARD_LEAD.length, tokens.length - tail.length);
      if (rest.includes('--project')) {
        throw new Error(
          `\`${name}\` is \`${script}\`: a \`--project\` filter narrows the coverage report to ` +
            "that project's own files (Vitest's v8 provider keeps only the selected projects' " +
            'roots), so what its tests run in any other package would be missing from the ' +
            'merged report. Divide the run with path filters and `--exclude` instead.',
        );
      }
      const wellFormed =
        COVERAGE_SHARD_LEAD.every((word, i) => tokens[i] === word) &&
        tail.every((word, i) => tokens[tokens.length - tail.length + i] === word) &&
        onlyFiltersAndPairs(rest, ['--exclude']);
      if (!wellFormed) {
        throw new Error(`\`${name}\` is \`${script}\`; this check expects ${shape}`);
      }
      return [name, rest];
    },
  );
}

/**
 * The files the nightly runs beside its coverage halves, with no coverage —
 * #5173, rule 7: the paths `test:coverage:beside` passes, none when there is no
 * such script. Throws on any other shape: a flag there could take coverage, or
 * select in a way `vitest list` does not show.
 */
export function besideFrom(scripts) {
  const name = 'test:coverage:beside';
  const script = scripts?.[name];
  if (script === undefined) return [];
  const tokens = shellWords(name, script);
  const paths = tokens.slice(SHARD_LEAD.length);
  if (
    SHARD_LEAD.some((word, i) => tokens[i] !== word) ||
    paths.length === 0 ||
    paths.some((token) => token.startsWith('-'))
  ) {
    throw new Error(
      `\`${name}\` is \`${script}\`; this check expects \`${SHARD_LEAD.join(' ')}\` followed ` +
        'only by the paths of the files it runs, and at least one. Change this script and ' +
        'check-test-split.mjs together.',
    );
  }
  return paths;
}

/** `[project] path` per line, as `vitest list --filesOnly` prints it. */
export function parseSelection(output) {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const match = /^\[[^\]]*]\s+(.*)$/.exec(line);
      return match === null ? line : match[1];
    })
    .sort();
}

/**
 * What is wrong, in the terms a fixer needs. Empty means the three runs are
 * exactly the whole suite, once each.
 */
export function problems({
  all,
  required,
  uninstrumented,
  a11y,
  filters,
  shards = [],
  coverageShards = [],
  besidePaths = [],
  beside = [],
}) {
  const found = [];
  const runs = [
    ['`test:required`', new Set(required)],
    ['`test:uninstrumented`', new Set(uninstrumented)],
    ['`test:a11y`', new Set(a11y)],
  ];

  if (uninstrumented.length === 0) {
    found.push(
      '`test:uninstrumented` selects no files at all, so its step is green over nothing. ' +
        'A file it names has probably been renamed or deleted.',
    );
  }
  if (a11y.length === 0) {
    found.push(
      '`test:a11y` selects no files at all, so the Accessibility step is green over nothing.',
    );
  }
  const oneEach = [
    ['test:uninstrumented', filters, uninstrumented],
    ['test:coverage:beside', besidePaths, beside],
  ];
  for (const [name, words, selection] of oneEach) {
    for (const filter of words) {
      const matches = selection.filter((path) => path.includes(filter));
      if (matches.length !== 1) {
        found.push(
          `\`${name}\`'s filter \`${filter}\` selects ${String(matches.length)} ` +
            'files where it must select exactly one — name the file by its whole path from ' +
            'the repository root.',
        );
      }
    }
  }
  const everywhere = new Set([...required, ...uninstrumented, ...a11y]);
  for (const path of [...everywhere].sort()) {
    const holding = runs.filter(([, set]) => set.has(path)).map(([name]) => name);
    if (holding.length > 1) {
      found.push(
        `${path} runs in ${holding.join(' and ')} — more than one run. An \`--exclude\` ` +
          'is missing or no longer matches it (a glob there is relative to its Vitest ' +
          'project, not the repository).',
      );
    }
  }
  for (const path of all) {
    if (!everywhere.has(path)) {
      found.push(
        `${path} runs in NONE of \`test:required\`, \`test:uninstrumented\` and ` +
          '`test:a11y`, so CI never runs it. An `--exclude` matches it that neither other ' +
          'run selects.',
      );
    }
  }
  // Rule 5 (#2154): the required run's parts, one per CI job.
  partFindings(found, required, shards, {
    empty: 'Its `--project` pattern names no project the required run selects.',
    twice:
      'more than one part of the required run. Their `--project` patterns, filters and ' +
      'excludes overlap.',
    none: (path) =>
      `${path} is in \`test:required\` and in NONE of its parts, so no CI job runs it. ` +
      'No `test:required:shard-<n>` selects it: its project matches no pattern, or the ' +
      'filters and excludes of every part whose pattern it matches leave it out.',
  });
  // Rule 6 (#2285): the coverage run's halves. Its files are the required
  // run's, which the drift check above holds. And rule 7's files beside them.
  const nightly =
    besidePaths.length === 0
      ? coverageShards
      : [...coverageShards, ['test:coverage:beside', beside]];
  partFindings(found, required, nightly, {
    empty: 'Its filters and excludes select no file the coverage run does.',
    twice:
      'more than one half of the coverage run, so it runs twice a night. Their filters ' +
      'and excludes overlap.',
    none: (path) =>
      `${path} is in \`test:coverage\` and in NONE of its halves, so the merged report ` +
      'never counts what it runs. No `test:coverage:shard-<n>` selects it, nor does ' +
      '`test:coverage:beside`.',
  });
  return found;
}

/** Each file of `whole` in exactly one of `parts`, and no part empty (rules 5 and 6). */
function partFindings(found, whole, parts, say) {
  for (const [name, selection] of parts) {
    if (selection.length === 0) {
      found.push(
        `\`${name}\` selects no files at all, so its job is green over nothing. ${say.empty}`,
      );
    }
  }
  if (parts.length === 0) return;
  const holding = (path) =>
    parts.filter(([, selection]) => selection.includes(path)).map(([name]) => `\`${name}\``);
  for (const path of whole) {
    const names = holding(path);
    if (names.length > 1) found.push(`${path} runs in ${names.join(' and ')} — ${say.twice}`);
    else if (names.length === 0) found.push(say.none(path));
  }
}

/** Ask Vitest which files a selection picks. */
function selectionFromVitest(root, args) {
  const output = execFileSync('pnpm', ['exec', 'vitest', 'list', '--filesOnly', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return parseSelection(output);
}

/**
 * `vitest list` exits non-zero when a filter selects nothing. That is rule 2's
 * finding rather than a crash, so it is read as an empty selection.
 */
function selectionOrEmpty(root, args) {
  try {
    return selectionFromVitest(root, args);
  } catch {
    return [];
  }
}

// Compared through `realpathSync`: see check-a11y-suite.mjs for the measured
// reason the two simpler forms report success without running.
const entryPoint = process.argv[1];
const isEntryPoint = entryPoint !== undefined && import.meta.filename === realpathSync(entryPoint);
if (isEntryPoint) {
  const argv = process.argv.slice(2);
  const valueOf = (flag) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const root = valueOf('--root') ?? process.cwd();
  const lists = valueOf('--lists');

  let selections;
  let filters;
  let shards;
  let coverageShards;
  let besidePaths;
  let beside;
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const excludes = requiredExcludesFrom(manifest.scripts?.['test:required']);
    const coverageExcludes = excludesFrom(manifest.scripts?.['test:coverage']);
    const drift = reportDrift(excludes, coverageExcludes);
    if (drift !== undefined) throw new Error(drift);
    filters = filtersFrom(manifest.scripts?.['test:uninstrumented']);
    const a11yArguments = a11yArgumentsFrom(manifest.scripts?.['test:a11y']);
    const parts = requiredShardsFrom(manifest.scripts);
    const read = (name) => parseSelection(readFileSync(join(lists, name), 'utf8'));
    const requiredArguments = excludes.flatMap((glob) => ['--exclude', glob]);
    shards = parts.map(([name, projects]) => [
      name,
      lists === undefined
        ? selectionOrEmpty(root, [...requiredArguments, ...projects])
        : read(`required-shard-${name.split('-').pop()}.txt`),
    ]);
    const coverageArguments = coverageExcludes.flatMap((glob) => ['--exclude', glob]);
    coverageShards = coverageShardsFrom(manifest.scripts).map(([name, words]) => [
      name,
      lists === undefined
        ? selectionOrEmpty(root, [...coverageArguments, ...words])
        : read(`coverage-shard-${name.split('-').pop()}.txt`),
    ]);
    besidePaths = besideFrom(manifest.scripts);
    if (besidePaths.length === 0) beside = [];
    else if (lists !== undefined) beside = read('beside.txt');
    else beside = selectionOrEmpty(root, [...requiredArguments, ...besidePaths]);
    selections =
      lists === undefined
        ? {
            all: selectionFromVitest(root, []),
            required: selectionFromVitest(root, requiredArguments),
            uninstrumented: selectionOrEmpty(root, filters),
            a11y: selectionOrEmpty(root, a11yArguments),
          }
        : {
            all: read('all.txt'),
            required: read('required.txt'),
            uninstrumented: read('uninstrumented.txt'),
            a11y: read('a11y.txt'),
          };
  } catch (error) {
    console.error(`check-test-split: ${error.message}`);
    process.exit(1);
  }

  if (selections.all.length === 0) {
    console.error(
      'check-test-split: the whole suite selects no files, so there is nothing to compare.',
    );
    process.exit(1);
  }
  const found = problems({
    ...selections,
    filters,
    shards,
    coverageShards,
    besidePaths,
    beside,
  });
  if (found.length > 0) {
    console.error('check-test-split: the three Vitest runs are not the whole suite, once each.\n');
    for (const problem of found) console.error(`  - ${problem}`);
    console.error('\nSee docs/agents/ci.md §4c and scripts/check-test-split.mjs.');
    process.exit(1);
  }
  console.log(
    `check-test-split: all ${String(selections.all.length)} test files run once — ` +
      `${String(selections.required.length)} in the required run, ` +
      `${String(selections.uninstrumented.length)} without it (nightly), ` +
      `${String(selections.a11y.length)} in the Accessibility step; the required run's ` +
      `${String(selections.required.length)} are ` +
      shards.map(([name, selection]) => `${String(selection.length)} in \`${name}\``).join(', ') +
      `; the coverage run's ${String(selections.required.length)} are ` +
      coverageShards
        .map(([name, selection]) => `${String(selection.length)} in \`${name}\``)
        .join(', ') +
      (beside.length === 0 ? '' : `, ${String(beside.length)} beside it with no coverage`) +
      '.',
  );
}
