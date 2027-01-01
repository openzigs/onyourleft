// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The pacer's and the group's switches on the real game screen — #5057: before
 * *Ride*, one in place of the other and said so, their settings a press away,
 * and the pacer kept for the next visit. The state is `GameView`'s and the
 * device's, so each claim is read back from a screen mounted afresh or from
 * what the next control shows.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';
import { circuitRouteId, levelRouteId } from '@onyourleft/store';

import { mount, queryAll, settle, typeInto, type Mounted } from '../testing/mount';

import { parseLevelFile } from './delivery/levels/level-file';
import { GameView, type GamePort } from './GameView';
import { GROUP_RIDE_STORAGE_KEY, GROUP_RIDE_UNAVAILABLE_TEXT } from './group-ride/choice';
import { circuitRoute, northRoute } from './route-fixtures-testing';
import { SHIPPED_LEVELS } from './shipped-levels';
import { SOLO_DRAFT_STORAGE_KEY } from './solo-draft-preference';
import { COMPANY_TEXT, type RidableRoute } from './StageChooser';
import { NO_GAME_TRAINER, type GameTrainerPort } from './trainer-port';
import { writeRealisticWorldChoice } from './world-preference';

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

const CIRCUIT: RidableRoute = {
  id: circuitRouteId('fixture'),
  name: 'Fixture Circuit',
  profile: circuitRoute(40, () => 0),
  attempts: 0,
};

const LEVEL = {
  ...parseLevelFile(
    JSON.parse(
      readFileSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          'delivery/levels/fixtures/fixture-level.json',
        ),
        'utf8',
      ),
    ),
  ),
  id: SHIPPED_LEVELS.list()[0]?.id ?? '',
};

const PACER = 'Ride against a pacer';
const GROUP = 'Ride with a group';
const RACE = 'Ride a lap race';
const ROUND = 'Ride a Delivery round';

