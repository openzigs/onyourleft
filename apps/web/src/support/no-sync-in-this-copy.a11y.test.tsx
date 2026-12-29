// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #5059: no screen of the copy that opens in a browser says it can sync, or
 * that a server keeps a rider's rides. It is offered no sync (ADR 0047 D-11),
 * so a rider who believed one would take their only copy for one of two.
 *
 * Every route is read, whole — folded help and unchosen parts too — with an
 * instance connected and with none, as `a11y/route-sentences.a11y.test.tsx`
 * reads them; then what no fixture reaches: the Sync section, and what is said
 * after a press. The same walk in an ordinary build finds the sentences, so
 * the reader is known to see them.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { athleteId } from '@onyourleft/store';
import type { StoreHarness } from '@onyourleft/store/testing';

import { WEB_BUILD_TEXT } from '../instance/instance-pin';
import { scriptedInstance } from '../instance/testing';
import { documentRemoved } from '../rider-text/DocumentsPanel';
import { goalsWords, noteWords } from '../rider-text/words';
import { ALL_ROUTES, hrefForSelection, routeById, type RouteDefinition } from '../shell/routes';
import {
  everySelection,
  openRoute,
  selectFixtureItem,
  visitEverySelection,
} from '../testing/hierarchy-walk';
import { mount, settle, type Mounted } from '../testing/mount';
import { sentencesIn } from '../testing/route-sentences';
import { emptyTransferPort } from '../testing/transfer-port';
import { recentlyDeletedText } from '../library/RecentlyDeleted';
import { stubLibrary } from '../library/testing';
import { ActivitiesView } from '../views/ActivitiesView';
import { InstanceView } from '../views/InstanceView';
import { nothingDeletedText } from '../views/StatementsPanel';
import { replanDisclosure, replanDisclosureSentences } from '../workout/replan-disclosure';

/** What a rider could take for a promise that their rides are, or will be, somewhere else too. */
const PROMISE =
  /\bsync|\bcop(?:y|ies|ied) (?:of your rides|rides|to it)|(?:kept|are) on (?:your|the) instance|and on the instance|goes there too|between your devices|once your instance has it|your rides and anything else go/i;

/** The one thing this copy says of a sync. */
const DENIAL = 'This copy cannot sync your rides with an instance.';

const promises = (sentences: readonly string[]): string[] =>
  sentences.filter((sentence) => PROMISE.test(sentence.replaceAll(DENIAL, '')));

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;
afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
  vi.unstubAllEnvs();
});

/** Every sentence on a route, and on each of its parts. */
async function said(
  route: RouteDefinition,
  connected: boolean,
  channel: string,
): Promise<readonly string[]> {
  vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
  const transfer = await emptyTransferPort({ withRide: route.id === 'transfer' });
  harness = transfer.harness;
  mounted = await openRoute(route, connected, undefined, { transfer: transfer.port });
  expect(document.querySelector('h1')?.textContent).toBe(route.title);
  const sentences = new Set(sentencesIn(document.body));
  if (everySelection(route, connected) !== undefined) {
    await visitEverySelection(
      route,
      () => {
        for (const sentence of sentencesIn(document.body)) sentences.add(sentence);
      },
      connected,
    );
  } else if (connected && (await selectFixtureItem(route))) {
    for (const sentence of sentencesIn(document.body)) sentences.add(sentence);
  }
  return [...sentences];
}

describe('no screen of the browser copy promises a sync — #5059', () => {
  for (const connected of [false, true]) {
    for (const route of ALL_ROUTES) {
      it(`${route.id}, ${connected ? 'an instance connected' : 'no instance'}`, async () => {
        const sentences = await said(route, connected, 'web');
        expect(sentences.length).toBeGreaterThan(0);
        expect(promises(sentences)).toEqual([]);
      });
    }
  }

  it('control: the same reading finds the promises an ordinary build makes', async () => {
    for (const id of ['about', 'instance', 'settings', 'activities'] as const) {
      const sentences = await said(routeById(id), true, '');
      expect(promises(sentences), id).not.toEqual([]);
      mounted?.unmount();
      await harness?.destroy();
      harness = undefined;
    }
  });

  it('says on About that this copy cannot, and nothing of what a server would hold', async () => {
    const about = await said(routeById('about'), true, 'web');
    expect(about.join(' ')).toContain(DENIAL);
    expect(about.join(' ')).toContain('your heart rate or your position nowhere. The one');
  });
});

describe('what no fixture above reaches, in the browser copy — #5059', () => {
  const closed = {
    availability: () => ({ kind: 'closed', text: WEB_BUILD_TEXT }) as const,
  };

  it('the Instance screen’s Sync row and section say it cannot, and why', async () => {
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', 'web');
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true }).port}
        sync={closed as never}
        selection="sync"
      />,
    );
    await settle();
    await settle();
    const sentences = sentencesIn(document.body);
    expect(document.querySelector('#oyl-instance-section-sync')?.textContent).toBe(DENIAL);
    expect(sentences.join(' ')).toContain(WEB_BUILD_TEXT);
    // The row and the section are named Sync, and say this of it.
    expect(
      promises(sentences.map((sentence) => sentence.replace('Not synced: ', ''))).filter(
        (sentence) => sentence !== 'Sync',
      ),
    ).toEqual([]);
  });

  it('a ride that is not here is not said to wait for a sync', async () => {
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', 'web');
    mounted = await mount(
      <ActivitiesView library={stubLibrary(athleteId('athlete-a'), [])} selected="gone" />,
    );
    await settle();
    await settle();
    expect(document.body.textContent).toContain('No ride with that address');
    expect(promises(sentencesIn(document.body))).toEqual([]);
  });

  it('nor is a workout that is not here', async () => {
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', 'web');
    const route = routeById('workouts');
    mounted = await openRoute(route, true, undefined, undefined, hrefForSelection(route, 'gone'));
    expect(document.body.textContent).toContain('only on another of your devices.');
    expect(promises(sentencesIn(document.body))).toEqual([]);
  });

  it('what is said after a press, over deleted rides and beside re-plans', () => {
    const lines = (): string[] => [
      goalsWords().saved,
      goalsWords().cleared,
      noteWords().cleared,
      documentRemoved('Base plan.md'),
      nothingDeletedText(),
      recentlyDeletedText(),
      ...replanDisclosureSentences(replanDisclosure()),
    ];
    // Each says one in an ordinary build, re-plans in two of their sentences.
    expect(promises(lines())).toHaveLength(8);
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', 'web');
    expect(promises(lines())).toEqual([]);
  });
});
