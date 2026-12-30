// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4335 through the real game: the built-in preset routes are offered in the
 * chooser beside the rider's own routes, flat or rolling first and then
 * climbs; the suggested first ride is offered first to a rider with no route
 * of their own; a trainer segment is offered beside its route and ridden from
 * its start to its end; a ride on a preset carries the OpenStreetMap credit
 * for the whole ride in both worlds; a room's course list holds them after
 * the rider's own routes (#4590, ADR 0115, superseding D-8.1's room clause);
 * and `main.tsx` supplies them (ADR 0112 D-3, D-5, D-8, D-10).
 *
 * ⚠️ **Synthetic fixture presets, never a shipped one** (D-6.4): a frame drawn
 * of a real road's file is a Produced Work of it. The fixtures are
 * `fixture-testing.ts`'s, read by the real `parsePresetFile` and made cards by
 * the real `presetCards`, as `loadBuiltInPresets` makes a shipped one.
 *
 * The real `GameView`, chooser and simulation; the only doubles are the
 * port's lists, the GL context and the animation frame. No port here has an
 * instance member: a preset needs none (D-8.4).
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  distanceBetween,
  kilograms,
  metres,
  seconds,
  unixSeconds,
  watts,
  type GeographicPosition,
} from '@onyourleft/domain';

import { OSM_ATTRIBUTION } from '../../map/basemap';
import type { CourseLineEvent } from '../../recording/laps';
import type { RoomsPort } from '../../net/rooms-port';
import { chooseOption, mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { stripComments } from '../../units/no-inline-units';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import type { GameRenderer } from '../port';
import { circuitRoute, northRoute } from '../route-fixtures-testing';
import type { SceneInput } from '../scene';
import { GROUP_RIDE_STORAGE_KEY } from '../group-ride/choice';
import { LAP_RACE_CHOICE_TEXT, PRESET_ROUTES_TEXT, type PresetCard } from '../StageChooser';
import { gameTrainerPortOver, type GameTrainerPort } from '../trainer-port';
import { REALISTIC_WORLD_STORAGE_KEY, writeRealisticWorldChoice } from '../world-preference';
import {
  FIXTURE_SEGMENT_END_METRES,
  FIXTURE_SEGMENT_START_METRES,
  fixtureClimbFile,
  fixtureClimbHeight,
  fixtureLoopFile,
} from './fixture-testing';
import { parsePresetFile } from './preset-file';
import { chooserOrder, presetCards, SUGGESTED_FIRST_PRESET } from './presets';

const inputs: SceneInput[] = [];

vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push(input);
      return actual.sceneFrame(input);
    },
  };
});

const FRAME_MS = 250;

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  inputs.length = 0;
  pending = [];
  nowMs = 0;
  localStorage.removeItem(REALISTIC_WORLD_STORAGE_KEY);
  localStorage.removeItem(GROUP_RIDE_STORAGE_KEY);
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

/** The rider's own route: a straight road, not a loop. */
const OWN: RidableRoute = {
  id: 'own-route',
  name: 'My own road',
  profile: northRoute(1_500, () => 10),
  attempts: 2,
};

/**
 * The fixtures as the loader offers them: a climb listed first by name, a
 * flat loop, and the suggested first ride (a flat loop under its id), in the
 * loader's own order.
 */
const CARDS: readonly PresetCard[] = chooserOrder([
  parsePresetFile(fixtureClimbFile('aaa-climb', 'Aaa Climb')),
  parsePresetFile(fixtureLoopFile('bbb-loop', 'Bbb Loop')),
  parsePresetFile(fixtureLoopFile(SUGGESTED_FIRST_PRESET, 'Zzz Loop', 260)),
]).flatMap(presetCards);

function card(id: string): PresetCard {
  const found = CARDS.find((each) => each.route.id === id);
  if (found === undefined) throw new Error(`no card ${id}`);
  return found;
}

