// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The pre-ride chooser — #940.
 *
 * What jsdom can say about it: the ORDER of the notices and *Ride*, the cards'
 * words through `units/format.ts`, the drawing hidden from assistive
 * technology, the radio group, the ghost for the chosen route, a refused *Ride*
 * that starts nothing — and the module graph, which must reach no renderer and
 * no map (`stage-chooser-imports.test.ts`). Where *Ride* lands on a screen is `browser/pre-ride.browser.spec.ts`
 * §"#940"; the refusals' own wiring through `GameView` is `picker.a11y.test.tsx`.
 */

import { useState, type JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  gradePercent,
  MAX_SIMULATED_GRADE_PERCENT,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import { formatDistance, formatSmallDistance, measurementText } from '../units/format';
import { auditAccessibility, formatViolations } from '../a11y/audit';
import { readAdvancedOpen } from '../design/advanced-preference';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { pressSettingsLink } from '../testing/settings-link';
import { DEFAULT_LAP_RACE_CHOICE } from './lap-race/choice';
import { pacerChoice } from './pacer-choice';
import { DEFAULT_RIDING_POSITION, type RidingPosition } from './rider';
import { RIDE_SKY_CHOICES, type RideSkyChoice } from './ride-sky';
import { circuitRoute } from './route-fixtures-testing';
import {
  DELIVERY_CHOICE_TEXT,
  DELIVERY_COURSE_TEXT,
  DELIVERY_SETUP_TEXT,
  deliveryCourseLine,
  deliveryCoursesText,
  deliveryWeekText,
  type DeliveryCourse,
  LAP_RACE_CHOICE_TEXT,
  LOADOUT_HELP,
  routeFacts,
  RoutePicker,
  steepestClimbPercent,
  TRAINER_HOLDS_AT_THE_CEILING,
  type RidableRoute,
} from './StageChooser';
import { windChoice } from './wind-choice';

function ridable(id: string, name: string, attempts: number, rise: number): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 60; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 50) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(20 + rise * Math.sin((index / 60) * Math.PI)),
    });
  }
  return { id, name, profile: routeProfile(points), attempts };
}

const ROUTES: readonly RidableRoute[] = [
  ridable('a', 'Quarry climb', 0, 40),
  ridable('b', 'Reservoir road', 3, 120),
];

const NOTICES = {
  releaseNotice: 'The trainer did not confirm it let go.',
  trainerPromise: 'Your trainer will follow this route’s hills.',
  trainerNotice: 'A workout is driving your trainer.',
} as const;

interface Options {
  readonly units?: UnitSystem;
  readonly asking?: boolean;
  readonly worldChosen?: boolean;
  readonly notices?: boolean;
  readonly intensity?: string;
  readonly onIntensity?: (value: string) => void;
  readonly onStart?: (route: RidableRoute, ghost: boolean, delivery?: boolean) => Promise<void>;
  /** #1818: the week a Delivery offer carries; absent, no offer is handed over. */
  readonly week?: { readonly day: number; readonly houses: number };
  /** #1818: the switch already on, as a rider's earlier choice leaves it once the world is off. */
  readonly switchedOn?: boolean;
  /** #2579: Delivery's own setup asked for. */
  readonly focus?: 'delivery';
  /** #2579: every argument a press hands `onStart`. */
  readonly onStartWith?: (args: readonly unknown[]) => void;
  readonly onAllOptions?: () => void;
  /** #4008: a Preview control drawn, and why its last press was refused. */
  readonly withPreview?: boolean;
  readonly previewRefused?: string;
}