const port: GamePort = {
  listRoutes: () => Promise.resolve([LOOP, ROAD]),
  listCircuits: () => Promise.resolve([CIRCUIT]),
  listDeliveryLevels: () => Promise.resolve(SHIPPED_LEVELS.list()),
  loadDeliveryLevel: (id) => Promise.resolve(id === LEVEL.id ? LEVEL : undefined),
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

/** jsdom has no `scrollIntoView`, so what a case puts there is taken away again. */
const ownScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

afterEach(() => {
  if (ownScrollIntoView === undefined) {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  } else {
    Object.defineProperty(Element.prototype, 'scrollIntoView', ownScrollIntoView);
  }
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
const region = (): Element | null =>
  document.querySelector('.oyl-chooser__company-line [role="status"]');
const describedBy = (control: Element): string =>
  document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
const card = (route: RidableRoute): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(document, '.oyl-chooser__radio').find(
    (each) => each.value === route.id,
  );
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
    const said = region();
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
    expect(region()).toBe(said);
    await press(toggle(PACER));
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('stops saying the group replaced the pacer once a lap race has replaced the group', async () => {
    await visit();
    await press(toggle(PACER));
    await press(toggle(GROUP));
    expect(line()).toBe(COMPANY_TEXT.replaced.group);
    await press(toggle(RACE));
    expect(toggle(GROUP).checked).toBe(false);
    expect(line()).toBe('The lap race has replaced the group on this ride.');
    await press(toggle(RACE));
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('says a Delivery round replaced the group, until the round is off', async () => {
    writeRealisticWorldChoice(localStorage, true);
    await visit();
    const said = region();
    await press(toggle(GROUP));
    await press(toggle(ROUND));
    expect(toggle(GROUP).checked).toBe(false);
    expect(line()).toBe('The Delivery round has replaced the group on this ride.');
    expect(region()).toBe(said);
    await press(toggle(ROUND));
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('says nothing of a group that a lap race or a round did not turn off', async () => {
    writeRealisticWorldChoice(localStorage, true);
    await visit();
    await press(toggle(RACE));
    expect(line()).toBe(COMPANY_TEXT.either);
    // The race it was beside is gone, and there was no group.
    await press(toggle(ROUND));
    expect(line()).toBe(COMPANY_TEXT.either);
    // Nor of one an earlier game turned off, once that game is on a second time.
    await press(toggle(GROUP));
    await press(toggle(RACE));
    await press(toggle(ROUND));
    expect(line()).toBe(COMPANY_TEXT.either);
    await press(toggle(RACE));
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('forgets what was replaced once another road is chosen, and does not say it again', async () => {
    await visit();
    for (const [first, second, said] of [
      [RACE, GROUP, 'The group has replaced the lap race on this ride.'],
      [GROUP, RACE, 'The lap race has replaced the group on this ride.'],
      [PACER, GROUP, COMPANY_TEXT.replaced.group],
    ] as const) {
      for (const elsewhere of [ROAD, CIRCUIT]) {
        for (const each of [PACER, GROUP, RACE]) {
          if (toggle(each).checked) await press(toggle(each));
        }
        await press(toggle(first));
        await press(toggle(second));
        expect(line()).toBe(said);
        await press(card(elsewhere));
        expect(line()).not.toBe(said);
        await press(card(LOOP));
        expect(line()).toBe(COMPANY_TEXT.either);
      }
    }
  });

  it('lets a lap race ride with a number no pacer rides at, and refuses it wherever a pacer rides', async () => {
    const root = await visit();
    const ride = (): string | null | undefined =>
      queryAll<HTMLButtonElement>(root, '.oyl-chooser__go button')[0]?.getAttribute(
        'aria-disabled',
      );
    await press(toggle(PACER));
    await typeInto(intensity(), '250');
    expect(ride()).toBe('true');
    await press(toggle(RACE));
    expect(line()).toBe(COMPANY_TEXT.pacerNotInRace);
    expect(ride()).not.toBe('true');
    expect(root.querySelector('.oyl-game__problem')).toBeNull();
    expect(button(COMPANY_TEXT.pacerSettings)).toBeUndefined();
    // No race on a road that is no loop: the pacer rides, and its number is refused.
    await press(card(ROAD));
    expect(ride()).toBe('true');
    expect(intensity().value).toBe('250');
    await press(card(LOOP));
    expect(ride()).not.toBe('true');
    await press(toggle(RACE));
    expect(ride()).toBe('true');
    expect(root.querySelector('.oyl-chooser__to-settings .oyl-game__problem')).not.toBeNull();
  });

  it('says a lap race has no pacer while the pacer’s switch is on, and keeps the pacer', async () => {
    await visit();
    const said = region();
    await press(toggle(PACER));
    await press(toggle(RACE));
    expect(line()).toBe(COMPANY_TEXT.pacerNotInRace);
    expect(region()).toBe(said);
    expect(toggle(PACER).checked).toBe(true);
    expect(describedBy(toggle(PACER))).toBe(COMPANY_TEXT.pacerNotInRace);
    // Either switch last: with the pacer off there is nothing to say of it.
    await press(toggle(PACER));
    expect(line()).toBe(COMPANY_TEXT.either);
    await press(toggle(PACER));
    expect(line()).toBe(COMPANY_TEXT.pacerNotInRace);
    // The race is not ridden on a road that is no loop, so there the pacer is.
    await press(card(ROAD));
    expect(line()).toBe(COMPANY_TEXT.either);
    await press(card(LOOP));
    expect(line()).toBe(COMPANY_TEXT.pacerNotInRace);
    await press(toggle(RACE));
    expect(line()).toBe(COMPANY_TEXT.either);
    // The rider's kept pacer is not touched by one ride that was a race.
    await press(toggle(RACE));
    await visit();
    expect([toggle(PACER).checked, toggle(RACE).checked]).toEqual([true, false]);
  });

  it('says it beside the reason there is no group, where the group is not offered', async () => {
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    await visit();
    await press(toggle(PACER));
    await press(toggle(RACE));
    expect(toggle(GROUP).disabled).toBe(true);
    expect(region()?.textContent).toBe(
      `${COMPANY_TEXT.pacerNotInRace} ${GROUP_RIDE_UNAVAILABLE_TEXT['draft-off']}`,
    );
    expect(describedBy(toggle(PACER))).toContain(COMPANY_TEXT.pacerNotInRace);
  });

  it('says the group replaced a lap race, and the pacer with it where it was on', async () => {
    await visit();
    const said = region();
    await press(toggle(RACE));
    await press(toggle(GROUP));
    expect(toggle(RACE).checked).toBe(false);
    expect(line()).toBe('The group has replaced the lap race on this ride.');
    await press(toggle(PACER));
    expect(line()).toBe(COMPANY_TEXT.replaced.pacer);
    await press(toggle(RACE));
    await press(toggle(GROUP));
    expect([toggle(RACE).checked, toggle(PACER).checked]).toEqual([false, false]);
    expect(line()).toBe('The group has replaced the pacer and the lap race.');
    expect(region()).toBe(said);
  });

  it('says nothing of a lap race this road was never going to ride', async () => {
    await visit();
    await press(toggle(RACE));
    await press(card(ROAD));
    await press(toggle(GROUP));
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('says the group replaced a Delivery round, and the pacer with it where it was on', async () => {
    writeRealisticWorldChoice(localStorage, true);
    await visit();
    await press(toggle(ROUND));
    await press(toggle(GROUP));
    expect(toggle(ROUND).checked).toBe(false);
    expect(line()).toBe('The group has replaced the Delivery round on this ride.');
    await press(toggle(PACER));
    await press(toggle(ROUND));
    // A round is ridden with the pacer, so nothing is said of it.
    expect(line()).toBe(COMPANY_TEXT.replaced.pacer);
    await press(toggle(GROUP));
    expect(line()).toBe('The group has replaced the pacer and the Delivery round.');
  });

  it('says why neither is on a built-in circuit in the live region that was there before', async () => {
    const root = await visit();
    const said = region();
    expect(said).not.toBeNull();
    await press(card(CIRCUIT));
    expect(root.querySelectorAll('.oyl-chooser__company input')).toHaveLength(0);
    expect(region()?.textContent).toBe(COMPANY_TEXT.missing.circuit);
    expect(region()).toBe(said);
    await press(card(LOOP));
    expect(region()).toBe(said);
    expect(line()).toBe(COMPANY_TEXT.either);
  });

  it('leads from under Ride to the settings of the one that is on, and to nothing with neither', async () => {
    const root = await visit();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    expect(root.querySelector('.oyl-chooser__to-settings')).toBeNull();
    await press(toggle(PACER));
    const pacerSettings = root.querySelector('.oyl-game__pacer');
    expect(pacerSettings).not.toBeNull();
    await press(button(COMPANY_TEXT.pacerSettings));
    expect(document.activeElement).toBe(pacerSettings);
    await press(toggle(GROUP));
    expect(button(COMPANY_TEXT.pacerSettings)).toBeUndefined();
    await press(button(COMPANY_TEXT.groupSettings));
    expect(document.activeElement).toBe(root.querySelector('.oyl-game__group-ride'));
    expect(scrolled.mock.contexts).toEqual([
      pacerSettings,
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

  it('stays off once the group that opened in its place is turned off', async () => {
    // The device holds both on: a pacer chosen beside a workout leaves the
    // group's setting alone (#3369), and the chooser opens with the group.
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    await visit(HELD_BY_A_WORKOUT);
    await press(toggle(PACER));
    await typeInto(intensity(), '3.1');
    await visit();
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([false, true]);
    await press(toggle(GROUP));
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([false, false]);
    await visit();
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([false, false]);
    // Only the switch is the rider's "off": the number is still theirs.
    await press(toggle(PACER));
    expect(intensity().value).toBe('3.1');
  });

  it('is off on a course opened for a game, and forgets nothing', async () => {
    await visit();
    await press(toggle(PACER));
    globalThis.location.hash = '#/game?play=lap-race';
    await visit();
    expect(toggle(RACE).checked).toBe(true);
    expect(toggle(PACER).checked).toBe(false);
    globalThis.location.hash = '';
    await visit();
    expect(toggle(PACER).checked).toBe(true);
  });
});

describe('the group kept on, on the next visit — #5057', () => {
  const kept = (): unknown =>
    (JSON.parse(localStorage.getItem(GROUP_RIDE_STORAGE_KEY) ?? '{}') as { on?: unknown }).on;

  it('is still on after one lap race or one Delivery round, as the pacer is', async () => {
    writeRealisticWorldChoice(localStorage, true);
    for (const game of [RACE, ROUND]) {
      localStorage.removeItem(GROUP_RIDE_STORAGE_KEY);
      await visit();
      await press(toggle(GROUP));
      await press(toggle(game));
      expect(toggle(GROUP).checked, game).toBe(false);
      await visit();
      expect([toggle(GROUP).checked, toggle(game).checked], game).toEqual([true, false]);
    }
  });

  it('is off once the rider turned it off, or a pacer on in its place, after a race as before one', async () => {
    await visit();
    await press(toggle(GROUP));
    await press(toggle(RACE));
    // The pacer is the rider's choice for their other rides, and the line says so.
    await press(toggle(PACER));
    expect(line()).toBe(COMPANY_TEXT.pacerNotInRace);
    await visit();
    expect([toggle(PACER).checked, toggle(GROUP).checked]).toEqual([true, false]);
    await press(toggle(GROUP));
    await press(toggle(GROUP));
    await visit();
    expect(toggle(GROUP).checked).toBe(false);
  });

  it('is not touched by the pacer turned on where no group is offered: a Delivery level', async () => {
    for (const play of ['', '&play=delivery']) {
      localStorage.setItem(
        GROUP_RIDE_STORAGE_KEY,
        JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
      );
      globalThis.location.hash = `#/game?route=${levelRouteId(LEVEL.id)}${play}`;
      await visit();
      await press(button('All ride options'));
      expect(line(), play).toBe(COMPANY_TEXT.missing.level);
      await press(toggle(PACER));
      expect(toggle(PACER).checked).toBe(true);
      expect(kept(), play).toBe(true);
    }
  });
});
