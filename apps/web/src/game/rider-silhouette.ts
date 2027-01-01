// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic riders' bike-shaped shadow — #626, option 1: a silhouette
 * made once, cast every frame by arithmetic.
 *
 * ## One picture, every heading and every sun
 *
 * #626 offered a silhouette "rendered orthographically along the sun" — but a
 * rider turns, so the sun's direction in the BICYCLE's frame changes on every
 * bend, and a picture taken along one sun is the wrong shape at every other
 * heading. What is made instead is the rider and bicycle seen from the SIDE —
 * {@link rasteriseSilhouette}, along the bicycle against height, with how far
 * each covered texel reaches across the bicycle kept beside it — and the
 * shadow is thrown from that picture every frame: a point `y` up, `z` along
 * and `x` across lands on the ground at `x + y·t_a` across and `z + y·t_c`
 * along, where `(t_a, t_c)` is the sun's throw per metre of height in the
 * bicycle's own frame ({@link silhouetteThrow}). The picture does not depend
 * on the sun or the heading at all, so it is made once, when the realistic
 * rider is, and never again — where #626 expected to remake it per route.
 *
 * ⚠️ **What it gets wrong, stated.** The body is treated as thin across the
 * bicycle: each texel of the side view is a segment `±reach` wide, which is
 * right for a wheel, a tube and a torso seen from the side and slightly
 * generous for the bars. The legs are drawn at one pose (the cranks level) and
 * do not turn in the shadow — #626 accepted that for this option. Like the
 * round blob it lies on a road that climbs (`contact-shadow.ts`
 * §`onTheSlope`), and is as long as on a level one.
 *
 * ## ⚠️ The wheels are not hoops — #5026
 *
 * A texel is some 7 mm by 13 and a spoke's blade 3, so the few spokes that
 * covered a texel's middle left specks, the softening took those, and each
 * wheel cast a ring with nothing in it. Its disc casts what the eye has of it
 * instead: `aero-bike.ts` §`wheelHaze`, the share of the light the spokes of a
 * turning wheel hide. At a standstill too: the picture is made once.
 *
 * ## Where the arithmetic runs
 *
 * `three-renderer.ts` §`RiderSilhouetteBelt` draws it: one instanced quad a
 * casting rider, a fragment shader that walks up the heights that could have
 * cast onto each ground point ({@link SILHOUETTE_TAPS} of them) and reads the
 * picture there. {@link silhouetteCoverage} is that shader in TypeScript, for
 * the tests; the browser gate reads the shipped shader off the drawing buffer.
 *
 * Who casts one is `contact-shadow.ts` §`CASTS_CONTACT_SHADOW` — the ghost does
 * not (#426, #93) — and the sun is `world.ts`'s one sun through
 * `contact-shadow.ts` §`sunThrowPerMetre`. Pure: no `three`, no clock.
 */

import { WHEEL_HAZE_RADIUS_METRES, wheelHaze } from './aero-bike';
import { combinedLean, WHEEL_RADIUS } from './bicycle';
import { CASTS_CONTACT_SHADOW, sunThrowPerMetre, type SunThrow } from './contact-shadow';
import type { RiderMarker } from './port';
import type { SunStyle } from './world';

/** The silhouette's texels ALONG the bicycle: **256**. */
export const SILHOUETTE_ALONG_TEXELS = 256;

/** The silhouette's texels UP: **128**. */
export const SILHOUETTE_UP_TEXELS = 128;

/**
 * One silhouette's bytes on the GPU: two 8-bit channels — covered, and how far
 * across it reaches — at {@link SILHOUETTE_ALONG_TEXELS} ×
 * {@link SILHOUETTE_UP_TEXELS}, with no mipmaps: **64 KiB**. The day's and
 * dusk's together (#4877) are #626's 128 KiB
 * (`realistic-budget.ts` §`REALISTIC_RIDER_SILHOUETTE_BYTES`).
 *
 * @test-facing held by `rider-silhouette.test.ts` against that ceiling and
 * against the texture the belt builds; the belt sizes the texture from the
 * two texel counts
 */
export const SILHOUETTE_TEXTURE_BYTES = SILHOUETTE_ALONG_TEXELS * SILHOUETTE_UP_TEXELS * 2;

/**
 * The most heights the shader reads for one ground point of the day's picture:
 * **24** — 32 until #4644, over the rider's whole height, evenly and at every point. They are
 * spent where they are needed now: only over the heights whose cast can fall on
 * that point, {@link SILHOUETTE_TAPS_PER_METRE} of them, closer together near
 * the road ({@link silhouetteTapAt}), where the shadow is sharp, and no more once
 * the point is as good as covered ({@link SILHOUETTE_COVERED}). Dusk's picture
 * has its own ({@link DUSK_RIM}).
 * `realistic-textures.test.ts` holds them to 200 on the real rider.
 */
export const SILHOUETTE_TAPS = 24;

/** How many a metre of height, up to {@link SILHOUETTE_TAPS}. */
export const SILHOUETTE_TAPS_PER_METRE = 16;

/**
 * And how many a metre of SHADOW, for a sun that throws it longer than the
 * rider is tall: at dusk a point is cast on from a few centimetres of height,
 * which are half a metre of road, and by the metre of height alone one read
 * went between them and the wheels cast nothing.
 */
export const SILHOUETTE_TAPS_PER_SHADOW_METRE = 24;

/** How covered a point is when the shader stops reading: the rest is under a grey level. */
export const SILHOUETTE_COVERED = 0.98;

/** How much closer together than evenly the lowest of them are, by day: half as far apart. */
const SILHOUETTE_TAPS_FOOT = 0.5;

/** How far up its range a tap `share` of the way through is read, `foot` as far apart at the foot. */
function silhouetteTapAt(share: number, foot: number): number {
  return share * (foot + (1 - foot) * share);
}

/**
 * How much a covered texel's reach is softened either side, in metres: 1 cm,
 * so a tube's shadow has an edge rather than a stair.
 */
export const SILHOUETTE_EDGE_METRES = 0.01;

/** How much room the quad leaves round the cast silhouette, in metres. */
export const SILHOUETTE_MARGIN_METRES = 0.05;

/**
 * How much softer the shadow is for every metre up the rider it is cast from:
 * **0.08** — #4644. A tree's shadow beside it is softened over 1.6 m either way
 * (`shade-window.ts` §`SHADE_SUN`), a Gaussian about 0.7 m wide for a crown
 * whose middle is 5 to 9 m up: 0.08 to 0.14 a metre, and this is the least of
 * them, at which a wheel and a leg still read. So a wheel's shadow is sharp
 * where it meets its tyre, the head's is soft, and the two shadows on one road
 * read as one sun's.
 */
export const SILHOUETTE_SOFTEN_PER_METRE = 0.08;

/**
 * How soft the edge of a cast silhouette is, on which side of the shape's own
 * edge, and how the shader looks for an edge that soft: a firm one falls
 * between reads that a soft one does not.
 */
export interface SilhouetteRim {
  /** How far the softness reaches either side of the rim's middle, for every metre up the rider. */
  readonly perMetre: number;
  /**
   * How much of the rim lies outside the shape: a half is centred on its edge,
   * and takes as much off a thin or a small shape as it puts round it.
   */
  readonly outside: number;
  /** @see SILHOUETTE_TAPS */
  readonly most: number;
  /** @see SILHOUETTE_TAPS_PER_SHADOW_METRE */
  readonly perShadowMetre: number;
  /** How far apart the lowest reads are, as a share of evenly: 1 is evenly. */
  readonly foot: number;
  /** Whether only the heights inside {@link RiderSilhouette.taper} are read, or those inside the whole reach. */
  readonly tapered: boolean;
}

/** How the shader reads the day's picture. */
const DAY_READS = {
  most: SILHOUETTE_TAPS,
  perShadowMetre: SILHOUETTE_TAPS_PER_SHADOW_METRE,
  foot: SILHOUETTE_TAPS_FOOT,
  tapered: false,
} as const;

/** A picture's edge as it was rasterised. */
const CRISP_RIM: SilhouetteRim = Object.freeze({
  perMetre: 0,
  outside: 0.5,
  ...DAY_READS,
});

/** The day's rim: a tree's shadow's own, centred as that is. */
export const DAY_RIM: SilhouetteRim = Object.freeze({
  perMetre: SILHOUETTE_SOFTEN_PER_METRE,
  outside: 0.5,
  ...DAY_READS,
});

/**
 * Dusk's rim — #4877: a quarter of the day's softness and three quarters of it
 * outside the shape. A sun 8° up throws a rider seven times their height, so
 * the day's rim thins a head's shadow over metres of road: the solid part of
 * the shadow the owner approved on 2026-11-28 fell from 6.2 to 2.0 m². With
 * this one it is 6.2 m², an edge is firm where a wheel stands on its tyre, and
 * the head's is still spread over a third of a metre along the throw.
 * `realistic-textures.test.ts` holds the solid part to the approved one's.
 *
 * Read evenly and closer together than the day's, up to **32** a point. With
 * the day's reads it missed 0.07 of itself, where 0.04 is allowed. What that
 * costs is had back from the heights that cannot reach a point, which are not
 * read ({@link SilhouetteTaper}): fewer reads in all than the day's picture
 * takes under the same sun, and no more GPU time.
 */
export const DUSK_RIM: SilhouetteRim = Object.freeze({
  perMetre: 0.02,
  outside: 0.75,
  most: 32,
  perShadowMetre: 42,
  foot: 1,
  tapered: true,
});

/** How far across the bicycle a wheel's spokes reach, either side: about the rim's own half width. */
const SPOKE_REACH_METRES = 0.012;

/** How far past a shape's edge its rim reaches, for a softness of one. */
function rimReach(rim: SilhouetteRim): number {
  return 2 * rim.outside;
}

/** Where the side view sits in the bicycle's frame, and how far it reaches across. */
export interface SilhouetteBounds {
  /** The rearmost and foremost `z` the picture spans. */
  readonly zMin: number;
  readonly zMax: number;
  /** The picture's top, in metres above the road; its bottom is the road. */
  readonly height: number;
  /** The furthest any covered texel reaches across the bicycle, `|x|`. */
  readonly reach: number;
}

/** A rider's width by height, as a line over it: a wheel is narrower than the shoulders. */
export interface SilhouetteTaper {
  /** At the road, metres. */
  readonly from: number;
  /** For each metre up. */
  readonly grows: number;
}

/** The side view: its bounds, and two bytes a texel — covered, and reach as a share of `bounds.reach`. */
export interface RiderSilhouette {
  readonly bounds: SilhouetteBounds;
  /** How its shadow's edge is softened: along and up in the texels already, across by the shader. */
  readonly rim: SilhouetteRim;
  /** No row reaches further across than `from + y · grows`, nor than `bounds.reach`. */
  readonly taper: SilhouetteTaper;
  /** Row by row from the road up, `SILHOUETTE_ALONG_TEXELS` a row, red then green. */
  readonly texels: Uint8Array;
}

/** A rider's side view as each light casts it. */
export interface RiderSilhouettes {
  /** With {@link DAY_RIM}. */
  readonly day: RiderSilhouette;
  /** With {@link DUSK_RIM}. */
  readonly dusk: RiderSilhouette;
}

/**
 * The rider and bicycle seen from the side, from their triangles — #626.
 *
 * `positions` is every triangle's three corners, `x, y, z` each, in the
 * bicycle's own frame (`+Z` forward, `+Y` up, `+X` across), unindexed. Each
 * triangle is filled where it covers a texel's centre, and the texel keeps the
 * largest `|x|` found there. Nothing under the road (`y < 0`) is drawn.
 *
 * `room` is how much empty picture is left behind, ahead and above, in metres,
 * for {@link softenedSilhouette} to spread into.
 *
 * @throws on a list that is not whole triangles or holds no triangle at all.
 */
export function rasteriseSilhouette(positions: Float32Array, room = 0): RiderSilhouette {
  if (positions.length === 0 || positions.length % 9 !== 0) {
    throw new Error(`a silhouette needs whole triangles, not ${String(positions.length)} numbers`);
  }
  let zMin = Number.POSITIVE_INFINITY;
  let zMax = Number.NEGATIVE_INFINITY;
  let height = 0;
  let reach = 0;
  for (let at = 0; at < positions.length; at += 3) {
    const x = positions[at] as number;
    const y = positions[at + 1] as number;
    const z = positions[at + 2] as number;
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
    height = Math.max(height, y);
    reach = Math.max(reach, Math.abs(x));
  }
  zMin -= room;
  zMax += room;
  height += room;
  const bounds: SilhouetteBounds = { zMin, zMax, height, reach };
  const across = SILHOUETTE_ALONG_TEXELS;
  const up = SILHOUETTE_UP_TEXELS;
  const texelZ = (zMax - zMin) / across;
  const texelY = height / up;
  const reaches = new Float32Array(across * up).fill(-1);
  for (let at = 0; at < positions.length; at += 9) {
    const ax = positions[at] as number;
    const ay = positions[at + 1] as number;
    const az = positions[at + 2] as number;
    const bx = positions[at + 3] as number;
    const by = positions[at + 4] as number;
    const bz = positions[at + 5] as number;
    const cx = positions[at + 6] as number;
    const cy = positions[at + 7] as number;
    const cz = positions[at + 8] as number;
    // The triangle in (z, y); its area's sign is its winding, which a side
    // view does not care about.
    const area = (bz - az) * (cy - ay) - (cz - az) * (by - ay);
    // A triangle seen edge-on covers no texel centre of its own; the
    // triangles beside it do.
    if (area === 0) continue;
    const lowColumn = Math.max(0, Math.floor((Math.min(az, bz, cz) - zMin) / texelZ));
    const highColumn = Math.min(across - 1, Math.floor((Math.max(az, bz, cz) - zMin) / texelZ));
    const lowRow = Math.max(0, Math.floor(Math.min(ay, by, cy) / texelY));
    const highRow = Math.min(up - 1, Math.floor(Math.max(ay, by, cy) / texelY));
    for (let row = lowRow; row <= highRow; row += 1) {
      const y = (row + 0.5) * texelY;
      for (let column = lowColumn; column <= highColumn; column += 1) {
        const z = zMin + (column + 0.5) * texelZ;
        const u = ((z - az) * (cy - ay) - (cz - az) * (y - ay)) / area;
        const v = ((bz - az) * (y - ay) - (z - az) * (by - ay)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const x = Math.abs(ax + u * (bx - ax) + v * (cx - ax));
        const index = row * across + column;
        if (x > (reaches[index] as number)) reaches[index] = x;
      }
    }
  }
  const texels = new Uint8Array(across * up * 2);
  for (let index = 0; index < across * up; index += 1) {
    const found = reaches[index] as number;
    if (found < 0) continue;
    texels[index * 2] = 255;
    texels[index * 2 + 1] = reach > 0 ? Math.round((found / reach) * 255) : 0;
  }
  return { bounds, rim: CRISP_RIM, taper: { from: reach, grows: 0 }, texels };
}

/**
 * The rider's side view as their shadow is cast from it — #4644: rasterised
 * with room round it, and each row softened along and up by `rim` times its
 * height. The softness ACROSS the bicycle is the shader's, since the picture
 * has no texels across.
 *
 * `hubs` is where along the bicycle each wheel stands, a wheel's radius up:
 * inside it the picture is at least as covered as its spokes cover it (#5026).
 *
 * Done once, when the picture is made: the shader takes the taps it took.
 */
export function softenedSilhouette(
  positions: Float32Array,
  rim: SilhouetteRim = DAY_RIM,
  hubs: readonly number[] = [],
): RiderSilhouette {
  let top = 0;
  for (let at = 1; at < positions.length; at += 3) top = Math.max(top, positions[at] as number);
  const crisp = rasteriseSilhouette(positions, top * rim.perMetre);
  const { zMin, zMax, height } = crisp.bounds;
  const across = SILHOUETTE_ALONG_TEXELS;
  const up = SILHOUETTE_UP_TEXELS;
  const texelZ = (zMax - zMin) / across;
  const texelY = height / up;
  // Two channels: how covered, and the reach where it is, weighted by the cover.
  let covered = new Float32Array(across * up);
  let reached = new Float32Array(across * up);
  for (let index = 0; index < across * up; index += 1) {
    covered[index] = (crisp.texels[index * 2] as number) / 255;
    reached[index] = (covered[index] as number) * (crisp.texels[index * 2 + 1] as number);
  }
  const blade = (SPOKE_REACH_METRES / crisp.bounds.reach) * 255;
  for (const hub of hubs) {
    const first = Math.max(0, Math.floor((hub - WHEEL_HAZE_RADIUS_METRES - zMin) / texelZ));
    const last = Math.min(across - 1, Math.ceil((hub + WHEEL_HAZE_RADIUS_METRES - zMin) / texelZ));
    for (let row = 0; row < up; row += 1) {
      for (let column = first; column <= last; column += 1) {
        const index = row * across + column;
        const haze = wheelHaze(
          Math.hypot(zMin + (column + 0.5) * texelZ - hub, (row + 0.5) * texelY - WHEEL_RADIUS),
        );
        if (haze <= (covered[index] as number)) continue;
        covered[index] = haze;
        reached[index] = haze * blade;
      }
    }
  }
  // Two box passes each way: a tent, whose edge has no corner in it.
  const radius = (row: number): number => ((row + 0.5) * texelY * rim.perMetre) / 2;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [stride, count, texel, alongRow] of [
      [1, across, texelZ, true],
      [across, up, texelY, false],
    ] as const) {
      covered = boxed(covered, stride, count, texel, alongRow, radius);
      reached = boxed(reached, stride, count, texel, alongRow, radius);
    }
  }
  const texels = new Uint8Array(across * up * 2);
  for (let index = 0; index < across * up; index += 1) {
    const cover = covered[index] as number;
    if (cover * 255 < 0.5) continue;
    // A rim wholly outside is whole from the shape's own edge, where the average is a half.
    texels[index * 2] = Math.round(Math.min(1, cover * 2 * rim.outside) * 255);
    texels[index * 2 + 1] = Math.round((reached[index] as number) / cover);
  }
  const { reach } = crisp.bounds;
  const taper = rim.tapered ? taperOf(texels, reach, height) : crisp.taper;
  return { bounds: crisp.bounds, rim, taper, texels };
}

