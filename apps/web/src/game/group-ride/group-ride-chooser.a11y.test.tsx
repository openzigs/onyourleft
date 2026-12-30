// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The group ride's control on the picker — #3303, ADR 0101 D-1: its switch,
 * its speed box and its size select have names, are reached by keyboard, and
 * audit clean in each state a rider can meet:
 *
 * - off, with the hint the switch is described by;
 * - on, with the two controls;
 * - refused, where the reason is an alert **and** travels with the speed box
 *   and with *Ride* (`aria-describedby`, #255's rule);
 * - **not offered**, with a workout holding the trainer at a set power or the
 *   draft switched off: the switch is disabled and **its accessible
 *   description is the reason**, so a rider who reaches it hears why;
 * - on a loop, offered as on any other route (#3369);
 * - with a speed suggested from the rider's own solo rides (#3423): a named
 *   button, described by why it is suggested, reached by keyboard, that fills
 *   the box when pressed and never by itself.
 * - and in each, the speed box described by what its number is (#3447): the
 *   whole route's average, or each lap's on a loop.
 * - **while the group's plan is being made** (#3614): a polite live region
 *   says so, *Ride* is busy, unavailable and described by it, still reached
 *   by keyboard, and every other control still answers.
 */

import { act, type JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';

import { auditAccessibility, formatViolations, keyboardReachableElements } from '../../a11y/audit';
import {
  activateWithKeyboard,
  chooseOption,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../../testing/mount';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import { circuitRoute, northRoute } from '../route-fixtures-testing';
import { hrefForSettingsGroup } from '../../shell/routes';
import { COMPANY_TEXT } from '../StageChooser';
import { SOLO_DRAFT_STORAGE_KEY } from '../solo-draft-preference';
import { NO_GAME_TRAINER, type GameTrainerPort } from '../trainer-port';

import { speedFrom } from '../../units/format';

import {
  GROUP_RIDE_AVERAGE_TEXT,
  GROUP_RIDE_PLANNING_DELAY_MS,
  GROUP_RIDE_PLANNING_TEXT,
  GROUP_RIDE_STORAGE_KEY,
  GROUP_RIDE_UNAVAILABLE_TEXT,
  GROUP_WALKTHROUGH_OFFER_TEXT,
} from './choice';
import { HeldPlanWorker } from './plan-worker-testing';

const ROUTE: RidableRoute = {
  id: 'a',
  name: 'Level road',
  profile: northRoute(2_000, () => 0),
  attempts: 0,
};

/** A loop of the rider's own, on which a group ride is offered, lap after lap (#3369). */
const LOOP: RidableRoute = {
  id: 'loop',
  name: 'Loop',
  profile: circuitRoute(40, () => 0),
  attempts: 0,
};

/** The port, with the rider's solo pace for #3423's suggestion where `pace` is given. */
const portFor = (route: RidableRoute, pace?: number): GamePort => ({
  ...(pace === undefined ? {} : { groupRideSuggest: { soloPace: () => Promise.resolve(pace) } }),
  listRoutes: () => Promise.resolve([route]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(0), live: false, paired: false },
    cadence: { value: undefined, live: false, paired: false },
    heartRate: { value: undefined, live: false, paired: false },
  }),
});

/** The game's port to the ride, with a workout holding the trainer or with none. */
function trainer(workout: boolean): GameTrainerPort {
  return {
    readTrainer: () => (workout ? { kind: 'workout', control: undefined } : NO_GAME_TRAINER),
    askForControlOnRide: () => Promise.resolve(),
    workoutRescue: () => undefined,
    recordingMayStop: () => false,
    gameRideEnded: () => undefined,
    rideMovingSeconds: () => undefined,
    watchRide: () => () => undefined,
  };
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function pickerTree(workout: boolean, port: GamePort): JSX.Element {
  return (
    <main>
      <h1>Trainer game</h1>
      <GameView port={port} trainer={trainer(workout)} />
    </main>
  );
}

async function picker(
  workout = false,
  route: RidableRoute = ROUTE,
  port: GamePort = portFor(route),
): Promise<Mounted> {
  const tree = await mount(pickerTree(workout, port));
  await settle();
  return tree;
}

const groupSwitch = (root: ParentNode): HTMLInputElement =>
  queryAll<HTMLInputElement>(root, 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
  ) as HTMLInputElement;

/** The control a `<label for>` names, by the label's words. */
function labelled<T extends HTMLElement>(root: ParentNode, words: string): T | undefined {
  const label = queryAll<HTMLLabelElement>(root, 'label').find(
    (each) => (each.textContent ?? '') === words,
  );
  return label === undefined || label.htmlFor === ''
    ? undefined
    : ((document.getElementById(label.htmlFor) as T | null) ?? undefined);
}

/** What `aria-describedby` on `element` reads out. */
function description(element: Element | undefined): string {
  return (element?.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? `(nothing has the id ${id})`)
    .join(' ');
}

const rideButton = (root: ParentNode): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );

function expectClean(): void {
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toEqual([]);
}

describe('the group ride on the picker — #3303', () => {
  it('is a named switch, off, described by what a group ride is, and audits clean', async () => {
    mounted = await picker();
    const control = groupSwitch(mounted.container);
    expect(control).toBeDefined();
    expect(control.getAttribute('role')).toBe('switch');
    expect(control.checked).toBe(false);
    expect(control.disabled).toBe(false);
    // #5057: that its riders are simulated, and that it is this or the pacer.
    expect(description(control)).toBe(COMPANY_TEXT.either);
    expect(keyboardReachableElements(document)).toContain(control);
    expect(labelled(mounted.container, 'Group average speed, km/h')).toBeUndefined();
    expectClean();
  });

  it('switched on by keyboard, offers a labelled speed and a labelled size, both reachable, and audits clean', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    expect(groupSwitch(mounted.container).checked).toBe(true);
    const speed = labelled<HTMLInputElement>(mounted.container, 'Group average speed, km/h');
    const size = labelled<HTMLSelectElement>(mounted.container, 'Riders in the group, besides you');
    expect(speed?.value).toBe('30');
    expect(size?.value).toBe('5');
    expect([...(size?.options ?? [])].map((option) => option.value)).toStrictEqual([
      '3',
      '4',
      '5',
      '6',
      '7',
    ]);
    const reachable = keyboardReachableElements(document);
    expect(reachable).toContain(speed);
    expect(reachable).toContain(size);
    expect(speed?.getAttribute('aria-invalid')).toBeNull();
    // #3447: what the number is travels with the box it is typed in.
    expect(description(speed)).toBe(GROUP_RIDE_AVERAGE_TEXT.route);
    expectClean();
  });

  it('offers a labelled coaching level and a fade switch described by what it does, both reachable, and audits clean (#3422)', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const coaching = labelled<HTMLSelectElement>(mounted.container, 'Coaching');
    expect(coaching?.value).toBe('learn');
    expect([...(coaching?.options ?? [])].map((option) => option.value)).toStrictEqual([
      'learn',
      'remind',
      'quiet',
    ]);
    const fade = queryAll<HTMLInputElement>(mounted.container, 'input[type="checkbox"]').find(
      (input) => (input.closest('label')?.textContent ?? '').includes('Fade the coaching'),
    );
    expect(fade?.getAttribute('role')).toBe('switch');
    expect(fade?.checked).toBe(true);
    expect(description(fade)).toContain('Learn becomes Remind');
    const reachable = keyboardReachableElements(document);
    expect(reachable).toContain(coaching);
    expect(reachable).toContain(fade);
    expectClean();
  });

  it('offers a labelled pull length described by what it is, every length named, reached by keyboard, and audits clean (#3700)', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const pull = labelled<HTMLSelectElement>(mounted.container, 'Your pull on the front');
    expect(pull?.tagName).toBe('SELECT');
    expect(pull?.value).toBe('30');
    // The ride's own control's range and step, each named as that control names a length.
    const options = [...(pull?.options ?? [])];
    expect(options.map((option) => option.value)).toStrictEqual([
      '10',
      '20',
      '30',
      '40',
      '50',
      '60',
      '70',
      '80',
      '90',
      '100',
      '110',
      '120',
    ]);
    expect(options.map((option) => option.textContent)).toContain('120 s');
    expect(description(pull)).toBe(
      'How long each of your turns on the front lasts. You can change it while you ride.',
    );
    expect(keyboardReachableElements(document)).toContain(pull);
    await chooseOption(pull as HTMLSelectElement, '90');
    await settle();
    expect(labelled<HTMLSelectElement>(mounted.container, 'Your pull on the front')?.value).toBe(
      '90',
    );
    expectClean();
  });

  it('refused, says why in an alert that travels with the speed box and with Ride, and audits clean', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const speed = labelled<HTMLInputElement>(mounted.container, 'Group average speed, km/h');
    await typeInto(speed as HTMLInputElement, '90');
    await settle();
    const alert = queryAll(mounted.container, '[role="alert"]').find((each) =>
      (each.textContent ?? '').startsWith('The group cannot average 90 km/h on this route.'),
    );
    expect(alert).toBeDefined();
    expect(speed?.getAttribute('aria-invalid')).toBe('true');
    // #3447: the average's sentence, then the refusal.
    expect(description(speed)).toBe(`${GROUP_RIDE_AVERAGE_TEXT.route} ${alert?.textContent ?? ''}`);
    expect(description(rideButton(mounted.container))).toContain(alert?.textContent ?? '(none)');
    expectClean();
  });

  it('with a workout holding the trainer, is unavailable and described by the reason, and audits clean', async () => {
    // Remembered on, from a ride before the workout began: still shown off.
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    mounted = await picker(true);
    const control = groupSwitch(mounted.container);
    expect(control.disabled).toBe(true);
    expect(control.checked).toBe(false);
    expect(description(control)).toBe(GROUP_RIDE_UNAVAILABLE_TEXT.workout);
    expect(labelled(mounted.container, 'Group average speed, km/h')).toBeUndefined();
    // Not offered is not a refusal: *Ride* is not described by it and rides.
    expect(description(rideButton(mounted.container))).not.toContain('group');
    expectClean();
  });

  it('with the draft switched off, is unavailable and described by that reason, and audits clean', async () => {
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    mounted = await picker();
    const control = groupSwitch(mounted.container);
    expect(control.disabled).toBe(true);
    expect(description(control)).toBe(GROUP_RIDE_UNAVAILABLE_TEXT['draft-off']);
    // #5057: and the way to the switch that causes it, beside it.
    const link = queryAll<HTMLAnchorElement>(mounted.container, 'a').find(
      (each) => each.textContent === COMPANY_TEXT.draftSetting,
    );
    expect(link?.getAttribute('href')).toBe(hrefForSettingsGroup('games-and-world'));
    expect(keyboardReachableElements(document)).toContain(link);
    expectClean();
  });

  it('on a loop, is offered as on any route, on as remembered, with its controls, and audits clean (#3369)', async () => {
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    mounted = await picker(false, LOOP);
    const control = groupSwitch(mounted.container);
    expect(control.disabled).toBe(false);
    expect(control.checked).toBe(true);
    const setup = mounted.container.querySelector('.oyl-game__group-ride') ?? undefined;
    expect(description(setup)).toContain('Nobody is left behind');
    expect(description(setup)).toContain('simulated riders');
    const speed = labelled<HTMLInputElement>(mounted.container, 'Group average speed, km/h');
    expect(speed?.value).toBe('30');
    expect(speed?.getAttribute('aria-invalid')).toBeNull();
    // #3447: a loop's average is each lap's, and the box says so.
    expect(description(speed)).toBe(GROUP_RIDE_AVERAGE_TEXT.loop);
    expect(mounted.container.textContent).not.toContain(GROUP_RIDE_AVERAGE_TEXT.route);
    expect(keyboardReachableElements(document)).toContain(control);
    expectClean();
  });
});

