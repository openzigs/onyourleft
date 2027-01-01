// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * How a change of fragment reaches React — #945.
 *
 * jsdom has no View Transition API, so whether a transition RAN is the browser
 * gate's (`browser/motion.browser.spec.ts`). What this pins is the half that
 * decides it: a navigation the caller allows is applied inside
 * `startTransition`, one it refuses is not, and the caller is asked with the
 * route on screen and the route asked for — with the caller's LATEST answer,
 * which is how `AppShell`'s `immersive` reaches a navigation made mid-ride.
 */

import { act, addTransitionType, startTransition, ViewTransition, type JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mount, settle, type Mounted } from '../testing/mount';

import type { RideLeave } from './ride-leave';
import type { RouteMatch } from './routes';
import { endFadeIfStalled, endRunningFade, FADE_STALL_MS, reportRecovered } from './running-fade';
import { useRoute, type MayAnimate, type RouteUpdates } from './useRoute';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    startTransition: vi.fn(actual.startTransition),
    addTransitionType: vi.fn(actual.addTransitionType),
  };
});

const transitions = vi.mocked(startTransition);
const types = vi.mocked(addTransitionType);

let shown: string[] = [];
let mounted: Mounted | undefined;

function Probe(props: { mayAnimate?: MayAnimate; updates?: RouteUpdates }): JSX.Element {
  const match = useRoute(props.mayAnimate, props.updates);
  shown.push(match.route.id);
  return <p>{match.route.id}</p>;
}

async function navigate(hash: string): Promise<void> {
  globalThis.location.hash = hash;
  await settle();
}

