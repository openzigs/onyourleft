// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #3307 — a group ride's pull-off press and sit-in choice from the HUD, with
 * the touch lock kept whole (ADR 0101 D-3.7, #1432).
 *
 * The HUD is the real `HudPanel`, and pads come through the real
 * `gamepad-port.ts` §`navigatorGamepads` on `window` (`navigator.getGamepads()`
 * and the animation frame are stubbed, as `HudPanel.items.test.tsx` does).
 * Behind its input is a ride in miniature: a count of the presses the HUD
 * handed on and the choice it was last handed, which is all the HUD's side of
 * the seam is. What a press does to a line is `group-ride/ride-group.test.ts`'s,
 * and that `GameView` hands the HUD this input on a group ride is
 * `group-ride/group-ride-wiring.test.tsx`'s. Taps are
 * `design/touch-lock-testing.ts`'s: a jsdom `click()` is a keyboard's, which
 * the lock lets through by design.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useMemo, useState, type JSX } from 'react';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { TOUCH_LOCK_EXEMPT } from '../../design/touch-lock';
import { tap } from '../../design/touch-lock-testing';
import { TOUCH_LOCK_NAME } from '../../design/TouchLockButton';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { FORWARDED_BUTTON_GLOBAL, type PadSnapshot } from '../gamepad-port';
import { atStartLine } from '../simulation';
import {
  GROUP_PULL_SECONDS_LEAST,
  GROUP_PULL_SECONDS_MOST,
  pullSecondsAfter,
  type GroupPullChange,
  type GroupTargetChange,
  type GroupTargetLimit,
} from '../group-ride/rider-input';
import {
  GROUP_TARGET_FASTER_LABEL,
  GROUP_TARGET_LIMIT_SENTENCE,
  GROUP_TARGET_SLOWER_LABEL,
  PULL_LENGTH_LABEL,
  PULL_LONGER_LABEL,
  PULL_OFF_BUTTON_LABEL,
  PULL_OFF_BY_KEY_SENTENCE,
  PULL_OFF_NOT_ON_FRONT_SENTENCE,
  PULL_SHORTER_LABEL,
  SIT_IN_BUTTON_LABEL,
} from './GroupRideControls';
import { HudPanel } from './HudPanel';

let mounted: Mounted | undefined;
/** How many pull-off presses the HUD handed the ride. */
let pulls = 0;
/** Every sit-in choice the HUD handed the ride, in order. */
let choices: boolean[] = [];
/** Every pull-length change the HUD handed the ride, in order (#3631). */
let lengths: GroupPullChange[] = [];
/** Every step of the group's target the HUD handed the ride, in order (#3424). */
let targets: GroupTargetChange[] = [];
let listed: (PadSnapshot | null)[] = [];

beforeEach(() => {
  pulls = 0;
  choices = [];
  lengths = [];
  targets = [];
  listed = [];
  Object.defineProperty(window.navigator, 'getGamepads', {
    configurable: true,
    value: () => listed,
  });
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  localStorage.clear();
  Reflect.deleteProperty(window.navigator, 'getGamepads');
  Reflect.deleteProperty(globalThis, 'Capacitor');
});

function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 20; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index),
    });
  }
  return routeProfile(points);
}

function GroupRide(props: {
  readonly onFront: boolean;
  readonly group?: boolean;
  readonly pullSeconds?: number;
  readonly targetLimit?: GroupTargetLimit;
}): JSX.Element {
  const profile = useMemo(route, []);
  const [sittingIn, setSittingIn] = useState(false);
  const [pullSeconds, setPullSeconds] = useState(props.pullSeconds ?? 30);
  return (
    <HudPanel
      profile={profile}
      state={atStartLine(profile)}
      cadence={{ value: 88, live: true }}
      heartRate={{ value: 150, live: true }}
      announcement=""
      paused={false}
      onPause={() => undefined}
      onEnd={() => undefined}
      {...(props.group === false
        ? {}
        : {
            groupRideInput: {
              onFront: props.onFront,
              sittingIn,
              pullOff: () => {
                pulls += 1;
              },
              sitIn: (on: boolean) => {
                choices.push(on);
                setSittingIn(on);
              },
              pullSeconds,
              // As the ride does it (`ride-group.ts` §`changeGroupPullLength`).
              pullLength: (change: GroupPullChange) => {
                lengths.push(change);
                setPullSeconds((seconds) => pullSecondsAfter(seconds, change));
              },
              // #3424: each step of the target the HUD hands the ride.
              changeTarget: (change: GroupTargetChange) => {
                targets.push(change);
              },
              targetLimit: props.targetLimit,
            },
          })}
    />
  );
}