describe('the first-ride walkthrough on the picker — #3425', () => {
  const button = (root: ParentNode, words: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(root, 'button').find((each) => each.textContent === words);

  it('unseen: a group named by its sentence, two named buttons reached by keyboard, and audits clean', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const show = button(mounted.container, GROUP_WALKTHROUGH_OFFER_TEXT.show);
    const skip = button(mounted.container, GROUP_WALKTHROUGH_OFFER_TEXT.skip);
    expect(show).toBeDefined();
    expect(skip).toBeDefined();
    const group = show?.closest('[role="group"]');
    expect(group).not.toBeNull();
    expect(group?.contains(skip ?? null)).toBe(true);
    const named = document.getElementById(group?.getAttribute('aria-labelledby') ?? '');
    expect(named?.textContent).toBe(GROUP_WALKTHROUGH_OFFER_TEXT.prompt);
    const reachable = keyboardReachableElements(document);
    expect(reachable).toContain(show);
    expect(reachable).toContain(skip);
    expectClean();
  });

  it('skipped by keyboard: the setup’s own entry stays, reached by keyboard, and audits clean', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    await activateWithKeyboard(
      button(mounted.container, GROUP_WALKTHROUGH_OFFER_TEXT.skip) as HTMLButtonElement,
    );
    await settle();
    expect(button(mounted.container, GROUP_WALKTHROUGH_OFFER_TEXT.skip)).toBeUndefined();
    const show = button(mounted.container, GROUP_WALKTHROUGH_OFFER_TEXT.show);
    expect(show).toBeDefined();
    expect(keyboardReachableElements(document)).toContain(show);
    expectClean();
  });

  it('refused, its start is unavailable and described by the refusal, as Ride is, and audits clean', async () => {
    mounted = await picker();
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const speed = labelled<HTMLInputElement>(mounted.container, 'Group average speed, km/h');
    await typeInto(speed as HTMLInputElement, '90');
    await settle();
    const show = button(mounted.container, GROUP_WALKTHROUGH_OFFER_TEXT.show);
    expect(show?.getAttribute('aria-disabled')).toBe('true');
    expect(description(show)).toBe(description(rideButton(mounted.container)));
    expect(description(show)).toContain('The group cannot average 90 km/h on this route.');
    expectClean();
  });
});

