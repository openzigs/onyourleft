#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Assert that the client's own seams are wired to something that ships.
 *
 * ## The failure this exists to stop
 *
 * Five defects in one week shared a single shape, and no gate in this
 * repository could see any of them (#278):
 *
 * | Issue | What was unwired | How it presented |
 * | --- | --- | --- |
 * | #230 | `BleClient.initialize()`, called only inside `availability()`, which nothing calls | no device could be paired on Android at all |
 * | #236 | `.oyl-game__world`, a canvas class with no rule anywhere | the renderer drew a correct scene at 300×150 |
 * | #237 | `advanceBot`, no caller; `SceneInput.botDistance` declared, optional, never supplied | there was no pacer |
 * | #252 | the ghost's gap — `gapTo: 'ghost'` had no caller | the ghost's gap was never quoted |
 * | #259 | `ghostFinished`, exported from `scene.ts`, unit-tested, green | a rider who beat their own best was never told |
 *
 * In every case the unit was **correct, unit-tested, typechecked, linted and
 * shipped**. The defect was only ever in the wiring, and every gate here looks
 * *inside* a unit: docs/agents/quality-gate.md §5's mutation requirement asks that a test fail
 * without the change, and `advanceBot` had exactly that; the typechecker cannot
 * help, because ⚠️ **an exported function nobody calls and an optional
 * parameter nobody supplies are both perfectly well typed**; `no-unused-vars`
 * is scoped within a module and an `export` is a use as far as it is concerned.
 *
 * ## What this checks, and what it deliberately does not
 *
 * **Not a general dead-code rule.** `knip`, `ts-prune` and friends report every
 * test-only helper, every barrel re-export and every deliberately-unused port
 * sibling — including `writeWithoutResponse`, which `plugin-port.ts` declares
 * *specifically so that nothing calls it*. A noisy rule gets an allowlist, and
 * an allowlist that grows is how a rule stops firing.
 *
 * So the question asked is narrow: **is this reachable from the code the
 * product actually loads?** The entry point is read out of each app's own
 * `index.html` — the page Vite builds — and, since #1645, from the demo's
 * `demo/index.html` (`vite.demo.config.ts`, a build visitors are served), and
 * the module graph is walked from there, through
 * relative imports, workspace `exports` maps and `import()` calls written with
 * a literal. Test files are not entry points, and neither is
 * `apps/web/browser/`: a harness page is a gate, and #236 is what happens when
 * a harness's own canvas is mistaken for the product's.
 *
 * Three rules, over `apps/web/src/game/`, `apps/web/src/ride/` and every
 * `*-port.ts` under `apps/` — the places the five defects were:
 *
 * - **WIRE001** — a watched module no production module imports.
 * - **WIRE002** — an exported symbol in a watched module that no production
 *   declaration names.
 * - **WIRE003** — a method declared on a port interface that no production
 *   declaration calls. This is #230's shape: a method is not reached merely
 *   because some other method's body names it, because *that* method may itself
 *   be called by nothing. `initialize()` was named inside `availability()`, and
 *   `availability()` was named nowhere.
 *
 * ## How reachability is computed
 *
 * Each production module is split into declarations: every top-level binding,
 * and separately every method-like member of an object literal or a class. A
 * declaration is credited with the names its body uses. The seeds are what runs
 * when a module is imported — its side-effecting statements, and any top-level
 * binding whose initialiser is not a function — and reachability is the closure
 * of that over the names each reached declaration uses.
 *
 * ⚠️ **The split at a method boundary is the load-bearing part**, and it is why
 * this is not a usage count. A property value is evaluated when its object
 * literal is built; a method body runs only when something calls it. So a
 * method's contents are credited to the method, which is what makes an
 * unreached `availability()` fail to keep `initialize()` alive.
 *
 * Names are matched as names — `member:initialize` is one node however many
 * types declare it. That is deliberate: it makes the analysis wrong in the
 * direction of reporting **too little**, never too much, which is the only way
 * round that keeps a gate believable.
 *
 * ## §Limits — what this cannot see
 *
 * Read these before concluding something is wired because the gate is green.
 * It **cannot** see:
 *
 * - a call made through a **string key** — `handlers[name]()`, a lookup table
 *   built from data, a method named only in a template literal;
 * - a **dynamic import** whose specifier is not a literal;
 * - a **prop threaded through JSX** it does not follow. That is #252: the
 *   ghost's gap was a `'ghost'` branch of a union `GameView` never passed to
 *   `HudPanel`, and both the branch and the prop are perfectly reachable names.
 *   Measured against `05b3fcf^`, the tree as it actually was: this gate is
 *   silent there, and `check-wiring.test.sh` pins that silence so it stays a
 *   known limit rather than a surprise;
 * - a **CSS class with no rule**, which is #236 and a different search
 *   altogether — see #266 and `apps/web/browser/`;
 * - a **collision**, because a name is matched as a name and nothing here is
 *   resolved to the declaration it came from. An export is held alive by any
 *   *identifier* of the same name anywhere in reached production code — a
 *   local, an import from elsewhere, a callback parameter whose body reads it.
 *   An `export function update` in `game/world.ts` is silent for exactly that
 *   reason: `onProgress: (update) => …` in `transfer/TransferView.tsx` names
 *   `update`. A port method is held alive the same way by any `.name` member
 *   access, whoever declared it. ⚠️ A member access is **not** what silences an
 *   export: `x.create` contributes `member:create` and an exported `create` is
 *   looked up as `value:create`, so that one is still reported. Measured, both
 *   ways round, in #283's review.
 *
 * ## The exemption, and why it is not a list
 *
 * Something may legitimately have no production caller — a threshold a test
 * asserts against, a port sibling declared so that nothing calls it. Say so
 * **at the declaration**, in a doc comment: `@unwired` followed by the reason.
 * The tag on its own is refused. It lives at the declaration rather than in a
 * config file because a list in a config file is read by nobody and grows until
 * the rule stops firing, and because the reader who needs the reason is the one
 * looking at the declaration.
 *
 * ⚠️ **The tag must OPEN a line; naming it mid-sentence exempts nothing**
 * (#292). Until that anchor, a comment saying an exemption had been removed
 * parsed as one — see `unwiredReason`, which is where the measurement is.
 *
 * ## `@test-facing` — the second tag, and why it is the stricter one (#438)
 *
 * ⚠️ **"A threshold a test asserts against" above is now its own tag.** A
 * reviewer who remembers every such bound spending an `@unwired` is reading
 * the old file. #436 took the `@unwired` population under `apps/` from 21 to
 * 32 in one change, nearly all of it arithmetic `camera.ts` and `bicycle.ts`
 * state so that `camera.test.ts` and two browser gates can hold the renderer
 * to it — correct, and indistinguishable in a count from a real gap.
 *
 * So `@test-facing <reason>` exempts an EXPORT from `WIRE002`, and only while
 * something that is a gate reads it: a test, a spec, a double or a browser
 * harness names it, or another held `@test-facing` export does. ⚠️ **"Names"
 * is an identifier in the parsed code since #447** — a mention in a comment or
 * inside a string holds nothing up; see `identifiersIn`. When nothing
 * reads it any more it is dead, and `WIRE004` says so; `@unwired`'s free-text
 * reason can never go red like that. It does not reach a whole file (`WIRE001`)
 * or a port method (`WIRE003`) — a module or a method only tests reach is
 * #230's shape exactly. And `WIRE004` also reports either tag on an export
 * production DOES name, because a stale exemption is a false statement at the
 * declaration: on the tree #438 was measured on, it found three.
 *
 * The success line counts the two populations apart. The options #438 weighed,
 * and why a sibling module outside `WATCHED_PREFIXES` lost, are docs/agents/wiring-gate.md §4j.
 *
 * Usage: node scripts/check-wiring.mjs [--root <dir>]
 */

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

/**
 * Where the defects of #278 were, and where a new one would be.
 *
 * The client's own seams, not the libraries underneath. A library export with
 * no consumer is a much larger and much noisier question — docs/agents/project-state.md §4b
 * records that `packages/physics` has no production consumer for most of what
 * it exports, by design — and a rule reporting those would be the
 * allowlist-that-grows this one exists to avoid. ⚠️ The cost is stated rather
 * than hidden: #237's `advanceBot` lived in `packages/physics/src/pacer.ts` and
 * is not named here. What this gate reports on that tree is the client half of
 * the same missing wiring, `game/hud/fields.ts` §`gapAgainst`.
 *
 * ⚠️ **`apps/web/src/offline/` since #406**, and it is the first prefix added
 * here for a seam that did not yet exist rather than after a defect. The reason
 * is the same principle: a service worker is a cache in front of the whole
 * application, and a registration module nothing calls is a client that
 * silently has no worker — correct, unit-tested, typechecked and wired to
 * nothing, which is exactly this gate's population. Adding it costs two
 * `@unwired` tags, on `sw.ts` and `worker-core.ts`, and those are honest: a
 * service worker is a **second entry point**, so it is structurally unreachable
 * from the graph this gate walks. What the prefix buys is that deleting
 * `main.tsx`'s call to `registerServiceWorker` is a red build — measured, both
 * ways round, in #406.
 *
 * ⚠️ **`apps/web/src/net/` since #782's review.** A room is a client seam on
 * the same footing as `game/` and `ride/`: until then only `room-port.ts` was
 * watched, by its suffix, and a session, a snapshot buffer or an interest set
 * nothing reached would have passed. ⚠️ Like every prefix here it holds
 * exports and port methods, not a class's members — `RoomSession.finish`
 * (#785's) has no production reader and this gate cannot say so.
 */
const WATCHED_PREFIXES = [
  'apps/web/src/game/',
  'apps/web/src/ride/',
  'apps/web/src/offline/',
  'apps/web/src/net/',
];
const WATCHED_SUFFIX = /-port\.ts$/;

/**
 * Where a `*-port.ts` is watched: under `apps/`, and — since #1094 moved the
 * ride analysis's `model-step-port.ts` out of `apps/web` — in
 * `packages/analysis`, so the move took nothing out of this gate's sight.
 * Not `packages/` at large, for the reason `TRAINER_COMMAND_SEAM` gives.
 *
 * ⚠️ **Asserted to exist**, as `WATCHED_PREFIXES` is ({@link missingPortRoots},
 * #1184's review): renaming `packages/analysis` would otherwise take its ports
 * out of the watched set with the success line none the wiser.
 */
const PORT_ROOTS = ['apps/', 'packages/analysis/'];

/**
 * The trainer-command seam: the one place this gate reaches into `packages/`.
 *
 * ## Why the limit above could not simply stand — #363
 *
 * #362 is the paragraph above, shipped. `createSimulationWriter` and #90's
 * gradient driver both live in `packages/`, so no rule here looked at them, and
 * the trainer game computed a gradient, drew the hill, put the number on the
 * HUD and **never told the trainer**. Measured on the wire: a whole ride on
 * Android produced 252 inbound Indoor Bike Data notifications and zero writes.
 * That is the second defect of this exact shape — #237's `advanceBot` was the
 * first — and it landed on the one path in the program that applies physical
 * resistance to a person.
 *
 * ## Why this is five paths and not `packages/`
 *
 * **Measured, on the tree as it was at `4bfee83`.** Applying WIRE001 and
 * WIRE002 to every non-test source under `packages/` reports **171 findings**
 * over 180 files — 39 modules nothing imports (the whole of
 * `packages/fit/tools/`, the #44 simulator, seven `vitest.config.ts`) and 132
 * exports nothing names. That is the noise docs/agents/project-state.md §4b records as *by
 * design*, it is not a population anybody can clear, and a rule nobody can
 * clear gets an allowlist — which is how a rule stops firing.
 *
 * So the selector is a **principle rather than a directory**, and the principle
 * is CLAUDE.md §6's own: *"Trainer control is a safety issue, not only a
 * security one. A smart trainer applies physical resistance to a person who is
 * pedalling."* These five modules are everything that stands between this
 * program and that: what decides a setpoint, what the commands are, what paces
 * them onto the wire, and which control point they are addressed to. On the
 * same tree they report **7** findings, every one of which is a real statement
 * about the program rather than a false positive — and one of them,
 * `TrainerControl.setSimulationParameters`, is #362.
 *
 * ⚠️ **This is a watchlist and not an allowlist**, which is the distinction
 * #363's third criterion turns on. Adding a path here adds coverage; nothing
 * that is watched can be *removed* from scrutiny except by an `@unwired` at the
 * declaration carrying a reason a person can read, which is the same mechanism
 * and the same refusal `apps/` already gets. There is no per-symbol exemption
 * file and a future change cannot grow one.
 *
 * ⚠️ **Written down here rather than discovered**, for `WATCHED_PREFIXES`'
 * reason and with the same consequence: a path naming no file is a **hard
 * failure**, so renaming one of these means editing this file in the same
 * commit. Discovering them would mean asking "which module can write to a
 * trainer", which is a question only the answer already knows.
 *
 * ⚠️ **What it still does not see.** #237's `advanceBot` is in
 * `packages/physics/src/pacer.ts` and is *still* not named here — a bot pacer
 * moves a shape on a screen, not a brake — so that limit is narrowed rather
 * than removed, and the client half of the same wiring (`game/hud/fields.ts`
 * §`gapAgainst`) remains what this gate would report on that tree.
 */
const TRAINER_COMMAND_SEAM = [
  // What gradient to ask for, and when. #90's setpoint driver.
  'packages/domain/src/trainer/simulation.ts',
  // The commands themselves: every op code a trainer can be given.
  'packages/sensors/protocol/src/fitness-machine-control.ts',
  // What paces a gradient onto the wire without letting them pile up.
  'packages/sensors/protocol/src/simulation-writer.ts',
  // The same, for an ERG target.
  'packages/sensors/protocol/src/erg-writer.ts',
  // Which control point a machine offering two is driven through.
  'packages/sensors/protocol/src/trainer-control-choice.ts',
];

/**
 * Modules in `packages/` that are watched as a seam is — every export and
 * every interface method needs a production reader — without being part of
 * {@link TRAINER_COMMAND_SEAM}: they decide *when* the trainer is let go, but
 * write nothing to it, so the demo may bundle them (#1645) and the AI group
 * ride is not sealed from them.
 *
 * - `test-player.ts` (#3677): ends a threshold test's effort on the first
 *   stall verdict or *Stop the test*. It shipped in #2303 and nothing under
 *   `apps/` imported it until #3677: every test was ridden by the ordinary
 *   player, which answers a stall in a ramp with the full, higher target back.
 *
 * ⚠️ Asserted to exist wherever its directory does
 * ({@link missingWatchedPackageModules}): a renamed file would otherwise drop
 * out of the watched set silently, which is #142's shape.
 */
const WATCHED_PACKAGE_MODULES = ['packages/domain/src/workout/library/test-player.ts'];

/**
 * Directories whose modules may not import the trainer: `WIRE005` (#3308).
 *
 * The AI group ride (ADR 0101 D-6.1, the owner's ruling 4 of 2026-11-26):
 * *nothing in the mode writes to the trainer*. A smart trainer applies
 * resistance to a person who is pedalling (CLAUDE.md §6), so a module of the
 * mode that imports a {@link TRAINER_COMMAND_SEAM} module, or one of
 * {@link GAME_TRAINER_MODULES}, fails this gate on every run, directly or by a
 * name taken through a workspace barrel (`@onyourleft/sensors/protocol`'s
 * `createErgWriter`). ⚠️ **One hop, not the chain**: an import of a module that
 * itself imports the seam is
 * `apps/web/src/game/group-ride/group-ride-imports-cannot-reach-trainer.test.ts`'s
 * to find, on the transitive walk the lap race and Delivery share. ⚠️ A
 * type-only import is not refused: a type cannot write to a trainer.
 *
 * Asserted to exist, as {@link WATCHED_PREFIXES} is: a sealed directory
 * renamed away would leave the rule green over nothing.
 */
const TRAINER_SEALED_PREFIXES = ['apps/web/src/game/group-ride/'];

/** What a sealed module may not import beside the seam: what the game holds to drive a trainer. */
const GAME_TRAINER_MODULES = [
  'apps/web/src/game/trainer-port.ts',
  'apps/web/src/game/gradient.ts',
  'apps/web/src/ride/trainer.ts',
];

const SOURCE_EXTENSIONS = ['.ts', '.tsx'];
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'coverage', '.git', 'android']);

