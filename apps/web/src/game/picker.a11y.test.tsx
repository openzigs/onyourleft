// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The route picker, audited — including the pacer controls #237 added to it.
 *
 * ⚠️ **This file exists because the route-level audit cannot reach these
 * controls.** `routes.a11y.test.tsx` renders every entry in `shell/routes.ts`,
 * and it renders the game screen with **no port**, so `listRoutes` never
 * resolves to anything and the screen shows the empty picker — the two links
 * #232 put there, and nothing else. Every control on this screen — the ghost
 * checkbox, the new pacer checkbox, the intensity box and the ride buttons — is
 * therefore outside the gate that looks exactly like the gate that covers them.
 * Adding controls to a screen the a11y suite renders is not the same as adding
 * controls the a11y suite audits, and this is the difference.
 *
 * Named `*.a11y.test.tsx` so `test:a11y` selects it, and so
 * `scripts/check-a11y-suite.mjs` would catch it if it ever stopped being
 * selected.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import { PACER_SETTINGS_TEXT } from './StageChooser';
import type { CorridorState } from './world-data/corridor';
import {
  auditAccessibility,
  formatViolations,
  keyboardReachableElements,
  tabbableElements,
} from '../a11y/audit';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

function ridableRoute(id: string, name: string, attempts: number): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 40; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index * 0.3),
    });
  }
  return { id, name, profile: routeProfile(points), attempts };
}

const PORT: GamePort = {
  listRoutes: () =>
    Promise.resolve([ridableRoute('a', 'Quarry climb', 0), ridableRoute('b', 'Reservoir road', 4)]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(0), live: false, paired: false },
    cadence: { value: undefined, live: false, paired: false },
    heartRate: { value: undefined, live: false, paired: false },
  }),
};

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  // #3647: *Advanced* remembers being opened on this device.
  localStorage.clear();
});

/**
 * The picker inside the landmark it actually lives in.
 *
 * The same argument `HudPanel.a11y.test.tsx` makes: `auditAccessibility` walks
 * the whole document, and mounting a screen bare would report a missing landmark
 * the shipping shell supplies — a false failure that trains the next person to
 * loosen the audit.
 */
async function mountPicker(): Promise<Mounted> {
  const tree = await mount(
    <main>
      <h1>Trainer game</h1>
      <GameView port={PORT} />
    </main>,
  );
  await settle();
  return tree;
}