/** The rider's own loop: a lap race on it keeps a best lap. */
const OWN_LOOP: RidableRoute = {
  id: 'own-loop',
  name: 'My own loop',
  profile: circuitRoute(60),
  attempts: 0,
};

const CLIMB = card('preset:aaa-climb');
const SEGMENT = card('preset:aaa-climb/middle');
const LOOP = card('preset:bbb-loop');
const SUGGESTED = card(`preset:${SUGGESTED_FIRST_PRESET}`);

function renderer(): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.resolve({ loaded: true }),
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

function port(
  routes: readonly RidableRoute[],
  presets: readonly PresetCard[] | undefined,
): GamePort {
  return {
    listRoutes: () => Promise.resolve(routes),
    ...(presets === undefined ? {} : { listPresets: () => Promise.resolve(presets) }),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(250), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

async function pump(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const next = pending.shift();
    if (next === undefined) return;
    nowMs += FRAME_MS;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
  }
}

const text = (): string => mounted?.container.textContent ?? '';
const stageText = (): string =>
  mounted?.container.querySelector('.oyl-game--riding')?.textContent ?? '';

async function until(condition: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries && !condition(); i++) await settle();
  expect(condition()).toBe(true);
}

async function open(
  gamePort: GamePort,
  extra: { readonly rooms?: RoomsPort; readonly roomId?: string } = {},
): Promise<void> {
  mounted = await mount(
    <GameView
      port={gamePort}
      renderer={() => Promise.resolve(renderer())}
      now={() => nowMs}
      riderMass={kilograms(72)}
      {...extra}
    />,
  );
  await until(() => !text().includes('Loading your routes'));
}

function radios(): HTMLInputElement[] {
  return queryAll<HTMLInputElement>(mounted?.container ?? document.body, 'input').filter(
    (input) => input.type === 'radio' && input.closest('.oyl-chooser__routes') !== null,
  );
}

async function choose(route: RidableRoute): Promise<void> {
  const radio = radios().find((input) => input.value === route.id);
  expect(radio, `a card for ${route.name}`).toBeDefined();
  await act(async () => {
    radio?.click();
    await Promise.resolve();
  });
  await settle();
}

async function pressRide(): Promise<void> {
  const ride = queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find(
    (button) => (button.textContent ?? '').startsWith('Ride '),
  );
  expect(ride).toBeDefined();
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
}

async function rideUntilRiding(): Promise<void> {
  await pressRide();
  await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
}

function section(): HTMLDetailsElement | null | undefined {
  return mounted?.container.querySelector<HTMLDetailsElement>('details.oyl-chooser__presets');
}

