// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';

/**
 * A workout's one primary control, kept on the screen — #3739.
 *
 * At an upright phone (390 × 844) and at 200 % text, the Ride screen's
 * trainer group is under the live group, or its column is longer than the
 * screen, and the control that starts a workout — or ends one, or stops a
 * threshold test's effort — was 130 to 3,200 px under the fold: a rider had
 * to scroll for the press the whole screen is for. While its place in the
 * page is under the fold, this pins it to the bottom of the screen, above the
 * navigation bar and the platform's inset; once the rider scrolls to its
 * place, it is back in the page.
 *
 * ## The same element, in the same place in the document
 *
 * Only where it is DRAWN changes: `position: fixed` (`theme.css`
 * §`.oyl-dock--docked`), across the section it is in — the trainer column on
 * a tablet, the page's width on a phone. So the tab
 * order, a screen reader's reading order and focus are what they were — a
 * docked control that has focus keeps it — and the page keeps the place's
 * height, so nothing under it moves when it docks or comes back.
 *
 * ## Why not `position: sticky`
 *
 * A sticky box cannot rise above the top of its containing block, and these
 * controls' blocks — the workout's section, the trainer group — start under
 * the fold themselves at exactly the sizes this is for. So whether the place
 * is under the fold is read with an `IntersectionObserver` whose root ends
 * where the fixed chrome begins: the `bottom` `theme.css` gives `.oyl-dock`,
 * which is also where a docked control is drawn. With no observer (jsdom),
 * nothing docks, which is the page as it was.
 *
 * ## Nothing it covers is lost to focus
 *
 * While a control is docked, `--oyl-dock-height` on the root grows the
 * page's `scroll-padding-bottom` by the dock's height (`theme.css` §`html`),
 * so a control reached by Tab stops above the dock as it stops above the
 * navigation bar (WCAG 2.2 SC 2.4.11).
 */
export interface FoldDockProps {
  readonly children: ReactNode;
  /**
   * In a line of text and other controls, as a workout row's *Ride* is beside
   * its *Skip warm-up*: the place is an inline block, so the line keeps its
   * shape. Otherwise a block.
   */
  readonly inline?: boolean;
}

/** Where a docked control is drawn — its section's left and width — and the place's size, kept. */
interface Docked {
  readonly left: number;
  readonly width: number;
  readonly placeWidth: number;
  readonly height: number;
}

/** The custom property that grows the page's scroll padding while a control is docked. */
export const DOCK_HEIGHT_PROPERTY = '--oyl-dock-height';

export function FoldDock({ children, inline = false }: FoldDockProps): JSX.Element {
  const place = useRef<HTMLElement | null>(null);
  const dock = useRef<HTMLElement | null>(null);
  const [docked, setDocked] = useState<Docked | undefined>(undefined);

  useEffect(() => {
    const at = place.current;
    const bar = dock.current;
    if (at === null || bar === null || typeof globalThis.IntersectionObserver !== 'function') {
      return undefined;
    }
    let observer: IntersectionObserver | undefined;
    const watch = (): void => {
      observer?.disconnect();
      // Where the fixed chrome begins, from the bottom of the screen.
      const chrome = Number.parseFloat(getComputedStyle(bar).bottom);
      observer = new globalThis.IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1);
          if (entry === undefined) return;
          const root = entry.rootBounds;
          const box = entry.boundingClientRect;
          // Cut off at the bottom; a place scrolled past at the top ends above it.
          const under = root !== null && box.bottom > root.bottom + 0.5;
          // Drawn across the section it is in, so it reads as that column's bar.
          const span = (at.parentElement?.closest('section') ?? at).getBoundingClientRect();
          setDocked((was) =>
            under
              ? {
                  left: span.left,
                  width: span.width,
                  placeWidth: was?.placeWidth ?? box.width,
                  height: was?.height ?? box.height,
                }
              : undefined,
          );
        },
        {
          rootMargin: `0px 0px ${String(-(Number.isFinite(chrome) ? chrome : 0))}px 0px`,
          threshold: [0, 1],
        },
      );
      observer.observe(at);
    };
    watch();
    globalThis.addEventListener('resize', watch);
    return () => {
      observer?.disconnect();
      globalThis.removeEventListener('resize', watch);
    };
  }, []);

  // The dock's own height, read once it is drawn there, into the root's scroll padding.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const bar = dock.current;
    if (docked === undefined || bar === null) return undefined;
    root.style.setProperty(DOCK_HEIGHT_PROPERTY, `${String(bar.getBoundingClientRect().height)}px`);
    return () => {
      root.style.removeProperty(DOCK_HEIGHT_PROPERTY);
    };
  }, [docked]);

  const Place = inline ? 'span' : 'div';
  return (
    <Place
      ref={(element: HTMLElement | null) => {
        place.current = element;
      }}
      className={inline ? 'oyl-dock-place oyl-dock-place--inline' : 'oyl-dock-place'}
      style={
        docked === undefined
          ? undefined
          : inline
            ? { width: docked.placeWidth, height: docked.height }
            : { height: docked.height }
      }
      data-oyl-dock-place=""
    >
      <Place
        ref={(element: HTMLElement | null) => {
          dock.current = element;
        }}
        className={docked === undefined ? 'oyl-dock' : 'oyl-dock oyl-dock--docked'}
        style={docked === undefined ? undefined : { left: docked.left, width: docked.width }}
        data-oyl-dock={docked === undefined ? undefined : 'docked'}
      >
        {children}
      </Place>
    </Place>
  );
}
