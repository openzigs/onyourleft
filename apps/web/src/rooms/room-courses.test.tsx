// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The room panel's route list with built-in courses in it — #4590, ADR 0115,
 * the owner's ruling of 2026-12-20: every course the app ships may be a
 * room's course. The rider's own routes come first, the built-in courses
 * after them in the chooser's groups, the map data's credit stands beside a
 * built-in course that is chosen, and each refusal a built-in course can meet
 * is said in a sentence.
 *
 * Read off the rendered panel, as the rider reads it.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { CreateRoomAnswer, EnteredRoom, RoomsPort } from '../net/rooms-port';
import { circuitRoute } from '../game/route-fixtures-testing';
import { chooseOption, mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  ROOM_COURSES_TEXT,
  ROOM_LAP_RACE_TEXT,
  RoomPanel,
  ROOMS_REFUSAL_TEXT,
  ROOMS_WHAT_IS_SENT,
  type RoomBuiltInCourses,
  type RoomPanelProps,
} from './RoomPanel';
import { northProfile } from './rooms-testing';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const OWN = { id: 'own-route', name: 'Up the hill', profile: northProfile(1_000) };
const CIRCUIT = { id: 'circuit:fixture', name: 'Fixture Circuit', profile: circuitRoute(40) };
const FLAT = { id: 'preset:fixture-loop', name: 'Fixture Loop', profile: circuitRoute(60) };
const CLIMB = { id: 'preset:fixture-climb', name: 'Fixture Climb', profile: northProfile(2_000) };
const SEGMENT = {
  id: 'preset:fixture-climb/middle',
  name: 'Fixture Climb: Middle Ramp',
  profile: northProfile(800),
};

const CREDIT = '© Fixture map contributors';
const BUILT_IN: RoomBuiltInCourses = {
  credit: CREDIT,
  groups: [
    { label: 'Built-in circuits', routes: [CIRCUIT] },
    { label: 'Famous roads: Flat or rolling', routes: [FLAT] },
    { label: 'Famous roads: Climbs', routes: [CLIMB, SEGMENT] },
  ],
};

function entered(route: { readonly id: string; readonly profile: EnteredRoom['profile'] }) {
  return {
    roomId: 'room-1',
    kind: 'group' as const,
    ridingPosition: 'hoods' as const,
    drafting: true,
    code: 'ABCDE-FGHJK-MNPQR',
    madeIt: true,
    profile: route.profile,
    routeSha256: 'a'.repeat(64),
    builtInCourse: route.id,
  };
}

/** A rooms port that keeps what it was asked to make a room on. */
function rooms(answer?: CreateRoomAnswer) {
  const asked: Parameters<RoomsPort['create']>[0][] = [];
  const port: RoomsPort = {
    create: (request) => {
      asked.push(request);
      return Promise.resolve(answer ?? { kind: 'created', room: entered(request.route) });
    },
    join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
    joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    start: () => Promise.resolve({ kind: 'started' }),
    results: () => Promise.resolve({ kind: 'result', rows: [] }),
    blockRider: () => Promise.resolve({ kind: 'unreachable' }),
    noticePage: () => undefined,
  };
  return { port, asked };
}

function panel(overrides: Partial<RoomPanelProps>): RoomPanelProps {
  return {
    rooms: rooms().port,
    routes: [OWN],
    builtIn: BUILT_IN,
    weightDeclared: true,
    position: 'hoods',
    entered: undefined,
    onEnter: () => undefined,
    onRide: () => undefined,
    draftStrength: 100,
    onDraftStrength: () => undefined,
    ...overrides,
  };
}

const make = (): Element => {
  const found = document.querySelector('.oyl-rooms__make');
  if (found === null) throw new Error('no Make a room');
  return found;
};

function routeSelect(): HTMLSelectElement {
  const label = queryAll<HTMLLabelElement>(make(), 'label').find((each) =>
    each.textContent.startsWith('Route'),
  );
  const select = label?.querySelector('select');
  if (!(select instanceof HTMLSelectElement)) throw new Error('no route list');
  return select;
}

/** The route list as the rider reads it: each group's label, and the names under it. */
function listed(): (readonly [string, readonly string[]])[] {
  return queryAll<HTMLOptGroupElement>(routeSelect(), 'optgroup').map((group) => [
    group.label,
    queryAll<HTMLOptionElement>(group, 'option').map((option) => option.value),
  ]);
}

async function pressMake(): Promise<void> {
  const button = queryAll<HTMLButtonElement>(make(), 'button').find(
    (each) => each.textContent === 'Make a room',
  );
  if (button === undefined) throw new Error('no Make a room button');
  button.click();
  await settle();
}

