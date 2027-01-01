// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operator's commands for upcoming group rides (#5129, ADR 0128 D-1.3,
 * D-1.9), run in this process as `operator-log.test.ts` runs its own, and
 * read back on a fresh connection: the row, and the operator log.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COURSE, eventFixture } from '../events/events-testing.ts';
import { EVENT_COURSES_FORMAT } from '../events/plan.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { openServingStore } from '../store/serving.ts';
import { runCommand } from './run.ts';

let directory: string;
let data: { readonly database: string; readonly blobs: string };
let courses: string;
let printed = '';
let complained = '';

/** What the operator's command is given of the instance's own settings. */
let settings: { maxRoomsRunning?: string; maxRidersSeated?: string } = {};

async function cli(...args: string[]): Promise<number> {
  printed = '';
  complained = '';
  const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    printed += String(chunk);
    return true;
  });
  const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    complained += String(chunk);
    return true;
  });
  try {
    return await runCommand(args, { ...data, ...settings });
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
}

beforeEach(async () => {
  settings = {};
  directory = await mkdtemp(join(tmpdir(), 'oyl-instance-events-'));
  data = { database: join(directory, 'instance.sqlite'), blobs: join(directory, 'blobs') };
  courses = join(directory, 'event-courses.json');
  await writeFile(courses, JSON.stringify({ format: EVENT_COURSES_FORMAT, courses: [COURSE] }));
  expect(await cli('migrate')).toBe(0);
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const now = (): number => Math.floor(Date.now() / 1000);
/** Tomorrow, to the minute. */
const tomorrow = (): string =>
  `${new Date((now() + 86_400) * 1000).toISOString().slice(0, 16)}:00Z`;

/** A command that adds an event, with one flag's value in place of its own, or a flag more. */
const add = (changed: Record<string, string | undefined> = {}): string[] => {
  const flags: Record<string, string | undefined> = {
    '--courses': courses,
    '--course': COURSE.course,
    '--name': 'Tuesday steady',
    '--start': tomorrow(),
    '--minutes': '60',
    ...changed,
  };
  return [
    'event-add',
    ...Object.entries(flags).flatMap(([name, value]) => (value === undefined ? [] : [name, value])),
  ];
};

async function read() {
  const store = openServingStore(data.database);
  try {
    const events = await store.listEvents(now(), 100);
    return {
      events,
      whole: await Promise.all(events.map((each) => store.getEvent(each.id, now()))),
      log: (await store.listOperatorLogPage(undefined, 200))
        .filter((entry) => entry.action !== 'migrate')
        .map((entry) => [
          entry.action,
          entry.source,
          entry.actorAthleteId,
          entry.detail,
          entry.outcome,
        ]),
    };
  } finally {
    await store.close();
  }
}

describe('event-add', () => {
  it('writes one ride with the figures of the file, names no athlete, and logs it without its name', async () => {
    const start = tomorrow();
    expect(await cli(...add({ '--start': start, '--seats': '24', '--drafting': 'off' }))).toBe(0);
    const { event } = JSON.parse(printed) as { event: { id: string } };
    expect(event.id).toMatch(/^[0-9a-f]{32}$/);
    const { whole, log } = await read();
    const startsAt = Date.parse(start) / 1000;
    expect(whole).toEqual([
      {
        id: event.id,
        name: 'Tuesday steady',
        kind: 'ride',
        state: 'planned',
        startsAt,
        endsAt: startsAt + 3_600,
        laps: null,
        minutes: 60,
        ...COURSE,
        seats: 24,
        drafting: false,
        createdAt: expect.any(Number) as number,
      },
    ]);
    expect(log).toEqual([['event_added', 'cli', null, 'ride', 'done']]);
  });

  it('has 50 seats and drafting on unless told, and two events two ids', async () => {
    expect(await cli(...add({ '--minutes': undefined, '--laps': '3' }))).toBe(0);
    expect(await cli(...add())).toBe(0);
    const { events } = await read();
    expect(events.map((each) => [each.seats, each.drafting])).toEqual([
      [50, true],
      [50, true],
    ]);
    expect(new Set(events.map((each) => each.id)).size).toBe(2);
  });

  it('takes no more than one list shows, so the list always has every id', async () => {
    const store = openServingStore(data.database);
    try {
      for (let index = 1; index < 100; index += 1) {
        await store.putEvent(
          eventFixture({
            id: index.toString(16).padStart(32, '0'),
            startsAt: now() + 3_600,
            endsAt: now() + 7_200,
          }),
        );
      }
    } finally {
      await store.close();
    }
    expect(await cli(...add())).toBe(0);
    const { event } = JSON.parse(printed) as { event: { id: string } };
    expect(await cli(...add())).toBe(1);
    expect(complained).toContain('Nothing was written.');
    expect((await read()).log.at(0)).toEqual(['event_added', 'cli', null, null, 'refused']);
    expect(await cli('event-list')).toBe(0);
    const { events } = JSON.parse(printed) as { events: { id: string }[] };
    expect(events).toHaveLength(100);
    expect(events.map((each) => each.id)).toContain(event.id);
  });

  it('keeps back at most half of the riders the instance seats, over every ride that overlaps', async () => {
    settings = { maxRidersSeated: '150' };
    const at = (minutes: number): string =>
      `${new Date((now() + 86_400 + minutes * 60) * 1000).toISOString().slice(0, 16)}:00Z`;
    expect(await cli(...add({ '--seats': '37', '--start': at(0) }))).toBe(0);
    expect(JSON.parse(printed)).toMatchObject({ mayKeepBack: { rooms: null, seats: 75 } });
    expect(await cli(...add({ '--seats': '37', '--start': at(30) }))).toBe(0);
    expect(await cli(...add({ '--seats': '20', '--start': at(60) }))).toBe(1);
    expect(complained).toContain('more than half of OYL_INSTANCE_MAX_RIDERS_SEATED');
    expect((await read()).events).toHaveLength(2);
    expect((await read()).log.at(0)).toEqual(['event_added', 'cli', null, null, 'refused']);
    // The second ends at 90 minutes, and a third keeps places from 30 before it starts.
    expect(await cli(...add({ '--seats': '50', '--start': at(120) }))).toBe(0);
    // A cancelled one keeps nothing back.
    const second = (await read()).events.at(1)?.id as string;
    expect(await cli('event-cancel', second)).toBe(0);
    expect(await cli(...add({ '--seats': '25', '--start': at(45) }))).toBe(0);
  });

  it('counts a ride in laps for its longest time, and rooms as seats are counted', async () => {
    settings = { maxRoomsRunning: '2' };
    // 20 laps of 4 km are 8 hours at 10 km/h.
    expect(await cli(...add({ '--minutes': undefined, '--laps': '20' }))).toBe(0);
    const later = `${new Date((now() + 86_400 + 7 * 3_600) * 1000).toISOString().slice(0, 16)}:00Z`;
    expect(await cli(...add({ '--start': later }))).toBe(1);
    expect(complained).toContain('more than half of OYL_INSTANCE_MAX_ROOMS_RUNNING');
    settings = { maxRoomsRunning: 'many' };
    expect(await cli(...add({ '--start': later }))).toBe(1);
    expect(complained).toContain('OYL_INSTANCE_MAX_ROOMS_RUNNING must be empty');
    settings = {};
    expect(await cli(...add({ '--start': later }))).toBe(0);
    expect(JSON.parse(printed)).toMatchObject({ mayKeepBack: { rooms: null, seats: null } });
  });

  it('refuses the kind `race`, and writes nothing', async () => {
    expect(await cli(...add({ '--kind': 'race' }))).toBe(1);
    expect(complained).toContain('Only a group ride can be planned');
    expect(await read()).toEqual({ events: [], whole: [], log: [] });
    expect(await cli(...add({ '--kind': 'ride' }))).toBe(0);
  });

  it.each([
    ['a course the file does not have', { '--course': 'circuit:another' }],
    ['a file that is not there', { '--courses': '/nowhere/event-courses.json' }],
    ['a start with no offset', { '--start': '2099-01-12T19:00' }],
    ['a start that has passed', { '--start': '2020-01-12T19:00Z' }],
    ['a start more than 8 weeks ahead', { '--start': '2099-01-12T19:00Z' }],
    ['laps and minutes', { '--laps': '2' }],
    ['no length', { '--minutes': undefined }],
    ['minutes that are not digits', { '--minutes': '0x20' }],
    ['19 seats', { '--seats': '19' }],
    ['51 seats', { '--seats': '51' }],
    ['a drafting of its own', { '--drafting': 'half' }],
    ['a name with an override in it', { '--name': 'Tue\u202Esday' }],
    ['no name', { '--name': undefined }],
  ])('refuses %s, and writes nothing', async (_what, changed) => {
    expect(await cli(...add(changed))).toBe(1);
    expect(await read()).toEqual({ events: [], whole: [], log: [] });
  });

  it('refuses a word it does not know, and a file too large to be one', async () => {
    expect(await cli(...add(), '--planner', 'somebody')).toBe(1);
    await writeFile(courses, Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));
    expect(await cli(...add())).toBe(1);
    expect(complained).toContain('too large');
    expect((await read()).events).toEqual([]);
  });
});

describe('event-cancel and event-list', () => {
  it('cancels the one named, once, and logs a refusal as one', async () => {
    await cli(...add());
    const first = (JSON.parse(printed) as { event: { id: string } }).event.id;
    await cli(...add({ '--name': 'Thursday' }));
    expect(await cli('event-cancel', first)).toBe(0);
    expect(await cli('event-cancel', first)).toBe(1);
    expect(complained).toContain('No event with that id is planned.');
    expect(await cli('event-cancel', 'not-an-id')).toBe(1);
    const { events, log } = await read();
    expect(new Map(events.map((each) => [each.name, each.state]))).toEqual(
      new Map([
        ['Tuesday steady', 'cancelled'],
        ['Thursday', 'planned'],
      ]),
    );
    expect(log.slice(0, 2)).toEqual([
      ['event_cancelled', 'cli', null, null, 'refused'],
      ['event_cancelled', 'cli', null, null, 'done'],
    ]);
  });

  it('lists what riders are shown, with the ids, and logs nothing', async () => {
    await cli(...add());
    const added = (JSON.parse(printed) as { event: unknown }).event;
    expect(await cli('event-list')).toBe(0);
    expect(JSON.parse(printed)).toEqual({ command: 'event-list', events: [added] });
    expect((await read()).log).toHaveLength(1);
  });
});

describe('event-let-back', () => {
  it('lets a removed rider back, once, and logs neither who nor which ride', async () => {
    await cli(...add());
    const { id } = (JSON.parse(printed) as { event: { id: string } }).event;
    const database = openDatabase(data.database);
    database.exec(
      `INSERT INTO athlete (id, display_name, created_at, registration_state) VALUES ('ann', 'Ann', 1, 'active');
       INSERT INTO event_removal VALUES ('ann', '${id}', 5, 9999999999)`,
    );
    database.close();
    expect(await cli('event-let-back', id)).toBe(1);
    expect(await cli('event-let-back', 'not-an-id', 'ann')).toBe(1);
    expect(await cli('event-let-back', id, 'bob')).toBe(1);
    expect(complained).toContain('No rider with that id is kept out');
    expect(await cli('event-let-back', id, 'ann')).toBe(0);
    expect(JSON.parse(printed)).toEqual({ command: 'event-let-back', id });
    expect(await cli('event-let-back', id, 'ann')).toBe(1);
    expect((await read()).log.slice(0, 3)).toEqual([
      ['event_removal_lifted', 'cli', null, null, 'refused'],
      ['event_removal_lifted', 'cli', null, null, 'done'],
      ['event_removal_lifted', 'cli', null, null, 'refused'],
    ]);
  });
});
