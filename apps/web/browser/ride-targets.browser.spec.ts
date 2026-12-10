// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride-time touch target — #669, measured by a real engine.
 *
 * The owner's ruling of 2026-09-27: the controls a rider presses DURING a
 * ride — *Start*, *Pause*, *End* and *Set target* — get **48 px** targets, and
 * everything else stays at `.oyl-button`'s 44 (#316). 44 is WCAG 2.2 **SC 2.5.5
 * (Target Size (Enhanced), AAA)**; ⚠️ not SC 2.5.8, which is the AA criterion
 * and is 24. 48 is Android's own guidance — 48 dp, one CSS px each in a
 * WebView — with 8 dp between targets.
 *
 * Which controls those are is ONE list, `src/design/ride-time-controls.ts`
 * §`RIDE_TIME_CONTROLS`, and this spec walks it: every entry must be found on
 * one of the {@link SCENES} at every viewport, so an entry that no scene
 * renders is a red build rather than a loop over nothing.
 *
 * ## Three measurements, and they fail for three different reasons (#316)
 *
 * - **the shipped box** — at least 48 × 48, at a phone either way up and the
 *   owner's tablet, because a wrapped label and a narrow column are layout.
 * - **the declaration** — the control wears `oyl-button--ride` and its computed
 *   `min-height` and `min-width` are at least 48. ⚠️ Weak on its own, as #316
 *   found of its own: it says the rule is there, not that it does anything.
 * - **the box with the floor stripped** — every ride-time control on the page
 *   at `min-height: 0; min-width: 0` at once (at once, because the HUD's two are
 *   flex items that stretch to the taller of the pair), which must fall UNDER
 *   48. That is what proves the floor is doing the work: a control that is 48
 *   because of its padding would stay 48 and go red here, with the floor then
 *   decorative. ⚠️ It measures HEIGHT only: every listed control is wider
 *   than 48 by its label, so what shows the declared `min-width` doing any
 *   work is an unlabelled specimen of the real *Stop* (#710's review).
 *
 * And the two halves the issue adds: an ORDINARY button beside them — *End
 * ERG*, in the same form as *Set target* — still declares exactly 44 and is
 * under 48, so the size did not leak through a container; and no two ride-time
 * controls on a screen are closer than 8 px, box to box.
 *
 * ## The control
 *
 * The modifier taken off *Set target* on the live element: its shipped box and
 * its declaration must both fall under 48. Without it every case above is just
 * as true of a stylesheet that made EVERY button 48 — which the ordinary
 * button's case also catches, from the other side.
 *
 * ## What this does not prove
 *
 * Anything on a device. The tablet check — Start, Pause, Resume, Stop and the
 * game's Pause / End ride on the Pixel Tablet in the shell, both ways up — is
 * the owner's, which is why #669's pull request says `Refs`.
 */

import { expect, test, type Page } from '@playwright/test';

import {
  RIDE_TIME_CONTROLS,
  RIDE_TIME_SPACING_PIXELS,
  RIDE_TIME_TARGET_PIXELS,
  namesControl,
  type RideTimeControl,
  type RideTimeSurface,
} from '../src/design/ride-time-controls';

/** `.oyl-button`'s floor, which every other button keeps. @see shell.browser.spec.ts */
const ORDINARY_TARGET_PIXELS = 44;

/** Sub-pixel layout, not slack. @see ride.browser.spec.ts */
const SUBPIXEL_TOLERANCE = 0.5;

const RIDE_CLASS = 'oyl-button--ride';

const VIEWPORTS = [
  { name: 'a phone upright — 390×844', width: 390, height: 844 },
  { name: 'a phone in landscape — 844×390', width: 844, height: 390 },
  { name: 'the owner’s tablet — 1280×800', width: 1280, height: 800 },
] as const;

interface Scene {
  readonly name: string;
  readonly page: 'rideview' | 'ride';
  readonly query: string;
  /** Which surfaces of the list this page renders. */
  readonly surfaces: readonly RideTimeSurface[];
  /** An ordinary button this scene must also hold at 44, if it has one. */
  readonly ordinary?: string;
}

const RIDE_SCREEN: readonly RideTimeSurface[] = ['ride-screen', 'trainer-panel', 'workout-panel'];

/**
 * Every state that puts a ride-time control on the screen. The Ride screen
 * through `rideview-harness.tsx` (`?ride=` is #669's), the game through
 * `ride-harness.tsx`, which RIDES — its HUD is the one a rider gets — or, with
 * `?picker=chooser`, stops at the stage chooser before the ride (#940).
 */
const SCENES: readonly Scene[] = [
  {
    name: 'the Ride screen before a ride',
    page: 'rideview',
    query: '?ride=idle',
    surfaces: RIDE_SCREEN,
  },
  {
    name: 'the Ride screen mid-ride',
    page: 'rideview',
    query: '',
    surfaces: RIDE_SCREEN,
    ordinary: 'End ERG',
  },
  {
    name: 'the Ride screen, paused, stop armed',
    page: 'rideview',
    query: '?ride=armed',
    surfaces: RIDE_SCREEN,
  },
  {
    name: 'the Ride screen, a workout running',
    page: 'rideview',
    query: '?workout=running',
    surfaces: RIDE_SCREEN,
  },
  // D1, #3833: a threshold test's cool-down, the only state that puts *Finish
  // and save ride* on the screen; its *More* is open (`rideview-harness.tsx`).
  {
    name: 'the Ride screen, a threshold test’s cool-down',
    page: 'rideview',
    query: '?workout=ramp-cool-down',
    surfaces: RIDE_SCREEN,
  },
  // #1244: an accepted re-plan waiting for the next block, which is the only
  // state that puts *Keep the plan* on the screen.
  {
    name: 'the Ride screen, a re-plan waiting',
    page: 'rideview',
    query: '?workout=replan',
    surfaces: RIDE_SCREEN,
  },
  { name: 'the game, sounds on', page: 'ride', query: '?sounds=on', surfaces: ['game-hud'] },
  // #710's review: while paused the HUD's Pause reads Resume — the same
  // element, on the list under that name, and measured here in that state.
  {
    name: 'the game, paused, sounds on',
    page: 'ride',
    query: '?sounds=on&paused=yes',
    surfaces: ['game-hud'],
  },
  // #2349: *End ride* pressed, so the end-of-ride question's three answers.
  {
    name: 'the game, End ride asked',
    page: 'ride',
    query: '?end=asked',
    surfaces: ['game-hud'],
  },
  // #785: a private race waiting on its line, with *Start the race* on the HUD.
  {
    name: 'the game, a race on its line',
    page: 'ride',
    query: '?room=race',
    surfaces: ['game-hud'],
  },
  // #3621: a group ride standing under the rider's own pause of the recording,
  // the only state that puts *Resume ride* on the HUD.
  {
    name: 'the game, a group ride over a paused recording',
    page: 'ride',
    query: '?group=ride&recording=paused',
    surfaces: ['game-hud'],
  },
  // #788: a room's running race with the rider following another, which puts
  // #789's *Report* on the HUD.
  {
    name: 'the game, following a rider in a room',
    page: 'ride',
    query: '?room=following',
    surfaces: ['game-hud'],
  },
  // #1244: a workout in the game with an accepted re-plan waiting, which is
  // the only state that puts *Keep the plan* on the HUD. ⚠️ Without
  // `trainer=workout`: that adds *Trainer notice* to the row *Pause* is in,
  // a 72 px control that is not on the list and so keeps its floor when the
  // listed ones are stripped, holding the whole row at 72. `ride-workout.browser.spec.ts`
  // §"#1244" measures the state WITH it, which is the one a rider is in.
  {
    name: 'the game, a re-plan waiting',
    page: 'ride',
    query: '?graph=replan',
    surfaces: ['game-hud'],
  },
  // #940: the pre-ride chooser, whose *Ride* starts the ride. `ride.html`
  // stops at the chooser with `?picker=chooser`, and `&notices=all` stands the
  // tallest stack of notices above *Ride*, so it is measured both ways.
  {
    name: 'the game’s stage chooser',
    page: 'ride',
    query: '?picker=chooser',
    surfaces: ['stage-chooser'],
  },
  {
    name: 'the game’s stage chooser, every notice standing',
    page: 'ride',
    query: '?picker=chooser&notices=all',
    surfaces: ['stage-chooser'],
  },
];

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface ButtonReading {
  readonly name: string;
  readonly ride: boolean;
  readonly box: Box;
  readonly minHeight: number;
  readonly minWidth: number;
  /** The box with `min-height`/`min-width` stripped, taken with every ride control stripped. */
  readonly stripped: Box;
  readonly strippedMin: string;
}

async function open(page: Page, scene: Scene): Promise<void> {
  const response = await page.goto(`/${scene.page}.html${scene.query}`);
  expect(
    response?.status(),
    `${scene.page}.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?`,
  ).toBe(200);
  // Both harnesses publish `{ ready, errors }` on a global of their own.
  const global = scene.page === 'rideview' ? '__oylRideView' : '__oylRide';
  await page.waitForFunction((name) => name in window, global);
  const published = await page.evaluate(
    (name) =>
      (window as unknown as Record<string, { ready: boolean; errors: readonly string[] }>)[name],
    global,
  );
  expect(published?.errors, `the ${scene.page} harness reported an error`).toEqual([]);
  expect(published?.ready).toBe(true);
  // #3647: the chooser's *Preview without a trainer* is inside *Your ride*'s
  // Advanced, closed on a new device: opened as a rider opens it, so its
  // controls are laid out to be measured. Opened only when closed: one test
  // visits several scenes in one page, and a second chooser scene finds it
  // open from the device's memory, where a click would close it.
  if (scene.surfaces.includes('stage-chooser')) {
    const advanced = page.locator('details.oyl-advanced');
    if (!(await advanced.evaluate((each) => (each as HTMLDetailsElement).open))) {
      await advanced.locator(':scope > summary').click();
    }
    await expect(advanced).toHaveAttribute('open', '');
  }
}

/**
 * Every button on the page, as laid out and with the floors of `strip` taken
 * away. `strip` is the ride-time controls this page carries; they are matched
 * by name INSIDE the one evaluation that strips them (#710's review), so a HUD
 * that re-renders between a read and a strip cannot shift which element an
 * index names.
 */
async function readButtons(
  page: Page,
  strip: readonly RideTimeControl[],
): Promise<readonly ButtonReading[]> {
  return page.evaluate(
    ({ strip, rideClass }) => {
      const boxOf = (element: Element): Box => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      };
      // `namesControl`, restated: this runs in the page, which cannot import.
      const listed = (name: string): boolean =>
        strip.some((entry) =>
          entry.match === 'exact' ? name === entry.name : name.startsWith(entry.name),
        );
      const buttons = [...document.querySelectorAll<HTMLElement>('button')];
      const shipped = buttons.map((each) => {
        const style = getComputedStyle(each);
        return {
          name: (each.textContent ?? '').replace(/\s+/g, ' ').trim(),
          ride: each.classList.contains(rideClass),
          box: boxOf(each),
          minHeight: Number.parseFloat(style.minHeight),
          minWidth: Number.parseFloat(style.minWidth),
        };
      });
      const before = buttons.map((each) => each.style.cssText);
      buttons.forEach((each, index) => {
        if (listed(shipped[index]?.name ?? '')) {
          each.style.minHeight = '0px';
          each.style.minWidth = '0px';
        }
      });
      const stripped = buttons.map((each) => ({
        box: boxOf(each),
        min: getComputedStyle(each).minHeight,
      }));
      buttons.forEach((each, index) => {
        each.style.cssText = before[index] ?? '';
      });
      return shipped.map((each, index) => ({
        ...each,
        stripped: stripped[index]?.box ?? each.box,
        strippedMin: stripped[index]?.min ?? '',
      }));
    },
    { strip, rideClass: RIDE_CLASS },
  );
}