/** A test, or a double a test builds from. Neither is product code. */
const isTestSupport = (path) =>
  /\.(test|spec)\.tsx?$/.test(path) ||
  /(^|[/-])testing\.tsx?$/.test(path) ||
  path.includes('/testing/');

const slash = (path) => path.split(sep).join('/');

// --------------------------------------------------------------- module graph

/** Every workspace package, by name, with the `exports` map a specifier resolves through. */
export function workspacePackages(root) {
  const found = new Map();
  for (const area of ['apps', 'packages']) {
    let entries;
    try {
      entries = readdirSync(join(root, area), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = join(root, area, entry.name, 'package.json');
      if (!existsSync(manifest)) continue;
      const parsed = JSON.parse(readFileSync(manifest, 'utf8'));
      if (typeof parsed.name !== 'string') continue;
      found.set(parsed.name, { dir: join(root, area, entry.name), exports: parsed.exports ?? {} });
    }
  }
  return found;
}

function fileFor(base) {
  const candidates = [
    base,
    ...SOURCE_EXTENSIONS.map((extension) => base + extension),
    ...SOURCE_EXTENSIONS.map((extension) => join(base, 'index' + extension)),
  ];
  if (base.endsWith('.js')) {
    candidates.push(...SOURCE_EXTENSIONS.map((extension) => base.slice(0, -3) + extension));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

/** The file a specifier names, or nothing for a dependency this repository does not own. */
export function resolveSpecifier(fromFile, specifier, packages) {
  if (specifier.startsWith('.')) return fileFor(resolve(dirname(fromFile), specifier));
  for (const [name, pkg] of packages) {
    if (specifier !== name && !specifier.startsWith(name + '/')) continue;
    const subpath = specifier === name ? '.' : '.' + specifier.slice(name.length);
    const target = pkg.exports[subpath];
    return typeof target === 'string' ? fileFor(resolve(pkg.dir, target)) : undefined;
  }
  return undefined;
}

export function parseFile(file) {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/**
 * Every module specifier a file names, including an `import()` written with a
 * literal — which is how `main.tsx` reaches the Android shell and the renderer.
 */
export function specifiersOf(source) {
  const found = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return found;
}

/**
 * The pages, relative to an app's directory, whose module scripts are entry
 * points. `demo/index.html` since #1645: the demo is its own build, served to
 * every visitor of the site that embeds it, so what only it reaches is
 * shipped — and without this a `game/` export only the demo used was a red
 * WIRE002. A script's `src` resolves against the page's own directory, which
 * is the Vite root each config builds that page from.
 */
const ENTRY_PAGES = ['index.html', 'demo/index.html'];

/**
 * The module scripts every app's own `index.html` loads — or, for an app with
 * no page, the file its `package.json` names as `main` (#767's instance) —
 * and those of its other {@link ENTRY_PAGES}.
 *
 * Read from the page rather than written down here, so a client that stops
 * mounting `main.tsx` cannot leave this checking a file nothing loads. ⚠️
 * `apps/web/browser/`'s harness pages are deliberately NOT entry points: they
 * are a gate, built by a second Vite config, and treating one as production is
 * how a symbol reachable only from a harness passes for wired — #236's shape.
 */
export function entryPoints(root) {
  const found = [];
  let apps;
  try {
    apps = readdirSync(join(root, 'apps'), { withFileTypes: true });
  } catch {
    return found;
  }
  for (const app of apps) {
    if (!app.isDirectory()) continue;
    const page = join(root, 'apps', app.name, 'index.html');
    if (!existsSync(page)) {
      // An app with no page is a program Node starts — `apps/instance` (#767),
      // which runs `node src/main.ts` — and its entry is its manifest's `main`,
      // the same file its `start` script and its Dockerfile run. Read from the
      // manifest rather than written down here, for the page's reason.
      const manifest = join(root, 'apps', app.name, 'package.json');
      if (!existsSync(manifest)) continue;
      const main = JSON.parse(readFileSync(manifest, 'utf8')).main;
      if (typeof main !== 'string') continue;
      const file = fileFor(resolve(join(root, 'apps', app.name), main));
      if (file !== undefined) found.push(file);
      continue;
    }
    for (const name of ENTRY_PAGES) {
      const entryPage = join(root, 'apps', app.name, name);
      if (!existsSync(entryPage)) continue;
      const pageDirectory = dirname(entryPage);
      for (const match of readFileSync(entryPage, 'utf8').matchAll(
        /<script[^>]*\ssrc=["']([^"']+)["']/g,
      )) {
        const source = match[1];
        if (/^[a-z]+:\/\//.test(source)) continue;
        const base = source.startsWith('/')
          ? join(pageDirectory, source.slice(1))
          : resolve(pageDirectory, source);
        const file = fileFor(base);
        if (file !== undefined) found.push(file);
      }
    }
  }
  return found;
}

/** Every module the entry points can reach. */
export function productionModules(entries, packages) {
  const reached = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (reached.has(file) || isTestSupport(slash(file))) continue;
    reached.add(file);
    for (const specifier of specifiersOf(parseFile(file))) {
      const target = resolveSpecifier(file, specifier, packages);
      if (target !== undefined && !reached.has(target)) queue.push(target);
    }
  }
  return reached;
}

// ------------------------------------------------------------- the name graph

const isFunctionLike = (node) =>
  node !== undefined &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node));

/**
 * The name of a member whose body runs only when something calls it.
 *
 * A method, an accessor, or a property holding a function. A property holding
 * anything else is evaluated when its object literal is built, so it belongs to
 * whatever built it.
 *
 * ⚠️ **A `#private` one too, since #1595**, keyed `member:#name`: the `#` is
 * part of the name TypeScript reports, so it can never meet a public member's
 * key, and `this.#name` is the read that reaches it. Until then a `#private`
 * method's body was credited to its class, so a seam called only from a
 * `#private` method nothing calls read as reached — #230's shape, one keyword
 * along.
 */
function methodLikeName(node) {
  const bodied =
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ((ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) &&
      isFunctionLike(node.initializer));
  if (!bodied || node.name === undefined) return undefined;
  if (
    ts.isIdentifier(node.name) ||
    ts.isStringLiteral(node.name) ||
    ts.isPrivateIdentifier(node.name)
  ) {
    return node.name.text;
  }
  return undefined;
}

/** Nodes whose `name` declares something rather than referring to something. */
function declaresItsName(node) {
  return (
    ts.isParameter(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isBindingElement(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isEnumMember(node) ||
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isImportSpecifier(node) ||
    ts.isExportSpecifier(node) ||
    ts.isImportClause(node) ||
    ts.isNamespaceImport(node) ||
    ts.isTypeParameterDeclaration(node) ||
    ts.isJsxAttribute(node)
  );
}

/**
 * Whether `expression` is a module namespace, so `expression.x` names the
 * export `x` rather than a property of some object.
 *
 * `import * as ns`, `const ns = await import('…')`, and the inline
 * `(await import('./game/three-renderer')).threeGameRenderer` that `main.tsx`
 * loads the renderer with, are all the same read.
 */
export function namespaceRead(expression, namespaces) {
  if (ts.isIdentifier(expression)) return namespaces.has(expression.text);
  if (ts.isParenthesizedExpression(expression)) {
    return namespaceRead(expression.expression, namespaces);
  }
  if (ts.isAwaitExpression(expression)) return namespaceRead(expression.expression, namespaces);
  return (
    ts.isCallExpression(expression) && expression.expression.kind === ts.SyntaxKind.ImportKeyword
  );
}

/** Identifiers in this module that are bound to a module namespace. */
export function namespaceBindings(source) {
  const found = new Set();
  const visit = (node) => {
    if (ts.isNamespaceImport(node)) found.add(node.name.text);
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      namespaceRead(node.initializer, found)
    ) {
      found.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return found;
}

/**
 * Add every name `node` refers to into `into`, pushing one entry per
 * method-like member onto `members` rather than crediting its body to `node`.
 */
export function collectReferences(node, into, members, namespaces = new Set()) {
  const memberName = methodLikeName(node);
  if (memberName !== undefined) {
    const refs = new Set();
    ts.forEachChild(node, (child) => {
      if (child === node.name) return;
      collectReferences(child, refs, members, namespaces);
    });
    members.push({ key: `member:${memberName}`, refs });
    return;
  }
  if (ts.isObjectBindingPattern(node)) {
    // `const { controller } = props` reads `.controller`, exactly as
    // `props.controller` does. Without this every destructured consumer reads
    // as no consumer at all — which is most React props in this tree.
    for (const element of node.elements) {
      const read = element.propertyName ?? element.name;
      if (ts.isIdentifier(read)) into.add(`member:${read.text}`);
      if (ts.isObjectBindingPattern(element.name) || ts.isArrayBindingPattern(element.name)) {
        collectReferences(element.name, into, members, namespaces);
      }
      if (element.initializer !== undefined) {
        collectReferences(element.initializer, into, members, namespaces);
      }
    }
    return;
  }
  if (ts.isPropertyAccessExpression(node)) {
    if (ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name)) {
      into.add(
        `${namespaceRead(node.expression, namespaces) ? 'value' : 'member'}:${node.name.text}`,
      );
    }
    collectReferences(node.expression, into, members, namespaces);
    return;
  }
  if (ts.isElementAccessExpression(node)) {
    if (ts.isStringLiteral(node.argumentExpression)) {
      into.add(`member:${node.argumentExpression.text}`);
    } else {
      // #1595: `floats[from + STYLE_OFFSET]` names `STYLE_OFFSET`. The index
      // was never walked, so an export read only inside a subscript read as
      // unwired — which #1594 took for a `#private` method's body unseen.
      collectReferences(node.argumentExpression, into, members, namespaces);
    }
    collectReferences(node.expression, into, members, namespaces);
    return;
  }
  if (ts.isQualifiedName(node)) {
    into.add(`${namespaceRead(node.left, namespaces) ? 'value' : 'member'}:${node.right.text}`);
    collectReferences(node.left, into, members, namespaces);
    return;
  }
  if (ts.isShorthandPropertyAssignment(node)) {
    into.add(`value:${node.name.text}`);
    return;
  }
  if (ts.isIdentifier(node)) {
    into.add(`value:${node.text}`);
    return;
  }
  if (declaresItsName(node)) {
    ts.forEachChild(node, (child) => {
      // ⚠️ A destructuring pattern in the name position is a READ of the
      // object's properties rather than a declaration of them, so it is walked
      // rather than skipped. Missing this was worth ten false findings here.
      const pattern = ts.isObjectBindingPattern(child) || ts.isArrayBindingPattern(child);
      if (child === node.name && !pattern) return;
      collectReferences(child, into, members, namespaces);
    });
    return;
  }
  ts.forEachChild(node, (child) => collectReferences(child, into, members, namespaces));
}

/**
 * One module's declarations, and what runs the moment it is imported.
 *
 * `nodes` is keyed `value:<name>` for a binding and `member:<name>` for a
 * property; `eager` is what seeds reachability.
 */
export function moduleGraph(source) {
  const nodes = [];
  const eager = new Set();
  const members = [];
  const namespaces = namespaceBindings(source);

  const bodyOf = (node) => {
    const refs = new Set();
    ts.forEachChild(node, (child) => {
      if (child === node.name) return;
      collectReferences(child, refs, members, namespaces);
    });
    return refs;
  };

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) continue;
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      nodes.push({ key: `value:${statement.name.text}`, refs: bodyOf(statement) });
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const refs = new Set();
        if (declaration.initializer !== undefined) {
          collectReferences(declaration.initializer, refs, members, namespaces);
        }
        if (declaration.type !== undefined) {
          collectReferences(declaration.type, refs, members, namespaces);
        }
        if (ts.isIdentifier(declaration.name) && isFunctionLike(declaration.initializer)) {
          nodes.push({ key: `value:${declaration.name.text}`, refs });
          continue;
        }
        // Evaluated when the module loads, so whatever it names is live.
        for (const ref of refs) eager.add(ref);
        if (ts.isIdentifier(declaration.name)) {
          nodes.push({ key: `value:${declaration.name.text}`, refs: new Set() });
        }
      }
      continue;
    }
    const refs = new Set();
    collectReferences(statement, refs, members, namespaces);
    for (const ref of refs) eager.add(ref);
  }

  return { nodes: [...nodes, ...members], eager };
}

