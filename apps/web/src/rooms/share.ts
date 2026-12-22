// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The route a room rides** (#784): what the creator's app sends, and what
 * every rider — the creator included — rides.
 *
 * ## One road, from one file
 *
 * The creator's saved route is written as GPX (`@onyourleft/fit`'s own route
 * writer, with no name and no times) and that TEXT is what the room relays,
 * by the SHA-256 of its bytes (`@onyourleft/protocol`'s `routeRef`). Every
 * rider then rides the profile read back out of that same text — the creator
 * too — so nobody rides a road the others do not: a GPX round trip moves a
 * route by rounding, and a creator riding their own un-rounded profile would
 * be a few centimetres away from the room's on every grid point.
 *
 * ## What never leaves — ADR 0004 B, C and E
 *
 * **A route that goes anywhere inside one of the creator's privacy zones is
 * refused before a byte is built** ({@link sharedRoomRoute}): a route whose
 * START is inside one is refused with `routes/share.ts`'s own sentence, which
 * #784 names; and so is one whose END is, and one that passes through a zone
 * on the way — a ride's shared copy may be trimmed, but a route that is
 * missing a stretch is a different route, and a group ride shares the whole
 * road. There is no trim here to get wrong: the refusal is the rule.
 *
 * **The refusal is decided at the widest radius a zone can be drawn at**, as
 * a ghost's is (`detail/race-consent.ts` §`widestTrimRadius`): one radius per
 * zone for every route, never smaller than the zone the rider set, so the
 * same route gets the same answer on every device and under every trim key.
 * And it is decided along the road, not only at its points: a zone that sits
 * between two of them is passed through all the same (§`trimTouchesRoute`).
 *
 * The name the rider gave the route is not sent either: the room is "the
 * room's route" to everybody in it.
 *
 * ## A built-in course is named, not sent — #4590, ADR 0115
 *
 * A course the app ships is in every rider's bundle, so a room on one relays
 * no GPX at all: {@link builtInRoomRoute} builds the same text from this
 * device's own copy, keeps only its SHA-256 and the road read back from it,
 * and the room carries the course's id and that digest. A rider who joins
 * builds it again from their own bundle, and rides it only if the digest is
 * the room's — so a bundle that holds another version of the course is
 * refused rather than ridden as a road the room does not simulate. No
 * privacy-zone check applies: no coordinate leaves the device.
 *
 * ## A route that came from the room is checked before it is ridden
 *
 * {@link roomRouteFrom} recomputes the SHA-256 of what the instance handed
 * back and refuses anything that is not the room's `routeRef` — so an
 * instance (or anything between) cannot hand a rider a different road from
 * the one the room simulates, and a hand-edited copy is not ridden.
 */

import type { RouteProfile } from '@onyourleft/domain';
import { decodeGpxRoute, encodeGpxRoute } from '@onyourleft/fit';
import type { PrivacyZoneRecord } from '@onyourleft/store';

import { trimTouchesRoute, withinWidestTrim } from '../detail/race-consent';
import { ROUTE_SHARE_FAULT_TEXT } from '../routes/share';

/**
 * The most UTF-8 bytes a room's route may be: the instance's own limit
 * (`apps/instance` §`rooms.ts` `MAXIMUM_ROUTE_BYTES`), refused HERE so a
 * route too long for it sends nothing.
 */
export const MAXIMUM_ROOM_ROUTE_BYTES = 900 * 1024;

/** A grade step, rounded to a tenth of a percent: the room's arithmetic, not the road's. */
const GRADE_STEP = 10;

/** One of the rider's own routes, as much of it as a room needs. */
export interface RoomRouteSource {
  readonly id: string;
  readonly profile: RouteProfile;
}

/** What the room rides by: a finish line and a grade at every distance. */
export interface RoomCourse {
  readonly lengthMetres: number;
  /** `[fromMetres, percent]` steps, the first from 0, ascending. */
  readonly grades: readonly (readonly [number, number])[];
}

/** Why a route cannot be a room's. */
export type RoomRouteRefusal =
  'start-in-a-zone' | 'end-in-a-zone' | 'through-a-zone' | 'too-long' | 'unreadable';

/** One sentence for each. */
export const ROOM_ROUTE_REFUSAL_TEXT: Readonly<Record<RoomRouteRefusal, string>> = {
  // #784 names this sentence: the route share's own.
  'start-in-a-zone': ROUTE_SHARE_FAULT_TEXT['start-withheld'],
  'end-in-a-zone': ROUTE_SHARE_FAULT_TEXT['end-withheld'],
  'through-a-zone':
    'This route passes through one of your privacy zones. A room shares the whole road with ' +
    'the riders you invite, so this route cannot be a room’s.',
  'too-long':
    'This route is too long to share in a room. Choose a shorter one, or re-import it with a ' +
    'coarser spacing.',
  unreadable: 'This route could not be written for a room.',
};

/** The route a room is made with, and the road everybody in it rides. */
export interface SharedRoomRoute {
  /** The GPX the room relays. Its bytes' SHA-256 is the room's `routeRef`. */
  readonly gpx: string;
  readonly loop: boolean;
  readonly course: RoomCourse;
  /** The profile read back from {@link gpx}: what the creator rides, as the others do. */
  readonly profile: RouteProfile;
}

export type SharedRoomRouteAnswer =
  | ({ readonly kind: 'shared' } & SharedRoomRoute)
  | { readonly kind: 'refused'; readonly reason: RoomRouteRefusal };

/** The course the room re-simulates, from the profile everybody rides. */
export function roomCourse(profile: RouteProfile): RoomCourse {
  const grades: [number, number][] = [];
  profile.grades.forEach((grade, index) => {
    const percent = Math.round(grade * GRADE_STEP) / GRADE_STEP;
    if (grades.length > 0 && grades[grades.length - 1]?.[1] === percent) return;
    grades.push([index === 0 ? 0 : index * (profile.resolution as number), percent]);
  });
  return { lengthMetres: profile.totalDistance, grades };
}

/** The profile a room's GPX rides as, or `undefined` for text that is not one. */
function profileOf(gpx: string, loop: boolean): RouteProfile | undefined {
  try {
    return decodeGpxRoute(gpx, { loop }).profile;
  } catch {
    // A loop whose written ends are further apart than a loop allows: ride
    // the same points as a line, rather than refuse a route the rider saved.
    try {
      return loop ? decodeGpxRoute(gpx, { loop: false }).profile : undefined;
    } catch {
      return undefined;
    }
  }
}

/**
 * The route a room is made with — or why not, having built nothing.
 *
 * @param zones the creator's privacy zones: a route that comes within the
 *   widest trim of any of them, at a point or between two, is refused.
 */
export function sharedRoomRoute(
  route: RoomRouteSource,
  zones: readonly PrivacyZoneRecord[],
): SharedRoomRouteAnswer {
  const positions = route.profile.positions;
  const first = positions[0];
  const last = positions.at(-1);
  if (first === undefined || withinWidestTrim(first, zones)) {
    return { kind: 'refused', reason: 'start-in-a-zone' };
  }
  if (last === undefined || withinWidestTrim(last, zones)) {
    return { kind: 'refused', reason: 'end-in-a-zone' };
  }
  if (trimTouchesRoute(positions, zones)) {
    return { kind: 'refused', reason: 'through-a-zone' };
  }
  const gpx = encodeGpxRoute({ name: undefined, profile: route.profile }).text;
  if (new TextEncoder().encode(gpx).byteLength > MAXIMUM_ROOM_ROUTE_BYTES) {
    return { kind: 'refused', reason: 'too-long' };
  }
  const loop = route.profile.loop;
  const profile = profileOf(gpx, loop);
  if (profile === undefined) return { kind: 'refused', reason: 'unreadable' };
  return { kind: 'shared', gpx, loop: profile.loop, course: roomCourse(profile), profile };
}

/** The SHA-256 of `text`'s UTF-8 bytes, lower-case hex, through Web Crypto. */
export async function routeDigest(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The road a room's route rides as — or `undefined` when the text is not the
 * room's (its SHA-256 is not `routeRef`) or is not a route at all.
 */
export async function roomRouteFrom(
  gpx: string,
  routeSha256: string,
  loop: boolean,
): Promise<RouteProfile | undefined> {
  if ((await routeDigest(gpx)) !== routeSha256) return undefined;
  return profileOf(gpx, loop);
}

/** A built-in course as a room rides it: its digest, and the road everybody rides. */
export interface BuiltInRoomRoute {
  /** The SHA-256 of the GPX this device's bundle writes for the course: the room's `routeRef`. */
  readonly routeSha256: string;
  readonly loop: boolean;
  readonly course: RoomCourse;
  /** The profile read back from that GPX, as {@link sharedRoomRoute}'s is. */
  readonly profile: RouteProfile;
}

/**
 * A built-in course as a room rides it, from this device's copy of it
 * (#4590, ADR 0115 D-4) — or `undefined` for a course that cannot be written.
 * The GPX is built to be digested and read back, and is never sent.
 */
export async function builtInRoomRoute(
  bundled: RouteProfile,
): Promise<BuiltInRoomRoute | undefined> {
  const gpx = encodeGpxRoute({ name: undefined, profile: bundled }).text;
  const profile = profileOf(gpx, bundled.loop);
  if (profile === undefined) return undefined;
  return {
    routeSha256: await routeDigest(gpx),
    loop: profile.loop,
    course: roomCourse(profile),
    profile,
  };
}
