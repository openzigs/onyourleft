// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The HUD's one live region, fed by the announcer — #397.
 *
 * ⚠️ **Through the client's own composition**: `AppShell`, the component
 * `main.tsx` renders, at `#/game`, with the ports `main.tsx` hands it — not a
 * `HudPanel` handed a sentence, and not the announcer called directly. That
 * shape is what #278 found five defects in: a correct, tested unit wired to
 * nothing. The announcer's wiring is `GameView` reading the preference off
 * this device and calling `announce` in its frame loop, and a test that
 * skipped either would pass with the region silent in the shipped app.
 *
 * ⚠️ `check:wiring` is NOT sufficient evidence here and is not claimed: the
 * region's prop is REQUIRED (the compiler forces `GameView` to supply one), but
 * an empty string supplied for ever would satisfy the compiler and the gate.
 * The first case below is what goes red.
 *
 * What only a person can establish: that TalkBack in the Capacitor WebView
 * speaks what lands here, and that the throttle makes USABLE speech at ride
 * intensity. `docs/validation/0003` (#393), with empty tables.
 */

import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  expandWorkout,
  geographicPosition,
  routeProfile,
  seconds,
  thresholdShare,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import type { UnitSystem } from '@onyourleft/store';

import { AppShell } from '../../shell/AppShell';
import type { CapabilityProbe } from '../../support/bluetooth-support';
import { mount, queryAll, settle, type Mounted } from '../../testing/mount';
import type { GamePort, RidableRoute } from '../GameView';
import { auditAccessibility, formatViolations } from '../../a11y/audit';
import type { WorkoutHold } from '../../workout/hold-text';
import { workoutStripName, type WorkoutGraphInput } from '../../workout/workout-graph';
import type { GameRenderer } from '../port';
import { gameTrainerFrom, type GameTrainerPort, type GradientTrainer } from '../trainer-port';

import {
  ANNOUNCEMENTS_STORAGE_KEY,
  DEFAULT_ANNOUNCEMENTS,
  type AnnouncementPreference,
} from './announce-preference';
import { endRideAnswer } from '../end-ride-testing';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

/**
 * #739: every event kind `GameView` hands the announcer, in order, recorded on
 * the way through the REAL `announce`. The "never" climb row has two guards —
 * `GameView` building no climb event at all, and the core dropping one it is
 * handed — and the region staying silent cannot tell them apart. This can: it
 * reads what `GameView` OFFERED, before the core's own guard.
 */
const offered = vi.hoisted((): string[] => []);
vi.mock('./announce', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./announce')>();
  return {
    ...actual,
    announce: (...args: Parameters<typeof actual.announce>) => {
      for (const event of args[1].events ?? []) offered.push(event.kind);
      return actual.announce(...args);
    },
  };
});

function flatRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 400; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-flat', name: 'Flat', profile: routeProfile(points), attempts: 0 };
}

/**
 * 1 km flat, then 500 m at 6 %, then flat again — #399's climb, on a real
 * profile built through the domain's own three windows.
 */
function hillyRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 300; index += 1) {
    const climbed = Math.min(Math.max(index - 100, 0), 50) * 0.6;
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10 + climbed),
    });
  }
  return { id: 'route-hilly', name: 'Hilly', profile: routeProfile(points), attempts: 0 };
}

/** What the picker offers. Reset to the flat route before every case. */
let routes: RidableRoute[] = [flatRoute()];