/** The lowest line over every row's reach that reaches `reach` more at the top than at the road. */
function taperOf(texels: Uint8Array, reach: number, height: number): SilhouetteTaper {
  const grows = reach / height;
  let from = 0;
  for (let index = 0; index < SILHOUETTE_ALONG_TEXELS * SILHOUETTE_UP_TEXELS; index += 1) {
    // From half a row below its middle's, which the texture's filter spreads it to.
    const y = ((Math.floor(index / SILHOUETTE_ALONG_TEXELS) - 0.5) / SILHOUETTE_UP_TEXELS) * height;
    from = Math.max(from, ((texels[index * 2 + 1] as number) / 255) * reach - y * grows);
  }
  return { from, grows };
}

/** One box average of `from` along `stride`, `radius` of its row either way, nothing past the edge. */
function boxed(
  from: Float32Array,
  stride: number,
  count: number,
  texel: number,
  alongRow: boolean,
  radius: (row: number) => number,
): Float32Array<ArrayBuffer> {
  const into = new Float32Array(from.length);
  const lines = from.length / count;
  const sums = new Float64Array(count + 1);
  for (let line = 0; line < lines; line += 1) {
    const start = alongRow ? line * count : line;
    for (let at = 0; at < count; at += 1) {
      sums[at + 1] = (sums[at] as number) + (from[start + at * stride] as number);
    }
    for (let at = 0; at < count; at += 1) {
      const reach = Math.round(radius(alongRow ? line : at) / texel);
      const low = Math.max(0, at - reach);
      const high = Math.min(count, at + reach + 1);
      into[start + at * stride] =
        ((sums[high] as number) - (sums[low] as number)) / (reach * 2 + 1);
    }
  }
  return into;
}