async function ride(
  onFront = true,
  group = true,
  pullSeconds?: number,
  targetLimit?: GroupTargetLimit,
): Promise<void> {
  mounted = await mount(
    <GroupRide
      onFront={onFront}
      group={group}
      {...(pullSeconds === undefined ? {} : { pullSeconds })}
      {...(targetLimit === undefined ? {} : { targetLimit })}
    />,
  );
  await settle();
}

/** The pull-length button named `name`: its name is its `aria-label`, since it draws a sign. */
function step(name: string): HTMLButtonElement {
  const found = buttons().find((each) => each.getAttribute('aria-label') === name);
  if (found === undefined) throw new Error(`no button named "${name}" on the HUD`);
  return found;
}

/** The pull length as the control shows it. */
const shownLength = (): string =>
  (document.querySelector('.oyl-hud__pull-length-now')?.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const buttons = (): HTMLButtonElement[] =>
  queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button');

function button(name: string): HTMLButtonElement {
  const found = buttons().find(
    (each) => (each.textContent ?? '').replace(/\s+/g, ' ').trim() === name,
  );
  if (found === undefined) throw new Error(`no button "${name}" on the HUD`);
  return found;
}

/** A key from a keyboard or a remote, with nothing focused: it lands on the page. */
function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
}

function pad(down: readonly number[] = [], stick = 0): PadSnapshot {
  return {
    connected: true,
    mapping: 'standard',
    axes: [stick, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: down.includes(index) })),
  };
}

/** A pad press: the pad listed with `down` held for `frames` frames, a connect event, then let go. */
function padPress(down: readonly number[], stick = 0, frames = 3): void {
  listed = [pad(down, stick)];
  act(() => {
    window.dispatchEvent(new Event('gamepadconnected'));
    for (let frame = 0; frame < frames; frame += 1) vi.advanceTimersToNextFrame();
  });
  listed = [pad()];
  act(() => {
    for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
  });
}

