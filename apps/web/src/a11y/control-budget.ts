// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The controls a rider meets on a screen without opening anything — #3642,
 * #3651, epic #3640. `control-budget.a11y.test.tsx` counts them on every route
 * and holds each count to a budget.
 *
 * A control is an `input`, `select`, `textarea` or `button`. It is in front of
 * the rider unless a closed `<details>` is above it — a disclosure's own
 * `summary` excepted, which a rider sees closed — or a `hidden` element is.
 * The second is #3648's: Files keeps an import, and an "export everything",
 * mounted and hidden once opened so that a look at another job does not lose
 * them, and counting those would put the Import job's three controls in every
 * job opened after it. A section's ⓘ is a `summary`, which is none of the four,
 * and is not counted.
 *
 * Test support: imported only by tests.
 */

/** Whether a closed `<details>` or a `hidden` element hides `element`. */
function tucked(element: Element): boolean {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    if (node.hasAttribute('hidden')) return true;
    const parent = node.parentElement;
    if (
      parent?.tagName === 'DETAILS' &&
      !parent.hasAttribute('open') &&
      node.tagName !== 'SUMMARY'
    ) {
      return true;
    }
  }
  return false;
}

/** The controls a rider meets in `root` without opening anything. */
export function controlsInFront(root: Element): Element[] {
  return [...root.querySelectorAll('input, select, textarea, button')].filter(
    (control) => !tucked(control),
  );
}
