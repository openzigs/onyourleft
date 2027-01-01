// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * How many controls each route puts in front of a rider — #3642, #3651.
 *
 * Settings was one page of 127 controls, and the Files screen four jobs on one
 * page. Epic #3640 organised them; this file writes down what every route
 * shows now as a BUDGET, measured, so that no screen can grow back without
 * someone changing a number here in a diff.
 *
 * Every route in `shell/routes.ts` §`ALL_ROUTES` is opened in the real shell
 * over both of `testing/populated-shell.tsx`'s fixtures. On a route whose list
 * is its own parts — Settings' groups (#3642), Files' jobs (#3648) — each part
 * is opened in turn and counted in the detail pane; on any other `list-detail`
 * route the populated fixture's one item is selected and its pane counted
 * (#670). That is the walk `testing/hierarchy-walk.tsx` knows.
 *
 * A control is what `control-budget.ts` §`controlsInFront` counts: an `input`,
 * `select`, `textarea` or `button` with no closed `<details>` and no `hidden`
 * element above it.
 *
 * ⚠️ **{@link BUDGET} is a `Record` over `RouteId`**, as
 * `kept-visible.a11y.test.tsx`'s `KEPT` is: a route added to the table is a
 * compile error here until someone gives it a budget. Each number is the count
 * measured on the day, plus nothing, and the test asks for EQUALITY: a route
 * that grows fails and says what to do, and one that shrinks fails and asks
 * for its number to come down with it, so the budget never carries slack.
 *
 * The measured table is published in each test's annotations, so a run shows
 * the counts whether it passes or not.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { StoreHarness } from '@onyourleft/store/testing';

import { OSM_ATTRIBUTION, PUBLISHED_BASEMAP_URL } from '../map/basemap';
import { ALL_ROUTES, type RouteDefinition, type RouteId } from '../shell/routes';
import {
  everySelection,
  openRoute,
  selectFixtureItem,
  visitEverySelection,
} from '../testing/hierarchy-walk';
import type { Mounted } from '../testing/mount';
import { emptyTransferPort } from '../testing/transfer-port';

import { controlsInFront } from './control-budget';

type Fixture = 'empty' | 'populated';

/**
 * One route's budget. `empty` and `populated` count the whole of `main`;
 * `parts` counts the detail pane of each part or selected item, keyed
 * `<fixture>/<part id>`.
 */
interface RouteBudget {
  readonly empty: number;
  /**
   * The populated count, or why there is none: a route whose count is a list
   * of the rider's own items grows with the rider, not with the screen, so it
   * is budgeted on the empty fixture only.
   */
  readonly populated: number | { readonly ownItems: string };
  readonly parts?: Readonly<Record<string, number>>;
}

/** The populated fixture's one selected item on a list–detail route (#670). */
const SELECTED = 'selected';

/**
 * #3640's ceiling for one Settings group, one Files job or one Instance
 * section: the Android guidance the epic followed groups 15 or more settings.
 */
const PART_CEILING = 16;

/** The routes whose parts {@link PART_CEILING} binds. */
const CEILINGED: readonly RouteId[] = ['settings', 'transfer', 'instance'];

/**
 * Every route's budget, measured on #3651's branch. Lower an entry when a
 * change takes controls away; raising one is a decision, made in the pull
 * request that raises it, with its reason there.
 */
const BUDGET: Record<RouteId, RouteBudget> = {
  home: { empty: 0, populated: 1 },
  ride: { empty: 1, populated: 8 },
  game: { empty: 0, populated: 13 },
  workouts: {
    empty: 11,
    populated: {
      ownItems: 'the list of the rider’s own workouts; the builder above it is the 11',
    },
    parts: { [`populated/${SELECTED}`]: 2 },
  },
  games: { empty: 0, populated: 0 },
  activities: {
    empty: 1,
    populated: { ownItems: 'a row and its controls for each of the rider’s rides' },
    parts: { [`populated/${SELECTED}`]: 10 },
  },
  analysis: { empty: 4, populated: 4 },
  segments: { empty: 1, populated: 7 },
  routes: {
    empty: 3,
    populated: { ownItems: 'a row for each of the rider’s routes' },
    parts: { [`populated/${SELECTED}`]: 6 },
  },
  devices: { empty: 0, populated: 0 },
  // #3648: the list is four links; each job is counted on its own.
  transfer: {
    empty: 0,
    populated: 0,
    parts: {
      'empty/import': 3,
      // An empty store has no ride to export, so the job draws no form.
      'empty/export': 0,
      'empty/everything': 2,
      'empty/erase': 2,
      'populated/import': 3,
      'populated/export': 3,
      'populated/everything': 2,
      'populated/erase': 2,
    },
  },
  camera: { empty: 3, populated: 3 },
  // #3642: the list is eight links; each group is counted on its own.
  settings: {
    empty: 0,
    populated: 0,
    parts: {
      'empty/you': 10,
      // #3644: Appearance (3), Menu sounds (1, its volume hidden until it is
      // on), Music (2), Ride sounds (2) and the Announcements switch (1); the
      // 22 interval radios are under its Advanced disclosure. 31 on #3642's
      // branch. #3663: and the workout's block-notes switch (1); the steady
      // power tone's switch is under the same Advanced disclosure. #3664:
      // and the countdown notes' switch (1), raised on purpose: the issue
      // puts it directly under the block notes', always drawn as they are.
      'empty/look-and-sound': 11,
      // #3643: Layout (2), Size of the numbers (3) and Ride controls (1); the
      // other 25 are under its Advanced disclosure. 31 on #3642's branch.
      'empty/ride-screen': 6,
      'empty/games-and-world': 13,
      'empty/maps': 1,
      // Words to mask draws its list's controls only once it holds a word.
      'empty/ai-analysis': 5,
      'empty/workout-goals': 10,
      'empty/server-and-storage': 0,
      'populated/you': 10,
      'populated/look-and-sound': 11,
      'populated/ride-screen': 6,
      'populated/games-and-world': 13,
      'populated/maps': 1,
      'populated/ai-analysis': 10,
      'populated/workout-goals': 10,
      'populated/server-and-storage': 0,
    },
  },
  about: { empty: 0, populated: 0 },
  credits: {
    empty: 0,
    populated: {
      ownItems:
        'the licences of what the app ships, a list that grows with its dependencies, not with this screen',
    },
  },
  // #3650: connected, the screen is a list of sections — links only — and
  // each section is counted on its own; the 16 the one page held, split. Not
  // connected (the empty fixture) it is still one page.
  instance: {
    empty: 2,
    populated: 0,
    parts: {
      'populated/connection': 1,
      'populated/name': 2,
      'populated/devices': 3,
      'populated/card': 3,
      'populated/hosted-model': 7,
    },
  },
  'find-threshold': { empty: 9, populated: 9 },
  moderation: { empty: 0, populated: 34 },
  operate: { empty: 0, populated: 16 },
  more: { empty: 0, populated: 0 },
  // #5132: links only. *Join* is the one control the event's page is to gain.
  upcoming: { empty: 0, populated: 0 },
  'upcoming-event': { empty: 0, populated: 0 },
  'delivery-courses': { empty: 0, populated: 0 },
  'lap-race-courses': { empty: 0, populated: 0 },
  'side-camera': { empty: 2, populated: 2 },
  'route-builder': { empty: 3, populated: 19 },
  'route-editor': { empty: 0, populated: 12 },
  'open-world': { empty: 0, populated: 0 },
  'activity-detail': { empty: 0, populated: 10 },
  'segment-detail': { empty: 0, populated: 4 },
  'not-found': { empty: 0, populated: 0 },
};

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
});