/** Every name the entry points can reach, as `value:x` / `member:x` keys. */
export function reachableNames(sources) {
  const byKey = new Map();
  const queue = [];
  for (const source of sources) {
    const { nodes, eager } = moduleGraph(source);
    for (const node of nodes) {
      const bodies = byKey.get(node.key) ?? [];
      bodies.push(node.refs);
      byKey.set(node.key, bodies);
    }
    for (const seed of eager) queue.push(seed);
  }
  const reached = new Set();
  while (queue.length > 0) {
    const key = queue.pop();
    if (reached.has(key)) continue;
    reached.add(key);
    for (const refs of byKey.get(key) ?? []) {
      for (const ref of refs) if (!reached.has(ref)) queue.push(ref);
    }
  }
  return reached;
}

// -------------------------------------------- what is watched, and what it has

export function isWatched(relativePath) {
  if (!/\.tsx?$/.test(relativePath) || isTestSupport(relativePath)) return false;
  return (
    WATCHED_PREFIXES.some((prefix) => relativePath.startsWith(prefix)) ||
    (PORT_ROOTS.some((root) => relativePath.startsWith(root)) &&
      WATCHED_SUFFIX.test(relativePath)) ||
    TRAINER_COMMAND_SEAM.includes(relativePath) ||
    WATCHED_PACKAGE_MODULES.includes(relativePath)
  );
}