const PORT: GamePort = {
  listRoutes: () => Promise.resolve(routes),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(230), live: true, paired: true },
    cadence: { value: 90, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

const RENDERER: GameRenderer = {
  // #475: never asked — no ride in this file chose the realistic world.
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: () => undefined,
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

/**
 * #3636: the ride screens' chunk (`shell/lazy/ride.ts`, which carries
 * `GameView`), loaded once, here, rather than by whichever case mounts the
 * shell first. In Vitest a chunk's first `import()` is a module transform,
 * and it was most of the first ride case's time: that case's mount took
 * 1.1 s of its 1.3 s on an idle machine, where every later mount takes under
 * 0.05 s. Under a loaded parallel run that one case ran out of its 5 s and
 * failed, and passed when its file ran alone. A hook's budget is the place
 * for a one-time load; no case's budget is raised.
 */
beforeAll(async () => {
  await import('../../shell/lazy/ride');
});

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  pending = [];
  nowMs = 1_000_000;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // The frame loop's clock: `AppShell` passes `GameView` no `now`, exactly as
  // in the shipped app, so the one it reads is `performance.now`.
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  localStorage.clear();
  routes = [flatRoute()];
  offered.length = 0;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Half a second of ride per frame. */
async function pump(frames: number): Promise<void> {
  for (let index = 0; index < frames; index += 1) {
    const next = pending.shift();
    if (next === undefined) return;
    nowMs += 500;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
  }
}

function button(words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(document.body, 'button').find((each) =>
    (each.textContent ?? '').startsWith(words),
  );
}

async function press(element: HTMLElement | undefined): Promise<void> {
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

async function startRide(trainer?: GameTrainerPort, units?: UnitSystem): Promise<void> {
  globalThis.location.hash = '#/game';
  mounted = await mount(
    <AppShell
      capabilities={NO_BLUETOOTH}
      {...(units === undefined ? {} : { units })}
      game={PORT}
      gameRenderer={() => Promise.resolve(RENDERER)}
      {...(trainer === undefined ? {} : { gameTrainer: trainer })}
    />,
  );
  await settle();
  await press(button('Ride '));
}

const region = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-oyl-announcer="hud"]');

/** Everything on the ride's stage that would speak by itself. */
const voicesOnTheStage = (): readonly Element[] => [
  ...document.querySelectorAll(
    '.oyl-game [role="status"], .oyl-game [role="alert"], .oyl-game [aria-live]',
  ),
];

function chooseAnnouncements(choice: Partial<AnnouncementPreference> = {}): void {
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true, powerEverySeconds: 15, ...choice }),
  );
}

/** Pump frames until the region says something matching, or give up. */
async function pumpUntil(pattern: RegExp, frames: number): Promise<string> {
  for (let frame = 0; frame < frames; frame += 1) {
    await pump(1);
    const text = region()?.textContent ?? '';
    if (pattern.test(text)) return text;
  }
  return region()?.textContent ?? '';
}

/** The HUD's rendered "To go" value, as a number. */
function renderedToGo(): number {
  const field = [...document.querySelectorAll('.oyl-hud__field')].find(
    (each) => each.querySelector('.oyl-hud__label')?.textContent === 'To go',
  );
  return Number(field?.querySelector('.oyl-hud__value')?.firstChild?.textContent);
}

describe('the HUD’s one live region — #397', () => {
  it('receives a sentence during a ride, through the client’s own composition', async () => {
    chooseAnnouncements();
    await startRide();
    expect(region()?.textContent, 'the region was populated at mount').toBe('');
    await pump(40);
    expect(region()?.textContent).toBe('Power 230 watts');
  });

  // ⚠️ **7 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice for
  // this case: under coverage on CI it took 1.3 s to 2.3 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36387309239 (the slower of the two
  // runners, a job over 1 000 s) — 45 % of that default. 7 s is about three times the slowest, so a
  // slow-down is red, and so is a case left waiting on something that never settles. A loop that
  // never yields is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('says nothing to a rider who has chosen nothing — OFF by default', async () => {
    await startRide();
    await pump(200);
    expect(region()?.textContent).toBe('');
  }, 7_000);

  it('is exactly ONE region in the HUD while no notice stands', async () => {
    chooseAnnouncements();
    await startRide();
    await pump(4);
    // ⚠️ PR #444's review scoped this to "no notice standing", because a road
    // notice and a gradient fault were #394's own live regions and the HUD
    // could carry three. Since #445 they are not, and the cases in §"#445"
    // below hold the count at ONE with each of them standing.
    expect(voicesOnTheStage()).toHaveLength(1);
  });

  it('is visually hidden by clip, never taken out of the accessibility tree', async () => {
    await startRide();
    const live = region();
    expect(live?.getAttribute('role')).toBe('status');
    expect(live?.className).toContain('oyl-visually-hidden');
    expect(live?.hasAttribute('hidden')).toBe(false);
    expect(live?.getAttribute('aria-hidden')).toBeNull();
    expect(live?.style.display).not.toBe('none');
  });

  it('does not carry the last ride’s sentence into the next', async () => {
    chooseAnnouncements();
    await startRide();
    await pump(40);
    expect(region()?.textContent).not.toBe('');

    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    await press(button('Ride '));
    expect(region()?.textContent).toBe('');
  });

  it('keeps the 3D world aria-hidden — everything it shows is in the HUD as text', async () => {
    await startRide();
    expect(document.querySelector('canvas.oyl-game__world')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });
});

