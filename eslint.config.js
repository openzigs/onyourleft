// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * ESLint flat configuration for the workspace.
 *
 * Three of the blocks below are not style. They are the enforcement half of
 * decisions that are otherwise only documented, and ADR 0005 decision H picked
 * ESLint over Biome specifically because these two plugins exist:
 *
 *   1. `headers/header-format` — the SPDX identifier CONTRIBUTING.md says "is
 *      linted in CI, so a missing or mismatched header fails the build rather
 *      than being caught in review". It complements rather than replaces
 *      `scripts/check-repo-rules.sh` (LIC001/LIC002), which checks the same
 *      thing with no toolchain at all and covers file types ESLint never parses.
 *   2. `boundaries/dependencies` — "dependencies point one way: apps/ →
 *      packages/, never the reverse" (docs/architecture.md). Under the licence
 *      boundary a `packages/` → `apps/` import is a licence violation as well as
 *      a layering one, because AGPL code cannot be combined into an Apache-2.0
 *      work.
 *   3. `no-restricted-imports` / `no-restricted-globals` in `packages/domain` —
 *      "no platform API at all". `packages/domain/tsconfig.json` narrows `lib`
 *      to ES2024 and empties `types`, which is a closure no denylist can match:
 *      every name and every module outside the ES library becomes a compile
 *      error. But that closure is conditional — one `.d.ts` with a
 *      `/// <reference types="node" />` anywhere in the package's program
 *      reopens it, and until #23's review `vitest.config.ts` did exactly that,
 *      so `fetch` and `process` typechecked cleanly inside the package that
 *      forbids them. These rules are the half that does not depend on that
 *      condition holding. Keep both; check both with a probe file.
 */

import { builtinModules } from 'node:module';

import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import headers from 'eslint-plugin-headers';
import tseslint from 'typescript-eslint';

const SPDX_APACHE = 'SPDX-License-Identifier: Apache-2.0';
const SPDX_AGPL = 'SPDX-License-Identifier: AGPL-3.0-or-later';

/** The header rule, in the one style this repository uses: a single line comment. */
const spdxHeader = (content) => ({
  plugins: { headers },
  rules: {
    'headers/header-format': ['error', { source: 'string', style: 'line', content }],
  },
});

/**
 * Every Node builtin, in its bare spelling and every subpath — `events`,
 * `stream/promises`, `util` and the ~40 others — derived from the running
 * Node's own `builtinModules` rather than typed out.
 *
 * Derived, not enumerated, deliberately. A hand-written sample of the list is
 * indistinguishable from the complete list until someone imports the one that
 * was left off, and a partial guard behind a doc that says "no Node globals"
 * is worse than no guard: it reads as a solved problem. Names that already
 * carry the `node:` prefix in that array (`node:test`, `node:sqlite`) are
 * dropped here because the `node:*` group below covers every prefixed
 * spelling, including builtins added by a future Node.
 *
 * ⚠️ **The trailing negation is not optional.** `group` patterns are matched
 * with gitignore semantics, where a pattern containing no slash matches *any
 * path segment* — so the bare builtin `domain` matches the specifier
 * `@onyourleft/domain`, and every workspace package that imports the units
 * package is reported as importing a Node builtin. `packages/domain` never hit
 * it because it does not import itself; `packages/sensors` (#39) hit it on the
 * first import, and `packages/fit` (#29) and `packages/store` (#26) would each
 * have hit it too. The same collision is waiting for `@onyourleft/test`,
 * `@onyourleft/http` and any other scope member whose last segment is a
 * builtin's name, which is why the exemption is written for the scope rather
 * than for `domain` alone. It exempts nothing that is not already governed by
 * `boundaries/dependencies`, which is what decides which workspace package may
 * import which.
 *
 * ⚠️ **The same collision reaches RELATIVE imports, and #88 hit it.** A file
 * named `constants.ts` — or `util.ts`, `stream.ts`, `path.ts`, `crypto.ts`,
 * `assert.ts`, `events.ts`, `url.ts`, `os.ts`, and about forty more — cannot be
 * imported as `./constants` from a platform-isolated package, because that
 * specifier's last segment is a builtin's name and a slashless pattern matches
 * any segment. `packages/physics` (#88) is where it surfaced: `./constants`
 * holds `g` and the ISO 2533 atmosphere, and it was reported as importing a Node
 * builtin. The two negations below fix it for every package at once rather than
 * renaming one file and leaving the trap for whoever writes the next `util.ts`.
 *
 * They exempt nothing that was ever a violation: **a Node builtin is always a
 * bare specifier**, never a relative one, so `./x` and `../x` cannot be a
 * builtin under any resolution. A bare `import 'constants'` is still an error,
 * and so is `node:constants` through the group above — checked with a probe
 * file, both spellings, which is the rule docs/agents/lint-boundaries.md §4d states for anything
 * touching these gates.
 *
 * ⚠️ The slashless negations alone were **one axis short** (#163): gitignore
 * semantics stop a `*` at a slash, so `'!./*'` exempted `./constants` and left
 * `./sub/constants` reported — the same trap, one directory deeper, waiting for
 * whoever wrote the first nested `util.ts`. The `'!./**'` and `'!../**'` forms
 * below close it at every depth. `packages/physics/src/boundary-probe.test.ts`
 * is the fixture that keeps them honest: it imports across a directory
 * boundary into a file named `constants.ts`, so removing either deep form
 * fails `pnpm run lint` rather than waiting to surprise someone.
 */
const NODE_BUILTIN_SPECIFIERS = [
  ...new Set(
    builtinModules
      .filter((name) => !name.startsWith('node:'))
      .flatMap((name) => [name, `${name}/*`]),
  ),
  '!@onyourleft/*',
  '!./*',
  '!../*',
  // #163. The two above are slashless, and a slashless pattern does not cross
  // a slash either — so they exempt `./constants` and left `./sub/constants`
  // still reported. The deep forms cover every depth, which is what #88's
  // comment above already claimed. Verified with a probe: before these,
  // `packages/physics/src/boundary-probe.test.ts`'s import of
  // `./boundary-probe/constants` was an error.
  '!./**',
  '!../**',
];

/**
 * Module specifiers a platform-isolated package may not name. The DOM, Node and
 * network globals are unreachable there through its `tsconfig.json`; what
 * remains reachable is an `import`, because a module specifier is resolved
 * before `lib` has anything to say about it — and because an explicit
 * `import … from 'events'` resolves through the workspace root's @types/node
 * whatever `types: []` says.
 *
 * The messages do not name a package, because two packages now share this list
 * — `packages/domain` (#25) and `packages/sensors` (#39). They are isolated for
 * the same reason in different words: domain's code signs a record on a device
 * and verifies it on an instance, and sensors' interfaces have to be satisfied
 * unchanged by Web Bluetooth, CoreBluetooth and the Android BLE APIs.
 */
const PLATFORM_IMPORT_PATTERNS = [
  {
    group: ['node:*'],
    message:
      'This package depends on no platform API at all — the same code has to run in a browser, in a native shell and on an instance (docs/architecture.md).',
  },
  {
    group: NODE_BUILTIN_SPECIFIERS,
    message:
      'This package depends on no platform API at all. A Node builtin here means it can no longer run in a browser.',
  },
  {
    group: ['react', 'react-dom', 'react-dom/*', 'vite', 'dexie'],
    message:
      'This package is rendering-, storage- and framework-free. Rendering belongs in apps/web; persistence belongs in packages/store.',
  },
];

/**
 * What `packages/sensors` may not name on top of the shared list.
 *
 * A BLE *library* is not a platform global, so neither the `lib` narrowing nor
 * `PLATFORM_GLOBALS` can see it — and importing one is the single most likely
 * way for #39's abstraction to acquire a transport. The point of #39 is that the
 * same interfaces are implemented by Web Bluetooth (#40), by the Capacitor
 * plugin over CoreBluetooth and Android BLE (#15) and by the simulator (#44);
 * a package that imports any one of them has chosen it for all three.
 */
