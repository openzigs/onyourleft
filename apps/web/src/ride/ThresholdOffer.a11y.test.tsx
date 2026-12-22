// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The threshold-estimate offer, audited — #2307: in every state a rider can
 * meet it in (an estimate to answer, a refusal, each answer given, a browser
 * with no store), with `a11y/audit.ts`'s rules; its two answers named by what
 * they do; the answer to a press said once, live; and nothing focusable in a
 * refusal. No colour is new: the words are the page's ink and `oyl-muted`,
 * and the answer is `StatusMessage`'s, pairs `contrast.a11y.test.ts` holds in
 * both palettes.
 */

import { unixSeconds, watts, type Watts } from '@onyourleft/domain';
import { athleteId } from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis } from '../analysis/testing';
import { matchHash } from '../shell/routes';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { builtInRideFromQuery, startingPointBy } from '../workouts/built-in-ride';
import {
  AT_LEAST_NEXT_TEXT,
  NO_ESTIMATE_HEADING,
  RIDE_AGAIN_TEXT,
  type TestRideEstimate,
} from '../workouts/threshold-test-result';
import { THRESHOLD_OFFER_TEXT, ThresholdOffer } from './ThresholdOffer';

const OWNER = athleteId('athlete-a');
/** 3 December 2026, midday UTC: the clock a Set is dated by (#3689). */
const SET_AT = unixSeconds(1_796_299_200);

const ESTIMATE: TestRideEstimate = {
  test: 'ramp',
  estimate: {
    kind: 'estimate',
    thresholdPower: watts(247),
    basis: watts(329),
    windowSeconds: 60,
    multiplier: 0.75,
    range: { low: watts(230), high: watts(264) },
    caveats: [],
    presentSeconds: 60,
  },
};

const REFUSED: TestRideEstimate = {
  test: 'twenty-minute',
  estimate: {
    kind: 'refused',
    why: 'effort-too-short',
    riddenSeconds: 600,
    reason: 'The twenty minutes were not all ridden.',
  },
};

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function offer(
  given: TestRideEstimate,
  store = true,
): Promise<ReturnType<typeof stubAnalysis>> {
  const analysis = {
    ...stubAnalysis(OWNER, [], {
      id: OWNER,
      displayName: 'A',
      createdAt: unixSeconds(1),
      thresholdPower: watts(230),
    }),
    // #3689: the clock a Set is dated by.
    now: () => SET_AT,
  };
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      {/* As on the Ride screen: under the Live group's heading, beside the h3 result card. */}
      <h2>Live</h2>
      <ThresholdOffer
        offer={given}
        current={watts(230)}
        analysis={store ? analysis : undefined}
        onAccepted={() => undefined}
      />
    </main>,
  );
  await settle();
  return analysis;
}

const audit = (): string => formatViolations(auditAccessibility(document));

async function press(text: string): Promise<void> {
  const button = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => each.textContent === text,
  );
  if (button === undefined) throw new Error(`no button “${text}”`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
  await settle();
}