describe('the road ahead, through the same region — #399', () => {
  it('says a climb is coming, from the ride the rider is on', async () => {
    routes = [hillyRoute()];
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 250,
    });
    await startRide();
    const said = await pumpUntil(/^Climb/, 400);
    expect(said).toMatch(/^Climb in 250 metres, [5-7] percent$/);
    // #739's control for the case below: a chosen lead is OFFERED, so a
    // recording that saw nothing there would not be evidence of anything.
    expect(offered).toContain('climb-ahead');
  });

  it('says it at the nearest imperial step to an imperial rider — #1440', async () => {
    routes = [hillyRoute()];
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 250,
    });
    await startRide(undefined, 'imperial');
    const said = await pumpUntil(/^Climb/, 400);
    // 250 m stored is 1000 ft for an imperial rider, not 820.
    expect(said).toMatch(/^Climb in 1000 feet, [5-7] percent$/);
  });

  it('says a climb at the 0.5 mi step in miles, not 2640 feet — #1440’s review', async () => {
    routes = [hillyRoute()];
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 1000,
    });
    await startRide(undefined, 'imperial');
    const said = await pumpUntil(/^Climb/, 400);
    // 1000 m stored is the 0.5 mi step for an imperial rider; the climb is
    // 1 km into the route, so it is first seen 0.5 mi ahead.
    expect(said).toMatch(/^Climb in 0\.5 miles, [5-7] percent$/);
  });

  // ⚠️ **14 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice
  // for this case: under coverage on CI it took 2.1 s to 4.4 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36371441351 (the slower of the two
  // runners, a job over 1 000 s) — 87 % of that default. 14 s is about three times the slowest, so
  // a slow-down is red, and so is a case left waiting on something that never settles. A loop that
  // never yields is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('says nothing about a climb when that row is never', async () => {
    routes = [hillyRoute()];
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 'never',
    });
    await startRide();
    await pump(400);
    expect(region()?.textContent).toBe('');
    // #739: and `GameView` never built the event for the core to drop. The
    // region's silence alone holds while EITHER guard stands; this goes red
    // when `GameView`'s own is deleted and the core's is kept, and
    // `announce.test.ts` §"drops a climb it is handed" the other way round.
    expect(offered).not.toContain('climb-ahead');
  }, 14_000);

  it('says the distance to go the HUD is showing, on the rider’s tick', async () => {
    chooseAnnouncements({ powerEverySeconds: 'never', distanceEvery: 0.5 });
    await startRide();
    const said = await pumpUntil(/to go$/, 400);
    const mark = Number(/^([\d.]+) kilometres to go$/.exec(said)?.[1]);
    // The screen, read at the moment it was said: the mark just crossed, so
    // the rendered countdown is under it and not a whole tick under it. Read
    // off the HUD rather than restated, so the two cannot drift apart.
    const shown = renderedToGo();
    expect(Number.isFinite(mark), `nothing was said: "${said}"`).toBe(true);
    expect(shown).toBeLessThanOrEqual(mark);
    expect(shown).toBeGreaterThan(mark - 0.5);
  });
});

/**
 * A trainer port built the way `main.tsx` builds one — through the real
 * `gameTrainerFrom` — whose every gradient write is refused.
 */
