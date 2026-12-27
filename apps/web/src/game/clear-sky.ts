// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A clear day's sky, clear all the way round — #4976, epic #4637.
 *
 * ## What was wrong
 *
 * The one photographed sky, `farm_field_2k.hdr`, is blue with small clouds for
 * a little over a third of the way round and the edge of a storm for the rest.
 * The sky stands still and the rider turns under it, so a ride set to *clear*
 * was clear on one heading and overcast on the next.
 *
 * ## What is done
 *
 * The clear stretch ({@link CLEAR_STRETCH_FROM}) is laid round the horizon
 * {@link CLEAR_STRETCH_COPIES} times, a third of a turn apart, each fading into
 * the next over {@link CLEAR_STRETCH_FADE}. A third of a turn is wider than a
 * screen up to 20:9 shows at once, so no picture on one holds the same cloud
 * twice. ⚠️ Past about 2.47:1 a frame is wider than that, and one cloud can stand
 * at both of its edges (#4981). It is moved and never mirrored: a cloud
 * against its own mirror image is a shape a person sees at once.
 *
 * The photograph's sun stands among the clouds this takes away, so a sun is
 * put back in its place ({@link SUN_CORE}, {@link SUN_GLOW}): the sky is still
 * turned by it (`realistic-light.ts` §`skyRotation`), and still lights a
 * face turned to it more than one turned away.
 *
 * Then the whole of it is scaled by one number, so that a level surface gets
 * from it exactly what the photograph gave it. So nothing that is solved from
 * the sky's brightness moves: the fill, the sky's share in each weather, and
 * the light worked out offline for a built-in route (ADR 0118), which holds
 * shares of the sun and the sky and no colour of either.
 *
 * ## What is not touched
 *
 * Dusk, rain and an overcast are graded from the PHOTOGRAPH, clouds and all
 * (`three-renderer.ts` §`regradedSky`): they look as they did, and the storm is
 * right for them. The picture under the horizon is the photograph's too.
 *
 * ⚠️ **Where the stretch is, is a property of this one photograph.** A
 * different `REALISTIC_SKY` needs it re-read.
 *
 * Pure: no three, no DOM.
 */

import { skyRowElevation, skySun, upwardRadiance, type SkyPixels } from './realistic-light';

/**
 * Where the photograph's clear stretch starts, as a share of its width:
 * column 1 720 of 2 048, just before the big white cloud. It runs for a copy
 * and a fade, 783 columns or 138°, over the picture's seam to column 455,
 * where the storm's veil begins. Read off the committed file on 2026-12-27.
 */
export const CLEAR_STRETCH_FROM = 1720 / 2048;

/** How many times the stretch goes round. @see CLEAR_STRETCH_FROM */
export const CLEAR_STRETCH_COPIES = 3;

/** How far one copy fades into the next, as a share of the width: 100 columns of 2 048, 17.6°. */
export const CLEAR_STRETCH_FADE = 100 / 2048;

/**
 * The sun put back, in the photograph's own radiance: a small core, half gone a
 * degree from its middle, a third over the brightest texel the photograph has
 * once the sky is scaled (53 against 41), so that it is found where it was.
 */
export const SUN_CORE = { radiance: 40, degrees: 1.2 } as const;

/**
 * And the glow round it, falling smoothly to nothing at `degrees`, which is
 * 5° over the eye: the haze and the far hills converge on the sky from 5° to
 * 10° (`realistic-light.ts` §`REALISTIC_HORIZON_BAND`), and are not to be
 * lighter under the sun than the sky they meet.
 */
export const SUN_GLOW = { radiance: 2.6, degrees: 45 } as const;

/** The sun's colour, red, green and blue: a little warm. */
const SUN_COLOUR = [1, 0.97, 0.92] as const;

/** 0 to 1, level at both ends. */
const eased = (share: number): number => share * share * (3 - 2 * share);

/** What the sun adds, `cosine` being that of the angle from its middle. */
function sunAt(cosine: number): number {
  const degrees = (Math.acos(Math.min(1, cosine)) * 180) / Math.PI;
  if (degrees >= SUN_GLOW.degrees) return 0;
  return (
    SUN_CORE.radiance * Math.exp(-((degrees / SUN_CORE.degrees) ** 2)) +
    SUN_GLOW.radiance * (1 - degrees / SUN_GLOW.degrees) ** 4
  );
}

/**
 * `photograph`'s sky, clear all the way round. It is worked out a row at a time
 * as it is read, so read it in order; `photograph` must not change under it.
 */
export function clearSkyOf(photograph: SkyPixels): SkyPixels {
  const bare = unscaledClearSky(photograph);
  const gain = upwardRadiance(photograph) / upwardRadiance(bare);
  const horizon = photograph.width * 4 * Math.floor(photograph.height / 2);
  return {
    width: photograph.width,
    height: photograph.height,
    channel: (index) =>
      index >= horizon || index % 4 === 3 ? photograph.channel(index) : gain * bare.channel(index),
  };
}

function unscaledClearSky(photograph: SkyPixels): SkyPixels {
  const { width, height } = photograph;
  const sun = skySun(photograph);
  const from = Math.round(CLEAR_STRETCH_FROM * width);
  const fade = Math.max(1, Math.round(CLEAR_STRETCH_FADE * width));
  /** Where each copy starts, in columns round from `from`. */
  const starts = Array.from({ length: CLEAR_STRETCH_COPIES }, (_, copy) =>
    Math.round((copy * width) / CLEAR_STRETCH_COPIES),
  );
  const texels = new Float32Array(width * 4);
  let held = -1;

  const fill = (row: number): void => {
    const at = (column: number): number => (row * width + (column % width)) * 4;
    const elevation = skyRowElevation(row, height);
    const up = Math.sin(elevation) * Math.sin(sun.elevation);
    const level = Math.cos(elevation) * Math.cos(sun.elevation);
    starts.forEach((start, copy) => {
      const end = starts[copy + 1] ?? width;
      // The copy before this one is this many columns further on in the stretch.
      const before = start - (starts[copy - 1] ?? (starts.at(-1) as number) - width);
      for (let column = 0; column < end - start; column += 1) {
        const near = at(from + column);
        const far = at(from + column + before);
        const share = column < fade ? eased((column + 0.5) / fade) : 1;
        const to = ((from + start + column) % width) * 4;
        const round = 2 * Math.PI * ((to / 4 + 0.5) / width - sun.u);
        const glow = sunAt(up + level * Math.cos(round));
        for (let channel = 0; channel < 3; channel += 1) {
          const own = photograph.channel(near + channel);
          const sky =
            share < 1 ? own * share + photograph.channel(far + channel) * (1 - share) : own;
          texels[to + channel] = sky + glow * (SUN_COLOUR[channel] as number);
        }
      }
    });
  };

  return {
    width,
    height,
    channel: (index) => {
      const row = Math.floor(index / (width * 4));
      if (row !== held) {
        fill(row);
        held = row;
      }
      return texels[index - row * width * 4] as number;
    },
  };
}