describe('the pull-off press on the HUD — #3307, ADR 0101 D-3.7', () => {
  it('draws neither control on a ride that hands the HUD no group, and takes no key', async () => {
    await ride(true, false);

    expect(buttons().map((each) => each.textContent)).not.toContain(PULL_OFF_BUTTON_LABEL);
    expect(buttons().map((each) => each.textContent)).not.toContain(SIT_IN_BUTTON_LABEL);
    expect(press({ key: 'a' }).defaultPrevented).toBe(false);
    padPress([0]);
    expect(pulls).toBe(0);
  });

  it('pulls off on a tap of the button while the rider is on the front', async () => {
    await ride();

    tap(button(PULL_OFF_BUTTON_LABEL));

    expect(pulls).toBe(1);
  });

  it('pulls off on the lane key toward the pull-off side, and takes the key', async () => {
    await ride();

    const key = press({ key: 'a' });

    expect(key.defaultPrevented).toBe(true);
    expect(pulls).toBe(1);
    // The physical key too, on a layout whose A types something else.
    press({ key: 'q', code: 'KeyA' });
    expect(pulls).toBe(2);
  });

  it('asks nothing on the other lane key, and leaves it for whoever else wants it', async () => {
    await ride();

    const key = press({ key: 'd' });

    expect(key.defaultPrevented).toBe(false);
    expect(pulls).toBe(0);
  });

  it('is one pull-off for a held key: its repeats ask nothing', async () => {
    await ride();

    press({ key: 'a' });
    for (let repeat = 0; repeat < 30; repeat += 1) press({ key: 'a', repeat: true });

    expect(pulls).toBe(1);
  });

  it.each([
    ['A', 0],
    ['B', 1],
    ['X', 2],
  ])(
    'pulls off on a standard pad’s %s, every button a lap race uses its item on',
    async (_n, index) => {
      await ride();

      padPress([index]);

      expect(pulls).toBe(1);
    },
  );

  it('pulls off on a pad’s lane change to the left, by the d-pad and by the stick, and not to the right', async () => {
    await ride();

    // A standard pad's d-pad left is button 14, and right is 15.
    padPress([14]);
    expect(pulls).toBe(1);
    padPress([], -1);
    expect(pulls).toBe(2);
    padPress([15]);
    padPress([], 1);
    expect(pulls).toBe(2);
  });

  it('is one pull-off for a pad button held for a second of frames', async () => {
    await ride();

    padPress([0], 0, 60);

    expect(pulls).toBe(1);
  });

  it.each([2, 3, 4])('pulls off on the shell’s forwarded button %i', async (number) => {
    Object.defineProperty(globalThis, 'Capacitor', {
      configurable: true,
      value: { isNativePlatform: () => true, getPlatform: () => 'android' },
    });
    await ride();
    listed = [{ connected: true, mapping: '', axes: [0, 0, 0, 0], buttons: [] }];
    act(() => {
      window.dispatchEvent(new Event('gamepadconnected'));
      for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
      const handler = Reflect.get(window, FORWARDED_BUTTON_GLOBAL) as (
        b: number,
        p: boolean,
      ) => void;
      handler(number, true);
      for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
      handler(number, false);
      for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
    });

    expect(pulls).toBe(1);
  });

  it('refuses a press of the button off the front, and says why off the screen', async () => {
    await ride(false);

    const pullOff = button(PULL_OFF_BUTTON_LABEL);
    expect(pullOff.getAttribute('aria-disabled')).toBe('true');
    expect(pullOff.hasAttribute('disabled')).toBe(false);
    tap(pullOff);
    await activateWithKeyboard(pullOff);
    expect(pulls).toBe(0);
    const why = document.getElementById(pullOff.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toBe(PULL_OFF_NOT_ON_FRONT_SENTENCE);
  });

  it('is available on the front: not disabled, and described by nothing', async () => {
    await ride();

    const pullOff = button(PULL_OFF_BUTTON_LABEL);
    expect(pullOff.hasAttribute('aria-disabled')).toBe(false);
    expect(pullOff.hasAttribute('aria-describedby')).toBe(false);
    await activateWithKeyboard(pullOff);
    expect(pulls).toBe(1);
  });
});

describe('the sit-in choice on the HUD — #3307', () => {
  it('is a toggle the rider turns on and off again, saying which it is', async () => {
    await ride(false);

    expect(button(SIT_IN_BUTTON_LABEL).getAttribute('aria-pressed')).toBe('false');
    tap(button(SIT_IN_BUTTON_LABEL));
    await settle();
    expect(choices).toStrictEqual([true]);
    expect(button(SIT_IN_BUTTON_LABEL).getAttribute('aria-pressed')).toBe('true');

    await activateWithKeyboard(button(SIT_IN_BUTTON_LABEL));
    expect(choices).toStrictEqual([true, false]);
    expect(button(SIT_IN_BUTTON_LABEL).getAttribute('aria-pressed')).toBe('false');
    // A choice, never a pull-off.
    expect(pulls).toBe(0);
  });
});

describe('the pull length on the HUD — #3631, the owner’s request of 2026-12-02', () => {
  it('shows the length now, and a tap makes it a step longer or shorter', async () => {
    await ride();
    expect(shownLength()).toBe(`${PULL_LENGTH_LABEL} 30 s`);

    tap(step(PULL_LONGER_LABEL));
    expect(shownLength()).toBe(`${PULL_LENGTH_LABEL} 40 s`);
    tap(step(PULL_LONGER_LABEL));
    tap(step(PULL_SHORTER_LABEL));
    tap(step(PULL_SHORTER_LABEL));
    tap(step(PULL_SHORTER_LABEL));

    expect(lengths).toStrictEqual(['longer', 'longer', 'shorter', 'shorter', 'shorter']);
    expect(shownLength()).toBe(`${PULL_LENGTH_LABEL} 20 s`);
    // Neither is a pull-off, nor a sit-in.
    expect(pulls).toBe(0);
    expect(choices).toStrictEqual([]);
  });

  it('is available off the front too: the length is the next pull’s', async () => {
    await ride(false);

    tap(step(PULL_LONGER_LABEL));

    expect(lengths).toStrictEqual(['longer']);
    expect(step(PULL_LONGER_LABEL).hasAttribute('aria-disabled')).toBe(false);
  });

  it('is reached by keyboard: each button takes focus and a key press on it is one step', async () => {
    await ride();

    await activateWithKeyboard(step(PULL_LONGER_LABEL));
    expect(document.activeElement).toBe(step(PULL_LONGER_LABEL));
    await activateWithKeyboard(step(PULL_SHORTER_LABEL));
    await activateWithKeyboard(step(PULL_SHORTER_LABEL));

    expect(lengths).toStrictEqual(['longer', 'shorter', 'shorter']);
    expect(shownLength()).toBe(`${PULL_LENGTH_LABEL} 20 s`);
  });

  it.each([
    ['the shortest', GROUP_PULL_SECONDS_LEAST, PULL_SHORTER_LABEL, PULL_LONGER_LABEL],
    ['the longest', GROUP_PULL_SECONDS_MOST, PULL_LONGER_LABEL, PULL_SHORTER_LABEL],
  ])(
    'at %s, that button is unavailable and a press asks nothing; the other still steps',
    async (_s, seconds, ended, open) => {
      await ride(true, true, seconds);
      expect(shownLength()).toBe(`${PULL_LENGTH_LABEL} ${String(seconds)} s`);
      expect(step(ended).getAttribute('aria-disabled')).toBe('true');
      expect(step(open).hasAttribute('aria-disabled')).toBe(false);

      tap(step(ended));
      await activateWithKeyboard(step(ended));
      expect(lengths).toStrictEqual([]);

      tap(step(open));
      expect(lengths).toHaveLength(1);
      // A step in from the end, both are available again.
      expect(step(ended).hasAttribute('aria-disabled')).toBe(false);
    },
  );

  it('a pad steps it: the D-pad’s up and the right shoulder longer, its down and the left shoulder shorter', async () => {
    await ride();

    padPress([12]);
    padPress([5]);
    expect(lengths).toStrictEqual(['longer', 'longer']);
    padPress([13]);
    padPress([4]);
    expect(lengths).toStrictEqual(['longer', 'longer', 'shorter', 'shorter']);
    expect(shownLength()).toBe(`${PULL_LENGTH_LABEL} 30 s`);
    // None of them pulls off, and the buttons that pull off change no length.
    expect(pulls).toBe(0);
    padPress([0]);
    padPress([14]);
    expect(pulls).toBe(2);
    expect(lengths).toHaveLength(4);
  });

  it('is one step for a pad button held for a second of frames', async () => {
    await ride();

    padPress([12], 0, 60);

    expect(lengths).toStrictEqual(['longer']);
  });

  it.each([
    [5, 'shorter'],
    [6, 'longer'],
  ] as const)('steps on the shell’s forwarded button %i: %s', async (number, change) => {
    Object.defineProperty(globalThis, 'Capacitor', {
      configurable: true,
      value: { isNativePlatform: () => true, getPlatform: () => 'android' },
    });
    await ride();
    listed = [{ connected: true, mapping: '', axes: [0, 0, 0, 0], buttons: [] }];
    act(() => {
      window.dispatchEvent(new Event('gamepadconnected'));
      for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
      const handler = Reflect.get(window, FORWARDED_BUTTON_GLOBAL) as (
        b: number,
        p: boolean,
      ) => void;
      handler(number, true);
      for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
      handler(number, false);
      for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame();
    });

    expect(lengths).toStrictEqual([change]);
    expect(pulls).toBe(0);
  });

  it('with the touch lock on, a tap is refused like a tap on Pause, and a pad still steps it', async () => {
    await ride();
    tap(button(TOUCH_LOCK_NAME));

    tap(step(PULL_LONGER_LABEL));
    tap(step(PULL_SHORTER_LABEL));
    expect(lengths).toStrictEqual([]);

    padPress([12]);
    expect(lengths).toStrictEqual(['longer']);
    for (const name of [PULL_SHORTER_LABEL, PULL_LONGER_LABEL]) {
      expect(step(name).hasAttribute(TOUCH_LOCK_EXEMPT)).toBe(false);
      expect(step(name).closest(`[${TOUCH_LOCK_EXEMPT}]`)).toBeNull();
    }
  });

  it('is not drawn, and no pad changes anything, on a ride with no group', async () => {
    await ride(true, false);

    expect(document.querySelector('.oyl-hud__pull-length')).toBeNull();
    padPress([12]);
    padPress([13]);
    expect(lengths).toStrictEqual([]);
  });
});

/**
 * A key held on a focused button, as a browser does it: each keydown that is
 * not cancelled makes a click (Enter activates a button on its keydown), and
 * the browser marks each keydown after the first `repeat`.
 */
function holdKey(target: HTMLElement, repeats: number): void {
  target.focus();
  for (let each = 0; each <= repeats; each += 1) {
    const down = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      repeat: each > 0,
    });
    act(() => {
      if (target.dispatchEvent(down)) target.click();
    });
  }
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  });
}

