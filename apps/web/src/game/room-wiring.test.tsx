// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #782 and #783 through the real game: a ride in a room, driven through the
 * real `GameView`, the real picker, the real `GameSimulation`, the real
 * `RoomSession` behind `net/room-port.ts` §`roomPortOver` and a scripted room
 * (`net/testing.ts`) — and read back off what the RENDERER and the HUD were
 * handed, never off the session alone.
 *
 * The only doubles are the store behind `GamePort`, the GL context behind
 * `GameRenderer`, the clock, and the room's half of the wire.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { mount, queryAll, settle, submitForm, typeInto, type Mounted } from '../testing/mount';
import { roomPortOver, type RoomPort } from '../net/room-port';
import type { EnteredRoom, RoomsPort } from '../net/rooms-port';
import { flush, frameRider, ManualClock, ScriptedRoom, standingsRider } from '../net/testing';
import { REJOIN_GIVE_UP_MS } from '../net/room-session';
import { endRideAnswer } from './end-ride-testing';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer, SceneFrame } from './port';
import { nameTags } from './name-tags';
import type { QualitySettings } from './quality';
import { DRAFT_READING_STORAGE_KEY } from './draft-preference';
import { ANNOUNCEMENTS_STORAGE_KEY } from './hud/announce-preference';
import { NO_GAME_TRAINER, type GameTrainerPort } from './trainer-port';
import { DRAFT_SPOKEN, ROOM_LOST_SPOKEN, ROOM_LOST_TEXT, ROOM_REFUSED_TEXT } from './room-ride';

/** Five level kilometres. */
function levelRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 500; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-level', name: 'Level', profile: routeProfile(points), attempts: 0 };
}

function pedallingPort(route: RidableRoute, power: () => number = () => 250): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(power()), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

function capturingRenderer(frames: SceneFrame[], world?: QualitySettings['world']): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      drawnWorld: world,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        frames.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/** A mass nothing else in a frame could be by accident. */
const DECLARED_MASS = 73.37;
const FRAME_MS = 250;

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let clock: ManualClock;

beforeEach(() => {
  pending = [];
  nowMs = 0;
  clock = new ManualClock();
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
});

async function pump(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const next = pending.shift();
    if (next === undefined) return;
    nowMs += FRAME_MS;
    await clock.advance(FRAME_MS);
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
  }
}

function portFor(room: ScriptedRoom): RoomPort {
  return roomPortOver((mass) => room.link(mass), { timers: clock, now: () => nowMs });
}

async function rideInRoom(
  room: ScriptedRoom,
  inRoom = true,
  declared = true,
  under?: { readonly trainer: GameTrainerPort; readonly power: () => number },
  world?: QualitySettings['world'],
): Promise<{ readonly drawn: SceneFrame[] }> {
  const roomId = inRoom ? 'room-1' : undefined;
  const drawn: SceneFrame[] = [];
  mounted = await mount(
    <GameView
      port={pedallingPort(levelRoute(), under?.power)}
      {...(under === undefined ? {} : { trainer: under.trainer })}
      renderer={() => Promise.resolve(capturingRenderer(drawn, world))}
      now={() => nowMs}
      {...(declared ? { riderMass: kilograms(DECLARED_MASS) } : {})}
      room={portFor(room)}
      {...(roomId === undefined ? {} : { roomId })}
    />,
  );
  await settle();
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
  await flush();
  return { drawn };
}

/** Every key and every plain number anywhere in a frame, typed arrays skipped. */
function walk(value: unknown, keys: string[], numbers: number[], seen = new Set<unknown>()): void {
  if (typeof value === 'number') {
    numbers.push(value);
    return;
  }
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  if (ArrayBuffer.isView(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) walk(item, keys, numbers, seen);
    return;
  }
  for (const [key, inner] of Object.entries(value)) {
    keys.push(key);
    walk(inner, keys, numbers, seen);
  }
}

const hudText = (): string => mounted?.container.textContent ?? '';