function trainerPort(hasControl: boolean): GameTrainerPort {
  const control: GradientTrainer = {
    setSimulationParameters: () => Promise.reject(new Error('Control Not Permitted')),
    letGo: () => Promise.resolve({ kind: 'stopped' as const }),
  };
  const snapshot = { paired: true, controllable: true, canSimulate: true, hasControl };
  return {
    readTrainer: () => gameTrainerFrom(snapshot, control, false),
    // #503: asked when the rider presses Ride, and grants nothing.
    askForControlOnRide: () => Promise.resolve(),
    workoutRescue: () => undefined,
    recordingMayStop: () => false,
    gameRideEnded: () => undefined,
    rideMovingSeconds: () => undefined,
    watchRide: () => () => undefined,
  };
}

describe('the trainer’s sentences go through the same ONE region — #445', () => {
  it('says the road notice once, on the ride’s first frames, and SHOWS it without a region of its own', async () => {
    // Announcements left OFF — the default. The notice was #394's status
    // message, spoken to everyone, and moving it must not put it behind a
    // switch (`announce.ts` §ALWAYS_SPOKEN).
    await startRide(trainerPort(false));
    await pump(2);
    expect(region()?.textContent).toMatch(/^The road is not reaching your trainer: /);
    expect(document.body.textContent).toContain('The road is not reaching your trainer');
    expect(voicesOnTheStage()).toHaveLength(1);
  });

  it('says a refused gradient write once, keeps showing it, and stays ONE region', async () => {
    await startRide(trainerPort(true));
    const said = await pumpUntil(/^Trainer: /, 40);
    expect(said).toMatch(/^Trainer: /);
    const shown = [...document.querySelectorAll('.oyl-hud .oyl-status')].find((each) =>
      (each.textContent ?? '').includes('Trainer:'),
    );
    expect(shown, 'a sighted rider can no longer see the fault').toBeDefined();
    expect(shown?.getAttribute('role'), 'the fault speaks for itself as well').toBeNull();
    expect(voicesOnTheStage()).toHaveLength(1);
  });

  it('does not let a power reading take the window the fault needs', async () => {
    // Power every 15 s, and the ride long enough for several: the fault is
    // rank 1 and is what the region says the frame it becomes known, whatever
    // the cadence had lined up.
    chooseAnnouncements({ powerEverySeconds: 15, distanceEvery: 'never' });
    await startRide(trainerPort(true));
    const said = await pumpUntil(/^Trainer: /, 40);
    expect(said).toMatch(/^Trainer: /);
  });
});

