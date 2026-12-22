// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The graph is worked out again only when something it reads changes — #1313.
 *
 * The controller's snapshot is a new object on every change of the ride,
 * several a second; what the graph draws changes about once a second. Its own
 * file because the module under the component is spied on here, so a call can
 * be counted.
 */

import { Profiler, type JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { expandWorkout, seconds, thresholdShare } from '@onyourleft/domain';

import { mount } from '../testing/mount';
import { blockChartPaths } from '../workouts/block-chart';

import * as graph from './workout-graph';
import { WorkoutGraph, WorkoutStrip } from './WorkoutGraph';

vi.mock('../workouts/block-chart', async (importOriginal) => {
  const original = await importOriginal<typeof import('../workouts/block-chart')>();
  return { ...original, blockChartPaths: vi.fn(original.blockChartPaths) };
});

vi.mock('./workout-graph', async (importOriginal) => {
  const original = await importOriginal<typeof import('./workout-graph')>();
  return {
    ...original,
    workoutGraphPaths: vi.fn(original.workoutGraphPaths),
    workoutStripPaths: vi.fn(original.workoutStripPaths),
    // Called once on every render of the graph or the strip (`useDrawnInput`):
    // what #3662's render count reads.
    workoutGraphMemoKey: vi.fn(original.workoutGraphMemoKey),
  };
});

const TIMELINE = expandWorkout({
  name: 'test',
  blocks: [{ kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) }],
});

/** The same length, harder: what an accepted re-plan hands over. */
const REPLANNED = expandWorkout({
  name: 'test',
  blocks: [{ kind: 'steady', seconds: seconds(600), target: thresholdShare(0.7) }],
});

const SAMPLE = { at: 299, target: 150, power: 146, heartRate: 134, range: undefined };

/** Every field of the input, set — so a field the key leaves out is a field this misses. */
const FULL: Required<graph.WorkoutGraphInput> = {
  elapsedSeconds: 300,
  timeline: TIMELINE,
  holdingWatts: 150,
  thresholdWatts: 250,
  trace: [SAMPLE],
  replaced: [],
  hold: { reason: 'settling', target: 160 },
  rescue: { kind: 'relief' },
  status: 'running',
  hasControl: true,
  targetConfirmed: true,
  live: { power: 146, heartRate: 134 },
  raisedFromWatts: 120,
  ramping: false,
  refused: false,
  test: { stage: 'effort', effort: { endsAt: 900 }, coolDownStartsAt: 900 },
};

/** A different value for every field the key covers. */
const CHANGED: { readonly [K in keyof graph.WorkoutGraphInput]?: graph.WorkoutGraphInput[K] } = {
  elapsedSeconds: 301,
  holdingWatts: 151,
  thresholdWatts: 251,
  hold: { reason: 'settling', target: 161 },
  rescue: undefined,
  status: 'paused',
  hasControl: false,
  targetConfirmed: false,
  live: { power: 147, heartRate: 134 },
  raisedFromWatts: 121,
  ramping: true,
  refused: true,
  test: { stage: 'cool-down', effort: { endsAt: 400 }, coolDownStartsAt: 900 },
};

/** The three the component keys on by identity. */
const ARRAYS = ['timeline', 'trace', 'replaced'] as const;

describe('the memo key — #1313', () => {
  it('changes with every field of the input that is not one of the three arrays', () => {
    const fields = Object.keys(FULL).filter(
      (field) => !(ARRAYS as readonly string[]).includes(field),
    );
    expect(Object.keys(CHANGED).sort()).toEqual([...fields].sort());
    const key = graph.workoutGraphMemoKey(FULL);
    for (const field of fields) {
      const changed = { ...FULL, [field]: CHANGED[field as keyof typeof CHANGED] };
      expect(graph.workoutGraphMemoKey(changed), field).not.toBe(key);
    }
  });

  it('tells each reading apart, and an absent `live` from two readings that are not live', () => {
    const key = graph.workoutGraphMemoKey(FULL);
    expect(graph.workoutGraphMemoKey({ ...FULL, live: { power: 146, heartRate: 135 } })).not.toBe(
      key,
    );
    expect(graph.workoutGraphMemoKey({ ...FULL, live: undefined })).not.toBe(
      graph.workoutGraphMemoKey({ ...FULL, live: { power: undefined, heartRate: undefined } }),
    );
  });

  it('is the same for a new object with the same values', () => {
    expect(graph.workoutGraphMemoKey({ ...FULL })).toBe(graph.workoutGraphMemoKey(FULL));
  });
});

