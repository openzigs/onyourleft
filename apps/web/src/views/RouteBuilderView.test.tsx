// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  RoutingError,
  type GeographicPosition,
  type RoutingProvider,
} from '@onyourleft/domain';
import { afterEach, describe, expect, it } from 'vitest';

import { buttonsByView, onePrimaryViolations } from '../a11y/button-hierarchy';
import { addWaypoint, emptyDraft, type RouteDraft } from '../routing/draft';
import type { DraftStorage } from '../routing/draft-storage';
import { IS_A_LOOP_TEXT, NOT_YET_A_LOOP_TEXT } from '../routing/loop';
import { NO_CLIMBING_TEXT, ROUTING_TEXT } from '../routing/present';
import { scriptedProvider, type ScriptedProvider } from '../routing/testing';
import type { RouteHeights } from '../terrain/heights';
import {
  CHOICES_NOT_APPLIED_TEXT,
  CHOICES_NOT_ON_FALLBACK_TEXT,
  routingTiers,
} from '../routing/tiers';
import {
  activateWithKeyboard,
  chooseOption,
  mount,
  queryAll,
  settle,
  type Mounted,
} from '../testing/mount';
import {
  GRADIENT_TABLE_SUMMARY,
  NO_ROUTING_NO_HEIGHTS_TEXT,
  NO_ROUTING_TERRAIN_HEIGHTS_TEXT,
  NUDGE_DEGREES,
  ROUTE_SUMMARY_LABEL,
  RouteBuilderView,
} from './RouteBuilderView';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/**
 * A draft store that lives in a closure.
 *
 * ⚠️ **Every test gets its own, and that is not tidiness.** With no `storage`
 * prop the screen reaches for the browser's `localStorage`, which jsdom keeps
 * for the whole FILE — so one test's waypoints turn up in the next one's
 * assertions and a test that placed three finds eleven. That is the shape
 * `docs/agents/quality-gate.md` §5 calls the wrong harness, arriving through a global.
 */
function isolatedStorage(): DraftStorage {
  let held: RouteDraft | undefined;
  return {
    read: () => held,
    write: (draft) => {
      held = draft;
    },
    forget: () => {
      held = undefined;
    },
  };
}

async function open(
  options: {
    provider?: RoutingProvider | undefined;
    storage?: DraftStorage | undefined;
    heights?: RouteHeights | undefined;
  } = {},
): Promise<Mounted> {
  // ⚠️ Unmount whatever is already up. `mount` attaches its container to
  // `document.body`, so a second mount inside one test leaves two builders in
  // the document and `document.querySelector` then finds the first one's
  // controls while the assertions read the second one's container. That is a
  // test reading a screen nobody pressed anything on.
  mounted?.unmount();
  mounted = await mount(
    <main>
      <h1>Draw a route</h1>
      <RouteBuilderView
        provider={options.provider}
        heights={options.heights}
        storage={options.storage ?? isolatedStorage()}
      />
    </main>,
  );
  await settle();
  return mounted;
}

/** Buttons of the mounted builder, never of the whole document. See `open`. */
function buttons(): HTMLButtonElement[] {
  if (mounted === undefined) throw new Error('nothing is mounted');
  return queryAll<HTMLButtonElement>(mounted.container, 'button');
}

function buttonNamed(label: string): HTMLButtonElement {
  const found = buttons().find((button) => button.textContent?.trim() === label);
  if (found === undefined) {
    throw new Error(
      `no button labelled "${label}". Present: ${buttons()
        .map((button) => button.textContent?.trim())
        .join(' | ')}`,
    );
  }
  return found;
}

function present(label: string): boolean {
  return buttons().some((button) => button.textContent?.trim() === label);
}

async function press(label: string): Promise<void> {
  await activateWithKeyboard(buttonNamed(label));
  await settle();
}

function at(latitude: number, longitude: number): GeographicPosition {
  return geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude));
}