describe('the route picker', () => {
  it('is clean under every accessibility rule', async () => {
    mounted = await mountPicker();

    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('names every one of its controls, the pacer and wind ones included', async () => {
    mounted = await mountPicker();

    // Every control the rule above audits is present — if one disappeared the
    // rule would have nothing to audit and would pass. One number box: the
    // power of PR #2113's *Preview without a trainer*. #326's wind speed and
    // direction are on the screen only while a wind is asked for (#2330), so
    // the wind block below audits them; the pacer's intensity shows only with
    // the pacer on since #2338, and the test below audits it there.
    expect(queryAll<HTMLInputElement>(mounted.container, 'input[type="number"]')).toHaveLength(1);
    // The pacer's switch by its own words: since #2967 the Draft switch beside
    // it names the pacer too.
    for (const words of ['Ride against a pacer', 'wind']) {
      expect(
        queryAll<HTMLInputElement>(mounted.container, 'input[type="checkbox"]').filter((input) =>
          (input.labels?.[0]?.textContent ?? '').includes(words),
        ),
      ).toHaveLength(1);
    }
  });

  it('puts every control in the tab order, so none of them needs a pointer', async () => {
    mounted = await mountPicker();

    // ⚠️ REACHABLE rather than a tab stop since #940: the routes are a radio
    // group, which is ONE tab stop with the others an arrow key away (#698's
    // model, `a11y/audit.ts` §`keyboardReachableElements`). Every control is
    // still asked for, and a group with no stop still fails.
    const controls = (): Element[] =>
      queryAll(mounted?.container ?? document.body, 'input, button').filter(
        (element) => !(element as HTMLInputElement | HTMLButtonElement).disabled,
      );
    expect(controls().length).toBeGreaterThan(0);
    // #3647: closed, *Advanced* holds its controls back from the keyboard, as
    // it does from the eye, and everything outside it is reachable.
    const advanced = document.querySelector<HTMLDetailsElement>('details.oyl-advanced');
    expect(advanced?.open).toBe(false);
    const inside = (element: Element): boolean =>
      advanced?.querySelector('.oyl-advanced__panel')?.contains(element) === true;
    let reachable = keyboardReachableElements(document);
    for (const control of controls()) {
      expect(reachable.includes(control as HTMLElement), control.outerHTML).toBe(!inside(control));
    }
    // Opened, every control is.
    await activateWithKeyboard(advanced?.querySelector('summary') as HTMLElement);
    expect(advanced?.open).toBe(true);
    reachable = keyboardReachableElements(document);
    for (const control of controls()) {
      expect(reachable).toContain(control);
    }
  });
});

describe('the pacer refusal reaches the rider it stops (#255)', () => {
  /**
   * Puts the picker into the state a slipped decimal point produces: a pacer
   * asked for, at an intensity `botPacerPlan` refuses.
   *
   * ⚠️ Driven through the controls rather than by rendering a refused picker
   * directly. The association being asserted is between elements that appear
   * and disappear together, and the failure mode is a **dangling**
   * `aria-describedby` — which only shows up when the state is arrived at the
   * way a rider arrives at it.
   */
  async function refused(): Promise<Mounted> {
    const tree = await mountPicker();
    const box = queryAll<HTMLInputElement>(tree.container, 'input[type="checkbox"]').find((input) =>
      (input.closest('label')?.textContent ?? '').includes('pacer'),
    );
    expect(box).toBeDefined();
    await activateWithKeyboard(box as HTMLInputElement);
    const intensity = queryAll<HTMLInputElement>(tree.container, 'input[type="number"]')[0];
    expect(intensity).toBeDefined();
    await typeInto(intensity as HTMLInputElement, '70');
    await settle();
    return tree;
  }

  function rideButtons(root: ParentNode): HTMLButtonElement[] {
    return queryAll<HTMLButtonElement>(root, 'button').filter((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
  }

  function describedText(element: Element): string {
    const ids = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    expect(ids.length).toBeGreaterThan(0);
    return ids
      .map((id) => {
        const target = document.getElementById(id);
        // ⚠️ A dangling reference is the failure this whole association can
        // have and still look correct in the markup, so it is named rather
        // than allowed to surface as `null.textContent`.
        expect(
          target,
          `aria-describedby names #${id}, which is not in the document`,
        ).not.toBeNull();
        return target?.textContent ?? '';
      })
      .join(' ');
  }

  it('describes the intensity box with the reason, and marks it invalid', async () => {
    mounted = await refused();

    const intensity = queryAll<HTMLInputElement>(mounted.container, 'input[type="number"]')[0];
    expect(intensity?.getAttribute('aria-invalid')).toBe('true');
    // The rule's own message, reached through the reference rather than found
    // by reading the page — which is what a screen reader does with it.
    expect(describedText(intensity as HTMLInputElement)).toContain('70');
  });

  /** The pacer's switch, pressed, so the intensity box is on the screen (#2338). */
  async function pacerOn(): Promise<Mounted> {
    const tree = await mountPicker();
    const box = queryAll<HTMLInputElement>(tree.container, 'input[type="checkbox"]').find((input) =>
      (input.closest('label')?.textContent ?? '').includes('pacer'),
    );
    expect(box).toBeDefined();
    await activateWithKeyboard(box as HTMLInputElement);
    await settle();
    return tree;
  }

  /** The intensity box, found by its label rather than by its position. */
  function intensityBox(root: ParentNode): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(root, 'input[type="number"]').find((input) =>
      (input.labels?.[0]?.textContent ?? '').includes('Pacer intensity'),
    );
  }

  it('says nothing about validity while the number is one the rule accepts', async () => {
    // ⚠️ With the pacer on: since #2338 the box is not rendered with it off,
    // and an absent box would read `null` for both attributes and pass.
    mounted = await pacerOn();

    const intensity = intensityBox(mounted.container);
    expect(intensity).toBeDefined();
    expect(intensity?.getAttribute('aria-invalid')).toBeNull();
    // #5057: only what number to start at, and no refusal.
    const described = intensity?.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(described)?.textContent).toBe(PACER_SETTINGS_TEXT.hint);
  });

  it('with the pacer on, the intensity box is reachable and the tree audits clean (#2338)', async () => {
    // The picker's own audit runs with the pacer off, so it no longer sees
    // this box; this one does.
    mounted = await pacerOn();

    const intensity = intensityBox(mounted.container);
    expect(intensity).toBeDefined();
    expect(keyboardReachableElements(document)).toContain(intensity);
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('leaves every blocked ride control in the tab order, not behind it', async () => {
    // ⚠️ The defect in #255's own words: `disabled` *"removes every ride button
    // from the tab order"*, so a rider who slips a decimal point tabs from the
    // intensity box straight past all the ride controls to whatever follows,
    // with the explanation left behind them.
    mounted = await refused();

    const reachable = tabbableElements(document);
    const buttons = rideButtons(mounted.container);
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(reachable).toContain(button);
    }
  });

  it('tells the control that is blocked why it is blocked, not only the field', async () => {
    mounted = await refused();

    for (const button of rideButtons(mounted.container)) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(describedText(button)).toContain('70');
    }
  });

  it('still refuses to start the ride when the blocked control is activated', async () => {
    // `aria-disabled` is a promise to a screen reader and nothing at all to a
    // click, so the guard in the handler is the half that actually refuses.
    // Without it this change would trade an accessibility defect for a rider
    // being paced by a bot the rule rejected.
    mounted = await refused();

    const button = rideButtons(mounted.container)[0];
    expect(button).toBeDefined();
    await activateWithKeyboard(button as HTMLButtonElement);

    // Still on the picker: the ride screen has a canvas and this does not.
    expect(mounted.container.querySelector('canvas')).toBeNull();
    expect(rideButtons(mounted.container).length).toBeGreaterThan(0);
  });

  it('audits clean while refusing, which is a different tree', async () => {
    mounted = await refused();

    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});

describe('the wind refusal reaches the rider it stops (#326)', () => {
  /**
   * Puts the picker into the state an empty wind-speed box produces: a wind
   * asked for, and no number to make one from.
   *
   * Driven through the controls for `refused`'s reason — the association being
   * asserted is between elements that appear and disappear together, and the
   * failure mode is a dangling `aria-describedby`.
   */
  async function windRefused(): Promise<Mounted> {
    const tree = await mountPicker();
    const box = queryAll<HTMLInputElement>(tree.container, 'input[type="checkbox"]').find((input) =>
      (input.closest('label')?.textContent ?? '').includes('wind'),
    );
    expect(box).toBeDefined();
    await activateWithKeyboard(box as HTMLInputElement);
    await settle();
    return tree;
  }

  /** A number box, found by the words beside it rather than by its position. */
  function boxLabelled(root: ParentNode, words: string): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(root, 'input[type="number"]').find((input) =>
      (input.labels?.[0]?.textContent ?? '').includes(words),
    );
  }

  /** What a box says about its own validity, as the two attributes together. */
  function validity(
    root: ParentNode,
    words: string,
  ): { invalid: string | null; describes: string } {
    const box = boxLabelled(root, words);
    expect(box, words).toBeDefined();
    const id = box?.getAttribute('aria-describedby') ?? '';
    return {
      invalid: box?.getAttribute('aria-invalid') ?? null,
      describes: id === '' ? '' : (document.getElementById(id)?.textContent ?? ''),
    };
  }

  it('marks the box the refusal is ABOUT, and leaves the other one alone', async () => {
    mounted = await windRefused();

    // The speed box is the empty one, so it is the one that is wrong.
    expect(validity(mounted.container, 'Wind speed').invalid).toBe('true');
    expect(validity(mounted.container, 'Wind speed').describes).toMatch(/wind speed/);
    // ⚠️ And the direction box, which holds a perfectly good bearing, says
    // nothing about its own validity. Marking it too — #255's single-box
    // pattern applied to two boxes — points a screen reader at a sentence
    // about a different control, which is what WCAG 2.2 SC 3.3.1 asks a page
    // not to do.
    expect(validity(mounted.container, 'Wind direction').invalid).toBeNull();
    expect(validity(mounted.container, 'Wind direction').describes).toBe('');
  });

  it('moves the mark to the direction box when that is the box that is wrong', async () => {
    // The other way round, so neither assertion above can be passing because
    // the mark is simply pinned to the first box on the screen.
    mounted = await windRefused();
    const speed = boxLabelled(mounted.container, 'Wind speed');
    const direction = boxLabelled(mounted.container, 'Wind direction');
    expect(speed).toBeDefined();
    expect(direction).toBeDefined();
    await typeInto(speed as HTMLInputElement, '12');
    await typeInto(direction as HTMLInputElement, '3600');
    await settle();

    expect(validity(mounted.container, 'Wind direction').invalid).toBe('true');
    expect(validity(mounted.container, 'Wind direction').describes).toMatch(/wind direction/);
    expect(validity(mounted.container, 'Wind speed').invalid).toBeNull();
  });

  it('says nothing about validity while the rider has not asked for a wind', async () => {
    mounted = await mountPicker();

    // #2330: with no wind asked for there is no speed box to mark at all, and
    // no refusal for anything on the screen to point at.
    expect(boxLabelled(mounted.container, 'Wind speed')).toBeUndefined();
    expect(document.getElementById('oyl-game-wind-problem')).toBeNull();
  });

  it('blocks every ride control and tells it why, without taking its tab stop', async () => {
    mounted = await windRefused();

    const reachable = tabbableElements(document);
    const buttons = queryAll<HTMLButtonElement>(mounted.container, 'button').filter((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(reachable).toContain(button);
      const ids = (button.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      expect(ids).toHaveLength(1);
      expect(document.getElementById(ids[0] ?? '')?.textContent ?? '').toMatch(/wind speed/);
    }
  });

  it('still refuses to start the ride when the blocked control is activated', async () => {
    mounted = await windRefused();

    const button = queryAll<HTMLButtonElement>(mounted.container, 'button').find((candidate) =>
      (candidate.textContent ?? '').startsWith('Ride '),
    );
    expect(button).toBeDefined();
    await activateWithKeyboard(button as HTMLButtonElement);

    // Still on the picker: the ride screen has a canvas and this does not.
    expect(mounted.container.querySelector('canvas')).toBeNull();
  });

  it('audits clean while refusing, which is a different tree again', async () => {
    mounted = await windRefused();

    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('names, audits and reaches both wind boxes once a usable wind is asked for', async () => {
    // #2330 took the two boxes off the screen while the switch is off, so the
    // picker's own audit above no longer sees them. This is the tree they are
    // in when nothing is wrong.
    mounted = await windRefused();
    const speed = boxLabelled(mounted.container, 'Wind speed');
    expect(speed).toBeDefined();
    await typeInto(speed as HTMLInputElement, '12');
    await settle();

    // Three boxes: the two wind boxes and the trainer-free preview's power.
    // The pacer is off here, so its intensity box is not on the screen (#2338).
    expect(queryAll<HTMLInputElement>(mounted.container, 'input[type="number"]')).toHaveLength(3);
    const reachable = keyboardReachableElements(document);
    for (const words of ['Wind speed', 'Wind direction']) {
      const box = boxLabelled(mounted.container, words);
      expect(box, words).toBeDefined();
      expect(reachable).toContain(box);
    }
    expect(document.getElementById('oyl-game-wind-problem')).toBeNull();
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});

describe('opened from Home’s next up — #1010', () => {
  afterEach(() => {
    globalThis.location.hash = '';
  });

  const rideLabel = (): string =>
    (document.querySelector('.oyl-chooser__ride-label')?.textContent ?? '').trim();

  it('opens on the route the link names', async () => {
    globalThis.location.hash = '#/game?route=b';
    mounted = await mountPicker();
    expect(rideLabel()).toBe('Ride Reservoir road');
  });

  it('opens on the first route with no route named, or one it does not hold', async () => {
    globalThis.location.hash = '#/game';
    mounted = await mountPicker();
    expect(rideLabel()).toBe('Ride Quarry climb');
    mounted.unmount();
    globalThis.location.hash = '#/game?route=gone';
    mounted = await mountPicker();
    expect(rideLabel()).toBe('Ride Quarry climb');
  });
});

describe('the corridor’s line is announced politely, once — #1539', () => {
  /** A port whose corridor read is held at a count until the test lets it settle. */
  function corridorPort(): { port: GamePort; settleWith: (state: CorridorState) => void } {
    let finish: ((state: CorridorState) => void) | undefined;
    let progressTo: ((state: CorridorState) => void) | undefined;
    return {
      port: {
        ...PORT,
        loadWorldCorridor: (_route, _signal, progress) => {
          progressTo = progress;
          progress({ kind: 'reading', done: 0, of: 40 });
          return new Promise<CorridorState>((resolve) => {
            finish = resolve;
          });
        },
      },
      settleWith: (state) => {
        progressTo?.({ kind: 'reading', done: 12, of: 40 });
        finish?.(state);
      },
    };
  }

  const statusOf = (): HTMLElement | undefined =>
    queryAll(document, '.oyl-chooser__corridor [role="status"]')[0];

  it('draws the count for the eye and keeps it out of every live region', async () => {
    const { port } = corridorPort();
    mounted = await mount(
      <main>
        <h1>Trainer game</h1>
        <GameView port={port} />
      </main>,
    );
    await settle();
    const line = queryAll(document, '.oyl-chooser__corridor')[0];
    expect(line?.textContent).toBe('Towns from map data: reading (0 of 40)');
    // The count is aria-hidden, and the status region is empty while it reads.
    expect(statusOf()?.textContent).toBe('');
    const hidden = queryAll(document, '.oyl-chooser__corridor [aria-hidden="true"]')[0];
    expect(hidden?.textContent).toBe('Towns from map data: reading (0 of 40)');
    for (const live of queryAll(document, '[aria-live], [role="status"], [role="alert"]')) {
      expect(live.textContent ?? '').not.toMatch(/reading \(\d+ of \d+\)/);
    }
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('puts the settled words in the polite status region the one time they arrive', async () => {
    const { port, settleWith } = corridorPort();
    mounted = await mount(
      <main>
        <h1>Trainer game</h1>
        <GameView port={port} />
      </main>,
    );
    await settle();
    settleWith({ kind: 'unavailable', why: 'offline' });
    await settle();
    expect(statusOf()?.textContent).toBe(
      'Towns from map data: the map could not be loaded, so this ride is without them',
    );
    expect(statusOf()?.getAttribute('aria-live')).not.toBe('assertive');
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});