const useButton = (root: ParentNode): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Use '),
  );

describe('the speed suggested from the rider’s own solo rides — #3423', () => {
  /** 0.9 × 26 km/h = 23.4: 23 km/h suggested. */
  const PACE = speedFrom(26, 'metric');

  it('is a named button beside the box, described by why, reached by keyboard, and audits clean', async () => {
    mounted = await picker(false, ROUTE, portFor(ROUTE, PACE));
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const use = useButton(mounted.container);
    expect(use?.textContent).toBe('Use 23 km/h');
    expect(description(use)).toBe('A little below your own pace on your recent solo rides.');
    expect(keyboardReachableElements(document)).toContain(use);
    expectClean();
  });

  it('never changes the box by itself, across a re-render; pressed by keyboard, fills it', async () => {
    const port = portFor(ROUTE, PACE);
    mounted = await picker(false, ROUTE, port);
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    const speed = (): HTMLInputElement | undefined =>
      labelled<HTMLInputElement>(document, 'Group average speed, km/h');
    expect(speed()?.value).toBe('30');
    // Re-rendered from above, and by a change of its own: the box keeps 30.
    await mounted.rerender(pickerTree(false, port));
    await settle();
    const size = labelled<HTMLSelectElement>(document, 'Riders in the group, besides you');
    await chooseOption(size as HTMLSelectElement, '4');
    await settle();
    expect(speed()?.value).toBe('30');

    await activateWithKeyboard(useButton(mounted.container) as HTMLButtonElement);
    await settle();
    expect(speed()?.value).toBe('23');
    expect(speed()?.getAttribute('aria-invalid')).toBeNull();
    // Kept on the device as a typed speed is: the press goes through the box's own path.
    expect(JSON.parse(localStorage.getItem(GROUP_RIDE_STORAGE_KEY) ?? '{}')).toMatchObject({
      targetSpeed: speedFrom(23, 'metric'),
    });
    expectClean();
  });

  it('with no pace to go on, offers no button and the box shows the speed the device kept', async () => {
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 28 / 3.6, bots: 5 }),
    );
    mounted = await picker(false, ROUTE, portFor(ROUTE, undefined));
    expect(groupSwitch(mounted.container).checked).toBe(true);
    expect(labelled<HTMLInputElement>(document, 'Group average speed, km/h')?.value).toBe('28');
    expect(useButton(mounted.container)).toBeUndefined();
    expectClean();
  });
});

