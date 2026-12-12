// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The ways to Find your threshold from where a rider looks for their
 * threshold — #3688. The Analysis screen's "Your thresholds", directly under
 * the threshold power field; and Settings → You's "Your thresholds" (#3645's
 * section). Each is a link whose words are the title of the screen it opens,
 * the name the owner kept on #3676 (question 4, ruled 2026-12-03).
 *
 * ⚠️ The Analysis half was PR #3723, which merged into its stacked base after
 * that base had itself merged, so it never reached `main`. It is here again.
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { athleteId, type AthleteRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { stubAnalysis } from '../analysis/testing';
import { FIND_THRESHOLD_ROUTE, hrefFor, matchHash, routeById } from '../shell/routes';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { AnalysisView } from './AnalysisView';
import { SettingsView, THRESHOLDS_ARE_ON_ANALYSIS, THRESHOLDS_LINK_TEXT } from './SettingsView';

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

async function settingsYou() {
  mounted = await mount(
    <SettingsView
      selection="you"
      units="metric"
      onUnitsChange={() => undefined}
      onRiderMassChange={() => undefined}
    />,
  );
  const section = document.querySelector('[aria-labelledby="oyl-thresholds-pointer-heading"]');
  const link =
    [...(section?.querySelectorAll<HTMLElement>('a') ?? [])].find(
      (each) => each.getAttribute('href') === hrefFor(FIND_THRESHOLD_ROUTE),
    ) ?? null;
  return { section, link };
}

/** Whether `a` comes before `b` in the document, which is the reading order. */
function before(a: Element | null, b: Element | null): boolean {
  if (a === null || b === null) return false;
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The route a link's `href` opens, as the shell resolves it. */
function routeOf(link: Element | null) {
  return matchHash(link?.getAttribute('href') ?? '').route;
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
    const route = routeOf(link);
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

describe('Find your threshold in Settings → You — #3688', () => {
  it('follows the link to Analysis with a link to the screen, and keeps the section to one line', async () => {
    const { section, link } = await settingsYou();
    expect(link?.tagName).toBe('A');
    expect(link?.textContent).toBe('Find your threshold');
    // A paragraph of its own, holding the link and nothing else: #1013's one
    // line of explanation per section stays #3645's sentence.
    expect(link?.closest('p')?.textContent).toBe('Find your threshold');
    expect(
      [...(section?.querySelectorAll('p') ?? [])]
        .filter((each) => each.querySelector('a') === null)
        .map((each) => each.textContent),
    ).toEqual([THRESHOLDS_ARE_ON_ANALYSIS]);
    // After #3645's link to Analysis, which stays first and unchanged.
    const links = [...(section?.querySelectorAll('a') ?? [])];
    expect(links.map((each) => each.textContent)).toEqual([
      THRESHOLDS_LINK_TEXT,
      'Find your threshold',
    ]);
    expect(links[0]?.getAttribute('href')).toBe(hrefFor(routeById('analysis')));
    // Links and nothing else: no control, no button.
    expect(section?.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
  });

  it('lands on a screen whose h1 is the link’s own words', async () => {
    const { link } = await settingsYou();
    const route = routeOf(link);
    expect(route.id).toBe('find-threshold');
    expect(route.title).toBe(link?.textContent);
  });

  it('has the same words as the Analysis link', async () => {
    const inSettings = (await settingsYou()).link?.textContent;
    mounted?.unmount();
    const onAnalysis = (await analysis(ATHLETE)).link?.textContent;
    expect(inSettings).toBeDefined();
    expect(inSettings).toBe(onAnalysis);
  });
});
