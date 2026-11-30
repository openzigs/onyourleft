// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic world is offered to a rider ONLY through their own choice —
 * [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md) D-3 and D-12,
 * since [#475](https://github.com/openzigs/onyourleft/issues/475).
 *
 * ⚠️ **Until #475 this file said the opposite**, and a reviewer who remembers
 * *"the realistic world is offered to no rider yet"* is reading the old file:
 * it failed the build if any module the product ships named a way into the
 * realistic path, because layer 3 had not landed. It has (#481), the
 * twenty-minute soak has been run (validation 0002 Part Z), and #475 is the
 * pull request its own header said would change this, on purpose, with the
 * offer's tests beside it (`realistic-choice.test.tsx`).
 *
 * What it guards now is the SHAPE of the offer, which D-3 fixes: *"chosen by
 * the rider … and never entered by the thermal logic on its own"*. Its default
 * was the stylised world on every device until #3523, and is the realistic
 * world since ([ADR 0108](../../../../docs/adr/0108-new-installs-start-in-the-realistic-world.md)).
 * So:
 *
 * - **One caller.** Outside the modules that DEFINE the realistic path, only
 *   `GameView.tsx` may name a way in, and it does so behind
 *   `world-preference.ts` — which `realistic-choice.test.tsx` holds
 *   behaviourally: no choice, no load, no realistic rung. A second caller —
 *   a screen that loaded the world on a first visit, say, which D-7 forbids —
 *   is a red build here rather than a review note.
 * - **On by default, and "off" kept** (#3523). Nothing stored, a store that
 *   throws, and any value `world-preference.ts` did not write all read as
 *   "yes"; the stylised world is the one stored value the Settings switch
 *   writes for it, `'off'`, and nothing else.
 *
 * ⚠️ **What it deliberately allows**: the harness pages and the tools, which
 * are not in the product build; tests; and the defining modules themselves.
 * `three-renderer.ts` is a defining module because ADR 0026 D-10 puts both
 * renderer paths there, and it is reached from `main.tsx` — which is exactly
 * why a caller is what this scans for rather than an import.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { readRealisticWorldChoice, REALISTIC_WORLD_STORAGE_KEY } from './world-preference';

const APPS = fileURLToPath(new URL('../../../', import.meta.url));

/** The one module the product ships that may offer it, behind the rider's choice. */
const OFFERED_FROM = 'web/src/game/GameView.tsx';

/**
 * The demo's modules — #1647. The demo is not the rider app: it is its own
 * page and build (`vite.demo.config.ts`), shown to visitors of a website who
 * have no settings to choose from, and the owner ruled on #1643 that it loads
 * the realistic world from the start. Nothing the rider app ships can reach
 * these files (`tools/demo/demo-stays-out.ts`), so D-3's "chosen by the
 * rider" still holds of every ride a rider rides. Since #1653 the showcase's
 * timeline (`showcase.ts`) names the realistic world as one of its moments.
 */
const DEMO_OFFERS = new Set([
  'web/src/demo/stage.ts',
  'web/src/demo/main.tsx',
  'web/src/demo/showcase.ts',
]);

/** The modules that define the realistic path, and so may name it. */
const DEFINING = new Set([
  // The seam: it DECLARES `GameRenderer.loadRealisticWorld` so the renderer can
  // be asked, and calls nothing.
  'web/src/game/port.ts',
  'web/src/game/quality.ts',
  'web/src/game/three-renderer.ts',
  'web/src/game/realistic-assets.ts',
]);

/** The ways in, by name — and a rung spelled out by hand. */
const WAYS_IN: readonly RegExp[] = [
  /\bREALISTIC_LADDER\b/,
  /\bINITIAL_REALISTIC_QUALITY\b/,
  // #2289: the realistic start a ride takes while its world arrives, and the
  // state it takes when the world is here.
  /\bARRIVING_REALISTIC_QUALITY\b/,
  /\brealisticWorldArrived\b/,
  /\bnextWorldQuality\b/,
  /\bworldRung\b/,
  /\bloadRealisticWorld\b/,
  /\brealisticWorldNotice\b/,
  /\bdrawnWorldOf\b/,
  /\bworld:\s*['"]realistic['"]/,
];

/** Every production source file under each app's `src/`, `apps/`-relative. */
function productionSources(): readonly string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (
        /\.tsx?$/.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !/-testing\.ts$/.test(entry.name)
      ) {
        found.push(relative(APPS, path));
      }
    }
  };
  for (const app of readdirSync(APPS, { withFileTypes: true })) {
    const source = join(APPS, app.name, 'src');
    if (app.isDirectory()) {
      try {
        walk(source);
      } catch {
        // An app with no `src/` has nothing to ship from it.
      }
    }
  }
  return found;
}

/**
 * A text with its comments blanked: a note saying where the way in is, like
 * the `@unwired` reasons beside the realistic path, is not a way in.
 */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Which of `WAYS_IN` a text's CODE names, as their sources. */
function waysInOf(text: string): readonly string[] {
  const code = codeOf(text);
  return WAYS_IN.filter((pattern) => pattern.test(code)).map((pattern) => pattern.source);
}

describe('the realistic world is offered only through the rider’s choice — ADR 0026 D-3, #475', () => {
  const files = productionSources();

  it('finds the product’s sources, the game and the app entry among them', () => {
    // A walk that found nothing would pass every assertion below.
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('web/src/main.tsx');
    expect(files).toContain('web/src/game/GameView.tsx');
  });

  it('lets no module the product ships reach for the realistic world but the one that offers it', () => {
    const offenders = files
      .filter((file) => !DEFINING.has(file) && file !== OFFERED_FROM && !DEMO_OFFERS.has(file))
      .flatMap((file) =>
        waysInOf(readFileSync(join(APPS, file), 'utf8')).map((way) => `${file}: ${way}`),
      );
    expect(offenders).toEqual([]);
  });

  it('is offered from exactly one place, and that place reads the rider’s choice', () => {
    // The allowance above is not vacuous: the one module it exempts does reach
    // for the realistic world, and does it next to the choice. Deleting the
    // offer turns the first half red; deleting the read, the second.
    const offer = readFileSync(join(APPS, OFFERED_FROM), 'utf8');
    expect(waysInOf(offer)).not.toEqual([]);
    // In the CODE — #475's review: a comment naming the read satisfied this.
    expect(codeOf(offer)).toMatch(/\breadRealisticWorldChoice\(/);
    expect(codeOf('// readRealisticWorldChoice(storage)')).not.toMatch(
      /\breadRealisticWorldChoice\(/,
    );
    // Nor is the demo's: each file it names does reach for the world, so a
    // name left here after the demo stopped is a red test, not a hole.
    for (const file of DEMO_OFFERS) {
      expect(waysInOf(readFileSync(join(APPS, file), 'utf8')), file).not.toEqual([]);
    }
  });

  it('is on unless the device holds exactly the stylised choice the setting writes — #3523', () => {
    const holding = (value: string | null) => ({
      getItem: (key: string) => (key === REALISTIC_WORLD_STORAGE_KEY ? value : null),
      setItem: () => undefined,
    });
    expect(readRealisticWorldChoice(undefined)).toBe(true);
    expect(readRealisticWorldChoice(holding(null))).toBe(true);
    expect(readRealisticWorldChoice(holding('true'))).toBe(true);
    expect(
      readRealisticWorldChoice({
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => undefined,
      }),
    ).toBe(true);
    expect(readRealisticWorldChoice(holding('on'))).toBe(true);
    expect(readRealisticWorldChoice(holding('off'))).toBe(false);
  });

  it('would notice the rider being offered it', () => {
    // The property, stated over the kind of line that would offer it, so the
    // list above cannot be satisfied by an empty pattern set.
    expect(waysInOf("import { REALISTIC_LADDER } from './quality';")).not.toEqual([]);
    expect(waysInOf('await renderer.loadRealisticWorld();')).not.toEqual([]);
    expect(waysInOf("setQuality({ ...rung, world: 'realistic' });")).not.toEqual([]);
    expect(waysInOf('const quality = qualitySettings(0);')).toEqual([]);
    // A comment naming it is a note, not a way in.
    expect(waysInOf('/** @unwired read by `loadRealisticWorld` */ const x = 1;')).toEqual([]);
    expect(waysInOf('// see REALISTIC_LADDER\nconst x = 1;')).toEqual([]);
  });
});