/**
 * Whether a watched file's **interface methods** are checked as well as its
 * exports — WIRE003.
 *
 * A `*-port.ts` under `apps/` or `packages/analysis/`, and every module of the
 * trainer-command seam.
 * The second is what makes #362 reportable at all: both of #90's halves were
 * *imported* by production code through the protocol barrel, so WIRE001 was
 * silent and WIRE002 was silent, and the only rule that could see it was the
 * one that asks whether each declared **method** has a caller.
 */
function hasPortMethods(relativePath) {
  return (
    WATCHED_SUFFIX.test(relativePath) ||
    TRAINER_COMMAND_SEAM.includes(relativePath) ||
    WATCHED_PACKAGE_MODULES.includes(relativePath)
  );
}

/**
 * The entries of `WATCHED_PREFIXES` that name no directory in `root`.
 *
 * ⚠️ **A selector written down here fails closed against deleting the thing it
 * names and OPEN against renaming it.** Rename `apps/web/src/ride/` to
 * `riding/` and the walk below simply finds nothing under the old prefix: every
 * rule then passes over an empty population and the success line says every
 * watched seam is reachable, having read none. That is #142's shape exactly
 * (docs/agents/accessibility.md §4e, where a directory-name filter silently dropped a third of the
 * accessibility suite), one gate later — so a prefix whose directory is not
 * there is a failure, and moving a watched directory means editing this file in
 * the same commit.
 */
