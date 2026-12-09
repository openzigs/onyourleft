// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2147: a non-test file under `apps/` may not reach a package's `src/` by a
 * relative path, and a test may. The package's `exports` map is what keeps
 * `packages/physics/src/pacer.ts` §`advancePlannedBot` out of `apps/` (ADR
 * 0007 D4, #1960), and a relative path goes round it with `tsc` and
 * `boundaries/dependencies` both passing.
 *
 * Read through the configuration `pnpm run lint` itself computes for each file
 * (`calculateConfigForFile` over the repository's `eslint.config.js`), so a
 * later block that resets `no-restricted-imports` for a path — flat config
 * keeps the last setting of a rule — turns this red. Only that rule is then
 * run, by ESLint's own `Linter`, over a one-line import: the type-aware rules
 * the full configuration carries need a TypeScript program and say nothing
 * about an import's specifier.
 *
 * Since #3935 it holds a second rule the same way, from the same load: only
 * `packages/store/src/index.ts` and a test (not test support, since #3950)
 * may name `packages/store/src/hpke-xwing.ts`, which exports deterministic X-Wing
 * encapsulation for the vectors (`xwingKemTesting`). That one is
 * `no-restricted-syntax`, so a dynamic `import()` is held too.
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint, Linter } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** Files of each kind the rule distinguishes, all of them real. */
const FILES = {
  webSource: 'apps/web/src/game/scene.ts',
  webTest: 'apps/web/src/game/scene.test.ts',
  webTestSupport: 'apps/web/src/routes/testing.ts',
  instanceSource: 'apps/instance/src/auth/crypto.ts',
  instanceTest: 'apps/instance/src/auth/hpke.test.ts',
  modelModule: 'apps/instance/src/analysis/model.ts',
  modelTest: 'apps/instance/src/analysis/model.test.ts',
  storeIndex: 'packages/store/src/index.ts',
  storeSource: 'packages/store/src/hpke-web-crypto.ts',
  storeTest: 'packages/store/src/hpke-xwing.test.ts',
  domainTestSupport: 'packages/domain/src/hpke/hpke-testing.ts',
  noblePortFile: 'packages/store/src/hpke-xwing.ts',
  browserSpec: 'apps/web/browser/brand.browser.spec.ts',
} as const;

type FileKind = keyof typeof FILES;

const ruleFor = new Map<FileKind, Linter.RuleEntry | undefined>();
const syntaxRuleFor = new Map<FileKind, Linter.RuleEntry | undefined>();

beforeAll(async () => {
  const eslint = new ESLint({ cwd: ROOT });
  for (const [kind, file] of Object.entries(FILES) as [FileKind, string][]) {
    // ESLint 10.16 types this `CalculatedConfig | undefined`: undefined is a
    // file the configuration ignores, which would read as "no rule" and let a
    // refusal expected here pass vacuously, so it fails instead.
    const config = await eslint.calculateConfigForFile(join(ROOT, file));
    if (config === undefined) throw new Error(`${file} is ignored by eslint.config.js`);
    ruleFor.set(kind, config.rules?.['no-restricted-imports']);
    syntaxRuleFor.set(kind, config.rules?.['no-restricted-syntax']);
  }
}, 30_000);

/** The `no-restricted-imports` messages for `import … from specifier` in a file of `kind`. */
function refusals(kind: FileKind, specifier: string): string[] {
  const rule = ruleFor.get(kind);
  if (rule === undefined) return [];
  const messages = new Linter().verify(`import { advancePlannedBot } from '${specifier}';\n`, {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: { 'no-restricted-imports': rule },
  });
  return messages.map((message) => message.message);
}

const PACER = '../../../packages/physics/src/pacer';

describe('a relative import of a package’s src/ from apps/ — #2147', () => {
  it('is refused in a non-test file under apps/web and apps/instance', () => {
    for (const kind of ['webSource', 'instanceSource', 'modelModule'] as const) {
      expect(refusals(kind, PACER), kind).toEqual([expect.stringContaining('#2147')]);
      expect(refusals(kind, `${PACER}.ts`), kind).toHaveLength(1);
      expect(refusals(kind, '../../../packages/physics/src'), kind).toHaveLength(1);
      // One directory deeper, and a package nested one level (`sensors/protocol`).
      expect(
        refusals(kind, '../../../../packages/sensors/protocol/src/fitness-machine-control'),
        kind,
      ).toHaveLength(1);
    }
  });

  it('is allowed in a test and in test support', () => {
    for (const kind of ['webTest', 'webTestSupport', 'instanceTest'] as const) {
      expect(refusals(kind, PACER), kind).toEqual([]);
    }
  });

  it('leaves the package name, an own relative path and a package’s non-source files alone', () => {
    for (const specifier of [
      '@onyourleft/physics',
      './pacer',
      '../game/pacer',
      // An app's own directory named `packages`: not the repository's.
      './packages/physics/src/pacer',
      '../../../packages/fit/fixtures/corpus/planned-loop-route.gpx',
    ]) {
      expect(refusals('webSource', specifier), specifier).toEqual([]);
    }
  });

  it('keeps the AI SDK refused outside model.ts, which the same rule carries', () => {
    expect(refusals('webSource', 'ai')).toHaveLength(1);
    expect(refusals('instanceSource', '@ai-sdk/openai-compatible')).toHaveLength(1);
    expect(refusals('webTest', 'ai')).toHaveLength(1);
    expect(refusals('modelModule', 'ai')).toEqual([]);
  });
});

/** The `no-restricted-syntax` messages for `source` in a file of `kind` (#3935). */
function syntaxRefusals(kind: FileKind, source: string): string[] {
  const rule = syntaxRuleFor.get(kind);
  if (rule === undefined) return [];
  const messages = new Linter().verify(source, {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: { 'no-restricted-syntax': rule },
  });
  return messages.map((message) => message.message);
}

describe('the X-Wing port file, hpke-xwing.ts — #3935, ADR 0109 D-2', () => {
  const NAMINGS = [
    "import { xwingKemTesting } from './hpke-xwing';\n",
    "import { xwingKemTesting } from '../../../../packages/store/src/hpke-xwing.ts';\n",
    "export { xwingKemTesting } from './hpke-xwing.js';\n",
    "export * from './hpke-xwing';\n",
    "await import('./hpke-xwing');\n",
    'await import(`./hpke-xwing.ts`);\n',
    // A query or a fragment still names the module (#3953).
    "import { xwingKemTesting } from './hpke-xwing?x';\n",
    "export * from './hpke-xwing.ts#x';\n",
    "await import('./hpke-xwing.js?raw');\n",
  ];

  it('may not be named by production code, in a package or an app, nor by test support (#3950)', () => {
    // Test support is imported by browser harnesses, tools and fixtures that
    // are not tests: one that named the module could re-export
    // `xwingKemTesting` to them.
    for (const kind of [
      'storeSource',
      'webSource',
      'instanceSource',
      'modelModule',
      'webTestSupport',
      'domainTestSupport',
    ] as const) {
      for (const source of NAMINGS) {
        expect(syntaxRefusals(kind, source), `${kind}: ${source}`).toEqual([
          expect.stringContaining('#3935'),
        ]);
      }
    }
  });

  it('may be named by the store’s index and a test', () => {
    for (const kind of [
      'storeIndex',
      'storeTest',
      'instanceTest',
      'webTest',
      'modelTest',
    ] as const) {
      for (const source of NAMINGS) expect(syntaxRefusals(kind, source), kind).toEqual([]);
    }
  });

  it('leaves the vectors’ own test support, whose name only begins the same, alone', () => {
    expect(
      syntaxRefusals('storeSource', "import { X } from './hpke-xwing-vectors-testing';\n"),
    ).toEqual([]);
  });

  it('keeps @noble/* refused in the files it frees, and the AI SDK’s dynamic import', () => {
    for (const kind of ['storeIndex', 'storeTest', 'domainTestSupport'] as const) {
      expect(syntaxRefusals(kind, "await import('@noble/hashes/sha3.js');\n"), kind).toHaveLength(
        1,
      );
      expect(syntaxRefusals(kind, "await import('ai');\n"), kind).toHaveLength(1);
    }
    expect(syntaxRefusals('modelModule', "await import('ai');\n")).toEqual([]);
  });
});

describe('a test module, imported — #3953', () => {
  // A test may name hpke-xwing.ts, so a test that re-exported xwingKemTesting
  // would hand it to anything that imported the test.
  const NAMINGS = [
    "import { xwingKemTesting } from './hpke-xwing.test';\n",
    "import { x } from './scene.test.ts';\n",
    "import { x } from '../game/scene.test.tsx';\n",
    "export { xwingKemTesting } from './hpke-xwing.test.js';\n",
    "export * from './journey.spec';\n",
    "await import('./hpke-xwing.test');\n",
    'await import(`./hpke-xwing.test.ts?raw`);\n',
  ];

  it('is refused in every file that is not a test, test support and the store’s index included', () => {
    for (const kind of [
      'webSource',
      'instanceSource',
      'modelModule',
      'storeIndex',
      'storeSource',
      'noblePortFile',
      'webTestSupport',
      'domainTestSupport',
    ] as const) {
      for (const source of NAMINGS) {
        expect(syntaxRefusals(kind, source), `${kind}: ${source}`).toEqual([
          expect.stringContaining('#3953'),
        ]);
      }
    }
  });

  it('is allowed in a test and a spec', () => {
    for (const kind of [
      'storeTest',
      'instanceTest',
      'webTest',
      'modelTest',
      'browserSpec',
    ] as const) {
      for (const source of NAMINGS) expect(syntaxRefusals(kind, source), kind).toEqual([]);
    }
  });

  it('leaves a module whose name only contains test or spec alone', () => {
    for (const source of [
      "import { x } from './test-support';\n",
      "import { x } from './spec';\n",
      "import { x } from './latest';\n",
      "import { x } from './hpke-xwing-vectors-testing';\n",
      "import { test } from '@playwright/test';\n",
      "import { x } from './contest.ts';\n",
    ]) {
      expect(syntaxRefusals('webSource', source), source).toEqual([]);
    }
  });
});
