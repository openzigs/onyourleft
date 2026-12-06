// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Find your threshold, driven through the real router — #3683.
 *
 * The screen is rendered by a component that reads `useRoute()`, as
 * `AppShell` does, so a radio pressed here is a change of `location.hash`
 * that comes back through `matchHash` as the query the screen draws from.
 * What is asserted is what a rider sees: the radios checked, the suggestion
 * drawn, and the links in it.
 */

import { kilograms, RAMP_TEST, seconds, unixSeconds, watts } from '@onyourleft/domain';
import { activityId, athleteId, type AthleteRecord } from '@onyourleft/store';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis, type StubAnalysis, type StubAnalysisRide } from '../analysis/testing';
import type { RideController } from '../ride/controller';
import { ridingSnapshot, stubRideController } from '../ride/testing';
import { FIND_THRESHOLD_ROUTE, hrefFor, matchHash } from '../shell/routes';
import { useRoute } from '../shell/useRoute';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  startingPointBy,
} from '../workouts/built-in-ride';
import {
  CHOOSE_OTHER,
  FIND_IT_BEFORE,
  FIND_IT_LINK,
  GO_TO_RIDE,
  NEXT_BEFORE_YOU_START,
  PACED_CHOICES,
  RETEST_LINK,
  RIDING_CHOICES,
  SUGGESTION_HEADING,
  TIME_CHOICES,
  TWENTY_MINUTE_NOT_OFFERED_NOTE,
} from '../workouts/find-threshold/text';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { workoutStub } from '../workouts/testing';
import { THRESHOLD_TEMPLATES } from './find-threshold/BeforeYouStart';
import { FindThresholdView } from './FindThresholdView';
import { RideView } from './RideView';
import { WorkoutsView } from './WorkoutsView';

const OWNER = athleteId('athlete-a');

let mounted: Mounted | undefined;

