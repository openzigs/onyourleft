// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The running workout's graph and the accessibility audit — #1307: on the
 * Ride screen's workout panel and on the game's HUD, with and without a
 * heart-rate hold, the page audits clean, the image has a name, and the
 * sentences that were there before it are still there.
 *
 * ⚠️ Contrast is not measured here — jsdom resolves no custom property. Each
 * mark's token is a declared pair against the well it is drawn on
 * (`WorkoutGraph.tsx` §WORKOUT_GRAPH_PAINTS, held to `theme.css` by
 * `WorkoutGraph.test.tsx`), and `contrast.a11y.test.ts` walks the pairs.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  type RoutePoint,
} from '@onyourleft/domain';
import { athleteId } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { AA_LARGE_TEXT_OR_NON_TEXT, contrastRatio } from '../design/contrast';
import { BAND_TOKENS, CONTRAST_REQUIREMENTS, paletteColours, THEMES } from '../design/tokens';
import { HudPanel } from '../game/hud/HudPanel';
import { atStartLine } from '../game/simulation';
import type { RideWorkoutSnapshot } from '../ride/controller';
import { ridingSnapshot, stubRideController } from '../ride/testing';
import { RideView } from '../views/RideView';
import { mount, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

import { HOLD_LABEL, holdSentence, type WorkoutHold } from './hold-text';
import {
  workoutGraphText,
  workoutStripName,
  type WorkoutGraphInput,
  type WorkoutTraceSample,
} from './workout-graph';
import { WORKOUT_GRAPH_PAINTS, WORKOUT_STRIP_PAINTS } from './WorkoutGraph';

const ATHLETE = athleteId('athlete-a');

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const RANGE = { low: beatsPerMinute(130), high: beatsPerMinute(140) };
const HOLD: WorkoutHold = { reason: 'lowered', range: RANGE, target: 140 };

const samples = (held: boolean): readonly WorkoutTraceSample[] =>
  [296, 297, 298, 299, 300].map((at) => ({
    at,
    target: held ? 150 - (at - 296) * 2 : 150,
    power: 148,
    heartRate: held ? 138 + (at - 296) : undefined,
    range: held ? RANGE : undefined,
  }));

const workout = (held: boolean): RideWorkoutSnapshot => ({
  name: 'Sweet spot',
  status: 'running',
  elapsedSeconds: 300,
  totalSeconds: 1200,
  holdingWatts: held ? 142 : 150,
  nowRiding: '10 min at 60%',
  fault: undefined,
  rescue: undefined,
  hold: held ? HOLD : undefined,
  thresholdWatts: 250,
  trace: samples(held),
  timeline: expandWorkout({
    name: 'Sweet spot',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'free-ride', seconds: seconds(120) },
      { kind: 'ramp', seconds: seconds(480), from: thresholdShare(0.5), to: thresholdShare(1.1) },
    ],
  }),
});

/**
 * The Ride screen itself, since the graph is its own group there (#1307's
 * third pass) and not the workout panel's: what is audited is the page a
 * rider has, with the graph where the document puts it.
 */
const panel = (snapshot: RideWorkoutSnapshot): React.ReactElement => {
  const stub = stubRideController(ridingSnapshot());
  stub.set({ workout: snapshot });
  return (
    <main>
      <h1>Ride</h1>
      <RideView controller={stub.controller} workouts={workoutStub(ATHLETE, [])} />
    </main>
  );
};

function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 60; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index <= 30 ? index : 60 - index),
    });
  }
  return routeProfile(points);
}

const hud = (snapshot: RideWorkoutSnapshot): React.ReactElement => {
  const profile = route();
  return (
    <main>
      <h1>Ride</h1>
      <HudPanel
        profile={profile}
        state={atStartLine(profile)}
        cadence={{ value: 88, live: true }}
        heartRate={{ value: 150, live: true }}
        onPause={() => undefined}
        onEnd={() => undefined}
        paused={false}
        announcement=""
        workout={snapshot}
      />
    </main>
  );
};

const images = (): readonly Element[] => [...document.querySelectorAll('[role="img"]')];

