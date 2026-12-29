// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Where the chooser offers a group ride, and what its *Ride* hands on —
 * #3303, ADR 0101 D-1: on a route of the rider's own, and never on the open
 * world, a built-in level or a built-in circuit, whose loadouts are their
 * own. The real `RoutePicker`, with the state `GameView` holds for it.
 */

import { type JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { chooseOption, mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { DEFAULT_LAP_RACE_CHOICE } from '../lap-race/choice';
import { OPEN_WORLD_ROUTE_ID } from '../open-world/route-id';
import { pacerChoice } from '../pacer-choice';
import { DEFAULT_RIDING_POSITION } from '../rider';
import { circuitRoute, northRoute } from '../route-fixtures-testing';
import { COMPANY_TEXT, RoutePicker, type GroupRideOffer, type RidableRoute } from '../StageChooser';
import { windChoice } from '../wind-choice';

import type { GroupRideKind } from '@onyourleft/domain';

import { GROUP_RIDE_AVERAGE_TEXT, type GroupRideAsked } from './choice';

const OWN: RidableRoute = {
  id: 'a',
  name: 'Level road',
  profile: northRoute(2_000, () => 0),
  attempts: 0,
};
const OPEN: RidableRoute = { ...OWN, id: OPEN_WORLD_ROUTE_ID, name: 'Open world' };
const LEVEL: RidableRoute = { ...OWN, id: 'level:one', name: 'Level one' };
const CIRCUIT: RidableRoute = {
  id: 'circuit:one',
  name: 'Circuit one',
  profile: circuitRoute(40, () => 0),
  attempts: 0,
};

const ASKED: GroupRideAsked = { ride: { targetSpeed: 8, bots: 4 }, problem: undefined };

/** The kinds `onKind` was handed, by the newest chooser (#3420). */
let kindsChosen: GroupRideKind[] = [];

function offer(
  asked: GroupRideAsked = ASKED,
  kind: GroupRideKind = 'no-drop',
  loop = false,
): GroupRideOffer {
  return {
    chosen: true,
    onChoose: () => undefined,
    speed: '28.8',
    onSpeed: () => undefined,
    speedUnit: 'km/h',
    bots: 4,
    onBots: () => undefined,
    pull: 30,
    onPull: () => undefined,
    kind,
    onKind: (chosen) => {
      kindsChosen.push(chosen);
    },
    coaching: 'learn',
    onCoaching: () => undefined,
    fade: true,
    onFade: () => undefined,
    loop,
    asked,
    unavailable: undefined,
  };
}

type Started = Parameters<Parameters<typeof RoutePicker>[0]['onStart']>;

function Chooser(props: {
  readonly picked: string;
  readonly asked?: GroupRideAsked;
  readonly kind?: GroupRideKind;
  readonly loop?: boolean;
  readonly onStart: (...started: Started) => void;
}): JSX.Element {
  return (
    <main>
      <h1>Trainer game</h1>
      <RoutePicker
        routes={[OPEN, LEVEL, OWN]}
        picked={props.picked}
        onPick={() => undefined}
        units="metric"
        withGhost={false}
        onGhost={() => undefined}
        withPacer={false}
        onPacer={() => undefined}
        intensity="2.5"
        onIntensity={() => undefined}
        choice={pacerChoice(false, '2.5')}
        withWind={false}
        onWind={() => undefined}
        windSpeed=""
        onWindSpeed={() => undefined}
        windFrom="270"
        onWindFrom={() => undefined}
        air={windChoice(false, '', '270', 'metric')}
        windUnit="km/h"
        trainerNotice={undefined}
        trainerPromise={undefined}
        asking={false}
        releaseNotice={undefined}
        position={DEFAULT_RIDING_POSITION}
        onPosition={() => undefined}
        worldChosen={false}
        delivery={undefined}
        level={{ routeId: LEVEL.id, credit: 'Map data credit', houses: 3, noDelivery: 0 }}
        circuits={{ circuits: [CIRCUIT], credit: 'Map data credit' }}
        lapRace={{
          chosen: false,
          onChoose: () => undefined,
          choice: DEFAULT_LAP_RACE_CHOICE,
          onChoice: () => undefined,
          assisted: false,
        }}
        groupRide={offer(props.asked, props.kind, props.loop)}
        onStart={(...started) => {
          props.onStart(...started);
          return Promise.resolve();
        }}
      />
    </main>
  );
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function chooser(
  picked: string,
  asked?: GroupRideAsked,
  kind?: GroupRideKind,
  loop?: boolean,
): Promise<{ readonly started: Started[]; readonly root: ParentNode }> {
  const started: Started[] = [];
  kindsChosen = [];
  const onStart = vi.fn((...each: Started) => {
    started.push(each);
  });
  mounted = await mount(
    <Chooser
      picked={picked}
      onStart={onStart}
      {...(asked === undefined ? {} : { asked })}
      {...(kind === undefined ? {} : { kind })}
      {...(loop === undefined ? {} : { loop })}
    />,
  );
  await settle();
  return { started, root: mounted.container };
}

const groupSwitch = (root: ParentNode): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(root, 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
  );

async function pressRide(root: ParentNode): Promise<void> {
  const ride = queryAll<HTMLButtonElement>(root, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  expect(ride).toBeDefined();
  ride?.click();
  await settle();
}

/** The group *Ride* handed on: `onStart`'s ninth argument. */
const groupOf = (started: Started | undefined): Started[8] => started?.[8];

describe('where the chooser offers a group ride — #3303', () => {
  it('offers it on a route of the rider’s own, and Ride hands on the group asked for', async () => {
    const { started, root } = await chooser(OWN.id);
    expect(groupSwitch(root)?.checked).toBe(true);
    await pressRide(root);
    expect(started).toHaveLength(1);
    expect(started[0]?.[0].id).toBe(OWN.id);
    expect(groupOf(started[0])).toStrictEqual({ targetSpeed: 8, bots: 4 });
  });

  it('hands on none while the setup makes none, and blocks Ride while it is refused', async () => {
    const none = await chooser(OWN.id, { ride: undefined, problem: undefined });
    await pressRide(none.root);
    expect(none.started).toHaveLength(1);
    expect(groupOf(none.started[0])).toBeUndefined();
    mounted?.unmount();

    const refused = await chooser(OWN.id, { ride: undefined, problem: 'The group cannot.' });
    await pressRide(refused.root);
    expect(refused.started).toHaveLength(0);
  });

  for (const [name, route, why] of [
    ['the open world', OPEN, COMPANY_TEXT.missing['open-world']],
    ['a built-in level', LEVEL, COMPANY_TEXT.missing.level],
    ['a built-in circuit', CIRCUIT, COMPANY_TEXT.missing.circuit],
  ] as const) {
    it(`offers none on ${name}, and its Ride hands on none and is not blocked by one`, async () => {
      // Even a refused setup, left over from another card, cannot block this one.
      const { started, root } = await chooser(route.id, {
        ride: { targetSpeed: 8, bots: 4 },
        problem: 'The group cannot.',
      });
      expect(groupSwitch(root)).toBeUndefined();
      expect(root.textContent).not.toContain('The group cannot.');
      // #5057: and says so, and why, where its switch would be.
      const company = (root as Element).querySelector('.oyl-chooser__company');
      // In the live region, which is there on every card, so choosing this one says it.
      expect(company?.querySelector('[role="status"]')?.textContent).toBe(why);
      // The pacer is still offered on a level, and on neither of the others.
      expect(company?.textContent?.includes('Ride against a pacer')).toBe(route === LEVEL);
      await pressRide(root);
      expect(started).toHaveLength(1);
      expect(started[0]?.[0].id).toBe(route.id);
      expect(groupOf(started[0])).toBeUndefined();
    });
  }
});

describe('the kind of group ride — #3420', () => {
  const kindSelect = (root: ParentNode): HTMLSelectElement | undefined => {
    const label = queryAll<HTMLLabelElement>(root, 'label').find(
      (each) => each.textContent === 'Kind of group ride',
    );
    return (document.getElementById(label?.htmlFor ?? '') as HTMLSelectElement | null) ?? undefined;
  };

  it('offers no-drop and drop, beside the speed and the size, and hands the one chosen on', async () => {
    const { root } = await chooser(OWN.id);
    const select = kindSelect(root);
    expect(select?.value).toBe('no-drop');
    expect(queryAll<HTMLOptionElement>(select ?? root, 'option').map((each) => each.value)).toEqual(
      ['no-drop', 'drop', 'soft-drop'],
    );
    await chooseOption(select as HTMLSelectElement, 'drop');
    expect(kindsChosen).toEqual(['drop']);
  });

  it('describes the switch by the kind chosen: the group waits, or it rides on', async () => {
    const noDrop = await chooser(OWN.id);
    expect(noDrop.root.textContent).toContain('Nobody is left behind');
    mounted?.unmount();
    const drop = await chooser(OWN.id, ASKED, 'drop');
    expect(kindSelect(drop.root)?.value).toBe('drop');
    expect(drop.root.textContent).not.toContain('Nobody is left behind');
    expect(drop.root.textContent).toContain('rides on without you');
    mounted?.unmount();
    // #3421: a soft drop waits on the flat and over the top, and not up a climb.
    const soft = await chooser(OWN.id, ASKED, 'soft-drop');
    expect(kindSelect(soft.root)?.value).toBe('soft-drop');
    expect(soft.root.textContent).toContain('rides its own pace up a climb');
  });
});

describe('what the chooser says the average is — #3447, ADR 0101’s What this costs', () => {
  /** The speed box, and what its `aria-describedby` reads out. */
  function speedBox(root: ParentNode): {
    readonly box: HTMLInputElement | undefined;
    readonly described: string;
  } {
    const box = queryAll<HTMLInputElement>(root, 'input[type="number"]').find(
      (input) => input.closest('.oyl-game__group-ride') !== null,
    );
    const described = (box?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent ?? `(no ${id})`)
      .join(' ');
    return { box, described };
  }

  it('says on a route that the number is the whole route’s average, ridden faster on the flat and slower on climbs', async () => {
    const { root } = await chooser(OWN.id);
    const { box, described } = speedBox(root);
    expect(box).toBeDefined();
    expect(root.textContent).toContain(GROUP_RIDE_AVERAGE_TEXT.route);
    expect(root.textContent).not.toContain(GROUP_RIDE_AVERAGE_TEXT.loop);
    // It travels with the box the number is typed in.
    expect(described).toBe(GROUP_RIDE_AVERAGE_TEXT.route);
  });

  it('says on a loop that it is each lap’s average (the amendment of 2026-11-28)', async () => {
    const { root } = await chooser(OWN.id, undefined, undefined, true);
    expect(root.textContent).toContain(GROUP_RIDE_AVERAGE_TEXT.loop);
    expect(root.textContent).not.toContain(GROUP_RIDE_AVERAGE_TEXT.route);
    expect(speedBox(root).described).toBe(GROUP_RIDE_AVERAGE_TEXT.loop);
  });

  it('keeps the sentence beside a refusal: the box is described by both', async () => {
    const { root } = await chooser(OWN.id, { ride: undefined, problem: 'The group cannot.' });
    expect(speedBox(root).described).toBe(`${GROUP_RIDE_AVERAGE_TEXT.route} The group cannot.`);
  });

  it('is one plain sentence each, with no number and no place', () => {
    for (const sentence of Object.values(GROUP_RIDE_AVERAGE_TEXT)) {
      expect(sentence, sentence).not.toMatch(/\d/);
      expect(sentence.split(/[.!?]/).filter((part) => part.trim() !== '')).toHaveLength(1);
      expect(sentence, sentence).toMatch(/faster on the flat and downhill/);
      expect(sentence, sentence).toMatch(/slower on climbs/);
      expect(sentence, sentence).not.toMatch(
        /\b(?:road|street|avenue|lane|hill|park|bridge|town|city|village|near)\b/i,
      );
    }
    expect(GROUP_RIDE_AVERAGE_TEXT.route).toMatch(/whole route/);
    expect(GROUP_RIDE_AVERAGE_TEXT.loop).toMatch(/each lap/);
  });
});
