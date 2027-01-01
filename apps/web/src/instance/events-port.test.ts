// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The client's side of planned group rides (#5132, ADR 0128), read through a
 * real instance: `apps/instance`'s own test world, with events on and its
 * keys, by a computed `import()`, as `net/rooms-sealed.test.ts` reads it. Then
 * which events a hostile one could have drawn. Whole answers a real instance
 * never gives are in `events-answers.test.ts`.
 */

import { unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import { createStoreHarness, type StoreHarness } from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { answeredEvent } from './events-testing';
import {
  createEventsPort,
  EVENTS_STAND_MS,
  parseEvent,
  parseEventPage,
  type EventsPort,
} from './events-port';
import {
  createInstancePort,
  INSTANCE_SESSION_STORAGE_KEY,
  type InstancePortDependencies,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { LOADED_FROM_A_WEBSITE, LOADED_LOCALLY } from './testing';

interface Planned {
  readonly id: string;
  readonly name: string;
  readonly startsAt: number;
  readonly endsAt: number;
}
interface World {
  readonly instance: { handler(request: Request): Promise<Response> };
  freshRead<T>(
    read: (store: { putEvent(event: unknown): Promise<void> }) => Promise<T>,
  ): Promise<T>;
  readonly instanceKeys: { show(): Promise<{ readonly card: string }> };
  close(): Promise<void>;
}
interface Testing {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options: object): Promise<World>;
}
interface EventsTesting {
  readonly EVENTS_ON: object;
  eventFixture(over: Partial<Planned>): unknown;
}

let testing: Testing;
let eventsTesting: EventsTesting;
beforeAll(async () => {
  const from = (path: string): string =>
    new URL(`../../../instance/src/${path}`, import.meta.url).href;
  testing = (await import(/* @vite-ignore */ from('auth/identity-testing.ts'))) as Testing;
  eventsTesting = (await import(
    /* @vite-ignore */ from('events/events-testing.ts')
  )) as EventsTesting;
});

const worlds: World[] = [];
const harnesses: StoreHarness[] = [];
afterEach(async () => {
  for (const each of worlds.splice(0)) await each.close();
  for (const each of harnesses.splice(0)) await each.destroy();
});

async function world(on = true): Promise<World> {
  const started = await testing.startIdentityInstance({
    ...(on ? eventsTesting.EVENTS_ON : {}),
    startsAt: Date.now(),
  });
  worlds.push(started);
  return started;
}

function memoryStorage(): InstanceStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

const ID = 'e1'.repeat(16);

async function plan(w: World, over: Partial<Planned> = {}): Promise<number> {
  const startsAt = Math.floor(Date.now() / 1000) + 600;
  await w.freshRead((store) =>
    store.putEvent(
      eventsTesting.eventFixture({ id: ID, startsAt, endsAt: startsAt + 3_600, ...over }),
    ),
  );
  return startsAt;
}

/** A device signed in to `w` with its card, every request of it counted. */
async function device(w: World) {
  const store = createStoreHarness();
  harnesses.push(store);
  const storage = memoryStorage();
  const send = vi.fn<InstanceSend>((url, init) => w.instance.handler(new Request(url, init)));
  const dependencies: InstancePortDependencies = {
    storage,
    loadedFrom: LOADED_LOCALLY,
    ensureLocalAthlete: () =>
      store.write(async (open) =>
        ensureLocalAthlete(open, unixSeconds(Math.floor(Date.now() / 1000))),
      ),
    signingKey: () => store.write(async (open) => ensureDeviceSigningKey(open, LOCAL_ATHLETE)),
    send,
  };
  const connected = await createInstancePort(dependencies).connect(
    testing.TEST_ORIGIN,
    'Anna',
    (await w.instanceKeys.show()).card,
  );
  expect(connected).toMatchObject({ kind: 'connected' });
  send.mockClear();
  const clock = { ms: 0 };
  const port = (over: Partial<InstancePortDependencies> = {}): EventsPort =>
    createEventsPort({ ...dependencies, ...over, monotonic: () => clock.ms });
  return { storage, send, port, clock };
}

const pathsOf = (send: { readonly mock: { readonly calls: readonly unknown[][] } }): string[] =>
  send.mock.calls.map(([url]) => new URL(url as string).pathname);

describe('a rider signed in to a server that plans rides', () => {
  it('reads the list and one ride, sealed, and sends nothing else', async () => {
    const w = await world();
    const startsAt = await plan(w, { name: 'Evening Spin' });
    const { port, send } = await device(w);
    const events = port();

    const list = await events.list();
    expect(list).toMatchObject({
      kind: 'listed',
      mayTakePart: true,
      events: [{ eventId: ID, name: 'Evening Spin', startsAt, length: { minutes: 60 } }],
    });
    const page = await events.event(ID);
    expect(page).toMatchObject({
      kind: 'event',
      event: { eventId: ID, answeredCourse: { course: 'circuit:fixture', loop: true } },
    });
    expect(new Set(pathsOf(send))).toEqual(new Set(['/v1/instance/keys', '/v1/sealed']));
  });

  it('keeps nothing of either on the device', async () => {
    const w = await world();
    await plan(w, { name: 'Evening Spin' });
    const { port, storage } = await device(w);
    const before = new Map(storage.map);
    await port().list();
    await port().event(ID);
    expect(storage.map).toEqual(before);
  });

  it('counts on from the server’s time, whatever this device’s clock says', async () => {
    const w = await world();
    await plan(w);
    const { port, clock } = await device(w);
    const list = await port().list();
    if (list.kind !== 'listed') throw new Error(list.kind);
    const told = list.now();
    const wall = vi.spyOn(Date, 'now').mockReturnValue(0);
    clock.ms += 90_000;
    expect(list.now()).toBe(told + 90);
    // And a clock that went back changes nothing either.
    clock.ms = -5_000;
    expect(list.now()).toBe(told);
    wall.mockRestore();
  });

  it('tells a ride that is over, or never was, from nothing', async () => {
    const w = await world();
    const { port } = await device(w);
    expect(await port().event('0'.repeat(32))).toEqual({ kind: 'gone' });
  });

  it('sends nothing for an address that is no event’s', async () => {
    const w = await world();
    const { port, send } = await device(w);
    for (const typed of ['', '../auth/session', `${ID}/join`, ID.toUpperCase()]) {
      expect(await port().event(typed)).toEqual({ kind: 'gone' });
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe('whether the navigation shows it', () => {
  it('is asked again for a rider who has signed in again since', async () => {
    const w = await world();
    const { port, send, storage } = await device(w);
    const events = port();
    expect(await events.shown()).toBe(true);
    send.mockClear();
    const held = JSON.parse(storage.map.get(INSTANCE_SESSION_STORAGE_KEY) as string) as {
      token: string;
    };
    // Another sign-in's token. This device's key renews it (#4514), so the
    // answer is the same: what is held is that it was asked for.
    const token = [...held.token].reverse().join('');
    storage.map.set(INSTANCE_SESSION_STORAGE_KEY, JSON.stringify({ ...held, token }));
    await events.shown();
    expect(send).toHaveBeenCalled();
  });

  it('does for a server that plans rides, and asks it once in five minutes', async () => {
    const w = await world();
    const { port, send, clock } = await device(w);
    const events = port();
    expect(await events.shown()).toBe(true);
    const asked = send.mock.calls.length;
    clock.ms += EVENTS_STAND_MS - 1;
    expect(await events.shown()).toBe(true);
    expect(send).toHaveBeenCalledTimes(asked);
    clock.ms += 1;
    await events.shown();
    expect(send.mock.calls.length).toBeGreaterThan(asked);
  });

  it('does not for one that has them off, and says so from the same read', async () => {
    const w = await world(false);
    const { port } = await device(w);
    expect(await port().shown()).toBe(false);
    expect(await port().list()).toEqual({ kind: 'not-offered' });
  });

  it('does for one that could not be reached, so that the page can say so', async () => {
    const w = await world();
    const { port } = await device(w);
    const events = port({ send: () => Promise.reject(new TypeError('offline')) });
    expect(await events.shown()).toBe(true);
    expect(await events.list()).toEqual({ kind: 'unreachable' });
    expect(await events.event(ID)).toEqual({ kind: 'unreachable' });
  });

  it('does not stand for whoever signs in next', async () => {
    const w = await world();
    const { port, storage } = await device(w);
    const events = port();
    expect(await events.shown()).toBe(true);
    storage.map.clear();
    expect(await events.shown()).toBe(false);
  });
});

describe('a device with no server to ask (ADR 0036 D-3, ADR 0128 D-2.5)', () => {
  it('sends nothing at all, signed out or unable to seal', async () => {
    const w = await world();
    const { port, send } = await device(w);
    const alone = [
      [port({ storage: memoryStorage() }), 'not-signed-in'],
      [port({ loadedFrom: LOADED_FROM_A_WEBSITE }), 'cannot-seal'],
    ] as const;
    for (const [events, reason] of alone) {
      expect(events.offered()).toBe(false);
      expect(await events.shown()).toBe(false);
      expect(await events.list()).toEqual({ kind: 'refused', reason });
      expect(await events.event(ID)).toEqual({ kind: 'refused', reason });
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe('an answer that is not to be believed', () => {
  it('reads an event as the instance gives it', () => {
    expect(parseEvent(answeredEvent())).toMatchObject({
      name: 'Evening Spin',
      course: 'circuit:kestrel',
    });
    expect(parseEvent(answeredEvent({ laps: 5, minutes: null }))?.length).toEqual({ laps: 5 });
  });

  it.each([
    ['an id that is a path', { eventId: '../../v1/auth/session' }],
    ['a name with a line break', { name: 'Spin\nAnna is at home' }],
    ['a name that turns the text round', { name: 'Spin \u202Egnip' }],
    ['a name that cannot be seen', { name: 'Spin\u200B' }],
    ['a name longer than a name', { name: 'x'.repeat(41) }],
    ['no name', { name: '' }],
    ['a race, which this app cannot ride', { kind: 'race' }],
    ['a state it does not know', { state: 'on fire' }],
    ['an opening it does not know', { opening: 'soon' }],
    ['a start that is no time', { startsAt: Number.NaN }],
    ['a start in the year 275760', { startsAt: 8_640_000_000_000 }],
    ['a length twice over', { laps: 5 }],
    ['no length', { minutes: null }],
    ['a length without end', { minutes: 1e9 }],
    ['a course that is an address', { course: 'https://example.org/course.gpx' }],
    ['a course’s length that is no number', { lengthMetres: 'long' }],
    ['a climb without end', { climbMetres: Infinity }],
  ])('leaves out an event with %s', (_what, over) => {
    expect(parseEvent(answeredEvent(over))).toBeUndefined();
  });

  it('leaves the page out for a digest that is none, and for no grade steps', () => {
    expect(parseEventPage(answeredEvent())).toBeDefined();
    expect(parseEventPage(answeredEvent({ routeSha256: 'x' }))).toBeUndefined();
    expect(parseEventPage(answeredEvent({ grades: 'flat' }))).toBeUndefined();
    for (const nothing of [null, undefined, 7, 'event', []]) {
      expect(parseEventPage(nothing)).toBeUndefined();
    }
  });
});
