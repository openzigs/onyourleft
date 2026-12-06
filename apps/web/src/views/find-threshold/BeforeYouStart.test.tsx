// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * *Before you start*, driven through the real router — #3684.
 *
 * The step is drawn by `FindThresholdView` from the address, as the shell
 * draws it, so a number typed is a change of `location.hash` that comes back
 * through `matchHash`. What is asserted is what a rider reads and where the
 * primary goes: the protocol sentence, the starting point and its reason, and
 * the Ride screen's address the primary carries — read back as the Ride
 * screen reads it (`builtInRideFromQuery`, `startingPointBy`).
 */

import { kilograms, RAMP_TEST, seconds, unixSeconds, watts } from '@onyourleft/domain';
import { activityId, athleteId, type AthleteRecord } from '@onyourleft/store';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PRIMARY_BUTTON_SELECTOR } from '../../a11y/button-hierarchy';
import { stubAnalysis, type StubAnalysis, type StubAnalysisRide } from '../../analysis/testing';
import { matchHash } from '../../shell/routes';
import { useRoute } from '../../shell/useRoute';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../../testing/mount';
import { protocolSentence } from '../../workout/test-protocol-text';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  startingPointBy,
} from '../../workouts/built-in-ride';
import {
  BACK_TO_QUESTIONS,
  CAUTION,
  GO_TO_RIDE,
  STARTING_POINT_HEADING,
  STOP_LINE,
} from '../../workouts/find-threshold/text';
import { EMPTY_TAILOR_DRAFT } from '../../workouts/tailor';
import { FindThresholdView } from '../FindThresholdView';
import { THRESHOLD_TEMPLATES } from './BeforeYouStart';

const OWNER = athleteId('athlete-a');
const NOW = 1_800_000_000;
const STEP =
  '#/workouts/find-threshold?riding=now-and-then&paced=no&time=half-hour&test=ramp&step=ready';

let mounted: Mounted | undefined;

beforeEach(() => {
  globalThis.location.hash = STEP;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

function athlete(fields: Partial<AthleteRecord> = {}): AthleteRecord {
  return { id: OWNER, displayName: 'A', createdAt: unixSeconds(1), ...fields };
}

/** One ride three days before {@link NOW}, holding `power` W for 21 minutes. */
const rideAt = (power: number): StubAnalysisRide => ({
  activity: {
    id: activityId(`ride-${String(power)}`),
    owner: OWNER,
    name: 'Tuesday',
    startedAt: unixSeconds(NOW - 3 * 86_400),
    startedAtTimeZone: 'UTC',
  } as never,
  power: Array.from({ length: 1260 }, () => watts(power)),
});

function Routed(props: {
  readonly analysis: StubAnalysis | undefined;
  readonly templates?: typeof THRESHOLD_TEMPLATES;
}): JSX.Element {
  const match = useRoute();
  return (
    <FindThresholdView
      analysis={props.analysis}
      query={match.query}
      now={() => NOW}
      templates={props.templates}
    />
  );
}

async function open(
  analysis: StubAnalysis | undefined,
  templates?: typeof THRESHOLD_TEMPLATES,
): Promise<StubAnalysis | undefined> {
  mounted = await mount(<Routed analysis={analysis} templates={templates} />);
  for (let turn = 0; turn < 50 && document.querySelector('[data-oyl-rides-read]') === null; turn++)
    await settle();
  for (let turn = 0; turn < 3; turn += 1) await settle();
  return analysis;
}

const step = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-oyl-before-you-start]');
const sentence = (): string => document.querySelector('[data-oyl-protocol]')?.textContent ?? '';
const startingPointSection = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-oyl-your-starting-point]');
const primary = (): HTMLElement | undefined =>
  queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR)[0];
const field = (): HTMLInputElement => {
  const found = document.querySelector<HTMLInputElement>('input[type="number"]');
  if (found === null) throw new Error('no starting point field');
  return found;
};