export function missingPrefixes(root) {
  return WATCHED_PREFIXES.filter((prefix) => {
    const dir = join(root, ...prefix.split('/').filter((part) => part.length > 0));
    return !existsSync(dir) || !statSync(dir).isDirectory();
  });
}

/**
 * The entries of {@link PORT_ROOTS} that name no directory in `root` — a
 * hard failure for {@link missingPrefixes}' reason (#1184's review): a root
 * renamed away leaves every `*-port.ts` under it unwatched, and the gate
 * green over a population it never read.
 */
export function missingPortRoots(root) {
  return PORT_ROOTS.filter((prefix) => {
    const dir = join(root, ...prefix.split('/').filter((part) => part.length > 0));
    return !existsSync(dir) || !statSync(dir).isDirectory();
  });
}

/**
 * The entries of {@link TRAINER_COMMAND_SEAM} that name no file in `root`.
 *
 * ⚠️ **A hard failure for {@link missingPrefixes}' reason**, and a sharper one:
 * a path list fails closed against deleting what it names and **open** against
 * renaming it, so a seam module moved to a new filename would leave this gate
 * reporting nothing about it while the success line kept claiming a count. The
 * five are asserted to exist so that moving one means editing this file in the
 * same commit.
 *
 * ⚠️ **It is checked ALL-OR-NOTHING, and that is deliberate rather than an
 * oversight — {@link wiringProblems} raises only when SOME of the five are
 * absent.** A tree with none of them is a tree with no trainer in it, which is
 * what almost every fixture in `check-wiring.test.sh` is; a tree with some of
 * them is one where a path has moved. ⚠️ **The cost is stated rather than
 * hidden: in this repository, where all five do exist, deleting or renaming
 * the whole seam in one commit is NOT a hard failure**, which is asymmetric
 * with {@link missingPrefixes}, where an all-absent watched set raises. Closing
 * it by keying on a `packages/` directory would fail the fixture trees that
 * legitimately build one without a seam, so the guard against it is
 * **visibility rather than refusal**: the success line prints how many seam
 * modules were watched, so a seam that has gone missing wholesale reads as
 * `0 of 5` in the CI log instead of being indistinguishable from a healthy run.
 */
export function missingSeamFiles(root) {
  return TRAINER_COMMAND_SEAM.filter((relative) => {
    const file = join(root, ...relative.split('/'));
    return !existsSync(file) || !statSync(file).isFile();
  });
}

/**
 * The entries of {@link WATCHED_PACKAGE_MODULES} whose directory is in `root`
 * and whose file is not — a module moved or renamed inside a directory that is
 * still there. A tree without the directory has no such package, which is what
 * almost every fixture in `check-wiring.test.sh` is.
 */
export function missingWatchedPackageModules(root) {
  return WATCHED_PACKAGE_MODULES.filter((relative) => {
    const file = join(root, ...relative.split('/'));
    return existsSync(dirname(file)) && (!existsSync(file) || !statSync(file).isFile());
  });
}

/** The entries of {@link TRAINER_SEALED_PREFIXES} that name no directory in `root`: {@link missingPrefixes}' reason. */
export function missingSealedPrefixes(root) {
  return TRAINER_SEALED_PREFIXES.filter((prefix) => {
    const dir = join(root, ...prefix.split('/').filter((part) => part.length > 0));
    return !existsSync(dir) || !statSync(dir).isDirectory();
  });
}

/** Every non-test source file under a {@link TRAINER_SEALED_PREFIXES} directory. */
export function sealedFiles(root) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) walk(full);
      } else if (
        SOURCE_EXTENSIONS.some((extension) => entry.name.endsWith(extension)) &&
        !entry.name.endsWith('.d.ts') &&
        !isTestSupport(slash(relative(root, full)))
      ) {
        found.push(full);
      }
    }
  };
  for (const prefix of TRAINER_SEALED_PREFIXES) {
    walk(join(root, ...prefix.split('/').filter((part) => part.length > 0)));
  }
  return found.sort();
}