const BLE_LIBRARY_IMPORT_PATTERNS = [
  {
    group: ['@capacitor-community/bluetooth-le', '@capacitor/*', 'webbluetooth', 'noble', 'bleno'],
    message:
      'packages/sensors defines the transport-agnostic abstraction and implements no transport. A BLE library belongs in the adapter that owns it — #40 for Web Bluetooth, #15 for the native stacks.',
  },
];

/**
 * What `packages/analysis` may not name on top of the shared list (ADR 0046
 * D-5, #1094): the store, which carries Dexie and the DOM lib, and any model
 * SDK or schema library — the package holds the rules, the instance holds the
 * engine that calls a model.
 */
const ANALYSIS_IMPORT_PATTERNS = [
  {
    group: ['@onyourleft/store', '@onyourleft/store/*'],
    message:
      'packages/analysis does not depend on the store (ADR 0046 D-5): restate the fields it reads as a structural type, as input.ts and hosted-mask.ts do.',
  },
  {
    group: ['ai', 'ai/*', '@ai-sdk/*', 'zod', 'zod/*', 'openai', '@anthropic-ai/*'],
    message:
      'No model SDK or schema library enters packages/analysis (ADR 0046 D-5): the package holds the rules, the instance holds the engine.',
  },
];

/**
 * What `packages/map-features` may not name on top of the shared list (#1544):
 * a renderer, a map library or a tile fetcher. It turns tile bytes it is handed
 * into numbers and names no rendering library — `apps/web/src/game/` draws
 * them, and #1539's one module outside `game/` fetches the bytes with its own
 * `fetch`, where `no-network.test.ts` can see it (ADR 0054 D-2.5). `pmtiles`
 * is listed because its built-in source fetches.
 */
const MAP_FEATURES_IMPORT_PATTERNS = [
  {
    group: ['three', 'three/*', 'maplibre-gl', 'maplibre-gl/*', 'pmtiles', 'pmtiles/*'],
    message:
      "packages/map-features is platform-free and names no rendering or map library (#1544): it decodes bytes it is handed. Drawing is apps/web/src/game/; the archive read is #1539's one module.",
  },
  {
    group: ['@onyourleft/store', '@onyourleft/store/*'],
    message:
      "packages/map-features holds no map data (#1544): the ODbL corridor store is packages/store's, and it imports this package, never the reverse.",
  },
];

/**
 * What `packages/operate-text` may not name on top of the shared list (#2644,
 * ADR 0069 D-7): any other workspace package. It has no dependency, so the
 * instance's admin pages and the app take nothing with it. React is already
 * on the shared list: it returns strings and rows, and each app draws them.
 */
const OPERATE_TEXT_IMPORT_PATTERNS = [
  {
    group: ['@onyourleft/*'],
    message:
      'packages/operate-text has no dependency (#2644, ADR 0069 D-7): restate the shape it reads as a structural type, as status.ts does.',
  },
];

/**
 * Globals a platform-isolated package may not name.
 *
 * The package's own `tsconfig.json` is the closure here — `lib: ["ES2024"]` with
 * `types: []` makes *any* name outside the ES library a compile error, which is
 * a guarantee no denylist can offer. This list is the fast duplicate: it fires
 * in the editor on keystroke and in `pnpm run lint` seconds before a typecheck
 * finishes, with a message that says why rather than "Cannot find name".
 * Grouped by what each name would drag in.
 */
const PLATFORM_GLOBALS = [
  // DOM and browser storage.
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  // Node.
  'process',
  'Buffer',
  '__dirname',
  '__filename',
  'global',
  'require',
  // Network I/O. `fetch` is the one that matters most: it is a global in both
  // Node 26 and every browser, so it is the shortest path from "pure leaf
  // package" to an outbound request.
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Request',
  'Response',
  'Headers',
];

/**
 * The rules that make "this package depends on no platform API at all" a lint
 * error as well as a compile error.
 *
 * A function rather than a copied block, because two packages now use it and a
 * copy is the version that gets extended in one place only. `extraPatterns` is
 * for restrictions that belong to one package — the BLE libraries, for
 * `packages/sensors`.
 */
const platformIsolation = (extraPatterns = []) => ({
  '@typescript-eslint/no-restricted-imports': [
    'error',
    { patterns: [...PLATFORM_IMPORT_PATTERNS, ...extraPatterns] },
  ],
  'no-restricted-globals': [
    'error',
    ...PLATFORM_GLOBALS.map((name) => ({
      name,
      message:
        'This package depends on no platform API at all (ADR 0005 decision D, docs/architecture.md).',
    })),
  ],
});

/**
 * The AI SDK, by name (#1096, ADR 0046 D-8): `apps/instance/src/analysis/model.ts`
 * is the ONE module in the repository that may import it — and its own test,
 * which can show the gateway guard holds only by calling the SDK. See the
 * block that uses this.
 */
const AI_SDK_IMPORT_PATTERNS = [
  {
    group: ['ai', 'ai/*', '@ai-sdk/*'],
    message:
      'Only apps/instance/src/analysis/model.ts may import the AI SDK (#1096, ADR 0046 D-8). Write against the ModelConnection port in model-turn.ts.',
  },
];

/**
 * HPKE's test support, by name (#1188, ADR 0047 D-3). `hpke-testing.ts` is
 * the one module that lets a caller choose an HPKE ephemeral key — RFC 9180's
 * vectors need it, and a production sender that reused one would give every
 * request to an instance key one shared secret. So no module may import it
 * but a test or test support (the block after the AI SDK's lifts it for
 * those). `src/index.ts` does not export it either, which
 * `packages/domain/src/hpke/hpke-surface.test.ts` holds with
 * `@ts-expect-error`.
 */
/** `import('ai')` and the like, anywhere but the AI SDK's one module (#1187); see its block. */
const AI_SDK_DYNAMIC_IMPORT_RESTRICTIONS = [
  'ImportExpression[source.value=/^(?:ai|ai\\x2F.*|@ai-sdk\\x2F.*)$/]',
  'ImportExpression[source.quasis.0.value.cooked=/^(?:ai|ai\\x2F.*|@ai-sdk\\x2F.*)$/]',
].map((selector) => ({
  selector,
  message:
    'Only apps/instance/src/analysis/model.ts may import the AI SDK, dynamically or not (#1096, #1187, ADR 0046 D-8).',
}));

/** The one file that may import `@noble/*` (#3913, ADR 0109 D-2 condition 2). */
const NOBLE_IMPORT_FILE = 'packages/store/src/hpke-xwing.ts';

/** `@noble/*` imported, re-exported or dynamically imported, anywhere but {@link NOBLE_IMPORT_FILE}. */
const NOBLE_IMPORT_RESTRICTIONS = [
  'ImportDeclaration[source.value=/^@noble\\x2F/]',
  'ExportNamedDeclaration[source.value=/^@noble\\x2F/]',
  'ExportAllDeclaration[source.value=/^@noble\\x2F/]',
  'ImportExpression[source.value=/^@noble\\x2F/]',
  'ImportExpression[source.quasis.0.value.cooked=/^@noble\\x2F/]',
  'TSImportType[argument.literal.value=/^@noble\\x2F/]',
].map((selector) => ({
  selector,
  message: `Only ${NOBLE_IMPORT_FILE} may import @noble/* — the device's X-Wing — and apps/instance never does (#3913, ADR 0109 D-2 condition 2).`,
}));

/**
 * The X-Wing port file, by name (#3935, ADR 0109 D-2). `hpke-xwing.ts` exports
 * `xwingKemTesting` — deterministic encapsulation from a caller's `eseed`,
 * which the published vectors need and a production sender must never use —
 * beside the production `webXWingEncapsulator`, because no other file may
 * import the library. So only `packages/store/src/index.ts` (which re-exports
 * the production name alone) and a test may name the module: imported,
 * re-exported or dynamically imported. By `no-restricted-syntax`, beside
 * {@link NOBLE_IMPORT_RESTRICTIONS}, for the dynamic half.
 *
 * Not test support (#3950): a `*-testing.ts` module is imported by browser
 * harnesses, tools and fixtures that are not tests, so one that named this
 * module could hand `xwingKemTesting` on to them. Nothing imports a test:
 * {@link TEST_MODULE_IMPORT_RESTRICTIONS} (#3953).
 *
 * A query or a fragment after the name (`./hpke-xwing?raw`, a bundler's
 * spelling) still names the module (#3953).
 */