/**
 * The sun's throw per metre of height in one rider's own frame, and leaning
 * with them — written into `into`. `across` is along the bicycle's `+X`
 * (`(headingZ, −headingX)` on the ground), `along` along its heading.
 *
 * A rider leaning `φ` (`bicycle.ts` §`combinedLean` — the pair's, as
 * `contact-shadow.ts` throws the blob, #586) holds a point `y` up at `−y·sin φ`
 * across and `y·cos φ` up, so its shadow lands at `y·(t_a·cos φ − sin φ)`
 * across and `y·t_c·cos φ` along: the throw of a leaning rider is that.
 *
 * ⚠️ **Only the height term is leaned — an approximation, stated.** A point
 * `x` across the bicycle, leaned, lands at `x·(cos φ + t_a·sin φ)` across and
 * gains `x·sin φ·t_c` along; both are dropped, so the picture's width is
 * thrown as if the rider were upright. The error is at most `bounds.reach`
 * times `|cos φ + t_a·sin φ − 1|` across and `sin φ·|t_c|` along — a few
 * centimetres at `racing-line.ts`'s 38.7° cap. The lean branch is unit-tested
 * for its sign only, and the browser gate rides a level, straight route, so
 * no gate compares a LEANING silhouette with the twin (#872's review).
 *
 * @returns whether this rider casts one — `false` for the ghost
 * (`contact-shadow.ts` §`CASTS_CONTACT_SHADOW`) and under a sun at or below the
 * horizon; `into` is then untouched. Allocates nothing.
 */