describe('the threshold-estimate offer — #2307', () => {
  it('shows an estimate above the threshold maximum without offering to set it, and says why', async () => {
    const high: TestRideEstimate = {
      ...ESTIMATE,
      estimate: {
        ...ESTIMATE.estimate,
        thresholdPower: watts(650),
      } as TestRideEstimate['estimate'],
    };
    const analysis = await offer(high);
    const section = document.querySelector('[data-oyl-threshold-offer]');
    expect(queryAll(section as HTMLElement, 'button').map((each) => each.textContent)).toEqual([
      THRESHOLD_OFFER_TEXT.keep(watts(230)),
    ]);
    expect(section?.querySelector('[data-oyl-threshold-too-high]')?.textContent).toBe(
      THRESHOLD_OFFER_TEXT.tooHigh(watts(650)),
    );
    // Still one primary on the offer, and the page still passes the audit.
    expect(queryAll(section as HTMLElement, PRIMARY_BUTTON_SELECTOR)).toHaveLength(1);
    expect(audit()).toBe('');
    await press(THRESHOLD_OFFER_TEXT.keep(watts(230)));
    expect(analysis.thresholdWrites).toHaveLength(0);
  });

  it('offers to set an estimate at the maximum itself', async () => {
    await offer({
      ...ESTIMATE,
      estimate: {
        ...ESTIMATE.estimate,
        thresholdPower: watts(600),
      } as TestRideEstimate['estimate'],
    });
    expect(
      queryAll(document, 'button').some(
        (each) => each.textContent === THRESHOLD_OFFER_TEXT.accept(watts(600)),
      ),
    ).toBe(true);
  });

  it('offers an estimate with two answers named by what they do, under its own heading', async () => {
    await offer(ESTIMATE);
    const section = document.querySelector('[data-oyl-threshold-offer]');
    expect(section?.getAttribute('aria-labelledby')).toBe(section?.querySelector('h3')?.id);
    expect(queryAll(section as HTMLElement, 'button').map((each) => each.textContent)).toEqual([
      'Set my threshold to 247 W',
      THRESHOLD_OFFER_TEXT.keep(watts(230)),
    ]);
    expect(section?.querySelectorAll('[role="status"]')).toHaveLength(0);
    expect(audit()).toBe('');
  });

  it('says the answer to Accept once, live, and offers nothing more', async () => {
    await offer(ESTIMATE);
    await press('Set my threshold to 247 W');
    const said = queryAll(document, '[role="status"]');
    expect(said).toHaveLength(1);
    // The owner's ruling of 2026-11-07 (b): the sentence alone, no "Done:" before it.
    expect(said[0]?.textContent).toBe(THRESHOLD_OFFER_TEXT.accepted(watts(247)));
    expect(queryAll(document, 'button')).toHaveLength(0);
    // The question as it was asked, not the answer: the threshold before.
    expect(document.body.textContent).toContain('(it is 230 W now)');
    expect(audit()).toBe('');
  });

  it('writes once when Accept is pressed twice before the screen has re-rendered', async () => {
    const analysis = await offer(ESTIMATE);
    const accept = queryAll<HTMLButtonElement>(document, 'button').find(
      (each) => each.textContent === 'Set my threshold to 247 W',
    );
    await act(async () => {
      accept?.click();
      accept?.click();
      await Promise.resolve();
    });
    await settle();
    expect(analysis.thresholdWrites).toHaveLength(1);
  });

  it.each([
    ['ramp', 'ramp-test'],
    ['twenty-minute', 'twenty-minute-test'],
  ] as const)(
    'Set stores which test the number came from, a %s test as %s, dated by the clock — #3689',
    async (test, how) => {
      const analysis = await offer({ ...ESTIMATE, test });
      await press('Set my threshold to 247 W');
      expect(analysis.thresholdWrites.map((each) => each.setBy)).toEqual([{ how, at: SET_AT }]);
    },
  );

  it('says the answer to Keep once, live, and writes nothing', async () => {
    const analysis = await offer(ESTIMATE);
    await press(THRESHOLD_OFFER_TEXT.keep(watts(230)));
    // The owner's ruling of 2026-11-07 (b): the sentence alone, no "Done:" before it.
    expect(queryAll(document, '[role="status"]').map((each) => each.textContent)).toEqual([
      THRESHOLD_OFFER_TEXT.kept,
    ]);
    expect(analysis.thresholdWrites).toEqual([]);
    expect(audit()).toBe('');
  });

  it('says a test made no estimate under its own heading, with links on and nothing to accept — #3687', async () => {
    await offer(REFUSED);
    const section = document.querySelector<HTMLElement>('[data-oyl-threshold-offer]');
    const heading = section?.querySelector('h3');
    expect(heading?.textContent).toBe(NO_ESTIMATE_HEADING);
    expect(section?.getAttribute('aria-labelledby')).toBe(heading?.id);
    expect(section?.textContent).toContain(
      'The estimate needs all 20 minutes, and you rode 10 of them.',
    );
    expect(section?.textContent).not.toMatch(/fail/i);
    // The ways on are links, each with an address; nothing is a button or a field.
    const links = queryAll<HTMLAnchorElement>(section ?? document, 'a');
    expect(links.map((each) => each.textContent)).toEqual([
      'Try the ramp test next time: it needs no pacing',
      'Ride the 20-minute test again another day',
    ]);
    for (const link of links) expect(link.getAttribute('href')).toMatch(/^#\/ride\?/);
    expect(queryAll(document, 'button, input')).toHaveLength(0);
    expect(queryAll(document, '[role="status"], [aria-live]')).toHaveLength(0);
    expect(audit()).toBe('');
  });

  describe('a test with gaps: the threshold as it stands, and one primary — D3, #3835', () => {
    const gapped = (gap: 'app-paused' | 'sensor-quiet', salvage: boolean): TestRideEstimate => ({
      test: 'ramp',
      gap,
      estimate: {
        kind: 'refused',
        why: 'power-dropout',
        riddenSeconds: 949,
        reason: 'The peak minute had a gap.',
        peakWindow: { from: 1410, to: 1470 },
        ...(salvage
          ? { salvage: { thresholdPower: watts(268), basis: watts(357.5), windowSeconds: 60 } }
          : {}),
      },
    });
    const cases = [
      { name: 'the app paused', offer: gapped('app-paused', false), primary: RIDE_AGAIN_TEXT },
      {
        name: 'the sensor went quiet',
        offer: gapped('sensor-quiet', false),
        primary: 'Check the sensor’s battery and connection, then ride it again',
      },
      { name: 'a salvage', offer: gapped('sensor-quiet', true), primary: RIDE_AGAIN_TEXT },
      {
        name: 'any other refusal',
        offer: REFUSED,
        primary: 'Try the ramp test next time: it needs no pacing',
      },
    ];

    it.each(cases)('$name: says the threshold stays, with one primary link', async (each) => {
      await offer(each.offer);
      const section = document.querySelector<HTMLElement>('[data-oyl-threshold-offer]');
      expect(section?.textContent).toContain('Your threshold stays 230 W.');
      const primaries = queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR);
      expect(primaries.map((primary) => primary.textContent)).toEqual([each.primary]);
      expect(primaries[0]?.getAttribute('role') ?? primaries[0]?.tagName.toLowerCase()).toBe('a');
      expect(audit()).toBe('');
    });

    it('a salvage is a sentence that says probably low, never a reading', async () => {
      await offer(gapped('app-paused', true));
      const salvage = document.querySelector('[data-oyl-threshold-salvage]');
      expect(salvage?.textContent).toContain('about 268 W, but that is probably low');
      expect(document.querySelector('[data-oyl-threshold-reading], .oyl-reading')).toBeNull();
      expect(audit()).toBe('');
    });
  });

  it('says the reading with "about", and the three facts as a description list — #3687', async () => {
    await offer(ESTIMATE);
    const reading = document.querySelector('[data-oyl-threshold-reading]');
    expect(reading?.textContent).toBe('Estimate about 247 W');
    const terms = queryAll(document, '[data-oyl-threshold-offer] dl > dt').map(
      (each) => each.textContent,
    );
    expect(terms).toEqual([
      THRESHOLD_OFFER_TEXT.workedOutTerm,
      THRESHOLD_OFFER_TEXT.howSureTerm,
      THRESHOLD_OFFER_TEXT.changesTerm,
    ]);
    expect(queryAll(document, '[data-oyl-threshold-offer] dl > dd')).toHaveLength(3);
    expect(audit()).toBe('');
  });

  it('offers an at-least result with its floor, no range, and Set writes the floor — #3687', async () => {
    const analysis = await offer({
      test: 'ramp',
      estimate: {
        ...ESTIMATE.estimate,
        kind: 'at-least',
        thresholdPower: watts(225),
        basis: watts(300),
        range: { low: watts(225), high: undefined },
      } as TestRideEstimate['estimate'],
    });
    expect(document.querySelector('[data-oyl-threshold-reading]')?.textContent).toBe(
      'Estimate at least 225 W',
    );
    expect(document.body.textContent).toContain('Your threshold is at least 225 W.');
    expect(document.body.textContent).not.toContain(THRESHOLD_OFFER_TEXT.howSureTerm);
    expect(document.body.textContent).toContain(AT_LEAST_NEXT_TEXT);
    await press('Set my threshold to 225 W');
    expect(analysis.thresholdWrites).toEqual([
      {
        thresholdPower: 225,
        thresholdHeartRate: undefined,
        setBy: { how: 'ramp-test', at: SET_AT },
      },
    ]);
    expect(audit()).toBe('');
  });

  it('a write that fails shows the warning, once, and the threshold is as it was', async () => {
    const base = stubAnalysis(OWNER, [], {
      id: OWNER,
      displayName: 'A',
      createdAt: unixSeconds(1),
      thresholdPower: watts(230),
    });
    const refusing = {
      ...base,
      store: {
        ...base.store,
        setAthleteThresholds: () => Promise.reject(new Error('quota')),
      },
    };
    mounted = await mount(
      <main>
        <h1>Ride</h1>
        <h2>Live</h2>
        <ThresholdOffer
          offer={ESTIMATE}
          current={watts(230)}
          analysis={refusing}
          onAccepted={() => undefined}
        />
      </main>,
    );
    await settle();
    await press('Set my threshold to 247 W');
    expect(document.body.textContent).toContain(THRESHOLD_OFFER_TEXT.failed);
    expect((await refusing.store.getAthlete(OWNER))?.thresholdPower).toBe(230);
    expect(audit()).toBe('');
  });

  it('says so where there is no store to write the answer to', async () => {
    await offer(ESTIMATE, false);
    expect(document.body.textContent).toContain(THRESHOLD_OFFER_TEXT.noStore);
    expect(queryAll(document, 'button')).toHaveLength(0);
    expect(audit()).toBe('');
  });
});

