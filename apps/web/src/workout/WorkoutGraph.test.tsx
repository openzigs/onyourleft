// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The running workout's graph as markup — #1307: an image with a name that
 * says what it shows, painted only through the classes `theme.css` declares,
 * and a DOM that does not grow with the workout.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { JSX } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  expandWorkout,
  MAXIMUM_REPEATS,
  MAXIMUM_SEGMENTS,
  seconds,
  thresholdShare,
  type WorkoutBlock,
} from '@onyourleft/domain';

import { colourLiteralIn } from '../design/illustration/rules-testing';
import { mount } from '../testing/mount';
import { BLOCK_CHART_MAX_SHAPES } from '../workouts/block-chart';
import { BLOCK_CHART_PAINTS } from '../workouts/BlockChart';

import {
  GRAPH_KEY_REPLACED,
  PLAN_LANE_MAX_SHAPES,
  workoutGraphKey,
  workoutGraphLabels,
  workoutGraphText,
  workoutStripName,
  workoutStripNext,
  type WorkoutGraphInput,
  type WorkoutTraceSample,
} from './workout-graph';
import {
  WORKOUT_GRAPH_PAINTS,
  WORKOUT_STRIP_PAINTS,
  WorkoutGraph,
  WorkoutStrip,
} from './WorkoutGraph';

function rendered(element: JSX.Element): Element {
  const holder = document.createElement('div');
  holder.innerHTML = renderToStaticMarkup(element);
  return holder;
}

const steady = (length: number, share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
});

const BLOCKS: readonly WorkoutBlock[] = [
  steady(600, 0.6),
  { kind: 'free-ride', seconds: seconds(300) },
  steady(600, 1),
];

const RANGE = { low: 130, high: 140 };

const trace = (range?: typeof RANGE): readonly WorkoutTraceSample[] =>
  [298, 299, 300].map((at) => ({
    at,
    target: 150,
    power: 145 + (at % 3),
    heartRate: range === undefined ? undefined : 134,
    range,
  }));

const input = (overrides: Partial<WorkoutGraphInput> = {}): WorkoutGraphInput => ({
  elapsedSeconds: 300,
  timeline: expandWorkout({ name: 'test', blocks: BLOCKS }),
  holdingWatts: 150,
  thresholdWatts: 250,
  trace: trace(),
  ...overrides,
});

const classesOf = (root: Element): readonly string[] =>
  [...root.querySelectorAll('path')].map((path) => path.getAttribute('class') ?? '');

const textOf = (root: Element, selector: string): readonly string[] =>
  [...root.querySelectorAll(selector)].map((each) => each.textContent ?? '');

