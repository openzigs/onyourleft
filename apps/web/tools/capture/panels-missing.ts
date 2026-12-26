// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether the ride screen of a feature scene is whole — #4937. The panels are
 * `video-script.ts` §`scenePanels`'s, the ones the owner's ruling of
 * 2026-11-25 keeps in every riding scene.
 */

/** Which of `want` the page does not show, by name. ⚠️ It runs in the page: nothing outside it is there. */
export function panelsMissing(
  want: readonly { readonly name: string; readonly selector: string; readonly label?: string }[],
): string[] {
  const shows = (element: Element, label: string | undefined): boolean => {
    const box = element.getBoundingClientRect();
    let opacity = 1;
    for (let at: Element | null = element; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      opacity *= Number(style.opacity);
    }
    return (
      box.width >= 2 &&
      box.height >= 2 &&
      box.right > 0 &&
      box.bottom > 0 &&
      box.left < window.innerWidth &&
      box.top < window.innerHeight &&
      opacity >= 0.5 &&
      (label === undefined ||
        (element.querySelector('.oyl-hud__label')?.textContent ?? '').trim().startsWith(label))
    );
  };
  return want
    .filter(
      ({ selector, label }) =>
        ![...document.querySelectorAll(selector)].some((element) => shows(element, label)),
    )
    .map(({ name }) => name);
}
