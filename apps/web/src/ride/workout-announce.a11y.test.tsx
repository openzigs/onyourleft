// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The workout messages a rider who cannot see the screen must hear — #394.
 *
 * ⚠️ **A safety question under CLAUDE.md §6**, not only a usability one: a
 * rider who cannot see that a workout fault has stopped the targets, or that
 * the block under their legs has just changed, is pedalling against a machine
 * they have no picture of.
 *
 * What these assertions can and cannot establish, stated rather than implied:
 *
 * | claim | here (jsdom) | browser gate | only a person with a screen reader |
 * |---|---|---|---|
 * | the message is a live region, with the right text | ✅ | | |
 * | the change is announced once, and not on first render | ✅ | | |
 * | the region is not hidden by CSS (a hidden one is silent) | ❌ no stylesheet | ✅ #401 | |
 * | TalkBack in the Capacitor WebView actually speaks it | | ❌ | ✅ `docs/validation/0003` (#393) |
 *
 * Each `live` has its own assertion, because one test covering two messages
 * passes while one of them regresses.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  expandWorkout,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { athleteId as toAthleteId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { workoutStub } from '../workouts/testing';
import { mount, settle, type Mounted } from '../testing/mount';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { WorkoutPanel } from './WorkoutPanel';

const ATHLETE = toAthleteId('athlete-a');
const blocks: readonly WorkoutBlock[] = [
  { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
];
const record: WorkoutRecord = {
  id: workoutId('w1'),
  createdBy: ATHLETE,
  name: 'Sweet spot',
  workout: { name: 'Sweet spot', blocks },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

const trainer: TrainerSnapshot = {
  paired: true,
  controllable: true,
  controlChoice: { kind: 'none' },
  canSetPower: true,
  canSimulate: false,
  powerRange: undefined,
  hasControl: true,
  target: { kind: 'none' },
  requested: undefined,
  lost: undefined,
  refusal: undefined,
  releaseFault: undefined,
  easedOffTo: undefined,
  ergRescue: undefined,
  ergHeld: undefined,
};

const running = (overrides: Partial<RideWorkoutSnapshot> = {}): RideWorkoutSnapshot => ({
  name: 'Sweet spot',
  status: 'running',
  elapsedSeconds: 120,
  totalSeconds: 600,
  holdingWatts: 150,
  nowRiding: '10 min at 60%',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout({ name: 'Sweet spot', blocks }),
  ...overrides,
});

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function panel(
  workout: RideWorkoutSnapshot | undefined,
  failingLibrary = false,
  clock?: () => number,
) {
  const port = workoutStub(ATHLETE, [record]);
  if (failingLibrary) port.failNextList();
  return (
    <WorkoutPanel
      trainer={trainer}
      workout={workout}
      port={port}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
      announcerClock={clock}
    />
  );
}

const announcer = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-oyl-announcer="ride"]');

describe('a workout fault is announced when it appears — through the one region since #445', () => {
  it('is said in the ride region when it APPEARS, and stays visible without a live region of its own', async () => {
    mounted = await mount(panel(running()));
    await settle();
    expect(announcer()?.textContent).toBe('');

    await mounted.rerender(panel(running({ fault: 'The trainer refused that target.' })));
    await settle();
    expect(announcer()?.textContent).toBe('Heads up: The trainer refused that target.');
    // A sighted rider still reads it — only its announcement moved (#445).
    const shown = [...document.querySelectorAll('.oyl-status')].find((element) =>
      (element.textContent ?? '').includes('The trainer refused that target.'),
    );
    expect(shown, 'the fault is no longer on the screen').toBeDefined();
    expect(shown?.getAttribute('role'), 'the fault is a second voice').toBeNull();
  });

  it('is not said again for a fault that was already standing when the panel appeared', async () => {
    mounted = await mount(panel(running({ fault: 'The trainer refused that target.' })));
    await settle();
    expect(announcer()?.textContent).toBe('');
  });
});

describe('a library that could not be read is announced when it appears', () => {
  it('is a live region carrying the failure', async () => {
    mounted = await mount(panel(undefined, true));
    await settle();
    const fault = [...document.querySelectorAll('[role="status"]')].find((element) =>
      (element.textContent ?? '').includes('could not be read'),
    );
    expect(fault, 'the library failure is not in a live region').toBeDefined();
  });
});

describe('the block being ridden is announced when it CHANGES — not when it first renders', () => {
  it('says nothing for a workout already in progress, then exactly the new block once', async () => {
    mounted = await mount(panel(running()));
    await settle();
    // ⚠️ The half that fails if this is wired to PRESENCE: a region populated
    // at mount reads the block out the moment the panel appears.
    expect(announcer()?.textContent).toBe('');

    await mounted.rerender(panel(running({ elapsedSeconds: 121 })));
    await settle();
    expect(announcer()?.textContent, 'a tick with the same block announced').toBe('');

    await mounted.rerender(panel(running({ elapsedSeconds: 600, nowRiding: '5 min at 95%' })));
    await settle();
    expect(announcer()?.textContent).toBe('Now: 5 min at 95%');
  });

  it('is visually hidden by clip, never removed from the accessibility tree', async () => {
    mounted = await mount(panel(running()));
    await settle();
    const region = announcer();
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.className).toContain('oyl-visually-hidden');
    expect(region?.hasAttribute('hidden')).toBe(false);
    expect(region?.getAttribute('aria-hidden')).toBeNull();
    expect(region?.style.display).not.toBe('none');
  });
});

describe('a workout ridden to its end is said once — #3669', () => {
  it('"Workout complete.", once, however many snapshots say it is finished', async () => {
    // Ten seconds between renders: the 3 s window is open for each of them,
    // so a sentence offered again would be said again.
    let now = 0;
    const clock = (): number => now;
    const finished = running({ status: 'finished', elapsedSeconds: 600, nowRiding: undefined });
    mounted = await mount(panel(running({ elapsedSeconds: 599 }), false, clock));
    await settle();
    /** Every sentence said: the region draws each as a new node. */
    const said = new Set<Node>();
    for (let render = 0; render < 5; render += 1) {
      now += 10;
      // A moment later on the workout's clock, so each render is a change the
      // announcer looks at.
      await mounted.rerender(
        panel({ ...finished, elapsedSeconds: 599.5 + render / 10 }, false, clock),
      );
      await settle();
      expect(announcer()?.textContent).toBe('Workout complete.');
      for (const node of announcer()?.childNodes ?? []) said.add(node);
    }
    expect(said.size).toBe(1);
  });

  it('is not said on a screen that opens on a workout already finished', async () => {
    mounted = await mount(panel(running({ status: 'finished', elapsedSeconds: 600 })));
    await settle();
    expect(announcer()?.textContent).toBe('');
  });

  // The announcer's half only. That the controller goes straight from running to
  // none, never by `finished`, is `threshold-end.store.test.tsx` §"#3669".
  it('is not said when the rider ends the workout, which unloads it', async () => {
    mounted = await mount(panel(running()));
    await settle();
    await mounted.rerender(panel(undefined));
    await settle();
    expect(announcer()?.textContent).toBe('');
  });
});

describe('no message depends on interrupting another — #394, #445', () => {
  it('is ONE status region while riding, with a fault standing, and no alert', async () => {
    mounted = await mount(panel(running({ fault: 'The trainer refused that target.' })));
    await settle();
    await mounted.rerender(
      panel(running({ nowRiding: '5 min at 95%', fault: 'The trainer refused that target.' })),
    );
    await settle();
    // TalkBack ignores politeness, so nothing here may lean on `alert`.
    expect(document.querySelectorAll('[role="alert"], [aria-live="assertive"]')).toHaveLength(0);
    // ⚠️ #445: this used to assert the ORDER of two regions — the block, then
    // the fault — because there were two. There is one, and the order is the
    // announcer's rather than the document's.
    const regions = document.querySelectorAll('[role="status"], [aria-live]');
    expect(regions).toHaveLength(1);
    expect(regions[0]?.textContent).toBe('Now: 5 min at 95%');
  });
});

describe('no production path pre-empts with an alert — #394', () => {
  /**
   * Source scan. `role="alert"` is in this client twice, both #255's: a
   * refusal the pacer and the wind forms raise against the field that caused
   * it, associated by `aria-describedby`. Neither is a ride-state message and
   * neither is there to interrupt one. A THIRD is a decision, and this is
   * where it is seen.
   *
   * The third is #959's, which asked for it by name: `design/ConfirmDialog.tsx`
   * says inside an open modal that a confirmed action FAILED (a ride that was
   * not deleted). It is not a ride-state message either — the dialog is never
   * on a ride-time screen (its header says so) — and while it is open the page
   * behind is inert, so there is nothing else for it to interrupt.
   *
   * The fourth is #331's, and the same shape as #255's: a refusal on the
   * picker, raised by the rider's own press on *Ride* when no other rider's
   * ghost came, associated with the switch that caused it. The ride did not
   * start, so there is no ride-state message for it to interrupt.
   *
   * The fifth is PR #2113's, #255's shape again: *Preview without a trainer*
   * refusing a power it cannot ride, associated with its box and its button,
   * on the picker before any ride.
   *
   * The sixth is #3303's, #255's shape once more: the group ride's setup
   * refusing an average speed the group cannot make on the chosen route (ADR
   * 0101 D-2.2), associated with its speed box and with *Ride*, on the picker
   * before any ride.
   *
   * The seventh is #3684's, #255's shape again: Find your threshold's *Before
   * you start* refusing a typed starting point out of bounds, associated with
   * its number box and with the primary it holds back, on a screen that is
   * never shown during a ride.
   *
   * The eighth is #4008's, #331's shape: a press of *Preview without a
   * trainer* that handed the picker back without riding — the route gone, or
   * its start refused — said beside that button, which it describes, on the
   * picker before any ride. The ride did not start, so there is no ride-state
   * message for it to interrupt.
   */
  const SOURCE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
  const sources = (directory: string): string[] =>
    readdirSync(directory).flatMap((name) => {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  it('has exactly the two form refusals #255 placed, #959’s failed confirmation, #331’s refusal, the preview’s two refusals, the group ride’s refusal, the starting point’s refusal, and nothing assertive', () => {
    const found: string[] = [];
    for (const file of sources(SOURCE_ROOT)) {
      const text = readFileSync(file, 'utf8');
      // As an attribute (after whitespace) — a comment quoting it in backticks
      // is prose, and `GameView.tsx` has one.
      const alerts = text.match(/\srole="alert"/g)?.length ?? 0;
      for (let index = 0; index < alerts; index += 1) found.push(relative(SOURCE_ROOT, file));
      expect(text, `${relative(SOURCE_ROOT, file)} sets aria-live="assertive"`).not.toMatch(
        /aria-live=["']assertive/,
      );
    }
    // #940 moved both, with the picker, into the chooser's own module.
    expect(found.sort()).toEqual([
      'design/ConfirmDialog.tsx',
      'game/StageChooser.tsx',
      'game/StageChooser.tsx',
      'game/StageChooser.tsx',
      'game/StageChooser.tsx',
      'game/StageChooser.tsx',
      'game/StageChooser.tsx',
      'views/find-threshold/BeforeYouStart.tsx',
    ]);
  });
});
