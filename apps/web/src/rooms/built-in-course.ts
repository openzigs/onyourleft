// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A built-in course, by the id a room names it with** — #4590, ADR 0115.
 *
 * A room on a course the app ships carries the course's stable id and never
 * its geometry (D-2, D-3): the rider who makes the room and every rider who
 * joins it each load the course HERE, from this device's own bundle. So a
 * room on one sends no coordinate anywhere, the instance serves no course
 * content (ADR 0028 D-7.1), and joining one makes no request for a course.
 *
 * ## An id this app does not have
 *
 * {@link loadBuiltInCourse} answers `undefined` for any id it cannot ride: one
 * that is not an id at all (`@onyourleft/protocol` §`isBuiltInCourseId`), one
 * in a namespace this version offers no room on (a Delivery level's road:
 * D-6), and one this bundle does not hold, which is what an older app sees of
 * a course a newer one shipped. The caller says so in a sentence
 * (`net/rooms-port.ts` §`course-not-in-this-app`); nothing here throws.
 *
 * The shipped files are read through `game/circuits/circuits.ts` and
 * `game/presets/presets.ts`, each imported on first use, so the entry chunk does
 * not grow and the files stay the chunks the service worker precaches.
 */

import type { RouteProfile } from '@onyourleft/domain';
import { isBuiltInCourseId } from '@onyourleft/protocol';
import { isCircuitRouteId, isPresetRouteId } from '@onyourleft/store';

import type { PresetCard, RidableRoute } from '../game/StageChooser';

/** Where the built-in courses are read from: the shipped files, or a test's fixtures. */
export interface BuiltInCourseSources {
  readonly circuits: () => Promise<readonly RidableRoute[]>;
  readonly presets: () => Promise<readonly PresetCard[]>;
}

/** The app's own bundle. */
const SHIPPED: BuiltInCourseSources = {
  circuits: async () => (await import('../game/circuits/circuits')).loadBuiltInCircuits(),
  presets: async () => (await import('../game/presets/presets')).loadBuiltInPresets(),
};

/**
 * The road of the built-in course `id` names, from this device's bundle — or
 * `undefined` when this app cannot ride a room on it.
 */
export async function loadBuiltInCourse(
  id: string,
  sources: BuiltInCourseSources = SHIPPED,
): Promise<RouteProfile | undefined> {
  if (!isBuiltInCourseId(id)) return undefined;
  try {
    if (isCircuitRouteId(id)) {
      return (await sources.circuits()).find((route) => route.id === id)?.profile;
    }
    if (isPresetRouteId(id)) {
      return (await sources.presets()).find((card) => card.route.id === id)?.route.profile;
    }
  } catch {
    // A chunk the bundle could not deliver: the course is not here to ride.
    return undefined;
  }
  return undefined;
}