async function place(times: number): Promise<void> {
  for (let index = 0; index < times; index += 1) await press('Add a waypoint');
}

describe('every control works from the keyboard', () => {
  it('places waypoints', async () => {
    // ⚠️ #71's eighth criterion. `activateWithKeyboard` refuses to activate
    // anything it cannot focus first, which is what makes this more than a
    // click in disguise.
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    expect(view.container.textContent).toContain('Waypoint 3');
  });

  it('selects one, and says which is selected with aria-pressed', async () => {
    await open({ provider: scriptedProvider() });
    await place(2);
    const pressed = (label: string): string | null =>
      buttonNamed(label).getAttribute('aria-pressed');
    expect([pressed('Waypoint 1'), pressed('Waypoint 2')]).toEqual(['false', 'false']);
    await press('Waypoint 1');
    // Selection is not colour: since #668 the button is a toggle, whose state
    // a screen reader reads from `aria-pressed`, and whose NAME stays the same
    // so it is not announced as a different control on every press.
    expect([pressed('Waypoint 1'), pressed('Waypoint 2')]).toEqual(['true', 'false']);
    await press('Waypoint 1');
    expect([pressed('Waypoint 1'), pressed('Waypoint 2')]).toEqual(['false', 'false']);
  });

  it('closes the loop with a routed leg when a routing service is configured (#2102)', async () => {
    const provider = scriptedProvider();
    await open({ provider });
    await place(3);
    provider.routeCalls.length = 0;
    await press('Close the loop');
    // The leg back is snapped like any other: it asks the routing service.
    expect(provider.routeCalls).toHaveLength(1);
  });

  it('moves one in each of the four directions', async () => {
    const provider = scriptedProvider();
    await open({ provider });
    await place(2);
    provider.routeCalls.length = 0;
    await press('Waypoint 1');
    for (const direction of ['north', 'south', 'east', 'west']) {
      await press(`Move waypoint 1 ${direction}`);
    }
    // Four moves of the end waypoint, one adjacent leg each.
    expect(provider.routeCalls).toHaveLength(4);
  });

  it('nudges by a stated distance rather than by a pixel', async () => {
    const provider = scriptedProvider();
    await open({ provider });
    await place(2);
    provider.routeCalls.length = 0;
    await press('Waypoint 1');
    await press('Move waypoint 1 north');
    const moved = provider.routeCalls[0]?.waypoints[0]?.position.latitude ?? 0;
    expect(moved).toBeCloseTo(51.5 + NUDGE_DEGREES, 6);
  });

  it('shows the moves of the selected waypoint only, so a row is two buttons', async () => {
    // #2006's owner review: six buttons a waypoint was a wall of them. The
    // four moves sit behind "Waypoint N", and Tab reaches them next.
    await open({ provider: scriptedProvider() });
    await place(3);
    const moves = (): string[] =>
      buttons()
        .map((button) => button.textContent?.trim() ?? '')
        .filter((name) => name.startsWith('Move waypoint'));
    expect(moves()).toEqual([]);
    await press('Waypoint 2');
    expect(moves()).toEqual([
      'Move waypoint 2 north',
      'Move waypoint 2 south',
      'Move waypoint 2 east',
      'Move waypoint 2 west',
    ]);
    // In the tab order straight after the waypoint that shows them.
    const order = buttons().map((button) => button.textContent?.trim() ?? '');
    expect(order.indexOf('Move waypoint 2 north')).toBe(order.indexOf('Waypoint 2') + 1);
    await press('Waypoint 3');
    expect(moves()).toEqual([
      'Move waypoint 3 north',
      'Move waypoint 3 south',
      'Move waypoint 3 east',
      'Move waypoint 3 west',
    ]);
    await press('Waypoint 3');
    expect(moves()).toEqual([]);
  });

  it('deletes one', async () => {
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    await press('Delete waypoint 2');
    expect(view.container.textContent).not.toContain('Waypoint 3');
  });
});

