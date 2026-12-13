// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, type FocusEvent, type JSX, type ReactNode } from 'react';

/**
 * A data table inside its own keyboard-reachable scroll region — #660.
 *
 * WCAG 2.2 SC 1.4.10 (Reflow) requires that nothing make the PAGE scroll
 * sideways at 320 CSS px, and exempts content that needs a two-dimensional
 * layout — a data table is the standard example. The exemption is not a pass
 * for the page: the table may keep its columns only inside a box of its own
 * that scrolls, and a box that scrolls is a box a keyboard user must be able to
 * reach, which means it takes focus, has a role and has a name (#654's
 * re-review). This is that box, and it is the only way a table is rendered in
 * this client — `a11y/audit.ts` §`table-in-scroll-region` fails a route whose
 * table is not a direct child of one.
 *
 * ## Why the region is named BY the caption
 *
 * `aria-labelledby` points at the table's own `<caption>`, so a screen reader
 * tabbing onto the region hears the same words that name the table, and a
 * caption cannot be edited without the region's name following it. Every table
 * here already had a caption; this makes it required.
 *
 * ## What it costs
 *
 * One tab stop per table, including a table that happens to fit. Adding the
 * `tabindex` only once the table overflows would need a measurement in every
 * render and would make the tab order depend on the window's width, which is
 * the more surprising of the two.
 *
 * And one `region` landmark per table, which is the other half of that cost
 * (#683's review, kept as a trade-off rather than changed): a page with two
 * tables whose captions read the same would be two landmarks of one role and
 * one name, which a landmark list cannot tell apart. Give each table its own
 * caption. Since #690 `a11y/audit.ts` §`landmarks-are-distinguishable`
 * enforces it: it reads a declared `role="region"` as well as the tags, so two
 * identical captions on one page fail the accessibility gate.
 *
 * ⚠️ `browser/reflow.browser.spec.ts` is what measures that a box which DOES
 * scroll sideways is one of these; this component is what makes that true.
 */
export interface ScrollTableProps {
  /** The table's caption, which also names the region around it. Required. */
  readonly caption: ReactNode;
  /** The table's own class — `oyl-table`, `oyl-data-table`, or none. */
  readonly className?: string;
  /** `thead`, `tbody` and `tfoot`. */
  readonly children: ReactNode;
}

/**
 * The region's box — #950, token utilities rather than a `theme.css` rule.
 * `oyl-scroll-region` stays as the name the reflow harness finds a table by.
 *
 * - `max-w-full` stops the table's minimum width pushing `main` wider than the
 *   window;
 * - `overflow-x-auto` is the sideways scroll that is the whole point;
 * - ⚠️ `relative` is load-bearing. A delete button's visually hidden ride
 *   name is `position: absolute`, and an absolutely positioned box is clipped
 *   by a scroll container only if that container is its containing block.
 *   Without it the hidden text escaped the region and widened the PAGE — 137
 *   px at 844×390, measured while the activity library was still a table of
 *   unbreakable names. That figure does not reproduce on today's routes, so
 *   what guards this class is `reflow.browser.spec.ts`' POSITIVE control alone
 *   — this component with hidden text at the far end of a 1200 px row — which
 *   goes red without it (the page scrolls 966 px at 320×256, #683).
 */
const REGION_CLASS = 'oyl-scroll-region tw:relative tw:max-w-full tw:overflow-x-auto';

/**
 * A region reached from the keyboard shows its top, under the sticky header —
 * #3706.
 *
 * Shift+Tab reaches a region from below. Chromium then scrolls the document
 * by CSSOM's "nearest": a box TALLER than the space between the root's
 * `scroll-padding-top` and `-bottom` has its BOTTOM put at the bottom, so its
 * top, the caption and the top of its focus ring, is left above the padding,
 * under the header (WCAG 2.2 SC 2.4.11). On Analysis on a landscape tablet in
 * the Android shell that space is 684 px. The fitness table is 712 px and the
 * best-power one 736 px, and they were focused 48 and 28 px under the header.
 *
 * So a region focused from the keyboard whose top is above the root's
 * `scroll-padding-top` is scrolled to its start, which honours that padding.
 * This runs on the focus event, before the browser's own scroll. That scroll
 * then finds the top in view and the bottom below, and for a box taller than
 * the space it keeps the top where it is. A region that fits is left to the
 * browser, which puts all of it in view. A pointer's focus (not
 * `:focus-visible`) scrolls nothing, so a press inside a table does not move
 * the page. `browser/sticky-header.browser.spec.ts` walks Analysis to prove it.
 */
function showTopOnKeyboardFocus(event: FocusEvent<HTMLDivElement>): void {
  const region = event.currentTarget;
  if (event.target !== region || !region.matches(':focus-visible')) return;
  const padding =
    Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  if (region.getBoundingClientRect().top < padding) {
    region.scrollIntoView({ block: 'start', inline: 'nearest' });
  }
}

export function ScrollTable({ caption, className, children }: ScrollTableProps): JSX.Element {
  const captionId = useId();
  return (
    <div
      className={REGION_CLASS}
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      onFocus={showTopOnKeyboardFocus}
    >
      <table {...(className === undefined ? {} : { className })}>
        <caption id={captionId}>{caption}</caption>
        {children}
      </table>
    </div>
  );
}