describe('a way on from a starting point is pressed on as the app’s own — #3687', () => {
  const FROM_A_STARTING_POINT: TestRideEstimate = {
    ...REFUSED,
    against: { watts: 200, by: 'starting-point' },
  };

  function againLink(): HTMLAnchorElement {
    const link = queryAll<HTMLAnchorElement>(document, '[data-oyl-threshold-offer] a').find(
      (each) => each.textContent === 'Ride the 20-minute test again another day',
    );
    if (link === undefined) throw new Error('no link to ride it again');
    return link;
  }

  /** Who chose the starting point of the ride the address now asks for. */
  function chosenBy(): 'app' | 'link' | undefined {
    const ride = builtInRideFromQuery(matchHash(globalThis.location.hash).query);
    return ride === undefined ? undefined : startingPointBy(ride, globalThis.history.state);
  }

  it('a plain press marks the entry as the app’s, at the starting point it was ridden from', async () => {
    await offer(FROM_A_STARTING_POINT);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    await act(async () => {
      againLink().dispatchEvent(click);
      await Promise.resolve();
    });
    expect(click.defaultPrevented).toBe(true);
    expect(globalThis.location.hash).toContain('from=200');
    expect(chosenBy()).toBe('app');
  });

  it.each(['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const)(
    'a press with %s is left to the browser, and leaves no mark',
    async (modifier) => {
      globalThis.location.hash = '#/';
      globalThis.history.replaceState(null, '');
      await offer(FROM_A_STARTING_POINT);
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true });
      await act(async () => {
        againLink().dispatchEvent(click);
        await Promise.resolve();
      });
      expect(click.defaultPrevented).toBe(false);
      expect(globalThis.history.state ?? null).toBeNull();
    },
  );
});

