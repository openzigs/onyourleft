// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room on a built-in course — #4590, ADR 0115: made with the course's id
 * and no route, and joined by a second device that reads the course from its
 * OWN bundle and rides the same road. Each device here is a rooms port over
 * its own bundle; the instance between them answers a joiner from what the
 * room's maker sent and from nothing else, so what the second device rides
 * is read back through the room.
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';
import { circuitRouteId, presetRouteId } from '@onyourleft/store';

import { testTrimKey } from '../detail/trim-key-testing';
import { loadBuiltInCourse, type BuiltInCourseSources } from '../rooms/built-in-course';
import { parsePresetFile } from '../game/presets/preset-file';
import { fixtureClimbFile, fixtureLoopFile } from '../game/presets/fixture-testing';
import { presetCards } from '../game/presets/presets';
import { circuitRoute } from '../game/route-fixtures-testing';
import { NO_CARD_DEVICE } from '../instance/testing';
import { northProfile, ScriptedInstance, signedInStorage, zoneNorth } from '../rooms/rooms-testing';
import { createRoomsPort, type RoomsPort } from './rooms-port';

/** A synthetic circuit and two synthetic presets: no shipped file is read here. */
const CIRCUIT = {
  id: circuitRouteId('fixture'),
  name: 'Fixture Circuit',
  profile: circuitRoute(40, (along) => 2 * Math.sin(along / 40)),
  attempts: 0,
};
const PRESETS = [
  ...presetCards(parsePresetFile(fixtureClimbFile())),
  ...presetCards(parsePresetFile(fixtureLoopFile())),
];
const CLIMB = presetRouteId('fixture-climb');
const SEGMENT = presetRouteId('fixture-climb/middle');

/** A bundle that holds the fixtures. */
const BUNDLE: BuiltInCourseSources = {
  circuits: () => Promise.resolve([CIRCUIT]),
  presets: () => Promise.resolve(PRESETS),
};

/** An older app's bundle: the circuit, and no preset yet. */
const OLDER_BUNDLE: BuiltInCourseSources = {
  circuits: () => Promise.resolve([CIRCUIT]),
  presets: () => Promise.resolve([]),
};

/** A bundle whose copy of the circuit is another version of it: a wider loop under the same id. */
const REVISED_BUNDLE: BuiltInCourseSources = {
  circuits: () => Promise.resolve([{ ...CIRCUIT, profile: circuitRoute(45) }]),
  presets: () => Promise.resolve(PRESETS),
};

/** One device: a rooms port over `bundle`, and how often its privacy zones were read. */
function device(instance: ScriptedInstance, bundle: BuiltInCourseSources = BUNDLE) {
  const read = { zones: 0, courses: [] as string[] };
  const port: RoomsPort = createRoomsPort({
    ...NO_CARD_DEVICE,
    storage: signedInStorage(),
    zones: () => {
      read.zones += 1;
      // A zone over the whole of every fixture: a rider's own route here would be refused.
      return Promise.resolve([zoneNorth(0, 50_000)]);
    },
    trimKey: testTrimKey,
    builtInCourse: (id) => {
      read.courses.push(id);
      return loadBuiltInCourse(id, bundle);
    },
    send: instance.send,
  });
  return { port, read };
}

const sentBody = (instance: ScriptedInstance): Record<string, unknown> =>
  instance.seen.find((request) => request.path === '/v1/rooms')?.body as Record<string, unknown>;

/**
 * What the instance answers a rider who joins, from what the room's maker
 * SENT and nothing else — `apps/instance` §`rooms.ts`, whose own tests hold it
 * to this (`built-in-course-rooms.test.ts`).
 */
function relay(instance: ScriptedInstance): void {
  const sent = sentBody(instance);
  instance.joined = {
    status: 200,
    body: {
      roomId: 'room-abc',
      kind: sent.kind,
      ridingPosition: sent.ridingPosition,
      drafting: sent.drafting,
      loop: sent.loop,
      routeSha256: sent.routeSha256,
      creator: false,
    },
  };
  instance.route = { status: 200, body: { sha256: sent.routeSha256, course: sent.course } };
}

async function made(port: RoomsPort, id: string, profile: RouteProfile) {
  return port.create({
    kind: 'group',
    ridingPosition: 'hoods',
    drafting: true,
    route: { id, profile },
  });
}