describe('the group’s target on the HUD, Slower and Faster — #3424', () => {
  it('draws both on a group ride, and a tap is one step each', async () => {
    await ride();
    tap(button(GROUP_TARGET_FASTER_LABEL));
    tap(button(GROUP_TARGET_SLOWER_LABEL));
    tap(button(GROUP_TARGET_FASTER_LABEL));
    expect(targets).toStrictEqual(['faster', 'slower', 'faster']);
  });

  it('hands the ride one step for a held key, whatever its repeats, and one more once it is let go and pressed again', async () => {
    await ride();
    holdKey(button(GROUP_TARGET_FASTER_LABEL), 5);
    expect(targets).toStrictEqual(['faster']);
    holdKey(button(GROUP_TARGET_FASTER_LABEL), 0);
    expect(targets).toStrictEqual(['faster', 'faster']);
  });

  it('is reached by keyboard, off the front too', async () => {
    await ride(false);
    await activateWithKeyboard(button(GROUP_TARGET_SLOWER_LABEL));
    expect(document.activeElement).toBe(button(GROUP_TARGET_SLOWER_LABEL));
    expect(targets).toStrictEqual(['slower']);
  });

  it.each([
    ['fastest', GROUP_TARGET_FASTER_LABEL, GROUP_TARGET_SLOWER_LABEL],
    ['slowest', GROUP_TARGET_SLOWER_LABEL, GROUP_TARGET_FASTER_LABEL],
  ] as const)(
    'at its %s, says so in the panel in words that describe the refused button, and the other still steps',
    async (limit, refused, other) => {
      await ride(true, true, undefined, limit);
      const sentence = GROUP_TARGET_LIMIT_SENTENCE[limit];
      const note = [...document.querySelectorAll('p')].find(
        (each) => each.textContent === sentence,
      );
      expect(note).toBeDefined();
      // Plain text, never a live region (#445).
      expect(note?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
      expect(button(refused).getAttribute('aria-describedby')).toBe(note?.id);
      expect(button(other).hasAttribute('aria-describedby')).toBe(false);
      tap(button(other));
      expect(targets).toHaveLength(1);
    },
  );

  it('says nothing of a limit with none', async () => {
    await ride();
    for (const sentence of Object.values(GROUP_TARGET_LIMIT_SENTENCE)) {
      expect(document.body.textContent).not.toContain(sentence);
    }
  });

  it('is not drawn on a ride with no group', async () => {
    await ride(true, false);
    expect(document.querySelector('.oyl-hud__group-target')).toBeNull();
  });

  it('is inside the touch lock: a tap while it is on is refused, and neither is exempt', async () => {
    await ride();
    tap(button(TOUCH_LOCK_NAME));
    tap(button(GROUP_TARGET_FASTER_LABEL));
    expect(targets).toStrictEqual([]);
    for (const name of [GROUP_TARGET_SLOWER_LABEL, GROUP_TARGET_FASTER_LABEL]) {
      expect(button(name).closest(`[${TOUCH_LOCK_EXEMPT}]`)).toBeNull();
    }
  });
});

describe('the touch lock kept whole in a group ride — #1432', () => {
  it('refuses a tap on either control while the lock is on, and says how to pull off instead', async () => {
    await ride();
    tap(button(TOUCH_LOCK_NAME));
    expect(button(TOUCH_LOCK_NAME).getAttribute('aria-pressed')).toBe('true');

    tap(button(PULL_OFF_BUTTON_LABEL));
    tap(button(SIT_IN_BUTTON_LABEL));

    expect(pulls).toBe(0);
    expect(choices).toStrictEqual([]);
    const note = document.getElementById(
      button(PULL_OFF_BUTTON_LABEL).getAttribute('aria-describedby') ?? '',
    );
    expect(note?.textContent).toBe(PULL_OFF_BY_KEY_SENTENCE);
    // Plain text, never a second live region beside the announcer's (#445).
    expect(note?.closest('[aria-live]')).toBeNull();
  });

  it('pulls off on the key and on a pad while the lock is on', async () => {
    await ride();
    tap(button(TOUCH_LOCK_NAME));

    press({ key: 'a' });
    padPress([0]);

    expect(pulls).toBe(2);
  });

  it('exempts neither control from the lock', async () => {
    await ride();

    for (const name of [PULL_OFF_BUTTON_LABEL, SIT_IN_BUTTON_LABEL]) {
      expect(button(name).hasAttribute(TOUCH_LOCK_EXEMPT)).toBe(false);
      expect(button(name).closest(`[${TOUCH_LOCK_EXEMPT}]`)).toBeNull();
    }
  });
});