describe('the graph and the strip are worked out again only when what they read changes — #1313', () => {
  for (const [name, render, worked] of [
    ['the graph', WorkoutGraph, graph.workoutGraphPaths],
    ['the strip', WorkoutStrip, graph.workoutStripPaths],
  ] as const) {
    it(`${name}: not for a new snapshot of the same values, and again for a new value or a new trace`, async () => {
      const spy = vi.mocked(worked);
      const Component = render;
      const mounted = await mount(<Component workout={{ ...FULL }} />);
      const once = spy.mock.calls.length;
      expect(once).toBeGreaterThan(0);

      // A new object, as the controller hands over on every notification.
      await mounted.rerender(<Component workout={{ ...FULL }} />);
      await mounted.rerender(<Component workout={{ ...FULL }} />);
      expect(spy.mock.calls.length).toBe(once);

      // A new reading is drawn.
      await mounted.rerender(
        <Component workout={{ ...FULL, live: { power: 200, heartRate: 134 } }} />,
      );
      expect(spy.mock.calls.length).toBe(once + 1);
      // A new sample is a new trace, and is drawn.
      await mounted.rerender(
        <Component
          workout={{
            ...FULL,
            live: { power: 200, heartRate: 134 },
            trace: [SAMPLE, { ...SAMPLE, at: 300 }],
          }}
        />,
      );
      expect(spy.mock.calls.length).toBe(once + 2);
      mounted.unmount();
    });

    it(`${name}: again for a new plan, and again for a new outline of what a re-plan replaced, with every other value the same`, async () => {
      const spy = vi.mocked(worked);
      const Component = render;
      const mounted = await mount(<Component workout={{ ...FULL }} />);
      const once = spy.mock.calls.length;

      // An accepted re-plan: the player's plan is a new object, and nothing in
      // the key has moved (the clock is the same within the second).
      const replanned = { ...FULL, timeline: REPLANNED };
      await mounted.rerender(<Component workout={replanned} />);
      expect(spy.mock.calls.length).toBe(once + 1);
      await mounted.rerender(<Component workout={{ ...replanned }} />);
      expect(spy.mock.calls.length).toBe(once + 1);

      // What it replaced arrives as its own new array.
      await mounted.rerender(<Component workout={{ ...replanned, replaced: TIMELINE.segments }} />);
      expect(spy.mock.calls.length).toBe(once + 2);
      mounted.unmount();
    });
  }
});

/**
 * #3660: the plan's bands depend on the timeline and its scale, and on
 * nothing the clock moves. Ten ticks a second apart, each handed over four
 * times as the controller's notifications do: the graph is worked out once a
 * tick, and the bands are built ONCE, the same object every tick.
 */