describe('making a room on a built-in course — #4590, ADR 0115 D-3', () => {
  it.each([
    ['a built-in circuit', CIRCUIT.id],
    ['a preset route', CLIMB],
    ['a preset’s trainer segment', SEGMENT],
  ])('names %s by its id, with its digest and its course, and sends no route', async (_, id) => {
    const instance = new ScriptedInstance();
    const { port, read } = device(instance);
    const answer = await made(port, id, northProfile(500));
    expect(answer.kind).toBe('created');
    expect(instance.seen).toHaveLength(1);
    const body = sentBody(instance);
    expect(Object.keys(body).sort()).toEqual(
      [
        'course',
        'drafting',
        'grades',
        'kind',
        'lengthMetres',
        'loop',
        'ridingPosition',
        'routeSha256',
      ].sort(),
    );
    expect(body.course).toBe(id);
    expect(body.routeSha256).toMatch(/^[0-9a-f]{64}$/);
    // No coordinate leaves the device: no GPX, and no latitude in any field.
    expect(JSON.stringify(body)).not.toContain('trkpt');
    expect(JSON.stringify(body)).not.toContain('lat');
    // Nothing is checked against a privacy zone, because nothing of the road is sent.
    expect(read.zones).toBe(0);
    if (answer.kind !== 'created') return;
    expect(answer.room.builtInCourse).toBe(id);
    expect(answer.room.routeSha256).toBe(body.routeSha256);
    // The road is this bundle's, read by the id: not the profile the caller handed in.
    expect(read.courses).toStrictEqual([id]);
    expect(answer.room.profile.totalDistance).toBe(body.lengthMetres);
    expect(answer.room.profile.totalDistance).not.toBe(northProfile(500).totalDistance);
  });

  it('still sends a rider’s own route as GPX, through the privacy-zone refusal, with no id', async () => {
    const instance = new ScriptedInstance();
    const { port, read } = device(instance);
    const answer = await made(port, 'route-1', northProfile(3_000));
    // The fixture zone covers the route: refused before a byte is sent, as before.
    expect(answer).toStrictEqual({ kind: 'refused', reason: 'start-in-a-zone' });
    expect(read.zones).toBe(1);
    expect(read.courses).toStrictEqual([]);
    expect(instance.seen).toHaveLength(0);
  });

  it('refuses an id this bundle does not hold in words, and sends nothing', async () => {
    const instance = new ScriptedInstance();
    const { port } = device(instance, OLDER_BUNDLE);
    expect(await made(port, CLIMB, northProfile(500))).toStrictEqual({
      kind: 'refused',
      reason: 'course-not-in-this-app',
    });
    expect(instance.seen).toHaveLength(0);
  });

  it('says an instance from before built-in courses is too old, not that it refused', async () => {
    const instance = new ScriptedInstance();
    // As an instance that reads no `course` answers: the first field it does not know.
    instance.created = {
      status: 400,
      body: {
        error: {
          code: 'validation_failed',
          message: 'Invalid.',
          fields: [{ field: 'course', problem: 'is not part of a room' }],
        },
      },
    };
    const { port } = device(instance);
    expect(await made(port, CIRCUIT.id, CIRCUIT.profile)).toStrictEqual({
      kind: 'refused',
      reason: 'instance-without-built-in-courses',
    });
    // Whichever of the two fields it met first, and wherever the answer names
    // it: this does not rest on the order the body was written in.
    for (const fields of [
      [{ field: 'routeSha256', problem: 'is not part of a room' }],
      [
        { field: 'grades', problem: 'x' },
        { field: 'course', problem: 'is not part of a room' },
      ],
    ]) {
      instance.created = {
        status: 400,
        body: { error: { code: 'validation_failed', message: 'Invalid.', fields } },
      };
      expect(await made(port, CIRCUIT.id, CIRCUIT.profile)).toStrictEqual({
        kind: 'refused',
        reason: 'instance-without-built-in-courses',
      });
    }
    // Any other field it names is an ordinary refusal.
    instance.created = {
      status: 400,
      body: { error: { code: 'validation_failed', fields: [{ field: 'grades', problem: 'x' }] } },
    };
    expect(await made(port, CIRCUIT.id, CIRCUIT.profile)).toStrictEqual({
      kind: 'refused',
      reason: 'instance-refused',
    });
  });
});