beforeEach(() => {
  globalThis.location.hash = '#/workouts/find-threshold';
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

/** The screen as the shell renders it: from the address. */
function Routed({ analysis }: { readonly analysis: StubAnalysis | undefined }): JSX.Element {
  const match = useRoute();
  return <FindThresholdView analysis={analysis} query={match.query} now={() => 1_800_000_000} />;
}

function athlete(thresholdPower?: number): AthleteRecord {
  return {
    id: OWNER,
    displayName: 'A',
    createdAt: unixSeconds(1),
    ...(thresholdPower === undefined ? {} : { thresholdPower: watts(thresholdPower) }),
  };
}

async function open(analysis: StubAnalysis | undefined = stubAnalysis(OWNER, [], athlete())) {
  mounted = await mount(<Routed analysis={analysis} />);
  await settle();
  await settle();
  return analysis;
}

function radio(name: string, label: string): HTMLInputElement {
  const found = queryAll<HTMLLabelElement>(document, `fieldset[data-oyl-question="${name}"] label`)
    .find((each) => each.textContent === label)
    ?.querySelector('input');
  if (found === null || found === undefined) throw new Error(`no answer “${label}”`);
  return found;
}

function checked(): string[] {
  return queryAll<HTMLInputElement>(document, 'input[type="radio"]')
    .filter((each) => each.checked)
    .map((each) => `${each.name}=${each.value}`);
}

function suggestion(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-oyl-suggestion]');
}

const label = <T extends string>(choices: readonly (readonly [T, string])[], key: T): string =>
  choices.find(([each]) => each === key)?.[1] ?? '';

/** Answer the three questions on the screen, as the rider does: by pressing the radios. */
async function answerHere(
  riding: (typeof RIDING_CHOICES)[number][0] = 'most-weeks',
): Promise<void> {
  await activateWithKeyboard(radio('riding', label(RIDING_CHOICES, riding)));
  await settle();
  await activateWithKeyboard(radio('paced', label(PACED_CHOICES, 'well')));
  await settle();
  await activateWithKeyboard(radio('time', label(TIME_CHOICES, 'hour')));
  for (let turn = 0; turn < 3; turn += 1) await settle();
}

/** Press the suggestion's *Next: before you start*, as a rider does, and wait for the step — #3684. */
async function pressNext(): Promise<void> {
  const next = queryAll<HTMLAnchorElement>(document, 'a').find(
    (each) => each.textContent === NEXT_BEFORE_YOU_START,
  );
  if (next === undefined) throw new Error('no Next');
  await activateWithKeyboard(next);
  for (let turn = 0; document.querySelector('[data-oyl-before-you-start]') === null; turn += 1) {
    if (turn > 20) throw new Error('the step was never drawn');
    await settle();
  }
  for (let turn = 0; turn < 3; turn += 1) await settle();
}

/** The browser's Back, until the address is `hash`. */
async function backTo(hash: string): Promise<void> {
  for (let turn = 0; globalThis.location.hash !== hash; turn += 1) {
    if (turn > 10) throw new Error(`never back at ${hash}`);
    globalThis.history.back();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
    await settle();
  }
  for (let turn = 0; turn < 3; turn += 1) await settle();
}

describe('Find your threshold — #3683', () => {
  it('answers the three questions by keyboard; the suggestion appears and the address holds them', async () => {
    await open();
    expect(suggestion()).toBeNull();

    await activateWithKeyboard(radio('riding', label(RIDING_CHOICES, 'most-weeks')));
    await settle();
    expect(suggestion()).toBeNull();
    await activateWithKeyboard(radio('paced', label(PACED_CHOICES, 'well')));
    await settle();
    expect(suggestion()).toBeNull();
    await activateWithKeyboard(radio('time', label(TIME_CHOICES, 'hour')));
    await settle();

    expect(globalThis.location.hash).toBe(
      '#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour',
    );
    expect(checked()).toEqual(['riding=most-weeks', 'paced=well', 'time=hour']);
    // The radio pressed keeps focus: the suggestion does not take it.
    expect(document.activeElement).toBe(radio('time', label(TIME_CHOICES, 'hour')));
    const shown = suggestion();
    expect(shown?.querySelector('h2')?.textContent).toBe(SUGGESTION_HEADING);
    // Not live: it is read on, never announced over the rider's answers.
    expect(shown?.getAttribute('aria-live')).toBeNull();
    expect(shown?.querySelectorAll('[aria-live], [role="status"]')).toHaveLength(0);
    // The 20-minute test cannot be ridden self-paced yet (#3686), so the ramp, and no other.
    expect(queryAll(shown ?? document, 'h3').map((each) => each.textContent)).toEqual([
      'Ramp test · about 30 minutes',
      'Or: 20-minute test · about 50 minutes',
    ]);
    expect(shown?.textContent).toContain(TWENTY_MINUTE_NOT_OFFERED_NOTE);
    const links = queryAll<HTMLAnchorElement>(shown ?? document, 'a');
    expect(links.map((each) => each.textContent)).toEqual([NEXT_BEFORE_YOU_START]);
    expect(links.map((each) => each.textContent)).not.toContain(CHOOSE_OTHER);
    // #3684: to the Before you start step for the suggested test, never
    // straight to the Ride screen.
    expect(links[0]?.getAttribute('href')).toBe(
      '#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour&test=ramp&step=ready',
    );
    // The screen's one primary, in every state (#668's rule).
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)).toEqual([links[0]]);
  });

  it('once the 20-minute test can be ridden (#3686), suggests it, and the ramp is a secondary choice', async () => {
    globalThis.location.hash =
      '#/workouts/find-threshold?riding=trains-or-races&paced=well&time=hour';
    mounted = await mount(
      <FindThresholdView
        analysis={undefined}
        query="riding=trains-or-races&paced=well&time=hour"
        context={{ selfPacedRideable: true }}
      />,
    );
    await settle();
    const shown = suggestion();
    expect(queryAll(shown ?? document, 'h3').map((each) => each.textContent)).toEqual([
      '20-minute test · about 50 minutes',
      'Or: Ramp test · about 30 minutes',
    ]);
    const choose = queryAll<HTMLAnchorElement>(shown ?? document, 'a').find(
      (each) => each.textContent === CHOOSE_OTHER,
    );
    // #3684: the other test's own Before you start step.
    expect(choose?.getAttribute('href')).toBe(
      '#/workouts/find-threshold?riding=trains-or-races&paced=well&time=hour&test=ramp&step=ready',
    );
    // A secondary: the screen still has one primary, the suggested test's.
    expect(choose?.className).toContain('oyl-button--secondary');
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)).toHaveLength(1);
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)[0]?.textContent).toBe(NEXT_BEFORE_YOU_START);
  });

  it('says each test’s length from its template, as the step’s Time does — owner’s ruling on #3797', async () => {
    // A ramp whose warm-up is two minutes longer and a 20-minute test whose
    // cool-down is ten minutes longer: both headings follow, with no number typed.
    const [warmUp] = RAMP_TEST.template.warmUp;
    const [coolDown] = THRESHOLD_TEMPLATES['twenty-minute'].coolDown;
    if (warmUp === undefined || coolDown?.kind !== 'ramp') {
      throw new Error('no warm-up, or the cool-down is not a ramp');
    }
    const templates = {
      ramp: { ...RAMP_TEST.template, warmUp: [{ ...warmUp, seconds: seconds(600) }] },
      'twenty-minute': {
        ...THRESHOLD_TEMPLATES['twenty-minute'],
        coolDown: [{ ...coolDown, seconds: seconds(coolDown.seconds + 600) }],
      },
    };
    globalThis.location.hash =
      '#/workouts/find-threshold?riding=now-and-then&paced=no&time=half-hour';
    mounted = await mount(
      <FindThresholdView
        analysis={undefined}
        query="riding=now-and-then&paced=no&time=half-hour"
        templates={templates}
      />,
    );
    await settle();
    expect(queryAll(suggestion() ?? document, 'h3').map((each) => each.textContent)).toEqual([
      'Ramp test · about 35 minutes',
      'Or: 20-minute test · about 60 minutes',
    ]);
  });

  it('a plain press marks the entry as the app’s; a press for a new tab is left to the browser — #3746', async () => {
    await open(undefined);
    await answerHere();
    await pressNext();
    const answered = globalThis.location.hash;
    const go = queryAll<HTMLAnchorElement>(document, PRIMARY_BUTTON_SELECTOR)[0];
    if (go === undefined) throw new Error('no primary');
    const href = hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts(160));
    expect(go.getAttribute('href')).toBe(href);
    const ride = builtInRideFromQuery(matchHash(href).query);
    if (ride === undefined) throw new Error('no ride');

    for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const) {
      const press = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true });
      go.dispatchEvent(press);
      expect(press.defaultPrevented, modifier).toBe(false);
    }
    const middle = new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 });
    go.dispatchEvent(middle);
    expect(middle.defaultPrevented).toBe(false);
    // The browser's own navigations for those presses land as a task.
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(globalThis.location.hash).toBe(href);
    expect(startingPointBy(ride, globalThis.history.state)).toBe('link');

    // Back to the answers the rider pressed, whose entry keeps its mark.
    await backTo(answered);
    const again = queryAll<HTMLAnchorElement>(document, PRIMARY_BUTTON_SELECTOR)[0];
    if (again === undefined) throw new Error('no primary after Back');
    const plain = new MouseEvent('click', { bubbles: true, cancelable: true });
    again.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(globalThis.location.hash).toBe(href);
    expect(startingPointBy(ride, globalThis.history.state)).toBe('app');
    for (let turn = 0; turn < 3; turn += 1) await settle();
  });

  it('a reload at that address shows the same suggestion with the same radios checked', async () => {
    globalThis.location.hash =
      '#/workouts/find-threshold?riding=now-and-then&paced=no&time=half-hour';
    await open();
    expect(checked()).toEqual(['riding=now-and-then', 'paced=no', 'time=half-hour']);
    expect(suggestion()?.querySelector('h3')?.textContent).toBe('Ramp test · about 30 minutes');
  });

  it('shows no suggestion while an answer is missing, or unknown', async () => {
    globalThis.location.hash = '#/workouts/find-threshold?riding=expert&paced=well&time=hour';
    await open();
    expect(checked()).toEqual(['paced=well', 'time=hour']);
    expect(suggestion()).toBeNull();
    expect(document.body.textContent).not.toContain(SUGGESTION_HEADING);
  });

  it('says the threshold the rider has set, and nothing where none is', async () => {
    await open(stubAnalysis(OWNER, [], athlete(220)));
    expect(document.body.textContent).toContain('Yours is set to 220 W.');
    mounted?.unmount();
    await open(stubAnalysis(OWNER, [], athlete()));
    expect(document.body.textContent).not.toContain('Yours is set to');
  });

  it('works with no store at all: the questions and the suggestion, and nothing read', async () => {
    globalThis.location.hash = '#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour';
    await open(undefined);
    expect(suggestion()).not.toBeNull();
    expect(document.querySelector('[data-oyl-history-offer]')).toBeNull();
  });

  it('writes nothing by itself, answered or not', async () => {
    globalThis.location.hash = '#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour';
    const analysis = await open();
    expect(analysis?.thresholdWrites).toEqual([]);
  });
});