describe('the heart-rate hold, through the game — #1240', () => {
  let hold: WorkoutHold | undefined;

  /** A trainer a running workout owns, whose hold the test changes between frames. */
  function holdingPort(): GameTrainerPort {
    return {
      ...trainerPort(true),
      readTrainer: () =>
        gameTrainerFrom(
          { paired: true, controllable: true, canSimulate: true, hasControl: true },
          {
            setSimulationParameters: () => Promise.resolve(),
            letGo: () => Promise.resolve({ kind: 'stopped' as const }),
          } satisfies GradientTrainer,
          true,
        ),
      workoutHold: () => hold,
    };
  }

  const range = { low: beatsPerMinute(130), high: beatsPerMinute(140) };

  beforeEach(() => {
    hold = { reason: 'settling', range, target: 100 };
  });

  it('shows the hold on the HUD’s trainer line, and the line follows the target', async () => {
    await startRide(holdingPort());
    await pump(2);
    expect(document.body.textContent).toContain('Hold 130–140 bpm: 100 W');
    hold = { reason: 'raised', range, target: 115 };
    await pump(2);
    expect(document.body.textContent).toContain('Hold 130–140 bpm: 115 W');
    expect(document.body.textContent).not.toContain('Hold 130–140 bpm: 100 W');
    hold = undefined;
    await pump(2);
    expect(document.body.textContent).not.toContain('Hold 130–140 bpm');
  });

  it('draws the running workout on the HUD where the route plan is, from the port — #1307', async () => {
    const workout: WorkoutGraphInput = {
      elapsedSeconds: 450,
      timeline: expandWorkout({
        name: 'Hold',
        blocks: [{ kind: 'steady', seconds: seconds(1800), target: thresholdShare(0.4) }],
      }),
      holdingWatts: 100,
      thresholdWatts: 250,
      trace: [{ at: 450, target: 100, power: 104, heartRate: 128, range: { low: 130, high: 140 } }],
    };
    let running: WorkoutGraphInput | undefined = workout;
    await startRide({ ...holdingPort(), runningWorkout: () => running });
    await pump(2);
    const strip = document.querySelector('.oyl-hud__route [data-oyl-workout-graph="hud"]');
    expect(strip?.getAttribute('aria-label')).toBe(workoutStripName(workout));
    expect(strip?.getAttribute('aria-label')).toContain(
      'Heart rate: 128 bpm, with a chosen range of 130–140 bpm.',
    );
    expect(strip?.querySelector('.oyl-workout-strip__range')).not.toBeNull();
    // #3662: the target the hold set, as a reading, and the line names the next block.
    expect(strip?.querySelector('dd')?.textContent).toBe('100 W');
    expect(strip?.querySelector('p')?.textContent).toBe('Last block');
    expect(document.querySelector('[data-testid="oyl-hud-plan-here"]')).toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');

    // The workout ends: the route plan has its place back.
    running = undefined;
    await pump(2);
    expect(document.querySelector('[data-oyl-workout-graph]')).toBeNull();
    expect(document.querySelector('[data-testid="oyl-hud-plan-here"]')).not.toBeNull();
  });

  it('says a CHANGED sentence through the one region with announcements on, and never the first one', async () => {
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 'never',
    });
    await startRide(holdingPort());
    await pump(6);
    expect(region()?.textContent).not.toContain('Heart-rate hold');
    expect(offered).not.toContain('hold-changed');

    hold = { reason: 'raised', range, target: 115 };
    const said = await pumpUntil(/Heart-rate hold/, 10);
    expect(said).toBe(
      'Heart-rate hold: Target raised to bring your heart rate into the range you chose.',
    );
    expect(offered).toContain('hold-changed');
  });

  it('says nothing about the hold with announcements off', async () => {
    await startRide(holdingPort());
    await pump(4);
    hold = { reason: 'raised', range, target: 115 };
    await pump(10);
    expect(region()?.textContent).not.toContain('Heart-rate hold');
  });
});