describe('the plan’s bands are not built again on a tick — #3660', () => {
  it('ten snapshots a second apart: one build of the bands, one drawing a tick', async () => {
    const timeline = expandWorkout({
      name: 'ticking',
      blocks: [
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.9) },
      ],
    });
    const at = (elapsedSeconds: number, trace: readonly graph.WorkoutTraceSample[]) => ({
      elapsedSeconds,
      timeline,
      holdingWatts: 150,
      thresholdWatts: 250,
      trace,
      live: { power: 148, heartRate: undefined },
    });
    const built = vi.mocked(blockChartPaths);
    const drawn = vi.mocked(graph.workoutGraphPaths);
    const ofThisPlan = (): number =>
      built.mock.calls.filter(([segments]) => segments === timeline.segments).length;
    let commits = 0;
    const onRender = (): void => {
      commits += 1;
    };
    const before = drawn.mock.calls.length;
    let trace: readonly graph.WorkoutTraceSample[] = [];
    const mounted = await mount(
      <Profiler id="graph" onRender={onRender}>
        <WorkoutGraph workout={at(300, trace)} />
      </Profiler>,
    );
    const bands = drawn.mock.results.at(-1)?.value as graph.WorkoutGraphPaths | undefined;
    for (let tick = 1; tick <= 10; tick += 1) {
      trace = graph.withTraceSample(trace, { ...SAMPLE, at: 300 + tick });
      for (let notification = 0; notification < 4; notification += 1) {
        await mounted.rerender(
          <Profiler id="graph" onRender={onRender}>
            <WorkoutGraph workout={at(300 + tick, trace)} />
          </Profiler>,
        );
      }
      const latest = drawn.mock.results.at(-1)?.value as graph.WorkoutGraphPaths | undefined;
      // The same object, so the same path strings, tick after tick.
      expect(latest?.plan.blocks, `tick ${String(tick)}`).toBe(bands?.plan.blocks);
      expect(latest?.plan.nowFraction).toBeCloseTo((300 + tick) / 1200, 6);
    }
    // Worked out once for the mount and once a tick — not once a notification…
    expect(drawn.mock.calls.length - before).toBe(11);
    // …and the bands built once in all.
    expect(ofThisPlan()).toBe(1);
    // One commit per handing-over, never more.
    expect(commits).toBeLessThanOrEqual(1 + 10 * 4);
    mounted.unmount();
  });
});

/**
 * #3662: the HUD renders every animation frame, and hands the strip a new
 * workout about once a second (`GameView` copies it out each second). The
 * strip renders once a snapshot, never a frame, and its profile's zone paths
 * are the same strings, by reference, for every tick of one plan.
 */
describe('the HUD strip renders once a snapshot and never a frame — #3662', () => {
  it('600 HUD frames with one snapshot: one render; ten ticks: ten, the zones the same strings', async () => {
    const timeline = expandWorkout({
      name: 'frames',
      blocks: [
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(1.1) },
      ],
    });
    const at = (
      elapsedSeconds: number,
      trace: readonly graph.WorkoutTraceSample[],
    ): graph.WorkoutGraphInput => ({
      elapsedSeconds,
      timeline,
      holdingWatts: 150,
      thresholdWatts: 250,
      trace,
      live: { power: 148, heartRate: undefined },
    });
    /** The HUD: a parent that renders on every frame. */
    function Hud(props: {
      readonly frame: number;
      readonly workout: graph.WorkoutGraphInput;
    }): JSX.Element {
      return (
        <div data-frame={props.frame}>
          <WorkoutStrip workout={props.workout} />
        </div>
      );
    }
    const renders = vi.mocked(graph.workoutGraphMemoKey);
    const built = vi.mocked(graph.workoutStripPaths);
    let trace: readonly graph.WorkoutTraceSample[] = [{ ...SAMPLE, at: 300 }];
    let workout = at(300, trace);
    const before = renders.mock.calls.length;
    const mounted = await mount(<Hud frame={0} workout={workout} />);
    for (let frame = 1; frame < 600; frame += 1) {
      await mounted.rerender(<Hud frame={frame} workout={workout} />);
    }
    expect(renders.mock.calls.length - before).toBe(1);
    const first = built.mock.results.at(-1)?.value as graph.WorkoutStripPaths;
    for (let tick = 1; tick <= 10; tick += 1) {
      trace = graph.withTraceSample(trace, { ...SAMPLE, at: 300 + tick });
      workout = at(300 + tick, trace);
      // A second of frames on the one snapshot.
      for (let frame = 0; frame < 5; frame += 1) {
        await mounted.rerender(<Hud frame={600 + tick * 5 + frame} workout={workout} />);
      }
      const latest = built.mock.results.at(-1)?.value as graph.WorkoutStripPaths;
      expect(latest.profile.nowFraction).toBeCloseTo((300 + tick) / 1200, 6);
      expect(latest.profile.zones, `tick ${String(tick)}`).toBe(first.profile.zones);
    }
    expect(renders.mock.calls.length - before).toBe(11);
    mounted.unmount();
  });
});
