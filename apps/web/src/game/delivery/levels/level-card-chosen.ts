// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether a setup's chosen card is the built-in level's** — #2362, #2395.
 *
 * Its own module, importing nothing, because `StageChooser.tsx` reads it and
 * the chooser reaches no renderer, no map and no three.js
 * (`stage-chooser-imports.test.ts`): `levels.ts` reaches `map/basemap.ts`.
 */

/**
 * Whether a setup's chosen card is the level's — #2362: the card the address
 * or a press picked, else the first, which is the level; and a pick that no
 * card is, as the chooser then shows its first. One helper since #2395, for
 * the chooser's own lists (`StageChooser.tsx`) and the subtitle the shell
 * shows (`GameView.tsx` §`levelPicked`), so the two cannot drift apart.
 * `cards` is every other card the setup offers.
 */
export function levelCardChosen(
  level: string | undefined,
  picked: string | undefined,
  cards: readonly { readonly id: string }[],
): boolean {
  return (
    level !== undefined &&
    (picked === undefined || picked === level || !cards.some((card) => card.id === picked))
  );
}