describe('the built-in presets in the chooser — #4335', () => {
  it('are offered after the rider’s own routes, in one radio group, flat or rolling first and then climbs', async () => {
    await open(port([OWN], CARDS));
    expect(section()?.querySelector('summary')?.textContent).toBe(PRESET_ROUTES_TEXT.heading);
    // Closed for a rider with routes of their own, so the loadout stays where #1970 put it.
    expect(section()?.open).toBe(false);
    // The order read back through the chooser: the rider's route, then the
    // flat or rolling presets, then the climbs, each segment after its route.
    expect(radios().map((radio) => radio.value)).toStrictEqual([
      OWN.id,
      SUGGESTED.route.id,
      LOOP.route.id,
      CLIMB.route.id,
      SEGMENT.route.id,
    ]);
    expect(new Set(radios().map((radio) => radio.name)).size).toBe(1);
    const groups = queryAll(section() ?? document.body, '[data-preset-group]');
    expect(groups.map((list) => list.getAttribute('data-preset-group'))).toStrictEqual([
      'flat-or-rolling',
      'climb',
    ]);
    // Each list is named by its group's label.
    expect(
      groups.map(
        (list) => document.getElementById(list.getAttribute('aria-labelledby') ?? '')?.textContent,
      ),
    ).toStrictEqual([PRESET_ROUTES_TEXT.flat, PRESET_ROUTES_TEXT.climbs]);
    // The rider's own route is still the one chosen first, and nothing is suggested to them.
    expect(radios()[0]?.checked).toBe(true);
    expect(text()).not.toContain(PRESET_ROUTES_TEXT.suggested);
    // Each card says its length and climbing.
    expect(section()?.textContent).toContain('climb ');
    // The credit and the way to the licence (D-5.1).
    const credit = section()?.querySelector('[data-credit="presets"]');
    expect(credit?.textContent).toContain(OSM_ATTRIBUTION);
    expect(credit?.querySelector('a')?.getAttribute('href')).toBe('#/about/credits');
  });

  it('offer the suggested first ride first, chosen and marked, to a rider with no route of their own', async () => {
    await open(port([], CARDS));
    expect(section()?.open).toBe(true);
    const first = radios()[0];
    expect(first?.value).toBe(SUGGESTED.route.id);
    expect(first?.checked).toBe(true);
    expect(text()).toContain(`Ride ${SUGGESTED.route.name}`);
    // Marked, and the radio is described by the mark.
    const mark = first?.closest('li')?.querySelector('.oyl-chooser__mark');
    expect(mark?.textContent).toBe(PRESET_ROUTES_TEXT.suggested);
    expect(first?.getAttribute('aria-describedby')?.split(' ')).toContain(mark?.id);
    expect(text().match(new RegExp(PRESET_ROUTES_TEXT.suggested, 'g'))).toHaveLength(1);
  });

  it('offer a segment beside its whole route, said to be part of it', async () => {
    await open(port([], CARDS));
    const values = radios().map((radio) => radio.value);
    expect(values.indexOf(SEGMENT.route.id)).toBe(values.indexOf(CLIMB.route.id) + 1);
    const segmentCard = radios()
      .find((radio) => radio.value === SEGMENT.route.id)
      ?.closest('li');
    expect(segmentCard?.textContent).toContain(PRESET_ROUTES_TEXT.segment(CLIMB.route.name));
  });

  it('are not offered at all with no presets member on the port: today’s chooser', async () => {
    await open(port([OWN], undefined));
    expect(section()).toBeNull();
    expect(radios().map((radio) => radio.value)).toStrictEqual([OWN.id]);
  });

  it('chosen, offer the pacer and the ghost’s switch, and no preview, other rider’s ghost or Delivery round', async () => {
    writeRealisticWorldChoice(localStorage, true);
    await open(port([OWN], CARDS));
    expect(mounted?.container.querySelector('.oyl-game__delivery')).not.toBeNull();
    expect(text()).toContain('Preview without a trainer');
    await choose(CLIMB.route);
    expect(text()).toContain('Ride against a pacer');
    expect(mounted?.container.querySelector('.oyl-game__ghost')).not.toBeNull();
    expect(mounted?.container.querySelector('.oyl-game__delivery')).toBeNull();
    expect(text()).not.toContain('Preview without a trainer');
    expect(text()).toContain(`Ride ${CLIMB.route.name}`);
  });

  it('chosen, has its corridor read under its own key (D-2.2)', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const asked: string[] = [];
    await open({
      ...port([OWN], CARDS),
      loadWorldCorridor: (route) => {
        asked.push(route.id);
        return new Promise(() => undefined);
      },
    });
    expect(asked.at(-1)).toBe(OWN.id);
    await choose(LOOP.route);
    expect(asked.at(-1)).toBe(LOOP.route.id);
  });
});

