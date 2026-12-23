// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the grown species' maps a load asks for — #4640.
 *
 * One list, read by `realistic-textures.test.ts`, which holds it to what a real
 * load fetches, and by `browser/game.browser.spec.ts`, whose count of the
 * textures on the GPU runs in the nightly project only. Counted apart, the
 * nightly one still added every committed bark after the renderer had stopped
 * fetching them, and no check a merge waits for could say so.
 *
 * ⚠️ `-testing.ts`, so `check-wiring.mjs` §`isTestSupport` treats it as what it
 * is rather than as product code nothing imports.
 */

import { GROWN_WEAR } from './grown-maps';
import { GROWN_SPECIES } from './grown-trees';
import { REALISTIC_GROWN_BARK, REALISTIC_GROWN_LEAVES } from './realistic-assets';
import { isPlantedShape } from './scenery-plan';

/**
 * The species grown in code that a setting plants — #4640: the two bushes.
 * The renderer grows no other and fetches no other's bark
 * (`scenery-plan.ts` §`isPlantedShape`), so these are what a load can show.
 */
export const PLANTED_GROWN_SPECIES = GROWN_SPECIES.filter((species) => isPlantedShape(species.id));

/** The grown species' maps a load asks for: the leaf atlas, and a planted species' bark. */
export function plantedGrownMapFiles(): string[] {
  return [
    ...Object.values(REALISTIC_GROWN_LEAVES),
    ...PLANTED_GROWN_SPECIES.flatMap((species) => {
      const bark = GROWN_WEAR[species.id]?.bark;
      return bark === undefined ? [] : Object.values(REALISTIC_GROWN_BARK[bark]);
    }),
  ];
}
