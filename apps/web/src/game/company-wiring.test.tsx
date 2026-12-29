// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The pacer's and the group's switches on the real game screen — #5057: before
 * *Ride*, one in place of the other and said so, their settings a press away,
 * and the pacer kept for the next visit. The state is `GameView`'s and the
 * device's, so each claim is read back from a screen mounted afresh or from
 * what the next control shows.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';

import { mount, queryAll, settle, typeInto, type Mounted } from '../testing/mount';

import { GameView, type GamePort } from './GameView';
import { GROUP_RIDE_STORAGE_KEY } from './group-ride/choice';
import { circuitRoute, northRoute } from './route-fixtures-testing';
import { COMPANY_TEXT, type RidableRoute } from './StageChooser';
import { NO_GAME_TRAINER, type GameTrainerPort } from './trainer-port';

const ROAD: RidableRoute = {
  id: 'road',
  name: 'Level road',
  profile: northRoute(2_000, () => 0),
  attempts: 0,
};
const LOOP: RidableRoute = {
  id: 'loop',
  name: 'Loop',
  profile: circuitRoute(40, () => 0),
  attempts: 0,
};

const PACER = 'Ride against a pacer';
const GROUP = 'Ride with a group';

const port: GamePort = {
  listRoutes: () => Promise.resolve([LOOP, ROAD]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(0), live: false, paired: false },
    cadence: { value: undefined, live: false, paired: false },
    heartRate: { value: undefined, live: false, paired: false },
  }),
};

const HELD_BY_A_WORKOUT: GameTrainerPort = {
  readTrainer: () => ({ ...NO_GAME_TRAINER, kind: 'workout' }),
  askForControlOnRide: () => Promise.resolve(),
  workoutRescue: () => undefined,
  recordingMayStop: () => false,
  gameRideEnded: () => undefined,
  rideMovingSeconds: () => undefined,
  watchRide: () => () => undefined,
};

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  globalThis.location.hash = '';
});

/** The chooser on a visit of its own: whatever was on the screen before is gone. */
async function visit(trainer?: GameTrainerPort): Promise<Element> {
  mounted?.unmount();
  mounted = await mount(<GameView port={port} {...(trainer === undefined ? {} : { trainer })} />);
  await settle();
  return mounted.container;
}

const toggle = (words: string): HTMLInputElement => {
  const found = queryAll<HTMLInputElement>(document, 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes(words),
  );
  if (found === undefined) throw new Error(`no switch "${words}"`);
  return found;
};

async function press(element: HTMLElement | undefined): Promise<void> {
  element?.click();
  await settle();
}

const button = (words: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(document, 'button').find((each) => each.textContent === words);

const line = (): string => document.querySelector('.oyl-chooser__company-line')?.textContent ?? '';
const intensity = (): HTMLInputElement =>
  document.querySelector('#oyl-game-pacer-intensity') as HTMLInputElement;

describe('the pacer and the group, before Ride — #5057', () => {
  it('are the first two controls on the chooser, ahead of Ride and of every route', async () => {
    const root = await visit();
    const controls = queryAll<HTMLElement>(root, '.oyl-chooser :is(input, button, select, a)');
    expect(controls.slice(0, 2)).toEqual([toggle(PACER), toggle(GROUP)]);
    const ride = controls.findIndex((each) => each.textContent?.startsWith('Ride '));
    const card = controls.findIndex((each) => each.matches('.oyl-chooser__radio'));
    expect(ride).toBeGreaterThan(1);
    expect(card).toBeGreaterThan(ride);
  });

  it('each turned on in the other’s place turns it off, and the line under them says which', async () => {
    await visit();
    const said = document.querySelector('.oyl-chooser__company-line [role="status"]');
    expect(line()).toBe(COMPANY_TEXT.either);
    await press(toggle(PACER));
    // Nothing was replaced, so the rule still stands there.
    expect(line()).toBe(COMPANY_TEXT.either);
    await press(toggle(GROUP));
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([false, true]);
    expect(line()).toBe(COMPANY_TEXT.replaced.group);
    await press(toggle(PACER));
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([true, false]);
    expect(line()).toBe(COMPANY_TEXT.replaced.pacer);
    // The one live region throughout: one that arrived with its words is not announced.
    expect(document.querySelector('.oyl-chooser__company-line [role="status"]')).toBe(said);
    await press(toggle(PACER));
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('stops saying the group replaced the pacer once a lap race has replaced the group', async () => {
    await visit();
    await press(toggle(PACER));
    await press(toggle(GROUP));
    expect(line()).toBe(COMPANY_TEXT.replaced.group);
    await press(toggle('Ride a lap race'));
    expect(toggle(GROUP).checked).toBe(false);
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('leads from under Ride to the settings of the one that is on, and to nothing with neither', async () => {
    const root = await visit();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    expect(root.querySelector('.oyl-chooser__to-settings')).toBeNull();
    await press(toggle(PACER));
    await press(button(COMPANY_TEXT.pacerSettings));
    expect(document.activeElement).toBe(root.querySelector('.oyl-game__pacer'));
    await press(toggle(GROUP));
    expect(button(COMPANY_TEXT.pacerSettings)).toBeUndefined();
    await press(button(COMPANY_TEXT.groupSettings));
    expect(document.activeElement).toBe(root.querySelector('.oyl-game__group-ride'));
    expect(scrolled.mock.contexts).toEqual([
      root.querySelector('.oyl-game__pacer') ?? scrolled.mock.contexts[0],
      root.querySelector('.oyl-game__group-ride'),
    ]);
  });

  it('says under Ride why the pacer or the group refuses it, where the switches are', async () => {
    const root = await visit();
    const why = (): string =>
      root.querySelector('.oyl-chooser__to-settings .oyl-game__problem')?.textContent ?? '';
    await press(toggle(PACER));
    expect(why()).toBe('');
    await typeInto(intensity(), '70');
    await settle();
    expect(why()).toContain('received 70');
    await press(toggle(GROUP));
    expect(why()).toBe('');
    await typeInto(document.querySelector('#oyl-game-group-speed') as HTMLInputElement, '90');
    await settle();
    expect(why()).toContain('The group cannot average 90 km/h');
  });
});

describe('the pacer on the next visit — #5057', () => {
  it('is on at the number it was left at, and off once it was left off', async () => {
    await visit();
    await press(toggle(PACER));
    await typeInto(intensity(), '3.1');
    await visit();
    expect(toggle(PACER).checked).toBe(true);
    expect(intensity().value).toBe('3.1');
    await press(toggle(PACER));
    await visit();
    expect(toggle(PACER).checked).toBe(false);
    await press(toggle(PACER));
    expect(intensity().value).toBe('3.1');
  });

  it('is off once the group replaced it, and the group is what opens', async () => {
    await visit();
    await press(toggle(PACER));
    await press(toggle(GROUP));
    await visit();
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([false, true]);
  });

  it('chosen beside a workout, opens on until the workout is over, and then the group kept on does', async () => {
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    await visit(HELD_BY_A_WORKOUT);
    await press(toggle(PACER));
    await visit(HELD_BY_A_WORKOUT);
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([true, false]);
    await visit();
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([false, true]);
  });

  it('is off on a course opened for a game, and forgets nothing', async () => {
    await visit();
    await press(toggle(PACER));
    globalThis.location.hash = '#/game?play=lap-race';
    await visit();
    expect(toggle('Ride a lap race').checked).toBe(true);
    expect(toggle(PACER).checked).toBe(false);
    globalThis.location.hash = '';
    await visit();
    expect(toggle(PACER).checked).toBe(true);
  });
});
