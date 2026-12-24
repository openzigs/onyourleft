// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Every state of the room panel and a race's result, audited — #784 and
 * #785's "every string passes `test:a11y`". The game route itself is walked
 * by `a11y/routes.a11y.test.tsx` with no ports, which renders only the panel's
 * "connect an instance" state; the rest are rendered here, each once.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import type { EnteredRoom, RaceResultRow, RoomsPort } from '../net/rooms-port';
import { mount, settle, type Mounted } from '../testing/mount';
import { DRAFT_STRENGTH_STEP, DRAFT_STRENGTH_TEXT } from '../game/hud/DraftStrengthControl';
import { RACE_LEFT_EARLY_TEXT, RaceResult } from './RaceResult';
import {
  ROOM_DRAFT_STRENGTH_TEXT,
  ROOM_DRAFTING_TEXT,
  RoomPanel,
  ROOMS_REFUSAL_TEXT,
  type RoomPanelProps,
} from './RoomPanel';
import { northProfile } from './rooms-testing';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const ROWS: readonly RaceResultRow[] = [
  {
    place: 1,
    displayName: 'Ann',
    you: false,
    finishMs: 3_600_000,
    wattsPerKilogram: 4.1,
    flags: [{ durationSeconds: 1200, overWattsPerKilogram: 6.5 }],
  },
  { place: 2, displayName: null, you: false, finishMs: null, wattsPerKilogram: null, flags: [] },
  { place: null, displayName: 'Me', you: true, finishMs: null, wattsPerKilogram: 2.9, flags: [] },
];

const ROOMS: RoomsPort = {
  create: () => Promise.resolve({ kind: 'unreachable' }),
  join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
  listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
  joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
  start: () => Promise.resolve({ kind: 'started' }),
  results: () => Promise.resolve({ kind: 'result', rows: ROWS }),
  blockRider: () => Promise.resolve({ kind: 'unreachable' as const }),
  // #1381: audited with the notice page linked from the references.
  noticePage: () => 'https://ride.example/report',
};

const ENTERED: EnteredRoom = {
  roomId: 'room-1',
  kind: 'race',
  ridingPosition: 'hoods',
  drafting: true,
  code: 'ABCDE-FGHJK-MNPQR',
  madeIt: true,
  profile: northProfile(1_000),
  routeSha256: 'a'.repeat(64),
};