const HPKE_XWING_SPECIFIER = '/(?:^|\\x2F)hpke-xwing(?:\\.ts|\\.js)?(?:[?#].*)?$/';
const HPKE_XWING_IMPORT_RESTRICTIONS = [
  `ImportDeclaration[source.value=${HPKE_XWING_SPECIFIER}]`,
  `ExportNamedDeclaration[source.value=${HPKE_XWING_SPECIFIER}]`,
  `ExportAllDeclaration[source.value=${HPKE_XWING_SPECIFIER}]`,
  `ImportExpression[source.value=${HPKE_XWING_SPECIFIER}]`,
  `ImportExpression[source.quasis.0.value.cooked=${HPKE_XWING_SPECIFIER}]`,
  `TSImportType[argument.literal.value=${HPKE_XWING_SPECIFIER}]`,
].map((selector) => ({
  selector,
  message:
    'hpke-xwing.ts exports deterministic X-Wing encapsulation for the vectors (xwingKemTesting). Only packages/store/src/index.ts and tests may import it, not test support (#3950); use webXWingEncapsulator from @onyourleft/store (#3935, ADR 0109 D-2).',
}));

/**
 * A test module, by name (#3953): `*.test.*` or `*.spec.*`, with or without an
 * extension, a query or a fragment. Only a test may import one. A test may name
 * `hpke-xwing.ts` ({@link HPKE_XWING_IMPORT_RESTRICTIONS}), so a test that
 * re-exported `xwingKemTesting` would otherwise hand it to any module that
 * imported that test. By `no-restricted-syntax`, beside the X-Wing half, so a
 * re-export and a dynamic `import()` are caught too.
 */
const TEST_MODULE_SPECIFIER = '/\\.(?:test|spec)(?:\\.[cm]?[jt]sx?)?(?:[?#].*)?$/';
const TEST_MODULE_IMPORT_RESTRICTIONS = [
  `ImportDeclaration[source.value=${TEST_MODULE_SPECIFIER}]`,
  `ExportNamedDeclaration[source.value=${TEST_MODULE_SPECIFIER}]`,
  `ExportAllDeclaration[source.value=${TEST_MODULE_SPECIFIER}]`,
  `ImportExpression[source.value=${TEST_MODULE_SPECIFIER}]`,
  `ImportExpression[source.quasis.0.value.cooked=${TEST_MODULE_SPECIFIER}]`,
  `TSImportType[argument.literal.value=${TEST_MODULE_SPECIFIER}]`,
].map((selector) => ({
  selector,
  message:
    'Only a test may import a test module (*.test.*, *.spec.*) (#3953): a test may name hpke-xwing.ts, so importing one could hand xwingKemTesting on (#3935, ADR 0109 D-2).',
}));

const HPKE_TESTING_IMPORT_PATTERNS = [
  {
    group: [
      '@onyourleft/domain/hpke-testing',
      'hpke-testing',
      'hpke-testing.ts',
      '**/hpke-testing',
    ],
    message:
      'HPKE test support (an injectable ephemeral key) is for tests only (#1188, ADR 0047 D-3). Use setupBaseSender from @onyourleft/domain.',
  },
  {
    // `hpke.ts` exports `setupSender` and `encap`, which take an ephemeral
    // key. Only `src/index.ts` (which re-exports the safe names),
    // `hpke-testing.ts` and tests may name the module (#1196 review).
    group: ['**/hpke/hpke', '**/hpke/hpke.ts', './hpke', './hpke.ts'],
    message:
      'hpke.ts exports the ephemeral-key-taking core (setupSender, encap). Import setupBaseSender from @onyourleft/domain instead (#1188, ADR 0047 D-3).',
  },
];

/**
 * A package's source, reached from `apps/` by a relative path (#2147). The
 * package's `exports` map is the only door `apps/` has into it: it refuses a
 * name the package does not export (TS2305) and a deep package path (TS2307),
 * which is what keeps `packages/physics/src/pacer.ts` §`advancePlannedBot`
 * out of `apps/` (ADR 0007 D4, #1960). A relative path such as
 * `'../../../packages/physics/src/pacer'` goes round the map, and `tsc` and
 * `boundaries/dependencies` (which bans only the other direction) both pass
 * it. A regex rather than a gitignore `group`, so it matches only a path made
 * of `../` up to the repository's `packages/` — never a bare specifier, and
 * never a directory of an app's own that happens to be named `packages`.
 * Tests and test support are exempt: they import this way on purpose
 * (`apps/instance/src/auth/hpke.test.ts`). `apps/web/tools/package-src-imports.test.ts`
 * holds both halves.
 */
const PACKAGE_SOURCE_RELATIVE_IMPORT_PATTERNS = [
  {
    regex: '^(?:\\.\\./)+packages/(?:[^/]+/)+src(?:/|$)',
    message:
      'apps/ reaches a package through its name and its exports map, never a relative path into its src/ (#2147): that path goes round what the package chose not to export. Import from @onyourleft/<package>, or export the name if apps/ should have it.',
  },
];

/** Where a test or test support lives, for the rules such files are exempt from. */
const TEST_AND_TEST_SUPPORT_FILES = [
  '**/*.test.{ts,tsx}',
  '**/*.spec.ts',
  '**/*-testing.ts',
  '**/testing/**/*.{ts,tsx}',
  '**/testing.ts',
];

/** A test, not test support: what may import a test module (#3953). */
const TEST_FILES = ['**/*.test.{ts,tsx,mjs}', '**/*.spec.ts'];

/**
 * The files that may name `hpke-xwing.ts` (#3935): the package's index and
 * tests. Not test support (#3950): see {@link HPKE_XWING_IMPORT_RESTRICTIONS}.
 */
const HPKE_XWING_IMPORTERS = ['packages/store/src/index.ts', ...TEST_FILES];

/**
 * The instance's SQL driver and query builder, by name (#769). Only
 * `apps/instance/src/store/` may import them — see the block that uses this.
 */
const SQL_DRIVER_IMPORT_PATTERNS = [
  {
    group: ['node:sqlite', 'sqlite', 'kysely', 'kysely/*', 'better-sqlite3', 'sqlite3'],
    message:
      'Only apps/instance/src/store/ may name the SQL driver or Kysely (#769, ADR 0037 D-2). Use the SqlStore port.',
  },
];

/**
 * The instance's Node adapter, by file name (#852): the entry point, the HTTP
 * listener, the `node:sqlite` driver and the disk blob store, plus tests and
 * test support, which run on Node by definition. Everything else under
 * `apps/instance/src/` mounts unchanged under `workerd` (ADR 0037 D-2).
 */