describe('the running workout’s graph — #1307', () => {
  it('is an image named by the sentence that says what it shows, with its marks hidden', () => {
    const workout = input();
    const root = rendered(<WorkoutGraph workout={workout} />);
    const image = root.querySelector('[role="img"]');
    expect(root.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect(image?.getAttribute('aria-label')).toBe(workoutGraphText(workout));
    // Every mark AND every number written on a lane is inside one hidden
    // wrapper: the name is the whole of what is read.
    expect(image?.children).toHaveLength(1);
    expect(image?.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelectorAll('svg').length).toBeGreaterThan(0);
    for (const svg of root.querySelectorAll('svg')) {
      expect(svg.closest('[role="img"]')).toBe(image);
      expect(svg.getAttribute('focusable')).toBe('false');
      // Never SVG text: each drawing is stretched to its box.
      expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
      expect(svg.querySelector('text, title, desc, foreignObject, image, use')).toBeNull();
    }
  });

  it('draws the plan ridden and to come, now, the target and the power', () => {
    const classes = classesOf(rendered(<WorkoutGraph workout={input()} />));
    for (const expected of [
      'oyl-workout-graph__now-casing',
      'oyl-workout-graph__now',
      'oyl-workout-graph__now-cap-casing',
      'oyl-workout-graph__now-cap',
      'oyl-workout-graph__current-casing',
      'oyl-workout-graph__current',
      'oyl-workout-graph__rule',
      'oyl-workout-graph__threshold',
      'oyl-workout-graph__rail',
      'oyl-workout-graph__rail-fill',
      'oyl-workout-graph__ticks',
      // #3661: the band to ride in, its edges and its centre, and the newest reading.
      'oyl-workout-graph__band',
      'oyl-workout-graph__band-edge',
      'oyl-workout-graph__band-centre',
      'oyl-workout-graph__power',
      'oyl-workout-graph__newest-casing',
      'oyl-workout-graph__newest',
      'oyl-block-chart__band-threshold',
      'oyl-block-chart__free-ride',
    ]) {
      expect(classes, expected).toContain(expected);
    }
    // No hold, no re-plan, nothing held instead: none of those is drawn.
    expect(classes.filter((name) => /range|heart-rate|replaced|asked|held/.test(name))).toEqual([]);
    // #3660: no outline of the part ridden — it keeps its zone's colour — and
    // the block chart's own unlabelled rule is not drawn: the lane's are labelled.
    expect(classes).not.toContain('oyl-workout-graph__done');
    expect(classes).not.toContain('oyl-block-chart__rule');
  });

  it('draws each cased mark as two paths, the surface casing first and the ink line over it — #3660', () => {
    const paths = [
      ...rendered(<WorkoutGraph workout={input()} />).querySelectorAll(
        '[data-oyl-lane="plan"] .oyl-workout-graph__svg path',
      ),
    ];
    const names = paths.map((path) => path.getAttribute('class') ?? '');
    for (const mark of ['now', 'now-cap', 'current']) {
      const casing = names.indexOf(`oyl-workout-graph__${mark}-casing`);
      const line = names.indexOf(`oyl-workout-graph__${mark}`);
      expect(casing, mark).toBeGreaterThanOrEqual(0);
      expect(line, mark).toBe(casing + 1);
      // The same shape: the casing is the line's own path, wider.
      expect(paths[casing]?.getAttribute('d'), mark).toBe(paths[line]?.getAttribute('d'));
    }
    // Over everything else in the lane: nothing is drawn across them.
    expect(names.at(-1)).toBe('oyl-workout-graph__now-cap');
    // And no filter, no opacity: two strokes.
    for (const path of paths) {
      expect(path.getAttribute('filter'), path.getAttribute('class') ?? '').toBeNull();
      expect(path.getAttribute('opacity'), path.getAttribute('class') ?? '').toBeNull();
    }
  });

  it('draws one drawing a lane, each under its caption, in order', () => {
    const plain = rendered(<WorkoutGraph workout={input()} />);
    expect(
      [...plain.querySelectorAll('[data-oyl-lane]')].map((lane) =>
        lane.getAttribute('data-oyl-lane'),
      ),
    ).toEqual(['plan', 'trace']);
    const held = rendered(<WorkoutGraph workout={input({ trace: trace(RANGE) })} />);
    const lanes = [...held.querySelectorAll('[data-oyl-lane]')];
    expect(lanes.map((lane) => lane.getAttribute('data-oyl-lane'))).toEqual([
      'plan',
      'heart-rate',
      'trace',
    ]);
    for (const lane of lanes) {
      // The plan lane has its rail under its drawing (#3660).
      expect(lane.querySelectorAll('svg')).toHaveLength(
        lane.getAttribute('data-oyl-lane') === 'plan' ? 2 : 1,
      );
      const caption = lane.querySelector('.oyl-workout-graph__caption');
      const svg = lane.querySelector('svg');
      if (caption === null || svg === null) throw new Error('a lane is missing a part');
      const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
      expect(caption.compareDocumentPosition(svg) & FOLLOWING).toBe(FOLLOWING);
    }
  });

  it('writes each lane’s numbers on it: the clock, watts, and the scale’s two ends', () => {
    const workout = input();
    const root = rendered(<WorkoutGraph workout={workout} />);
    const labels = workoutGraphLabels(workout);
    expect(textOf(root, '[data-oyl-lane="plan"] .oyl-workout-graph__caption span')).toEqual([
      'Workout',
      '5:00 of 25:00 · block 1 of 3',
    ]);
    // #3660: the plan's scale, each number beside its rule, 100 % with the
    // rider's watts; and the time axis under the rail, with now's clock.
    const scale = [...root.querySelectorAll('[data-oyl-lane="plan"] .oyl-workout-graph__scale')];
    expect(scale.map((each) => each.textContent)).toEqual(['50%', '100% · 250\u00a0W']);
    expect(scale.map((each) => each.getAttribute('style'))).toEqual(['top:60.00%', 'top:20.00%']);
    expect(textOf(root, '[data-oyl-lane="plan"] .oyl-workout-graph__tick')).toEqual([
      '0',
      '10',
      '15',
      '25 min',
    ]);
    expect(textOf(root, '.oyl-workout-graph__elapsed')).toEqual(['5:00']);
    expect(root.querySelector('.oyl-workout-graph__elapsed')?.getAttribute('style')).toBe(
      'left:20.00%',
    );
    // #3661: the title, then the target and the power apart, each at the lead size.
    expect(
      textOf(root, '[data-oyl-lane="trace"] .oyl-workout-graph__caption > span:first-child'),
    ).toEqual([labels.trace.title]);
    expect(textOf(root, '[data-oyl-lane="trace"] .oyl-workout-graph__reading--lead')).toEqual([
      'Target 150 W',
      'You 145 W',
    ]);
    // 145–150 W in the window and the band 142–158 W round 150 W: the lane
    // runs from 110 W to 190 W and says so, with the target beside its line.
    expect(textOf(root, '[data-oyl-lane="trace"] .oyl-workout-graph__scale')).toEqual([
      '190',
      '150',
      '110',
    ]);
    expect(
      root
        .querySelector('[data-oyl-lane="trace"] .oyl-workout-graph__scale--target')
        ?.getAttribute('style'),
    ).toBe('top:50.00%');
    // And the time axis under it, from five minutes ago to now.
    expect(textOf(root, '[data-oyl-lane="trace"] .oyl-workout-graph__tick')).toEqual([
      '-5 min',
      '-4',
      '-3',
      '-2',
      '-1',
      'now',
    ]);
  });

  it('marks a last-lane caption that says more than its two numbers, which keeps the caption’s size — #3661', () => {
    const readings = (workout: WorkoutGraphInput): Element | null =>
      rendered(<WorkoutGraph workout={workout} />).querySelector(
        '[data-oyl-lane="trace"] .oyl-workout-graph__readings',
      );
    expect(readings(input())?.hasAttribute('data-oyl-qualified')).toBe(false);
    expect(readings(input())?.querySelectorAll('.oyl-workout-graph__reading--lead')).toHaveLength(
      2,
    );
    const paused = readings(input({ status: 'paused' }));
    expect(paused?.getAttribute('data-oyl-qualified')).toBe('');
    // Its parts are readings, and not in the lead size or the metric type.
    expect(paused?.querySelectorAll('.oyl-workout-graph__reading')).toHaveLength(2);
    expect(paused?.querySelectorAll('.oyl-workout-graph__reading--lead')).toHaveLength(0);
    // Each part in units a line never breaks inside: what the plan asks apart
    // from the target, so "150" and "W)" stay together (theme.css).
    const lower = readings(input({ holdingWatts: 100 }));
    expect(lower?.textContent).toMatch(/^Target 100 W \(plan asks 150 W\) · You \d+ W$/);
    expect(
      [...(lower?.querySelectorAll('.oyl-workout-graph__unit') ?? [])].map(
        (unit) => unit.textContent,
      ),
    ).toEqual(['Target 100 W', '(plan asks 150 W)', expect.stringMatching(/^You \d+ W$/)]);
    // Two numbers alone are two lead readings, with no units.
    expect(readings(input())?.querySelectorAll('.oyl-workout-graph__unit')).toHaveLength(0);
  });

  it('draws the newest reading as a dot over its casing, the casing first — #3661', () => {
    const paths = [
      ...rendered(<WorkoutGraph workout={input()} />).querySelectorAll(
        '[data-oyl-lane="trace"] .oyl-workout-graph__svg path',
      ),
    ];
    const names = paths.map((path) => path.getAttribute('class') ?? '');
    const casing = names.indexOf('oyl-workout-graph__newest-casing');
    const dot = names.indexOf('oyl-workout-graph__newest');
    expect(casing).toBeGreaterThan(names.indexOf('oyl-workout-graph__power'));
    expect(dot).toBe(casing + 1);
    expect(paths[dot]?.getAttribute('d')).toBe(paths[casing]?.getAttribute('d'));
    expect(paths[dot]?.getAttribute('d')).toMatch(/h0$/);
  });

  it('writes heart rate and the range’s edges on the heart-rate lane, where the band is', () => {
    const root = rendered(<WorkoutGraph workout={input({ trace: trace(RANGE) })} />);
    expect(textOf(root, '[data-oyl-lane="heart-rate"] .oyl-workout-graph__caption span')).toEqual([
      'Heart rate',
      '134 bpm',
    ]);
    const edges = [
      ...root.querySelectorAll('[data-oyl-lane="heart-rate"] .oyl-workout-graph__scale'),
    ];
    expect(edges.map((each) => each.textContent)).toEqual(['140', '130']);
    // Each beside its own edge: on a lane from 125 to 145 bpm, a quarter and
    // three quarters of the way down.
    expect(edges.map((each) => each.getAttribute('style'))).toEqual(['top:25.00%', 'top:75.00%']);
  });

  it('records where now is, for a test to read without parsing a path', () => {
    const now = rendered(<WorkoutGraph workout={input()} />).querySelector(
      '.oyl-workout-graph__now',
    );
    expect(now?.getAttribute('data-fraction')).toBe('0.2000');
  });

  it('adds the heart-rate lane while a hold runs', () => {
    const classes = classesOf(rendered(<WorkoutGraph workout={input({ trace: trace(RANGE) })} />));
    expect(classes).toContain('oyl-workout-graph__range');
    expect(classes).toContain('oyl-workout-graph__range-edge');
    expect(classes).toContain('oyl-workout-graph__heart-rate');
  });

  it('takes the heart-rate lane away at the finish, a hold in its last minutes or not — #4685', () => {
    const lanes = (status: WorkoutGraphInput['status']): readonly (string | null)[] =>
      [
        ...rendered(
          <WorkoutGraph
            workout={input({
              status,
              elapsedSeconds: 1500,
              trace: trace(RANGE).map((each) => ({ ...each, at: each.at + 1200 })),
            })}
          />,
        ).querySelectorAll('[data-oyl-lane]'),
      ].map((lane) => lane.getAttribute('data-oyl-lane'));
    // The same minutes draw it while the workout runs, so what is gone is the finish's doing.
    expect(lanes('running')).toEqual(['plan', 'heart-rate', 'trace']);
    expect(lanes('finished')).toEqual(['plan']);
  });

  it('draws what the plan asks and what the trainer holds, where the two differ', () => {
    // 60 % of 250 W is 150 W; the trainer confirmed 180 W.
    const classes = classesOf(rendered(<WorkoutGraph workout={input({ holdingWatts: 180 })} />));
    expect(classes).toContain('oyl-workout-graph__asked');
    expect(classes).toContain('oyl-workout-graph__held');
    expect(classes).toContain('oyl-workout-graph__held-edge');
  });

  it('draws what a re-plan replaced once it is supplied — #1244’s seam', () => {
    const replaced = expandWorkout({ name: 'before', blocks: [steady(1500, 0.8)] }).segments;
    const classes = classesOf(rendered(<WorkoutGraph workout={input({ replaced })} />));
    expect(classes).toContain('oyl-workout-graph__replaced');
  });

  it('does not name the HUD strip with an outline the strip does not draw — #1244’s review', () => {
    const replaced = expandWorkout({ name: 'before', blocks: [steady(1500, 0.8)] }).segments;
    const strip = rendered(<WorkoutStrip workout={input({ replaced })} />);
    const named = strip.querySelector('[data-oyl-workout-graph="hud"]');
    expect(named?.getAttribute('aria-label')).toMatch(/^Workout graph\./);
    expect(named?.getAttribute('aria-label')).not.toContain('dotted outline');
    expect(named?.getAttribute('aria-label')).not.toContain(GRAPH_KEY_REPLACED);
    // …and it draws none, which is why.
    expect(classesOf(strip).filter((name) => name.includes('replaced'))).toEqual([]);
    // The Ride screen's graph, which DOES draw it, still says so.
    const graph = rendered(<WorkoutGraph workout={input({ replaced })} />);
    expect(graph.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain(
      GRAPH_KEY_REPLACED,
    );
  });

  const everything = (): WorkoutGraphInput =>
    input({ trace: trace(RANGE), replaced: input().timeline.segments, holdingWatts: 180 });

  it('paints by class and never by a colour of its own', () => {
    for (const [root, table] of [
      [rendered(<WorkoutGraph workout={everything()} />), WORKOUT_GRAPH_PAINTS],
      [rendered(<WorkoutStrip workout={everything()} />), WORKOUT_STRIP_PAINTS],
      [rendered(<WorkoutStrip workout={input()} />), WORKOUT_STRIP_PAINTS],
    ] as const) {
      const known = new Set([
        ...table.map(({ className }) => className),
        ...(table === WORKOUT_GRAPH_PAINTS
          ? BLOCK_CHART_PAINTS.map(({ className }) => className)
          : []),
      ]);
      expect(classesOf(root).length).toBeGreaterThan(2);
      for (const name of classesOf(root)) {
        expect(known.has(name), name).toBe(true);
      }
      for (const element of root.querySelectorAll('*')) {
        for (const { name, value } of element.attributes) {
          if (name === 'aria-label') continue;
          expect(colourLiteralIn(value), `<${element.tagName} ${name}>`).toBeUndefined();
        }
      }
    }
  });

  it('says nothing under the graph unless a mark needs explaining: the lanes carry titles', () => {
    for (const workout of [input(), input({ trace: trace(RANGE) })]) {
      const root = rendered(<WorkoutGraph workout={workout} />);
      expect(root.querySelector('.oyl-workout-graph__key')).toBeNull();
      // No paragraph at all outside the image — not an empty one.
      expect(root.querySelectorAll('p:not([role="img"] p)')).toHaveLength(0);
      expect(root.textContent).not.toMatch(/Top:|Middle:|Bottom:/);
    }
  });

  it('explains the dashed outline, and the dotted one, under the graph while each is drawn', () => {
    const held = input({ holdingWatts: 180 });
    const root = rendered(<WorkoutGraph workout={held} />);
    const key = root.querySelector('.oyl-workout-graph__key');
    expect(key?.textContent).toBe(
      'At the line, the dashed outline is what the plan asks for now, 150\u00a0W. The shaded step ' +
        'is what the trainer confirmed instead, 180\u00a0W.',
    );
    // Outside the image: it is read, where the marks are not.
    expect(key?.closest('[role="img"]')).toBeNull();
    const both = rendered(<WorkoutGraph workout={everything()} />);
    expect(both.querySelector('.oyl-workout-graph__key')?.textContent).toBe(
      workoutGraphKey(everything()),
    );
    expect(workoutGraphKey(everything())).toContain(
      'The dotted outline is the plan before it was changed.',
    );
  });

  it('is at most a fixed number of shapes for a workout at MAXIMUM_SEGMENTS', () => {
    const blocks: WorkoutBlock[] = [];
    for (let made = 0; made < MAXIMUM_SEGMENTS; made += 2 * MAXIMUM_REPEATS) {
      blocks.push({
        kind: 'intervals',
        repeats: MAXIMUM_REPEATS,
        hardSeconds: seconds(20),
        hardTarget: thresholdShare(1.2),
        easySeconds: seconds(40),
        easyTarget: thresholdShare(0.5),
      });
    }
    const timeline = expandWorkout({ name: 'long', blocks });
    expect(timeline.segments).toHaveLength(MAXIMUM_SEGMENTS);
    const root = rendered(
      <WorkoutGraph
        workout={input({
          timeline,
          elapsedSeconds: 150_000,
          trace: trace(RANGE),
          replaced: timeline.segments,
        })}
      />,
    );
    expect(root.querySelectorAll('path').length).toBeLessThanOrEqual(
      BLOCK_CHART_MAX_SHAPES + WORKOUT_GRAPH_PAINTS.length,
    );
    // #3660: the plan lane — its drawing and its rail — is at most
    // PLAN_LANE_MAX_SHAPES paths, held instead or not.
    for (const holdingWatts of [150, 300, 125]) {
      const lane = rendered(
        <WorkoutGraph
          workout={input({
            timeline,
            elapsedSeconds: 150_000,
            holdingWatts,
            replaced: timeline.segments,
          })}
        />,
      ).querySelectorAll('[data-oyl-lane="plan"] path');
      expect(lane.length, `${String(holdingWatts)} W`).toBeGreaterThan(10);
      expect(lane.length, `${String(holdingWatts)} W`).toBeLessThanOrEqual(PLAN_LANE_MAX_SHAPES);
    }
    const strip = rendered(
      <WorkoutStrip workout={input({ timeline, elapsedSeconds: 150_000, trace: trace(RANGE) })} />,
    );
    expect(strip.querySelectorAll('path').length).toBeLessThanOrEqual(WORKOUT_STRIP_PAINTS.length);
  });

  it('draws nothing, and leaves the page standing, when the geometry throws', async () => {
    const broken = { ...input(), timeline: undefined } as unknown as WorkoutGraphInput;
    // React logs the caught error; the page is what is asserted.
    const error = console.error;
    console.error = () => undefined;
    try {
      // Mounted for real: `renderToStaticMarkup` does not run error boundaries.
      const view = await mount(
        <section>
          <p>End workout</p>
          <WorkoutGraph workout={broken} />
          <WorkoutStrip workout={broken} />
        </section>,
      );
      expect(view.container.textContent).toBe('End workout');
      expect(view.container.querySelector('svg')).toBeNull();
      view.unmount();
    } finally {
      console.error = error;
    }
  });
});

describe('the HUD’s strip as markup — #1307, #3662', () => {
  const held = (): WorkoutGraphInput => input({ trace: trace(RANGE) });
  /** Every element of the strip, itself included: what the frame lays out. */
  const nodesOf = (root: Element): number =>
    root.querySelector('[role="img"]')?.querySelectorAll('*').length ?? 0;

  it('is one image named by the whole sentence and the next block, sized by the route plan’s own rule', () => {
    const workout = input();
    const root = rendered(<WorkoutStrip workout={workout} />);
    const image = root.querySelector('[role="img"]');
    expect(root.querySelectorAll('[role="img"]')).toHaveLength(1);
    // The name is still the whole sentence: the strip is smaller, not quieter
    // — all but the plan lane's scale and the Ride screen's band (#3660,
    // #3661) — and #3662 adds the next block, which its line writes.
    expect(image?.getAttribute('aria-label')).toBe(workoutStripName(workout));
    expect(workoutStripName(workout)).toBe(
      `${workoutGraphText(workout, { scale: false, band: false })} Next: 5 min free riding.`,
    );
    expect(image?.getAttribute('data-oyl-workout-graph')).toBe('hud');
    // `oyl-hud__plan-svg`: the size of the thing it replaces (#1169).
    expect(image?.getAttribute('class')).toBe('oyl-workout-strip oyl-hud__plan-svg');
    // Everything inside the image is hidden under its name: the readings too,
    // which the HUD's own tiles and its announcer already carry.
    expect(image?.children).toHaveLength(4);
    for (const child of image?.children ?? []) {
      expect(child.getAttribute('aria-hidden')).toBe('true');
    }
    // No key: the HUD has no room for a paragraph.
    expect(root.querySelector('.oyl-workout-graph__key')).toBeNull();
  });

  it('reads the target and the time left in the HUD’s own reading and label classes — #3662', () => {
    const root = rendered(<WorkoutStrip workout={input()} />);
    const readings = root.querySelector('dl.oyl-workout-strip__readings');
    expect(textOf(root, 'dt.oyl-hud__label')).toEqual(['Target', 'Left']);
    expect(textOf(root, 'dd.oyl-hud__value')).toEqual(['150 W', '5:00']);
    expect(readings?.children).toHaveLength(4);
    // With control lost, the HUD's dash, though the trainer last held 150 W.
    const lost = rendered(<WorkoutStrip workout={input({ hasControl: false })} />);
    expect(textOf(lost, 'dd.oyl-hud__value')).toEqual(['—', '5:00']);
  });

  it('draws ONE lane, the workout’s profile and one line: power against the band — #3662', () => {
    const workout = input();
    const root = rendered(<WorkoutStrip workout={workout} />);
    expect(root.querySelectorAll('svg')).toHaveLength(2);
    expect(root.querySelector('[role="img"]')?.getAttribute('data-oyl-lane')).toBe('power');
    // 60 % and 100 % are zones 2 and 4; the free ride is not drawn.
    expect([...classesOf(root)]).toEqual([
      'oyl-workout-strip__band',
      'oyl-workout-strip__power',
      'oyl-workout-strip__newest-casing',
      'oyl-workout-strip__newest',
      'oyl-workout-strip__zone--2',
      'oyl-workout-strip__zone--4',
      'oyl-workout-strip__ridden',
      'oyl-workout-strip__now-casing',
      'oyl-workout-strip__now',
    ]);
    expect(textOf(root, 'p')).toEqual([workoutStripNext(workout)]);
    expect(textOf(root, 'p')).toEqual(['Next 5 min free riding']);
    // In a part of its own, which #1313's phone rule sets on a line.
    expect(textOf(root, '.oyl-workout-strip__part')).toEqual(['Next 5 min free riding']);
    expect(root.querySelector('.oyl-workout-strip__now')?.getAttribute('data-fraction')).toBe(
      '0.2000',
    );
  });

  it('is at most 24 elements, whatever it draws — #3662', () => {
    const everyZone = expandWorkout({
      name: 'every zone',
      blocks: [0.5, 0.7, 0.85, 1, 1.1, 1.3, 1.6].map((share) => steady(60, share)),
    });
    const counts = [
      input(),
      held(),
      input({ status: 'paused' }),
      input({ timeline: everyZone, elapsedSeconds: 300 }),
      input({ timeline: everyZone, elapsedSeconds: 300, trace: trace(RANGE) }),
    ].map((workout) => nodesOf(rendered(<WorkoutStrip workout={workout} />)) + 1);
    // The workout with all seven zones is the most a strip draws: 24.
    expect(Math.max(...counts)).toBe(24);
    for (const count of counts) {
      expect(count).toBeLessThanOrEqual(24);
    }
  });

  it('draws heart rate against its range, and no power, while a hold runs', () => {
    const root = rendered(<WorkoutStrip workout={held()} />);
    expect(root.querySelector('[role="img"]')?.getAttribute('data-oyl-lane')).toBe('heart-rate');
    const classes = classesOf(root);
    expect(classes).toContain('oyl-workout-strip__range');
    expect(classes).toContain('oyl-workout-strip__heart-rate');
    expect(classes.filter((name) => /band|power|newest/.test(name))).toEqual([]);
    expect(textOf(root, 'dd.oyl-hud__value')).toEqual(['150 W', '5:00']);
  });

  it.each([
    [
      'power',
      () => input({ status: 'paused', holdingWatts: 50 }),
      'power',
      ['oyl-workout-strip__power', 'oyl-workout-strip__newest-casing', 'oyl-workout-strip__newest'],
      /^Your power: \d+ W\.$/,
    ],
    [
      'heart-rate',
      () => input({ status: 'paused', holdingWatts: 50, trace: trace(RANGE) }),
      'heart-rate',
      ['oyl-workout-strip__heart-rate'],
      /^Heart rate: 134 bpm\.$/,
    ],
  ] as const)(
    'paused, hides the dashed band in the %s lane, keeps the line ridden, the readings and the profile — #1313',
    (_name, make, lane, ridden, said) => {
      const root = rendered(<WorkoutStrip workout={make()} />);
      const image = root.querySelector('[role="img"]');
      // The lane keeps its place, so the panel does not move.
      expect(image?.getAttribute('data-oyl-lane')).toBe(lane);
      expect(root.querySelectorAll('svg')).toHaveLength(2);
      // The owner's ruling of 2026-11-05: no stale dashed band (or range),
      // and the trace already ridden is kept.
      expect([...classesOf(root)]).toEqual([
        ...ridden,
        'oyl-workout-strip__zone--2',
        'oyl-workout-strip__zone--4',
        'oyl-workout-strip__ridden',
        'oyl-workout-strip__now-casing',
        'oyl-workout-strip__now',
      ]);
      expect(textOf(root, 'dd.oyl-hud__value')).toEqual(['50 W', '5:00']);
      expect(textOf(root, 'p')).toEqual(['Paused']);
      // The name says what is drawn: the pause, the target confirmed (in
      // words, as the readings say it) and the line ridden, and no range.
      const name = image?.getAttribute('aria-label') ?? '';
      expect(name).toContain('Workout graph. Paused.');
      expect(name).toContain('Target the trainer last confirmed: 50 W.');
      expect(name.split(/(?<=\.) /).filter((sentence) => said.test(sentence))).toHaveLength(1);
      expect(name).not.toContain('chosen range');
    },
  );

  it.each([
    ['power', (status: 'paused' | 'running') => input({ status }), 'oyl-workout-strip__band'],
    [
      'heart-rate',
      (status: 'paused' | 'running') => input({ status, trace: trace(RANGE) }),
      'oyl-workout-strip__range',
    ],
  ] as const)(
    'draws the %s lane’s dashed band again once the workout runs, and names the range again — #1313',
    (_name, make, dashed) => {
      const paused = rendered(<WorkoutStrip workout={make('paused')} />);
      expect(classesOf(paused)).not.toContain(dashed);
      const running = rendered(<WorkoutStrip workout={make('running')} />);
      expect(classesOf(running)).toContain(dashed);
      if (dashed === 'oyl-workout-strip__range') {
        expect(running.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain(
          'with a chosen range of 130–140 bpm',
        );
      }
    },
  );

  it('still names the power while running, so the pause is what removes it — #1313', () => {
    const root = rendered(<WorkoutStrip workout={input()} />);
    expect(root.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('Your power');
  });
});

describe('the paint tables and theme.css say the same thing — #1307', () => {
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'design', 'theme.css'),
    'utf8',
  ).replaceAll(/\/\*[\s\S]*?\*\//g, '');
  const kebab = (camel: string): string =>
    camel.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const bodies = (className: string): readonly string[] =>
    [...css.matchAll(new RegExp(`(?:^|[{};])\\s*\\.${className}\\s*\\{([^{}]*)\\}`, 'g'))].map(
      ([, body]) => body ?? '',
    );

  for (const { className, token, property } of [...WORKOUT_GRAPH_PAINTS, ...WORKOUT_STRIP_PAINTS]) {
    it(`.${className} sets ${property} to the ${token} token, in one rule`, () => {
      const found = bodies(className);
      expect(found).toHaveLength(1);
      const colours = (found[0] ?? '')
        .split(';')
        .map((declaration) => declaration.trim().replaceAll(/\s+/g, ' '))
        .filter((declaration) => /^(fill|stroke):/.test(declaration));
      expect(colours.sort()).toEqual(
        (property === 'fill'
          ? [`fill: var(--oyl-color-${kebab(token)})`]
          : ['fill: none', `stroke: var(--oyl-color-${kebab(token)})`]
        ).sort(),
      );
    });
  }

  it('names every painted .oyl-workout-graph__ and .oyl-workout-strip__ rule theme.css has', () => {
    const declared = new Set(
      [...css.matchAll(/\.(oyl-workout-(?:graph|strip)__[a-z0-9-]+)\s*\{([^{}]*)\}/g)]
        .filter(([, , body]) => /(?:^|;)\s*(fill|stroke):/.test(body ?? ''))
        .map(([, name]) => name),
    );
    expect(declared).toEqual(
      new Set([...WORKOUT_GRAPH_PAINTS, ...WORKOUT_STRIP_PAINTS].map(({ className }) => className)),
    );
  });

  /** Every colour a rule sets, whatever the property. */
  const coloursOf = (className: string): readonly string[] =>
    bodies(className).flatMap((body) =>
      [...body.matchAll(/var\(--oyl-color-([a-z-]+)\)/g)].map(([, name]) => name ?? ''),
    );

  it('paints the strip with the HUD’s own tokens and no well — not the page’s light surface', () => {
    const rules = [...css.matchAll(/\.(oyl-workout-strip[a-z0-9_-]*)\s*\{/g)].map(
      ([, name]) => name ?? '',
    );
    expect(rules.length).toBeGreaterThan(WORKOUT_STRIP_PAINTS.length);
    for (const name of rules) {
      for (const colour of coloursOf(name)) {
        expect(colour, name).toMatch(/^hud-/);
      }
      expect(bodies(name).join(';'), name).not.toMatch(/background/);
    }
    // #3662: the next block's line is a label's colour, under the readings.
    expect(coloursOf('oyl-workout-strip__text')).toEqual(['hud-ink-muted']);
  });

  it('sizes the strip’s readings as the HUD’s second tier — To go’s — in every block that sizes it — #3662', () => {
    const sizes = (selector: string): readonly string[] =>
      [
        ...css.matchAll(
          new RegExp(
            `(?:^|[{};])\\s*${selector.replaceAll('.', '\\.').replaceAll(' ', '\\s+')}\\s*\\{([^{}]*)\\}`,
            'g',
          ),
        ),
      ].map(([, body]) => /font-size:\s*([^;]+)/.exec(body ?? '')?.[1]?.trim() ?? '');
    const tier = sizes('.oyl-hud__fields--secondary .oyl-hud__value');
    const riding = sizes('.oyl-game--riding .oyl-hud__fields--secondary .oyl-hud__value');
    expect(tier).toEqual(['1.5rem']);
    expect(riding).toEqual(['2.45rem']);
    expect(sizes('.oyl-workout-strip__readings .oyl-hud__value')).toEqual(tier);
    expect(sizes('.oyl-game--riding .oyl-workout-strip__readings .oyl-hud__value')).toEqual(riding);
  });

  it('animates nothing in the strip and costs the frame no effect — #3662', () => {
    // The one graph that shares a frame with the 3D world: no transition, no
    // animation, no filter, no shadow on any of its rules, in any block.
    const rules = [...css.matchAll(/([^{}]*\.oyl-workout-strip[^{}]*)\{([^{}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(WORKOUT_STRIP_PAINTS.length);
    for (const [, selector, body] of rules) {
      expect(body ?? '', selector?.trim()).not.toMatch(
        /(?:^|;)\s*(?:transition|animation|filter|backdrop-filter|box-shadow|will-change)[a-z-]*\s*:/,
      );
    }
  });

  it('gives the strip no height of its own, so the HUD’s route-plan rule sizes it — #1169', () => {
    // Measured, not read off this: `browser/ride-workout.browser.spec.ts` §"#1307".
    expect(bodies('oyl-workout-strip')).toHaveLength(1);
    expect(bodies('oyl-workout-strip')[0]).not.toMatch(/height:/);
  });

  it('writes the lanes’ numbers in ink on the frame’s own surface', () => {
    expect(coloursOf('oyl-workout-graph__frame')).toEqual(['surface', 'border']);
    expect(coloursOf('oyl-workout-graph__caption')).toEqual(['ink-muted']);
    expect(coloursOf('oyl-workout-graph__reading')).toEqual(['ink']);
    expect(coloursOf('oyl-workout-graph__scale')).toEqual(['ink-muted']);
  });
});