function panel(overrides: Partial<RoomPanelProps>): RoomPanelProps {
  return {
    rooms: ROOMS,
    routes: [{ id: 'r', name: 'Up the hill', profile: northProfile(1_000) }],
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

async function audited(element: React.ReactElement): Promise<void> {
  mounted = await mount(
    <main>
      <h1>Game</h1>
      {element}
    </main>,
  );
  await settle();
  await settle();
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toEqual([]);
}

describe('the room panel and a race’s result pass the accessibility audit — #784, #785', () => {
  it.each([
    ['with no instance', panel({ rooms: undefined })],
    ['with no declared weight', panel({ weightDeclared: false })],
    ['ready to make or join', panel({})],
    ['with no route of the rider’s own', panel({ routes: [] })],
    ['in a race it made, with the code to share', panel({ entered: ENTERED })],
    [
      'in a group ride it joined',
      panel({
        entered: {
          ...ENTERED,
          kind: 'group',
          code: undefined,
          madeIt: false,
          draftStrengthPercent: 100,
        },
      }),
    ],
    [
      'in a group ride it joined on an instance from before draft strengths — #4716',
      panel({ entered: { ...ENTERED, kind: 'group', code: undefined, madeIt: false } }),
    ],
    ['in a race with drafting off — #787', panel({ entered: { ...ENTERED, drafting: false } })],
    // #4590, ADR 0115: the built-in courses in the route list, one chosen, with its credit.
    [
      'with built-in courses listed and none of the rider’s own',
      panel({
        routes: [],
        builtIn: {
          credit: '© Fixture map contributors',
          groups: [
            {
              label: 'Built-in circuits',
              routes: [
                { id: 'circuit:fixture', name: 'Fixture Circuit', profile: northProfile(900) },
              ],
            },
            {
              label: 'Famous roads: Climbs',
              routes: [
                { id: 'preset:fixture', name: 'Fixture Climb', profile: northProfile(1_500) },
              ],
            },
          ],
        },
      }),
    ],
  ])('%s', async (_, props) => {
    await audited(<RoomPanel {...props} />);
  });

  it('a race’s result, the rider’s own line marked as theirs', async () => {
    await audited(<RaceResult rooms={ROOMS} roomId="room-1" finishers={2} ownWatts={210} />);
    expect(document.querySelectorAll('.oyl-race-result__rows li')).toHaveLength(3);
    expect(document.querySelector('[aria-current="true"]')?.textContent).toContain('You');
  });

  it('a race the rider left while it ran: what is kept for them, and the one control that asks', async () => {
    await audited(
      <RaceResult rooms={ROOMS} roomId="room-1" finishers={undefined} ownWatts={210} />,
    );
    expect(document.body.textContent).toContain(RACE_LEFT_EARLY_TEXT);
    expect(document.querySelectorAll('button')).toHaveLength(1);
    expect(document.querySelector('ol')).toBeNull();
  });
});

describe('a room’s drafting on the panel — #787, the owner’s ruling of 2026-09-30', () => {
  it('offers its maker drafting, on by default, and sends what they chose', async () => {
    const asked: unknown[] = [];
    const rooms: RoomsPort = {
      ...ROOMS,
      create: (request) => {
        asked.push(request.drafting);
        return Promise.resolve({ kind: 'unreachable' });
      },
    };
    await audited(<RoomPanel {...panel({ rooms })} />);
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (each) => each.closest('label')?.textContent?.startsWith(ROOM_DRAFTING_TEXT.choice),
    );
    expect(box?.checked).toBe(true);
    const make = [...document.querySelectorAll('button')].find(
      (each) => each.textContent === 'Make a room',
    );
    await act(async () => {
      make?.click();
      await settle();
    });
    await act(async () => {
      box?.click();
      await settle();
    });
    await act(async () => {
      make?.click();
      await settle();
    });
    expect(asked).toEqual([true, false]);
  });

  it('tells every rider in the room which it is, before the start', async () => {
    await audited(
      <RoomPanel {...panel({ entered: { ...ENTERED, code: undefined, madeIt: false } })} />,
    );
    expect(document.body.textContent).toContain(ROOM_DRAFTING_TEXT.on);
    mounted?.unmount();
    await audited(
      <RoomPanel
        {...panel({ entered: { ...ENTERED, code: undefined, madeIt: false, drafting: false } })}
      />,
    );
    expect(document.body.textContent).toContain(ROOM_DRAFTING_TEXT.off);
  });
});

describe('a room’s draft strength on the panel and the result — #4591, the owner’s ruling of 2026-12-20', () => {
  const strength = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('.oyl-rooms__strength input[type="range"]');
  const radio = (label: string): HTMLInputElement | undefined =>
    [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((each) =>
      (each.closest('label')?.textContent ?? '').startsWith(label),
    );
  const audit = (): void => {
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  };
  async function click(element: HTMLElement | null | undefined): Promise<void> {
    expect(element).toBeDefined();
    await act(async () => {
      element?.click();
      await settle();
    });
  }

  // The review of #4601: an instance from before draft strengths.
  it('says in its own sentence that the instance is too old for the strength asked, and keeps the form', async () => {
    let enteredRooms = 0;
    const rooms: RoomsPort = {
      ...ROOMS,
      create: () => Promise.resolve({ kind: 'refused', reason: 'instance-without-draft-strength' }),
    };
    await audited(
      <RoomPanel
        {...panel({
          rooms,
          onEnter: () => {
            enteredRooms += 1;
          },
        })}
      />,
    );
    await click(radio('Race'));
    await click(
      [...document.querySelectorAll('button')].find((each) => each.textContent === 'Make a room'),
    );
    expect(document.body.textContent).toContain(
      ROOMS_REFUSAL_TEXT['instance-without-draft-strength'],
    );
    // The owner approved the sentence as written, 2026-12-21: its words are held here.
    for (const words of [
      'cannot hold a race at a draft strength below 100 % yet',
      'it runs an older version',
      'Set the draft strength to 100 %, or ask whoever runs the instance to update it.',
    ]) {
      expect(document.body.textContent).toContain(words);
    }
    // Nothing was entered, and the slider is still there to put back to 100 %.
    expect(enteredRooms).toBe(0);
    expect(strength()).not.toBeNull();
    audit();
  });

  it('offers a race’s maker the strength as a named slider, and sends what they chose', async () => {
    const asked: unknown[] = [];
    const rooms: RoomsPort = {
      ...ROOMS,
      create: (request) => {
        asked.push([request.kind, request.drafting, request.draftStrengthPercent]);
        return Promise.resolve({ kind: 'unreachable' });
      },
    };
    await audited(<RoomPanel {...panel({ rooms })} />);
    // A group ride's maker sets none: each rider has their own.
    expect(strength()).toBeNull();
    const make = [...document.querySelectorAll('button')].find(
      (each) => each.textContent === 'Make a room',
    );
    await click(make);
    await click(radio('Race'));
    const slider = strength();
    expect(slider).not.toBeNull();
    audit();
    expect(accessibleName(slider!)).toBe(ROOM_DRAFT_STRENGTH_TEXT.choice);
    expect(slider?.value).toBe('100');
    expect(slider?.min).toBe('0');
    expect(slider?.max).toBe('100');
    expect(slider?.getAttribute('aria-valuetext')).toBe('100 %');
    expect(
      document.getElementById(slider?.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe(ROOM_DRAFT_STRENGTH_TEXT.choiceDetail);
    await click(make);
    await act(async () => {
      Reflect.set(HTMLInputElement.prototype, 'value', '35', slider);
      slider?.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(strength()?.getAttribute('aria-valuetext')).toBe('35 %');
    audit();
    await click(make);
    // With drafting off there is no strength to set, and none is sent.
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (each) => each.closest('label')?.textContent?.startsWith(ROOM_DRAFTING_TEXT.choice),
    );
    await click(box);
    expect(strength()).toBeNull();
    await click(make);
    expect(asked).toEqual([
      ['group', true, undefined],
      ['race', true, 100],
      ['race', true, 35],
      ['race', false, undefined],
    ]);
  });

  it('tells every rider in a race’s room the strength before the start, and a group ride’s riders that it is theirs', async () => {
    const joined = { ...ENTERED, code: undefined, madeIt: false };
    await audited(<RoomPanel {...panel({ entered: { ...joined, draftStrengthPercent: 35 } })} />);
    expect(document.body.textContent).toContain(
      'Draft strength is 35 % for every rider, fixed for the race.',
    );
    expect(ROOM_DRAFT_STRENGTH_TEXT.race(35)).toBe(
      'Draft strength is 35 % for every rider, fixed for the race.',
    );
    mounted?.unmount();
    // An instance before #4591 says none: the panel says none.
    await audited(<RoomPanel {...panel({ entered: joined })} />);
    expect(document.body.textContent).not.toContain('Draft strength');
    mounted?.unmount();
    // Drafting off: no strength, whatever the room carries.
    await audited(
      <RoomPanel
        {...panel({ entered: { ...joined, drafting: false, draftStrengthPercent: 35 } })}
      />,
    );
    expect(document.body.textContent).not.toContain('Draft strength');
    mounted?.unmount();
    // A group ride, as an instance since #4591 answers a join to one: at 100 %.
    await audited(
      <RoomPanel
        {...panel({ entered: { ...joined, kind: 'group', draftStrengthPercent: 100 } })}
      />,
    );
    // The owner's wording of 2026-12-23 (#4602): it names the slider beside it.
    expect(document.body.textContent).toContain(
      'Each rider sets their own draft strength: here before the ride, and on a tablet or a ' +
        'computer during it too.',
    );
    expect(document.body.textContent).toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
    expect(document.body.textContent).not.toContain('fixed for the race');
    mounted?.unmount();
    await audited(
      <RoomPanel {...panel({ entered: { ...joined, kind: 'group', drafting: false } })} />,
    );
    expect(document.body.textContent).not.toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
  });

  it('shows the race’s strength on its result, before the finish order', async () => {
    const result = (draft: { drafting: boolean; strengthPercent: number } | undefined) =>
      audited(
        <RaceResult
          rooms={{
            ...ROOMS,
            results: () => Promise.resolve({ kind: 'result', rows: ROWS, draft }),
          }}
          roomId="room-1"
          finishers={2}
          ownWatts={210}
        />,
      );
    await result({ drafting: true, strengthPercent: 35 });
    const said = document.querySelector('[data-oyl-race-draft]');
    expect(said?.textContent).toBe('Drafting was on, at 35 % strength for every rider.');
    expect(said?.nextElementSibling?.tagName).toBe('OL');
    mounted?.unmount();
    await result({ drafting: false, strengthPercent: 100 });
    expect(document.querySelector('[data-oyl-race-draft]')?.textContent).toBe('Drafting was off.');
    mounted?.unmount();
    // An instance before #4591 says nothing of it: neither does the result.
    await result(undefined);
    expect(document.querySelector('[data-oyl-race-draft]')).toBeNull();
    expect(document.querySelectorAll('.oyl-race-result__rows li')).toHaveLength(3);
  });

  it('asked for by a rider who left early, the result shows the strength too', async () => {
    await audited(
      <RaceResult
        rooms={{
          ...ROOMS,
          results: () =>
            Promise.resolve({
              kind: 'result',
              rows: ROWS,
              draft: { drafting: true, strengthPercent: 0 },
            }),
        }}
        roomId="room-1"
        finishers={undefined}
        ownWatts={210}
      />,
    );
    await click(document.querySelector('button'));
    await settle();
    expect(document.querySelector('[data-oyl-race-draft]')?.textContent).toBe(
      'Drafting was on, at 0 % strength for every rider.',
    );
  });
});

describe('public rooms on the panel pass the accessibility audit — #788', () => {
  const LISTED = {
    roomId: 'room-pub',
    kind: 'race',
    ridingPosition: 'hoods',
    drafting: false,
    loop: false,
    startsAt: 1_790_001_800,
    lengthMetres: 12_000,
    climbMetres: 180,
  } as const;

  async function pressed(name: string): Promise<void> {
    const button = [...document.querySelectorAll('button')].find(
      (each) => (each.textContent ?? '').trim() === name,
    );
    expect(button, name).toBeDefined();
    await act(async () => {
      button?.click();
      await Promise.resolve();
    });
    await settle();
    await settle();
  }

  const audit = (): void => {
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  };

  it('the listing, each room’s Join named for it, and a refusal', async () => {
    const rooms: RoomsPort = {
      ...ROOMS,
      listPublic: () => Promise.resolve({ kind: 'listed', rooms: [LISTED] }),
    };
    await audited(<RoomPanel {...panel({ rooms })} />);
    await pressed('Show public rooms');
    audit();
    const join = [...document.querySelectorAll('.oyl-rooms__listing button')];
    expect(join).toHaveLength(1);
    expect((join[0]?.textContent ?? '').replace(/\s+/g, ' ')).toMatch(
      /^Join the race starting at /,
    );

    mounted?.unmount();
    await audited(<RoomPanel {...panel({})} />);
    await pressed('Show public rooms');
    audit();
    expect(document.querySelector('[role="status"], [role="alert"]')).not.toBeNull();
  });

  it('a room listed, with its start chosen, and the rider in one they listed', async () => {
    await audited(<RoomPanel {...panel({})} />);
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (each) => each.closest('label')?.textContent?.startsWith('List it as a public room'),
    );
    await act(async () => {
      box?.click();
      await Promise.resolve();
    });
    // The route, and now the start.
    expect(document.querySelectorAll('select')).toHaveLength(2);
    audit();
    mounted?.unmount();
    await audited(
      <RoomPanel
        {...panel({
          entered: {
            ...ENTERED,
            code: undefined,
            listed: { startsAt: 1_790_001_800 },
          },
        })}
      />,
    );
  });
});

describe('a rider’s own draft strength on the room panel, before the ride — #4602, the owner’s ruling of 2026-12-20', () => {
  const own = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('.oyl-rooms__strength input[type="range"]');
  // Joined, on an instance that takes a rider's own strength: since #4591 a
  // join answer names a group ride's, at 100 % (#4716).
  const GROUP: EnteredRoom = {
    ...ENTERED,
    kind: 'group',
    code: undefined,
    madeIt: false,
    draftStrengthPercent: 100,
  };

  it('offers it in a group ride that drafts, as a slider named and described in the HUD slider’s own words', async () => {
    const moved: number[] = [];
    await audited(
      <RoomPanel
        {...panel({
          entered: GROUP,
          draftStrength: 100,
          onDraftStrength: (percent) => {
            moved.push(percent);
          },
        })}
      />,
    );
    const slider = own();
    expect(slider).not.toBeNull();
    // A native range input: the keys and a screen reader work it with no script.
    expect(slider?.type).toBe('range');
    expect(accessibleName(slider!)).toBe(DRAFT_STRENGTH_TEXT.label);
    expect(accessibleName(slider!)).toBe('Draft strength');
    expect(slider?.min).toBe('0');
    expect(slider?.max).toBe('100');
    expect(slider?.step).toBe(String(DRAFT_STRENGTH_STEP));
    expect(slider?.value).toBe('100');
    expect(slider?.getAttribute('aria-valuetext')).toBe('100 %');
    expect(
      document.getElementById(slider?.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe(DRAFT_STRENGTH_TEXT.describes);
    // Before the ride is started from the panel, so a keyboard reaches it first.
    const ride = [...document.querySelectorAll('button')].find(
      (each) => each.textContent === 'Ride in the room',
    );
    expect(ride).toBeDefined();
    expect(slider!.compareDocumentPosition(ride!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    await act(async () => {
      Reflect.set(HTMLInputElement.prototype, 'value', '35', slider);
      slider?.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(moved).toEqual([35]);
  });

  it('stands at the figure it is handed, in the slider’s value, what a screen reader says and the text beside it', async () => {
    await audited(<RoomPanel {...panel({ entered: GROUP, draftStrength: 35 })} />);
    expect(own()?.value).toBe('35');
    expect(own()?.getAttribute('aria-valuetext')).toBe('35 %');
    // Never said by the thumb's place alone (SC 1.4.1): the same figure in text.
    expect(own()?.closest('.oyl-volume-row')?.textContent).toContain('35 %');
  });

  it('is not offered in a race or a lap race, whose strength is the room’s, nor with drafting off', async () => {
    for (const entered of [
      { ...GROUP, kind: 'race' as const, draftStrengthPercent: 35 },
      { ...GROUP, kind: 'race' as const, lapRace: { laps: 3, items: true } },
      { ...GROUP, drafting: false },
    ]) {
      await audited(<RoomPanel {...panel({ entered })} />);
      expect(own(), JSON.stringify([entered.kind, entered.drafting])).toBeNull();
      mounted?.unmount();
      mounted = undefined;
    }
  });
});

describe('no slider, and no sentence naming one, where the instance takes no draft strength — #4716', () => {
  const own = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('.oyl-rooms__strength input[type="range"]');
  const said = (): string => document.body.textContent ?? '';
  /** A group ride that drafts, joined: what the join answer named is all it carries. */
  const JOINED: EnteredRoom = { ...ENTERED, kind: 'group', code: undefined, madeIt: false };
  /** The words of the group sentence that name the slider. */
  const NAMES_THE_SLIDER = 'here before the ride';

  it('draws none for a joined group ride whose instance named no draft strength, and still says the room drafts', async () => {
    await audited(<RoomPanel {...panel({ entered: JOINED })} />);
    expect(own()).toBeNull();
    expect(said()).toContain('You are in a group ride on the room’s route.');
    expect(said()).toContain(ROOM_DRAFTING_TEXT.on);
    // Nothing of a strength at all: not the slider's label, not the sentence.
    expect(said()).not.toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
    expect(said()).not.toContain(NAMES_THE_SLIDER);
    expect(said().toLowerCase()).not.toContain('draft strength');
    // The ride itself is offered as before.
    expect(
      [...document.querySelectorAll('button')].some(
        (each) => each.textContent === 'Ride in the room',
      ),
    ).toBe(true);
  });

  it('goes by the instance’s word for the room’s own maker too, who joined it by the code or from the listing', async () => {
    for (const entered of [
      { ...JOINED, madeIt: true },
      { ...JOINED, madeIt: true, listed: { startsAt: 1_790_001_800 } },
    ]) {
      await audited(<RoomPanel {...panel({ entered })} />);
      expect(own(), JSON.stringify(entered.listed)).toBeNull();
      expect(said(), JSON.stringify(entered.listed)).not.toContain(NAMES_THE_SLIDER);
      mounted?.unmount();
      mounted = undefined;
    }
  });

  it('still draws it for the same room on an instance that names one, whatever the figure', async () => {
    for (const draftStrengthPercent of [100, 35, 0]) {
      await audited(<RoomPanel {...panel({ entered: { ...JOINED, draftStrengthPercent } })} />);
      expect(own(), String(draftStrengthPercent)).not.toBeNull();
      // The slider is the rider's own, from the panel's figure: not the room's.
      expect(own()?.value, String(draftStrengthPercent)).toBe('100');
      expect(said(), String(draftStrengthPercent)).toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
      mounted?.unmount();
      mounted = undefined;
    }
  });

  it('keeps it for a group ride made on this device, which no creation answer tells either way', async () => {
    for (const entered of [
      { ...ENTERED, kind: 'group' as const, madeHere: true },
      {
        ...ENTERED,
        kind: 'group' as const,
        code: undefined,
        madeHere: true,
        listed: { startsAt: 1_790_001_800 },
      },
    ]) {
      await audited(<RoomPanel {...panel({ entered })} />);
      expect(own(), JSON.stringify(entered.listed)).not.toBeNull();
      expect(said(), JSON.stringify(entered.listed)).toContain(ROOM_DRAFT_STRENGTH_TEXT.group);
      mounted?.unmount();
      mounted = undefined;
    }
  });

  it('never says “here before the ride” without the slider beside it, in any room it can be in', async () => {
    expect(ROOM_DRAFT_STRENGTH_TEXT.group).toContain(NAMES_THE_SLIDER);
    const drawn: boolean[] = [];
    for (const kind of ['group', 'race'] as const) {
      for (const drafting of [true, false]) {
        for (const draftStrengthPercent of [undefined, 100, 35]) {
          for (const madeHere of [undefined, true]) {
            for (const lapRace of kind === 'race'
              ? [undefined, { laps: 3, items: true }]
              : [undefined]) {
              const entered: EnteredRoom = {
                ...JOINED,
                kind,
                drafting,
                draftStrengthPercent,
                madeHere,
                lapRace,
              };
              mounted = await mount(<RoomPanel {...panel({ entered })} />);
              await settle();
              const slider = own() !== null;
              expect(said().includes(NAMES_THE_SLIDER), JSON.stringify(entered)).toBe(slider);
              // And only a group ride that drafts is ever offered one.
              if (slider)
                expect([kind, drafting], JSON.stringify(entered)).toEqual(['group', true]);
              drawn.push(slider);
              mounted.unmount();
              mounted = undefined;
            }
          }
        }
      }
    }
    // Both were seen, so neither half of the rule above was held vacuously.
    expect(new Set(drawn)).toEqual(new Set([true, false]));
  });
});