describe('the primary leads to a Ride, never back here — #3683 with #3682', () => {
  /** This screen and the Ride screen, each drawn from the address as the shell draws them. */
  function Shell({
    analysis,
    controller,
  }: {
    readonly analysis: StubAnalysis;
    readonly controller: RideController;
  }): JSX.Element {
    const match = useRoute();
    return match.route.id === 'ride' ? (
      <RideView
        controller={controller}
        workouts={workoutStub(OWNER)}
        analysis={analysis}
        query={match.query}
      />
    ) : (
      <FindThresholdView analysis={analysis} query={match.query} now={() => 1_800_000_000} />
    );
  }

  const primary = (): HTMLAnchorElement | undefined =>
    queryAll<HTMLAnchorElement>(document, PRIMARY_BUTTON_SELECTOR).find(
      (each) => each.textContent === GO_TO_RIDE,
    );
  const rideTest = (): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(document, 'button').find(
      (each) => each.textContent === 'Ride Ramp test',
    );

  /** One ride three days before the screen's `now`, holding `power` W for 21 minutes. */
  const rideAt = (power: number): StubAnalysisRide => ({
    activity: {
      id: activityId(`ride-${String(power)}`),
      owner: OWNER,
      name: 'Tuesday',
      startedAt: unixSeconds(1_800_000_000 - 3 * 86_400),
      startedAtTimeZone: 'UTC',
    } as never,
    power: Array.from({ length: 1260 }, () => watts(power)),
  });

  /**
   * Answer here and follow the primary. `answered` `'here'` presses the
   * radios, as a rider does; `'in a link'` opens the screen at an address
   * that already holds the answers (#3771's review).
   */
  async function follow(
    record: AthleteRecord,
    rides: readonly StubAnalysisRide[] = [],
    answered: 'here' | 'in a link' = 'here',
    riding: (typeof RIDING_CHOICES)[number][0] = 'most-weeks',
  ) {
    globalThis.location.hash =
      answered === 'here'
        ? '#/workouts/find-threshold'
        : `#/workouts/find-threshold?riding=${riding}&paced=well&time=hour`;
    // A controllable trainer, as `RideBuiltIn.test.tsx` gives the Ride screen,
    // so its *Ride* is drawn for whatever the address offers.
    const stub = stubRideController(ridingSnapshot());
    const analysis = stubAnalysis(OWNER, rides, record);
    mounted = await mount(<Shell analysis={analysis} controller={stub.controller} />);
    for (let turn = 0; turn < 5; turn += 1) await settle();
    if (answered === 'here') await answerHere(riding);
    // The six weeks of rides are read too, before the primary is followed.
    for (let turn = 0; document.querySelector('[data-oyl-rides-read]') === null; turn += 1) {
      if (turn > 50) throw new Error('the rides were never read');
      await settle();
    }
    // #3684: through the Before you start step.
    await pressNext();
    const link = primary();
    if (link === undefined) throw new Error('no primary');
    await activateWithKeyboard(link);
    for (let turn = 0; turn < 5; turn += 1) await settle();
    return { stub, analysis };
  }

  it('with no threshold: the Ride screen offers the suggested test from its starting point, and Ride rides it', async () => {
    const { stub } = await follow(athlete());
    expect(matchHash(globalThis.location.hash).route.id).toBe('ride');
    expect(globalThis.location.hash).toContain('from=160');
    // Not the refusal that links back to this screen.
    expect(document.querySelector('[data-oyl-starting-point]')?.textContent).toContain('160 W');
    const ride = rideTest();
    expect(ride).toBeDefined();
    await activateWithKeyboard(ride as HTMLButtonElement);
    await settle();
    expect(stub.calls.startWorkout).toEqual(['Ramp test']);
    expect(stub.calls.startWorkoutWith[0]?.thresholdPower).toBe(160);
    expect(stub.calls.startWorkoutWith[0]?.choices).toMatchObject({ against: 'starting-point' });
  });

  it('with a threshold: no starting point, and the test is ridden from the rider’s own', async () => {
    const { stub } = await follow(athlete(230));
    expect(globalThis.location.hash).not.toContain('from=');
    const ride = rideTest();
    expect(ride).toBeDefined();
    await activateWithKeyboard(ride as HTMLButtonElement);
    await settle();
    expect(stub.calls.startWorkoutWith[0]?.thresholdPower).toBe(230);
  });

  it('takes the starting point from the rider’s rides first, under the ceiling', async () => {
    // 180 W for 21 minutes: the rides give 170 W, which the link carries
    // ahead of the 70 kg mass's 175 W and the answer's 160 W.
    await follow({ ...athlete(), mass: kilograms(70) }, [rideAt(180)]);
    expect(globalThis.location.hash).toContain('from=170');
    expect(rideTest()).toBeDefined();
  });

  it('takes the rides’ starting point over 200 W too: the screen’s own is not held to a link’s ceiling — #3746', async () => {
    // 240 W for 21 minutes gives 228 W from the rides, over the 200 W a
    // link may carry with no threshold set. This screen worked it out, so
    // the Ride screen offers it, and Ride rides it.
    const { stub } = await follow({ ...athlete(), mass: kilograms(70) }, [rideAt(240)]);
    expect(globalThis.location.hash).toContain('from=230');
    const ride = rideTest();
    expect(ride).toBeDefined();
    await activateWithKeyboard(ride as HTMLButtonElement);
    await settle();
    expect(stub.calls.startWorkoutWith[0]?.thresholdPower).toBe(230);
    expect(stub.calls.startWorkoutWith[0]?.choices).toMatchObject({ against: 'starting-point' });
  });

  it('carries no starting point until the rider’s record is read, then the one it gives', async () => {
    // A rider with a threshold must not be sent one while it is still being read.
    let answer: (record: AthleteRecord) => void = () => undefined;
    const base = stubAnalysis(OWNER, [], athlete());
    const slow: StubAnalysis = {
      ...base,
      store: {
        ...base.store,
        getAthlete: () =>
          new Promise<AthleteRecord | undefined>((resolve) => {
            answer = resolve;
          }),
      },
    };
    globalThis.location.hash =
      '#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour&test=ramp&step=ready';
    mounted = await mount(<Routed analysis={slow} />);
    await settle();
    expect(primary()?.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT),
    );
    answer(athlete());
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(primary()?.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT, watts(160)),
    );
  });

  it('a starting point from mass over a link’s 200 W ceiling is offered as it is, never clamped — #3746', async () => {
    // 90 kg × 2.5 W/kg is 225 W, which the Ride screen refuses from a link
    // with no threshold set, and offers from this screen.
    await follow({ ...athlete(), mass: kilograms(90) });
    expect(globalThis.location.hash).toContain('from=225');
    expect(document.querySelector('[data-oyl-starting-point]')?.textContent).toContain('225 W');
    expect(rideTest()).toBeDefined();
    mounted?.unmount();
    // Under it, the mass's own: 70 kg × 2.5 is 175 W.
    await follow({ ...athlete(), mass: kilograms(70) });
    expect(globalThis.location.hash).toContain('from=175');
    expect(rideTest()).toBeDefined();
  });
});