export function silhouetteThrow(
  marker: RiderMarker,
  sun: Pick<SunStyle, 'x' | 'y' | 'z'>,
  into: SunThrow,
): boolean {
  if (!Object.hasOwn(CASTS_CONTACT_SHADOW, marker.kind) || !CASTS_CONTACT_SHADOW[marker.kind]) {
    return false;
  }
  if (!sunThrowPerMetre(sun, THROW)) {
    return false;
  }
  const across = THROW.x * marker.headingZ - THROW.z * marker.headingX;
  const along = THROW.x * marker.headingX + THROW.z * marker.headingZ;
  const lean = combinedLean(marker.lean, marker.bodyLean);
  into.x = across * Math.cos(lean) - Math.sin(lean);
  into.z = along * Math.cos(lean);
  return true;
}

/** Reused by {@link silhouetteThrow}, which runs for every rider on every frame. */
const THROW: SunThrow = { x: 0, z: 0 };

/**
 * The ground rectangle a cast silhouette can cover, in the bicycle's frame.
 *
 * @test-facing the type of {@link silhouetteFootprint}, whose reason applies
 */
export interface SilhouetteFootprint {
  acrossMin: number;
  acrossMax: number;
  alongMin: number;
  alongMax: number;
}

/**
 * Where on the ground, in the bicycle's frame, a `silhouette` thrown by
 * `thrown` can land — the quad the shader is run over — written into `into`.
 * The picture's four corners cast, widened by its reach, its rim and a margin.
 *
 * @test-facing the vertex shader's own arithmetic (`three-renderer.ts`
 * §`SILHOUETTE_VERTEX`) in TypeScript: `rider-silhouette.test.ts` holds that
 * nothing {@link silhouetteCoverage} covers falls outside it, and
 * `realistic-textures.test.ts` measures the real shadow over it
 */
