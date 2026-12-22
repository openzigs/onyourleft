// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A Delivery round on the HUD — #1812: rendered by the HUD the game mounts
 * and read back from its text, the way a screen reader reads it — each field
 * as its term and its definition, and the one live region as the sentence
 * the announcer's core produced. Audited at each state.
 */

import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it as vitestIt, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { auditAccessibility, formatViolations } from '../../a11y/audit';
import { mount, type Mounted } from '../../testing/mount';
import {
  endRound,
  recordDelivery,
  recordMiss,
  roundTally,
  startRound,
  type Round,
} from '../delivery/round';
import { atStartLine } from '../simulation';

import { INITIAL_ANNOUNCER, announce, type AnnouncerState } from './announce';
import { DEFAULT_ANNOUNCEMENTS } from './announce-preference';
import {
  NOTHING_OWED,
  deliveryEvents,
  deliverySpoken,
  oweCrash,
  oweRoundChange,
  oweRoundOver,
  type DeliveryOwed,
} from './delivery-announce';
import type { DeliveryHud } from './fields';
import { DEFAULT_HUD_LAYOUT, type HudLayoutPreference } from './hud-layout-preference';
import { HudPanel } from './HudPanel';

let mounted: Mounted | undefined;

/**
 * #4487: **a case that times out does not take the next case with it.** On CI
 * (run 49937413410) "is absent from an ordinary ride" timed out inside its
 * second `mount`, and that mount went on to finish after the teardown: its HUD
 * stayed in the document, so the next case read two HUDs' labels and the one
 * after it the wrong live region.
 *
 * As `model-pacer-wiring.test.tsx` (#4257) and `group-ride-wiring.test.tsx`
 * (#4432) have it:
 *
 * - **the case's own body is kept** ({@link it}), and the teardown waits for
 *   it ({@link leaveCase}), so the next case starts only once it has stopped;
 * - **it stops at its next step**: once its teardown has begun
 *   ({@link caseOver}), {@link show} and {@link showAgain} throw rather than
 *   render again.
 */
let caseOver = false;
/** The body of the case that is running, or of the last one that ran. */
let caseBody: Promise<unknown> = Promise.resolve();

/** Throws in a case whose teardown has begun: before each render, and after it. */
function stillShowing(): void {
  if (caseOver) throw new Error('the case that took this step has ended');
}

/** Vitest's `it`, keeping the case's body so that its teardown can wait for it (#4487). */
function it(name: string, body: () => Promise<void>): void {
  vitestIt(name, () => {
    const running = body();
    caseBody = running.catch(() => undefined);
    return running;
  });
}

/** Mount the HUD for a case, as {@link mount} does, unless the case has ended. */
async function show(element: JSX.Element): Promise<Mounted> {
  stillShowing();
  const shown = await mount(element);
  stillShowing();
  return shown;
}

/** Render the case's HUD again, as {@link Mounted.rerender} does, unless the case has ended. */
async function showAgain(element: JSX.Element): Promise<void> {
  stillShowing();
  if (mounted === undefined) throw new Error('the case has no HUD to render again');
  await mounted.rerender(element);
  stillShowing();
}

/** Leave a case's HUD: unmounted, nothing left in the document, the clock real. */
function leaveScreen(): void {
  caseOver = true;
  mounted?.unmount();
  mounted = undefined;
  // A mount the case had not finished is not in `mounted` yet: its container goes too.
  document.body.replaceChildren();
  vi.useRealTimers();
}

/**
 * Leave the case: at once, so the teardown is never left undone, then wait
 * for a body a timeout left running, and leave again whatever it did on its
 * way to its next step (#4487).
 */
async function leaveCase(): Promise<void> {
  leaveScreen();
  await caseBody;
  leaveScreen();
}

beforeEach(() => {
  caseOver = false;
});
afterEach(leaveCase);

function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 20; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return routeProfile(points);
}

const PROFILE = route();

/** The HUD's round, with the score a ride with no crash in it has: its deliveries. */
/** #2453: the next house the panel is handed unless a case says otherwise. */
const NEXT: DeliveryHud['next'] = { side: 'right', metres: 85 };

/** #2514: the HUD as a round drew it before the game strip, once the rider chose it. */
const EVERYTHING: HudLayoutPreference = { ...DEFAULT_HUD_LAYOUT, delivery: 'everything' };

function panel(
  delivery: (Omit<DeliveryHud, 'score' | 'next'> & Partial<Pick<DeliveryHud, 'next'>>) | undefined,
  announcement = '',
  layout?: HudLayoutPreference,
): JSX.Element {
  return (
    <main>
      <h1>Ride</h1>
      <HudPanel
        profile={PROFILE}
        state={atStartLine(PROFILE)}
        cadence={{ value: 88, live: true }}
        heartRate={{ value: 150, live: true }}
        onPause={() => undefined}
        onEnd={() => undefined}
        paused={false}
        announcement={announcement}
        layout={layout}
        delivery={
          delivery === undefined
            ? undefined
            : { next: NEXT, ...delivery, score: roundTally(delivery.round).score }
        }
      />
    </main>
  );
}

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The field labelled `label`, as a screen reader hears it: its term, then its definition. */
function field(label: string): string | undefined {
  const found = [...document.querySelectorAll('.oyl-hud__field')].find(
    (each) => text(each.querySelector('dt')) === label,
  );
  return found === undefined
    ? undefined
    : `${text(found.querySelector('dt'))} ${text(found.querySelector('dd'))}`;
}