describe('one primary on the builder (#668)', () => {
  // The route walk in `a11y/button-hierarchy.a11y.test.tsx` sees this screen
  // with nothing drawn, where only *Add a waypoint* renders. Undo, Reverse,
  // Clear and its confirmation, and a row of buttons per waypoint only appear
  // once a route exists, so they are held to the rule here.
  it('keeps Add a waypoint the only primary once waypoints, undo and a confirmation are on screen', async () => {
    await open({ provider: scriptedProvider() });
    await place(2);
    await press('Waypoint 1');
    const primaries = (): (string | undefined)[] =>
      (buttonsByView(document)[0]?.primaries ?? []).map((element) => element.textContent?.trim());
    expect(buttons().length, 'the builder rendered too few buttons').toBeGreaterThanOrEqual(10);
    expect(primaries()).toEqual(['Add a waypoint']);
    expect(onePrimaryViolations(document)).toEqual([]);

    await press('Clear');
    expect(present('Yes, clear the route')).toBe(true);
    expect(primaries()).toEqual(['Add a waypoint']);
    expect(onePrimaryViolations(document)).toEqual([]);
  });
});

describe('a control that cannot act is absent, not disabled', () => {
  it('renders no disabled control anywhere', async () => {
    // `design/Button.tsx`'s rule: a disabled button leaves the tab order, so a
    // keyboard user never reaches it and never hears why.
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    await press('Clear');
    expect(view.container.querySelectorAll('button[disabled]')).toHaveLength(0);
  });

  it('offers no undo before anything has been done', async () => {
    await open({ provider: scriptedProvider() });
    expect(present('Undo')).toBe(false);
    await place(1);
    expect(present('Undo')).toBe(true);
  });

  it('offers no reverse until there is a route to reverse', async () => {
    await open({ provider: scriptedProvider() });
    await place(1);
    expect(present('Reverse')).toBe(false);
    await place(1);
    expect(present('Reverse')).toBe(true);
  });
});

describe('clearing asks first', () => {
  it('does not clear on the first press', async () => {
    // ⚠️ #71: "an unconfirmed clear that destroys an hour of planning is the
    // single most expensive UI mistake available here."
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    await press('Clear');
    expect(view.container.textContent).toContain('Waypoint 3');
    expect(view.container.textContent).toContain('Clear the whole route?');
  });

  it('clears when the confirmation is taken', async () => {
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    await press('Clear');
    await press('Yes, clear the route');
    expect(view.container.textContent).toContain('No waypoints yet');
  });

  it('keeps the route when the confirmation is refused', async () => {
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    await press('Clear');
    await press('Keep the route');
    expect(view.container.textContent).toContain('Waypoint 3');
  });

  it('leaves a cleared route recoverable with undo', async () => {
    const view = await open({ provider: scriptedProvider() });
    await place(3);
    await press('Clear');
    await press('Yes, clear the route');
    await press('Undo');
    expect(view.container.textContent).toContain('Waypoint 3');
  });
});