/**
 * Open `route` over `fixture` and count `main`, then each part or the selected
 * item in the detail pane. Keys are `<fixture>` and `<fixture>/<part>`.
 */
async function measure(route: RouteDefinition, fixture: Fixture): Promise<Map<string, number>> {
  // The Files screen's Export job draws its form only for a store that holds
  // a ride (#699's review), so the populated walk gives it one.
  const transfer = await emptyTransferPort({ withRide: fixture === 'populated' });
  harness = transfer.harness;
  mounted = await openRoute(route, fixture === 'populated', undefined, {
    transfer: transfer.port,
    basemap: { archiveUrl: PUBLISHED_BASEMAP_URL, attribution: OSM_ATTRIBUTION },
  });
  expect(document.querySelector('h1')?.textContent).toBe(route.title);
  const main = document.querySelector('main');
  if (main === null) throw new Error('the shell rendered no main');
  const counts = new Map<string, number>([[fixture, controlsInFront(main).length]]);
  const detail = (part: string): Element => {
    const pane = main.querySelector('[data-oyl-pane="detail"]');
    if (pane === null) throw new Error(`${route.id} → ${part}: no detail pane`);
    return pane;
  };
  // #3650: Instance is a list of sections only once connected, as the
  // populated fixture is.
  await visitEverySelection(
    route,
    (id) => {
      counts.set(`${fixture}/${id}`, controlsInFront(detail(id)).length);
    },
    fixture === 'populated',
  );
  if (
    fixture === 'populated' &&
    everySelection(route, true) === undefined &&
    (await selectFixtureItem(route))
  ) {
    counts.set(`${fixture}/${SELECTED}`, controlsInFront(detail(SELECTED)).length);
  }
  return counts;
}