/**
 * Every value import a module makes, with the names it takes: a type-only
 * import is left out (it is erased before anything runs), and so is a
 * type-only name inside braces. `names` is `undefined` for an import that
 * takes the whole module — a namespace, a default, `export *`, a bare or a
 * dynamic `import()` — so only the module it names is checked.
 */
export function valueImportsOf(source) {
  const found = [];
  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.importClause?.isTypeOnly !== true
    ) {
      const bindings = node.importClause?.namedBindings;
      const named =
        node.importClause !== undefined &&
        node.importClause.name === undefined &&
        bindings !== undefined &&
        ts.isNamedImports(bindings);
      found.push({
        node,
        specifier: node.moduleSpecifier.text,
        names: named
          ? bindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)
          : undefined,
      });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      !node.isTypeOnly
    ) {
      const clause = node.exportClause;
      found.push({
        node,
        specifier: node.moduleSpecifier.text,
        names:
          clause !== undefined && ts.isNamedExports(clause)
            ? clause.elements
                .filter((element) => !element.isTypeOnly)
                .map((element) => (element.propertyName ?? element.name).text)
            : undefined,
      });
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push({ node, specifier: node.arguments[0].text, names: undefined });
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return found;
}

/**
 * The module that provides `name` to a module importing it from `file`:
 * `file` itself where it declares it, else whichever module its re-exports
 * take it from, followed through barrels. `file` where it cannot tell.
 */
export function providerOf(file, name, packages, seen = new Set()) {
  if (seen.has(file)) return file;
  seen.add(file);
  const source = parseFile(file);
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const target = resolveSpecifier(file, statement.moduleSpecifier.text, packages);
    if (target === undefined) continue;
    const clause = statement.exportClause;
    if (clause !== undefined && ts.isNamedExports(clause)) {
      const element = clause.elements.find((each) => each.name.text === name && !each.isTypeOnly);
      if (element !== undefined) {
        return providerOf(target, (element.propertyName ?? element.name).text, packages, seen);
      }
    } else if (clause === undefined) {
      const provider = providerOf(target, name, packages, seen);
      if (provider !== target || declaresExport(parseFile(target), name)) return provider;
    }
  }
  return file;
}

/** Whether `source` declares an export named `name` itself. */
function declaresExport(source, name) {
  return exportedDeclarations(source).some((declaration) => declaration.name === name);
}

/** Every watched source file on disk, whether or not anything reaches it. */
export function watchedFiles(root) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) walk(full);
      } else if (isWatched(slash(relative(root, full)))) {
        found.push(full);
      }
    }
  };
  walk(join(root, 'apps'));
  // ⚠️ The trainer-command seam lives here, and nothing else under `packages/`
  // is watched — `isWatched` is what decides, by exact path. Walking the tree
  // rather than reading the five paths straight off disk costs a directory
  // scan and buys one thing: a seam file that has moved is found by
  // `missingSeamFiles` rather than silently contributing nothing.
  walk(join(root, 'packages'));
  return found.sort();
}

/**
 * The reason a declaration is deliberately wired to nothing.
 *
 * `undefined` when there is no `@unwired` tag at all, `null` when the tag is
 * there with no reason — which is refused, because an exemption nobody can read
 * is the config-file list with extra steps.
 *
 * ⚠️ **The tag has to OPEN a stripped line, and that anchor is the rule rather
 * than a tidiness** (#292). Unanchored, any prose mention of the tag inside a
 * comment parsed as a live exemption with the rest of the sentence as its
 * reason — and the most natural place to name it is a paragraph saying the
 * exemption was *removed*. In a file's own doc comment that is the broadest of
 * the three paths, so one backticked mention silenced `WIRE001` for a whole
 * module: measured on #290's branch, where the gate whose first finding was
 * `segments/match-port.ts` could no longer report that finding on that file.
 * `check-wiring.test.sh` carries the pair — a mention that exempts nothing, and
 * a tag in the same comment that still does.
 */
export function unwiredReason(text) {
  return tagReason(text, 'unwired');
}

/**
 * The reason a declaration is deliberately named only by tests — #438.
 *
 * Read exactly as {@link unwiredReason} reads its tag: anchored to the start of
 * a stripped comment line, `undefined` for no tag and `null` for a bare one.
 * What the tag BUYS is different, and stricter — see `wiringProblems`: it
 * exempts an export from `WIRE002` only while a test, a spec or a browser
 * harness actually reads it, and never a whole file or a port method.
 */
export function testFacingReason(text) {
  return tagReason(text, 'test-facing');
}

function tagReason(text, tag) {
  // The comment's own furniture first: `/**`, a trailing `*/`, the `*` down the
  // left margin and a `//` prefix. ⚠️ Without this the `*/` that closes a
  // one-line `@unwired` doc comment reads as the reason, and a tag with no
  // reason at all passes — which this suite has a case for. It is also what
  // makes the anchor below land on the text rather than on the margin.
  const stripped = text
    .replace(/\/\*+|\*+\//g, ' ')
    .replace(/^[ \t]*\*[ \t]?/gm, '')
    .replace(/^[ \t]*\/\/[ \t]?/gm, '');
  // ⚠️ `[ \t]*` after the anchor, not a bare `^`. The strip above turns `/**`
  // into a SPACE rather than removing it, so a one-line `/** @unwired … */`
  // leaves the tag two columns in — and a bare `^` would read that whole form
  // as no tag at all. Measured: `/** @unwired */` stops being a `WIRE000` and
  // becomes a plain report, and `/** @unwired a reason */` would stop being an
  // exemption with nothing to show for it, which is the invisible half of this
  // change. The tolerance costs nothing the anchor is for: prose naming the
  // tag has a word or a backtick in front of it, never only whitespace.
  const match = new RegExp(`^[ \\t]*@${tag}(?![\\w-])[ \\t:]*(.*)`, 'm').exec(stripped);
  if (match === null) return undefined;
  const reason = match[1].trim();
  return reason.length < 3 || !/[a-zA-Z0-9]/.test(reason) ? null : reason;
}

function leadingCommentOf(source, node) {
  const ranges = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? [];
  return ranges.map((range) => source.text.slice(range.pos, range.end)).join('\n');
}

/** Whatever comment sits above the first statement — a file's own doc block. */
function fileCommentOf(source) {
  const first = source.statements[0];
  return first === undefined ? source.text : leadingCommentOf(source, first);
}

/**
 * Exported names declared in this file.
 *
 * A re-export (`export { x } from './x'`) is deliberately not one: it is not a
 * declaration, and reporting it would name a barrel where the fix is in the
 * file that declares the symbol.
 */
export function exportedDeclarations(source) {
  const found = [];
  const isExported = (node) =>
    node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;
  for (const statement of source.statements) {
    if (!isExported(statement)) continue;
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      found.push({ name: statement.name.text, node: statement, doc: statement });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          found.push({ name: declaration.name.text, node: declaration, doc: statement });
        }
      }
    }
  }
  return found;
}