describe('a half-drawn route survives a reload', () => {
  it('comes back with its waypoints', async () => {
    // ⚠️ #71's seventh criterion: "a test reloads mid-draw and asserts the
    // waypoints are still there". Unmounting and mounting again IS the reload
    // this screen can be given — the state that survives is whatever reached
    // storage, which is the thing under test.
    const held = { current: undefined as RouteDraft | undefined };
    const storage: DraftStorage = {
      read: () => held.current,
      write: (draft) => {
        held.current = draft;
      },
      forget: () => {
        held.current = undefined;
      },
    };
    await open({ provider: scriptedProvider(), storage });
    await place(3);
    mounted?.unmount();

    const second = await open({ provider: scriptedProvider(), storage });
    expect(second.container.textContent).toContain('Waypoint 3');
  });

  it('routes the restored legs again rather than showing them empty', async () => {
    const held = { current: undefined as RouteDraft | undefined };
    const storage: DraftStorage = {
      read: () => held.current,
      write: (draft) => {
        held.current = draft;
      },
      forget: () => {
        held.current = undefined;
      },
    };
    held.current = addWaypoint(
      addWaypoint(emptyDraft(), geographicPosition(degreesLatitude(51.5), degreesLongitude(-0.12)))
        .draft,
      geographicPosition(degreesLatitude(51.51), degreesLongitude(-0.12)),
    ).draft;

    const provider = scriptedProvider();
    await open({ provider, storage });
    await settle();
    expect(provider.routeCalls).toHaveLength(1);
  });

  it('does not let a slow restore overwrite an edit made while it was in flight', async () => {
    // ⚠️ **Found by review, and it had no test at all.** The restore effect
    // settles the draft it was started for; without the guard `apply` uses, an
    // edit made in the meantime is silently replaced by the PRE-EDIT draft —
    // and `history` keeps the edit, so undo and the screen then disagree about
    // what the route is.
    const held = { current: undefined as RouteDraft | undefined };
    const storage: DraftStorage = {
      read: () => held.current,
      write: (draft) => {
        held.current = draft;
      },
      forget: () => {
        held.current = undefined;
      },
    };
    held.current = addWaypoint(
      addWaypoint(emptyDraft(), geographicPosition(degreesLatitude(51.5), degreesLongitude(-0.12)))
        .draft,
      geographicPosition(degreesLatitude(51.51), degreesLongitude(-0.12)),
    ).draft;

    // ⚠️ A provider that answers only when this test says so, **collecting one
    // resolver per call**. A single `release` variable is not enough and was
    // the first version's flaw: the edit below issues its own routing call,
    // which overwrites the handle, so releasing it left the *restore's* promise
    // pending for ever and the mutation this test exists for stayed green.
    const releases: (() => void)[] = [];
    const slow = scriptedProvider();
    const provider: ScriptedProvider = {
      ...slow,
      route: async (request) =>
        new Promise((resolve) => {
          releases.push(() => {
            resolve(slow.route(request));
          });
        }),
    };

    const view = await open({ provider, storage });
    expect(releases).toHaveLength(1); // the restore is outstanding
    // Draw a third waypoint on top of it.
    await press('Add a waypoint');
    expect(view.container.textContent).toContain('Waypoint 3');

    // Release the RESTORE, which is the one carrying the pre-edit draft.
    releases[0]?.();
    await settle();
    await settle();

    // The edit survives, and the screen and the history still agree — undo
    // takes the third waypoint away rather than doing nothing.
    expect(view.container.textContent).toContain('Waypoint 3');
    await press('Undo');
    expect(view.container.textContent).not.toContain('Waypoint 3');
  });

  it('forgets an emptied route rather than restoring an empty one forever', async () => {
    const held = { current: undefined as RouteDraft | undefined };
    const storage: DraftStorage = {
      read: () => held.current,
      write: (draft) => {
        held.current = draft;
      },
      forget: () => {
        held.current = undefined;
      },
    };
    await open({ provider: scriptedProvider(), storage });
    await place(2);
    await press('Clear');
    await press('Yes, clear the route');
    expect(held.current).toBeUndefined();
  });
});