const INSTANCE_NODE_ADAPTER_FILES = [
  'apps/instance/src/main.ts',
  // The AI SDK's one module (#1096, ADR 0046 D-8): the SDK is a Node package.
  'apps/instance/src/analysis/model.ts',
  'apps/instance/src/serve.ts',
  'apps/instance/src/node-listener.ts',
  'apps/instance/src/operator/cli.ts',
  'apps/instance/src/operator/run.ts',
  'apps/instance/src/room/node/router.ts',
  'apps/instance/src/room/node/worker.ts',
  'apps/instance/src/room/node/worker-main.ts',
  'apps/instance/src/instance.ts',
  'apps/instance/src/node-imports.ts',
  'apps/instance/src/operator/commands.ts',
  // #2606: the backup folder's lease, naming its holder's host and process.
  'apps/instance/src/operator/backup-lease.ts',
  // #2626: the off-box copy, run by `backup` in a process of its own.
  'apps/instance/src/operator/copy-snapshot.ts',
  // #3731: the restore drill's client, an operator's tool run by Node: its
  // key file and Node's Ed25519, and its entry point.
  'apps/instance/src/operator/drill-client.ts',
  'apps/instance/src/operator/drill.ts',
  // #5124: the topic's file and the push over `node:https`; `phone-alerts.ts` beside it names no builtin.
  'apps/instance/src/alerts/phone-push.ts',
  // #5122: it reads the operator's file of countries; the core takes `CountryOf`, a function.
  'apps/instance/src/auth/country-file.ts',
  // #2781: the secrets folder's files, made on the first start.
  'apps/instance/src/setup/secrets.ts',
  // #2784: the setup code's file in the secrets folder, written at a start and removed once used.
  'apps/instance/src/setup/setup-code.ts',
  'apps/instance/src/store/backup.ts',
  'apps/instance/src/store/serving.ts',
  'apps/instance/src/store/node-sqlite.ts',
  'apps/instance/src/blob/disk-blob-store.ts',
  'apps/instance/src/**/*.test.ts',
  'apps/instance/src/**/*-testing.ts',
  'apps/instance/src/**/testing/**',
];

/** Node-only globals the instance core may not name (#852). */
const INSTANCE_NODE_ONLY_GLOBALS = [
  'Buffer',
  'process',
  'require',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'global',
  'setImmediate',
  'clearImmediate',
];

const INSTANCE_NODE_ONLY_MESSAGE =
  'The instance core mounts unchanged under workerd, which has no Node globals (ADR 0037 D-2, #852). Take what you need as a parameter, or put Node-only code in an adapter file and name it in the ignores of eslint.config.js’s instance block.';

/**
 * The same names reached as a property of the global object (#864):
 * `globalThis.process`, `self.Buffer`, `window.require`. `no-restricted-globals`
 * reads identifiers only, so a member expression passed it.
 */
const INSTANCE_NODE_ONLY_PROPERTIES = ['globalThis', 'window', 'self', 'global'].flatMap((object) =>
  INSTANCE_NODE_ONLY_GLOBALS.map((property) => ({
    object,
    property,
    message: INSTANCE_NODE_ONLY_MESSAGE,
  })),
);

/**
 * A Node builtin, in either spelling, imported by the instance core (#864) —
 * the same derived list the platform-isolated packages use.
 */