export function silhouetteFootprint(
  { bounds, rim }: Pick<RiderSilhouette, 'bounds' | 'rim'>,
  thrown: SunThrow,
  into: SilhouetteFootprint,
): SilhouetteFootprint {
  const topAcross = bounds.height * thrown.x;
  const topAlong = bounds.height * thrown.z;
  const edge =
    bounds.reach + SILHOUETTE_MARGIN_METRES + bounds.height * rim.perMetre * rimReach(rim);
  into.acrossMin = Math.min(0, topAcross) - edge;
  into.acrossMax = Math.max(0, topAcross) + edge;
  into.alongMin = bounds.zMin + Math.min(0, topAlong) - SILHOUETTE_MARGIN_METRES;
  into.alongMax = bounds.zMax + Math.max(0, topAlong) + SILHOUETTE_MARGIN_METRES;
  return into;
}

/**
 * How covered one ground point is, 0 to 1 — the shader's own arithmetic in
 * TypeScript, #626. `across` and `along` are the point in the bicycle's frame,
 * from the marker's origin on the road.
 *
 * Every height that could have cast onto the point is one where `|x|` —
 * `across − y·t_a` — is inside the picture's largest reach; the shader reads
 * some of them (the rim's `most`, or `most` here) and keeps the most covered.
 * Since #4644 only over the heights where `z` is inside the picture too. Texels
 * are read NEAREST here; the shader's texture filter is linear, which only
 * softens an edge by a texel.
 *
 * @test-facing held by `rider-silhouette.test.ts`, which measures a cast
 * shadow's shape with it; the shipped shader is `three-renderer.ts`
 * §`SILHOUETTE_FRAGMENT`, which the browser gate reads off the drawing buffer
 */