describe('a re-plan during the ride, through the game — #1244', () => {
  const SENTENCE = 'Next block shortened by 2 minutes, to fit the duration you chose.';
  let change: { waiting: { revision: number; sentence: string }; quiet: boolean } | undefined;
  let discarded: number | undefined;
  let kept: number;

  /** A trainer a running workout owns, whose waiting re-plan the test changes between frames. */
  function replanPort(): GameTrainerPort {
    return {
      ...trainerPort(true),
      readTrainer: () =>
        gameTrainerFrom(
          { paired: true, controllable: true, canSimulate: true, hasControl: true },
          {
            setSimulationParameters: () => Promise.resolve(),
            letGo: () => Promise.resolve({ kind: 'stopped' as const }),
          } satisfies GradientTrainer,
          true,
        ),
      workoutPlanChange: () => change,
      workoutPlanDiscarded: () => discarded,
      keepThePlan: () => {
        kept += 1;
        // As the controller does: the move is dropped, and nothing waits.
        change = undefined;
      },
    };
  }

  const keepButton = (): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(document, '.oyl-hud__actions button').find(
      (each) => each.textContent === 'Keep the plan',
    );

  const quietRide = (): void => {
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 'never',
    });
  };

  beforeEach(() => {
    change = undefined;
    discarded = undefined;
    kept = 0;
  });

  it('puts Keep the plan on the HUD only while a move waits, and the press reaches the port', async () => {
    quietRide();
    await startRide(replanPort());
    await pump(4);
    expect(keepButton()).toBeUndefined();

    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    await pumpUntil(/Plan change/, 10);
    await settle();
    const button = keepButton();
    expect(button).toBeDefined();
    expect(formatViolations(auditAccessibility(document))).toBe('');

    await act(async () => {
      button?.click();
      await Promise.resolve();
    });
    expect(kept).toBe(1);
    await pump(4);
    await settle();
    // Nothing waits any more, so there is nothing to keep the plan from.
    expect(keepButton()).toBeUndefined();
  });

  it('offers it while the sentence is being held above threshold power: the control does not wait to be said', async () => {
    quietRide();
    await startRide(replanPort());
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: true };
    await pump(6);
    await settle();
    expect(offered).not.toContain('plan-changed');
    expect(keepButton()).toBeDefined();
  });

  it('says once that a pause or a lost trainer discarded the waiting move', async () => {
    quietRide();
    await startRide(replanPort());
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    await pumpUntil(/Plan change/, 10);
    change = undefined;
    discarded = 1;
    expect(await pumpUntil(/dropped/, 20)).toBe(
      'Plan change: That change was dropped because the ride paused or lost the trainer, so the plan stays as it was.',
    );
    await pump(20);
    expect(offered.filter((kind) => kind === 'plan-changed')).toHaveLength(2);
  });

  it('takes away in silence a move that was held above threshold power and never said', async () => {
    quietRide();
    await startRide(replanPort());
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: true };
    await pump(6);
    change = undefined;
    discarded = 1;
    await pump(20);
    // Nothing was announced, so nothing is said to have been dropped.
    expect(offered).not.toContain('plan-changed');
    expect(region()?.textContent).not.toContain('dropped');
  });

  it('does not say a discard that already stood when the ride began', async () => {
    quietRide();
    discarded = 4;
    await startRide(replanPort());
    await pump(10);
    expect(offered).not.toContain('plan-changed');
  });

  it('says an accepted move through the one region, once, with announcements on', async () => {
    quietRide();
    await startRide(replanPort());
    await pump(4);
    expect(offered).not.toContain('plan-changed');

    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    expect(await pumpUntil(/Plan change/, 10)).toBe(`Plan change: ${SENTENCE}`);
    await pump(10);
    expect(offered.filter((kind) => kind === 'plan-changed')).toHaveLength(1);
  });

  it('holds it while the workout is above threshold power, and says it after', async () => {
    quietRide();
    await startRide(replanPort());
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: true };
    await pump(10);
    expect(offered).not.toContain('plan-changed');
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    expect(await pumpUntil(/Plan change/, 10)).toBe(`Plan change: ${SENTENCE}`);
  });

  it('does not say a move that was already waiting when the ride began', async () => {
    quietRide();
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    await startRide(replanPort());
    await pump(10);
    expect(offered).not.toContain('plan-changed');
    // A second move is said.
    change = { waiting: { revision: 2, sentence: SENTENCE }, quiet: false };
    expect(await pumpUntil(/Plan change/, 10)).toBe(`Plan change: ${SENTENCE}`);
  });

  it('says nothing about it with announcements off', async () => {
    await startRide(replanPort());
    await pump(4);
    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    await pump(10);
    expect(region()?.textContent).not.toContain('Plan change');
  });

  it('shows the waiting move’s sentence beside Keep the plan with announcements off, and no voice says it — #1324', async () => {
    const shown = (): string | null | undefined =>
      document.querySelector('.oyl-hud__actions .oyl-hud__plan-change')?.textContent;
    await startRide(replanPort());
    await pump(4);
    expect(shown()).toBeUndefined();

    change = { waiting: { revision: 1, sentence: SENTENCE }, quiet: false };
    await pump(4);
    await settle();
    expect(shown()).toBe(SENTENCE);
    expect(keepButton()).toBeDefined();
    // Neither the HUD's region nor any other voice on the stage holds it.
    expect(region()?.textContent).not.toContain(SENTENCE);
    expect(voicesOnTheStage().filter((each) => each.textContent?.includes(SENTENCE))).toEqual([]);

    await press(keepButton());
    await pump(4);
    await settle();
    expect(shown()).toBeUndefined();
  });
});