/** Type into the field as a rider does, and let the address come back through the router. */
async function type(value: string): Promise<void> {
  await typeInto(field(), value);
  for (let turn = 0; turn < 3; turn += 1) await settle();
}

/** Links on the step that lead to the Ride screen. */
const rideLinks = (): HTMLAnchorElement[] =>
  queryAll<HTMLAnchorElement>(document, 'a').filter(
    (each) => matchHash(each.getAttribute('href') ?? '').route.id === 'ride',
  );

describe('Before you start — #3684', () => {
  it('with a threshold of 250 W: the ramp in those watts, no starting point, no `from`', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ thresholdPower: watts(250) })));
    expect(step()?.querySelector('h2')?.textContent).toBe('Before you start: Ramp test');
    expect(sentence()).toBe(
      "Ramp test: after the warm-up the target goes up by 15 W each minute, from 150 W. Ride until you can't hold it, then press Stop the test.",
    );
    expect(startingPointSection()).toBeNull();
    expect(document.body.textContent).not.toContain(STARTING_POINT_HEADING);
    expect(primary()?.textContent).toBe(GO_TO_RIDE);
    expect(primary()?.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT),
    );
  });

  it('with no threshold, 75 kg, riding now and then: 150 W from the answers and the weight', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ mass: kilograms(75) })));
    // The owner's ruling on #3797 (2026-12-06), so the watts are not read as a threshold.
    expect(startingPointSection()?.querySelector('h3')?.textContent).toBe('Where the test starts');
    expect(startingPointSection()?.textContent).toContain(
      '150 W, from your answers and your weight.',
    );
    // Every step is exactly 9 W, so no "about".
    expect(sentence()).toContain('goes up by 9 W each minute, from 90 W.');
    expect(sentence()).not.toContain('about');
    expect(primary()?.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts(150)),
    );
  });

  it('with no threshold and rides that estimate 228 W: 230 W from the rides', async () => {
    // The `riding` answer pressed on the questions, as `goWithin` marks it.
    globalThis.history.replaceState({ oylRidingChosenHere: 'now-and-then' }, '');
    await open(stubAnalysis(OWNER, [rideAt(240)], athlete({ mass: kilograms(75) })));
    expect(startingPointSection()?.textContent).toContain('230 W, from your rides.');
    expect(primary()?.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts(230)),
    );
  });

  it('from a link’s answer, the rides’ 230 W is over a link’s ceiling: the weight’s 150 W instead', async () => {
    globalThis.history.replaceState(null, '');
    await open(stubAnalysis(OWNER, [rideAt(240)], athlete({ mass: kilograms(75) })));
    expect(startingPointSection()?.textContent).toContain(
      '150 W, from your answers and your weight.',
    );
  });

  it('typed 165: the address, the sentence and the primary follow, and a reload keeps it', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ mass: kilograms(75) })));
    await type('165');
    expect(globalThis.location.hash).toBe(`${STEP}&from=165`);
    expect(sentence()).toBe(protocolSentence('ramp', 'before', watts(165)));
    expect(sentence()).toContain('from 99 W');
    expect(startingPointSection()?.textContent).toContain('165 W, the number you typed.');
    const href = hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts(165));
    expect(primary()?.getAttribute('href')).toBe(href);

    // A reload: the same address, drawn afresh.
    mounted?.unmount();
    await open(stubAnalysis(OWNER, [], athlete({ mass: kilograms(75) })));
    expect(field().value).toBe('165');
    expect(sentence()).toContain('from 99 W');
    expect(primary()?.getAttribute('href')).toBe(href);
  });

  it('typed 600: the reason beside the field, and no link to the Ride screen anywhere', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ mass: kilograms(75) })));
    await type('600');
    const reason = document.querySelector('[data-oyl-starting-point-refused]');
    expect(reason?.textContent).toBe(
      'A starting point must be a number of watts from 50 to 500 W.',
    );
    expect(rideLinks()).toEqual([]);
    // The primary is still drawn, as a button that cannot act, described by the reason.
    const disabled = primary();
    expect(disabled?.tagName).toBe('BUTTON');
    expect(disabled?.getAttribute('aria-disabled')).toBe('true');
    expect(disabled?.getAttribute('aria-describedby')).toBe(reason?.id);
    const before = globalThis.location.hash;
    if (disabled !== undefined) await activateWithKeyboard(disabled);
    expect(globalThis.location.hash).toBe(before);
    // Fixed, the link is back.
    await type('160');
    expect(document.querySelector('[data-oyl-starting-point-refused]')).toBeNull();
    expect(rideLinks()).toHaveLength(1);
  });

  it('says the caution, then the stop line, before the primary in the reading order', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ thresholdPower: watts(250) })));
    const caution = document.querySelector('[data-oyl-caution]');
    const stop = document.querySelector('[data-oyl-stop-line]');
    const go = primary();
    expect(caution?.textContent).toBe(CAUTION);
    expect(stop?.textContent).toBe(STOP_LINE);
    if (caution === null || stop === null || go === undefined) throw new Error('missing');
    expect(caution.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says the time from the template’s own seconds: a longer warm-up, a longer sentence', async () => {
    const [warmUp] = RAMP_TEST.template.warmUp;
    if (warmUp?.kind !== 'ramp') throw new Error('the warm-up is not a ramp');
    await open(stubAnalysis(OWNER, [], athlete({ thresholdPower: watts(250) })), {
      ...THRESHOLD_TEMPLATES,
      ramp: { ...RAMP_TEST.template, warmUp: [{ ...warmUp, seconds: seconds(600) }] },
    });
    expect(document.querySelector('[data-oyl-time]')?.textContent).toContain('a 10-minute warm-up');
  });

  it('a number typed here is sent as the app’s; the same number in a link is a link’s', async () => {
    // 300 W with no threshold is over a link's 200 W ceiling and inside the typed bounds.
    await open(stubAnalysis(OWNER, [], athlete()));
    await type('300');
    const href = hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts(300));
    const ride = builtInRideFromQuery(matchHash(href).query);
    if (ride === undefined) throw new Error('no ride');
    const go = primary();
    if (go === undefined) throw new Error('no primary');
    const plain = new MouseEvent('click', { bubbles: true, cancelable: true });
    go.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(globalThis.location.hash).toBe(href);
    expect(startingPointBy(ride, globalThis.history.state)).toBe('app');
    for (let turn = 0; turn < 3; turn += 1) await settle();

    // The same step opened from a link that carries `from=300`: not the rider's typing.
    mounted?.unmount();
    globalThis.history.replaceState(null, '');
    globalThis.location.hash = `${STEP}&from=300`;
    await open(stubAnalysis(OWNER, [], athlete()));
    const linkGo = primary();
    if (linkGo === undefined) throw new Error('no primary');
    expect(linkGo.getAttribute('href')).toBe(href);
    const press = new MouseEvent('click', { bubbles: true, cancelable: true });
    linkGo.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(false);
    // The browser's own navigation for that press lands as a task.
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(globalThis.location.hash).toBe(href);
    expect(startingPointBy(ride, globalThis.history.state)).toBe('link');
  });

  it('a link’s starting point stays a link’s after a nudge or an edit of it', async () => {
    const stepper = (name: string): HTMLElement => {
      const found = queryAll<HTMLElement>(document, 'button').find(
        (each) => each.getAttribute('aria-label') === name,
      );
      if (found === undefined) throw new Error(`no ${name}`);
      return found;
    };
    const ridden = (watts: number): ReturnType<typeof builtInRideFromQuery> =>
      builtInRideFromQuery(
        matchHash(hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts as never))
          .query,
      );
    // The stepper's Decrease on a link's `from=500`: 495 W, still the link's.
    globalThis.location.hash = `${STEP}&from=500`;
    await open(stubAnalysis(OWNER, [], athlete()));
    await activateWithKeyboard(stepper('Decrease starting point'));
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(field().value).toBe('495');
    const ride = ridden(495);
    if (ride === undefined) throw new Error('no ride');
    const go = primary();
    if (go === undefined) throw new Error('no primary');
    go.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(startingPointBy(ride, globalThis.history.state)).toBe('link');

    // Erasing one character of a link's value and retyping it: still the link's.
    mounted?.unmount();
    globalThis.history.replaceState(null, '');
    globalThis.location.hash = `${STEP}&from=500`;
    await open(stubAnalysis(OWNER, [], athlete()));
    await type('50');
    await type('500');
    const again = primary();
    if (again === undefined) throw new Error('no primary');
    again.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    for (let turn = 0; turn < 3; turn += 1) await settle();
    const same = ridden(500);
    if (same === undefined) throw new Error('no ride');
    expect(startingPointBy(same, globalThis.history.state)).toBe('link');
  });

  it('Back to the questions keeps the three answers and drops the step', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ thresholdPower: watts(250) })));
    const back = queryAll<HTMLAnchorElement>(document, 'a').find(
      (each) => each.textContent === BACK_TO_QUESTIONS,
    );
    if (back === undefined) throw new Error('no Back');
    expect(back.className).toContain('oyl-button--secondary');
    await activateWithKeyboard(back);
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(globalThis.location.hash).toBe(
      '#/workouts/find-threshold?riding=now-and-then&paced=no&time=half-hour',
    );
    expect(step()).toBeNull();
    expect(document.querySelector('[data-oyl-suggestion]')).not.toBeNull();
  });

  it('is not drawn for the 20-minute test while it cannot be ridden as written (#3686)', async () => {
    globalThis.location.hash = STEP.replace('test=ramp', 'test=twenty-minute');
    await open(stubAnalysis(OWNER, [], athlete({ thresholdPower: watts(250) })));
    expect(step()).toBeNull();
    expect(document.querySelector('fieldset')).not.toBeNull();
  });

  it('is not drawn until the three questions are answered', async () => {
    globalThis.location.hash = '#/workouts/find-threshold?riding=now-and-then&test=ramp&step=ready';
    await open(stubAnalysis(OWNER, [], athlete({ thresholdPower: watts(250) })));
    expect(step()).toBeNull();
  });

  it('writes nothing and starts nothing, typed or not', async () => {
    const analysis = await open(stubAnalysis(OWNER, [], athlete({ mass: kilograms(75) })));
    await type('165');
    await type('600');
    expect(analysis?.thresholdWrites).toEqual([]);
    expect(matchHash(globalThis.location.hash).route.id).toBe('find-threshold');
  });

  it('has one primary, typed, refused or neither', async () => {
    await open(stubAnalysis(OWNER, [], athlete({ mass: kilograms(75) })));
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)).toHaveLength(1);
    await type('600');
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)).toHaveLength(1);
  });
});

describe('the 20-minute test’s step, once it can be ridden (#3686)', () => {
  it('says the test’s own time and that the trainer holds no target in the effort', async () => {
    globalThis.location.hash =
      '#/workouts/find-threshold?riding=trains-or-races&paced=well&time=hour&test=twenty-minute&step=ready';
    mounted = await mount(
      <FindThresholdView
        analysis={undefined}
        query="riding=trains-or-races&paced=well&time=hour&test=twenty-minute&step=ready"
        context={{ selfPacedRideable: true }}
      />,
    );
    await settle();
    expect(step()?.querySelector('h2')?.textContent).toBe('Before you start: 20-minute test');
    expect(document.querySelector('[data-oyl-time]')?.textContent).toBe(
      'About 50 minutes: a warm-up with 3 hard minutes in it, 20 minutes at your own pace, then a cool-down.',
    );
    expect(step()?.textContent).toContain('During the 20 minutes it holds no target');
    // No store, so no threshold: the answer's own starting point.
    expect(startingPointSection()?.textContent).toContain('200 W, from your answers.');
  });
});