/** The HUD's one live region. */
function region(): Element | null {
  return document.querySelector('[data-oyl-announcer="hud"]');
}

const WEEK = { day: 2, houses: 6, score: 6 } as const;

/** The caller's loop, once: offer what is owed, take what the core said into the region. */
function heard(
  owed: DeliveryOwed,
  state: AnnouncerState,
  now: number,
): { readonly owed: DeliveryOwed; readonly state: AnnouncerState; readonly sentence: string } {
  const said = announce(state, {
    now,
    readings: [],
    events: deliveryEvents(owed),
    // #1812: Delivery follows the setting, so announcements on, every reading never.
    preference: {
      ...DEFAULT_ANNOUNCEMENTS,
      enabled: true,
      powerEverySeconds: 'never',
      distanceEvery: 'never',
    },
  });
  return {
    owed: deliverySpoken(owed, said.kind),
    state: said.state,
    sentence: said.sentence ?? '',
  };
}

describe('a Delivery round on the HUD — #1812', () => {
  it('shows the houses left with the delivered and missed counts, and the score with the day, and audits clean', async () => {
    const round = recordMiss(recordDelivery(startRound(6), 0), 1);
    mounted = await show(panel({ round, week: WEEK }));
    expect(field('Houses')).toBe('Houses 4 left 1 delivered, 1 missed');
    expect(field('Score')).toBe('Score 1 Day 2 of 7');
    // In the secondary readings, where a screen reader meets them after the ride's own.
    const secondary = document.querySelector('[aria-label="Ride readings"]');
    expect(text(secondary)).toContain('Houses');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('says how far the next house is and which side it stands, follows it, and dashes it once none is left — #2453', async () => {
    const round = startRound(6);
    mounted = await show(panel({ round, week: WEEK }));
    expect(field('Next house')).toBe('Next house 85 m on the right');
    expect(formatViolations(auditAccessibility(document))).toBe('');
    await showAgain(panel({ round, week: WEEK, next: { side: 'left', metres: 12.4 } }));
    expect(field('Next house')).toBe('Next house 12 m on the left');
    await showAgain(panel({ round, week: WEEK, next: undefined }));
    expect(field('Next house')).toBe('Next house — m');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('says “Throw now, on the right” inside the house’s window, as a screen reader reads it, and audits clean — #2513', async () => {
    const round = startRound(6);
    mounted = await show(panel({ round, week: WEEK, next: { side: 'right', metres: 3 } }));
    expect(field('Next house')).toBe('Next house 3 m on the right');
    await showAgain(panel({ round, week: WEEK, next: { side: 'right', metres: 0 } }));
    expect(field('Next house')).toBe('Next house Throw now, on the right');
    // Set as a word (#259), so it fits its track as the outcome words do.
    const value = [...document.querySelectorAll('.oyl-hud__field')]
      .find((each) => text(each.querySelector('dt')) === 'Next house')
      ?.querySelector('.oyl-hud__value');
    expect(value?.classList.contains('oyl-hud__value--word')).toBe(true);
    expect(formatViolations(auditAccessibility(document))).toBe('');
    await showAgain(panel({ round, week: WEEK, next: { side: 'left', metres: 0 } }));
    expect(field('Next house')).toBe('Next house Throw now, on the left');
    // The one live region says nothing of it: the field is read where it stands.
    expect(text(region())).toBe('');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('changes the rendered counts when a parcel lands — the text, not only the state', async () => {
    const round = startRound(6);
    mounted = await show(panel({ round, week: WEEK }));
    expect(field('Houses')).toBe('Houses 6 left 0 delivered, 0 missed');
    expect(field('Score')).toBe('Score 0 Day 2 of 7');
    await showAgain(panel({ round: recordDelivery(round, 0), week: WEEK }));
    expect(field('Houses')).toBe('Houses 5 left 1 delivered, 0 missed');
    expect(field('Score')).toBe('Score 1 Day 2 of 7');
  });

  it('on a level, says no day of the week under the score, and “Crashed” as any round does, and audits clean — #2970', async () => {
    const round = startRound(7);
    mounted = await show(panel({ round, week: { ...WEEK, day: 1 }, onLevel: true }));
    expect(field('Houses')).toBe('Houses 7 left 0 delivered, 0 missed');
    expect(field('Score')).toBe('Score 0');
    expect(formatViolations(auditAccessibility(document))).toBe('');
    // Down, "Crashed" under the score as on any round.
    await showAgain(panel({ round, week: WEEK, onLevel: true, crashed: true }));
    expect(field('Score')).toBe('Score 0 Crashed');
    // The week's own round still has its day.
    await showAgain(panel({ round, week: WEEK, onLevel: false }));
    expect(field('Score')).toBe('Score 0 Day 2 of 7');
  });

  it('is absent from an ordinary ride, whose HUD is unchanged', async () => {
    // #4303: the text compared below includes the HUD's *Clock*, which reads
    // the device's time (`design/time-of-day.ts`). Frozen here, so the two
    // mounts cannot differ by the time of day. Only `Date`: the timers React
    // and the hook schedule stay real.
    //
    // #4487: frozen half a minute from the minute's turn, and never at its
    // last millisecond. The hook re-reads the clock when the minute turns,
    // which a frozen clock never does: at 59.999 s it re-read, and re-rendered
    // the HUD, every millisecond. `act` returns only once a pass leaves no
    // render queued, so on a loaded runner, where a render takes longer than
    // that millisecond, the second mount never returned (run 49937413410:
    // 5,009 ms, timed out). Half a minute away, the hook's timer cannot fire
    // within the case.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 12, 18, 46, 30, 0));
    const labels = (): string[] =>
      [...document.querySelectorAll('.oyl-hud__field dt')].map((each) => text(each));
    mounted = await show(panel(undefined));
    const ordinary = { labels: labels(), text: text(document.querySelector('.oyl-hud')) };
    expect(field('Houses')).toBeUndefined();
    expect(field('Score')).toBeUndefined();
    expect(document.querySelector('.oyl-hud__field--delivery')).toBeNull();
    mounted.unmount();
    // The same HUD with a round, drawn as everything (#2514): the round's
    // fields, last, and nothing else changed.
    mounted = await show(panel({ round: startRound(6), week: WEEK }, '', EVERYTHING));
    expect(labels()).toEqual([...ordinary.labels, 'Houses', 'Next house', 'Score']);
    for (const each of document.querySelectorAll('.oyl-hud__field--delivery')) {
      each.remove();
    }
    expect(text(document.querySelector('.oyl-hud'))).toBe(ordinary.text);
  });

  it('draws the game strip by default: power, speed and the round’s own, and no route panel — #2514', async () => {
    const labels = (): string[] =>
      [...document.querySelectorAll('.oyl-hud__field dt')].map((each) => text(each));
    mounted = await show(panel({ round: startRound(6), week: WEEK }));
    expect(labels()).toEqual(['Power', 'Speed', 'Houses', 'Next house', 'Score']);
    expect(document.querySelector('.oyl-hud')?.classList.contains('oyl-hud--delivery-game')).toBe(
      true,
    );
    expect(document.querySelector('.oyl-hud__route')).toBeNull();
    // The controls are the ride's, whatever the strip leaves out.
    expect(document.querySelector('.oyl-hud__actions')).not.toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
    mounted.unmount();
    // Everything, once the rider chose it: the route panel and every reading come back.
    mounted = await show(panel({ round: startRound(6), week: WEEK }, '', EVERYTHING));
    expect(labels()).toEqual(expect.arrayContaining(['Cadence', 'Heart rate', 'Distance']));
    expect(document.querySelector('.oyl-hud__route')).not.toBeNull();
    expect(document.querySelector('.oyl-hud')?.classList.contains('oyl-hud--delivery-game')).toBe(
      false,
    );
  });

  it('speaks a delivery, a crash and the round’s end through the one region, with announcements on, and audits clean', async () => {
    let round: Round = startRound(3);
    let owed = NOTHING_OWED;
    let state = INITIAL_ANNOUNCER;
    const said: string[] = [];
    mounted = await show(panel({ round, week: WEEK }));

    const delivered = recordDelivery(round, 0);
    owed = oweCrash(oweRoundChange(owed, round, delivered));
    round = delivered;
    for (const now of [0, 1, 2, 3, 4, 5, 6]) {
      const next = heard(owed, state, now);
      owed = next.owed;
      state = next.state;
      if (next.sentence !== '') {
        said.push(next.sentence);
        await showAgain(panel({ round, week: WEEK }, next.sentence));
        expect(text(region())).toBe(next.sentence);
        expect(region()?.getAttribute('role')).toBe('status');
        expect(formatViolations(auditAccessibility(document))).toBe('');
      }
    }
    const ended = recordMiss(recordMiss(round, 1), 2);
    owed = oweRoundOver(owed, endRound(WEEK, ended), roundTally(ended).score);
    for (const now of [7, 8, 9, 10]) {
      const next = heard(owed, state, now);
      owed = next.owed;
      state = next.state;
      if (next.sentence !== '') {
        said.push(next.sentence);
        await showAgain(panel({ round: ended, week: WEEK }, next.sentence));
        expect(text(region())).toBe(next.sentence);
      }
    }
    expect(said).toEqual([
      'Crashed into an obstacle.',
      'Delivered to the 1st house. 2 houses left.',
      'Round over: 1 of 3 houses delivered, a score of 1. The round on day 3 has 1 house.',
    ]);
    // The region is the only live region on the HUD, with the round on it.
    expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
    expect(field('Houses')).toBe('Houses 0 left 1 delivered, 2 missed');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});