export function silhouetteCoverage(
  silhouette: RiderSilhouette,
  thrown: SunThrow,
  across: number,
  along: number,
  most?: number,
): number {
  const { zMin, zMax, height, reach } = silhouette.bounds;
  const { perMetre, outside, foot } = silhouette.rim;
  let low = 0;
  let high = height;
  if (Math.abs(thrown.x) > 1e-4) {
    // #4644: and the softness past the reach, each height's own: the point is
    // inside `wide + y * soften` of the cast at the heights between these.
    const wide = reach + SILHOUETTE_EDGE_METRES * rimReach(silhouette.rim);
    const soften = perMetre * rimReach(silhouette.rim);
    const away = Math.abs(thrown.x);
    const side = thrown.x < 0 ? -across : across;
    low = Math.max(0, (side - wide) / (away + soften));
    if (away > soften) {
      high = Math.min(height, (side + wide) / (away - soften));
    }
    // #4877: and inside the taper, which is the whole reach again by day.
    const slim = wide - reach + silhouette.taper.from;
    const slope = soften + silhouette.taper.grows;
    low = Math.max(low, (side - slim) / (away + slope));
    if (away > slope) {
      high = Math.min(high, (side + slim) / (away - slope));
    }
  }
  if (Math.abs(thrown.z) > 1e-4) {
    const a = (along - zMax) / thrown.z;
    const b = (along - zMin) / thrown.z;
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
  }
  if (high < low) return 0;
  let cover = 0;
  const often = Math.max(
    SILHOUETTE_TAPS_PER_METRE,
    silhouette.rim.perShadowMetre * Math.hypot(thrown.x, thrown.z),
  );
  const taps = most ?? Math.min(silhouette.rim.most, Math.ceil((high - low) * often));
  for (let tap = 0; tap < taps; tap += 1) {
    if (cover > SILHOUETTE_COVERED) break;
    const y = low + (high - low) * silhouetteTapAt((tap + 0.5) / taps, foot);
    const z = along - y * thrown.z;
    const x = Math.abs(across - y * thrown.x);
    const u = (z - zMin) / (zMax - zMin);
    const v = y / height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
    const column = Math.floor(u * SILHOUETTE_ALONG_TEXELS);
    const row = Math.floor(v * SILHOUETTE_UP_TEXELS);
    const index = (row * SILHOUETTE_ALONG_TEXELS + column) * 2;
    const covered = (silhouette.texels[index] as number) / 255;
    const edge = ((silhouette.texels[index + 1] as number) / 255) * reach;
    const soft = SILHOUETTE_EDGE_METRES + y * perMetre;
    const inside = Math.min(1, Math.max(0, (edge - x) / (2 * soft) + outside));
    cover = Math.max(cover, covered * inside);
  }
  return cover;
}