function entriesOf(scene: Scene): readonly RideTimeControl[] {
  return RIDE_TIME_CONTROLS.filter((entry) => scene.surfaces.includes(entry.surface));
}

function rideTimeIn(scene: Scene): (name: string) => boolean {
  return (name) => entriesOf(scene).some((entry) => namesControl(entry, name));
}

/** Box to box: the larger of the horizontal and vertical gaps, a lower bound on the distance. */
function separation(a: Box, b: Box): number {
  const across = Math.max(b.left - a.right, a.left - b.right);
  const down = Math.max(b.top - a.bottom, a.top - b.bottom);
  return Math.max(across, down);
}

const describe = (reading: ButtonReading): string =>
  `“${reading.name}” ${reading.box.width.toFixed(1)}×${reading.box.height.toFixed(1)} at y ${reading.box.top.toFixed(0)}`;

for (const viewport of VIEWPORTS) {
  test.describe(`#669 — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    /**
     * ⚠️ The apparatus. Every entry of the list is found on some scene; a
     * list entry nothing renders would otherwise be skipped by every loop
     * below.
     */
    test('every control on the list is found on a scene', async ({ page }) => {
      const found = new Set<RideTimeControl>();
      for (const scene of SCENES) {
        await open(page, scene);
        const names = (await readButtons(page, [])).map((each) => each.name);
        for (const entry of entriesOf(scene)) {
          if (names.some((name) => namesControl(entry, name))) found.add(entry);
        }
      }
      const missing = RIDE_TIME_CONTROLS.filter((entry) => !found.has(entry)).map(
        (entry) => `${entry.surface}: ${entry.name}`,
      );
      expect(missing, 'on the list and on no scene').toEqual([]);
    });

    for (const scene of SCENES) {
      test.describe(scene.name, () => {
        test('each ride-time control is a 48×48 box, declares it, and falls short without it', async ({
          page,
        }, testInfo) => {
          await open(page, scene);
          const readings = await readButtons(page, entriesOf(scene));
          const ride = readings.filter((each) => rideTimeIn(scene)(each.name));
          expect(ride.length, 'no ride-time control on this scene').toBeGreaterThan(0);

          const note = ride
            .map(
              (each) =>
                `${describe(each)}; stripped ${each.stripped.width.toFixed(1)}×${each.stripped.height.toFixed(1)}`,
            )
            .join(' · ');
          testInfo.annotations.push({ type: 'ride-time targets', description: note });
          console.log(`#669 ride-time targets — ${viewport.name} — ${scene.name} — ${note}`);

          for (const each of ride) {
            // 1. The shipped box.
            expect(
              each.box.height,
              `${describe(each)}: under the 48 px ride-time target`,
            ).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE);
            expect(
              each.box.width,
              `${describe(each)}: a target is two-dimensional`,
            ).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE);
            // 2. The declaration.
            expect(each.ride, `“${each.name}” does not wear ${RIDE_CLASS}`).toBe(true);
            expect(
              each.minHeight,
              `“${each.name}” declares min-height ${String(each.minHeight)}px`,
            ).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS);
            expect(
              each.minWidth,
              `“${each.name}” declares min-width ${String(each.minWidth)}px`,
            ).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS);
            // 3. The floor stripped: it must fall short, or the floor is decorative.
            expect(each.strippedMin, `“${each.name}”'s floor was not taken off`).toBe('0px');
            expect(
              each.stripped.height,
              `“${each.name}” is ${each.stripped.height.toFixed(1)}px tall with its floor stripped, ` +
                'so something other than the declared 48 px is holding it there',
            ).toBeLessThan(RIDE_TIME_TARGET_PIXELS);
          }
        });

        test('no two ride-time controls are closer than 8 px', async ({ page }, testInfo) => {
          await open(page, scene);
          const ride = (await readButtons(page, [])).filter(
            (each) => rideTimeIn(scene)(each.name) && each.box.width > 0,
          );
          const tooClose: string[] = [];
          let closest = Infinity;
          for (const [index, a] of ride.entries()) {
            for (const b of ride.slice(index + 1)) {
              const gap = separation(a.box, b.box);
              closest = Math.min(closest, gap);
              if (gap < RIDE_TIME_SPACING_PIXELS - SUBPIXEL_TOLERANCE) {
                tooClose.push(`“${a.name}” and “${b.name}”: ${gap.toFixed(1)} px`);
              }
            }
          }
          const note = `closest pair ${Number.isFinite(closest) ? `${closest.toFixed(1)} px` : 'none'}`;
          testInfo.annotations.push({ type: 'ride-time spacing', description: note });
          console.log(`#669 ride-time spacing — ${viewport.name} — ${scene.name} — ${note}`);
          expect(tooClose).toEqual([]);
        });

        if (scene.ordinary !== undefined) {
          const ordinary = scene.ordinary;
          test(`an ordinary button — “${ordinary}” — is still the 44 px floor`, async ({
            page,
          }) => {
            await open(page, scene);
            const reading = (await readButtons(page, [])).find((each) => each.name === ordinary);
            expect(reading, `no “${ordinary}” on this scene`).toBeDefined();
            expect(reading?.ride).toBe(false);
            expect(reading?.minHeight).toBe(ORDINARY_TARGET_PIXELS);
            expect(reading?.minWidth).toBe(ORDINARY_TARGET_PIXELS);
            expect(reading?.box.height ?? 0).toBeGreaterThanOrEqual(ORDINARY_TARGET_PIXELS);
            expect(reading?.box.height ?? Infinity).toBeLessThan(RIDE_TIME_TARGET_PIXELS);
          });
        }
      });
    }

    /**
     * #710's review: the declared `min-width`. Every control on the list is
     * wider than 48 by its label alone — the narrowest, *Stop*, is about
     * 70 px — so the floor-stripped measurement above leaves every WIDTH where
     * it was and says nothing about `min-width: 3rem`. No listed control can
     * show it doing anything, so a specimen does: the real *Stop*, `Button`'s
     * own output with `size="ride"` under the real stylesheet, copied with NO
     * label, so its width is its padding and border and nothing a font
     * decides. It must be 48 wide as shipped and fall under 48 with its
     * `min-width` taken away.
     *
     * ⚠️ Not a one-glyph label, which the first version used: "×" measured
     * 45.8 px stripped on a Mac and 49.4 on the CI runner (run 36376010134),
     * because the two set that glyph in different fonts.
     */
    test('min-width does the work: an empty ride-time button is 48 wide only because of it', async ({
      page,
    }, testInfo) => {
      const scene = SCENES[1];
      if (scene === undefined) throw new Error('no mid-ride scene');
      await open(page, scene);
      const reading = await page.evaluate((rideClass) => {
        const source = [...document.querySelectorAll('button')].find(
          (each) =>
            (each.textContent ?? '').trim() === 'Stop' && each.classList.contains(rideClass),
        );
        if (source === undefined) throw new Error('no ride-time Stop to copy');
        const specimen = source.cloneNode(false) as HTMLButtonElement;
        document.body.append(specimen);
        const declared = Number.parseFloat(getComputedStyle(specimen).minWidth);
        const shipped = specimen.getBoundingClientRect().width;
        specimen.style.minWidth = '0px';
        const stripped = specimen.getBoundingClientRect().width;
        specimen.remove();
        return { className: specimen.className, declared, shipped, stripped };
      }, RIDE_CLASS);
      const note = `empty specimen (${reading.className}): ${reading.shipped.toFixed(1)} wide, ${reading.stripped.toFixed(1)} with min-width stripped`;
      testInfo.annotations.push({ type: 'ride-time min-width', description: note });
      console.log(`#669 ride-time min-width — ${viewport.name} — ${note}`);
      expect(reading.className).toContain(RIDE_CLASS);
      // The box first: it is what a thumb lands on, and what goes red first
      // when `min-width: 3rem` is deleted (`.oyl-button`'s 44 then holds it).
      expect(reading.shipped, `${note}: under the 48 px ride-time target`).toBeGreaterThanOrEqual(
        RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE,
      );
      expect(reading.declared).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS);
      expect(
        reading.stripped,
        'the specimen is 48 wide without its min-width, so it shows nothing about the floor',
      ).toBeLessThan(RIDE_TIME_TARGET_PIXELS);
    });

    /**
     * PR #2113's review: *Preview without a trainer*'s other controls. Its
     * button is on the list and measured above; the stepper's two buttons, the
     * power box and the four speed-ups are not buttons the list can name, and
     * get their 48 px from `theme.css` §`.oyl-chooser__preview` alone. Each is
     * found by its role in the tile and measured as shipped, and the counts are
     * held so a control the tile stops rendering is red rather than skipped.
     */
    test('Preview without a trainer: its stepper, power box and speed-ups are 48×48', async ({
      page,
    }, testInfo) => {
      const scene = SCENES.find((each) => each.query === '?picker=chooser');
      if (scene === undefined) throw new Error('no stage chooser scene');
      await open(page, scene);
      const readings = await page.evaluate(() => {
        const tile = document.querySelector('.oyl-chooser__preview');
        if (tile === null) throw new Error('no Preview without a trainer tile');
        const read = (kind: string, element: Element) => {
          const rect = element.getBoundingClientRect();
          return {
            kind,
            name: (element.textContent ?? '').trim() || element.getAttribute('aria-label') || kind,
            width: rect.width,
            height: rect.height,
          };
        };
        return [
          ...[...tile.querySelectorAll('.oyl-stepper__step')].map((each) => read('step', each)),
          ...[...tile.querySelectorAll('input[type=number]')].map((each) => read('power', each)),
          ...[...tile.querySelectorAll('.oyl-segmented__options > label')].map((each) =>
            read('speed-up', each),
          ),
        ];
      });
      const note = readings
        .map(
          (each) =>
            `${each.kind} “${each.name}” ${each.width.toFixed(1)}×${each.height.toFixed(1)}`,
        )
        .join(' · ');
      testInfo.annotations.push({ type: 'preview targets', description: note });
      console.log(`PR #2113 preview targets — ${viewport.name} — ${note}`);
      expect(readings.map((each) => each.kind)).toEqual([
        'step',
        'step',
        'power',
        'speed-up',
        'speed-up',
        'speed-up',
        'speed-up',
      ]);
      for (const each of readings) {
        expect(
          each.height,
          `${each.kind} “${each.name}” is ${each.height.toFixed(1)} px tall`,
        ).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE);
        expect(
          each.width,
          `${each.kind} “${each.name}” is ${each.width.toFixed(1)} px wide`,
        ).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE);
      }
    });

    test('the control — without the modifier, Set target falls under 48', async ({ page }) => {
      const scene = SCENES[1];
      if (scene === undefined) throw new Error('no mid-ride scene');
      await open(page, scene);
      await page.evaluate((rideClass) => {
        const target = [...document.querySelectorAll('button')].find(
          (each) => (each.textContent ?? '').trim() === 'Set target',
        );
        if (target === undefined) throw new Error('no Set target');
        target.classList.remove(rideClass);
      }, RIDE_CLASS);
      const reading = (await readButtons(page, [])).find((each) => each.name === 'Set target');
      expect(reading?.ride).toBe(false);
      expect(reading?.minHeight ?? Infinity).toBeLessThan(RIDE_TIME_TARGET_PIXELS);
      expect(reading?.box.height ?? Infinity).toBeLessThan(RIDE_TIME_TARGET_PIXELS);
    });
  });
}