describe('the room’s route list holds the built-in courses — #4590, ADR 0115 D-1', () => {
  it('lists the rider’s own routes first, then each group as the chooser groups them', async () => {
    mounted = await mount(<RoomPanel {...panel({})} />);
    expect(listed()).toStrictEqual([
      [ROOM_COURSES_TEXT.own, [OWN.id]],
      ['Built-in circuits', [CIRCUIT.id]],
      ['Famous roads: Flat or rolling', [FLAT.id]],
      ['Famous roads: Climbs', [CLIMB.id, SEGMENT.id]],
    ]);
    // The rider's own route is still the one chosen first.
    expect(routeSelect().value).toBe(OWN.id);
  });

  it('with no route of the rider’s own, offers the built-in courses and asks for no saved route', async () => {
    mounted = await mount(<RoomPanel {...panel({ routes: [] })} />);
    expect(make().textContent).not.toContain('Save a route first');
    expect(listed().map(([label]) => label)).toStrictEqual([
      'Built-in circuits',
      'Famous roads: Flat or rolling',
      'Famous roads: Climbs',
    ]);
    expect(routeSelect().value).toBe(CIRCUIT.id);
  });

  it('leaves out a group with nothing in it, and with no built-in course is the list it was', async () => {
    mounted = await mount(
      <RoomPanel
        {...panel({
          builtIn: { credit: CREDIT, groups: [{ label: 'Built-in circuits', routes: [] }] },
        })}
      />,
    );
    expect(listed()).toStrictEqual([]);
    expect(queryAll<HTMLOptionElement>(routeSelect(), 'option').map((o) => o.value)).toStrictEqual([
      OWN.id,
    ]);
    mounted.unmount();
    mounted = await mount(<RoomPanel {...panel({ routes: [], builtIn: undefined })} />);
    expect(make().textContent).toContain('Save a route first');
  });

  it('shows the map data’s credit and the way to its licence beside a built-in course, and not beside the rider’s own route', async () => {
    mounted = await mount(<RoomPanel {...panel({})} />);
    expect(make().querySelector('[data-credit="room-course"]')).toBeNull();
    await chooseOption(routeSelect(), CLIMB.id);
    const credit = make().querySelector('[data-credit="room-course"]');
    expect(credit?.textContent).toContain(CREDIT);
    expect(credit?.querySelector('a')?.getAttribute('href')).toBe('#/about/credits');
    expect(credit?.querySelector('a')?.textContent).toBe(ROOM_COURSES_TEXT.licence);
    await chooseOption(routeSelect(), OWN.id);
    expect(make().querySelector('[data-credit="room-course"]')).toBeNull();
  });

  it('says, where it says what is sent, that a course that comes with the app sends no roads', async () => {
    mounted = await mount(<RoomPanel {...panel({})} />);
    expect(document.body.textContent).toContain(ROOMS_WHAT_IS_SENT);
    expect(ROOMS_WHAT_IS_SENT).toContain('For a course that comes with the app');
    expect(ROOMS_WHAT_IS_SENT).toContain('not its roads');
    // The other riders in a race see a flag while it runs, not only in its
    // result: `RaceStandings.tsx` draws it on the rider's line.
    expect(ROOMS_WHAT_IS_SENT).toContain(
      'how many seconds ahead or behind them you are, and any flag the room raised for a figure past its limit, and after it its result: your name, place, time, watts per kilogram and any such flag. The route is deleted from the instance when the room is over',
    );
  });
});

describe('making a room on a built-in course — #4590', () => {
  it.each([
    ['a built-in circuit', CIRCUIT],
    ['a preset route', CLIMB],
    ['a preset’s trainer segment', SEGMENT],
  ])(
    'asks the rooms port for a room on %s, by its id, and enters the room it answers',
    async (_, course) => {
      const { port, asked } = rooms();
      const rooms_: EnteredRoom[] = [];
      mounted = await mount(
        <RoomPanel
          {...panel({
            rooms: port,
            onEnter: (room) => {
              if (room !== undefined) rooms_.push(room);
            },
          })}
        />,
      );
      await chooseOption(routeSelect(), course.id);
      await pressMake();
      expect(asked).toHaveLength(1);
      expect(asked[0]?.route.id).toBe(course.id);
      expect(asked[0]?.route.profile).toBe(course.profile);
      expect(rooms_.map((room) => room.builtInCourse)).toStrictEqual([course.id]);
    },
  );

  it('offers a lap race on a built-in circuit, which is a loop, and not on a climb', async () => {
    const { port, asked } = rooms();
    mounted = await mount(<RoomPanel {...panel({ rooms: port })} />);
    const lapRace = queryAll<HTMLInputElement>(make(), 'input[type="radio"]').find((input) =>
      input.closest('label')?.textContent.startsWith(ROOM_LAP_RACE_TEXT.kind),
    );
    lapRace?.click();
    await settle();
    await chooseOption(routeSelect(), CLIMB.id);
    expect(make().textContent).toContain(ROOM_LAP_RACE_TEXT.notALoop);
    await chooseOption(routeSelect(), CIRCUIT.id);
    expect(make().textContent).not.toContain(ROOM_LAP_RACE_TEXT.notALoop);
    await pressMake();
    expect(asked[0]?.route.id).toBe(CIRCUIT.id);
    expect(asked[0]?.lapRace).toStrictEqual({ laps: 3, items: true });
  });

  it.each([
    'course-not-in-this-app',
    'course-differs',
    'instance-without-built-in-courses',
  ] as const)('says %s in its own sentence, and enters no room', async (reason) => {
    const { port } = rooms({ kind: 'refused', reason });
    let enteredRooms = 0;
    mounted = await mount(
      <RoomPanel
        {...panel({
          rooms: port,
          onEnter: () => {
            enteredRooms += 1;
          },
        })}
      />,
    );
    await chooseOption(routeSelect(), CIRCUIT.id);
    await pressMake();
    const said = document.querySelector('.oyl-rooms [role="status"], .oyl-rooms [role="alert"]');
    expect(document.querySelector('.oyl-rooms')?.textContent).toContain(ROOMS_REFUSAL_TEXT[reason]);
    expect(said).not.toBeNull();
    expect(enteredRooms).toBe(0);
    // Each of the three is its own sentence, and none is the general refusal.
    expect(ROOMS_REFUSAL_TEXT[reason]).not.toBe(ROOMS_REFUSAL_TEXT['instance-refused']);
    expect(ROOMS_REFUSAL_TEXT[reason].length).toBeGreaterThan(40);
  });
});
