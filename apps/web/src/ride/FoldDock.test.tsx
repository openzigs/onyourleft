// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * `FoldDock.tsx` — #3739: what it decides from what an `IntersectionObserver`
 * reports. jsdom lays nothing out, so where a docked control is DRAWN, and
 * that it is above the fold and uncovered, is `ride-chooser.browser.spec.ts`
 * §"#3739"'s; this file holds the decisions: when to dock, where, what the
 * place keeps, the root's scroll padding, and that the control is the same
 * element throughout.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mount, type Mounted } from '../testing/mount';

import { DOCK_HEIGHT_PROPERTY, FoldDock } from './FoldDock';

interface Rect {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly width: number;
}

/** One fake observer, as the component makes one: its options and its callback. */
interface Made {
  readonly callback: IntersectionObserverCallback;
  readonly rootMargin: string;
  readonly watched: Element[];
  disconnected: boolean;
}

let made: Made[] = [];
let mounted: Mounted | undefined;
const scope = globalThis as { IntersectionObserver?: unknown };
let before: unknown;

beforeEach(() => {
  made = [];
  before = scope.IntersectionObserver;
  scope.IntersectionObserver = class {
    readonly made: Made;
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
      this.made = {
        callback,
        rootMargin: options.rootMargin ?? '',
        watched: [],
        disconnected: false,
      };
      made.push(this.made);
    }
    observe(element: Element): void {
      this.made.watched.push(element);
    }
    disconnect(): void {
      this.made.disconnected = true;
    }
  };
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  scope.IntersectionObserver = before;
  document.querySelector('style[data-fold-dock-test]')?.remove();
  document.documentElement.style.removeProperty(DOCK_HEIGHT_PROPERTY);
});

/** The live observer's report of its place, against a root ending at y = 700. */
async function report(box: Rect, root: Rect = { top: 0, bottom: 700, left: 0, width: 400 }) {
  const live = made.filter((each) => !each.disconnected).at(-1);
  if (live === undefined) throw new Error('nothing is observed');
  const target = live.watched[0];
  if (target === undefined) throw new Error('the observer watches nothing');
  await act(async () => {
    live.callback(
      [
        {
          target,
          boundingClientRect: { ...box, height: box.bottom - box.top } as DOMRectReadOnly,
          rootBounds: { ...root, height: root.bottom - root.top } as DOMRectReadOnly,
          intersectionRatio: box.bottom <= root.bottom ? 1 : 0.5,
          isIntersecting: box.top < root.bottom,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    await Promise.resolve();
  });
}

const dock = (): HTMLElement | null => document.querySelector('.oyl-dock');
const place = (): HTMLElement | null => document.querySelector('[data-oyl-dock-place]');

async function open(inline = false): Promise<HTMLButtonElement> {
  mounted = await mount(
    <section>
      <FoldDock inline={inline}>
        <button type="button">End workout</button>
      </FoldDock>
    </section>,
  );
  const button = document.querySelector('button');
  if (button === null) throw new Error('no control');
  return button;
}

describe('docking — #3739', () => {
  it('watches its place, with the root ending where the chrome’s `bottom` says', async () => {
    const style = document.createElement('style');
    style.dataset.foldDockTest = '';
    style.textContent = '.oyl-dock { bottom: 72px; }';
    document.head.append(style);
    await open();
    expect(made).toHaveLength(1);
    expect(made[0]?.watched).toEqual([place()]);
    expect(made[0]?.rootMargin).toBe('0px 0px -72px 0px');
  });

  it('docks while its place is under the fold, across its section, the place keeping its height', async () => {
    const button = await open();
    const section = document.querySelector('section');
    if (section === null) throw new Error('no section');
    section.getBoundingClientRect = () =>
      ({ top: 0, bottom: 2000, left: 16, width: 358, right: 374, height: 2000 }) as DOMRect;
    button.focus();
    await report({ top: 900, bottom: 948, left: 40, width: 120 });

    expect(dock()?.dataset.oylDock).toBe('docked');
    expect(dock()?.classList.contains('oyl-dock--docked')).toBe(true);
    expect(dock()?.style.left).toBe('16px');
    expect(dock()?.style.width).toBe('358px');
    expect(place()?.style.height).toBe('48px');
    // The same element, still focused: only where it is drawn changed.
    expect(document.querySelector('button')).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(document.documentElement.style.getPropertyValue(DOCK_HEIGHT_PROPERTY)).toMatch(/px$/);
  });

  it('keeps an inline place’s own width and height, so its line keeps its shape', async () => {
    await open(true);
    expect(place()?.tagName).toBe('SPAN');
    await report({ top: 900, bottom: 948, left: 40, width: 120 });
    expect(place()?.style.width).toBe('120px');
    expect(place()?.style.height).toBe('48px');
  });

  it('comes back to the page once its place is on the screen, and gives the padding back', async () => {
    await open();
    await report({ top: 900, bottom: 948, left: 40, width: 120 });
    expect(dock()?.dataset.oylDock).toBe('docked');
    await report({ top: 600, bottom: 648, left: 40, width: 120 });
    expect(dock()?.dataset.oylDock).toBeUndefined();
    expect(dock()?.style.left).toBe('');
    expect(place()?.style.height).toBe('');
    expect(document.documentElement.style.getPropertyValue(DOCK_HEIGHT_PROPERTY)).toBe('');
  });

  it('does not dock a place scrolled past at the top', async () => {
    await open();
    await report({ top: -100, bottom: -52, left: 40, width: 120 });
    expect(dock()?.dataset.oylDock).toBeUndefined();
  });

  it('gives the padding back when it goes while docked', async () => {
    await open();
    await report({ top: 900, bottom: 948, left: 40, width: 120 });
    expect(document.documentElement.style.getPropertyValue(DOCK_HEIGHT_PROPERTY)).not.toBe('');
    mounted?.unmount();
    mounted = undefined;
    expect(document.documentElement.style.getPropertyValue(DOCK_HEIGHT_PROPERTY)).toBe('');
    expect(made.every((each) => each.disconnected)).toBe(true);
  });

  it('watches again from a new size, with the old observer let go', async () => {
    await open();
    await act(async () => {
      globalThis.dispatchEvent(new Event('resize'));
      await Promise.resolve();
    });
    expect(made).toHaveLength(2);
    expect(made[0]?.disconnected).toBe(true);
    expect(made[1]?.disconnected).toBe(false);
  });

  it('never docks with no IntersectionObserver, which is the page as it was', async () => {
    scope.IntersectionObserver = undefined;
    await open();
    expect(made).toHaveLength(0);
    expect(dock()?.dataset.oylDock).toBeUndefined();
    expect(dock()?.textContent).toBe('End workout');
  });
});