/**
 * #4007 — *How you are riding*, the stage chooser's riding position, as the
 * game's own harness lays it out (`ride.html?picker=chooser`, the real chooser
 * before a ride). Its three labels are sentences, and in a row they fell
 * one-then-two on a 390 px phone, of different widths, the second row's
 * borders over the first's. It is a STACK since (`theme.css`
 * §`.oyl-segmented--stacked`): one option to a row, each the group's full
 * width, joined by one shared border, at every width from 320 px up.
 */
const POSITION_VIEWPORTS = [
  { name: '320×640', width: 320, height: 640 },
  { name: '390×844', width: 390, height: 844 },
  { name: '844×390', width: 844, height: 390 },
  { name: '800×1280', width: 800, height: 1280 },
  { name: '1280×800', width: 1280, height: 800 },
] as const;

for (const viewport of POSITION_VIEWPORTS) {
  test.describe(`#4007 — How you are riding at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('one full-width option to a row, joined by one border, none overlapping', async ({
      page,
    }) => {
      // The ride harness, which this shard opens already: the demo's shard
      // may not (`nightly-split.test.ts` §"#2376").
      const response = await page.goto('/ride.html?picker=chooser');
      expect(response?.status()).toBe(200);
      await page.waitForFunction(
        () => (window as unknown as { __oylRide?: { ready: boolean } }).__oylRide?.ready === true,
      );
      const advanced = page.locator('details[data-oyl-advanced="pre-ride"]');
      if ((await advanced.getAttribute('open')) === null) {
        await advanced.locator('> summary').click();
      }
      await expect(advanced).toHaveAttribute('open', '');
      const seen = await page.evaluate(() => {
        const fieldset = document.querySelector(
          'fieldset.oyl-segmented:has(input[name="oyl-riding-position"])',
        );
        if (fieldset === null) throw new Error('no riding position choice');
        const row = fieldset.getBoundingClientRect();
        return {
          row: { left: row.left, right: row.right },
          options: [...fieldset.querySelectorAll('.oyl-segmented__options > label')].map(
            (label) => {
              const box = label.getBoundingClientRect();
              return {
                label: (label.textContent ?? '').trim(),
                top: box.top,
                bottom: box.bottom,
                left: box.left,
                right: box.right,
                height: box.height,
                border: Number.parseFloat(getComputedStyle(label).borderTopWidth),
              };
            },
          ),
        };
      });
      expect(seen.options.map((option) => option.label)).toEqual([
        'Sitting up, hands on the tops',
        'On the hoods',
        'In the drops',
      ]);
      for (const option of seen.options) {
        expect(option.height, `${option.label}'s height`).toBeGreaterThanOrEqual(
          ORDINARY_TARGET_PIXELS,
        );
        // The group's full width, and inside the viewport.
        expect(Math.abs(option.left - seen.row.left), `${option.label}'s start`).toBeLessThan(1);
        expect(Math.abs(option.right - seen.row.right), `${option.label}'s end`).toBeLessThan(1);
        expect(option.left).toBeGreaterThanOrEqual(0);
        expect(option.right).toBeLessThanOrEqual(viewport.width);
      }
      // One to a row, each below the last by exactly the border they share:
      // never side by side, never one laid over the next.
      for (let index = 1; index < seen.options.length; index += 1) {
        const above = seen.options[index - 1];
        const below = seen.options[index];
        if (above === undefined || below === undefined) throw new Error('an option went missing');
        expect(Math.abs(below.top - (above.bottom - above.border)), below.label).toBeLessThan(0.5);
      }
    });
  });
}