/**
 * The covered shape's aspect ALONG the bicycle, from a grid of coverage
 * samples — #626's measure: the root of the ratio of the covered area's second
 * moments along and across, which is 1 for a disc and its length over its
 * width for a long, thin thing. `covered(across, along)` answers one point;
 * the grid spans the rectangle given, `step` apart.
 *
 * @test-facing held by `realistic-textures.test.ts`, which prints it beside
 * the round blob's to show why #626's aspect criterion cannot tell the two
 * apart
 */
export function coveredAspect(
  covered: (across: number, along: number) => boolean,
  footprint: SilhouetteFootprint,
  step: number,
): number {
  let count = 0;
  let sumA = 0;
  let sumC = 0;
  let sumAA = 0;
  let sumCC = 0;
  for (let a = footprint.acrossMin; a <= footprint.acrossMax; a += step) {
    for (let c = footprint.alongMin; c <= footprint.alongMax; c += step) {
      if (!covered(a, c)) continue;
      count += 1;
      sumA += a;
      sumC += c;
      sumAA += a * a;
      sumCC += c * c;
    }
  }
  if (count === 0) return Number.NaN;
  const varianceA = sumAA / count - (sumA / count) ** 2;
  const varianceC = sumCC / count - (sumC / count) ** 2;
  return Math.sqrt(varianceC / Math.max(varianceA, 1e-12));
}