describe('a second device joins a room on a built-in course — #4590, ADR 0115 D-4', () => {
  it.each([
    ['a built-in circuit', CIRCUIT.id],
    ['a preset route', CLIMB],
    ['a preset’s trainer segment', SEGMENT],
  ])('rides the same road as the maker on %s, read from its own bundle', async (_, id) => {
    const instance = new ScriptedInstance();
    const maker = device(instance);
    const created = await made(maker.port, id, northProfile(500));
    relay(instance);
    const joiner = device(instance);
    const joined = await joiner.port.join('ABCDE-FGHJK-MNPQR');
    expect(created.kind).toBe('created');
    expect(joined.kind).toBe('joined');
    if (created.kind !== 'created' || joined.kind !== 'joined') return;
    expect(joined.room.builtInCourse).toBe(id);
    expect(joined.room.routeSha256).toBe(created.room.routeSha256);
    // The same road, point for point and grade for grade.
    expect(joined.room.profile).toStrictEqual(created.room.profile);
    expect(joined.room.profile.loop).toBe(id === CIRCUIT.id);
    // The joiner read the course from its own bundle, by the id the room named...
    expect(joiner.read.courses).toStrictEqual([id]);
    // ...and asked the instance for the room and its route's name: nothing else.
    expect(instance.seen.slice(1).map((request) => `${request.method} ${request.path}`)).toEqual([
      'POST /v1/rooms/join',
      'GET /v1/rooms/room-abc/route',
    ]);
  });

  it('refuses in words a course this app’s bundle does not hold: an older app', async () => {
    const instance = new ScriptedInstance();
    await made(device(instance).port, CLIMB, northProfile(500));
    relay(instance);
    expect(await device(instance, OLDER_BUNDLE).port.join('ABCDE-FGHJK-MNPQR')).toStrictEqual({
      kind: 'refused',
      reason: 'course-not-in-this-app',
    });
  });

  it('refuses a course whose copy here is another version, rather than ride a road the room does not', async () => {
    const instance = new ScriptedInstance();
    await made(device(instance).port, CIRCUIT.id, northProfile(500));
    relay(instance);
    expect(await device(instance, REVISED_BUNDLE).port.join('ABCDE-FGHJK-MNPQR')).toStrictEqual({
      kind: 'refused',
      reason: 'course-differs',
    });
  });

  it.each([
    ['a Delivery level’s road, which no room is offered on yet', 'level:fixture-town'],
    ['another namespace', 'room:fixture'],
    ['a path', 'preset:../fixture-climb'],
    ['a number', 7],
    ['null', null],
    ['an object', { id: CIRCUIT.id }],
  ])(
    'refuses %s as a course, in words, and looks nothing up for what is not an id',
    async (_, course) => {
      const instance = new ScriptedInstance();
      await made(device(instance).port, CIRCUIT.id, northProfile(500));
      relay(instance);
      instance.route = { status: 200, body: { sha256: sentBody(instance).routeSha256, course } };
      const joiner = device(instance);
      expect(await joiner.port.join('ABCDE-FGHJK-MNPQR')).toStrictEqual({
        kind: 'refused',
        reason: 'course-not-in-this-app',
      });
      expect(joiner.read.courses).toStrictEqual(course === 'level:fixture-town' ? [course] : []);
    },
  );

  it('refuses an answer that carries a route AND names a course', async () => {
    const instance = new ScriptedInstance();
    await made(device(instance).port, CIRCUIT.id, northProfile(500));
    relay(instance);
    instance.route = {
      status: 200,
      body: { sha256: sentBody(instance).routeSha256, course: CIRCUIT.id, gpx: '<gpx/>' },
    };
    expect(await device(instance).port.join('ABCDE-FGHJK-MNPQR')).toStrictEqual({
      kind: 'refused',
      reason: 'not-the-rooms-route',
    });
  });

  it('refuses a course the instance says is a loop when this bundle’s is not', async () => {
    const instance = new ScriptedInstance();
    await made(device(instance).port, CLIMB, northProfile(500));
    relay(instance);
    instance.joined = {
      status: 200,
      body: { ...(instance.joined.body as Record<string, unknown>), loop: true },
    };
    expect(await device(instance).port.join('ABCDE-FGHJK-MNPQR')).toStrictEqual({
      kind: 'refused',
      reason: 'course-differs',
    });
  });
});