describe('a ride on a preset — #4335, ADR 0112 D-3.2, D-5.3 and D-8', () => {
  it('on a segment, rides the segment’s stretch: from its start distance to its end distance', async () => {
    await open(port([], CARDS));
    await choose(SEGMENT.route);
    await rideUntilRiding();
    await pump(5);
    const ridden = inputs.at(-1)?.profile;
    if (ridden === undefined) throw new Error('no frame drawn');
    const line = CLIMB.route.profile;
    const from = (position: GeographicPosition | undefined): number =>
      position === undefined
        ? Number.NaN
        : distanceBetween(line.positions[0] as GeographicPosition, position);
    expect(
      Math.abs(ridden.totalDistance - (FIXTURE_SEGMENT_END_METRES - FIXTURE_SEGMENT_START_METRES)),
    ).toBeLessThan(1);
    expect(Math.abs(from(ridden.positions[0]) - FIXTURE_SEGMENT_START_METRES)).toBeLessThan(1);
    expect(Math.abs(from(ridden.positions.at(-1)) - FIXTURE_SEGMENT_END_METRES)).toBeLessThan(1);
    expect(ridden.elevations[0]).toBeCloseTo(fixtureClimbHeight(FIXTURE_SEGMENT_START_METRES), 0);
  });

  it.each([
    ['the stylised world', false],
    ['the realistic world', true],
  ])('carries the OpenStreetMap credit for the whole ride, in %s', async (_world, realistic) => {
    writeRealisticWorldChoice(localStorage, realistic);
    await open(port([OWN], CARDS));
    await choose(CLIMB.route);
    await rideUntilRiding();
    let missing = 0;
    let frames = 0;
    for (let frame = 0; frame < 40; frame += 1) {
      await pump(1);
      frames += 1;
      if (!stageText().includes(OSM_ATTRIBUTION)) missing += 1;
    }
    expect(frames).toBe(40);
    expect(missing).toBe(0);
    // ...and the road is the preset's, ridden from its line.
    expect(inputs.at(-1)?.profile.totalDistance).toBe(CLIMB.route.profile.totalDistance);
    expect(inputs.at(-1)?.state.ride.distance ?? 0).toBeGreaterThan(5);
  });

  it('the same game on the rider’s own route in the stylised world shows no credit', async () => {
    await open(port([OWN], CARDS));
    await rideUntilRiding();
    await pump(20);
    expect(stageText()).not.toBe('');
    expect(stageText()).not.toContain(OSM_ATTRIBUTION);
  });

  it('is not offered in the shell’s room, where a press on one would ride nothing', async () => {
    await open(port([OWN], CARDS), { roomId: 'room-from-the-shell' });
    expect(section()).toBeNull();
    expect(radios().map((radio) => radio.value)).toStrictEqual([OWN.id]);
    expect(text()).not.toContain(LOOP.route.name);
  });

  it('is not offered in the shell’s room to a rider with no routes either', async () => {
    await open(port([], CARDS), { roomId: 'room-from-the-shell' });
    expect(section()).toBeNull();
    for (const card of CARDS) expect(text()).not.toContain(card.route.name);
  });
});