/** What `fixture`'s walk of a route is budgeted, by the keys {@link measure} uses. */
function budgeted(budget: RouteBudget, fixture: Fixture): Map<string, number | undefined> {
  const whole = budget[fixture];
  const entries: [string, number | undefined][] = [
    [fixture, typeof whole === 'number' ? whole : undefined],
  ];
  for (const [key, count] of Object.entries(budget.parts ?? {})) {
    if (key.startsWith(`${fixture}/`)) entries.push([key, count]);
  }
  return new Map(entries);
}

/** A sentence for each count that is not its budget; none when all are. */
function overBudget(
  routeId: string,
  counts: ReadonlyMap<string, number>,
  budget: ReadonlyMap<string, number | undefined>,
): string[] {
  const faults: string[] = [];
  for (const [key, count] of counts) {
    if (!budget.has(key)) {
      faults.push(`${routeId} ${key}: ${String(count)} controls and no budget: give it one`);
      continue;
    }
    const allowed = budget.get(key);
    if (allowed === undefined || count === allowed) continue;
    faults.push(
      count > allowed
        ? `${routeId} ${key}: this route gained ${String(count - allowed)} controls: group them, ` +
            'put rarely changed ones under Advanced, or raise this number on purpose and say why ' +
            'in the pull request.'
        : `${routeId} ${key}: ${String(allowed - count)} fewer controls than its budget of ` +
            `${String(allowed)}: lower the number to ${String(count)}.`,
    );
  }
  for (const key of budget.keys()) {
    if (!counts.has(key)) faults.push(`${routeId} ${key}: budgeted, and the walk never reached it`);
  }
  return faults;
}

