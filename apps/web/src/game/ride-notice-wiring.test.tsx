// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2388 through the real game: a light ride notice — a riding streak from
 * this device's own rides — driven through the real `GameView`, the real
 * picker, the real `GameSimulation` and the real HUD, and read back off the
 * HUD's notice cell and its one live region.
 *
 * The only doubles are the store behind `GamePort` (its `rideStreak` is a
 * number here; `ride-streak.test.ts` reads the shipped one through a real
 * store), the GL context behind `GameRenderer` and the clock. There is no
 * instance anywhere in this file: the notice is the device's own.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { tap } from '../design/touch-lock-testing';
import { TOUCH_LOCK_NAME } from '../design/TouchLockButton';
import { endRideAnswer } from './end-ride-testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import {
  ANNOUNCEMENTS_STORAGE_KEY,
  DEFAULT_ANNOUNCEMENTS,
  writeAnnouncementPreference,
} from './hud/announce-preference';
import { RIDE_NOTICE_AFTER_SECONDS, RIDE_NOTICE_SECONDS } from './hud/ride-notice';
import type { LapRaceChoice } from './lap-race/choice';

const FRAME_MS = 500;
const SENTENCE = '3 weeks in a row with a ride. Keep it going.';

/** About 2.5 km round: out and back, so the road closes on itself. */
function route(loop: boolean): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 250; index += 1) {
    const out = loop && index > 125 ? 250 - index : index;
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (out * 10) / 111_320),
        degreesLongitude(-0.12 + (loop && index > 125 ? 0.0002 : 0)),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return {
    id: loop ? 'route-loop' : 'route-level',
    name: loop ? 'Loop' : 'Level',
    profile: routeProfile(points, { loop }),
    attempts: 0,
  };
}

