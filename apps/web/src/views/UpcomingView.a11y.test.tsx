// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The group rides planned on a rider's server, and one of them (#5132, ADR
 * 0128 D-13 and D-15), read through the real shell: every state in its own
 * words, each held to the accessibility rules.
 */

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import type { EventsAnswer, EventsPort, EventsRefusal } from '../instance/events-port';
import {
  EVENTS_NOW as NOW,
  SCRIPTED_EVENTS,
  scriptedEvents,
  upcomingEvent,
} from '../instance/events-testing';
import { hrefForEvent, routeById, UPCOMING_EVENT_ROUTE, UPCOMING_ROUTE } from '../shell/routes';
import { openRoute } from '../testing/hierarchy-walk';
import { queryAll, settle, settledWhen, type Mounted } from '../testing/mount';

import '../shell/lazy/ride';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  globalThis.location.hash = '';
});

const ID = 'a'.repeat(32);
const SHOWN = { upcomingShown: () => Promise.resolve(true) };

async function open(
  which: 'list' | 'event',
  events: EventsPort | undefined,
  wanted?: string,
): Promise<string> {
  mounted = await openRoute(
    which === 'list' ? UPCOMING_ROUTE : UPCOMING_EVENT_ROUTE,
    true,
    undefined,
    {
      events,
      ...SHOWN,
    },
  );
  if (wanted !== undefined) await settledWhen(() => text().includes(wanted), wanted);
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toEqual([]);
  return text();
}

const main = (): HTMLElement => {
  const found = document.querySelector('main');
  if (found === null) throw new Error('no main');
  return found;
};
const text = (): string => (main().textContent ?? '').replaceAll('\u202F', ' ');
const drawn = (): number => queryAll(main(), '.oyl-course__outline').length;
const listing = (answer: EventsAnswer): EventsPort =>
  scriptedEvents([], { list: () => Promise.resolve(answer) });