/** Call-shaped members of every interface in a port file. */
export function portMethods(source) {
  const found = [];
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      const callable =
        ts.isMethodSignature(member) ||
        (ts.isPropertySignature(member) &&
          member.type !== undefined &&
          ts.isFunctionTypeNode(member.type));
      if (!callable) continue;
      found.push({ owner: statement.name.text, name: member.name.text, node: member });
    }
  }
  return found;
}

const lineOf = (source, node) =>
  source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

/**
 * The text of every file that is a GATE rather than product — a test, a spec,
 * a test double, or a browser harness — under `apps/`. What a `@test-facing`
 * export has to be read by (#438).
 *
 * ⚠️ `browser/` counts here and is still NOT an entry point: a harness reading
 * a bound is exactly what "test-facing" means, and exactly what must never
 * make the bound look SHIPPED (#236).
 */
function gateReaders(root) {
  const readers = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) walk(full);
        continue;
      }
      const rel = slash(relative(root, full));
      if (!/\.tsx?$/.test(rel)) continue;
      if (isTestSupport(rel) || rel.split('/').includes('browser')) {
        readers.push(identifiersIn(parseFile(full)));
      }
    }
  };
  walk(join(root, 'apps'));
  return readers;
}

/**
 * Every identifier a piece of code USES — #447.
 *
 * ⚠️ **Identifiers, not text, and until #447 it was text.** WIRE004 asked
 * whether a gate's source matched `\bNAME\b` anywhere, so a `@test-facing`
 * export mentioned only in a COMMENT of a test — "see `camera.ts`
 * §MAXIMUM_SHARE" — was held alive by a sentence, and so was one quoted inside
 * a string. A comment is not a read and a string is not a use. The parser's
 * own tree has neither in it: `forEachChild` never visits a comment, a JSDoc
 * node or the inside of a string literal, so what this returns is exactly the
 * names the code refers to — an import, a call, a property access, a JSX tag.
 *
 * ⚠️ What it still cannot tell is WHICH declaration a name refers to (§Limits,
 * "a collision"): a test that declares its own local `MAXIMUM_SHARE` holds the
 * export alive. Resolving that needs a type checker over every gate file, and
 * the collision limit is already the one this gate states for WIRE002.
 */
function identifiersIn(node) {
  const found = new Set();
  const visit = (each) => {
    if (ts.isIdentifier(each) || ts.isPrivateIdentifier(each)) found.add(each.text);
    ts.forEachChild(each, visit);
  };
  visit(node);
  return found;
}

// ------------------------------------------------------------------- the gate

/**
 * Everything wired to nothing, in the terms a fixer needs.
 *
 * An empty `problems` means every seam in the watched set is reachable from a
 * page the product actually loads.
 */