describe.each([
  ['with no hold', false],
  ['in a heart-rate hold', true],
] as const)('the workout graph on the Ride screen, %s — #1307', (_, held) => {
  it('audits clean', async () => {
    mounted = await mount(panel(workout(held)));
    await settle();
    expect(document.querySelector('[data-oyl-workout-graph="panel"]')).not.toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('is an image named by what it shows, and is not a tab stop', async () => {
    mounted = await mount(panel(workout(held)));
    await settle();
    const graph = document.querySelector('[data-oyl-workout-graph="panel"] [role="img"]');
    expect(graph).not.toBeNull();
    expect(graph?.getAttribute('aria-label')).toBe(workoutGraphText(workout(held)));
    expect(graph?.hasAttribute('tabindex')).toBe(false);
    for (const svg of graph?.querySelectorAll('svg') ?? []) {
      expect(svg.getAttribute('focusable')).toBe('false');
    }
  });

  it('says in its name every number it writes on a lane', async () => {
    mounted = await mount(panel(workout(held)));
    await settle();
    const name =
      document
        .querySelector('[data-oyl-workout-graph="panel"] [role="img"]')
        ?.getAttribute('aria-label') ?? '';
    // The numbers on the lanes are hidden with the marks, so the name carries them.
    expect(name).toContain('5 min of 20 min ridden');
    expect(name).toContain('5:00 left in this block');
    expect(name).toContain(`Target the trainer last confirmed: ${String(held ? 142 : 150)} W`);
    expect(name).toContain('Your power: 148 W');
    // #3660: the plan lane's caption writes the block, and its scale the rider's watts.
    expect(name).toContain('Riding block 1 of 3.');
    expect(name).toContain('a share of threshold, 250 W.');
    if (held) {
      expect(name).toContain('Heart rate: 142 bpm, with a chosen range of 130–140 bpm');
    }
  });

  it('keeps the sentences that were there before the graph', async () => {
    mounted = await mount(panel(workout(held)));
    await settle();
    const text = document.body.textContent ?? '';
    expect(text).toContain('Now: 10 min at 60%');
    expect(text).toContain(`Holding ${String(held ? 142 : 150)} W.`);
    if (held) {
      expect(text).toContain(HOLD_LABEL);
      expect(text).toContain(holdSentence(HOLD));
    }
  });
});

describe.each([
  ['with no hold', false],
  ['in a heart-rate hold', true],
] as const)('the workout graph on the game’s HUD, %s — #1307', (_, held) => {
  it('audits clean, and is the one image where the route plan was', async () => {
    mounted = await mount(hud(workout(held)));
    expect(formatViolations(auditAccessibility(document))).toBe('');
    const named = images().map((image) => image.getAttribute('aria-label'));
    // The strip's name: the graph's, without the plan's scale it does not draw (#3660).
    expect(named).toContain(workoutStripName(workout(held)));
    // The strip's readings and its one line are inside the image, hidden, and
    // the image's name says the same (#3662): a second set of live numbers
    // would be read twice beside the HUD's own tiles.
    const strip = document.querySelector('[data-oyl-workout-graph="hud"]');
    expect(strip?.querySelector('p')?.getAttribute('aria-hidden')).toBe('true');
    expect(strip?.querySelector('dl')?.getAttribute('aria-hidden')).toBe('true');
    expect(strip?.querySelector('p')?.textContent).toBe('Next 2 min free riding');
    expect(workoutStripName(workout(held))).toContain('Next: 2 min free riding.');
    expect([...(strip?.querySelectorAll('dd') ?? [])].map((each) => each.textContent)).toEqual([
      held ? '142 W' : '150 W',
      '5:00',
    ]);
    // Every image on the HUD has a name, and no two share one.
    expect(named.every((name) => name !== null && name !== '')).toBe(true);
    expect(new Set(named).size).toBe(named.length);
  });
});

describe('the graph’s marks are declared contrast pairs — #1307', () => {
  // What each mark is drawn OVER: the graph's own frame, or a shaded step.
  const OVER: Readonly<Record<string, readonly string[]>> = {
    'oyl-workout-graph__replaced': ['surface'],
    // #3660: the scale's rules, the rail and its ticks, on the frame.
    'oyl-workout-graph__rule': ['surface'],
    'oyl-workout-graph__threshold': ['surface'],
    'oyl-workout-graph__rail': ['surface'],
    'oyl-workout-graph__rail-fill': ['surface'],
    'oyl-workout-graph__ticks': ['surface'],
    // #3660: CASED — whatever zone they cross, they touch only their `surface`
    // casing. @see the "cased" case below, which walks every zone.
    'oyl-workout-graph__current': ['surface'],
    // The plan's outline where the trainer holds something else: over the
    // frame when it holds less, and over the shaded step when it holds more.
    'oyl-workout-graph__asked': ['surface', 'surfaceRaised'],
    'oyl-workout-graph__held-edge': ['surface'],
    'oyl-workout-graph__now': ['surface'],
    'oyl-workout-graph__now-cap': ['surface'],
    'oyl-workout-graph__range-edge': ['surface'],
    'oyl-workout-graph__heart-rate': ['surface', 'surfaceRaised'],
    // #3661: the band's edges and its centre line bound and cross the band's
    // shading; the power line and its dot cross it too. The dot's casing is
    // `surface`, which a mark is never checked against itself.
    'oyl-workout-graph__band-edge': ['surface', 'surfaceRaised'],
    'oyl-workout-graph__band-centre': ['surfaceRaised'],
    'oyl-workout-graph__power': ['surface', 'surfaceRaised'],
    'oyl-workout-graph__newest': ['surface'],
  };

  it('says what every mark that is not a shaded area or a casing is drawn over', () => {
    const marks = WORKOUT_GRAPH_PAINTS.filter(
      ({ token }) => token !== 'surfaceRaised' && token !== 'surface',
    ).map(({ className }) => className);
    expect(Object.keys(OVER).sort()).toEqual([...marks].sort());
  });

  /**
   * #3660, SC 1.4.11: now, its cap and the current block's outline cross the
   * zone fills, and `ink` on the light zones is under 3:1 (1.15:1 on
   * `bandThreshold` in the dark palette). Each is drawn over a `surface`
   * casing of the same path, wider by 1.5 px each side, so what it touches
   * on both sides is `surface` whatever zone is under it: the pair that
   * counts is `ink` on `surface`, for every zone, in both palettes.
   */
  describe('the cased marks hold 3:1 on every zone, in both palettes — #3660', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '..', 'design', 'theme.css'),
      'utf8',
    );
    const width = (className: string): number => {
      const body = new RegExp(`\\.${className}\\s*\\{([^{}]*)\\}`).exec(css)?.[1] ?? '';
      return Number(/stroke-width:\s*([\d.]+)/.exec(body)?.[1] ?? Number.NaN);
    };
    const paint = (className: string): string | undefined =>
      WORKOUT_GRAPH_PAINTS.find((each) => each.className === className)?.token;

    for (const mark of ['now', 'now-cap', 'current'] as const) {
      it(`${mark}: an ink mark over a surface casing 1.5 px wider each side`, () => {
        expect(paint(`oyl-workout-graph__${mark}`)).toBe('ink');
        expect(paint(`oyl-workout-graph__${mark}-casing`)).toBe('surface');
        // The cap is a filled triangle: its casing's stroke is centred on the
        // edge, so half of it — 1.5 px — stands outside the fill.
        const line = mark === 'now-cap' ? 0 : width(`oyl-workout-graph__${mark}`);
        expect(width(`oyl-workout-graph__${mark}-casing`) - line).toBeGreaterThanOrEqual(3);
      });
    }

    for (const theme of THEMES) {
      const colours = paletteColours(theme);
      for (const band of BAND_TOKENS) {
        it(`${theme}, ${band}: the mark touches surface, at ${contrastRatio(colours.ink, colours.surface).toFixed(2)}:1`, () => {
          expect(contrastRatio(colours.ink, colours.surface)).toBeGreaterThanOrEqual(
            AA_LARGE_TEXT_OR_NON_TEXT,
          );
          // The casing is the well's own colour: a ridden zone and a zone to
          // come meet it the same way, which the zone pairs already hold.
          expect(contrastRatio(colours[band], colours.surface)).toBeGreaterThan(1);
        });
      }
    }

    it('is needed: uncased, ink would fall under 3:1 on some zone', () => {
      const lowest = Math.min(
        ...THEMES.flatMap((theme) => {
          const colours = paletteColours(theme);
          return BAND_TOKENS.map((band) => contrastRatio(colours.ink, colours[band]));
        }),
      );
      expect(lowest).toBeLessThan(AA_LARGE_TEXT_OR_NON_TEXT);
    });
  });

  for (const { className, token } of WORKOUT_GRAPH_PAINTS) {
    for (const background of OVER[className] ?? []) {
      it(`${className}: ${token} on ${background} is a pair the contrast gate walks`, () => {
        expect(
          CONTRAST_REQUIREMENTS.some(
            (pair) => pair.foreground === token && pair.background === background,
          ),
        ).toBe(true);
      });
    }
  }

  // The numbers written on the lanes: `theme.css` paints them these, on the frame.
  for (const token of ['ink', 'inkMuted'] as const) {
    it(`a lane’s number: ${token} on surface is a pair the contrast gate walks`, () => {
      expect(
        CONTRAST_REQUIREMENTS.some(
          (pair) => pair.foreground === token && pair.background === 'surface',
        ),
      ).toBe(true);
    });
  }

  // The HUD's strip draws on the HUD panel's own surface. A casing IS that
  // surface (#3662): it holds nothing against it, and keeps the mark it
  // cases off the zone fills under it.
  for (const { className, token } of WORKOUT_STRIP_PAINTS) {
    if (className.endsWith('-casing')) {
      it(`${className}: is the HUD panel's own surface`, () => {
        expect(token).toBe('hudSurface');
      });
      continue;
    }
    it(`${className}: ${token} on hudSurface is a pair the contrast gate walks`, () => {
      expect(token.startsWith('hud')).toBe(true);
      expect(
        CONTRAST_REQUIREMENTS.some(
          (pair) => pair.foreground === token && pair.background === 'hudSurface',
        ),
      ).toBe(true);
    });
  }
});