describe('the list', () => {
  it('has each ride under its day, in words, with its course drawn and credited', async () => {
    const told = await open('list', scriptedEvents(), 'Kestrel Loop');
    expect(queryAll(main(), 'h2').map((each) => each.textContent)).toEqual([
      'Tonight Wednesday 30 December',
      'Saturday 2 January',
      'Sunday 3 January',
    ]);
    expect(told).toContain('Group rides on your server.');
    expect(queryAll(main(), 'li').map((each) => each.querySelector('h3')?.textContent)).toEqual([
      'Evening Spin',
      'Long Slow Saturday',
      'Sunday Social',
    ]);
    expect(told).toContain('45 min · Kestrel Loop');
    expect(told).toContain('47 m climb a lap · Starts in 18 min');
    expect(told).toContain('89 m climb a lap · Join opens 30 minutes before.');
    expect(drawn()).toBe(3);
    expect(told).toContain('© OpenStreetMap contributors');
    const see = queryAll<HTMLAnchorElement>(main(), 'li a');
    expect(see.map((each) => each.getAttribute('href'))).toEqual(
      SCRIPTED_EVENTS.map((each) => hrefForEvent(each.eventId)),
    );
    expect(see[0]?.textContent).toBe('See ride: Evening Spin');
  });

  it('says it is asking, and draws nothing in its place', async () => {
    const told = await open(
      'list',
      scriptedEvents([], { list: () => new Promise(() => undefined) }),
      'Getting the list from your server…',
    );
    expect(told).not.toContain('Nothing is planned yet');
    expect(queryAll(main(), '[role=status]').map((each) => each.textContent)).toEqual([
      'Getting the list from your server…',
    ]);
    expect(drawn()).toBe(0);
  });

  it.each([
    ['nothing planned', scriptedEvents([])],
    ['a server that plans none', listing({ kind: 'not-offered' })],
  ])('with %s, says so', async (_what, events) => {
    const told = await open('list', events, '© OpenStreetMap contributors');
    expect(told).toContain('Nothing is planned yet');
    expect(told).toContain('New rides appear here when they are added on your server.');
  });

  it('with no connection, says so, offers two ways on, and asks again at a press', async () => {
    let reachable = false;
    const events = scriptedEvents(undefined, {
      list: () =>
        Promise.resolve(
          reachable
            ? { kind: 'listed', now: () => NOW, mayTakePart: true, events: SCRIPTED_EVENTS }
            : { kind: 'unreachable' },
        ),
    });
    const told = await open('list', events, 'Your server could not be reached');
    expect(told).toContain(
      'So this list cannot be shown. You can still ride everything on this device.',
    );
    expect(told).not.toContain('OpenStreetMap');
    expect(main().querySelector('a')?.getAttribute('href')).toBe(`#${routeById('game').path}`);
    reachable = true;
    act(() => {
      main().querySelector('button')?.click();
    });
    await settledWhen(() => text().includes('Evening Spin'), 'the list');
  });

  it('never shows an old list as today’s, once the server cannot be reached', async () => {
    let reachable = true;
    const events = scriptedEvents(undefined, {
      list: () =>
        Promise.resolve(
          reachable
            ? { kind: 'listed', now: () => NOW, mayTakePart: true, events: SCRIPTED_EVENTS }
            : { kind: 'unreachable' },
        ),
    });
    await open('list', events, 'Evening Spin');
    reachable = false;
    // A rider comes back to the app.
    document.dispatchEvent(new Event('visibilitychange'));
    await settledWhen(() => text().includes('could not be reached'), 'the sentence');
    expect(text()).not.toContain('Evening Spin');
  });

  it('keeps its list when the server will not be asked again so soon', async () => {
    let refuse = false;
    const list = vi.fn((): Promise<EventsAnswer> =>
      Promise.resolve(
        refuse
          ? { kind: 'refused', reason: 'rate-limited' }
          : { kind: 'listed', now: () => NOW, mayTakePart: true, events: SCRIPTED_EVENTS },
      ),
    );
    await open('list', scriptedEvents(undefined, { list }), 'Evening Spin');
    refuse = true;
    const before = list.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    await settledWhen(() => list.mock.calls.length > before, 'the question');
    await settle();
    expect(text()).toContain('Evening Spin');
  });

  it('shows its list no longer to a rider whose sign-in has ended', async () => {
    let signedIn = true;
    const list = (): Promise<EventsAnswer> =>
      Promise.resolve(
        signedIn
          ? { kind: 'listed', now: () => NOW, mayTakePart: true, events: SCRIPTED_EVENTS }
          : { kind: 'refused', reason: 'not-signed-in' },
      );
    await open('list', scriptedEvents(undefined, { list }), 'Evening Spin');
    signedIn = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await settledWhen(() => !text().includes('Evening Spin'), 'the list gone');
    expect(text()).toContain('not signed in');
  });

  it('marks a cancelled ride in words, and not by its faded picture alone', async () => {
    const told = await open(
      'list',
      scriptedEvents([upcomingEvent({ state: 'cancelled' })]),
      'Kestrel Loop',
    );
    expect(told).toContain('This has been cancelled.');
    expect(told).not.toContain('climb a lap');
  });

  it('draws no course it does not hold, and no credit for one', async () => {
    const told = await open(
      'list',
      scriptedEvents([upcomingEvent({ course: 'circuit:not-in-this-app' })]),
      'Evening Spin',
    );
    expect(told).toContain('45 min');
    expect(drawn()).toBe(0);
    expect(told).not.toContain('OpenStreetMap');
  });

  it('draws a name as the letters it is', async () => {
    await open(
      'list',
      scriptedEvents([upcomingEvent({ name: '<a href=//x.example>Free</a>' })]),
      '<a href=//x.example>Free</a>',
    );
    expect(queryAll(main(), 'li a')).toHaveLength(1);
  });

  it.each([
    ['not-signed-in', 'Connect to an instance'],
    ['cannot-seal', 'Connect to an instance'],
    ['account-unconfirmed', 'confirm your email address'],
    ['rate-limited', 'Your server has been asked too often. Try again in a few minutes.'],
    ['refused', 'The instance would not do that. Try again later.'],
  ] as const satisfies readonly (readonly [EventsRefusal, string])[])(
    'says what to do about an answer that will not come: %s',
    async (reason, words) => {
      expect(await open('list', listing({ kind: 'refused', reason }), words)).toContain(words);
    },
  );
});