describe('a ride in a room — #782, #783', () => {
  it('rides exactly as before with no room id: nothing is joined and nothing remote is drawn', async () => {
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room, false);
    await pump(20);
    expect(room.masses).toEqual([]);
    expect(room.sockets).toEqual([]);
    expect(drawn.length).toBeGreaterThan(5);
    for (const frame of drawn) {
      expect(frame.markers.every((marker) => marker.kind !== 'remote')).toBe(true);
    }
    expect(hudText()).not.toContain('Nearby');
  });

  it('draws the other riders the room sends as remote markers, and none beyond the road it built', async () => {
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room);
    room.accept();
    room.welcome(0);
    for (let tick = 1; tick <= 5; tick += 1) {
      room.frame(tick, [
        frameRider(1, 20 + tick * 8),
        frameRider(2, 40 + tick * 8),
        // Four kilometres up the road: past the corridor, so not drawn.
        frameRider(3, 4_000 + tick * 8),
      ]);
      await pump(4);
    }
    const last = drawn.at(-1);
    expect(last?.markers.filter((marker) => marker.kind === 'remote')).toHaveLength(2);
    expect(last?.markers[0]?.kind).toBe('rider');
    // A count on the HUD — the riders within `room-ride.ts` §`NEARBY_METRES`,
    // so not the one four kilometres up the road.
    expect(hudText()).toContain('Nearby2 riders');
  });

  it('hands the renderer no declared mass: the mass goes to the ticket and nowhere else — #783', async () => {
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room);
    room.accept();
    room.welcome(0);
    for (let tick = 1; tick <= 4; tick += 1) {
      room.frame(tick, [frameRider(1, 10 + tick * 8)]);
      await pump(4);
    }
    // The ticket did carry it — the one place it is for.
    expect(room.masses).toContain(DECLARED_MASS);
    expect(drawn.some((frame) => frame.markers.some((m) => m.kind === 'remote'))).toBe(true);
    for (const frame of drawn) {
      const keys: string[] = [];
      const numbers: number[] = [];
      walk(frame, keys, numbers);
      expect(keys.filter((key) => /mass|kilogram|weight/i.test(key))).toEqual([]);
      expect(numbers).not.toContain(DECLARED_MASS);
    }
  });

  it('asks for no ticket for a rider with no declared weight, says why, and rides on — #782 review (N5)', async () => {
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room, true, false);
    await pump(12);
    // No ticket, so no weight — default or otherwise — left the device.
    expect(room.masses).toEqual([]);
    expect(room.sockets).toEqual([]);
    expect(hudText()).toContain(ROOM_REFUSED_TEXT['no-declared-mass']);
    expect(drawn.length).toBeGreaterThan(5);
  });

  it('shows the gap to ONE chosen rider, by seat, with no watts beside them, and no standings — #783', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    for (let tick = 1; tick <= 4; tick += 1) {
      room.frame(tick, [frameRider(1, 30 + tick * 8), frameRider(2, 60 + tick * 8)]);
      await pump(4);
    }
    // Before the rider chooses, no gap to anybody.
    expect(hudText()).toContain('Following—');
    const follow = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
      (button) => (button.textContent ?? '').startsWith('Follow'),
    );
    expect(follow).toBeDefined();
    await act(async () => {
      follow?.click();
      await Promise.resolve();
    });
    await pump(2);
    // The lowest seat first — by rider id, never by who is ahead.
    const field = queryAll(mounted?.container ?? document, 'dt').find(
      (dt) => dt.textContent === 'Rider 2',
    );
    expect(field).toBeDefined();
    const value = field?.nextElementSibling?.textContent ?? '';
    expect(value).toMatch(/ahead of you|behind you|Level/);
    // Ruling Q17: never watts beside another rider's name.
    expect(value).not.toMatch(/\d\s*W(?!\/kg)\b/);
    // ADR 0021 D-6: nothing on the HUD ranks the room.
    expect(hudText()).not.toMatch(/\b(1st|2nd|3rd|position \d|place \d|leader|standings?)\b/i);
    expect(queryAll(mounted?.container ?? document, 'ol')).toHaveLength(0);
  });

  it('lists no room rider as near you, and keeps nothing of them: a group ride has no list — #2386, ADR 0051 D-3', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    for (let tick = 1; tick <= 4; tick += 1) {
      room.frame(tick, [frameRider(1, 30 + tick * 8), frameRider(2, 2 + tick * 8)]);
      await pump(4);
    }
    // The room's riders are there, as #783's count…
    expect(hudText()).toContain('Nearby2 riders');
    // …and the panel a free ride lists its riders in is not drawn for them.
    expect(
      (mounted?.container ?? document).querySelector('section[aria-label="Riders near you"]'),
    ).toBeNull();
    expect(hudText()).not.toMatch(/ahead of you, \d+ behind/);
    // Nothing of them is kept on this device by the HUD.
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index) ?? '';
      expect(`${key} ${localStorage.getItem(key) ?? ''}`).not.toMatch(/Rider [23]|nearbyRiders/);
    }
  });

  describe('other riders’ names on the road — #783', () => {
    // jsdom lays nothing out, so the world's canvas is given the size a
    // 16 : 9 stage would: the names are placed from it.
    beforeEach(() => {
      Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', {
        configurable: true,
        get: () => 1280,
      });
      Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', {
        configurable: true,
        get: () => 720,
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(HTMLCanvasElement.prototype, 'clientWidth');
      Reflect.deleteProperty(HTMLCanvasElement.prototype, 'clientHeight');
    });

    const namesOnTheRoad = (): readonly string[] =>
      queryAll(mounted?.container ?? document, '.oyl-game__name').map(
        (name) => name.textContent ?? '',
      );

    let lastRoom: ScriptedRoom | undefined;

    async function ride(
      race: boolean,
      world?: QualitySettings['world'],
    ): Promise<readonly SceneFrame[]> {
      const room = new ScriptedRoom();
      lastRoom = room;
      const { drawn } = await rideInRoom(room, true, true, undefined, world);
      room.accept();
      room.welcome(0, race ? 'race' : 'ride');
      if (race) {
        room.name(1, 'Bea');
        room.name(2, 'Cai');
      }
      for (let tick = 1; tick <= 4; tick += 1) {
        // Two riders level with each other, so drawn side by side and their
        // names clear of each other (`name-tags.ts` keeps one of two that meet).
        room.frame(tick, [
          frameRider(0, tick * 8),
          frameRider(1, 14 + tick * 8),
          frameRider(2, 14 + tick * 8),
        ]);
        if (race) {
          room.standings(tick, [
            standingsRider(2, -3, 3),
            standingsRider(1, -1, 3),
            standingsRider(0, 0, 3),
          ]);
        }
        await pump(4);
      }
      return drawn;
    }

    it('writes over the world the names a race’s room sent, as text, and hides them from a screen reader', async () => {
      const drawn = await ride(true);
      const labelled = (drawn.at(-1)?.markers ?? []).map((marker) => marker.label);
      expect(labelled.filter((label) => label !== undefined).sort()).toEqual(['Bea', 'Cai']);
      expect([...namesOnTheRoad()].sort()).toEqual(['Bea', 'Cai']);
      const layer = mounted?.container.querySelector('.oyl-game__names');
      expect(layer?.getAttribute('aria-hidden')).toBe('true');
      // The layer is put over the canvas it was measured from.
      expect((layer as HTMLElement | null)?.style.width).toBe('1280px');
      // Nothing but the name: no figure beside it on the road (ruling Q17).
      for (const name of namesOnTheRoad()) expect(name).not.toMatch(/\d/);
    });

    it.each(['stylised', 'realistic'] as const)(
      'hangs them from the height of the riders of the world the view draws: %s — #5018',
      async (world) => {
        const drawn = await ride(true, world);
        const size = { width: 1280, height: 720 };
        const at = (from: QualitySettings['world']): readonly string[] =>
          nameTags(drawn.at(-1) as SceneFrame, size, from).map(
            (tag) =>
              `${String(Math.round(tag.left * 1280))}px, ${String(Math.round(tag.top * 720))}px`,
          );
        const placed = queryAll<HTMLElement>(mounted?.container ?? document, '.oyl-game__name').map(
          (name) => /^translate\((.*?)\)/.exec(name.style.transform)?.[1],
        );
        expect(placed).toHaveLength(2);
        expect(placed).toEqual(at(world));
        expect(at('realistic')).not.toEqual(at('stylised'));
      },
    );

    it('writes no name in a group ride, whose room names nobody — until the rider follows one, by seat', async () => {
      await ride(false);
      expect(namesOnTheRoad()).toEqual([]);
      const follow = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
        (button) => (button.textContent ?? '').startsWith('Follow'),
      );
      await act(async () => {
        follow?.click();
        await Promise.resolve();
      });
      await pump(2);
      expect(namesOnTheRoad()).toEqual(['Rider 2']);
    });

    it('takes the last name off the road when the followed rider leaves the drawn set', async () => {
      await ride(false);
      const follow = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
        (button) => (button.textContent ?? '').startsWith('Follow'),
      );
      await act(async () => {
        follow?.click();
        await Promise.resolve();
      });
      await pump(2);
      expect(namesOnTheRoad()).toEqual(['Rider 2']);
      // The followed rider (seat "Rider 2") is last placed well ahead, where
      // their name is still on the road when the room stops sending them ...
      // (100 m ahead: since #4957 the gap drawn is the one between the two.)
      const room = lastRoom;
      room?.frame(5, [frameRider(0, 40), frameRider(1, 140)]);
      await pump(46);
      expect(namesOnTheRoad()).toEqual(['Rider 2']);
      // ... then they leave the drawn set, the follow is let go and no marker
      // has a label: the name must not stay frozen over the road.
      for (let tick = 6; tick <= 8; tick += 1) {
        room?.frame(tick, [frameRider(0, tick * 8)]);
        await pump(30);
      }
      expect(namesOnTheRoad()).toEqual([]);
    });
  });

  it('says in words that the room is lost, keeps riding, and rejoins by itself with a fresh ticket — #782', async () => {
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room);
    room.accept();
    room.welcome(0);
    await pump(8);
    // The edge closes the socket mid-ride (ruling Q3/Q6).
    room.closeFromServer(1006);
    await pump(2);
    expect(hudText()).toContain(ROOM_LOST_TEXT);
    const announcer = mounted?.container.querySelector('[data-oyl-announcer="hud"]');
    expect(announcer?.textContent).toBe(ROOM_LOST_SPOKEN);
    // Nothing the rider did: the backoff runs out and a fresh ticket is asked for.
    await pump(4);
    expect(room.tickets).toEqual(['ticket-0', 'ticket-1']);
    room.accept();
    room.welcome(0);
    await pump(4);
    expect(hudText()).not.toContain(ROOM_LOST_TEXT);
    expect(drawn.length).toBeGreaterThan(10);
  });

  it('keeps the rider’s distance continuous across a dropped socket, and corrects toward the room without a jump or a step back — #782', async () => {
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room);
    room.accept();
    room.welcome(0);
    // On a straight road north, the rider's marker's northing IS its odometer.
    const odometer = (): number => drawn.at(-1)?.markers[0]?.z ?? Number.NaN;
    await pump(16);
    room.closeFromServer(1006);
    // Four seconds with no room at all: the ride goes on.
    await pump(16);
    room.accept();
    room.welcome(0);
    // The room coasted the rider while they were gone (#779), so it has them
    // 30 m BEHIND; then, a few frames on, 30 m AHEAD.
    for (let tick = 10; tick < 14; tick += 1) {
      room.frame(tick, [frameRider(0, odometer() - 30, 8)]);
      await pump(4);
    }
    for (let tick = 14; tick < 18; tick += 1) {
      room.frame(tick, [frameRider(0, odometer() + 30, 8)]);
      await pump(4);
    }
    const along = drawn.map((frame) => frame.markers[0]?.z ?? Number.NaN);
    expect(along.length).toBeGreaterThan(60);
    const steps = along.slice(1).map((z, index) => z - (along[index] as number));
    // Never backwards…
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1e-6);
    // …and never a jump: at most a frame's riding (under 15 m/s here) plus a
    // frame's share of a 30 m correction spread over two seconds.
    expect(Math.max(...steps)).toBeLessThan(15 * (FRAME_MS / 1000) + (30 / 2) * (FRAME_MS / 1000));
    // The corrections happened: held while the room was behind, pushed while it was ahead.
    expect(steps.some((step) => step < 1e-6)).toBe(true);
  });

  it('stops trying past the room’s rejoin window and says the rider is on their own', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    await pump(4);
    room.ticketAnswer = () => ({ kind: 'unreachable' });
    room.closeFromServer(1006);
    // A minute with nothing answering, and no frame drawn meanwhile.
    nowMs += REJOIN_GIVE_UP_MS + 10_000;
    await clock.advance(REJOIN_GIVE_UP_MS + 10_000);
    await pump(2);
    expect(hudText()).toContain('riding on your own');
  });

  it('leaves the HUD’s Pause in a room as it was: the room’s clock, not a solo ride’s hold (#3693)', async () => {
    // #3693 holds a solo ride through a pause; a room's ride is the room's
    // (ADR 0038 D-4), so its first frame after Resume still rides the catch-up.
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room);
    room.accept();
    room.welcome(0);
    // On a straight road north, the rider's marker's northing IS its odometer.
    const odometer = (): number => drawn.at(-1)?.markers[0]?.z ?? Number.NaN;
    await pump(16);
    const before = odometer();
    const press = (text: string) =>
      queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
        (button) => button.textContent === text,
      );
    await act(async () => {
      press('Pause')?.click();
      await Promise.resolve();
    });
    await settle();
    pending = [];
    nowMs += 30_000;
    await act(async () => {
      press('Resume')?.click();
      await Promise.resolve();
    });
    await settle();
    await pump(1);
    expect(odometer() - before).toBeGreaterThan(30);
  });

  it('rides a room’s rider on under the recorder’s auto-pause: a solo ride’s hold is not a room’s (#4084’s review)', async () => {
    // The rider stops pedalling and the recording auto-pauses, which holds a
    // solo ride's rider still (#3693); a room's rider rides the room's clock
    // (ADR 0038 D-4), coasting on.
    let autoPaused = false;
    const trainer: GameTrainerPort = {
      readTrainer: () => NO_GAME_TRAINER,
      askForControlOnRide: () => Promise.resolve(),
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideEnded: () => undefined,
      recordingPaused: () => autoPaused,
      recordingPausedByRider: () => false,
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
    };
    const room = new ScriptedRoom();
    const { drawn } = await rideInRoom(room, true, true, {
      trainer,
      power: () => (autoPaused ? 0 : 250),
    });
    room.accept();
    room.welcome(0);
    // On a straight road north, the rider's marker's northing IS its odometer.
    const odometer = (): number => drawn.at(-1)?.markers[0]?.z ?? Number.NaN;
    await pump(16);
    autoPaused = true;
    await pump(2);
    const before = odometer();
    await pump(8);
    expect(odometer() - before).toBeGreaterThan(5);
  });
});