export function wiringProblems(root) {
  const packages = workspacePackages(root);
  const missing = missingPrefixes(root);
  if (missing.length > 0) {
    throw new Error(
      `watched directory missing: ${missing.join(', ')}. WATCHED_PREFIXES names it and nothing ` +
        'on disk does, so every rule below would pass over an empty population — the failure ' +
        'mode #142 shipped. Move the prefix with the directory.',
    );
  }
  const missingRoots = missingPortRoots(root);
  if (missingRoots.length > 0) {
    throw new Error(
      `port root missing: ${missingRoots.join(', ')}. PORT_ROOTS names it and nothing on disk ` +
        'does, so every *-port.ts that moved with it would go unwatched — the failure mode #142 ' +
        'shipped. Move the root with the directory.',
    );
  }
  const missingSeam = missingSeamFiles(root);
  if (missingSeam.length > 0 && missingSeam.length < TRAINER_COMMAND_SEAM.length) {
    throw new Error(
      `trainer-command seam missing: ${missingSeam.join(', ')}. TRAINER_COMMAND_SEAM names it ` +
        'and nothing on disk does, so the one gate that can see #362 would pass over an absent ' +
        'population. Move the path with the file.',
    );
  }
  const missingWatched = missingWatchedPackageModules(root);
  if (missingWatched.length > 0) {
    throw new Error(
      `watched package module missing: ${missingWatched.join(', ')}. WATCHED_PACKAGE_MODULES ` +
        'names it and its directory is there, so a module that moved would drop out of the ' +
        'watched set silently. Move the path with the file.',
    );
  }
  const missingSealed = missingSealedPrefixes(root);
  if (missingSealed.length > 0) {
    throw new Error(
      `sealed directory missing: ${missingSealed.join(', ')}. TRAINER_SEALED_PREFIXES names it ` +
        'and nothing on disk does, so WIRE005 would pass over an empty population — the failure ' +
        'mode #142 shipped. Move the prefix with the directory.',
    );
  }
  const entries = entryPoints(root);
  if (entries.length === 0) {
    throw new Error(
      'no entry point: apps/*/index.html names no module script this could resolve. A ' +
        'reachability check with no root would pass vacuously, so it fails instead.',
    );
  }
  const watched = watchedFiles(root);
  if (watched.length === 0) {
    throw new Error(
      'nothing watched: the watched directories are present and hold no source file this ' +
        'reads, so a clean run would assert nothing at all.',
    );
  }
  const modules = productionModules(entries, packages);
  const sources = [...modules].sort().map((file) => parseFile(file));
  const reached = reachableNames(sources);
  const parsed = new Map(sources.map((source) => [source.fileName, source]));
  const problems = [];
  /** Every `@test-facing` export, to be checked against what reads it. */
  const testFacing = [];

  /**
   * True when a declaration says why it has no caller; a reasonless tag is a problem.
   *
   * ⚠️ **Every rule goes through this one function, and that is the point.**
   * `unwiredReason` returns `undefined` for no tag and `null` for a bare one, so
   * a branch testing only `=== undefined` reads a reasonless tag as *exempt*.
   * `WIRE001` did exactly that until #283's review, and it is the broadest
   * exemption of the three — a bare `@unwired` in a file's doc comment silenced
   * a whole module with no `WIRE000`. Three call sites, one decision.
   */
  let exemptions = 0;
  const exempted = (comment, what, where) => {
    const reason = unwiredReason(comment);
    if (reason !== null) {
      if (reason !== undefined) exemptions += 1;
      return reason !== undefined;
    }
    problems.push(
      `WIRE000 ${where} — ${what} carries \`@unwired\` with no reason. ` +
        'Say what makes it deliberate: an exemption nobody can read is a list in a config ' +
        'file with extra steps.',
    );
    return true;
  };

  for (const file of watched) {
    const rel = slash(relative(root, file));
    const source = parsed.get(file);
    if (source === undefined) {
      const onDisk = parseFile(file);
      if (!exempted(fileCommentOf(onDisk), 'this file', rel)) {
        problems.push(
          `WIRE001 ${rel} — no module the client's entry point can reach imports this file. ` +
            'It is built, it may well be tested, and none of it ships.',
        );
      }
      continue;
    }
    for (const declaration of exportedDeclarations(source)) {
      const at = `${rel}:${lineOf(source, declaration.doc)}`;
      const comment = leadingCommentOf(source, declaration.doc);
      const facing = testFacingReason(comment);
      if (reached.has(`value:${declaration.name}`)) {
        // WIRE004, the stale half: an exemption on something production DOES
        // name is a false statement at the declaration, and a population that
        // keeps its dead entries is one nobody can read a trend off.
        const tag =
          facing !== undefined
            ? 'test-facing'
            : unwiredReason(comment) !== undefined
              ? 'unwired'
              : undefined;
        if (tag !== undefined) {
          problems.push(
            `WIRE004 ${at} — \`${declaration.name}\` carries \`@${tag}\` and production names ` +
              'it. The exemption is stale: delete the tag, because what it claims is no longer true.',
          );
        }
        continue;
      }
      if (facing !== undefined) {
        if (facing === null) {
          problems.push(
            `WIRE000 ${at} — \`${declaration.name}\` carries \`@test-facing\` with no reason. ` +
              'Say which gate holds the product to it.',
          );
        } else {
          testFacing.push({
            name: declaration.name,
            at,
            uses: identifiersIn(declaration.doc),
          });
        }
        continue;
      }
      if (exempted(comment, `\`${declaration.name}\``, at)) {
        continue;
      }
      problems.push(
        `WIRE002 ${rel}:${lineOf(source, declaration.node)} — \`${declaration.name}\` is ` +
          'exported and no production declaration names it. Wire it up, or say at the ' +
          'declaration why nothing does: `@unwired <reason>`.',
      );
    }
    if (!hasPortMethods(rel)) continue;
    for (const method of portMethods(source)) {
      if (reached.has(`member:${method.name}`)) continue;
      const at = `${rel}:${lineOf(source, method.node)}`;
      if (
        exempted(leadingCommentOf(source, method.node), `\`${method.owner}.${method.name}\``, at)
      ) {
        continue;
      }
      problems.push(
        `WIRE003 ${rel}:${lineOf(source, method.node)} — \`${method.owner}.${method.name}\` is ` +
          'declared on a port and nothing in production calls it. ⚠️ A call from a method ' +
          'that is itself never called does not count — that is #230 exactly. Wire it up, or ' +
          'say at the declaration why nothing does: `@unwired <reason>`.',
      );
    }
  }
  // WIRE004, the dead half — #438. A `@test-facing` export is exempt from
  // WIRE002 only while something that is a GATE reads it: a test, a spec or a
  // browser harness names it, or another held `@test-facing` export in the
  // watched set does (the composition `camera.ts` states is built from
  // `bicycle.ts`'s dimensions, and only the composition is asserted). Held is
  // a closure from the tests outward, so two tagged exports naming only each
  // other are dead together rather than holding each other up.
  //
  // ⚠️ "Reads" is an IDENTIFIER in the parsed code since #447 — see
  // `identifiersIn` — so a name in a comment or a string holds nothing up.
  const readers = gateReaders(root);
  const held = new Set(testFacing.filter((each) => readers.some((uses) => uses.has(each.name))));
  for (let grew = true; grew;) {
    grew = false;
    for (const each of testFacing) {
      if (held.has(each)) continue;
      // `other.name` is excluded because a declaration's own name is one of
      // its identifiers, and a tagged export must not hold itself up.
      if ([...held].some((other) => other.name !== each.name && other.uses.has(each.name))) {
        held.add(each);
        grew = true;
      }
    }
  }
  for (const each of testFacing) {
    if (held.has(each)) continue;
    problems.push(
      `WIRE004 ${each.at} — \`${each.name}\` is marked \`@test-facing\` and no test, spec or ` +
        'browser harness reads it, nor any test-facing export one does. Nothing ships it and ' +
        'nothing holds anything to it: it is dead. Delete it, or wire it.',
    );
  }

  // WIRE005 (#3308): a sealed module importing the trainer, by its path or by
  // a name a workspace barrel re-exports from it. Every file on disk under the
  // sealed directories, reached or not: an unreached one ships nothing today,
  // and is one import away from shipping.
  const trainerModules = new Set([...TRAINER_COMMAND_SEAM, ...GAME_TRAINER_MODULES]);
  const sealed = sealedFiles(root);
  for (const file of sealed) {
    const rel = slash(relative(root, file));
    const source = parsed.get(file) ?? parseFile(file);
    for (const taken of valueImportsOf(source)) {
      const target = resolveSpecifier(file, taken.specifier, packages);
      if (target === undefined) continue;
      const reached = [
        target,
        ...(taken.names ?? []).map((name) => providerOf(target, name, packages)),
      ].map((each) => slash(relative(root, each)));
      for (const forbidden of new Set(reached.filter((each) => trainerModules.has(each)))) {
        problems.push(
          `WIRE005 ${rel}:${lineOf(source, taken.node)} — imports \`${forbidden}\` ` +
            `(as \`${taken.specifier}\`). Nothing in a sealed mode may reach the trainer ` +
            '(ADR 0101 D-6.1): a smart trainer applies resistance to a person who is pedalling.',
        );
      }
    }
  }

  return {
    problems,
    sealed: sealed.length,
    modules: modules.size,
    watched: watched.length,
    exemptions,
    testFacing: held.size,
    // ⚠️ Reported rather than asserted — see `missingSeamFiles` for why an
    // all-absent seam cannot be a hard failure here, and why it must at least
    // be legible.
    seam: TRAINER_COMMAND_SEAM.length - missingSeam.length,
  };
}

// ----------------------------------------------------------------------- main

// Compared through `realpathSync` for the reason check-a11y-suite.mjs records:
// every fixture tree this repository's suites build sits behind the `/var` →
// `/private/var` symlink on macOS, and the simpler predicates are false there —
// which would make this exit 0 having checked nothing.
const invoked = process.argv[1];
if (invoked !== undefined && import.meta.filename === realpathSync(invoked)) {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  const root = resolve(flag('--root') ?? process.cwd());

  let result;
  try {
    result = wiringProblems(root);
  } catch (error) {
    console.error(`check-wiring: ${error.message}`);
    process.exit(1);
  }

  if (result.problems.length > 0) {
    console.error('check-wiring: something is built, tested, and wired to nothing.\n');
    for (const problem of result.problems) console.error(`  - ${problem}`);
    console.error('\nSee docs/agents/wiring-gate.md §4j and scripts/check-wiring.mjs §Limits.');
    process.exit(1);
  }
  // ⚠️ Both counts, and the watched one first. A success line naming only the
  // population it WALKED reads like coverage of the population it CHECKED, and
  // the two are different numbers: the watched set is the client's seams, not
  // every module the entry point reaches.
  console.log(
    'check-wiring: every watched seam is reachable from the client’s entry point ' +
      `(${String(result.watched)} watched files, ${String(result.seam)} of ` +
      `${String(TRAINER_COMMAND_SEAM.length)} trainer-command seam modules, ` +
      `${String(result.sealed)} modules sealed from the trainer, ` +
      `${String(result.modules)} production modules; ` +
      // #438: the two exemption populations, counted apart, so growth in the
      // one a test holds is not mistaken for growth in the one nothing does.
      `${String(result.exemptions)} @unwired exemptions, ` +
      `${String(result.testFacing)} @test-facing exports read by a gate).`,
  );
}