describe('one ride', () => {
  const page = (over = {}, answer = {}): EventsPort =>
    scriptedEvents([], {
      event: () =>
        Promise.resolve({
          kind: 'event',
          now: () => NOW,
          mayTakePart: true,
          event: upcomingEvent(over),
          ...answer,
        }),
    });

  it('has its name as the title, its time, and its road in words and in a picture', async () => {
    const told = await open('event', page(), 'Steepest');
    expect(document.querySelector('h1')?.textContent).toBe('Evening Spin');
    expect(document.title).toBe('Group ride — On Your Left');
    expect(told).toContain('On your server');
    expect(told).toContain('Tonight');
    expect(told).toContain('Starts in 18 min');
    const facts = queryAll(main(), 'dl > div').map((each) => [
      each.querySelector('dt')?.textContent,
      each.querySelector('dd')?.textContent,
    ]);
    expect(facts.slice(0, 4)).toEqual([
      ['Length', '45 min'],
      ['Course', 'Kestrel Loop'],
      ['One lap', '4.0 km'],
      ['Climb a lap', '47 m'],
    ]);
    expect(facts[4]?.[0]).toBe('Steepest');
    expect(told).toContain('How it works');
    expect(told).toContain('On the road, other riders see you as “A rider”.');
    expect(told).toContain('© OpenStreetMap contributors');
    expect(drawn()).toBe(1);
  });

  it('says how many laps, for a ride of laps', async () => {
    await open('event', page({ laps: 5, minutes: null }), 'Steepest');
    expect(main().querySelector('dl > div')?.textContent).toBe('Laps5');
  });

  it.each([
    ['not open yet', { startsAt: NOW + 7_200 }, /Join opens \d{1,2}:\d\d/],
    ['started', { startsAt: NOW - 60 }, /It has started\. You can still join\./],
    ['waiting', { opening: 'waiting' }, /Note: Waiting for room on the server\./],
  ])('%s', async (_state, over, words) => {
    expect(await open('event', page(over), 'Steepest')).toMatch(words);
    expect(text()).toContain('How it works');
  });

  it.each([
    ['cancelled', { state: 'cancelled' }, 'Cancelled: This ride will not start.'],
    [
      'never opened',
      { state: 'over', opening: 'could-not-start' },
      'There was no room on the server, so this did not start.',
    ],
    ['ended', { startsAt: NOW - 90 * 60 }, 'This ride has ended.'],
  ])('%s: says so, and the one way on is the list', async (_state, over, words) => {
    const told = await open('event', page(over), words);
    expect(told).not.toContain('How it works');
    const on = queryAll<HTMLAnchorElement>(main(), 'a.oyl-button');
    expect(on.map((each) => [each.textContent, each.getAttribute('href')])).toEqual([
      ['See other rides', '#/ride/upcoming'],
    ]);
  });

  it('draws no road that is not the one this app would ride', async () => {
    const told = await open(
      'event',
      page({ routeSha256: 'f'.repeat(64) }),
      'This course is not the same in this version of the app. Update the app to ride it.',
    );
    expect(drawn()).toBe(0);
    expect(told).not.toContain('Steepest');
    expect(told).not.toContain('OpenStreetMap');
  });

  it('tells a rider the server will not let in', async () => {
    await open('event', page({}, { mayTakePart: false }), 'You cannot join this ride.');
  });

  it('of a ride that is over, says so; and of a server out of reach', async () => {
    await open('event', scriptedEvents([]), 'This ride has ended.');
    expect(document.querySelector('h1')?.textContent).toBe('Group ride');
    mounted?.unmount();
    const events = scriptedEvents([], { event: () => Promise.resolve({ kind: 'unreachable' }) });
    await open('event', events, 'So this ride cannot be shown.');
  });

  it('asks again while a ride waits for room, and sooner than it otherwise would', async () => {
    const event = vi.fn((id: string) => page({ opening: 'waiting' }).event(id));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open('event', { ...scriptedEvents([]), event }, 'Waiting for room');
    const before = event.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(event.mock.calls.length).toBeGreaterThan(before);
    expect(event).toHaveBeenCalledWith(ID);
  });

  it('counts the minutes down by the server’s time', async () => {
    let now = NOW;
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open('event', page({}, { now: () => now }), 'Starts in 18 min');
    now += 10 * 60;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(text()).toContain('Starts in 8 min');
  });
});

describe('who is shown any of it', () => {
  const tabs = (): (string | null)[] =>
    queryAll(document, 'nav[aria-label="Ride pages"] a').map((each) => each.textContent);

  it('is a page of Ride’s for a rider whose server plans rides, and the current one on both', async () => {
    await open('list', scriptedEvents(), 'Evening Spin');
    expect(tabs()).toEqual(['Ride', 'Trainer game', 'Workouts', 'Upcoming']);
    const current = (): string | null | undefined =>
      document.querySelector('nav[aria-label="Ride pages"] [aria-current]')?.textContent;
    expect(current()).toBe('Upcoming');
    mounted?.unmount();
    await open('event', scriptedEvents(), 'Steepest');
    expect(current()).toBe('Upcoming');
  });

  it.each([
    ['there is no server', undefined],
    ['the server plans none', () => Promise.resolve(false)],
    ['the question fails', () => Promise.reject(new Error('no'))],
  ])('is no tab where %s', async (_why, upcomingShown) => {
    mounted = await openRoute(routeById('ride'), true, undefined, { upcomingShown });
    expect(tabs()).toEqual(['Ride', 'Trainer game', 'Workouts']);
  });

  it('asks only from a page of Ride’s', async () => {
    const upcomingShown = vi.fn(() => Promise.resolve(true));
    mounted = await openRoute(routeById('home'), true, undefined, { upcomingShown });
    expect(upcomingShown).not.toHaveBeenCalled();
    mounted.unmount();
    mounted = await openRoute(routeById('ride'), true, undefined, { upcomingShown });
    expect(upcomingShown).toHaveBeenCalled();
  });

  it('asks a rider with no server to connect to one, at a typed address', async () => {
    for (const which of ['list', 'event'] as const) {
      const told = await open(which, undefined, 'This device is not signed in to an instance.');
      expect(told).not.toContain('Nothing is planned yet');
      mounted?.unmount();
    }
    mounted = undefined;
  });
});