describe('the way in from the Workouts screen — #3683', () => {
  /** The Workouts screen's built-in list, with or without a threshold set. */
  async function builtIns(query: string, thresholdPower?: number): Promise<HTMLElement | null> {
    globalThis.location.hash = `#/workouts?${query}`;
    mounted = await mount(
      <WorkoutsView
        port={workoutStub(OWNER)}
        query={query}
        selected={undefined}
        analysis={stubAnalysis(OWNER, [], athlete(thresholdPower))}
      />,
    );
    await settle();
    await settle();
    return document.querySelector<HTMLElement>('[data-oyl-find-threshold-aside]');
  }

  it('puts a link to Find your threshold beside the list’s caption for a rider with none set', async () => {
    const line = await builtIns('list=built-in');
    expect(line?.textContent).toBe(`${FIND_IT_BEFORE} ${FIND_IT_LINK}`);
    expect(line?.querySelector('a')?.getAttribute('href')).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
    // The owner's ruling of 2026-12-05 on #3721: on the caption's own line,
    // and not in the name the caption gives the list.
    const caption = line?.closest('p');
    const list = document.querySelector('[data-oyl-built-ins] ul[aria-labelledby]');
    const name = document.getElementById(list?.getAttribute('aria-labelledby') ?? '');
    expect(caption?.contains(name ?? null)).toBe(true);
    expect(name?.textContent).not.toContain(FIND_IT_BEFORE);
    expect(name?.textContent).not.toContain(FIND_IT_LINK);
  });

  it('keeps it for a rider with none on the tests filter', async () => {
    const line = await builtIns('list=built-in&category=test');
    expect(line?.textContent).toBe(`${FIND_IT_BEFORE} ${FIND_IT_LINK}`);
  });

  it('leaves it out for a rider with a threshold, who has “Retest your threshold” on the tests filter only', async () => {
    expect(await builtIns('list=built-in', 230)).toBeNull();
    mounted?.unmount();
    // The owner's ruling of 2026-12-05 on #3721: a rider with a threshold
    // keeps a way in, in the same place, while the list is filtered to tests.
    const retest = await builtIns('list=built-in&category=test', 230);
    expect(retest?.textContent).toBe(RETEST_LINK);
    const link = retest?.querySelector('a');
    expect(link?.textContent).toBe(RETEST_LINK);
    expect(link?.getAttribute('href')).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
    const list = document.querySelector('[data-oyl-built-ins] ul[aria-labelledby]');
    const name = document.getElementById(list?.getAttribute('aria-labelledby') ?? '');
    expect(retest?.closest('p')?.contains(name ?? null)).toBe(true);
    expect(name?.textContent).not.toContain(RETEST_LINK);
  });
});