function port(ridden: RidableRoute, streak: number | undefined): GamePort {
  return {
    listRoutes: () => Promise.resolve([ridden]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(220), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    ...(streak === undefined ? {} : { rideStreak: () => Promise.resolve(streak) }),
  };
}

function renderer(): GameRenderer {
  return {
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
}

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
/** What the HUD's one region said, a sentence each time it changed. */
let said: string[] = [];

beforeEach(() => {
  pending = [];
  nowMs = 0;
  said = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  localStorage.removeItem(ANNOUNCEMENTS_STORAGE_KEY);
});

const root = (): ParentNode => mounted?.container ?? document;

/** The HUD's one live region. */
function region(): string {
  return root().querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';
}

/** The streak's notice on the HUD, if it is there. */
function notice(): Element | undefined {
  return queryAll(root(), '.oyl-hud__notices > *').find((each) =>
    (each.textContent ?? '').includes(SENTENCE),
  );
}

/** Run frames until `seconds` of ride, noting each new sentence of the one region. */
async function rideTo(seconds: number): Promise<void> {
  while (nowMs < seconds * 1000) {
    // The renderer is loaded asynchronously, so the loop's first frame may not
    // be asked for yet: let what is loading land, a bounded number of times.
    for (let waits = 0; pending.length === 0 && waits < 50; waits += 1) await settle();
    const next = pending.shift();
    if (next === undefined) throw new Error('the ride asked for no frame');
    nowMs += FRAME_MS;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
    const sentence = region();
    if (sentence !== '' && sentence !== said.at(-1)) said.push(sentence);
  }
}

async function ride(options: {
  readonly streak?: number;
  readonly loop?: boolean;
  readonly lapRace?: LapRaceChoice;
}): Promise<void> {
  mounted = await mount(
    <GameView
      port={port(route(options.loop === true), options.streak)}
      renderer={() => Promise.resolve(renderer())}
      now={() => nowMs}
      {...(options.lapRace === undefined ? {} : { lapRace: options.lapRace })}
    />,
  );
  await settle();
  await pressRide();
}

/** Press *Ride* on the picker. */
async function pressRide(): Promise<void> {
  const press = queryAll<HTMLButtonElement>(root(), 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  expect(press?.disabled).toBe(false);
  await act(async () => {
    press?.click();
    await Promise.resolve();
  });
  await settle();
}

function lockButton(): HTMLButtonElement {
  const lock = queryAll<HTMLButtonElement>(root(), 'button').find(
    (button) => button.textContent === TOUCH_LOCK_NAME,
  );
  if (lock === undefined) throw new Error('no Lock on the HUD');
  return lock;
}

/** *Lock* on, with one tap. */
async function lock(): Promise<void> {
  tap(lockButton());
  await settle();
}

/** *Lock* off, from the keyboard: a tap would have to be held (`TouchLockButton.tsx`). */
async function unlock(): Promise<void> {
  await activateWithKeyboard(lockButton());
  await settle();
}

describe('a light ride notice, with no instance — #2388', () => {
  it('shows the streak from this device’s rides for a fixed time of ride, then it goes', async () => {
    await ride({ streak: 3 });
    await rideTo(RIDE_NOTICE_AFTER_SECONDS - 2);
    expect(notice()).toBeUndefined();

    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 2);
    expect(notice()).toBeDefined();
    // It is text: nothing in it to press, so nothing to take focus.
    expect(notice()?.querySelector('button, a, input, [tabindex]')).toBeNull();

    await rideTo(RIDE_NOTICE_AFTER_SECONDS + RIDE_NOTICE_SECONDS + 2);
    expect(notice()).toBeUndefined();
    // Once a ride: it does not come back.
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 3 * RIDE_NOTICE_SECONDS);
    expect(notice()).toBeUndefined();
  });

  it('is announced once, by the HUD’s one region, with announcements on', async () => {
    writeAnnouncementPreference(localStorage, { ...DEFAULT_ANNOUNCEMENTS, enabled: true });
    await ride({ streak: 3 });
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + RIDE_NOTICE_SECONDS + 10);
    expect(said.filter((sentence) => sentence.includes(SENTENCE))).toHaveLength(1);
  });

  it('is its own polite status message with announcements off, and the one region says nothing of it', async () => {
    await ride({ streak: 3 });
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 2);
    expect(notice()?.getAttribute('role')).toBe('status');
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + RIDE_NOTICE_SECONDS + 2);
    expect(said.some((sentence) => sentence.includes(SENTENCE))).toBe(false);
  });

  it('shows nothing with no streak to tell and with no port to read one', async () => {
    await ride({ streak: 1 });
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 4);
    // Any streak sentence at all, not only the three-week one.
    expect(root().querySelector('.oyl-hud__notices')?.textContent ?? '').not.toContain('in a row');
    mounted?.unmount();
    pending = [];
    nowMs = 0;
    await ride({});
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 4);
    expect(notice()).toBeUndefined();
  });

  it('is held back while Lock is on, and shown once it is off', async () => {
    writeAnnouncementPreference(localStorage, { ...DEFAULT_ANNOUNCEMENTS, enabled: true });
    await ride({ streak: 3 });
    await rideTo(4);
    await lock();
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 10);
    expect(notice()).toBeUndefined();
    expect(said.some((sentence) => sentence.includes(SENTENCE))).toBe(false);

    await unlock();
    expect(lockButton().getAttribute('aria-pressed')).toBe('false');
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 12);
    expect(notice()).toBeDefined();
  });

  it('goes when Lock goes on while it is shown', async () => {
    writeAnnouncementPreference(localStorage, { ...DEFAULT_ANNOUNCEMENTS, enabled: true });
    await ride({ streak: 3 });
    // Into the notice's first frame, before the region's window lets it speak.
    await rideTo(RIDE_NOTICE_AFTER_SECONDS);
    while (notice() === undefined && nowMs < (RIDE_NOTICE_AFTER_SECONDS + 2) * 1000) {
      await rideTo(nowMs / 1000 + 0.5);
    }
    expect(notice()).toBeDefined();
    await lock();
    expect(notice()).toBeUndefined();
  });

  it('is held back in a race', async () => {
    await ride({
      streak: 3,
      loop: true,
      lapRace: { laps: 5, bots: 1, tier: 'steady', itemsOn: false },
    });
    // A race is running: its standings are on the HUD.
    await rideTo(RIDE_NOTICE_AFTER_SECONDS + 10);
    expect(root().querySelector('section[aria-label="Race standings"]')).not.toBeNull();
    expect(notice()).toBeUndefined();
  });

  it('forgets Lock when a ride ends with it on, so the next ride shows its notice', async () => {
    await ride({ streak: 3 });
    await rideTo(4);
    await lock();
    // End ride is exempt from Lock: end it, and discard.
    await act(async () => {
      queryAll<HTMLButtonElement>(root(), 'button')
        .find((button) => button.textContent === 'End ride')
        ?.click();
      await Promise.resolve();
    });
    await settle();
    await act(async () => {
      endRideAnswer(root(), 'End ride').click();
      await Promise.resolve();
    });
    await settle();

    // The next ride on the same screen starts with Lock off, as the HUD shows.
    const start = nowMs;
    await pressRide();
    expect(lockButton().getAttribute('aria-pressed')).toBe('false');
    await rideTo(start / 1000 + RIDE_NOTICE_AFTER_SECONDS + 4);
    expect(notice()).toBeDefined();
  });
});