describe('what a preset is not offered, and not asked for — #4335, ADR 0112 D-3.2', () => {
  function switchNamed(words: string): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(mounted?.container ?? document.body, 'input').find((box) =>
      (box.closest('label')?.textContent ?? '').includes(words),
    );
  }

  it.each([
    ['a loop', LOOP],
    ['a segment', SEGMENT],
  ])('rides with a group on %s, as on the rider’s own route — #5057', async (_kind, preset) => {
    // The rider the issue is about: no route of their own.
    await open(port([], CARDS));
    await choose(preset.route);
    await act(async () => {
      switchNamed('Ride with a group')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(switchNamed('Ride with a group')?.checked).toBe(true);
    // Read back from the ride: the group's bots are on the road being drawn.
    await until(
      () =>
        queryAll(mounted?.container ?? document.body, '.oyl-chooser__go button')[0]?.getAttribute(
          'aria-disabled',
        ) !== 'true',
    );
    await rideUntilRiding();
    await pump(5);
    expect(inputs.at(-1)?.profile.totalDistance).toBe(preset.route.profile.totalDistance);
    expect(inputs.at(-1)?.groupRide).toBe(true);
  });

  it('asks for no other rider’s ghost on a preset, though the switch was left on from an own route', async () => {
    const asked: string[] = [];
    await open({
      ...port([OWN], CARDS),
      riderGhostOffered: () => true,
      loadRiderGhost: (id) => {
        asked.push(id);
        return Promise.resolve({ kind: 'unavailable' });
      },
    });
    await act(async () => {
      switchNamed('Race another rider')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(switchNamed('Race another rider')?.checked).toBe(true);
    await choose(CLIMB.route);
    // The control is hidden on a preset, but the choice made on the own route stays set.
    expect(switchNamed('Race another rider')).toBeUndefined();
    await pressRide();
    await settle();
    expect(asked).toStrictEqual([]);
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
  });

  describe('a lap race', () => {
    async function raceLaps(route: RidableRoute, own: readonly RidableRoute[]): Promise<number> {
      // The whole loop, in 61.5 s: the lap the recording states at each line.
      const LAP = {
        startedAt: unixSeconds(1_000),
        elapsedTime: seconds(61.5),
        movingTime: seconds(61.5),
        distance: metres(route.profile.totalDistance),
        averagePower: watts(250),
      };
      const kept: [string, number][] = [];
      const lines: string[] = [];
      const trainer: GameTrainerPort = {
        ...gameTrainerPortOver(undefined),
        courseLine: (event: CourseLineEvent) => {
          lines.push(event.kind);
          return event.kind === 'lap' ? [LAP] : undefined;
        },
      };
      mounted = await mount(
        <GameView
          port={{
            ...port(own, CARDS),
            recordBestLap: (id, lap) => {
              kept.push([id, lap]);
              return Promise.resolve();
            },
          }}
          trainer={trainer}
          renderer={() => Promise.resolve(renderer())}
          now={() => nowMs}
          riderMass={kilograms(72)}
        />,
      );
      await until(() => !text().includes('Loading your routes'));
      await choose(route);
      await act(async () => {
        switchNamed(LAP_RACE_CHOICE_TEXT.label)?.click();
        await Promise.resolve();
      });
      await settle();
      // #4376: one bot, chosen as a rider chooses it. The default field of
      // seven is what made a lap slow: every simulated step lays the pack out
      // pair by pair (`lap-race/pack-layout.ts`), and a lap of the preset loop
      // with seven ran past 5 s on a coverage shard. What is kept, or not, is
      // the rider's lap, whoever else rides it.
      const bots = queryAll<HTMLLabelElement>(mounted?.container ?? document.body, 'label').find(
        (label) => label.textContent === LAP_RACE_CHOICE_TEXT.bots,
      );
      const field = document.getElementById(bots?.htmlFor ?? '');
      if (!(field instanceof HTMLSelectElement)) throw new Error('no Bots choice');
      await chooseOption(field, '1');
      expect(field.value).toBe('1');
      await rideUntilRiding();
      // #4376: and five seconds a frame, for the other half of the cost: each
      // frame builds a scene and renders the HUD. The simulation integrates
      // the same 0.05 s steps whatever a frame's length (`simulation.ts`
      // §`SIMULATION_STEP_SECONDS`), and five seconds is inside the ten one
      // frame may ride (§`MAXIMUM_STEPS_PER_ADVANCE`), so every second of the
      // lap is still ridden, in a tenth of the frames.
      for (let frame = 0; frame < 4_000; frame += 1) {
        if (lines.includes('lap')) break;
        const due = pending;
        pending = [];
        nowMs += 5_000;
        await act(async () => {
          for (const callback of due) callback(nowMs);
          await Promise.resolve();
          await Promise.resolve();
        });
      }
      await settle();
      expect(lines, 'a lap was ridden').toContain('lap');
      return kept.length;
    }

    it('keeps a best lap on the rider’s own loop', async () => {
      expect(await raceLaps(OWN_LOOP, [OWN_LOOP])).toBeGreaterThan(0);
    });

    it('keeps no best lap on a preset loop', async () => {
      expect(await raceLaps(LOOP.route, [OWN])).toBe(0);
    });
  });

  it('with no route of the rider’s own, reads the corridor of the preset the chooser shows first', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const asked: string[] = [];
    await open({
      ...port([], CARDS),
      loadWorldCorridor: (route) => {
        asked.push(route.id);
        return new Promise(() => undefined);
      },
    });
    expect(asked.at(-1)).toBe(SUGGESTED.route.id);
  });
});

describe('a room’s course list holds the presets — #4590, ADR 0115', () => {
  const asked: string[] = [];
  const ROOMS: RoomsPort = {
    create: (request) => {
      asked.push(request.route.id);
      return Promise.resolve({ kind: 'unreachable' });
    },
    join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
    joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    start: () => Promise.resolve({ kind: 'started' }),
    results: () => Promise.resolve({ kind: 'unreachable' }),
    blockRider: () => Promise.resolve({ kind: 'unreachable' }),
    noticePage: () => undefined,
  };

  const groups = (): (readonly [string, readonly string[]])[] =>
    queryAll<HTMLOptGroupElement>(
      mounted?.container.querySelector('.oyl-rooms__make') ?? document.body,
      'optgroup',
    ).map((group) => [
      group.label,
      queryAll<HTMLOptionElement>(group, 'option').map((option) => option.value),
    ]);

  it('offers the rider’s own routes, then the presets as the chooser groups them, each segment after its route', async () => {
    await open(port([OWN], CARDS), { rooms: ROOMS });
    expect(groups()).toStrictEqual([
      ['Your routes', [OWN.id]],
      [
        `${PRESET_ROUTES_TEXT.heading}: ${PRESET_ROUTES_TEXT.flat}`,
        [SUGGESTED.route.id, LOOP.route.id],
      ],
      [
        `${PRESET_ROUTES_TEXT.heading}: ${PRESET_ROUTES_TEXT.climbs}`,
        [CLIMB.route.id, SEGMENT.route.id],
      ],
    ]);
  });

  it('with no routes of the rider’s own, offers the presets, and asks for a room on the one chosen by its id', async () => {
    asked.length = 0;
    await open(port([], CARDS), { rooms: ROOMS });
    const make = mounted?.container.querySelector('.oyl-rooms__make');
    expect(make?.textContent).not.toContain('Save a route first');
    expect(groups().flatMap(([, ids]) => ids)).toStrictEqual([
      SUGGESTED.route.id,
      LOOP.route.id,
      CLIMB.route.id,
      SEGMENT.route.id,
    ]);
    const button = queryAll<HTMLButtonElement>(make ?? document.body, 'button').find(
      (each) => each.textContent === 'Make a room',
    );
    await act(async () => {
      button?.click();
      await Promise.resolve();
    });
    await settle();
    expect(asked).toStrictEqual([SUGGESTED.route.id]);
  });

  it('offers them to make a room on in the shell’s room too, where the chooser offers none', async () => {
    await open(port([OWN], CARDS), { rooms: ROOMS, roomId: 'room-from-the-shell' });
    expect(groups().flatMap(([, ids]) => ids)).toContain(CLIMB.route.id);
  });
});

describe('main.tsx supplies the presets to the game', () => {
  const SOURCE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const main = stripComments(readFileSync(join(SOURCE_ROOT, 'main.tsx'), 'utf8'));
  const gamePort = main.slice(
    main.indexOf('function buildGamePort('),
    main.indexOf('function buildGameTrainerPort('),
  );

  it('builds the game port with listPresets over the shipped files', () => {
    expect(gamePort).toMatch(
      /listPresets: async \(\) => \(await import\('\.\/game\/presets\/presets'\)\)\.loadBuiltInPresets\(\)/,
    );
  });
});