describe('the draft indicator on a ride in a room — #787, #327', () => {
  /** Announcements on, with every reading and optional row silenced, so only events speak. */
  function announcementsOn(): void {
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({
        enabled: true,
        powerEverySeconds: 'never',
        distanceEvery: 'never',
        intervalLeadSeconds: 'never',
        climbLeadMetres: 'never',
      }),
    );
  }

  afterEach(() => {
    localStorage.clear();
  });

  const field = (label: string): string | undefined => {
    const term = queryAll(mounted?.container ?? document, 'dt').find(
      (dt) => dt.textContent === label,
    );
    return term === undefined ? undefined : (term.nextElementSibling?.textContent ?? '');
  };
  const spoken = (): string =>
    mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';

  let room: ScriptedRoom;

  /**
   * `count` frames from the room with this rider (seat 0) at the room's
   * `draftPercent` and one other rider just ahead, pumping a second of game
   * between each; what the HUD's region held after each.
   */
  async function frames(from: number, count: number, draftPercent: number): Promise<string[]> {
    const heard: string[] = [];
    for (let tick = from; tick < from + count; tick += 1) {
      room.frame(tick, [
        frameRider(0, 100 + tick * 8, 10, draftPercent),
        frameRider(1, 101 + tick * 8),
      ]);
      await pump(4);
      heard.push(spoken());
    }
    return heard;
  }

  it('shows the room’s draft with its gauge, and says going into and out of it, by default — the owner, 2026-10-15', async () => {
    announcementsOn();
    room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    const into = await frames(1, 6, 30);
    // #2426: in the draft, the line under the number says so; the scale is read after it.
    expect(field('Draft')).toBe('30 % of drag In the draft at most 59 %');
    expect(mounted?.container.querySelectorAll('.oyl-hud__gauge')).toHaveLength(1);
    expect(into).toContain(DRAFT_SPOKEN.into(30));
    const out = await frames(7, 8, 0);
    expect(field('Draft')).toBe('0 % of drag at most 59 %');
    expect(out.at(-1)).toBe(DRAFT_SPOKEN.outOf);
  });

  it('shows and says nothing about a draft once the rider turned it off, while the room drafts the rider just the same', async () => {
    localStorage.setItem(DRAFT_READING_STORAGE_KEY, 'off');
    announcementsOn();
    room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    const heard = [...(await frames(1, 6, 30)), ...(await frames(7, 8, 0))];
    expect(field('Nearby')).toBeDefined();
    expect(field('Draft')).toBeUndefined();
    expect(mounted?.container.querySelector('.oyl-hud__gauge')).toBeNull();
    expect(heard.filter((sentence) => /draft/i.test(sentence))).toEqual([]);
  });

  it('says nothing about a draft with announcements off, though the field is shown', async () => {
    room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    const heard = await frames(1, 6, 30);
    expect(field('Draft')).toBe('30 % of drag In the draft at most 59 %');
    expect(heard.filter((sentence) => /draft/i.test(sentence))).toEqual([]);
  });

  /** The Draft field's element, its shelter mark, and the words under its number. */
  const drawn = (): {
    readonly marked: boolean;
    readonly outlined: boolean;
    readonly line: string;
  } => {
    const term = queryAll(mounted?.container ?? document, 'dt').find(
      (dt) => dt.textContent === 'Draft',
    );
    const box = term?.closest('.oyl-hud__field');
    return {
      marked: term?.querySelector('svg.oyl-hud__shelter[aria-hidden="true"]') != null,
      outlined: box?.classList.contains('oyl-hud__field--sheltered') === true,
      line: box?.querySelector('.oyl-hud__detail')?.textContent?.trim() ?? '',
    };
  };

  it('marks the rider in the draft from 10 %, holds the mark at 7 %, and takes it away below 5 %, seen and not spoken — #2426', async () => {
    room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    const heard = await frames(1, 4, 4);
    expect(drawn()).toEqual({ marked: false, outlined: false, line: 'at most 59 %' });
    heard.push(...(await frames(5, 4, 12)));
    expect(drawn()).toEqual({ marked: true, outlined: true, line: 'In the draft' });
    expect(field('Draft')).toBe('12 % of drag In the draft at most 59 %');
    // Between the two thresholds the state holds: no flicker at 10 %.
    heard.push(...(await frames(9, 6, 7)));
    expect(drawn()).toEqual({ marked: true, outlined: true, line: 'In the draft' });
    heard.push(...(await frames(15, 4, 4)));
    expect(drawn()).toEqual({ marked: false, outlined: false, line: 'at most 59 %' });
    expect(field('Draft')).toBe('4 % of drag at most 59 %');
    // The owner's ruling on #2421, item 3: the mark is visual and adds no spoken cue.
    expect(heard.filter((sentence) => /draft/i.test(sentence))).toEqual([]);
  });

  it('takes the mark away while the room is lost, since the simulation applies no draft then — #2426', async () => {
    room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    await frames(1, 4, 12);
    expect(drawn()).toEqual({ marked: true, outlined: true, line: 'In the draft' });
    room.closeFromServer(1006);
    await pump(4);
    expect(drawn().marked).toBe(false);
    expect(drawn().outlined).toBe(false);
    expect(field('Draft')).not.toContain('In the draft');
  });

  it('is not marked from 7 % rising from below: the mark waits for 10 % — #2426', async () => {
    room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    room.welcome(0);
    await frames(1, 6, 7);
    expect(drawn()).toEqual({ marked: false, outlined: false, line: 'at most 59 %' });
  });
});