beforeEach(async () => {
  globalThis.location.hash = '#/';
  // Let the `hashchange` that assignment queued be delivered before anything
  // subscribes, or the first test to mount hears it as a navigation.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  shown = [];
  transitions.mockClear();
  types.mockClear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

describe('useRoute (#945)', () => {
  it('renders the fragment on the first render, not after an effect', async () => {
    globalThis.location.hash = '#/about';
    mounted = await mount(<Probe />);
    expect(shown[0]).toBe('about');
  });

  it('applies an allowed navigation inside startTransition, and asks with both routes', async () => {
    const asked: [string, string][] = [];
    const allow: MayAnimate = (from: RouteMatch, to: RouteMatch) => {
      asked.push([from.route.id, to.route.id]);
      return true;
    };
    mounted = await mount(<Probe mayAnimate={allow} />);
    await navigate('#/activities');
    expect(asked).toEqual([['home', 'activities']]);
    expect(transitions).toHaveBeenCalledTimes(1);
    expect(mounted.container.textContent).toBe('activities');
  });

  it('announces which way each animated navigation goes, inside its transition (#2054)', async () => {
    let inside = false;
    const during: boolean[] = [];
    transitions.mockImplementation((scope) => {
      inside = true;
      try {
        // The router's scope is synchronous; an async action would return a promise.
        void scope();
      } finally {
        inside = false;
      }
    });
    types.mockImplementation(() => {
      during.push(inside);
    });
    try {
      globalThis.location.hash = '#/about';
      mounted = await mount(<Probe mayAnimate={() => true} />);
      await navigate('#/about/credits');
      await navigate('#/about');
      await navigate('#/activities');
      expect(types.mock.calls).toEqual([['oyl-deeper'], ['oyl-back'], ['oyl-across']]);
      // Inside `startTransition`: a type added outside one is dropped by React.
      expect(during).toEqual([true, true, true]);
    } finally {
      transitions.mockRestore();
      types.mockRestore();
    }
  });

  it('applies a refused navigation outside startTransition, and still applies it', async () => {
    mounted = await mount(<Probe mayAnimate={() => false} />);
    await navigate('#/ride');
    expect(transitions).not.toHaveBeenCalled();
    expect(types).not.toHaveBeenCalled();
    expect(mounted.container.textContent).toBe('ride');
  });

  it('asks the caller’s latest answer, so a ride that took the screen is heard', async () => {
    mounted = await mount(<Probe mayAnimate={() => true} />);
    await mounted.rerender(<Probe mayAnimate={() => false} />);
    await navigate('#/activities');
    expect(transitions).not.toHaveBeenCalled();
  });

  it('never uses a transition under the synchronous control, whatever the caller says', async () => {
    mounted = await mount(<Probe mayAnimate={() => true} updates="synchronous" />);
    await navigate('#/activities');
    expect(transitions).not.toHaveBeenCalled();
    expect(mounted.container.textContent).toBe('activities');
  });

  it('applies a change made between the first render and the subscription', async () => {
    function Changer(): JSX.Element {
      const match = useRoute();
      shown.push(match.route.id);
      if (globalThis.location.hash === '#/') {
        // During render, before any effect has subscribed: no `hashchange`
        // this hook could hear.
        history.replaceState(null, '', '#/settings');
      }
      return <p>{match.route.id}</p>;
    }
    mounted = await mount(<Changer />);
    await settle();
    expect(shown[0]).toBe('home');
    expect(mounted.container.textContent).toBe('settings');
  });
});

describe('a transition that stalls — #4662', () => {
  /** What Chromium has and jsdom does not: a transition still preparing, whose end rejects `ready`. */
  function preparing(): { transition: ViewTransition; skip: ReturnType<typeof vi.fn> } {
    let fail: (reason: unknown) => void = () => undefined;
    const ready = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    const skip = vi.fn(() => {
      fail(new DOMException('Transition was skipped', 'AbortError'));
    });
    return { transition: { ready, skipTransition: skip } as unknown as ViewTransition, skip };
  }

  function running(transition: ViewTransition | null): void {
    Object.defineProperty(document, 'activeViewTransition', {
      configurable: true,
      value: transition,
    });
  }

  /** The route's view as `AppShell` draws it: keyed by route, in a `<ViewTransition>`. */
  function Faded(): JSX.Element {
    const { route } = useRoute(() => true);
    return (
      <ViewTransition key={route.id} enter="oyl-route" exit="oyl-route" default="none">
        <p>{route.id}</p>
      </ViewTransition>
    );
  }

  let reported: unknown[] = [];

  beforeEach(() => {
    reported = [];
    vi.stubGlobal('reportError', (error: unknown) => {
      reported.push(error);
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(document, 'activeViewTransition');
    vi.unstubAllGlobals();
  });

  it('ends the one its navigation runs in, once it has had its time and not begun', async () => {
    const { transition, skip } = preparing();
    transition.ready.catch(() => undefined);
    vi.useFakeTimers();
    try {
      mounted = await mount(<Probe mayAnimate={() => true} />);
      vi.advanceTimersByTime(FADE_STALL_MS * 2);
      running(transition);
      // Nothing navigated: whatever is running is not this hook's.
      vi.advanceTimersByTime(FADE_STALL_MS * 2);
      expect(skip).not.toHaveBeenCalled();
      await act(async () => {
        globalThis.history.replaceState(null, '', '#/activities');
        globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
        await Promise.resolve();
      });
      expect(mounted.container.textContent).toBe('activities');
      vi.advanceTimersByTime(FADE_STALL_MS - 1);
      expect(skip).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(skip).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves one that began, and one that came after it, alone', async () => {
    vi.useFakeTimers();
    try {
      const skip = vi.fn();
      running({ ready: Promise.resolve(), skipTransition: skip } as unknown as ViewTransition);
      endFadeIfStalled();
      await Promise.resolve();
      vi.advanceTimersByTime(FADE_STALL_MS * 2);
      expect(skip).not.toHaveBeenCalled();

      const first = preparing();
      const second = preparing();
      running(first.transition);
      endFadeIfStalled();
      running(second.transition);
      vi.advanceTimersByTime(FADE_STALL_MS * 2);
      expect(first.skip).not.toHaveBeenCalled();
      expect(second.skip).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is armed inside the update of the transition React starts, and not after it', async () => {
    // A browser that stalls: it runs the update, and then neither `ready` nor
    // `finished` settles until the transition is ended. React runs passive
    // effects only once a transition is over, so one of those would never arm.
    const { transition, skip } = preparing();
    const stalled = Object.assign(transition, { finished: transition.ready });
    stalled.finished.catch(() => undefined);
    const started = vi.fn((options: { update: () => unknown }) => {
      running(stalled);
      options.update();
      return stalled;
    });
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: started });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { status: 'loaded' } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      mounted = await mount(<Faded />);
      await act(async () => {
        globalThis.history.replaceState(null, '', '#/activities');
        globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
        await Promise.resolve();
      });
      expect(started).toHaveBeenCalledTimes(1);
      expect(mounted.container.textContent).toBe('activities');
      expect(skip).not.toHaveBeenCalled();
      vi.advanceTimersByTime(FADE_STALL_MS);
      expect(skip).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(document, 'startViewTransition');
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('does nothing when no transition is running', async () => {
    running(null);
    mounted = await mount(<Probe />);
    await navigate('#/activities');
    expect(mounted.container.textContent).toBe('activities');
  });

  it('reports every error React recovered from but a fade that ended early with nothing wrong', async () => {
    const { transition } = preparing();
    // As `react-dom` does, before the app ends it.
    const react = transition.ready.catch(reportRecovered);
    running(transition);
    const timeout = new DOMException('DOM update timed out', 'TimeoutError');
    endRunningFade();
    // As React's development build hands them over.
    const wrapped = (cause: unknown): Error => new Error('A ViewTransition…', { cause });
    reportRecovered(wrapped(new DOMException('Transition was skipped', 'AbortError')));
    const wrappedTimeout = wrapped(timeout);
    reportRecovered(wrappedTimeout);
    reportRecovered(timeout);
    // Chromium 160's words, which `react-dom` 19.3 does not know.
    reportRecovered(
      new DOMException(
        'Transition was aborted because of invalid state. Viewport size changed',
        'InvalidStateError',
      ),
    );
    const invalid = new DOMException('Something else', 'InvalidStateError');
    reportRecovered(invalid);
    await react;
    expect(reported).toEqual([wrappedTimeout, timeout, invalid]);
    // The mark is gone with it: an end the app did not ask for is reported.
    await settle();
    const other = new DOMException('Transition was skipped', 'AbortError');
    reportRecovered(other);
    const wrappedOther = wrapped(other);
    reportRecovered(wrappedOther);
    expect(reported).toEqual([wrappedTimeout, timeout, invalid, other, wrappedOther]);
  });
});

describe('a navigation a ride on the stage takes — #3771’s review', () => {
  function Left({ leave }: { readonly leave: RideLeave }): JSX.Element {
    const match = useRoute(undefined, 'synchronous', leave);
    shown.push(match.route.id);
    return <p>{match.route.id}</p>;
  }

  it('puts the address back on a new entry that carries none of the state of the one moved to', async () => {
    const leave: RideLeave = { register: () => () => undefined, attempt: () => true };
    globalThis.location.hash = '#/game';
    await settle();
    mounted = await mount(<Left leave={leave} />);
    // The entry the browser moves to holds an app mark, as a Ride entry the
    // app made does (`rideFromAppStartingPoint`).
    globalThis.location.hash = '#/ride?workout=built-in%3Aramp-test&from=300';
    globalThis.history.replaceState({ mark: 'for this entry only' }, '');
    await settle();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    await settle();
    expect(globalThis.location.hash).toBe('#/game');
    expect(shown.at(-1)).toBe('game');
    expect(globalThis.history.state).toBeNull();
  });
});