/** The chooser with its own state, as `GameView` holds it. */
function Chooser(options: Options): JSX.Element {
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [withGhost, setWithGhost] = useState(false);
  const [position, setPosition] = useState<RidingPosition>(DEFAULT_RIDING_POSITION);
  const [withDelivery, setWithDelivery] = useState(options.switchedOn === true);
  const units = options.units ?? 'metric';
  const withPacer = options.intensity !== undefined;
  const intensity = options.intensity ?? '2.5';
  return (
    <main>
      <h1>Trainer game</h1>
      <RoutePicker
        routes={ROUTES}
        picked={picked}
        onPick={setPicked}
        units={units}
        withGhost={withGhost}
        onGhost={setWithGhost}
        withPacer={withPacer}
        onPacer={() => undefined}
        intensity={intensity}
        onIntensity={options.onIntensity ?? (() => undefined)}
        choice={pacerChoice(withPacer, intensity)}
        withWind={false}
        onWind={() => undefined}
        windSpeed=""
        onWindSpeed={() => undefined}
        windFrom="270"
        onWindFrom={() => undefined}
        air={windChoice(false, '', '270', units)}
        windUnit="km/h"
        trainerNotice={options.notices === true ? NOTICES.trainerNotice : undefined}
        trainerPromise={options.notices === true ? NOTICES.trainerPromise : undefined}
        asking={options.asking ?? false}
        releaseNotice={options.notices === true ? NOTICES.releaseNotice : undefined}
        position={position}
        onPosition={setPosition}
        worldChosen={options.worldChosen ?? false}
        delivery={
          options.week === undefined
            ? undefined
            : { chosen: withDelivery, onChoose: setWithDelivery, week: options.week }
        }
        focus={options.focus}
        onAllOptions={options.onAllOptions}
        onPreview={options.withPreview === true ? () => undefined : undefined}
        previewRefused={options.previewRefused}
        onStart={async (route, ghost, pacer, air, riding, riderGhost, delivery, lapRace) => {
          options.onStartWith?.([route, ghost, pacer, air, riding, riderGhost, delivery, lapRace]);
          await options.onStart?.(route, ghost, delivery);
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

async function render(options: Options = {}): Promise<Mounted> {
  mounted = await mount(<Chooser {...options} />);
  await settle();
  return mounted;
}

function rideButton(root: ParentNode): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(root, 'button').filter((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  expect(found, 'exactly one Ride').toHaveLength(1);
  return found[0] as HTMLButtonElement;
}

/** The standing notices above Ride: each box, and the realistic world's line. */
function noticesOf(root: ParentNode): Element[] {
  return queryAll(root, '.oyl-chooser__notices > *');
}

function radios(root: ParentNode): HTMLInputElement[] {
  // The route cards' group. Since #994 the loadout holds a second radio group,
  // the riding position, which is not a route.
  return queryAll<HTMLInputElement>(root, '.oyl-chooser__card input[type="radio"]');
}

describe('#940 — the order of the notices and Ride', () => {
  it('puts every standing notice before Ride, with #503’s promise last (#1011)', async () => {
    const tree = await render({ notices: true, worldChosen: true });
    const ride = rideButton(tree.container);
    const text = tree.container.textContent ?? '';

    const at = (words: string): number => {
      const index = text.indexOf(words);
      expect(index, `"${words}" is on the chooser`).toBeGreaterThanOrEqual(0);
      return index;
    };
    const order = [
      // #5057: ahead of the pacer's and the group's switches, and of every control.
      at(NOTICES.releaseNotice),
      at('Ride against a pacer'),
      at('Realistic world'),
      at(NOTICES.trainerNotice),
      at(NOTICES.trainerPromise),
      at(ride.textContent ?? ''),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));

    // And by the DOM's own reckoning, element against element.
    const notices = noticesOf(tree.container);
    expect(notices).toHaveLength(4);
    for (const notice of notices) {
      expect(
        notice.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${notice.textContent ?? ''} comes before Ride`,
      ).toBeTruthy();
    }
    // The promise is the LAST notice: nothing stands between it and Ride.
    expect(notices.at(-1)?.textContent).toContain(NOTICES.trainerPromise);
  });

  it('says it is asking in the promise’s place, still before Ride, and marks Ride unavailable', async () => {
    const tree = await render({ notices: true, asking: true });
    const text = tree.container.textContent ?? '';
    const asking = text.indexOf('Asking your trainer for control');
    expect(asking).toBeGreaterThanOrEqual(0);
    expect(text).not.toContain(NOTICES.trainerPromise);
    expect(asking).toBeLessThan(text.indexOf('Ride Quarry climb'));
    expect(rideButton(tree.container).getAttribute('aria-disabled')).toBe('true');
  });

  it('puts every notice, then Ride, before the cards — in the flow (#940 reviews, B1 and #503)', async () => {
    const tree = await render({ notices: true, worldChosen: true });
    const cards = tree.container.querySelector('.oyl-chooser__cards');
    const ride = rideButton(tree.container);
    const notices = noticesOf(tree.container);
    expect(notices).toHaveLength(4);
    for (const notice of notices) {
      expect(notice.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(
      ride.compareDocumentPosition(cards as Element) & Node.DOCUMENT_POSITION_FOLLOWING,
      'Ride comes before the cards',
    ).toBeTruthy();
    // Ride's own box holds Ride and nothing else.
    const go = ride.closest('.oyl-chooser__go');
    expect(go?.children).toHaveLength(1);
  });

  it('puts the cards before the loadout', async () => {
    const tree = await render();
    const cards = tree.container.querySelector('.oyl-chooser__cards');
    const loadout = tree.container.querySelector('.oyl-chooser__loadout');
    expect(cards).not.toBeNull();
    expect(loadout).not.toBeNull();
    expect(
      (cards as Element).compareDocumentPosition(loadout as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('#940 — the route cards', () => {
  it('is one radio group, the first route chosen, and Ride names the chosen route', async () => {
    const tree = await render();
    const group = radios(tree.container);
    expect(group).toHaveLength(ROUTES.length);
    expect(new Set(group.map((radio) => radio.name)).size).toBe(1);
    expect(group.map((radio) => radio.checked)).toEqual([true, false]);
    expect(rideButton(tree.container).textContent).toBe('Ride Quarry climb');

    await activateWithKeyboard(group[1] as HTMLInputElement);
    await settle();
    expect(radios(tree.container).map((radio) => radio.checked)).toEqual([false, true]);
    expect(rideButton(tree.container).textContent).toBe('Ride Reservoir road');
  });

  it('starts the CHOSEN route, with the ghost only where there is an attempt', async () => {
    const onStart = vi.fn<(route: RidableRoute, ghost: boolean) => Promise<void>>(() =>
      Promise.resolve(),
    );
    const tree = await render({ onStart });
    await activateWithKeyboard(radios(tree.container)[1] as HTMLInputElement);
    await settle();
    const ghost = queryAll<HTMLInputElement>(tree.container, '.oyl-game__ghost input')[0];
    expect(ghost?.disabled).toBe(false);
    await activateWithKeyboard(ghost as HTMLInputElement);
    await activateWithKeyboard(rideButton(tree.container));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart.mock.calls[0]?.[0].id).toBe('b');
    expect(onStart.mock.calls[0]?.[1]).toBe(true);
  });

  it('does not show a ghost ticked on one route as ticked on a route never ridden (#940 review)', async () => {
    const tree = await render();
    await activateWithKeyboard(radios(tree.container)[1] as HTMLInputElement);
    await settle();
    const ghost = (): HTMLInputElement =>
      queryAll<HTMLInputElement>(tree.container, '.oyl-game__ghost input')[0] as HTMLInputElement;
    await activateWithKeyboard(ghost());
    expect(ghost().checked).toBe(true);
    await activateWithKeyboard(radios(tree.container)[0] as HTMLInputElement);
    await settle();
    expect(ghost().disabled).toBe(true);
    expect(ghost().checked).toBe(false);
  });

  it('offers the ghost disabled, with the reason as its label, on a route never ridden (#93)', async () => {
    const tree = await render();
    const ghost = queryAll<HTMLInputElement>(tree.container, '.oyl-game__ghost input')[0];
    expect(ghost?.disabled).toBe(true);
    expect(ghost?.closest('label')?.textContent).toBe('Race your best — ride it once first');
  });

  for (const units of ['metric', 'imperial'] as const) {
    it(`states each route's distance, climb and steepest gradient in words, in ${units} units`, async () => {
      const tree = await render({ units });
      const cards = queryAll(tree.container, '.oyl-chooser__card');
      expect(cards).toHaveLength(ROUTES.length);
      ROUTES.forEach((route, index) => {
        const card = cards[index] as HTMLElement;
        const distance = measurementText(formatDistance(route.profile.totalDistance, units));
        const climb = measurementText(formatSmallDistance(route.profile.totalAscent, units));
        const facts = card.querySelector('.oyl-chooser__facts');
        expect(facts?.textContent).toBe(
          `${distance} · climb ${climb} · steepest ${String(steepestClimbPercent(route.profile))}%`,
        );
        // The radio is described by the words, so a screen reader hears them.
        const radio = card.querySelector('input[type="radio"]');
        expect(radio?.getAttribute('aria-describedby')).toBe(facts?.id);
        expect(card.querySelector('h3')?.textContent).toBe(route.name);
      });
    });
  }

  it('draws each route’s shape, hidden from assistive technology', async () => {
    const tree = await render();
    const shapes = queryAll(tree.container, '.oyl-chooser__card svg.oyl-chooser__shape');
    expect(shapes).toHaveLength(ROUTES.length);
    for (const shape of shapes) {
      expect(shape.getAttribute('aria-hidden')).toBe('true');
      expect(shape.querySelector('path')).not.toBeNull();
      expect(shape.textContent).toBe('');
    }
  });

  it('audits clean', async () => {
    await render({ notices: true, worldChosen: true });
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});

describe('#940 — a refused Ride (#255)', () => {
  it('stays focusable, names its reason, and starts nothing', async () => {
    const onStart = vi.fn(() => Promise.resolve());
    const tree = await render({ intensity: '70', onStart });
    const ride = rideButton(tree.container);
    expect(ride.disabled).toBe(false);
    expect(ride.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(ride.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toContain('70');
    await activateWithKeyboard(ride);
    expect(onStart).not.toHaveBeenCalled();
  });
});

describe('#994 — game-style controls in the loadout', () => {
  it('draws each on/off as a switch that is still a checkbox', async () => {
    const tree = await render({ intensity: '2.5' });
    // #5057: the pacer's switch is above Ride, and its box is what the loadout holds.
    for (const kind of ['.oyl-game__ghost', '.oyl-chooser__company', '.oyl-game__wind']) {
      const box = tree.container.querySelector<HTMLInputElement>(`${kind} input`);
      expect(box?.type, kind).toBe('checkbox');
      expect(box?.getAttribute('role'), kind).toBe('switch');
    }
  });

  it('offers the riding position as three radios, all on the screen at once', async () => {
    const tree = await render();
    const group = queryAll<HTMLInputElement>(
      tree.container,
      '.oyl-game__position input[type="radio"]',
    );
    expect(group.map((radio) => radio.value)).toEqual(['upright', 'hoods', 'drops']);
    expect(new Set(group.map((radio) => radio.name)).size).toBe(1);
    expect(tree.container.querySelector('.oyl-game__position legend')?.textContent).toBe(
      'How you are riding',
    );
    expect(group.find((radio) => radio.checked)?.value).toBe(DEFAULT_RIDING_POSITION);
    await activateWithKeyboard(group[2] as HTMLInputElement);
    await settle();
    expect(
      queryAll<HTMLInputElement>(tree.container, '.oyl-game__position input:checked')[0]?.value,
    ).toBe('drops');
  });

  it('steps the pacer intensity with − and +, and the box keeps its own name', async () => {
    const typed: string[] = [];
    const tree = await render({ intensity: '2.5', onIntensity: (value) => typed.push(value) });
    const box = tree.container.querySelector<HTMLInputElement>('#oyl-game-pacer-intensity');
    // The buttons are beside the box, not in its label, so the box is named by
    // its words alone and not "… Decrease 2.5 Increase".
    expect(box?.labels?.[0]?.textContent).toBe('Pacer intensity, watts per kilogram');
    const increase = queryAll<HTMLButtonElement>(tree.container, 'button').find(
      (button) => button.getAttribute('aria-label') === 'Increase pacer intensity',
    );
    await activateWithKeyboard(increase as HTMLButtonElement);
    expect(typed).toEqual(['2.6']);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});

describe('#1011 — tiles, the loadout behind an ⓘ, and the realistic world in one line', () => {
  it('reads the steepest CLIMB off the profile the trainer is sent, in whole per cent', () => {
    const [low, high] = ROUTES as [RidableRoute, RidableRoute];
    const climbOf = (route: RidableRoute): number =>
      Math.max(0, ...route.profile.grades.map((grade) => grade as number));
    expect(steepestClimbPercent(low.profile)).toBe(Math.round(climbOf(low)));
    expect(steepestClimbPercent(high.profile)).toBe(Math.round(climbOf(high)));
    // The steeper hill reads steeper, so the number is not a constant.
    expect(steepestClimbPercent(high.profile)).toBeGreaterThan(steepestClimbPercent(low.profile));
    // A route that only falls has no climb, rather than its steepest descent.
    const falling = ridable('c', 'Down', 0, 0);
    const descent = {
      ...falling.profile,
      grades: falling.profile.grades.map((grade) => gradePercent(-Math.abs(grade) - 3)),
    };
    expect(steepestClimbPercent(descent)).toBe(0);
  });

  it('says before the ride when a route is steeper anywhere than the trainer is sent — 2026-12-15', () => {
    const [low] = ROUTES as [RidableRoute, RidableRoute];
    const plain = routeFacts(low.profile, 'metric');
    // Non-vacuity: the fixture is within the ceiling, and says nothing more.
    expect(Math.max(...low.profile.grades.map((grade) => Math.abs(grade)))).toBeLessThanOrEqual(
      MAX_SIMULATED_GRADE_PERCENT,
    );
    expect(plain).not.toContain(TRAINER_HOLDS_AT_THE_CEILING);
    const withGrade = (grade: number) => ({
      ...low.profile,
      grades: low.profile.grades.map((each, index) => (index === 3 ? gradePercent(grade) : each)),
    });
    // A wall up, or one down, past the ceiling: the tile says the trainer holds there.
    for (const grade of [MAX_SIMULATED_GRADE_PERCENT + 1, -MAX_SIMULATED_GRADE_PERCENT - 1]) {
      expect(routeFacts(withGrade(grade), 'metric')).toBe(
        `${plain.replace(/steepest \d+%/, `steepest ${String(steepestClimbPercent(withGrade(grade)))}%`)} · ${TRAINER_HOLDS_AT_THE_CEILING}`,
      );
    }
    // At the ceiling itself, nothing is held back, and nothing is said.
    expect(routeFacts(withGrade(MAX_SIMULATED_GRADE_PERCENT), 'metric')).not.toContain(
      TRAINER_HOLDS_AT_THE_CEILING,
    );
    expect(TRAINER_HOLDS_AT_THE_CEILING).toBe('the trainer holds at 25%');
  });

  it('marks the chosen tile with a tick and a word, hidden from assistive technology', async () => {
    const tree = await render();
    const marks = (): Element[] => queryAll(tree.container, '.oyl-chooser__chosen');
    expect(marks()).toHaveLength(1);
    const card = (index: number): Element =>
      queryAll(tree.container, '.oyl-chooser__card')[index] as Element;
    expect(card(0).contains(marks()[0] as Element)).toBe(true);
    expect(marks()[0]?.textContent).toBe('Chosen');
    expect(marks()[0]?.getAttribute('aria-hidden')).toBe('true');
    await activateWithKeyboard(radios(tree.container)[1] as HTMLInputElement);
    await settle();
    expect(marks()).toHaveLength(1);
    expect(card(1).contains(marks()[0] as Element)).toBe(true);
  });

  it('puts the facts on their own band, after the drawing', async () => {
    const tree = await render();
    for (const card of queryAll(tree.container, '.oyl-chooser__card')) {
      const shape = card.querySelector('svg');
      const facts = card.querySelector('.oyl-chooser__facts');
      expect(card.lastElementChild).toBe(facts);
      expect(
        (shape as Element).compareDocumentPosition(facts as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('puts the loadout’s explanations behind one closed ⓘ, named for the loadout', async () => {
    const tree = await render();
    const loadout = tree.container.querySelector('.oyl-chooser__loadout') as Element;
    const help = loadout.querySelector<HTMLDetailsElement>('details.oyl-chooser__help');
    expect(help?.open).toBe(false);
    expect(help?.querySelector('summary')?.textContent).toBe('Help with your ride');
    expect([...(help?.querySelectorAll('p') ?? [])].map((each) => each.textContent)).toEqual(
      LOADOUT_HELP,
    );
    // Nothing explains itself outside the ⓘ: the position's paragraph moved.
    const outside = [...loadout.querySelectorAll('p')].filter(
      (each) => !(help as Element).contains(each),
    );
    expect(outside.map((each) => each.textContent)).toEqual([]);
    await activateWithKeyboard(help?.querySelector('summary') as HTMLElement);
    expect(help?.open).toBe(true);
  });

  it('shows the realistic world as one line with its link, the fallback one press away', async () => {
    const tree = await render({ worldChosen: true });
    const line = tree.container.querySelector('.oyl-chooser__world');
    expect(line).not.toBeNull();
    expect(line?.classList.contains('oyl-status')).toBe(false);
    const link = line?.querySelector('a');
    expect(link?.textContent).toBe('Change in Settings');
    expect(link?.getAttribute('href')).toBe('#/settings/selected/games-and-world');
    const more = line?.querySelector<HTMLDetailsElement>('details');
    expect(more?.open).toBe(false);
    expect(more?.textContent).toContain('the ride is in the standard world instead');
    // #3642: pressed, it opens the group that holds the world's switch.
    expect(await pressSettingsLink(link ?? undefined)).toBe('Games and world');
  });
});

describe('#1818 — a Delivery round in the loadout', () => {
  const WEEK = { day: 2, houses: 9 } as const;

  function deliverySwitch(root: ParentNode): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(root, 'input[role="switch"]').find((box) =>
      (box.closest('label')?.textContent ?? '').includes(DELIVERY_CHOICE_TEXT.label),
    );
  }

  /** What a screen reader reads after the switch's name: each `aria-describedby` target, in order. */
  function description(box: HTMLInputElement): string {
    return (box.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? `(missing ${id})`)
      .join(' ');
  }

  it('is offered with the realistic world chosen, the week’s day and houses beside it', async () => {
    const tree = await render({ worldChosen: true, week: WEEK });
    const box = deliverySwitch(tree.container);
    expect(box?.type).toBe('checkbox');
    expect(box?.checked).toBe(false);
    // In the loadout, and last in it.
    expect(box?.closest('.oyl-chooser__loadout')).not.toBeNull();
    const loadout = queryAll(tree.container, '.oyl-chooser__loadout > div');
    expect(loadout.at(-1)?.classList.contains('oyl-game__delivery')).toBe(true);
    expect(tree.container.textContent).toContain('Day 2 of 7 · up to 9 houses on the round');
    if (box === undefined) throw new Error('no Delivery switch');
    expect(description(box)).toBe(
      `Day 2 of 7 · up to 9 houses on the round ${DELIVERY_CHOICE_TEXT.hint}`,
    );
  });

  it('is not offered with the standard world, whatever the week (DL6)', async () => {
    const tree = await render({ worldChosen: false, week: WEEK });
    expect(deliverySwitch(tree.container)).toBeUndefined();
    expect(tree.container.querySelector('.oyl-game__delivery')).toBeNull();
    expect(tree.container.textContent).not.toContain('on the round');
  });

  it('says one house in the singular', () => {
    expect(deliveryWeekText({ day: 7, houses: 1 })).toBe('Day 7 of 7 · up to 1 house on the round');
    expect(deliveryWeekText({ day: 1, houses: 8 })).toBe(
      'Day 1 of 7 · up to 8 houses on the round',
    );
  });

  it('starts a ride with a round only once it is switched on', async () => {
    const asked: (boolean | undefined)[] = [];
    const tree = await render({
      worldChosen: true,
      week: WEEK,
      onStart: async (_route, _ghost, delivery) => {
        asked.push(delivery);
        await Promise.resolve();
      },
    });
    await activateWithKeyboard(rideButton(tree.container));
    deliverySwitch(tree.container)?.click();
    await settle();
    expect(deliverySwitch(tree.container)?.checked).toBe(true);
    await activateWithKeyboard(rideButton(tree.container));
    expect(asked).toEqual([false, true]);
  });

  it('asks for no round while the realistic world is not chosen, though the switch was left on (DL6)', async () => {
    const asked: (boolean | undefined)[] = [];
    const tree = await render({
      worldChosen: false,
      week: WEEK,
      switchedOn: true,
      onStart: async (_route, _ghost, delivery) => {
        asked.push(delivery);
        await Promise.resolve();
      },
    });
    await activateWithKeyboard(rideButton(tree.container));
    expect(asked).toEqual([false]);
  });

  it('names no other game in anything it says', async () => {
    const tree = await render({ worldChosen: true, week: WEEK });
    const words = tree.container.querySelector('.oyl-game__delivery')?.textContent ?? '';
    expect(words).not.toMatch(/paper|subscriber|newspaper/i);
  });

  // The audit is `delivery-chooser.a11y.test.tsx`'s, inside `test:a11y`.
});

describe('#2294 — what each route card says it holds for a Delivery round', () => {
  const counted = (houses: number): DeliveryCourse => ({ kind: 'counted', houses });

  it('holds a round with the day’s count, or at least the fewest, and says up to the smaller', () => {
    const eight = { houses: 8 };
    expect(deliveryCourseLine(counted(12), eight)).toEqual({
      text: 'Delivery: up to 8 houses on the round',
      holds: true,
    });
    // A shorter round than the day's, still a round.
    expect(deliveryCourseLine(counted(3), eight)).toEqual({
      text: 'Delivery: up to 3 houses on the round',
      holds: true,
    });
    // A week whose count has fallen below the fewest still rides its whole round.
    expect(deliveryCourseLine(counted(2), { houses: 2 })).toEqual({
      text: 'Delivery: up to 2 houses on the round',
      holds: true,
    });
    expect(deliveryCourseLine(counted(1), { houses: 1 })).toEqual({
      text: 'Delivery: up to 1 house on the round',
      holds: true,
    });
  });

  it('greys a route with too few houses, saying how many and how many a round needs', () => {
    expect(deliveryCourseLine(counted(2), { houses: 8 })).toEqual({
      text: 'No Delivery round on this route: 2 mapped houses in reach, and a round needs 3',
      holds: false,
    });
    expect(deliveryCourseLine(counted(1), { houses: 2 })).toEqual({
      text: 'No Delivery round on this route: 1 mapped house in reach, and a round needs 2',
      holds: false,
    });
    expect(deliveryCourseLine(counted(0), { houses: 1 })).toEqual({
      text: 'No Delivery round on this route: no mapped house is in reach of the road',
      holds: false,
    });
  });

  it('greys a route whose map gave nothing to count, with the reason in words', () => {
    const week = { houses: 8 };
    const reasons: [DeliveryCourse, string][] = [
      [
        { kind: 'unread', state: { kind: 'off', why: 'map-tiles-off' } },
        'map tiles are off in Settings',
      ],
      [
        { kind: 'unread', state: { kind: 'off', why: 'stylised-world' } },
        'the standard world is chosen in Settings',
      ],
      [
        { kind: 'unread', state: { kind: 'off', why: 'no-archive' } },
        'this build has no map archive',
      ],
      [
        { kind: 'unread', state: { kind: 'off', why: 'wrong-schema' } },
        'this build’s map archive is not one this reads',
      ],
      [
        { kind: 'unread', state: { kind: 'unavailable', why: 'offline' } },
        'its map cannot be read while this device is offline',
      ],
      [
        { kind: 'unread', state: { kind: 'unavailable', why: 'outside-coverage' } },
        'there is no map data for it',
      ],
      [
        { kind: 'unread', state: { kind: 'unavailable', why: 'refused' } },
        'its map could not be read',
      ],
      [
        { kind: 'unread', state: { kind: 'unavailable', why: 'partial' } },
        'its map could not be read',
      ],
      [{ kind: 'failed' }, 'its houses could not be counted'],
    ];
    for (const [course, reason] of reasons) {
      expect(deliveryCourseLine(course, week)).toEqual({
        text: `No Delivery round on this route: ${reason}`,
        holds: false,
      });
    }
  });

  it('says a route not yet counted, or still being read, is being counted, and greys nothing', () => {
    const counting = { text: DELIVERY_COURSE_TEXT.counting, holds: undefined };
    expect(deliveryCourseLine(undefined, { houses: 8 })).toEqual(counting);
    expect(
      deliveryCourseLine(
        { kind: 'unread', state: { kind: 'reading', done: 1, of: 4 } },
        { houses: 8 },
      ),
    ).toEqual(counting);
  });

  it('sums the cards up once every one is counted', () => {
    const [a, b] = ROUTES;
    if (a === undefined || b === undefined) throw new Error('the fixture has two routes');
    const week = { houses: 8 };
    expect(deliveryCoursesText([a, b], new Map([[a.id, counted(8)]]), week)).toBe(
      DELIVERY_COURSE_TEXT.allCounting,
    );
    expect(
      deliveryCoursesText(
        [a, b],
        new Map([
          [a.id, counted(8)],
          [b.id, counted(0)],
        ]),
        week,
      ),
    ).toBe('1 of your 2 routes can hold today’s Delivery round.');
    expect(
      deliveryCoursesText(
        [a, b],
        new Map<string, DeliveryCourse>([
          [a.id, { kind: 'failed' }],
          [b.id, counted(0)],
        ]),
        week,
      ),
    ).toBe('None of your routes can hold today’s Delivery round: each card says why.');
    expect(deliveryCoursesText([a], new Map([[a.id, counted(8)]]), week)).toBe(
      'Your route can hold today’s Delivery round.',
    );
  });

  it('names no other game in anything it says', () => {
    expect(Object.values(DELIVERY_COURSE_TEXT).join(' ')).not.toMatch(
      /paper|subscriber|newspaper/i,
    );
  });
});

/**
 * #3647: the riding position, the wind and *Preview without a trainer* behind
 * one remembered *Advanced* row at the end of *Your ride*, and the bot
 * paragraph behind the panel's ⓘ. The chooser here holds the position and the
 * wind as `GameView` does, and every ride is read off what `onStart` — the
 * consumer — is handed, never off the chooser's own state.
 */
describe('#3647 — Advanced in Your ride', () => {
  /** A saved route that is a loop, so the race, the group and the preview are all offered. */
  const OWN_LOOP: RidableRoute = {
    id: 'own-loop',
    name: 'Park loop',
    profile: circuitRoute(60),
    attempts: 1,
  };
  const CIRCUIT: RidableRoute = {
    id: 'circuit:one',
    name: 'Circuit one',
    profile: circuitRoute(40, () => 0),
    attempts: 0,
  };
  type Started = Parameters<Parameters<typeof RoutePicker>[0]['onStart']>;

  interface FullOptions {
    readonly picked?: string;
    readonly withWind?: boolean;
    readonly windSpeed?: string;
    readonly position?: RidingPosition;
    readonly raceOn?: boolean;
    readonly onStart?: (...started: Started) => void;
  }

  function Full(options: FullOptions): JSX.Element {
    const [picked, setPicked] = useState(options.picked);
    const [position, setPosition] = useState<RidingPosition>(
      options.position ?? DEFAULT_RIDING_POSITION,
    );
    const [withWind, setWithWind] = useState(options.withWind ?? false);
    const [windSpeed, setWindSpeed] = useState(options.windSpeed ?? '10');
    const [sky, setSky] = useState<RideSkyChoice>(RIDE_SKY_CHOICES[0]);
    const [raceOn, setRaceOn] = useState(options.raceOn ?? false);
    return (
      <main>
        <h1>Trainer game</h1>
        <RoutePicker
          routes={[OWN_LOOP]}
          picked={picked}
          onPick={setPicked}
          units="metric"
          withGhost={false}
          onGhost={() => undefined}
          withPacer={false}
          onPacer={() => undefined}
          intensity="2.5"
          onIntensity={() => undefined}
          choice={pacerChoice(false, '2.5')}
          draft={{ on: true, onChange: () => undefined, onDevice: true }}
          withWind={withWind}
          onWind={setWithWind}
          windSpeed={windSpeed}
          onWindSpeed={setWindSpeed}
          windFrom="270"
          onWindFrom={() => undefined}
          air={windChoice(withWind, windSpeed, '270', 'metric')}
          windUnit="km/h"
          trainerNotice={undefined}
          trainerPromise={undefined}
          asking={false}
          releaseNotice={undefined}
          position={position}
          onPosition={setPosition}
          worldChosen
          delivery={{ chosen: false, onChoose: () => undefined, week: { day: 1, houses: 5 } }}
          sky={{ chosen: sky, onChoose: setSky }}
          circuits={{ circuits: [CIRCUIT], credit: 'Map data credit' }}
          lapRace={{
            chosen: raceOn,
            onChoose: setRaceOn,
            choice: DEFAULT_LAP_RACE_CHOICE,
            onChoice: () => undefined,
            assisted: false,
          }}
          groupRide={{
            chosen: false,
            onChoose: () => undefined,
            speed: '28.8',
            onSpeed: () => undefined,
            speedUnit: 'km/h',
            bots: 4,
            onBots: () => undefined,
            pull: 30,
            onPull: () => undefined,
            kind: 'no-drop',
            onKind: () => undefined,
            coaching: 'learn',
            onCoaching: () => undefined,
            fade: true,
            onFade: () => undefined,
            loop: true,
            asked: { ride: undefined, problem: undefined },
            unavailable: undefined,
          }}
          onPreview={() => undefined}
          onStart={(...started) => {
            options.onStart?.(...started);
            return Promise.resolve();
          }}
        />
      </main>
    );
  }

  afterEach(() => {
    localStorage.clear();
  });

  async function full(options: FullOptions = {}): Promise<Mounted> {
    mounted = await mount(<Full {...options} />);
    await settle();
    return mounted;
  }

  function advanced(): HTMLDetailsElement {
    const found = document.querySelectorAll<HTMLDetailsElement>('details.oyl-advanced');
    expect(found, 'one Advanced on the chooser').toHaveLength(1);
    return found[0] as HTMLDetailsElement;
  }

  function summaryText(): string {
    return (advanced().querySelector('summary')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  async function toggleAdvanced(): Promise<void> {
    await activateWithKeyboard(advanced().querySelector('summary') as HTMLElement);
    await settle();
  }

  function rideButtonHere(): HTMLButtonElement {
    return queryAll<HTMLButtonElement>(
      document.body,
      '.oyl-chooser__go button',
    )[0] as HTMLButtonElement;
  }

  it('tucks the position, the wind and the preview, and nothing that says what kind of ride this is', async () => {
    await full();
    const loadout = document.querySelector('.oyl-chooser__loadout') as Element;
    expect(advanced().open, 'closed on a new device').toBe(false);
    expect(summaryText()).toBe('Advanced: riding position, wind and a preview with no trainer');
    // Inside the loadout, and its last part.
    expect(loadout.lastElementChild).toBe(advanced());
    for (const tucked of ['.oyl-game__position', '.oyl-game__wind', '.oyl-chooser__preview']) {
      const element = loadout.querySelector(tucked);
      expect(element, tucked).not.toBeNull();
      expect(element?.closest('details.oyl-advanced'), tucked).toBe(advanced());
    }
    for (const shown of [
      '.oyl-game__ghost',
      '.oyl-game__draft',
      '.oyl-game__sky',
      '.oyl-game__delivery',
      '.oyl-game__lap-race',
    ]) {
      const element = loadout.querySelector(shown);
      expect(element, shown).not.toBeNull();
      expect(element?.closest('details'), shown).toBeNull();
    }
    // Light and weather straight before the Delivery switch.
    expect(loadout.querySelector('.oyl-game__sky')?.nextElementSibling?.className).toContain(
      'oyl-game__delivery',
    );
    // h2 → h3 "Your ride" → h4 "Preview without a trainer".
    const previewHeading = advanced().querySelector('.oyl-chooser__preview > :first-child');
    expect(previewHeading?.tagName).toBe('H4');
    expect(previewHeading?.textContent).toBe('Preview without a trainer');
    expect(loadout.querySelector('h3')?.textContent).toBe('Your ride');
    expect(formatViolations(auditAccessibility(document)), 'closed').toBe('');
    await toggleAdvanced();
    expect(advanced().open).toBe(true);
    expect(formatViolations(auditAccessibility(document)), 'open').toBe('');
  });

  it('keeps every sentence about the trainer outside it', async () => {
    await full({ raceOn: true });
    const loadout = document.querySelector('.oyl-chooser__loadout') as Element;
    const help = loadout.querySelector('details.oyl-chooser__help') as Element;
    const aboutTheTrainer = [...loadout.querySelectorAll('p, label, h4, legend')].filter(
      (each) => /trainer/i.test(each.textContent ?? '') && !help.contains(each),
    );
    expect(aboutTheTrainer.length).toBeGreaterThan(2);
    const tucked = aboutTheTrainer.filter((each) => advanced().contains(each));
    // The preview's own heading, beside the control it describes, and nothing else.
    expect(tucked.map((each) => each.textContent)).toEqual(['Preview without a trainer']);
  });

  it('hands the position chosen inside it to the ride started next, closed again', async () => {
    const started: Started[] = [];
    await full({ onStart: (...ride) => started.push(ride) });
    await toggleAdvanced();
    const drops = document.querySelector<HTMLInputElement>('#oyl-position-drops');
    await activateWithKeyboard(drops as HTMLInputElement);
    await settle();
    await toggleAdvanced();
    expect(advanced().open).toBe(false);
    expect(summaryText()).toMatch(/ · 1 changed$/);
    await activateWithKeyboard(rideButtonHere());
    expect(started).toHaveLength(1);
    expect(started[0]?.[4]).toBe('drops');
  });

  it('counts what is not at its default, off what the ride is started with, while closed', async () => {
    const started: Started[] = [];
    await full({ withWind: true, onStart: (...ride) => started.push(ride) });
    expect(advanced().open).toBe(false);
    expect(summaryText()).toBe(
      'Advanced: riding position, wind and a preview with no trainer · 1 changed',
    );
    // A ride started with it closed still has the wind.
    await activateWithKeyboard(rideButtonHere());
    expect(started[0]?.[3]).toBeDefined();
    expect(started[0]?.[4]).toBe(DEFAULT_RIDING_POSITION);
    mounted?.unmount();
    await full({ withWind: true, position: 'drops' });
    expect(advanced().open).toBe(false);
    expect(summaryText()).toMatch(/ · 2 changed$/);
    mounted?.unmount();
    await full();
    expect(summaryText()).not.toContain('changed');
  });

  it('is open on the next visit once opened', async () => {
    await full();
    await toggleAdvanced();
    expect(advanced().open).toBe(true);
    mounted?.unmount();
    await full();
    expect(advanced().open, 'the open state did not survive a remount').toBe(true);
  });

  it('opens over a wind that refuses Ride, says why, and writes nothing', async () => {
    expect(readAdvancedOpen(localStorage, 'pre-ride')).toBe(false);
    await full({ withWind: true, windSpeed: '' });
    expect(advanced().open, 'a refusal hidden in a closed Advanced').toBe(true);
    const problem = advanced().querySelector('.oyl-game__wind [role="alert"]');
    expect(problem?.textContent ?? '').not.toBe('');
    expect(rideButtonHere().getAttribute('aria-disabled')).toBe('true');
    expect(readAdvancedOpen(localStorage, 'pre-ride')).toBe(false);
    // Fixed, it stays open under the rider's hands, and still nothing is written.
    const box = document.querySelector<HTMLInputElement>('.oyl-game__wind input[type="number"]');
    await typeInto(box as HTMLInputElement, '12');
    await settle();
    expect(advanced().querySelector('.oyl-game__wind [role="alert"]')).toBeNull();
    expect(advanced().open).toBe(true);
    expect(readAdvancedOpen(localStorage, 'pre-ride')).toBe(false);
  });

  it('on a circuit, holds the position and the wind and no preview, and the bot paragraph is behind the ⓘ', async () => {
    await full({ picked: CIRCUIT.id });
    expect(summaryText()).toBe('Advanced: riding position and wind');
    expect(document.querySelector('.oyl-chooser__preview')).toBeNull();
    const help = document.querySelector('.oyl-chooser__loadout details.oyl-chooser__help');
    expect([...(help?.querySelectorAll('p') ?? [])].map((each) => each.textContent)).toEqual([
      ...LOADOUT_HELP,
      LAP_RACE_CHOICE_TEXT.tierLive,
    ]);
    const race = document.querySelector('.oyl-game__lap-race');
    expect(race?.textContent).not.toContain(LAP_RACE_CHOICE_TEXT.tierLive);
    // What the four chips mean stays beside them.
    expect(race?.textContent).toContain(LAP_RACE_CHOICE_TEXT.tierHint());
  });

  it('adds the bot paragraph to the ⓘ only while the race’s paces are on the panel', async () => {
    await full();
    const helpParagraphs = (): (string | null)[] =>
      [...document.querySelectorAll('.oyl-chooser__loadout details.oyl-chooser__help p')].map(
        (each) => each.textContent,
      );
    expect(helpParagraphs()).toEqual(LOADOUT_HELP);
    const raceSwitch = queryAll<HTMLInputElement>(
      document.body,
      '.oyl-game__lap-race input[role="switch"]',
    )[0];
    await activateWithKeyboard(raceSwitch as HTMLInputElement);
    await settle();
    expect(helpParagraphs()).toEqual([...LOADOUT_HELP, LAP_RACE_CHOICE_TEXT.tierLive]);
  });
});

describe('#2579 — Delivery’s own setup', () => {
  const WEEK = { day: 2, houses: 9 };

  it('keeps every standing notice before Ride, #503’s promise last, and draws no route card or loadout', async () => {
    const tree = await render({ notices: true, worldChosen: true, week: WEEK, focus: 'delivery' });
    const ride = rideButton(tree.container);
    const notices = noticesOf(tree.container);
    expect(notices.length).toBeGreaterThan(1);
    for (const notice of notices) {
      expect(notice.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
    expect(notices.at(-1)?.textContent).toContain(NOTICES.trainerPromise);
    expect(radios(tree.container)).toHaveLength(0);
    expect(queryAll(tree.container, 'input[role="switch"]')).toHaveLength(0);
    const setup = tree.container.querySelector('[data-setup="delivery"]');
    expect(setup?.textContent).toContain('Day 2 of 7 · up to 9 houses on the round');
    expect(ride.textContent).toBe(`Ride ${ROUTES[0]?.name ?? ''}`);
  });

  it('rides the chosen course with a round and nothing else, a pacer asked for on the whole setup left out', async () => {
    const pressed: (readonly unknown[])[] = [];
    const tree = await render({
      worldChosen: true,
      week: WEEK,
      focus: 'delivery',
      intensity: '3.0',
      onStartWith: (args) => pressed.push(args),
    });
    await activateWithKeyboard(rideButton(tree.container));
    expect(pressed).toHaveLength(1);
    const [route, ghost, pacer, air, riding, riderGhost, delivery, lapRace] = pressed[0] ?? [];
    expect(route).toBe(ROUTES[0]);
    expect([ghost, pacer, air, riderGhost, delivery, lapRace]).toEqual([
      false,
      undefined,
      undefined,
      false,
      true,
      undefined,
    ]);
    expect(riding).toBe(DEFAULT_RIDING_POSITION);
  });

  it('says Ride is unavailable while the trainer is asked for control, as the whole setup does (#509)', async () => {
    // The press itself is refused by `GameView` §`startingRef`, for both setups.
    const asking = await render({ worldChosen: true, week: WEEK, focus: 'delivery', asking: true });
    expect(rideButton(asking.container).getAttribute('aria-disabled')).toBe('true');
    asking.unmount();
    const idle = await render({ worldChosen: true, week: WEEK, focus: 'delivery' });
    expect(rideButton(idle.container).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('hands the rider the whole setup at All ride options', async () => {
    let asked = 0;
    const tree = await render({
      worldChosen: true,
      week: WEEK,
      focus: 'delivery',
      onAllOptions: () => {
        asked += 1;
      },
    });
    const all = queryAll<HTMLButtonElement>(tree.container, 'button').find(
      (button) => button.textContent === DELIVERY_SETUP_TEXT.allOptions,
    );
    await activateWithKeyboard(all as HTMLButtonElement);
    expect(asked).toBe(1);
  });

  it('says why a Preview was refused beside its button, as the whole setup does (#4008)', async () => {
    const said = 'The preview did not start. Try again, or ride this route with your trainer.';
    const tree = await render({
      worldChosen: true,
      week: WEEK,
      focus: 'delivery',
      withPreview: true,
      previewRefused: said,
    });
    const setup = tree.container.querySelector('[data-setup="delivery"]');
    const alert = setup?.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(said);
    const describedBy = queryAll<HTMLElement>(setup ?? tree.container, '[aria-describedby]')
      .map((each) => each.getAttribute('aria-describedby') ?? '')
      .join(' ');
    expect(describedBy).toContain(alert?.id ?? 'no alert');
  });

  it('is the whole setup where no round is offered on the course: the standard world, a saved route', async () => {
    const tree = await render({ worldChosen: false, week: WEEK, focus: 'delivery' });
    expect(tree.container.querySelector('[data-setup="delivery"]')).toBeNull();
    expect(radios(tree.container).length).toBeGreaterThan(0);
  });
});