describe('reporting a rider from inside the ride — #789', () => {
  const buttons = (): HTMLButtonElement[] =>
    queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button');
  /** A control by its accessible name as a screen reader reads it: the text, hidden parts too. */
  const named = (name: string): HTMLButtonElement | undefined =>
    buttons().find((button) => (button.textContent ?? '').replace(/\s+/g, ' ').trim() === name);
  let presses = 0;
  async function press(button: HTMLButtonElement | undefined): Promise<void> {
    expect(button, 'the control is on the HUD').toBeDefined();
    presses += 1;
    await act(async () => {
      button?.click();
      await Promise.resolve();
    });
    await flush();
    await pump(1);
  }

  /** A race whose room has named its riders, and this rider following Bea. */
  async function followingBea(room: ScriptedRoom): Promise<void> {
    await rideInRoom(room);
    room.accept();
    room.welcome(0, 'race');
    room.name(1, 'Bea');
    room.name(2, 'Cai');
    for (let tick = 1; tick <= 4; tick += 1) {
      room.frame(tick, [
        frameRider(0, tick * 8),
        frameRider(1, 30 + tick * 8),
        frameRider(2, 60 + tick * 8),
      ]);
      // The names reach the HUD with the race's standings (#1347).
      room.standings(tick, [
        standingsRider(2, -3, 3),
        standingsRider(1, -1, 3),
        standingsRider(0, 0, 3),
      ]);
      await pump(4);
    }
    // No report with nobody followed: there is no name to report.
    expect(buttons().some((button) => (button.textContent ?? '').startsWith('Report'))).toBe(false);
    await press(named('Follow the next rider near you'));
    // The followed rider's name is on the HUD — the gap field's label.
    expect(
      queryAll(mounted?.container ?? document, 'dt').some((dt) => dt.textContent === 'Bea'),
    ).toBe(true);
    presses = 0;
  }

  it('files a report on the followed rider’s name in two presses, by seat and reason, and says so', async () => {
    const room = new ScriptedRoom();
    await followingBea(room);
    await press(named('Report Bea'));
    const group = mounted?.container.querySelector('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Report Bea for');
    await press(named('Cheating, or riding that cannot be real'));
    await flush();
    await pump(1);
    expect(presses).toBe(2);
    // Filed through the room's link: this room, Bea's seat, the reason — and nothing else.
    expect(room.reports).toEqual([{ roomId: 'room-1', riderId: 1, reason: 'cheating' }]);
    expect(hudText()).toContain('Reported. A moderator will look at it.');
    // The reasons are gone, and focus went to what became of the report.
    expect(mounted?.container.querySelector('[role="group"]')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Reported. A moderator will look at it.');
    // The ride went on: nothing about a report pauses or ends it.
    expect(named('Pause')).toBeDefined();
  });

  it('files nothing when the rider follows somebody else before choosing a reason', async () => {
    const room = new ScriptedRoom();
    await followingBea(room);
    await press(named('Report Bea'));
    expect(mounted?.container.querySelector('[role="group"]')).not.toBeNull();
    await press(named('Follow the next rider near you'));
    // Now following Cai: the reasons for Bea are closed, and nothing was filed.
    expect(mounted?.container.querySelector('[role="group"]')).toBeNull();
    expect(named('Report Cai')).toBeDefined();
    expect(room.reports).toEqual([]);
  });

  it('closes the reasons on a second press of Report, filing nothing', async () => {
    const room = new ScriptedRoom();
    await followingBea(room);
    await press(named('Report Bea'));
    expect(named('Report Bea')?.getAttribute('aria-expanded')).toBe('true');
    await press(named('Report Bea'));
    expect(named('Report Bea')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted?.container.querySelector('[role="group"]')).toBeNull();
    expect(room.reports).toEqual([]);
  });

  it('says why a report was not sent when the rider’s allowance is spent', async () => {
    const room = new ScriptedRoom();
    room.reportAnswer = () => ({ kind: 'rate-limited' });
    await followingBea(room);
    await press(named('Report Bea'));
    await press(named('Name: an offensive display name'));
    await flush();
    await pump(1);
    expect(room.reports).toEqual([{ roomId: 'room-1', riderId: 1, reason: 'display-name' }]);
    expect(hudText()).toContain('Not sent: you have sent as many reports as an hour allows.');
    expect(hudText()).not.toContain('Reported.');
  });
});

describe('the room’s voice link on the HUD — #875', () => {
  const INVITE = 'https://discord.gg/inv1abc';

  function welcomeWithVoice(room: ScriptedRoom, kind: 'ride' | 'race', voiceInvite?: string) {
    room.send({
      type: 'welcome',
      riderId: 0,
      routeRef: { sha256: 'a'.repeat(64) },
      roomConfig: {
        kind,
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
      },
      ...(voiceInvite === undefined ? {} : { voiceInvite }),
    });
  }

  const voiceLinks = (): HTMLAnchorElement[] =>
    queryAll<HTMLAnchorElement>(mounted?.container ?? document.body, 'a').filter((link) =>
      (link.textContent ?? '').startsWith('Join voice on Discord'),
    );

  it('shows the link the welcome carried, opening Discord in the system’s hands, and says it opens Discord', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    welcomeWithVoice(room, 'ride', INVITE);
    await pump(4);
    const [link] = voiceLinks();
    expect(voiceLinks()).toHaveLength(1);
    expect(link?.getAttribute('href')).toBe(INVITE);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noreferrer');
    expect(link?.closest('.oyl-status')?.textContent).toContain(
      'Join voice on Discord (opens Discord)',
    );
  });

  it('is never shown before the room admits the rider, nor to a rider it refuses', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    await pump(8);
    expect(voiceLinks()).toEqual([]);
    room.send({ type: 'refuse', reason: 'room-full' });
    await pump(8);
    expect(voiceLinks()).toEqual([]);
    expect(hudText()).not.toContain('Discord');
  });

  it('shows nothing in a room whose welcome carries no link', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    welcomeWithVoice(room, 'ride');
    await pump(8);
    expect(voiceLinks()).toEqual([]);
    expect(hudText()).not.toContain('Discord');
  });

  it('a group ride shows it for a standing notice’s span of ride, then puts it away', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    welcomeWithVoice(room, 'ride', INVITE);
    for (let tick = 1; tick <= 12; tick += 1) {
      room.frame(tick, [frameRider(1, 10 + tick * 8)]);
      await pump(4);
    }
    expect(voiceLinks()).toHaveLength(1);
    for (let tick = 13; tick <= 22; tick += 1) {
      room.frame(tick, [frameRider(1, 10 + tick * 8)]);
      await pump(4);
    }
    expect(voiceLinks()).toEqual([]);
  });

  it('a new link from the room — the channel replaced after a removal or a ban — is shown again, for a span of its own (#876)', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    welcomeWithVoice(room, 'ride', INVITE);
    for (let tick = 1; tick <= 22; tick += 1) {
      room.frame(tick, [frameRider(1, 10 + tick * 8)]);
      await pump(4);
    }
    expect(voiceLinks()).toEqual([]);
    const NEWER = 'https://discord.gg/inv2abc';
    room.send({ type: 'voice', voiceInvite: NEWER });
    room.frame(23, [frameRider(1, 200)]);
    await pump(4);
    expect(voiceLinks().map((link) => link.getAttribute('href'))).toEqual([NEWER]);
    // And the room saying it has no voice now takes it away at once.
    room.send({ type: 'voice' });
    room.frame(24, [frameRider(1, 208)]);
    await pump(4);
    expect(voiceLinks()).toEqual([]);
  });

  it('a race on its line shows the new link in place of the old (#876)', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    welcomeWithVoice(room, 'race', INVITE);
    await pump(8);
    room.send({ type: 'voice', voiceInvite: 'https://discord.gg/inv2abc' });
    await pump(4);
    expect(voiceLinks().map((link) => link.getAttribute('href'))).toEqual([
      'https://discord.gg/inv2abc',
    ]);
  });

  it('a race shows it inside its own notice for as long as it holds the rider on its line, and not once it runs', async () => {
    const room = new ScriptedRoom();
    await rideInRoom(room);
    room.accept();
    welcomeWithVoice(room, 'race', INVITE);
    // Thirty seconds on the line: past a standing notice's span of ride.
    await pump(120);
    expect(voiceLinks()).toHaveLength(1);
    expect(voiceLinks()[0]?.closest('.oyl-hud__race')).not.toBeNull();
    // The owner's ruling of 2026-11-04: a secondary button at the ride-time
    // size, still a link that opens Discord, named by the approved words.
    const [button] = voiceLinks();
    expect(button?.textContent).toBe('Join voice on Discord (opens Discord)');
    expect(button?.className.split(' ')).toEqual(
      expect.arrayContaining(['oyl-button', 'oyl-button--secondary', 'oyl-button--ride']),
    );
    expect(button?.getAttribute('href')).toBe(INVITE);
    expect(button?.getAttribute('target')).toBe('_blank');
    expect(button?.getAttribute('rel')).toBe('noreferrer');
    expect(button?.closest('.oyl-hud__voice')).not.toBeNull();
    // No notice of its own beside the race's.
    expect(
      queryAll(mounted?.container ?? document.body, '.oyl-hud__notices > .oyl-status').some(
        (each) => (each.textContent ?? '').includes('Join voice'),
      ),
    ).toBe(false);
    // The race starts: the room's first frame. A racer is offered no link.
    room.frame(1, [frameRider(0, 0)]);
    await pump(4);
    expect(voiceLinks()).toEqual([]);
  });
});

