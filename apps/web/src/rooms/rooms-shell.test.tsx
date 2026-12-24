// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A rider's room, through the real shell, wired as `main.tsx` wires it** —
 * #784 and #785.
 *
 * The real `AppShell` at the game route, handed a rooms port and a room port
 * built by `createRoomsPort` and `createRoomPort` over `localStorage` — as
 * `late-ports.ts` §`buildRoomsPort` and §`buildRoomPort` build them — with the
 * network scripted: the instance's HTTP answers (`rooms/rooms-testing.ts`) and a
 * room's socket played by hand. Every step is the rider's own: a code typed
 * into the picker's panel, *Join the room*, *Ride in the room*, *Start the
 * race*, *End ride*.
 *
 * ⚠️ This is how the room id reaches the game in the PRODUCT since #784 — the
 * picker's panel — which is what #919's review asked `room-shell-wiring` to be
 * extended to once it existed (#784's comment): the ticket asked for is the
 * room the panel entered, and no `roomId` is handed to the shell.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';
import { encodeMessage, type RoomMessage } from '@onyourleft/protocol';

import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import { NO_CARD_DEVICE } from '../instance/testing';
import type { GamePort, RidableRoute } from '../game/GameView';
import type { GameRenderer } from '../game/port';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from '../game/hud/announce-preference';
import { RACE_TEXT, ROOM_REFUSED_TEXT } from '../game/room-ride';
import { gameTrainerPortOver, type GameTrainerPort } from '../game/trainer-port';
import type { InstanceSocketEvents, OpenInstanceSocket } from '../instance/instance-transport';
import { INSTANCE_SESSION_STORAGE_KEY } from '../instance/instance-port';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from '../instance/sign-in';
import { createRoomPort } from '../net/room-port';
import { createRoomsPort } from '../net/rooms-port';
import { routeDigest } from './share';
import {
  ASK_FOR_RESULT_LABEL,
  RACE_LEFT_EARLY_TEXT,
  RACE_NO_RESULT_TEXT,
  RACE_NOT_OVER_TEXT,
} from './RaceResult';
import { PUBLIC_ROOMS_TEXT, publicRoomStartText } from './PublicRooms';
import {
  LIST_ROOM_TEXT,
  ROOM_DRAFT_STRENGTH_TEXT,
  ROOM_DRAFTING_TEXT,
  ROOMS_REFUSAL_TEXT,
} from './RoomPanel';
import { AppShell } from '../shell/AppShell';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { mount, settle, settledWhen, submitForm, typeInto, type Mounted } from '../testing/mount';
import {
  northProfile,
  roomRoute,
  ROOMS_ORIGIN,
  ScriptedInstance,
  zoneNorth,
} from './rooms-testing';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

const OWN_ROUTE: RidableRoute = {
  id: 'route-1',
  name: 'Up the hill',
  profile: northProfile(3_000),
  attempts: 0,
};

const GAME: GamePort = {
  listRoutes: () => Promise.resolve([OWN_ROUTE]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(240), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

const RENDERER: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('not chosen')),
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

let mounted: Mounted | undefined;
let frames: FrameRequestCallback[] = [];
let clock = 0;

beforeEach(() => {
  frames = [];
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  localStorage.setItem(
    INSTANCE_ACCOUNT_STORAGE_KEY,
    JSON.stringify({ origin: ROOMS_ORIGIN, instanceAthleteId: 'ath-1' }),
  );
  localStorage.setItem(
    INSTANCE_SESSION_STORAGE_KEY,
    JSON.stringify({ origin: ROOMS_ORIGIN, token: 'session-token' }),
  );
  globalThis.location.hash = '#/game';
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A room's socket, played by hand: what the client opened, and a way to answer on it. */
function handPlayedSockets(): {
  readonly open: OpenInstanceSocket;
  readonly urls: string[];
  say(message: RoomMessage): Promise<void>;
} {
  const urls: string[] = [];
  let events: InstanceSocketEvents | undefined;
  return {
    urls,
    open: (url, on) => {
      urls.push(url);
      events = on;
      queueMicrotask(() => {
        on.onOpen();
      });
      return { send: () => undefined, close: () => undefined };
    },
    say: async (message) => {
      // The socket is opened once the ticket has come back: wait for it.
      for (let i = 0; events === undefined && i < 20; i += 1) await settle();
      if (events === undefined) throw new Error('the client opened no socket');
      const on = events;
      await act(async () => {
        on.onText(encodeMessage(message));
        await Promise.resolve();
      });
    },
  };
}

/** Run `count` animation frames, `ms` apart on the page's clock. */
async function frame(count = 1, ms = 1_000): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    clock += ms;
    await act(async () => {
      const due = frames;
      frames = [];
      for (const callback of due) callback(clock);
      await Promise.resolve();
    });
  }
}

const button = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (each) => (each.textContent ?? '').trim() === name,
  );

async function press(name: string): Promise<void> {
  const found = button(name);
  if (found === undefined) throw new Error(`no “${name}” button`);
  await act(async () => {
    found.click();
    await Promise.resolve();
  });
  await settle();
}

/** The HUD's reading under `label`. */
function reading(label: string): string | undefined {
  const term = [...document.querySelectorAll('.oyl-hud__label')].find(
    (each) => each.textContent === label,
  );
  return term?.nextElementSibling?.textContent ?? undefined;
}

async function shell(
  instance: ScriptedInstance,
  sockets: ReturnType<typeof handPlayedSockets>,
  zones = [zoneNorth(50_000)],
  gameTrainer?: GameTrainerPort,
) {
  mounted = await mount(
    <AppShell
      capabilities={NO_BLUETOOTH}
      game={GAME}
      {...(gameTrainer === undefined ? {} : { gameTrainer })}
      gameRenderer={() => Promise.resolve(RENDERER)}
      riderMass={kilograms(70)}
      rooms={createRoomsPort({
        ...NO_CARD_DEVICE,
        storage: localStorage,
        zones: () => Promise.resolve(zones),
        builtInCourse: () => Promise.resolve(undefined),
        send: instance.send,
      })}
      room={createRoomPort({
        ...NO_CARD_DEVICE,
        storage: localStorage,
        send: instance.send,
        openSocket: sockets.open,
      })}
    />,
  );
  await settle();
}

/**
 * Settle until the page says `text`. Making a room digests the route with
 * WebCrypto, which is not a microtask: a fixed number of settles was not
 * always enough on a loaded machine.
 */
async function untilSaid(text: string): Promise<void> {
  for (let i = 0; i < 50 && !(document.body.textContent ?? '').includes(text); i += 1) {
    await settle();
  }
  expect(document.body.textContent).toContain(text);
}

async function joinByCode(code: string): Promise<void> {
  const input = [...document.querySelectorAll<HTMLInputElement>('input')].find(
    (each) => each.closest('label')?.textContent?.startsWith('Room code') === true,
  );
  if (input === undefined) throw new Error('no room code box');
  await typeInto(input, code);
  const form = input.closest('form');
  if (form === null) throw new Error('the code box is in no form');
  await submitForm(form);
  // Joining fetches the room's route and digests it with WebCrypto, which is
  // not a microtask: settle until the room is entered, as `untilSaid` does,
  // rather than a fixed count a loaded machine can outrun (#1388's CI).
  for (let i = 0; i < 50 && button('Ride in the room') === undefined; i += 1) {
    await settle();
  }
  if (button('Ride in the room') === undefined) throw new Error('the room was never entered');
}

describe('a group ride joined by its code — #784', () => {
  it('rides the room the panel entered: its route fetched by hash and checked, then a ticket for THAT room', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-joined', 'group', gpx, sha256);
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    await joinByCode('abcde-fghjk-mnpqr');
    expect(document.body.textContent).toContain('You are in a group ride on the room’s route.');
    await press('Ride in the room');
    await settle();
    expect(instance.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'POST /v1/rooms/join',
      'GET /v1/rooms/room-joined/route',
      'POST /v1/rooms/room-joined/ticket',
    ]);
    expect(sockets.urls).toEqual(['wss://ride.example/v1/rooms/room-joined/socket']);
    // The road ridden is the room's: its length, read back from the room's own GPX.
    expect(reading('To go')).toMatch(/^2\.5/);
  });

  it('leaves a room whose welcome names another route than the one fetched and checked — #784’s review (N1)', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-joined', 'group', gpx, sha256);
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    await press('Ride in the room');
    await settle();
    await sockets.say({
      type: 'welcome',
      riderId: 1,
      routeRef: { sha256: sha256.replace(/^./, sha256.startsWith('0') ? '1' : '0') },
      roomConfig: {
        kind: 'ride',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    await frame(2);
    expect(document.body.textContent).toContain(ROOM_REFUSED_TEXT['not-the-rooms-route']);
  });

  it('rides one of the rider’s own routes ALONE, even while a room is entered', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-joined', 'group', gpx, sha256);
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    await press(`Ride ${OWN_ROUTE.name}`);
    await settle();
    // No ticket and no socket: the rider's own route is not the room's road.
    expect(instance.seen.some((each) => each.path.endsWith('/ticket'))).toBe(false);
    expect(sockets.urls).toEqual([]);
    expect(reading('To go')).toMatch(/^3\.0/);
  });

  it('announces a rider joining and leaving, with announcements on — and nothing for the room as it was found', async () => {
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({
        ...DEFAULT_ANNOUNCEMENTS,
        enabled: true,
        powerEverySeconds: 'never',
        distanceEvery: 'never',
      }),
    );
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-joined', 'group', gpx, sha256);
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    await press('Ride in the room');
    await settle();
    const region = (): string =>
      document.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';
    const rider = (riderId: number, decimetres: number) => ({
      riderId,
      decimetres,
      centimetresPerSecond: 900,
      draftPercent: 0,
      flags: 0,
    });
    await sockets.say({
      type: 'welcome',
      riderId: 0,
      routeRef: { sha256 },
      roomConfig: {
        kind: 'ride',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    await sockets.say({ type: 'frame', tick: 1, riders: [rider(0, 10), rider(1, 12)] });
    await frame(3);
    expect(region()).not.toContain('joined');
    await sockets.say({
      type: 'frame',
      tick: 2,
      riders: [rider(0, 20), rider(1, 22), rider(2, 5)],
    });
    await frame(4);
    expect(region()).toBe('A rider joined the room.');
    await sockets.say({ type: 'frame', tick: 3, riders: [rider(0, 30), rider(2, 15)] });
    await frame(4);
    expect(region()).toBe('A rider left the room.');
  });
});

/**
 * #4716: the rider's own draft strength slider on the panel, by what the
 * instance answered — through the real `createRoomsPort`, so what the panel
 * reads is what the port made of the answer and not a fixture of it.
 */
describe('the rider’s own draft strength on the panel, by what the instance said — #4716', () => {
  const slider = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('.oyl-rooms__strength input[type="range"]');
  const said = (): string => document.body.textContent ?? '';

  /** A group ride that drafts, joined by its code: the join answer carries `extra` too. */
  async function joined(extra: Readonly<Record<string, unknown>>, creator = false) {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-joined', 'group', gpx, sha256, true, creator);
    instance.joined = { status: 200, body: { ...(instance.joined.body as object), ...extra } };
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    return { sockets, sha256 };
  }

  // A NEWER APP with an OLDER INSTANCE: one from before #4591 names no strength.
  it('draws no slider for a group ride joined on an instance that named no draft strength, and rides it all the same', async () => {
    const { sockets, sha256 } = await joined({});
    expect(said()).toContain('You are in a group ride on the room’s route.');
    expect(said()).toContain(ROOM_DRAFTING_TEXT.on);
    expect(slider()).toBeNull();
    // And nothing on the panel promises one.
    expect(said()).not.toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
    expect(said()).not.toContain('here before the ride');
    await press('Ride in the room');
    await settle();
    // That instance's room: a welcome that says no strength.
    await sockets.say({
      type: 'welcome',
      riderId: 0,
      routeRef: { sha256 },
      roomConfig: {
        kind: 'ride',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    await frame(2);
    expect(reading('To go')).toMatch(/^2\.5/);
    expect(document.querySelector('.oyl-hud__draft-strength')).toBeNull();
  });

  it('still draws it for the same room on an instance that names one', async () => {
    await joined({ draftStrengthPercent: 100 });
    expect(slider()).not.toBeNull();
    expect(slider()?.value).toBe('100');
    expect(said()).toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
  });

  it('goes by the instance’s word for the room’s own maker too, who joined it by its code', async () => {
    await joined({}, true);
    expect(slider()).toBeNull();
    expect(said()).not.toContain('here before the ride');
  });

  it('keeps it for a group ride made on this device, whose creation answer names no strength', async () => {
    const instance = new ScriptedInstance();
    await shell(instance, handPlayedSockets());
    await press('Make a room');
    await untilSaid('Its code is ABCDE-FGHJK-MNPQR.');
    expect(instance.seen.map((each) => each.path)).toEqual(['/v1/rooms']);
    // A group ride that drafts, and an answer of the room's id, code and digest only.
    expect(instance.seen[0]?.body).toMatchObject({ kind: 'group', drafting: true });
    expect(instance.created.body).not.toHaveProperty('draftStrengthPercent');
    expect(said()).toContain('You are in a group ride on the room’s route.');
    expect(slider()).not.toBeNull();
    expect(said()).toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
  });
});

describe('making a room — #784', () => {
  it('shows the code to share, and refuses a route in a privacy zone with no request at all', async () => {
    const instance = new ScriptedInstance();
    const sockets = handPlayedSockets();
    await shell(instance, sockets, [zoneNorth(0)]);
    await press('Make a room');
    // #4572: the refusal arrives once the rider’s zones have been read.
    await settledWhen(
      () =>
        (document.body.textContent ?? '').includes(
          'This route starts inside one of your privacy zones.',
        ),
      'the refusal to make a room',
    );
    expect(document.body.textContent).toContain(
      'This route starts inside one of your privacy zones.',
    );
    expect(instance.seen).toEqual([]);
    mounted?.unmount();
    mounted = undefined;

    const clear = new ScriptedInstance();
    await shell(clear, handPlayedSockets());
    await press('Make a room');
    await untilSaid('Its code is ABCDE-FGHJK-MNPQR.');
    expect(clear.seen.map((each) => each.path)).toEqual(['/v1/rooms']);
  });
});

describe('a private race — #785', () => {
  async function inARace(
    gameTrainer?: GameTrainerPort,
    joinedAsItsMaker = false,
  ): Promise<{
    instance: ScriptedInstance;
    sockets: ReturnType<typeof handPlayedSockets>;
    sha256: string;
  }> {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-race', 'race', gpx, sha256, true, joinedAsItsMaker);
    const sockets = handPlayedSockets();
    await shell(instance, sockets, undefined, gameTrainer);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    await press('Ride in the room');
    await settle();
    await sockets.say({
      type: 'welcome',
      riderId: 1,
      routeRef: { sha256 },
      roomConfig: {
        kind: 'race',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    return { instance, sockets, sha256 };
  }

  /** A race this rider MADE on their own route, ridden and welcomed. */
  async function inARaceTheyMade(): Promise<{
    instance: ScriptedInstance;
    sockets: ReturnType<typeof handPlayedSockets>;
  }> {
    const instance = new ScriptedInstance();
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    const race = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (each) => each.closest('label')?.textContent?.startsWith('Race') === true,
    );
    if (race === undefined) throw new Error('no Race choice');
    await act(async () => {
      race.click();
      await Promise.resolve();
    });
    await press('Make a room');
    await untilSaid('Its code is ABCDE-FGHJK-MNPQR.');
    const sent = instance.seen.find((each) => each.path === '/v1/rooms')?.body as { gpx: string };
    await press('Ride in the room');
    await settle();
    await sockets.say({
      type: 'welcome',
      riderId: 1,
      routeRef: { sha256: await routeDigest(sent.gpx) },
      roomConfig: {
        kind: 'race',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    return { instance, sockets };
  }

  it('offers a rider who joined by the code no start, and says the room’s maker starts it — the owner’s ruling of 2026-09-30', async () => {
    const { instance } = await inARace();
    await frame(2);
    expect(document.body.textContent).toContain(RACE_TEXT.waitingForItsMaker);
    expect(button('Start the race')).toBeUndefined();
    expect(instance.seen.some((each) => each.path.endsWith('/start'))).toBe(false);
  });

  it('offers the start to its maker who joined their own race by its code — after a reload, or on another device (#948 N1)', async () => {
    const { instance } = await inARace(undefined, true);
    await frame(2);
    expect(document.body.textContent).toContain(RACE_TEXT.waiting);
    expect(document.body.textContent).not.toContain(RACE_TEXT.waitingForItsMaker);
    await press('Start the race');
    expect(instance.seen.at(-1)).toMatchObject({
      method: 'POST',
      path: '/v1/rooms/room-race/start',
    });
  });

  it('says to confirm the address when the hosted sign-up held the start (#3983)', async () => {
    const { instance } = await inARace(undefined, true);
    instance.started = HELD;
    await frame(2);
    await press('Start the race');
    await frame(1);
    expect(document.body.textContent).toContain(
      `The race was not started. ${ACCOUNT_UNCONFIRMED_TEXT}`,
    );
    expect(document.body.textContent).not.toContain('it may have been started already');
  });

  it('holds the rider on the line until the room starts the race, whatever they pedal, and its maker starts it', async () => {
    const { instance, sockets } = await inARaceTheyMade();
    await frame(5);
    const atTheLine = reading('To go');
    expect(document.body.textContent).toContain(RACE_TEXT.waiting);
    // Pedalling 240 W for five seconds moved nothing: the rider is held.
    await frame(5);
    expect(reading('To go')).toBe(atTheLine);

    await press('Start the race');
    expect(instance.seen.at(-1)).toMatchObject({
      method: 'POST',
      path: '/v1/rooms/room-abc/start',
    });
    await sockets.say({ type: 'countdown', startsInMs: 10_000 });
    await frame(1, 3_000);
    expect(document.body.textContent).toContain('The race starts in 7 seconds.');
    // Counting down is still held: the room's first frame is what starts it.
    await frame(5);
    expect(reading('To go')).toBe(atTheLine);
    await sockets.say({ type: 'frame', tick: 1, riders: [] });
    await frame(3);
    expect(reading('To go')).not.toBe(atTheLine);
    // #2546, the owner's ruling of 2026-11-12: the start follows the rider's
    // announcements setting, off here, so the region does not say it (it said
    // it whatever the setting until then; `lap-race-countdown-wiring.test.tsx`
    // holds both settings).
    expect(document.querySelector('[data-oyl-announcer="hud"]')?.textContent).not.toBe(
      RACE_TEXT.go,
    );
  });

  it('asks nothing for a race the rider leaves while it runs, and shows its result on a press once the instance has it — #785’s review (N5)', async () => {
    const { instance, sockets } = await inARace();
    await sockets.say({ type: 'frame', tick: 1, riders: [] });
    await frame(3);
    await press('End ride');
    await press('End ride');
    await settle();
    // Offered, and nothing asked: no list, no request.
    expect(document.body.textContent).toContain(RACE_LEFT_EARLY_TEXT);
    expect(document.querySelector('ol')).toBeNull();
    expect(instance.seen.some((each) => each.path.endsWith('/results'))).toBe(false);
    // Asked while the race is still ridden: the instance withholds it, and says nothing more.
    await press(ASK_FOR_RESULT_LABEL);
    await settle();
    expect(document.body.textContent).toContain(RACE_NOT_OVER_TEXT);
    expect(document.querySelector('ol')).toBeNull();
    // Asked once it is over: the room's own order.
    instance.publish([
      {
        place: 1,
        displayName: 'Ann',
        you: false,
        finishMs: 3_725_000,
        wattsPerKilogram: 6.6,
        flags: [],
      },
      {
        place: 2,
        displayName: 'Me',
        you: true,
        finishMs: 3_900_000,
        wattsPerKilogram: 3.4,
        flags: [],
      },
    ]);
    await press(ASK_FOR_RESULT_LABEL);
    await settle();
    const rows = [...document.querySelectorAll('.oyl-race-result__rows li')].map(
      (row) => row.textContent,
    );
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain('2nd You');
    expect(instance.seen.filter((each) => each.path.endsWith('/results'))).toHaveLength(2);
  });

  it('says a race that is over with no result has none, rather than “ask again later” — #948 N-d', async () => {
    const { instance, sockets } = await inARace();
    await sockets.say({ type: 'frame', tick: 1, riders: [] });
    await frame(3);
    await press('End ride');
    await press('End ride');
    await settle();
    // A restart interrupted the race: the instance says it is over, undecided.
    instance.results = {
      status: 409,
      body: { error: { code: 'race_without_result', message: 'No result.' } },
    };
    await press(ASK_FOR_RESULT_LABEL);
    await settle();
    expect(document.body.textContent).toContain(RACE_NO_RESULT_TEXT);
    expect(document.body.textContent).not.toContain(RACE_NOT_OVER_TEXT);
    expect(document.querySelector('ol')).toBeNull();
  });

  it('shows no ordered result while the race runs, and the room’s own after it — W/kg beside others, every flag to everyone', async () => {
    const { instance, sockets } = await inARace();
    await sockets.say({ type: 'frame', tick: 1, riders: [] });
    await frame(3);
    expect(document.querySelector('ol')).toBeNull();
    expect(document.body.textContent).not.toContain('Race result');
    instance.publish([
      {
        place: 1,
        displayName: 'Ann',
        you: false,
        finishMs: 3_725_000,
        wattsPerKilogram: 6.6,
        flags: [{ durationSeconds: 1200, overWattsPerKilogram: 6.5 }],
      },
      {
        place: 2,
        displayName: null,
        you: false,
        finishMs: null,
        wattsPerKilogram: null,
        flags: [],
      },
      {
        place: 3,
        displayName: 'Me',
        you: true,
        finishMs: 3_900_000,
        wattsPerKilogram: 3.4,
        flags: [],
      },
    ]);
    await sockets.say({ type: 'finish', order: [0, 2, 1] });
    await frame(2);
    // Said over: still no list on the stage while the rider is on it.
    expect(document.body.textContent).toContain(
      'The race is over. End the ride to see its result.',
    );
    expect(document.querySelector('ol')).toBeNull();
    await press('End ride');
    await press('End ride');
    await settle();
    await settle();
    const rows = [...document.querySelectorAll('.oyl-race-result__rows li')].map(
      (row) => row.textContent,
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('1st Ann — 1:02:05, 6.6 W/kg');
    expect(rows[0]).toContain('Flagged: over 6.5 W/kg for 20 minutes.');
    expect(rows[1]).toContain('2nd A rider');
    // The rider's own line may carry their own watts; nobody else's does.
    expect(rows[2]).toMatch(/3rd You — 1:05:00, 3\.4 W\/kg, \d+ W/);
    for (const other of rows.slice(0, 2)) expect(other).not.toMatch(/\d W\b(?!\/kg)/);
    expect(instance.seen.at(-1)).toMatchObject({ path: '/v1/rooms/room-race/results' });
  });

  it('records the ride in the room, and keeps the room’s word on the race with it — #785, the owner’s ruling of 2026-10-14', async () => {
    const asked: string[] = [];
    const races: unknown[] = [];
    const trainer: GameTrainerPort = {
      ...gameTrainerPortOver(undefined),
      recordRoomRide: () => {
        asked.push('record');
        return Promise.resolve(true);
      },
      roomRaceEnded: (race) => {
        races.push(race);
      },
    };
    const { sockets } = await inARace(trainer);
    // #1360's review (N6): asked once the room has let the rider in — on the
    // first frame after its welcome — and only once.
    await frame(1);
    expect(asked).toEqual(['record']);
    await sockets.say({ type: 'frame', tick: 1, riders: [] });
    await frame(2);
    // This rider is seat 1, third in the room's order.
    await sockets.say({ type: 'finish', order: [0, 2, 1] });
    await frame(2);
    expect(races).toEqual([]);
    await press('End ride');
    await press('End ride');
    await settle();
    expect(races).toEqual([{ roomId: 'room-race', place: 3, finishers: 3 }]);
    expect(asked).toEqual(['record']);
  });

  it('starts no recording for a ride the room refuses — #1360’s review (N6)', async () => {
    const asked: string[] = [];
    const trainer: GameTrainerPort = {
      ...gameTrainerPortOver(undefined),
      recordRoomRide: () => {
        asked.push('record');
        return Promise.resolve(true);
      },
    };
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-race', 'race', gpx, sha256);
    const sockets = handPlayedSockets();
    await shell(instance, sockets, undefined, trainer);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    await press('Ride in the room');
    await settle();
    // Nothing is asked before the room answers…
    await frame(2);
    expect(asked).toEqual([]);
    // …and nothing when it says no: a welcome to another route than the one
    // fetched and checked is left (#784's review, N1).
    await sockets.say({
      type: 'welcome',
      riderId: 1,
      routeRef: { sha256: sha256.replace(/^./, sha256.startsWith('0') ? '1' : '0') },
      roomConfig: {
        kind: 'race',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    await frame(3);
    expect(document.body.textContent).toContain(ROOM_REFUSED_TEXT['not-the-rooms-route']);
    // The rider rides on alone, unrecorded as any game ride with no recording
    // is, and no saved ride is put away.
    expect(asked).toEqual([]);
  });
});

describe('public rooms — #788', () => {
  const STARTS_AT = 1_790_001_800;
  const LISTED = {
    roomId: 'room-pub',
    kind: 'group',
    startsAt: STARTS_AT,
    lengthMetres: 2_500,
    climbMetres: 24,
  } as const;

  const startsWithText = (prefix: string): HTMLButtonElement | undefined =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) =>
      (each.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(prefix),
    );

  async function pressStartingWith(prefix: string): Promise<void> {
    const found = startsWithText(prefix);
    if (found === undefined) throw new Error(`no button starting “${prefix}”`);
    await act(async () => {
      found.click();
      await Promise.resolve();
    });
    await settle();
  }

  async function check(labelStart: string): Promise<void> {
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (each) => each.closest('label')?.textContent?.startsWith(labelStart) === true,
    );
    if (box === undefined) throw new Error(`no “${labelStart}” box`);
    await act(async () => {
      box.click();
      await Promise.resolve();
    });
  }

  it('says public rooms are for adults, lists them, joins one, rides it, and reports a rider in it in two presses', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.list(LISTED, gpx, sha256);
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    expect(document.body.textContent).toContain(PUBLIC_ROOMS_TEXT.adults);
    // Nothing is asked of the instance until the rider asks to see them.
    expect(instance.seen).toEqual([]);
    await press(PUBLIC_ROOMS_TEXT.show);
    const start = publicRoomStartText(STARTS_AT);
    await untilSaid(`Group ride, starts ${start} — 2.5 km, 24 m of climbing, drafting`);
    await pressStartingWith(`Join the group ride starting at ${start}`);
    for (let i = 0; i < 50 && button('Ride in the room') === undefined; i += 1) await settle();
    expect(document.body.textContent).toContain(LIST_ROOM_TEXT.listed(start));
    expect(document.body.textContent).not.toContain('Its code is');
    await press('Ride in the room');
    await settle();
    expect(instance.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'GET /v1/rooms/public',
      'POST /v1/rooms/room-pub/join',
      'GET /v1/rooms/room-pub/route',
      'POST /v1/rooms/room-pub/ticket',
    ]);
    expect(sockets.urls).toEqual(['wss://ride.example/v1/rooms/room-pub/socket']);

    // #789's Report, in the public room: *Follow*, then two presses.
    const rider = (riderId: number, decimetres: number) => ({
      riderId,
      decimetres,
      centimetresPerSecond: 900,
      draftPercent: 0,
      flags: 0,
    });
    await sockets.say({
      type: 'welcome',
      riderId: 0,
      routeRef: { sha256 },
      roomConfig: {
        kind: 'ride',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    for (let tick = 1; tick <= 3; tick += 1) {
      await sockets.say({
        type: 'frame',
        tick,
        riders: [rider(0, tick * 10), rider(4, 40 + tick * 10)],
      });
      await frame(2);
    }
    await press('Follow the next rider near you');
    await frame(2);
    await pressStartingWith('Report');
    await pressStartingWith('Cheating');
    await settle();
    expect(instance.seen.at(-1)).toMatchObject({
      method: 'POST',
      path: '/v1/rooms/room-pub/reports',
      body: { riderId: 4, reason: 'cheating' },
    });
  });

  it('says why the listing is refused: an account not eligible, and an instance offering none', async () => {
    const instance = new ScriptedInstance();
    instance.listing = { status: 403, body: { error: { code: 'not_eligible' } } };
    await shell(instance, handPlayedSockets());
    await press(PUBLIC_ROOMS_TEXT.show);
    await untilSaid(ROOMS_REFUSAL_TEXT['not-eligible']);
    instance.listing = { status: 404, body: { error: { code: 'not_found' } } };
    await press(PUBLIC_ROOMS_TEXT.again);
    await untilSaid(ROOMS_REFUSAL_TEXT['no-public-rooms']);
    instance.listing = { status: 200, body: { rooms: [] } };
    await press(PUBLIC_ROOMS_TEXT.again);
    await untilSaid(PUBLIC_ROOMS_TEXT.none);

    // Two rooms, shown in the instance's order and no other — a race that
    // starts later than a group ride stays after it, whatever its kind.
    const later = { ...LISTED, roomId: 'room-later', kind: 'race', startsAt: STARTS_AT + 3_600 };
    instance.listing = {
      status: 200,
      body: {
        rooms: [LISTED, later].map((each) => ({
          ridingPosition: 'hoods',
          drafting: true,
          loop: false,
          ...each,
        })),
      },
    };
    await press(PUBLIC_ROOMS_TEXT.again);
    await untilSaid('Race, starts');
    expect(
      [...document.querySelectorAll('.oyl-rooms__listing li')].map(
        (each) => (each.textContent ?? '').split(',')[0],
      ),
    ).toEqual(['Group ride', 'Race']);
  });

  it('makes a listed room: its start sent, no code shown, and its maker offered the start of its race', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_790_000_000_000);
    const instance = new ScriptedInstance();
    instance.created = { status: 200, body: { roomId: 'room-pub', routeSha256: 'x' } };
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    const race = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (each) => each.closest('label')?.textContent?.startsWith('Race') === true,
    );
    await act(async () => {
      race?.click();
      await Promise.resolve();
    });
    await check(LIST_ROOM_TEXT.choice);
    // What listing it sends, said before it is made.
    expect(document.body.textContent).toContain(PUBLIC_ROOMS_TEXT.sent);
    const select = [...document.querySelectorAll<HTMLSelectElement>('select')].find(
      (each) => each.closest('label')?.textContent?.startsWith(LIST_ROOM_TEXT.startsIn) === true,
    );
    if (select === undefined) throw new Error('no start choice');
    await act(async () => {
      select.value = '60';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    await press('Make a room');
    const startsAt = 1_790_000_000 + 60 * 60;
    await untilSaid(LIST_ROOM_TEXT.listed(publicRoomStartText(startsAt)));
    expect(document.body.textContent).not.toContain('Its code is');
    const sent = instance.seen.find((each) => each.path === '/v1/rooms')?.body as {
      visibility: string;
      startsAt: number;
      gpx: string;
    };
    expect(sent.visibility).toBe('public');
    expect(sent.startsAt).toBe(startsAt);
    await press('Ride in the room');
    await settle();
    await sockets.say({
      type: 'welcome',
      riderId: 1,
      routeRef: { sha256: await routeDigest(sent.gpx) },
      roomConfig: {
        kind: 'race',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
    });
    await frame(2);
    // Its maker starts it, as the maker of a room shared by its code does.
    expect(button('Start the race')).toBeDefined();
  });

  it('names every limit a create can meet when a listed room is refused for one', async () => {
    const instance = new ScriptedInstance();
    instance.created = { status: 429, body: { error: { code: 'rate_limited' } } };
    await shell(instance, handPlayedSockets());
    await check(LIST_ROOM_TEXT.choice);
    await press('Make a room');
    await untilSaid(LIST_ROOM_TEXT.tooMany);
    // The server answers three limits alike, so the text may not name only one.
    expect(LIST_ROOM_TEXT.tooMany).toMatch(
      /three public rooms a day.*ten rooms an hour.*five open/,
    );
  });
});

/** The hosted sign-up's refusal of a held route, as `apps/instance` §`errors.ts` sends it (#3983). */
const HELD = {
  status: 403,
  body: { error: { code: 'account_unconfirmed', message: 'Confirm your address.' } },
};

describe('an account the hosted sign-up still holds — #3983', () => {
  it('says to confirm the address when making a room was held', async () => {
    const instance = new ScriptedInstance();
    instance.created = HELD;
    await shell(instance, handPlayedSockets());
    await press('Make a room');
    await untilSaid(ROOMS_REFUSAL_TEXT['account-unconfirmed']);
    expect(ROOMS_REFUSAL_TEXT['account-unconfirmed']).toBe(ACCOUNT_UNCONFIRMED_TEXT);
  });

  it('says to confirm the address when joining by a code was held', async () => {
    const instance = new ScriptedInstance();
    instance.joined = HELD;
    await shell(instance, handPlayedSockets());
    const input = [...document.querySelectorAll<HTMLInputElement>('input')].find(
      (each) => each.closest('label')?.textContent?.startsWith('Room code') === true,
    );
    if (input === undefined) throw new Error('no room code box');
    await typeInto(input, 'ABCDE-FGHJK-MNPQR');
    const form = input.closest('form');
    if (form === null) throw new Error('the code box is in no form');
    await submitForm(form);
    await untilSaid(ACCOUNT_UNCONFIRMED_TEXT);
    expect(button('Ride in the room')).toBeUndefined();
  });

  it('says to confirm the address when the room’s ticket was held, and rides on alone', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute(2_500);
    instance.offer('room-joined', 'group', gpx, sha256);
    instance.ticket = HELD;
    const sockets = handPlayedSockets();
    await shell(instance, sockets);
    await joinByCode('ABCDE-FGHJK-MNPQR');
    await press('Ride in the room');
    await frame(2);
    expect(document.body.textContent).toContain(ROOM_REFUSED_TEXT['account-unconfirmed']);
    expect(ROOM_REFUSED_TEXT['account-unconfirmed']).toContain(ACCOUNT_UNCONFIRMED_TEXT);
    expect(sockets.urls).toEqual([]);
  });
});