describe('what the screen says when a leg has no route', () => {
  it('names the failure on that leg and leaves the others alone', async () => {
    const provider = scriptedProvider();
    const view = await open({ provider });
    await place(3);
    provider.failNextRoute(new RoutingError('no-route', 'No path between these two points.', 1));
    await press('Waypoint 3');
    await press('Move waypoint 3 north');
    expect(view.container.textContent).toContain('No path between these two points.');
    expect(view.container.textContent).toContain('legs have no route');
  });

  it('says when a failure is worth trying again', async () => {
    const provider = scriptedProvider();
    const view = await open({ provider });
    await place(2);
    provider.failNextRoute(new RoutingError('unavailable', 'The service did not answer in time.'));
    await press('Waypoint 2');
    await press('Move waypoint 2 north');
    expect(view.container.textContent).toContain('worth trying again');
  });

  it('explains itself when there is no routing service at all', async () => {
    // ⚠️ The state the whole product is in today. A screen that rendered
    // controls and quietly produced nothing would read as broken.
    const view = await open({});
    expect(view.container.textContent).toContain('No routing service');
    expect(view.container.textContent).toContain(NO_ROUTING_NO_HEIGHTS_TEXT);
    await place(2);
    expect(view.container.textContent).toContain('Waypoint 2');
  });

  it('says the climbing is the ground’s with the terrain archive and no routing (#2013, #3147)', async () => {
    // Only whether there is an archive decides the sentence, so no height is read here.
    const heights: RouteHeights = {
      interval: metres(15),
      heights: () => Promise.reject(new Error('no test reads a height from this archive')),
    };
    const view = await open({ heights });
    expect(view.container.textContent).toContain(NO_ROUTING_TERRAIN_HEIGHTS_TEXT);
    expect(view.container.textContent).not.toContain(NO_ROUTING_NO_HEIGHTS_TEXT);
  });
});

