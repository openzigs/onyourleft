// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One route of #668's one-primary walk, as a function — so the walk over the
 * real route table and its control (a route whose view draws two primaries)
 * go through exactly the same path: the hash, the real `AppShell` over
 * `populated-shell.tsx`'s fixtures, the settle, the marker check and
 * `a11y/button-hierarchy.ts` §`buttonHierarchyViolations` (one primary per
 * view, and since #1002 no danger button outside a modal dialog).
 *
 * Test support: it calls `expect`, and is imported only by tests.
 */

import { expect } from 'vitest';

import {
  buttonHierarchyViolations,
  buttonsByView,
  type ViewButtons,
} from '../a11y/button-hierarchy';
import type { RideController } from '../ride/controller';
import { EVERYTHING_OFFERED } from '../shell/offered';
import { hrefFor, hrefForSelection, type RouteDefinition } from '../shell/routes';
import { FILE_JOB_IDS } from '../transfer/file-jobs';
import type { InstanceSectionId } from '../views/instance-sections';
import { settingsGroups } from '../views/settings/groups';

import { mount, settle, settledWhen, type Mounted } from './mount';
import {
  PARAMETERS,
  POPULATED,
  SELECTIONS,
  PopulatedShell,
  seedRouteDraft,
  type PopulatedShellExtras,
} from './populated-shell';

function hashFor(route: RouteDefinition): string {
  if (!route.path.split('/').some((segment) => segment.startsWith(':'))) {
    return hrefFor(route);
  }
  const parameter = PARAMETERS[route.id];
  if (parameter === undefined) {
    throw new Error(`${route.id} is parameterised and populated-shell.tsx names no fixture id`);
  }
  return hrefFor(route, parameter);
}

/** Settle until the page stops changing, because every view reads a port. */
async function settled(): Promise<void> {
  let before = '';
  for (let round = 0; round < 40; round += 1) {
    await settle();
    const now = document.body.innerHTML;
    if (now === before) return;
    before = now;
  }
}

/** #5132: how many courses each page of planned rides draws over the populated fixture. */
const PLANNED_RIDES_DRAWN = { upcoming: 3, 'upcoming-event': 1 } as const;

/** Open `route` in the real shell over the empty or the populated fixture. */
export async function openRoute(
  route: RouteDefinition,
  populated: boolean,
  rideController?: RideController,
  extras: Omit<PopulatedShellExtras, 'rideController'> = {},
  /** #3642: an address on `route` to open instead of its own, e.g. a selection. */
  hash?: string,
): Promise<Mounted> {
  // #1439: a ride's chart is a `React.lazy` chunk whose axes are TEXT, so a
  // walk that settled before the chunk arrived recorded the page without
  // them, and one that settled after recorded them — the route-sentences
  // record then depended on which test in the worker loaded it first. Loaded
  // here, before any route renders, every walk sees the chart.
  // #3709: the power curve's chart is one too; a re-take that settled before
  // it arrived dropped its axes and its legend from the ride's record.
  await Promise.all([import('../detail/TraceChart'), import('../detail/PowerCurveChart')]);
  globalThis.location.hash = hash ?? hashFor(route);
  const mounted = await mount(
    <PopulatedShell
      populated={populated}
      {...extras}
      {...(rideController === undefined ? {} : { rideController })}
    />,
  );
  await settled();
  // #5132: the planned rides' courses are read by `import()`, and one is
  // checked by its digest, off the event loop: a walk would otherwise read the
  // page with them or without them as the machine was quick or slow.
  // Not where the platform hides the page (#1780), which then draws none.
  const drawn = Object.entries(PLANNED_RIDES_DRAWN).find(([id]) => id === route.id)?.[1];
  if (
    populated &&
    drawn !== undefined &&
    !('events' in extras) &&
    document.querySelector('.oyl-upcoming') !== null
  ) {
    await settledWhen(
      () => document.querySelectorAll('.oyl-course__outline').length === drawn,
      'the planned rides’ courses',
    );
  }
  // #864: the populated fixture writes the route builder's draft into
  // `localStorage` as it renders (`seedRouteDraft`), and nothing took it away,
  // so a later test in the same file — one that mounts the route builder
  // itself, say — found a draft it never wrote. Unmounting takes it away.
  return {
    container: mounted.container,
    caughtErrors: mounted.caughtErrors,
    rerender: (next) => mounted.rerender(next),
    unmount: () => {
      mounted.unmount();
      seedRouteDraft(false, localStorage);
    },
  };
}

/**
 * Choose the populated fixture's item on a `list-detail` route that is already
 * open — #670 — by moving the hash, as a link would, and settle. `false` for a
 * route with no selection or no fixture item to select.
 */
export async function selectFixtureItem(route: RouteDefinition): Promise<boolean> {
  const id = SELECTIONS[route.id];
  if (route.selection === undefined || id === undefined) {
    return false;
  }
  await goToHash(hrefForSelection(route, id));
  return true;
}

/**
 * The Instance screen's sections the populated fixture lists — #3650. It is
 * connected, with a hosted-model port; it hands the shell no sync, statements
 * or blocks port, so Sync, Your data and account and Blocked riders are not
 * listed there (`views/InstanceView.test.tsx` lists them over ports that are).
 */
export const POPULATED_INSTANCE_SECTIONS: readonly InstanceSectionId[] = [
  'connection',
  'name',
  'devices',
  'card',
  'hosted-model',
];

/**
 * The selections a walk opens one by one on a route whose list is a list of
 * its own parts rather than of a rider's items — Settings' groups (#3642),
 * Files' jobs (#3648) and the connected Instance screen's sections (#3650) —
 * or `undefined` for any other route, whose walk reads the list and the
 * fixture's one selection (#670). A walk that read only the list, or only the
 * fixture's one selection, would read one part of several.
 *
 * `populated: false` is the empty walk, where the Instance screen is not
 * connected and so draws one flow and no sections: it has none to open.
 */
export function everySelection(
  route: RouteDefinition,
  populated = true,
): readonly string[] | undefined {
  switch (route.id) {
    case 'settings':
      return settingsGroups(EVERYTHING_OFFERED).map((group) => group.id);
    case 'transfer':
      return FILE_JOB_IDS;
    case 'instance':
      return populated ? POPULATED_INSTANCE_SECTIONS : undefined;
    default:
      return undefined;
  }
}

/**
 * Open each of {@link everySelection}'s selections in turn on the shell
 * already open at `route`, and call `visit` with each. `false`, having
 * visited nothing, for a route that has none.
 */
export async function visitEverySelection(
  route: RouteDefinition,
  visit: (id: string) => void | Promise<void>,
  populated = true,
): Promise<boolean> {
  const ids = everySelection(route, populated);
  if (ids === undefined) return false;
  for (const id of ids) {
    await goToHash(hrefForSelection(route, id));
    await visit(id);
  }
  return true;
}

/**
 * Move the open shell to `hash`, as a link would, and settle — #3642, for a
 * walk that opens every group of Settings over one mount.
 */
export async function goToHash(hash: string): Promise<void> {
  globalThis.location.hash = hash;
  globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
  await settled();
}

/** What one route of the walk found. */
export interface WalkedRoute {
  readonly mounted: Mounted;
  readonly views: readonly ViewButtons[];
  readonly violations: readonly string[];
}

/**
 * Open `route`, check it reached the view its fixture says it should, and
 * return what the one-primary rule found. The caller unmounts.
 */
export async function walkRoute(route: RouteDefinition, populated: boolean): Promise<WalkedRoute> {
  const mounted = await openRoute(route, populated);
  expect(document.querySelector('h1')?.textContent).toBe(route.title);

  const expectation = POPULATED[route.id];
  if (expectation.kind === 'fixture') {
    expect(
      document.querySelector(expectation.marker) !== null,
      `${route.id}: the fixture marker ${expectation.marker} should be ` +
        (populated ? 'present' : 'absent'),
    ).toBe(populated);
  }

  const views = buttonsByView(document);
  expect(views, 'the shell renders exactly one main').toHaveLength(1);
  return { mounted, views, violations: buttonHierarchyViolations(document) };
}