const INSTANCE_NODE_IMPORT_PATTERNS = [
  {
    group: ['node:*', ...NODE_BUILTIN_SPECIFIERS],
    message:
      'The instance core mounts unchanged under workerd, which loads no Node builtin (ADR 0037 D-2, #864). Put Node-only code in an adapter file and name it in the ignores of eslint.config.js’s instance block.',
  },
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      // Not source: a checked-in template of variable names.
      '.env.example',
      // Not this checkout's code. `.claude/worktrees/` holds git worktrees of
      // OTHER branches, created by the delivery workflows, so `eslint .` walking
      // into it reports another branch's errors against paths under `.claude/`
      // with nothing in the output saying they are not yours. CI never sees it —
      // a runner has no worktrees — which is what made the local gate disagree
      // with CI in the direction that trains people to disbelieve it (#148).
      '.claude/**',
      // The Capacitor trees `cap sync` regenerates (#87). Capacitor's own
      // nested `apps/mobile/android/.gitignore` keeps all three out of the
      // repository; ESLint reads neither that nor the root `.gitignore`, so
      // without these it lints the copied web bundle -- ~700 errors from
      // minified vendor code, on any machine where a sync has run and never in
      // CI. `.prettierignore` and `scripts/check-repo-rules.sh` carry the same
      // paths for the same reason.
      'apps/mobile/android/app/src/main/assets/public/**',
      'apps/mobile/android/app/src/main/res/xml/config.xml',
      'apps/mobile/android/capacitor-cordova-android-plugins/**',
      // Gradle's own output, which is the SAME trap one directory over and was
      // unreachable until the first Gradle build ran on 2026-09-09.
      // `assembleDebug` copies the web bundle to
      // `app/build/intermediates/assets/debug/mergeDebugAssets/public/`, and
      // linting it is 935 errors from six minified files. Note that
      // `.prettierignore` needs no equivalent: the root `.gitignore` line
      // `build/` covers it and Prettier 3 reads the root `.gitignore`. ESLint
      // reads NEITHER gitignore, which is why the two tools need different
      // lists to reach the same answer -- and why `format:check` stayed green
      // through the build that turned `lint` red.
      'apps/mobile/android/**/build/**',
    ],
  },

  // --- Base ------------------------------------------------------------------
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    extends: [js.configs.recommended],
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },

  // --- Type-aware TypeScript -------------------------------------------------
  // Type-aware, not merely syntactic: ADR 0005 decision H keeps TypeScript on
  // 6.0.3 precisely so this works, and `no-floating-promises` alone earns it in
  // a codebase that will be full of BLE and IndexedDB promises.
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // --- SPDX headers, by path -------------------------------------------------
  // The same path rule scripts/check-repo-rules.sh enforces, so a contributor
  // hears it from whichever gate they run first.
  { files: ['packages/**/*.{ts,tsx}'], ...spdxHeader(SPDX_APACHE) },
  { files: ['apps/**/*.{ts,tsx}'], ...spdxHeader(SPDX_AGPL) },
  { files: ['*.{js,ts}'], ...spdxHeader(SPDX_AGPL) },

  // --- Package boundaries ----------------------------------------------------
  {
    files: ['apps/**/*.{ts,tsx}', 'packages/**/*.{ts,tsx}'],
    plugins: { boundaries },
    settings: {
      'boundaries/elements': [
        { type: 'app', pattern: 'apps/*', capture: ['app'] },
        { type: 'package', pattern: 'packages/*', capture: ['package'] },
      ],
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          // Every package's tsconfig, so a cross-package import resolves to the
          // file it actually names rather than being written off as external —
          // which is what makes the boundary rule below reach an import written
          // as `@onyourleft/web` and not only one written as a relative path.
          //
          // `packages/sensors/web-bluetooth` (#40) needs no entry of its own: it
          // has no tsconfig, and is covered because `packages/sensors`'s own
          // tsconfig `include`s `web-bluetooth/**/*.ts`. A
          // `packages/*/*/tsconfig.json` glob was added here for it and matched
          // nothing — a resolver entry that matches no file is indistinguishable
          // from one that works, so it is left out rather than left in.
          project: ['tsconfig.json', 'apps/*/tsconfig.json', 'packages/*/tsconfig.json'],
          noWarnOnMultipleProjects: true,
        },
      },
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            // The application composes the leaf packages. This direction is the
            // only one the licence permits.
            {
              from: { element: { type: 'app' } },
              allow: { to: { element: { types: { anyOf: ['app', 'package'] } } } },
            },
            // A leaf package may build on another leaf package, and on nothing
            // above it. This is the rule that makes "an import from
            // packages/domain into a client-only or server-only module fails
            // lint" true rather than conventional.
            {
              from: { element: { type: 'package' } },
              allow: { to: { element: { type: 'package' } } },
            },
            // Third-party modules are governed by the licence rules in
            // CONTRIBUTING.md and by the per-package allowlist #24 adds, not by
            // this rule.
            { allow: { to: { module: { origin: 'external' } } } },
          ],
        },
      ],
    },
  },

  // --- The AI SDK is named in ONE module (#1096, ADR 0046 D-8) --------------
  // The core `no-restricted-imports`, not typescript-eslint's, because the
  // blocks below set that one per directory and flat config keeps the last
  // setting of a rule: on the core rule this block is the only setting except
  // `packages/sensors/protocol`'s, which carries these patterns in its own list.
  // Everywhere — `packages/`, `apps/web`, `apps/mobile`, the rest of
  // `apps/instance`, the scripts — but the one module and its test. Probed: an
  // `import { generateText } from 'ai'` in `analysis/agent.ts` is an error.
  //
  // ⚠️ Since #1188 the same rule also carries HPKE_TESTING_IMPORT_PATTERNS, so
  // three blocks set it: this one (both lists), the next (tests and test
  // support: the AI SDK's list alone) and `model.ts`'s (HPKE's alone). Since
  // #2147 a fourth, right after this one, restates both lists for the non-test
  // files under `apps/` and adds the relative package-source paths, which
  // `model.ts`'s block carries too.
  // Probed: `import … from '@onyourleft/domain/hpke-testing'` in
  // `apps/instance/src/auth/crypto.ts` is an error, in `hpke.test.ts` it is not.
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    ignores: ['apps/instance/src/analysis/model.ts', 'apps/instance/src/analysis/model.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...AI_SDK_IMPORT_PATTERNS, ...HPKE_TESTING_IMPORT_PATTERNS] },
      ],
    },
  },
  // #2147: and in a non-test file under `apps/`, no relative path into a
  // package's `src/`. The same rule, so this block restates the two lists
  // above (flat config keeps the last setting); the tests' block below sets
  // the AI SDK's list alone, which is what leaves them free to import this way,
  // and `model.ts`'s block carries this list beside HPKE's.
  {
    files: ['apps/**/*.{js,mjs,cjs,ts,tsx}'],
    ignores: ['apps/instance/src/analysis/model.ts', 'apps/instance/src/analysis/model.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...AI_SDK_IMPORT_PATTERNS,
            ...HPKE_TESTING_IMPORT_PATTERNS,
            ...PACKAGE_SOURCE_RELATIVE_IMPORT_PATTERNS,
          ],
        },
      ],
    },
  },
  // #3913 (ADR 0109 D-2 condition 2): `@noble/*` — the device's X-Wing — is
  // imported by ONE client port file, `packages/store/src/hpke-xwing.ts`, and
  // nowhere else: not another client module, not a test, and never anything in
  // `apps/instance`, which uses Node's WebCrypto. By `no-restricted-syntax`, so
  // a static import, a re-export and a dynamic `import()` are all caught, and so
  // the rule is not restated in every `no-restricted-imports` list above.
  // Probed: `import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js'`
  // and `await import('@noble/hashes/sha3.js')` in
  // `apps/instance/src/auth/crypto.ts` are errors, in `hpke-xwing.ts` they are not.
  // `no-restricted-imports` reads static imports only, so `import('ai')` and
  // `import('@ai-sdk/openai-compatible')` linted clean (#1187). This is the
  // dynamic half, by `no-restricted-syntax`, which no other block sets. A
  // string or a template with no substitution is matched; a COMPUTED
  // specifier (`import(name)`) cannot be, by lint or by anything static.
  // Probed: `await import('ai')` and `` import(`@ai-sdk/x`) `` in
  // `analysis/agent.ts` are errors, in `model.ts` they are not.
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    ignores: ['apps/instance/src/analysis/model.ts', 'apps/instance/src/analysis/model.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...AI_SDK_DYNAMIC_IMPORT_RESTRICTIONS,
        ...NOBLE_IMPORT_RESTRICTIONS,
        ...HPKE_XWING_IMPORT_RESTRICTIONS,
        ...TEST_MODULE_IMPORT_RESTRICTIONS,
      ],
    },
  },
  // #3935: the X-Wing port file's importers — the store's index and tests
  // (not test support, #3950) — keep the two halves above and lose its name alone. Before
  // `model.ts`'s block, so `model.test.ts` keeps that block's setting.
  // Probed: `import { xwingKemTesting } from '../hpke-xwing'` in
  // `packages/store/src/hpke-web-crypto.ts` is an error, in `hpke-xwing.test.ts` it is not.
  // #3953: the store's index still may not import a test; a test may.
  {
    files: HPKE_XWING_IMPORTERS,
    rules: {
      'no-restricted-syntax': [
        'error',
        ...AI_SDK_DYNAMIC_IMPORT_RESTRICTIONS,
        ...NOBLE_IMPORT_RESTRICTIONS,
        ...TEST_MODULE_IMPORT_RESTRICTIONS,
      ],
    },
  },
  {
    files: TEST_FILES,
    rules: {
      'no-restricted-syntax': [
        'error',
        ...AI_SDK_DYNAMIC_IMPORT_RESTRICTIONS,
        ...NOBLE_IMPORT_RESTRICTIONS,
      ],
    },
  },
  // The AI SDK's file is outside the block above, so it gets the noble half
  // here, and (#3935) the X-Wing port file's name: its test is a test, and may.
  {
    files: ['apps/instance/src/analysis/model.ts', 'apps/instance/src/analysis/model.test.ts'],
    rules: { 'no-restricted-syntax': ['error', ...NOBLE_IMPORT_RESTRICTIONS] },
  },
  {
    files: ['apps/instance/src/analysis/model.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...NOBLE_IMPORT_RESTRICTIONS,
        ...HPKE_XWING_IMPORT_RESTRICTIONS,
        ...TEST_MODULE_IMPORT_RESTRICTIONS,
      ],
    },
  },
  // ...and the one port file gets the AI SDK's half alone.
  {
    files: [NOBLE_IMPORT_FILE],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...AI_SDK_DYNAMIC_IMPORT_RESTRICTIONS,
        ...TEST_MODULE_IMPORT_RESTRICTIONS,
      ],
    },
  },
  {
    files: TEST_AND_TEST_SUPPORT_FILES,
    ignores: ['apps/instance/src/analysis/model.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: AI_SDK_IMPORT_PATTERNS }],
    },
  },
  // The three non-test modules allowed to name `hpke/hpke` (#1196 review, #1191).
  {
    // `sealed/sealed.ts` (#1191) composes the public `setupBaseSender`,
    // `setupBaseRecipient`, `sealReply` and `openReply`, and names neither
    // `setupSender` nor `encap`.
    files: [
      'packages/domain/src/index.ts',
      'packages/domain/src/hpke/hpke-testing.ts',
      'packages/domain/src/sealed/sealed.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', { patterns: AI_SDK_IMPORT_PATTERNS }],
    },
  },
  {
    files: ['apps/instance/src/analysis/model.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...HPKE_TESTING_IMPORT_PATTERNS, ...PACKAGE_SOURCE_RELATIVE_IMPORT_PATTERNS] },
      ],
    },
  },

  // --- packages/domain depends on no platform API at all ---------------------
  // `.tsx` is included even though a package that renders is already a design
  // error: the header block above already covers `packages/**/*.{ts,tsx}`, and
  // two rules that disagree about which files they cover is exactly the kind of
  // gap nobody notices at the moment it starts to matter.
  {
    files: ['packages/domain/**/*.{ts,tsx}'],
    // #163: the BLE denylist applies here too. A library is not a global and
    // not a builtin, so neither the `lib` narrowing nor the globals list can
    // see one — and #88's criterion names BLE explicitly for every
    // platform-isolated package, not only for the one that talks to devices.
    // Passing it everywhere costs nothing and removes the question of why
    // packages/sensors was special.
    rules: platformIsolation(BLE_LIBRARY_IMPORT_PATTERNS),
  },

  // --- The re-plan validator reads no clock and rolls no dice ----------------
  // #1242, ADR 0048 D-5. `replan.ts` decides whether a model's proposal may
  // change what a trainer is asked for, and its rate limits (P4) and freshness
  // (P5) are only what its tests say they are while `now` is a parameter.
  // `Date` and `Math.random` are ECMAScript built-ins, so the `lib` narrowing
  // cannot see either — packages/physics' note below. This block replaces the
  // domain block's `no-restricted-globals` for this file, so it repeats it.
  {
    files: ['packages/domain/src/workout/replan.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...PLATFORM_GLOBALS.map((name) => ({
          name,
          message:
            'This package depends on no platform API at all (ADR 0005 decision D, docs/architecture.md).',
        })),
        {
          name: 'Date',
          message:
            'replan.ts is pure (#1242, ADR 0048 D-5): `now` arrives as a parameter. A clock here makes P4 and P5 untestable.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'replan.ts is deterministic (#1242): the same proposal against the same plan gives the same answer.',
        },
      ],
    },
  },

  // --- The lap race reads no clock and rolls no dice -------------------------
  // #1897, ADR 0060. The device and the room run the same race arithmetic and
  // must agree to the byte, so time arrives as a parameter and every draw comes
  // from the race's own seed. As replan.ts' block above, this replaces the
  // domain block's `no-restricted-globals` for these files, so it repeats it.
  {
    files: ['packages/domain/src/lap-race/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...PLATFORM_GLOBALS.map((name) => ({
          name,
          message:
            'This package depends on no platform API at all (ADR 0005 decision D, docs/architecture.md).',
        })),
        {
          name: 'Date',
          message:
            'The lap race is pure (#1897): time arrives as a parameter, so the device and the room agree.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'The lap race is deterministic (#1897): every draw comes from the race’s own seed, so the device and the room agree.',
        },
      ],
    },
  },

  // --- The group ride reads no clock and rolls no dice -----------------------
  // #3298, epic #3296. The group plan is solved from the course alone and must
  // replay byte for byte, and a room could run it later (ADR 0067 D-5.2). As
  // the lap race's block above, this repeats the domain block's globals.
  {
    files: ['packages/domain/src/group-ride/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...PLATFORM_GLOBALS.map((name) => ({
          name,
          message:
            'This package depends on no platform API at all (ADR 0005 decision D, docs/architecture.md).',
        })),
        {
          name: 'Date',
          message:
            'The group ride is pure (#3298): time arrives as a parameter, so two runs of one course agree.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'The group ride is deterministic (#3298): its plan is the course’s and nothing else.',
        },
      ],
    },
  },

  // --- packages/sensors/src depends on no platform API either ----------------
  // #39 defines the shape every BLE transport implements, and its second
  // acceptance criterion is that Web Bluetooth *and* a native stack satisfy it
  // unchanged. An interface that can name `navigator.bluetooth` or a
  // `BluetoothRemoteGATTCharacteristic` has already chosen one of the three, and
  // #15 becomes a rewrite of the protocol layer rather than an adapter.
  // `packages/sensors/tsconfig.platform-free.json` narrows `lib` and empties
  // `types` for the same reason; these rules are the half that does not depend
  // on that narrowing surviving a stray `/// <reference types="node" />`.
  //
  // ⚠️ A `DataView` full of GATT payload does not belong in `src/` either, but
  // **nothing here or in the tsconfig makes that a compile error** — `DataView`
  // is an ECMAScript built-in and is in `lib: ["ES2024"]`. That one is a
  // documented rule enforced in review (`packages/sensors/README.md`), and the
  // place payload does belong is `packages/sensors/protocol` below.
  //
  // ⚠️ **`files` is `src/` and this package's Vitest config, not the whole
  // package.** #40's adapter needs the DOM, so it lives beside `src/` in
  // `web-bluetooth/` with its own block below — which is what the note this
  // paragraph replaces asked for. `vitest.config.ts` is named explicitly
  // because it is part of the platform-free program's neighbourhood and a
  // `defineConfig` import there is precisely how the closure was broken once
  // before (docs/agents/lint-boundaries.md section 4d).
  {
    files: ['packages/sensors/src/**/*.{ts,tsx}', 'packages/sensors/vitest.config.ts'],
    rules: platformIsolation(BLE_LIBRARY_IMPORT_PATTERNS),
  },

  // --- packages/sensors/protocol depends on no platform API either -----------
  // #41 and #42's GATT decoders. They sit beside `src/` rather than inside it,
  // because `src/` bars a service UUID and a `DataView` of GATT payload by its
  // own rule — #39's abstraction must not know a wire format. And they sit
  // beside `web-bluetooth/` rather than inside it, because `README.md` promises
  // they are "the same parser, unchanged" for the Capacitor plugin over
  // CoreBluetooth and Android BLE (#15): a decoder inside the browser adapter
  // would make the native stacks depend on it.
  //
  // So the isolation is `src/`'s, verbatim — the BLE-library denylist included,
  // for the same reason. `DataView` is an ECMAScript built-in and survives
  // `lib: ["ES2024"]` with `types: []`, which is what makes a payload decoder
  // platform-free at all; `navigator` and every Web Bluetooth type do not, and
  // `packages/sensors/tsconfig.platform-free.json` compiles this directory too.
  {
    files: ['packages/sensors/protocol/**/*.{ts,tsx}'],
    rules: {
      ...platformIsolation(BLE_LIBRARY_IMPORT_PATTERNS),
      // The direction, as well as the isolation. `platformIsolation` above stops
      // this directory NAMING a platform API; it says nothing about importing
      // the directory that is allowed to. `web-bluetooth/` may depend on
      // `protocol/` — a transport decoding a payload is the whole point — and
      // the reverse is what would let a Web Bluetooth type reach a decoder that
      // has to run unchanged on CoreBluetooth and the Android BLE APIs.
      //
      // Enforced rather than documented, because until this rule existed the
      // direction held only by habit: a probe importing `web-bluetooth/gatt.ts`
      // from here drew no ESLint error at all, and the platform-free `tsc`
      // caught it only incidentally, because that particular file happens to
      // name `setTimeout`. An import of a file that named no global would have
      // passed both gates.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            // #1096: this block replaces the AI SDK block above for these
            // files, so it carries its patterns — and #1188's.
            ...AI_SDK_IMPORT_PATTERNS,
            ...HPKE_TESTING_IMPORT_PATTERNS,
            {
              group: ['**/web-bluetooth/**', '../web-bluetooth/*', '../../web-bluetooth/*'],
              message:
                'packages/sensors/protocol must not import the Web Bluetooth adapter. ' +
                'Dependencies point one way: web-bluetooth/ -> protocol/. A decoder that ' +
                'can name a browser type has already chosen one of the three platforms ' +
                'its interfaces must satisfy unchanged.',
            },
          ],
        },
      ],
    },
  },

  // --- packages/sensors/web-bluetooth may name one platform API, and one only -
  // #40's adapter is the transport boundary: docs/architecture.md allows it Web
  // Bluetooth and requires that no Web Bluetooth type escape above it. So the
  // DOM globals are permitted here — and `navigator` is the *only* one of
  // `PLATFORM_GLOBALS` that is, derived by subtraction rather than by writing a
  // second list, because a second list is the one that goes stale.
  //
  // Everything else stays forbidden and each for its own reason: Node, because
  // this runs in a browser; the network globals, because a transport that can
  // `fetch` is a transport that can exfiltrate a device list, and Phase 1 has
  // no server at all (owner decision D6); `indexedDB`, `localStorage` and
  // `caches`, because persistence is packages/store's; and the BLE libraries,
  // because an adapter that wraps `webbluetooth` or the Capacitor plugin has
  // taken a dependency this issue exists to avoid.
  {
    files: ['packages/sensors/web-bluetooth/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [...PLATFORM_IMPORT_PATTERNS, ...BLE_LIBRARY_IMPORT_PATTERNS] },
      ],
      'no-restricted-globals': [
        'error',
        ...PLATFORM_GLOBALS.filter((name) => name !== 'navigator').map((name) => ({
          name,
          message:
            'The Web Bluetooth adapter is allowed `navigator` and nothing else — it is the transport boundary, not a second platform layer (docs/architecture.md).',
        })),
      ],
    },
  },

  // --- packages/protocol is the race-room wire format, and platform-free ------
  // #768. The same bytes are decoded in a browser, in the Android WebView and
  // in a room under Node or `workerd`, so it takes packages/domain's isolation
  // verbatim. `packages/protocol/tsconfig.json` is the closure; this is the
  // fast duplicate, and it is what makes a `WebSocket` or a `fetch` in `src/`
  // fail lint as well as typecheck. The transport belongs to the adapters
  // (`apps/instance`, `apps/web`), never to the format.
  {
    files: ['packages/protocol/**/*.{ts,tsx}'],
    rules: platformIsolation(BLE_LIBRARY_IMPORT_PATTERNS),
  },

  // --- packages/analysis is the write-up's core, and platform-free -----------
  // #1094, ADR 0046 D-5. The runner, the templates, the screen and the mask run
  // on a rider's device and on their instance, so they take packages/domain's
  // isolation; `packages/analysis/tsconfig.platform-free.json` is the closure
  // and this is the fast duplicate. On top of it: the store (Dexie and the DOM
  // lib — the shapes the core reads are restated structurally) and any model
  // SDK, which belongs to the instance's engine and never to the rules (D-5).
  // The tests run under Node and read files, so they take only the second
  // half, as the Durable Object adapter's tests do above.
  {
    files: ['packages/analysis/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts'],
    rules: platformIsolation([...BLE_LIBRARY_IMPORT_PATTERNS, ...ANALYSIS_IMPORT_PATTERNS]),
  },
  {
    files: ['packages/analysis/**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: ANALYSIS_IMPORT_PATTERNS }],
    },
  },

  // --- packages/operate-text is Operate's wording, and platform-free --------
  // #2644, ADR 0069 D-7. The same sentences and rows are drawn by the app (a
  // browser, the Android WebView) and by the instance's admin pages (Node), so
  // the package takes packages/domain's isolation over EVERY file, its tests
  // included: none of them reads a file. `packages/operate-text/tsconfig.json`
  // is the closure and this is the fast duplicate; on top of it, no other
  // workspace package and no renderer.
  {
    files: ['packages/operate-text/**/*.{ts,tsx}'],
    rules: platformIsolation([...BLE_LIBRARY_IMPORT_PATTERNS, ...OPERATE_TEXT_IMPORT_PATTERNS]),
  },

  // --- packages/map-features decodes untrusted tiles, and is platform-free ----
  // #1544, ADR 0054. A tile is decoded the same way in a browser, in the
  // Android WebView and on an instance, so the package takes packages/domain's
  // isolation; `packages/map-features/tsconfig.platform-free.json` is the
  // closure and this is the fast duplicate. On top of it: no renderer, no map
  // library, no tile fetcher and no store. The tests run under Node (they hash
  // the fixtures and read the clock), so they take only the second half.
  {
    files: ['packages/map-features/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts'],
    rules: platformIsolation([...BLE_LIBRARY_IMPORT_PATTERNS, ...MAP_FEATURES_IMPORT_PATTERNS]),
  },
  {
    files: ['packages/map-features/**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: MAP_FEATURES_IMPORT_PATTERNS },
      ],
    },
  },

  // --- packages/physics is pure computation, and pure means deterministic -----
  // #88's package is a model, not a service: docs/architecture.md gives it
  // "Power → speed, as separately testable terms" and forbids it any rendering,
  // BLE or platform API. `packages/physics/tsconfig.json` narrows `lib` and
  // empties `types` exactly as packages/domain's does, and `platformIsolation`
  // is the same fast duplicate of that narrowing it is everywhere else.
  //
  // ⚠️ **The two rules below are NOT a duplicate of anything.** `Date` and
  // `Math.random` are ECMAScript built-ins, so they are in `lib: ["ES2024"]` and
  // survive the narrowing — the same way `DataView` survives it in
  // packages/sensors, which that package's tsconfig warns about at length. No
  // typechecker in this repository can see either of them.
  //
  // They matter here more than they would elsewhere because #88 makes
  // determinism and time-step independence acceptance criteria: "a physics model
  // coupled to frame rate corrupts silently when the renderer stalls". A model
  // that reads a wall clock instead of taking the elapsed time as a parameter is
  // exactly that coupling, and it is invisible in a green test suite — the
  // numbers still look like numbers. Time arrives as a `Seconds`, the same way
  // it arrives in packages/domain's recording engine and for the same reason.
  {
    files: ['packages/physics/**/*.{ts,tsx}'],
    rules: {
      // #163: BLE denylist here too — see the note on the domain block above.
      ...platformIsolation(BLE_LIBRARY_IMPORT_PATTERNS),
      'no-restricted-globals': [
        'error',
        ...PLATFORM_GLOBALS.map((name) => ({
          name,
          message:
            'This package depends on no platform API at all (ADR 0005 decision D, docs/architecture.md).',
        })),
        {
          name: 'Date',
          message:
            'packages/physics is deterministic: elapsed time arrives as a Seconds parameter. A model that reads a clock is coupled to the frame rate, which #88 makes an acceptance criterion against.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'packages/physics is deterministic: the same inputs give the same ride, which is what makes a replay a replay and a mutation test meaningful.',
        },
      ],
    },
  },

  // --- The instance's database driver stays behind its port -----------------
  // #769. `apps/instance/src/store/` is the one place the instance names its
  // SQL driver (`node:sqlite`) or its query builder (Kysely): the core has to
  // mount unchanged under a Durable Object (ADR 0037 D-2), whose SQLite is
  // reached another way, so a handler that imported the driver would have
  // chosen the platform. Everything else asks the `SqlStore` port. The two
  // SQLite packages ADR 0037 D-5 named and did not adopt are listed too, so
  // taking one of them is a change here rather than a quiet import.
  //
  // ⚠️ It comes BEFORE the room core's block, which sets the same rule for its
  // own files and so replaces this one there: flat config keeps the last
  // setting of a rule. The room core carries these patterns in its own list.
  {
    files: ['apps/instance/**/*.ts'],
    ignores: ['apps/instance/src/store/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: SQL_DRIVER_IMPORT_PATTERNS,
        },
      ],
    },
  },

  // --- The instance's core names no Node-only global (#852) -----------------
  // ADR 0037 D-2: the room, the API handler and pagination are mounted
  // unchanged by a Node adapter and by a Durable Object under `workerd`, which
  // has no `Buffer`, no `process` and no `require`. A handler that reached for
  // one would typecheck (the wide `tsconfig.json` carries `@types/node`), pass
  // every Node test, and fail only under `workerd` — whose suite is local-only.
  // So this is the half that runs on every pull request.
  //
  // What is exempt is the NODE ADAPTER, by name, and nothing by directory:
  // the entry point, the HTTP listener, the `node:sqlite` driver and the disk
  // blob store — plus tests and test support, which run on Node by
  // definition. A new adapter file is added here on purpose; a new core file
  // is covered without anyone editing this. The platform-neutral globals the
  // handler is written against (`fetch`, `Request`, `Response`, `Headers`,
  // `crypto`) are NOT listed: `workerd` has them.
  //
  // ⚠️ It comes BEFORE the room core's block, which sets the same rule and so
  // replaces this one under `src/room/core/`; that block's own list already
  // carries every name here but `module`, `exports` and `clearImmediate`,
  // which its `lib`-narrowed tsconfig makes compile errors anyway.
  //
  // #864: a bare name is not the only spelling. `globalThis.process` and
  // `globalThis.Buffer` are MEMBER expressions, which `no-restricted-globals`
  // never looks at (probed: 0 errors before), so the same names are refused as
  // properties of every object that is the global one — and the room core's
  // block, which replaces `no-restricted-properties` under `src/room/core/`,
  // carries the same entries. And a `node:` IMPORT, which no global rule can
  // see, is refused here too, derived from `builtinModules` exactly as the
  // platform-isolated packages derive it: until #864 it was caught only by the
  // local `workerd` suite.
  {
    files: ['apps/instance/src/**/*.ts'],
    ignores: INSTANCE_NODE_ADAPTER_FILES,
    rules: {
      'no-restricted-globals': [
        'error',
        ...INSTANCE_NODE_ONLY_GLOBALS.map((name) => ({
          name,
          message: INSTANCE_NODE_ONLY_MESSAGE,
        })),
      ],
      'no-restricted-properties': ['error', ...INSTANCE_NODE_ONLY_PROPERTIES],
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [...INSTANCE_NODE_IMPORT_PATTERNS, ...SQL_DRIVER_IMPORT_PATTERNS] },
      ],
    },
  },
  // The same import rule for `src/store/`, WITHOUT the SQL patterns: that
  // directory is the one place Kysely may be named (#769), and flat config
  // keeps the last setting of a rule, so the block above had to leave it out.
  {
    files: ['apps/instance/src/store/**/*.ts'],
    ignores: INSTANCE_NODE_ADAPTER_FILES,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: INSTANCE_NODE_IMPORT_PATTERNS },
      ],
    },
  },

  // --- The room core is pure: time arrives as a parameter (#779) ------------
  // `apps/instance/src/room/core/` is mounted unchanged by a Node adapter
  // (#780) and a Durable Object (#781), ADR 0037 D-2, and its determinism test
  // — the same calls give byte-identical frames — means something only while
  // it reads no clock. `tsconfig.room-core.json` is the closure for the
  // platform (no `lib` but ES2024, no `types`); this is the fast duplicate,
  // plus the ECMAScript clock and the timers no `lib` narrowing can remove,
  // and the socket library by name.
  {
    files: ['apps/instance/src/room/core/**/*.ts'],
    rules: {
      ...platformIsolation([
        {
          group: ['ws', 'ws/*'],
          message:
            'The room core names no socket library: the adapter owns the socket (ADR 0037 D-2).',
        },
        ...SQL_DRIVER_IMPORT_PATTERNS,
      ]),
      'no-restricted-globals': [
        'error',
        ...PLATFORM_GLOBALS.map((name) => ({
          name,
          message:
            'The room core names no platform API: an adapter owns the socket and the timer (ADR 0037 D-2, #779).',
        })),
        ...[
          'Date',
          'setTimeout',
          'setInterval',
          'setImmediate',
          'queueMicrotask',
          'performance',
        ].map((name) => ({
          name,
          message:
            'The room core reads no clock and schedules nothing: time arrives as a parameter, as in the recording engine (#45, #779).',
        })),
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'The room core is deterministic: the same calls give byte-identical frames (#779).',
        },
        // #864: this block replaces the instance core's `no-restricted-properties`
        // here, so it carries the same `globalThis.process` refusals.
        ...INSTANCE_NODE_ONLY_PROPERTIES,
      ],
    },
  },

  // --- Lucide: named imports from the package root, and nothing else --------
  // #673, ADR 0034 D-2. `lucide-react/dynamic` maps every icon in the set to a
  // lazy import, so a single `DynamicIcon` puts all of them in the build and —
  // because the precache is derived from the build (#406) — in every rider's
  // first download. The package declares no `exports` map, so every file under
  // it is importable by path; refusing every subpath is what closes
  // `lucide-react/dist/esm/DynamicIcon.mjs` as well as the documented one.
  //
  // ⚠️ Flat config keeps the LAST setting of a rule for a file, so a later block
  // that sets `@typescript-eslint/no-restricted-imports` for any file under
  // `apps/web` silently drops these bans there (#871, from #868's review). Such
  // a block restates these entries rather than replacing them.
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'lucide-react',
              importNames: ['DynamicIcon', 'dynamicIconImports', 'iconNames'],
              message:
                'Import each Lucide icon by name (ADR 0034 D-2): a dynamic icon puts the whole set in the build and the precache.',
            },
          ],
          patterns: [
            {
              group: ['lucide-react/*'],
              message:
                'Import Lucide icons by name from `lucide-react` itself (ADR 0034 D-2). `lucide-react/dynamic` and its siblings put the whole set in the build and the precache.',
            },
          ],
        },
      ],
    },
  },

  // --- The Durable Object adapter runs under workerd, not Node (#781) -------
  // `apps/instance/src/room/durable-object/` is loaded by `workerd` with no
  // Node compatibility flag, so a `node:` import or a `process` there is a
  // load error at run time. `tsconfig.durable-object.json` is the closure (no
  // `lib` but ES2024, no `types`); this is the fast duplicate. The runtime's
  // own `Response` and `WebSocketPair` are reached in one place,
  // `worker-under-test.ts`, through `globalThis` and the ports in
  // `platform.ts`, so no bare platform global is needed here. The tests and
  // the `*-testing.ts` fakes run in Node, under Vitest, and are exempt.
  {
    files: ['apps/instance/src/room/durable-object/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*-testing.ts'],
    rules: platformIsolation([
      {
        group: ['ws', 'ws/*'],
        message:
          'The Durable Object adapter uses the platform’s WebSocket, never `ws` (ADR 0037 D-2).',
      },
    ]),
  },

  // --- The demo riders are deterministic: time arrives as a parameter --------
  // #1646. `apps/web/src/demo/` rides authored scripts through the physics
  // tick, and `runner.test.ts` pins a SHA-256 digest of each preset's series:
  // the video export (#1655) and the browser gate (#1648) need a preset to be
  // the same ride every time. A clock or a random number here breaks that, so
  // both are refused, as `packages/physics` refuses `Date`.
  {
    files: ['apps/web/src/demo/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['Date', 'performance'].map((name) => ({
          name,
          message:
            'src/demo/ reads no clock (#1646): ride time arrives as a parameter, so a preset is the same ride every time.',
        })),
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'src/demo/ is deterministic (#1646): every number in a demo ride is authored, never drawn.',
        },
      ],
    },
  },

  // --- The announcer's core is pure: time arrives as a parameter -------------
  // #396. `apps/web/src/game/hud/announce.ts` decides whether a rider hears a
  // sentence, and its whole test suite drives it with a fake clock — which is
  // only meaningful while it reads no real one. `Date`, the timers and
  // `performance` would couple it to wall time the way #88 forbids for
  // physics; `speechSynthesis` is refused because it is silent in the Android
  // WebView (Chromium bug 40417848), so a reader built on it would pass every
  // desktop test and say nothing in the shipped app.
  {
    files: ['apps/web/src/game/hud/announce.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['Date', 'setTimeout', 'setInterval', 'performance', 'requestAnimationFrame'].map(
          (name) => ({
            name,
            message:
              'announce.ts is pure (#396): `now` arrives as a parameter. A clock here makes every fake-clock test a statement about nothing.',
          }),
        ),
        {
          name: 'speechSynthesis',
          message:
            'No text-to-speech (#392): speechSynthesis is unsupported in the Android WebView, so it would be silent in the shipped app. Write the sentence into the live region.',
        },
        {
          name: 'window',
          message: 'announce.ts is pure (#396) and names no platform object.',
        },
      ],
    },
  },

  // --- Repository tooling ----------------------------------------------------
  // `scripts/` is not a package: it sits outside both licence trees, it ships in
  // no artefact, and it genuinely runs on Node. Without this block `eslint .`
  // reports `process` and `console` as undefined here, which is a true statement
  // about the default environment and a useless one about a file whose first
  // line is a Node shebang.
  //
  // Scoped to `scripts/` deliberately. The Node globals stay forbidden inside
  // `packages/domain` and `packages/sensors` (§4d), and widening them there is
  // the mistake this narrow block exists to avoid making by accident.
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly' },
      sourceType: 'module',
    },
  },

  // --- Device tooling --------------------------------------------------------
  // `apps/mobile/tools/` is the same case one directory over and is deliberately
  // NOT under `scripts/`: it needs `adb` and a physical phone, so it could never
  // be a bare-clone repository check (#410, docs/agents/layout.md §2). It runs on Node, and
  // it needs two globals `scripts/` does not — `fetch` and `WebSocket` are how
  // it speaks the DevTools protocol through an adb forward.
  //
  // ⚠️ Scoped to this one directory for the reason the block above is scoped to
  // `scripts/`. `apps/mobile/src/**` must NOT reach these: that tree is the
  // Capacitor shell and its network posture is owner decision D6, not a lint
  // default.
  {
    files: ['apps/mobile/tools/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
      },
      sourceType: 'module',
    },
  },

  // --- Tests -----------------------------------------------------------------
  {
    files: ['**/*.test.{ts,tsx}'],
    rules: {
      // An expectation on a promise that is never awaited passes silently.
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
);