describe('legs, surfaces and the settings that decide them', () => {
  it('turns a leg freehand and back, and says which it is', async () => {
    const provider = scriptedProvider();
    const view = await open({ provider });
    await place(2);
    expect(view.container.textContent).toContain('Following roads');
    await press('Draw leg 1 freehand');
    expect(view.container.textContent).toContain('Freehand');
    provider.routeCalls.length = 0;
    await press('Follow roads on leg 1');
    expect(provider.routeCalls).toHaveLength(1);
  });

  it('offers no road-following with no routing service, since nothing could do it', async () => {
    // #2006's owner review: "Follow roads on leg N" promised snapping that
    // cannot happen. Absent, not disabled — `Button.tsx`'s rule.
    await open({});
    await place(3);
    expect(buttons().filter((button) => button.textContent?.includes('Follow roads'))).toEqual([]);
    // The leg's other control stays.
    expect(present('Add a waypoint halfway along leg 2')).toBe(true);
  });

  it('still lets a road-following leg restored with no routing service be drawn freehand', async () => {
    // Drawn where there was a service, reopened where there is none: the leg
    // can never be routed here, and turning it freehand is how it gets a line.
    const restored = [at(51.5, -0.12), at(51.51, -0.12)].reduce(
      (draft, point) => addWaypoint(draft, point, 'snapped').draft,
      emptyDraft(),
    );
    let held: RouteDraft | undefined = restored;
    const view = await open({
      storage: {
        read: () => held,
        write: (draft) => {
          held = draft;
        },
        forget: () => {
          held = undefined;
        },
      },
    });
    await press('Draw leg 1 freehand');
    expect(held?.legs[0]?.mode).toBe('freehand');
    expect(view.container.textContent).not.toContain('Follow roads on leg 1');
  });

  it('never calls an unknown surface paved', async () => {
    const view = await open({ provider: scriptedProvider({ surface: 'unknown' }) });
    await place(2);
    expect(view.container.textContent).toContain('Unknown');
  });

  it('warns before a rider picks the setting that can strand them', async () => {
    // ⚠️ #70: at its strictest the engine refuses a route whose endpoints are
    // unpaved — "a silent no-route is the failure being prevented".
    const view = await open({ provider: scriptedProvider() });
    const select = view.container.querySelector('select');
    expect(select).not.toBeNull();
    expect(view.container.textContent).not.toContain('including your own driveway');
    const { chooseOption } = await import('../testing/mount');
    await chooseOption(select as HTMLSelectElement, 'paved-only');
    await settle();
    expect(view.container.textContent).toContain('including your own driveway');
  });

  it('says the surface choice is not applied when the in-browser engine routes, and gives no warning it cannot keep (#2734)', async () => {
    const view = await open({ provider: routingTiers({ browser: () => scriptedProvider() }) });
    expect(view.container.textContent).toContain(CHOICES_NOT_APPLIED_TEXT);
    const select = view.container.querySelector('select');
    // The note is read with the choice it qualifies, not only somewhere below it.
    const described = select?.getAttribute('aria-describedby') ?? '';
    expect(view.container.querySelector(`[id="${described}"]`)?.textContent).toBe(
      CHOICES_NOT_APPLIED_TEXT,
    );
    await chooseOption(select as HTMLSelectElement, 'paved-only');
    await settle();
    expect(view.container.textContent).not.toContain('including your own driveway');
  });

  it('says a leg the instance cannot route does not apply the surface choice, and still warns (#2734)', async () => {
    const view = await open({
      provider: routingTiers({ instance: scriptedProvider(), browser: () => scriptedProvider() }),
    });
    expect(view.container.textContent).toContain(CHOICES_NOT_ON_FALLBACK_TEXT);
    expect(view.container.textContent).not.toContain(CHOICES_NOT_APPLIED_TEXT);
    await chooseOption(view.container.querySelector('select') as HTMLSelectElement, 'paved-only');
    await settle();
    expect(view.container.textContent).toContain('including your own driveway');
  });

  it('says nothing about the choice with the instance alone', async () => {
    const view = await open({ provider: scriptedProvider() });
    expect(view.container.querySelector('[data-riding-choices]')).toBeNull();
    expect(view.container.querySelector('select')?.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('the in-browser engine, as the planner closes (#2734)', () => {
  it('is let go on unmount, once it was made', async () => {
    let released = 0;
    const engine = Object.assign(scriptedProvider(), {
      release: () => {
        released += 1;
      },
    });
    await open({ provider: routingTiers({ browser: () => engine }) });
    await place(2);
    expect(engine.routeCalls.length).toBeGreaterThan(0);
    expect(released).toBe(0);
    mounted?.unmount();
    mounted = undefined;
    expect(released).toBe(1);
  });
});

describe('the profile', () => {
  it('names the dataset, the resolution and the interval', async () => {
    const view = await open({ provider: scriptedProvider({ heights: [10, 20, 30] }) });
    await place(3);
    await settle();
    expect(view.container.textContent).toContain('Copernicus DEM GLO-30');
    expect(view.container.textContent).toContain('sampled every 30 m');
  });

  it('says nothing about elevation before there is a route', async () => {
    const view = await open({ provider: scriptedProvider() });
    expect(view.container.textContent).toContain('No elevation profile yet');
  });

  it('names every gradient band in the table caption, so colour carries nothing', async () => {
    const view = await open({ provider: scriptedProvider({ heights: [10, 40, 12, 60] }) });
    await place(3);
    await settle();
    expect(view.container.textContent).toContain('Steep climb');
  });
});

describe('the profile is drawn, with its table one press away (#3185)', () => {
  it('draws the chart and keeps the gradient table behind a closed disclosure under it', async () => {
    const view = await open({ provider: scriptedProvider({ heights: [10, 40, 12, 60] }) });
    await place(3);
    await settle();
    const chart = view.container.querySelector('.oyl-planner__profile');
    expect(chart).not.toBeNull();
    expect(chart?.getAttribute('aria-hidden')).toBe('true');
    expect(chart?.querySelectorAll('path').length).toBeGreaterThan(0);
    const disclosure = chart?.nextElementSibling;
    expect(disclosure?.tagName).toBe('DETAILS');
    expect((disclosure as HTMLDetailsElement).open).toBe(false);
    expect(disclosure?.querySelector('summary')?.textContent).toBe(GRADIENT_TABLE_SUMMARY);
    // The table itself, row by row with each band named: the non-visual half.
    const rows = disclosure?.querySelectorAll('tbody tr') ?? [];
    expect(rows.length).toBeGreaterThan(0);
    expect(disclosure?.querySelector('caption')?.textContent).toContain('Very steep climb');
    // One gradient table on the page, not one under the chart and another below.
    expect(view.container.querySelectorAll('table caption')).toHaveLength(2);
  });

  it('breaks the drawn line where the dataset has no height', async () => {
    const view = await open({
      provider: scriptedProvider({ heights: [100, 110, 120, null, null, null, 130, 140] }),
    });
    await place(3);
    await settle();
    expect(view.container.querySelectorAll('.oyl-planner__profile path').length).toBeGreaterThan(1);
  });

  it('draws nothing before there is a profile', async () => {
    const view = await open({ provider: scriptedProvider() });
    expect(view.container.querySelector('.oyl-planner__profile')).toBeNull();
    expect(view.container.querySelector('details.oyl-chart-table')).toBeNull();
  });
});

/**
 * A provider whose `route` answers only when the test lets it — so the screen
 * can be read while a leg is out (#3185).
 */
function heldProvider(): ScriptedProvider & { release(): void } {
  const inner = scriptedProvider({ heights: [10, 20, 30] });
  const waiting: (() => void)[] = [];
  return {
    ...inner,
    route: (request) =>
      new Promise((resolve, reject) => {
        waiting.push(() => {
          inner.route(request).then(resolve, reject);
        });
      }),
    release: () => {
      for (const go of waiting.splice(0)) go();
    },
  };
}

describe('the distance and climbing beside the map (#3185)', () => {
  function strip(): HTMLElement | null {
    if (mounted === undefined) throw new Error('nothing is mounted');
    return mounted.container.querySelector(`[role="group"][aria-label="${ROUTE_SUMMARY_LABEL}"]`);
  }

  /** The strip's figures, by their terms. */
  function figures(): Record<string, string> {
    const found: Record<string, string> = {};
    for (const item of strip()?.querySelectorAll('dl > div') ?? []) {
      found[item.querySelector('dt')?.textContent ?? ''] =
        item.querySelector('dd')?.textContent ?? '';
    }
    return found;
  }

  it('is on the page from the start, so its arrival with the first leg moves no map', async () => {
    await open({ provider: scriptedProvider() });
    expect(figures()).toEqual({ Distance: '0.0 km', Climbing: NO_CLIMBING_TEXT });
    await place(1);
    expect(figures()['Distance']).toBe('0.0 km');
  });

  it('says the distance and the climbing of the route as drawn', async () => {
    await open({ provider: scriptedProvider({ heights: [10, 20, 30] }) });
    await place(3);
    await settle();
    const shown = figures();
    // Two legs of the scripted 1 km.
    expect(shown['Distance']).toBe('2.0 km');
    expect(shown['Climbing']).toMatch(/^\d+ m$/);
    expect(shown['Climbing']).not.toBe('0 m');
    expect(strip()?.textContent).not.toContain(ROUTING_TEXT);
  });

  it('follows an edit: a third leg adds to the distance', async () => {
    await open({ provider: scriptedProvider({ heights: [10, 20, 30] }) });
    await place(3);
    expect(figures()['Distance']).toBe('2.0 km');
    await place(1);
    expect(figures()['Distance']).toBe('3.0 km');
  });

  it('says routing while a leg is out, and stops once it is back', async () => {
    const provider = heldProvider();
    await open({ provider });
    await place(2);
    const slot = strip()?.querySelector('.oyl-planner__routing');
    expect(slot?.textContent).toBe(ROUTING_TEXT);
    expect(figures()['Distance']).toBe('0.0 km');
    provider.release();
    await settle();
    await settle();
    // The slot stays, empty, so the strip does not lose a line under the map.
    expect(strip()?.querySelector('.oyl-planner__routing')).toBe(slot);
    expect(slot?.textContent).toBe('');
    expect(figures()['Distance']).toBe('1.0 km');
  });

  it('says the climbing is not known with no routing service and no terrain', async () => {
    await open({});
    await place(2);
    expect(figures()['Distance']).toMatch(/^At least /);
    expect(figures()['Climbing']).toBe(NO_CLIMBING_TEXT);
  });

  it('is not a live region, so a drag is not read out', async () => {
    await open({ provider: scriptedProvider() });
    await place(2);
    expect(strip()?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(strip()?.querySelector('[role="status"], [aria-live]')).toBeNull();
  });
});

describe('closing the loop, from the keyboard and to a screen reader (#2102)', () => {
  /** The loop section's live region: the one `role="status"` that holds the loop's state. */
  function loopStatus(): HTMLElement | undefined {
    if (mounted === undefined) throw new Error('nothing is mounted');
    return queryAll(mounted.container, '[role="status"]').find((region) =>
      region.textContent?.includes('loop'),
    );
  }

  it('moves focus to the loop section, not the page, once Close the loop has gone', async () => {
    await open();
    await place(3);
    await press('Close the loop');
    expect(present('Close the loop')).toBe(false);
    // WCAG 2.4.3: the pressed button is gone, so focus is put somewhere that
    // says what happened, rather than falling to the body.
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('A short loop for a lap race');
  });

  it('announces the loop closing, and its fit to a new target, from a live region on the page from the start', async () => {
    await open();
    await place(3);
    const region = loopStatus();
    // On the page before anything changes, or a change inside it is not announced.
    expect(region).toBeDefined();
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.textContent).toContain(NOT_YET_A_LOOP_TEXT);

    await press('Close the loop');
    expect(loopStatus()).toBe(region);
    expect(region?.textContent).toContain(IS_A_LOOP_TEXT);

    const target = mounted?.container.querySelector<HTMLSelectElement>(
      'select:not(#surface-tolerance)',
    );
    if (target === null || target === undefined) throw new Error('no target select');
    await chooseOption(target, '8');
    expect(loopStatus()).toBe(region);
    // The fit, as a word: the loop is now under its target.
    expect(region?.textContent).toContain('Under the target.');
  });

  /** The loop's length line, outside the live region. */
  function lengthLine(): string | undefined {
    if (mounted === undefined) throw new Error('nothing is mounted');
    return (
      queryAll(mounted.container, 'p').find((line) =>
        line.textContent?.includes('against a target of'),
      )?.textContent ?? undefined
    );
  }

  it('keeps the running length and the note out of the live region, so a tap is not announced', async () => {
    await open();
    await place(3);
    const region = loopStatus();
    if (region === undefined) throw new Error('no loop live region');
    // The length is on the page, but outside the region.
    expect(mounted?.container.textContent).toContain('so far, against a target of');
    expect(region.textContent).not.toContain('so far');
    expect(region.textContent).not.toContain('against a target');

    // Another waypoint changes the length and not the state, so the region's
    // words are the same and nothing is announced.
    const before = region.textContent;
    const lengthBefore = lengthLine();
    await place(1);
    expect(lengthLine()).not.toBe(lengthBefore);
    expect(loopStatus()).toBe(region);
    expect(region.textContent).toBe(before);

    // A closed loop: its length and its note, with their numbers, stay outside too.
    await press('Close the loop');
    expect(mounted?.container.textContent).toContain('Loop length');
    expect(region.textContent).not.toContain('Loop length');
    expect(region.textContent).not.toMatch(/\d/);
  });

  it('styles the target select as the page’s other select: no class of its own', async () => {
    await open();
    const selects = queryAll<HTMLSelectElement>(mounted!.container, 'select');
    expect(selects).toHaveLength(2);
    expect(selects.map((select) => select.className)).toEqual(['', '']);
  });
});
