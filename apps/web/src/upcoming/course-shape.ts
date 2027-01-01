// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A course as a picture**: its outline from above and its hills — #5132,
 * ADR 0128 D-15.
 *
 * Drawn from this app's OWN course files, by the id an event names. An
 * instance sends no line and no height, and could not: there is nothing in its
 * answer this module reads but that id. An id this app does not hold has no
 * picture, and nothing is drawn in its place.
 *
 * ## One scale for every course
 *
 * The hills are drawn to one height, {@link HILL_SCALE_METRES}, whatever the
 * course, so a flat course looks flat beside a hilly one. The tallest circuit
 * is 39 m from its lowest point to its highest. A mountain road is fifty times
 * that, and is drawn to fill the height instead: on one scale with it every
 * circuit would be a straight line. The climb stands beside it in words.
 *
 * The colours are the ride screen's own (`game/hud/look-ahead.ts`
 * §`routeBands`), so a steep stretch is the colour it will be on the road.
 */

import type { RouteProfile } from '@onyourleft/domain';

import { routeBands, type GradeBandKey } from '../game/hud/look-ahead';
import type { PresetCard, RidableRoute } from '../game/StageChooser';

/** The height of road that fills the drawing of a course no taller than it. */
export const HILL_SCALE_METRES = 46;

/** How many points the outline and the hills' top line are drawn through. */
const OUTLINE_POINTS = 240;
const HILL_COLUMNS = 96;

/** Over how long a stretch a course's steepest grade is measured. */
const STEEPEST_OVER_METRES = 100;

/** What an event is told of a course by, and drawn from. */
export interface BundledCourse {
  readonly name: string;
  readonly profile: RouteProfile;
}

/** A course's outline, in units of its own longer side being 100. */
export interface CourseOutline {
  readonly width: number;
  readonly height: number;
  /** An SVG path. */
  readonly line: string;
  /** The start line, across the road: an SVG path. */
  readonly gate: string;
}

/** A course's hills, in a box {@link HILLS_BOX} wide and high. */
export interface CourseHills {
  readonly bands: readonly { readonly band: GradeBandKey; readonly path: string }[];
  readonly top: string;
}

/** The hills' drawing is this many units in both directions, and stretched to its box. */
export const HILLS_BOX = 100;

const two = (value: number): string => String(Math.round(value * 100) / 100);
const through = (points: readonly (readonly [number, number])[]): string =>
  points.map(([x, y]) => `${two(x)} ${two(y)}`).join('L');

/**
 * The built-in courses, by the id an event names them with: read from the
 * bundle, and from nowhere else. A file the bundle cannot deliver leaves its
 * courses out, and the events on them without a picture.
 */
export async function bundledCourses(
  sources: {
    readonly circuits: () => Promise<readonly RidableRoute[]>;
    readonly presets: () => Promise<readonly PresetCard[]>;
  } = {
    circuits: async () => (await import('../game/circuits/circuits')).loadBuiltInCircuits(),
    presets: async () => (await import('../game/presets/presets')).loadBuiltInPresets(),
  },
): Promise<ReadonlyMap<string, BundledCourse>> {
  const none = (): readonly never[] => [];
  const [circuits, presets] = await Promise.all([
    sources.circuits().catch(none),
    sources.presets().catch(none),
  ]);
  return new Map(
    [...circuits, ...presets.map((card) => card.route)].map(({ id, name, profile }) => [
      id,
      { name, profile },
    ]),
  );
}

/** The outline, turned where it must be so that its longer side lies across. */
export function courseOutline(profile: RouteProfile): CourseOutline {
  const { positions } = profile;
  const middle = positions[Math.floor(positions.length / 2)]?.latitude ?? 0;
  const narrowing = Math.cos((middle * Math.PI) / 180);
  const stride = Math.max(1, Math.floor(positions.length / OUTLINE_POINTS));
  const plain = positions
    .filter((_each, index) => index % stride === 0 || index === positions.length - 1)
    .map(({ latitude, longitude }) => [longitude * narrowing, -1 * latitude] as const);
  const xs = plain.map(([x]) => x);
  const ys = plain.map(([, y]) => y);
  const [west, east] = [Math.min(...xs), Math.max(...xs)];
  const [north, south] = [Math.min(...ys), Math.max(...ys)];
  const turned = south - north > east - west;
  const scale = 100 / Math.max(east - west, south - north, Number.EPSILON);
  const points = plain.map(([x, y]): readonly [number, number] =>
    turned ? [(y - north) * scale, (east - x) * scale] : [(x - west) * scale, (y - north) * scale],
  );
  const [startX, startY] = points[0] ?? [0, 0];
  const [nextX, nextY] = points[3] ?? [1, 0];
  const across = Math.atan2(nextY - startY, nextX - startX) + Math.PI / 2;
  const [half, rise] = [Math.cos(across) * 5, Math.sin(across) * 5];
  return {
    width: (turned ? south - north : east - west) * scale,
    height: (turned ? east - west : south - north) * scale,
    line: `M${through(points)}${profile.loop ? 'Z' : ''}`,
    gate: `M${through([
      [startX - half, startY - rise],
      [startX + half, startY + rise],
    ])}`,
  };
}

/** One lap's hills, in the ride screen's grade colours. */
export function courseHills(profile: RouteProfile): CourseHills {
  const heights = profile.elevations as readonly number[];
  const lowest = heights.reduce((least, each) => Math.min(least, each), Infinity);
  const tallest = heights.reduce((most, each) => Math.max(most, each), -Infinity);
  const scale = Math.max(HILL_SCALE_METRES, tallest - lowest);
  /** The drawing's point at a fraction of the course, 0 to 1. */
  const at = (fraction: number): readonly [number, number] => {
    const height = heights[Math.round(fraction * (heights.length - 1))] ?? lowest;
    return [fraction * HILLS_BOX, 84 - ((height - lowest) / scale) * 78];
  };
  const columns = Array.from({ length: HILL_COLUMNS + 1 }, (_each, index) => index / HILL_COLUMNS);
  return {
    bands: routeBands(profile).map(({ band, from, to }) => ({
      band,
      path: `M${through([
        [from * HILLS_BOX, HILLS_BOX],
        at(from),
        ...columns.filter((each) => each > from && each < to).map(at),
        at(to),
        [to * HILLS_BOX, HILLS_BOX],
      ])}Z`,
    })),
    top: `M${through(columns.map(at))}`,
  };
}

/** The steepest {@link STEEPEST_OVER_METRES} of a course, up or down, in percent. */
export function steepestPercent(profile: RouteProfile): number {
  const heights = profile.elevations as readonly number[];
  const cells = heights.length - 1;
  const step = Math.max(1, Math.round(STEEPEST_OVER_METRES / profile.resolution));
  let steepest = 0;
  for (let index = 0; index < cells; index += 1) {
    const ahead = index + step;
    if (ahead > cells && !profile.loop) break;
    const rise = (heights[ahead % cells] ?? 0) - (heights[index] ?? 0);
    steepest = Math.max(steepest, (Math.abs(rise) / (step * profile.resolution)) * 100);
  }
  return steepest;
}