describe('a rider’s own draft strength on a group ride in a room — #4591', () => {
  const slider = (): HTMLInputElement | null =>
    (mounted?.container ?? document).querySelector<HTMLInputElement>(
      '.oyl-hud__draft-strength input[type="range"]',
    );

  /** Move the slider as a drag or a key does: the prototype's setter, so React sees a change. */
  async function move(value: string): Promise<void> {
    const input = slider();
    if (input === null) throw new Error('no draft strength slider on the HUD');
    await act(async () => {
      Reflect.set(HTMLInputElement.prototype, 'value', value, input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }

  /** Every strength the newest socket was sent, in order. */
  const said = (room: ScriptedRoom): number[] =>
    room.socket.sent.flatMap((message) =>
      message.type === 'draft-strength' ? [message.percent] : [],
    );

  /** A game port that keeps what the recording was told, and what a trainer would be. */
  function recordingPort(told: number[], trainerCalls: string[]): GameTrainerPort {
    return {
      readTrainer: () => NO_GAME_TRAINER,
      askForControlOnRide: () => {
        trainerCalls.push('askForControlOnRide');
        return Promise.resolve();
      },
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideEnded: () => undefined,
      recordingPaused: () => false,
      recordingPausedByRider: () => false,
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
      roomDraftStepped: (percent) => {
        told.push(percent);
      },
    };
  }

  it('offers the slider at the room’s strength, and a change reaches the room and the recording', async () => {
    const room = new ScriptedRoom();
    const told: number[] = [];
    const trainerCalls: string[] = [];
    await rideInRoom(room, true, true, {
      trainer: recordingPort(told, trainerCalls),
      power: () => 250,
    });
    // Nothing is offered, and nothing told, before the room lets the rider in.
    await pump(2);
    expect(slider()).toBeNull();
    expect(told).toEqual([]);
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    expect(slider()?.value).toBe('100');
    expect(slider()?.getAttribute('aria-valuetext')).toBe('100 %');
    // Full strength is the room's own: nothing to say to it.
    expect(said(room)).toEqual([]);
    expect(new Set(told)).toEqual(new Set([100]));
    const before = trainerCalls.length;

    await move('40');
    await pump(8);
    // The room was told this rider's strength, once, and no other rider's.
    expect(said(room)).toEqual([40]);
    expect(slider()?.value).toBe('40');
    // And the recording, on the frames ridden after it.
    expect(told.at(-1)).toBe(40);
    expect(new Set(told)).toEqual(new Set([100, 40]));
    // Moving it asked nothing of the trainer.
    expect(trainerCalls.length).toBe(before);
  });

  // The review of #4601: this screen never held the strength — the app was
  // started again on a seat that kept one — so the welcome is where it starts.
  it('starts the slider and the recording at the strength a kept seat is welcomed at', async () => {
    const room = new ScriptedRoom();
    const told: number[] = [];
    await rideInRoom(room, true, true, { trainer: recordingPort(told, []), power: () => 250 });
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, 0);
    await pump(8);
    expect(slider()?.value).toBe('0');
    expect(slider()?.getAttribute('aria-valuetext')).toBe('0 %');
    expect(new Set(told)).toEqual(new Set([0]));
    // The room already rides the seat there: nothing to say to it.
    expect(said(room)).toEqual([]);
    await move('55');
    await pump(8);
    expect(said(room)).toEqual([55]);
    expect(new Set(told)).toEqual(new Set([0, 55]));
  });

  it('is not offered in a race, whose strength is the room’s, though the recording is told it', async () => {
    const room = new ScriptedRoom();
    const told: number[] = [];
    await rideInRoom(room, true, true, { trainer: recordingPort(told, []), power: () => 250 });
    room.accept();
    room.welcome(0, 'race', 'on', undefined, undefined, 50);
    room.frame(1, [frameRider(0, 0)]);
    await pump(8);
    expect(slider()).toBeNull();
    expect(said(room)).toEqual([]);
    expect(new Set(told)).toEqual(new Set([50]));
  });

  it('is not offered with drafting off, nor by a room that says no strength', async () => {
    for (const [drafting, strength] of [
      ['off', 100],
      ['on', undefined],
    ] as const) {
      const room = new ScriptedRoom();
      const told: number[] = [];
      await rideInRoom(room, true, true, { trainer: recordingPort(told, []), power: () => 250 });
      room.accept();
      room.welcome(0, 'ride', drafting, undefined, undefined, strength);
      await pump(8);
      expect(slider(), drafting).toBeNull();
      expect(told, drafting).toEqual([]);
      mounted?.unmount();
      mounted = undefined;
    }
  });
});

describe('a draft strength set on the room panel before the ride — #4602, the owner’s ruling of 2026-12-20', () => {
  /** The room panel's own slider, on the picker. */
  const panelSlider = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('.oyl-rooms__strength input[type="range"]');
  /** The HUD's, on the ride. */
  const hudSlider = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('.oyl-hud__draft-strength input[type="range"]');
  const button = (name: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(document.body, 'button').find(
      (each) => (each.textContent ?? '').trim() === name,
    );

  async function move(input: HTMLInputElement | null, value: string): Promise<void> {
    if (input === null) throw new Error('no draft strength slider');
    await act(async () => {
      Reflect.set(HTMLInputElement.prototype, 'value', value, input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }

  async function press(name: string): Promise<void> {
    const found = button(name);
    if (found === undefined) throw new Error(`no “${name}” button`);
    await act(async () => {
      found.click();
      await Promise.resolve();
    });
    await settle();
    await flush();
  }

  const said = (room: ScriptedRoom): number[] =>
    room.socket.sent.flatMap((message) =>
      message.type === 'draft-strength' ? [message.percent] : [],
    );

  /**
   * A room a join by its code enters: the scripted room's own route digest,
   * and the strength the instance's join answer named — a group ride's 100 %
   * since #4591, or `'none'` for an instance from before it (#4716).
   */
  function enteredRoom(
    roomId: string,
    kind: 'group' | 'race',
    strength: number | 'none' = kind === 'race' ? 50 : 100,
  ): EnteredRoom {
    return {
      roomId,
      kind,
      ridingPosition: 'hoods',
      drafting: true,
      madeIt: false,
      profile: levelRoute().profile,
      routeSha256: 'a'.repeat(64),
      ...(strength === 'none' ? {} : { draftStrengthPercent: strength }),
    };
  }

  /** The picker, with a rooms port whose join by code `code` enters `rooms[code]`. */
  async function picker(
    room: ScriptedRoom,
    rooms: Readonly<Record<string, EnteredRoom>>,
    told: number[] = [],
  ): Promise<void> {
    const port: RoomsPort = {
      create: () => Promise.resolve({ kind: 'unreachable' }),
      join: (code) => {
        const entered = rooms[code];
        return Promise.resolve(
          entered === undefined
            ? { kind: 'refused', reason: 'no-such-room' }
            : { kind: 'joined', room: entered },
        );
      },
      listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
      joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
      start: () => Promise.resolve({ kind: 'started' }),
      results: () => Promise.resolve({ kind: 'unreachable' }),
      blockRider: () => Promise.resolve({ kind: 'unreachable' }),
      noticePage: () => undefined,
    };
    mounted = await mount(
      <GameView
        port={pedallingPort(levelRoute())}
        trainer={{
          readTrainer: () => NO_GAME_TRAINER,
          askForControlOnRide: () => Promise.resolve(),
          workoutRescue: () => undefined,
          recordingMayStop: () => false,
          gameRideEnded: () => undefined,
          recordingPaused: () => false,
          recordingPausedByRider: () => false,
          rideMovingSeconds: () => undefined,
          watchRide: () => () => undefined,
          roomDraftStepped: (percent) => {
            told.push(percent);
          },
        }}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        riderMass={kilograms(DECLARED_MASS)}
        room={portFor(room)}
        rooms={port}
      />,
    );
    await settle();
  }

  async function joinByCode(code: string): Promise<void> {
    const input = queryAll<HTMLInputElement>(document.body, 'input').find(
      (each) => each.closest('label')?.textContent?.startsWith('Room code') === true,
    );
    const form = input?.closest('form');
    if (input === undefined || form === null || form === undefined) {
      throw new Error('no room code form');
    }
    await typeInto(input, code);
    await submitForm(form);
    await settle();
    if (button('Ride in the room') === undefined) throw new Error('the room was never entered');
  }

  it('rides at the strength set on the panel: the room is told it, the recording too, and the HUD’s slider stands at it', async () => {
    const room = new ScriptedRoom();
    const told: number[] = [];
    await picker(room, { GROUP: enteredRoom('room-1', 'group') }, told);
    await joinByCode('GROUP');
    // Full until the rider moves it.
    expect(panelSlider()?.value).toBe('100');
    await move(panelSlider(), '35');
    expect(panelSlider()?.value).toBe('35');
    expect(panelSlider()?.getAttribute('aria-valuetext')).toBe('35 %');
    // Nothing is joined, and nothing said, before the ride.
    expect(room.sockets).toEqual([]);

    await press('Ride in the room');
    room.accept();
    // A new seat, at the room's own strength.
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    // Read back off the wire the room decodes: this rider's strength, once.
    expect(said(room)).toEqual([35]);
    // And off the ride: the recording is told what is ridden, never the room's 100 %.
    expect(new Set(told)).toEqual(new Set([35]));
    // Where the HUD draws its slider (not a phone's overlay), it starts there too.
    expect(hudSlider()?.value).toBe('35');
  });

  // #4716, a NEWER APP with an OLDER INSTANCE: its join answer names no
  // strength and its room's welcome says none. The panel draws no slider, and
  // the ride from it is ridden as before with nothing of a strength sent.
  it('draws no slider for a group ride joined on an instance that names no strength, and the ride says none to its room', async () => {
    const room = new ScriptedRoom();
    const told: number[] = [];
    await picker(room, { OLDER: enteredRoom('room-1', 'group', 'none') }, told);
    await joinByCode('OLDER');
    expect(panelSlider()).toBeNull();
    expect(document.body.textContent).not.toContain('here before the ride');

    await press('Ride in the room');
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, undefined);
    await pump(8);
    // The ride is on: reports reach the room, and no strength among them.
    expect(room.socket.sent.some((message) => message.type === 'report')).toBe(true);
    expect(said(room)).toEqual([]);
    expect(told).toEqual([]);
    expect(hudSlider()).toBeNull();
  });

  // The review of #4712: the socket took the strength and the room never had
  // it. A phone has no slider on the ride, so the ride must say it again.
  it('tells the room the panel’s strength again when the link that carried it died unacknowledged, and not once the room has it', async () => {
    const room = new ScriptedRoom();
    await picker(room, { GROUP: enteredRoom('room-1', 'group') });
    await joinByCode('GROUP');
    await move(panelSlider(), '35');
    await press('Ride in the room');
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    expect(said(room)).toEqual([35]);
    // No frame acknowledged it, and the edge closes the socket.
    room.closeFromServer(1006);
    await pump(6);
    room.accept();
    // The room still holds its own figure for the seat.
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    expect(room.sockets).toHaveLength(2);
    expect(said(room)).toEqual([35]);
    expect(hudSlider()?.value).toBe('35');
    // This time the room's frame acknowledges the report sent after it.
    const reports = room.socket.sent.flatMap((message) =>
      message.type === 'report' ? [message.sequence] : [],
    );
    room.frame(1, [frameRider(0, 0)], { ackSequence: reports.at(-1) as number });
    await pump(2);
    room.closeFromServer(1006);
    await pump(6);
    room.accept();
    // The same welcome as before, and now it means another device put the
    // seat back meanwhile: the newest setting wins.
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    expect(room.sockets).toHaveLength(3);
    expect(said(room)).toEqual([]);
    expect(hudSlider()?.value).toBe('100');
  });

  it('says nothing to the room when the panel’s slider was left at the strength the seat is welcomed at', async () => {
    const room = new ScriptedRoom();
    await picker(room, { GROUP: enteredRoom('room-1', 'group') });
    await joinByCode('GROUP');
    await press('Ride in the room');
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    expect(room.socket.sent.some((message) => message.type === 'report')).toBe(true);
    expect(said(room)).toEqual([]);
  });

  it('starts a second ride from the panel at what the panel shows, never at what the HUD was moved to', async () => {
    const room = new ScriptedRoom();
    await picker(room, { GROUP: enteredRoom('room-1', 'group') });
    await joinByCode('GROUP');
    await move(panelSlider(), '35');
    await press('Ride in the room');
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    // Moved on the ride, where a tablet or a laptop draws the slider.
    await move(hudSlider(), '60');
    await pump(8);
    expect(said(room)).toEqual([35, 60]);

    await press('End ride');
    await act(async () => {
      endRideAnswer(document, 'End ride').click();
      await Promise.resolve();
    });
    await settle();
    // The panel's figure is the panel's: where the rider left it.
    expect(panelSlider()?.value).toBe('35');
    expect(panelSlider()?.getAttribute('aria-valuetext')).toBe('35 %');

    await press('Ride in the room');
    room.accept();
    // The seat kept what the first ride last said; the panel's figure is the newer setting.
    room.welcome(0, 'ride', 'on', undefined, undefined, 60);
    await pump(8);
    expect(room.sockets).toHaveLength(2);
    expect(said(room)).toEqual([35]);
    expect(hudSlider()?.value).toBe('35');
  });

  it('starts at full again in another room: a strength is set for one room', async () => {
    const room = new ScriptedRoom();
    await picker(room, {
      FIRST: enteredRoom('room-1', 'group'),
      SECOND: enteredRoom('room-2', 'group'),
    });
    await joinByCode('FIRST');
    await move(panelSlider(), '35');
    await press('Leave the room');
    await joinByCode('SECOND');
    expect(panelSlider()?.value).toBe('100');
    await press('Ride in the room');
    room.accept();
    room.welcome(0, 'ride', 'on', undefined, undefined, 100);
    await pump(8);
    expect(said(room)).toEqual([]);
  });

  it('offers none for a race entered from the panel, and the ride holds none', async () => {
    const room = new ScriptedRoom();
    const told: number[] = [];
    await picker(room, { RACE: enteredRoom('room-1', 'race') }, told);
    await joinByCode('RACE');
    expect(panelSlider()).toBeNull();
    await press('Ride in the room');
    room.accept();
    room.welcome(0, 'race', 'on', undefined, undefined, 50);
    room.frame(1, [frameRider(0, 0)]);
    await pump(8);
    expect(said(room)).toEqual([]);
    expect(new Set(told)).toEqual(new Set([50]));
  });
});
