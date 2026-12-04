// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The ways to Find your threshold from where a rider looks for their
 * threshold — #3688. The Analysis screen's "Your thresholds", directly under
 * the threshold power field; and (from #3683) the Ride screen's no-threshold
 * sentence. Every one is a link whose words are the title of the screen it
 * opens, the name the owner kept on #3676 (question 4, ruled 2026-12-03).
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { athleteId, type AthleteRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { stubAnalysis } from '../analysis/testing';
import { FIND_THRESHOLD_ROUTE, hrefFor, matchHash } from '../shell/routes';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { AnalysisView } from './AnalysisView';

const OWNER = athleteId('athlete-a');

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

const ATHLETE = {
  id: OWNER,
  displayName: 'A',
  createdAt: unixSeconds(1),
  thresholdPower: watts(220),
} as AthleteRecord;

async function analysis(athlete?: AthleteRecord) {
  const port = stubAnalysis(OWNER, [], athlete);
  mounted = await mount(<AnalysisView port={port} />);
  await settle();
  await settle();
  const section = document.querySelector('[aria-labelledby="oyl-thresholds-heading"]');
  const link = section?.querySelector<HTMLElement>('[data-oyl-find-threshold-link] a') ?? null;
  return { port, section, link };
}

/** Whether `a` comes before `b` in the document, which is the reading order. */
function before(a: Element | null, b: Element | null): boolean {
  if (a === null || b === null) return false;
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('Find your threshold beside the threshold power field — #3688', () => {
  it('is a link to the screen, named by the screen’s title, between the power and heart-rate fields', async () => {
    const { section, link } = await analysis(ATHLETE);
    expect(link?.tagName).toBe('A');
    expect(link?.getAttribute('href')).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
    expect(link?.textContent).toBe('Find your threshold');
    expect(link?.closest('p')?.textContent).toBe('Don’t know it? Find your threshold');
    expect(section?.contains(link ?? null)).toBe(true);
    expect(before(document.querySelector('#oyl-threshold-power'), link)).toBe(true);
    expect(before(link, document.querySelector('#oyl-threshold-heart-rate'))).toBe(true);
  });

  it('lands on a screen whose h1 is the link’s own words', async () => {
    const { link } = await analysis(ATHLETE);
    const { route } = matchHash(link?.getAttribute('href') ?? '');
    expect(route.id).toBe('find-threshold');
    // The shell renders a route's title as its h1 (`routes.a11y.test.tsx`).
    expect(route.title).toBe(link?.textContent);
  });

  it('pressing it by keyboard saves nothing', async () => {
    const { port, link } = await analysis(ATHLETE);
    if (link === null) throw new Error('no link');
    await activateWithKeyboard(link);
    await settle();
    expect(port.thresholdWrites).toEqual([]);
    expect(globalThis.location.hash).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
  });

  it('says the same with an assumed threshold', async () => {
    const { link } = await analysis(undefined);
    expect(link?.closest('p')?.textContent).toBe('Don’t know it? Find your threshold');
  });
});