describe('while the group’s plan is being made — #3614', () => {
  it('says so in a polite live region, holds Ride busy and described by it, keeps every control answering, and audits clean', async () => {
    // A worker that answers when told, where jsdom has none: the plan stays in the making.
    HeldPlanWorker.reset();
    vi.stubGlobal('Worker', HeldPlanWorker);
    // A road of its own: the plans for `ROUTE` are known from the cases above.
    mounted = await picker(false, { ...ROUTE, profile: northRoute(2_000, () => 0) });

    // The region is there, empty, BEFORE the switch is on (the review's medium on PR #3624):
    // one that arrived with its words would not be announced. Beside Ride, straight after it.
    const line = queryAll(mounted.container, '[role="status"]').find(
      (each) => each.id === 'oyl-game-group-planning',
    );
    expect(line).toBeDefined();
    expect(line?.textContent).toBe('');
    expect(rideButton(mounted.container)?.closest('.oyl-chooser__go')?.nextElementSibling).toBe(
      line,
    );
    expectClean();

    // The sentence waits half a second (the owner's ruling). A fake clock that also moves with
    // the real one, so this file's `settle` still returns; the wait itself is passed by hand.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
      shouldAdvanceTime: true,
      advanceTimeDelta: 1,
    });
    await activateWithKeyboard(groupSwitch(mounted.container));
    await settle();
    // Busy from the press, whatever the words are doing, and clean with the region still empty.
    expect(rideButton(mounted.container)?.getAttribute('aria-busy')).toBe('true');
    expectClean();
    await act(async () => {
      vi.advanceTimersByTime(GROUP_RIDE_PLANNING_DELAY_MS);
      await Promise.resolve();
    });
    // The same element, now with the words.
    expect(line?.isConnected).toBe(true);
    expect(line?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);
    // Polite, by its role, and never an alert: it must not interrupt.
    expect(line?.getAttribute('aria-live')).toBeNull();
    expect(queryAll(mounted.container, '[role="alert"]')).toHaveLength(0);

    const ride = rideButton(mounted.container);
    expect(ride?.getAttribute('aria-busy')).toBe('true');
    expect(ride?.getAttribute('aria-disabled')).toBe('true');
    expect(description(ride)).toBe(GROUP_RIDE_PLANNING_TEXT);
    // Unavailable, and still in the tab order (#255's rule).
    expect(ride?.disabled).toBe(false);
    expect(keyboardReachableElements(document)).toContain(ride);
    expectClean();

    // The controls answer while the plan is being made: the size changes at once.
    const size = labelled<HTMLSelectElement>(mounted.container, 'Riders in the group, besides you');
    await chooseOption(size as HTMLSelectElement, '7');
    await settle();
    expect(size?.value).toBe('7');
    expect(keyboardReachableElements(document)).toContain(size);
    expect(line?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);

    // The plan lands: the region stays, empty, and Ride is itself again.
    await act(async () => {
      HeldPlanWorker.live()?.answer();
      await Promise.resolve();
    });
    await settle();
    expect(line?.isConnected).toBe(true);
    expect(line?.textContent).toBe('');
    expect(rideButton(mounted.container)?.getAttribute('aria-busy')).toBeNull();
    expect(rideButton(mounted.container)?.getAttribute('aria-disabled')).toBeNull();
    expectClean();
  });
});