describe('#3651 — every route’s controls, within its budget', () => {
  it('budgets exactly the routes in the table', () => {
    // The `Record` makes a missing key a compile error; this makes a stale
    // one, a route taken out of the table, a red test.
    expect(Object.keys(BUDGET).sort()).toEqual(ALL_ROUTES.map((route) => route.id).sort());
  });

  it(`holds no Settings group, Files job or Instance section above ${String(PART_CEILING)}`, () => {
    for (const routeId of CEILINGED) {
      for (const [part, count] of Object.entries(BUDGET[routeId].parts ?? {})) {
        expect(count, `${routeId} ${part}`).toBeLessThanOrEqual(PART_CEILING);
      }
    }
    // Settings, Files and a connected Instance are lists of parts; each must have one.
    expect(Object.keys(BUDGET.settings.parts ?? {})).not.toHaveLength(0);
    expect(Object.keys(BUDGET.transfer.parts ?? {})).not.toHaveLength(0);
    expect(Object.keys(BUDGET.instance.parts ?? {})).not.toHaveLength(0);
  });

  it('gives a reason for every route it does not budget on the populated fixture', () => {
    for (const [routeId, budget] of Object.entries(BUDGET)) {
      if (typeof budget.populated !== 'number') {
        expect(budget.populated.ownItems.length, routeId).toBeGreaterThan(20);
      }
    }
  });

  for (const fixture of ['empty', 'populated'] as const) {
    for (const route of ALL_ROUTES) {
      it(`${route.id} (${route.path}), ${fixture}`, async ({ annotate }) => {
        const counts = await measure(route, fixture);
        const budget = budgeted(BUDGET[route.id], fixture);
        const table = [...counts]
          .map(([key, count]) => {
            const allowed = budget.get(key);
            return `${route.id} ${key}: ${String(count)} (budget ${allowed === undefined ? 'none: the rider’s own items' : String(allowed)})`;
          })
          .join('\n');
        await annotate(`Controls in front of a rider:\n${table}`);
        expect(overBudget(route.id, counts, budget), table).toEqual([]);
      });
    }
  }
});

describe('#3651 — the counter itself', () => {
  function fixture(html: string): Element {
    const root = document.createElement('div');
    root.innerHTML = html;
    return root;
  }

  it('counts 2 of 3 controls when one is in a closed disclosure', () => {
    const root = fixture(
      '<button>One</button><input aria-label="Two">' +
        '<details><summary>More</summary><select aria-label="Three"></select></details>',
    );
    expect(controlsInFront(root)).toHaveLength(2);
  });

  it('counts a control in an open disclosure, and one in its summary', () => {
    const root = fixture(
      '<details open><summary>More</summary><textarea aria-label="One"></textarea></details>' +
        '<details><summary><button>Two</button></summary></details>',
    );
    expect(controlsInFront(root).map((control) => control.tagName)).toEqual(['TEXTAREA', 'BUTTON']);
  });

  it('does not count a control under a closed disclosure nested in an open one', () => {
    const root = fixture(
      '<details open><summary>A</summary><details><summary>B</summary><button>Hid</button></details></details>',
    );
    expect(controlsInFront(root)).toHaveLength(0);
  });

  it('does not count a control under a hidden element', () => {
    const root = fixture('<div hidden><button>Kept for later</button></div><button>Shown</button>');
    expect(controlsInFront(root).map((control) => control.textContent)).toEqual(['Shown']);
  });

  it('does not count a link or a summary', () => {
    const root = fixture('<a href="#/x">Link</a><details><summary>Summary</summary></details>');
    expect(controlsInFront(root)).toHaveLength(0);
  });
});

describe('#3651 — what a fault says', () => {
  it('a route that grew says how many it gained and what to do', () => {
    const faults = overBudget('home', new Map([['empty', 2]]), new Map([['empty', 0]]));
    expect(faults).toEqual([
      'home empty: this route gained 2 controls: group them, put rarely changed ones under ' +
        'Advanced, or raise this number on purpose and say why in the pull request.',
    ]);
  });

  it('a route that shrank asks for its number to come down', () => {
    expect(overBudget('home', new Map([['empty', 1]]), new Map([['empty', 3]]))).toEqual([
      'home empty: 2 fewer controls than its budget of 3: lower the number to 1.',
    ]);
  });

  it('a part with no budget, and a budget the walk never reached, are faults', () => {
    const faults = overBudget(
      'settings',
      new Map([
        ['empty', 0],
        ['empty/new-group', 4],
      ]),
      new Map<string, number | undefined>([
        ['empty', 0],
        ['empty/gone', 1],
      ]),
    );
    expect(faults).toEqual([
      'settings empty/new-group: 4 controls and no budget: give it one',
      'settings empty/gone: budgeted, and the walk never reached it',
    ]);
  });

  it('a route budgeted on the empty fixture only is not held on the populated one', () => {
    expect(
      overBudget('activities', new Map([['populated', 41]]), new Map([['populated', undefined]])),
    ).toEqual([]);
  });
});