describe('the number big, and Set the one primary — Owner decision D2, #3834', () => {
  async function drawn(props: { current?: Watts | undefined; primary?: boolean }): Promise<void> {
    mounted = await mount(
      <main>
        <h1>Ride</h1>
        <h2>Live</h2>
        <ThresholdOffer
          offer={ESTIMATE}
          current={props.current}
          analysis={stubAnalysis(OWNER, [])}
          onAccepted={() => undefined}
          {...(props.primary === undefined ? {} : { primary: props.primary })}
        />
      </main>,
    );
    await settle();
  }

  it('draws the estimate at the metric cards’ size, Set as the primary, Keep naming the threshold now', async () => {
    await drawn({ current: watts(230) });
    const reading = document.querySelector('[data-oyl-threshold-reading] .oyl-reading');
    expect(reading?.classList).toContain('oyl-reading--metric');
    expect(reading?.textContent).toBe('247 W');
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR).map((each) => each.textContent)).toEqual([
      'Set my threshold to 247 W',
    ]);
    expect(queryAll(document, 'button').map((each) => each.textContent)).toEqual([
      'Set my threshold to 247 W',
      'Keep 230 W',
    ]);
    expect(audit()).toBe('');
  });

  it('with no threshold set, the second answer says it stays unset', async () => {
    await drawn({ current: undefined });
    expect(queryAll(document, 'button').map((each) => each.textContent)).toEqual([
      'Set my threshold to 247 W',
      'Leave my threshold unset',
    ]);
    expect(audit()).toBe('');
  });

  it('beside a new ride (primary off), nothing in it is primary', async () => {
    await drawn({ current: watts(230), primary: false });
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)).toHaveLength(0);
    expect(queryAll(document, 'button')).toHaveLength(2);
    expect(audit()).toBe('');
  });
});
