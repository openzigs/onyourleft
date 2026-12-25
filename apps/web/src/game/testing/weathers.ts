// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every weather a ride is drawn in, and how thick the realistic world's fog is
 * in it, by the product's own rules — #4643's tests of what the air leaves of
 * the land. A Delivery round's rain thickens the haze and an ordinary ride's
 * does not (`weather-look.ts` §`weatheredWorld`), so each stands here twice.
 */

import { realisticSharesIn } from '../realistic-look';
import { weatheredWorld } from '../weather-look';
import { thinnedFogDensity, worldStyle } from '../world';
import { skylineFixture } from './urban-fixtures';

export function weathersRidden(): readonly { readonly name: string; readonly density: number }[] {
  const world = worldStyle(skylineFixture().profile);
  const looks = {
    clear: { dusk: false, rain: false },
    dusk: { dusk: true, rain: false },
    overcast: { dusk: false, rain: false, overcast: true },
    rain: { dusk: false, rain: true },
    'rain at dusk': { dusk: true, rain: true },
  };
  return Object.entries(looks).flatMap(([name, weather]) =>
    [false, true].map((round) => ({
      name: round ? `${name}, on a round` : name,
      density: thinnedFogDensity(
        weatheredWorld(world, weather, round).fogDensity,
        realisticSharesIn(weather).fog,
      ),
    })),
  );
}