/**
 * #3662 — the HUD strip: its name says the target, the time left and the
 * next block; every zone of its profile holds 3:1 on the panel, computed from
 * `tokens.ts`; and the tick is cased because `hudInk` on a zone would not.
 */
describe('the HUD strip’s profile and name — #3662', () => {
  const hud = paletteColours('dark');
  const zones = WORKOUT_STRIP_PAINTS.filter((each) => each.className.includes('__zone--'));

  it('names the target, the time left in the block and the next block', () => {
    const workout = {
      elapsedSeconds: 450,
      timeline: expandWorkout({
        name: 'named',
        blocks: [
          { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
          { kind: 'steady', seconds: seconds(120), target: thresholdShare(0.55) },
        ],
      }),
      holdingWatts: 150,
      thresholdWatts: 250,
      trace: [],
    } satisfies WorkoutGraphInput;
    const name = workoutStripName(workout);
    expect(name).toContain('Target the trainer last confirmed: 150 W.');
    expect(name).toContain('2:30 left in this block.');
    expect(name).toContain('Next: 2 min at 55%.');
  });

  it('draws all seven zones in the HUD’s zone colours', () => {
    expect(zones.map((each) => each.token)).toEqual([
      'hudZone1',
      'hudZone2',
      'hudZone3',
      'hudZone4',
      'hudZone5',
      'hudZone6',
      'hudZone7',
    ]);
  });

  for (const { className, token } of zones) {
    it(`${className}: ${token} on hudSurface at ${contrastRatio(hud[token], hud.hudSurface).toFixed(2)}:1`, () => {
      expect(contrastRatio(hud[token], hud.hudSurface)).toBeGreaterThanOrEqual(
        AA_LARGE_TEXT_OR_NON_TEXT,
      );
    });
  }

  it('cases the tick and the dot: uncased, hudInk on some zone is under 3:1', () => {
    const lowest = Math.min(...zones.map(({ token }) => contrastRatio(hud.hudInk, hud[token])));
    expect(lowest).toBeLessThan(AA_LARGE_TEXT_OR_NON_TEXT);
    expect(contrastRatio(hud.hudInk, hud.hudSurface)).toBeGreaterThanOrEqual(
      AA_LARGE_TEXT_OR_NON_TEXT,
    );
  });
});

/**
 * #3661 — the last lane's band to ride in: the graph's name says it, and
 * every mark that tells in from out (the band's edges, its centre, the power
 * line and its newest dot) holds 3:1 against each surface it touches, in
 * both palettes — computed from `tokens.ts`, because jsdom resolves no
 * custom property.
 */
describe('the band to ride in on the last lane — #3661', () => {
  it('is said in the name: the target and the band around it', () => {
    const name = workoutGraphText(workout(false));
    expect(name).toContain('Target the trainer last confirmed: 150 W. Ride 142–158 W.');
  });

  it('is not said in the HUD strip’s name, which draws no band', () => {
    expect(workoutStripName(workout(false))).not.toContain('Ride ');
  });

  const MARKS: readonly {
    readonly className: string;
    readonly on: readonly ('surface' | 'surfaceRaised')[];
  }[] = [
    { className: 'oyl-workout-graph__band-edge', on: ['surface', 'surfaceRaised'] },
    { className: 'oyl-workout-graph__band-centre', on: ['surfaceRaised'] },
    { className: 'oyl-workout-graph__power', on: ['surface', 'surfaceRaised'] },
    // Cased: the dot touches only its `surface` casing.
    { className: 'oyl-workout-graph__newest', on: ['surface'] },
  ];

  for (const theme of THEMES) {
    const colours = paletteColours(theme);
    for (const { className, on } of MARKS) {
      const token = WORKOUT_GRAPH_PAINTS.find((each) => each.className === className)?.token;
      for (const background of on) {
        const ratio = token === undefined ? 0 : contrastRatio(colours[token], colours[background]);
        it(`${theme}: .${className} (${String(token)}) on ${background} is ${ratio.toFixed(2)}:1, at least 3:1`, () => {
          expect(ratio).toBeGreaterThanOrEqual(AA_LARGE_TEXT_OR_NON_TEXT);
        });
      }
    }
  }

  it('cases the newest dot in the well’s own surface', () => {
    expect(
      WORKOUT_GRAPH_PAINTS.find((each) => each.className === 'oyl-workout-graph__newest-casing')
        ?.token,
    ).toBe('surface');
  });
});