describe('Switch re-plans off, in the game — #1329', () => {
  let on: boolean;
  let switched: number;

  /** A trainer a running workout owns, with re-plans on until the rider switches them off. */
  function replansPort(): GameTrainerPort {
    return {
      ...trainerPort(true),
      readTrainer: () =>
        gameTrainerFrom(
          { paired: true, controllable: true, canSimulate: true, hasControl: true },
          {
            setSimulationParameters: () => Promise.resolve(),
            letGo: () => Promise.resolve({ kind: 'stopped' as const }),
          } satisfies GradientTrainer,
          true,
        ),
      workoutReplansOn: () => on,
      switchReplansOff: () => {
        switched += 1;
        // As the controller does: off for the rest of the workout.
        on = false;
      },
    };
  }

  const offButton = (): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(document, '.oyl-hud__actions button').find(
      (each) => each.textContent === 'Switch re-plans off',
    );

  beforeEach(() => {
    on = true;
    switched = 0;
  });

  it('is on the HUD while re-plans are on, reaches the controller, goes, and the region says so once', async () => {
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 'never',
    });
    await startRide(replansPort());
    await pump(4);
    await settle();
    const button = offButton();
    expect(button).toBeDefined();
    expect(formatViolations(auditAccessibility(document))).toBe('');

    await press(button);
    expect(switched).toBe(1);
    expect(await pumpUntil(/Re-plans are off/, 10)).toBe(
      'Plan change: Re-plans are off for the rest of this workout. Nothing more is sent, and the plan stays as it is.',
    );
    // Owed until said, and never offered again once it has been.
    const offeredWhenSaid = offered.filter((kind) => kind === 'plan-changed').length;
    await pump(20);
    await settle();
    expect(offered.filter((kind) => kind === 'plan-changed')).toHaveLength(offeredWhenSaid);
    expect(offButton()).toBeUndefined();
  });

  it('is not on the HUD while re-plans are off', async () => {
    on = false;
    await startRide(replansPort());
    await pump(4);
    await settle();
    expect(offButton()).toBeUndefined();
  });

  it('says nothing about it with announcements off: the control going is the answer', async () => {
    await startRide(replansPort());
    await pump(4);
    await settle();
    await press(offButton());
    expect(switched).toBe(1);
    await pump(10);
    await settle();
    expect(region()?.textContent).not.toContain('Re-plans are off');
    expect(offButton()).toBeUndefined();
  });
});

/**
 * #2593: the climb callout through the real game. Its sentence is live only
 * where this region does not say climbs, so a rider never hears the climb
 * twice — `GameView` hands the HUD `climbsSpoken` of the preference it read
 * as the ride began, and a HUD that was never told stays silent (the demo's).
 */
describe('the climb callout, beside the same region — #2593', () => {
  const callout = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('[data-testid="oyl-hud-climb-callout"]');

  /** Pump frames until the callout stands, or give up. */
  async function pumpUntilCallout(frames: number): Promise<HTMLElement | null> {
    for (let frame = 0; frame < frames && callout() === null; frame += 1) await pump(1);
    return callout();
  }

  it('announces the climb itself, once, to a rider whose region says no climbs', async () => {
    routes = [hillyRoute()];
    await startRide();
    const shown = await pumpUntilCallout(400);
    expect(shown?.querySelector('.oyl-hud__climb-callout-text')?.textContent).toMatch(
      /^Climb in \d+0 m · [5-7] % avg · 0\.5 km$/,
    );
    const sentence = shown?.querySelector('[role="status"]');
    expect(sentence?.textContent).toMatch(/^Climb in \d+0 metres: [5-7] per cent average/);
    // The region itself said nothing: announcements are off.
    expect(region()?.textContent).toBe('');
    expect(offered).not.toContain('climb-ahead');
  });

  it('is shown and NOT announced where the region says the climb', async () => {
    routes = [hillyRoute()];
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 250,
    });
    await startRide();
    const shown = await pumpUntilCallout(400);
    expect(shown).not.toBeNull();
    expect(shown?.querySelector('[role="status"], [aria-live]')).toBeNull();
    // The region says it, once, as #399 has it.
    expect(await pumpUntil(/^Climb/, 200)).toMatch(/^Climb in 250 metres, [5-7] percent$/);
    expect(voicesOnTheStage()).toHaveLength(1);
  });

  it('is announced by itself where announcements are on and the climb row is never', async () => {
    routes = [hillyRoute()];
    chooseAnnouncements({
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      climbLeadMetres: 'never',
    });
    await startRide();
    const shown = await pumpUntilCallout(400);
    expect(shown?.querySelector('[role="status"]')?.textContent).toMatch(/^Climb in /);
  });
});
