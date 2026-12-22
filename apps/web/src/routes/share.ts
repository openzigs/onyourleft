// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a *shared* copy of a route contains — #73 criterion 6.
 *
 * > Privacy zones (#21) are applied to a **shared** route in the payload, not
 * > in the rendering — a test asserts on the raw shared representation. And
 * > where truncation would make the route unusable, the UI says so rather than
 * > sharing a broken route.
 *
 * ## Why this is not a second trimmer
 *
 * The trimming itself is `detail/privacy.ts`'s `sharedTrack`, unchanged and
 * uncopied. That function already implements ADR 0004 decision B — the
 * symmetric jitter, the deterministic draw keyed on the pair, the refusal to
 * join across a withheld run — and a route needs exactly the same rule. A
 * second implementation of a privacy decision is how the two versions of it
 * come to disagree, and only one of them would be the one anybody audited.
 *
 * What this module adds is the part that is *different* about a route, and it
 * is one thing, stated by #73 itself:
 *
 * > An activity trace can be truncated at both ends after the fact. **A route
 * > is a plan, and its endpoints are usually the athlete's front door** — that
 * > is the entire point of a route. There is no "hide the first 200 m" that
 * > leaves a usable route.
 *
 * So a ride whose first kilometre is withheld is still a shareable ride, and a
 * route whose first sample is withheld is **not a shareable route**. That
 * asymmetry is {@link RouteShare.usable}, and it is why this file exists rather
 * than the view calling `sharedTrack` directly.
 *
 * ⚠️ **`usable: false` is not a rendering hint.** It means the payload below
 * describes a different journey from the one the rider saved, and publishing it
 * would hand a reader a route that starts somewhere the rider never starts.
 */

import type { PrivacyZoneRecord, RouteRecord } from '@onyourleft/store';
import { sharedTrack, type SharedTrack } from '../detail/privacy';
import { withinWidestTrim } from '../detail/race-consent';

/** Why a trimmed route can no longer be shared as the route it is. */
export type RouteShareFault =
  /** Every sample fell inside a zone. There is nothing left at all. */
  | 'nothing-remains'
  /** The route no longer starts where it starts. */
  | 'start-withheld'
  /** The route no longer ends where it ends. */
  | 'end-withheld';

/** A route as a reader elsewhere would receive it. */
export interface RouteShare {
  readonly name: string;
  /** The trimmed geometry, in `sharedTrack`'s runs-and-gaps shape. */
  readonly track: SharedTrack;
  /**
   * Whether this payload is still the route the rider saved.
   *
   * `false` whenever {@link faults} is non-empty. Kept as its own field rather
   * than derived at every call site, because "is the array empty" is the check
   * a caller forgets and this is the one that must not be forgotten.
   */
  readonly usable: boolean;
  /** Every reason it is not, in the order below. Empty when `usable`. */
  readonly faults: readonly RouteShareFault[];
}

/**
 * The wording a rider is shown before a route becomes public.
 *
 * ⚠️ **#73's fifth criterion is about these exact words**, and it rules out the
 * obvious version: *"Making a route public warns, in specific words, that its
 * start and end points will be visible and that a route usually starts at home.
 * A generic 'this will be public' notice does not convey the actual risk."*
 *
 * So the text names the thing rather than the category. It is a constant rather
 * than a string in a component so that the assertion in `share.test.ts` is
 * against the words a rider actually sees; a test that re-typed them would pass
 * against a component that had been softened.
 */
export const PUBLIC_ROUTE_WARNING =
  'Anyone will be able to see this route, including where it starts and where it ends. ' +
  'Most routes start at home.';

/**
 * What a privacy zone does to a shared route — the explanation behind the
 * warning, not the warning (#1030). It used to be the warning's third
 * sentence; the owner's ruling moved it behind the section's ⓘ (#1013's rule)
 * and kept the two sentences above on the screen, which are what #73's fifth
 * criterion names. A rider who tries to share a route that starts in a zone is
 * still refused in words (`ROUTE_SHARE_FAULT_TEXT`), whether or not they opened
 * the ⓘ.
 */
export const PUBLIC_ROUTE_ZONE_NOTE =
  'A privacy zone hides the roads inside it, but a route that begins inside one cannot be ' +
  'shared at all — it would no longer be the route.';

/**
 * What a shared copy of this route would contain, and whether it is still one.
 *
 * @param trimKey this device's trim key (#4449), which the trimmed geometry's
 *   edge is drawn under; needed only when there is a zone. Whether the route
 *   is still usable does not turn on it.
 */
export async function routeShare(
  route: RouteRecord,
  zones: readonly PrivacyZoneRecord[],
  trimKey?: CryptoKey,
): Promise<RouteShare> {
  const positions = route.profile.positions;
  const track = await sharedTrack({
    // The jitter is drawn from (id, zone id) under the device's trim key — see
    // `trimRadius`. A route's own id is the first of the pair here, so two
    // shares of the same route are trimmed identically forever, which is the
    // property ADR 0004 decision B asks for.
    activityId: route.id,
    latitude: positions.map((point) => point.latitude),
    longitude: positions.map((point) => point.longitude),
    zones,
    ...(trimKey === undefined ? {} : { trimKey }),
  });

  const faults: RouteShareFault[] = [];
  const start = positions[0];
  const end = positions.at(-1);
  if (track.segments.length === 0 || start === undefined || end === undefined) {
    faults.push('nothing-remains');
  } else {
    // The route's own first and last points, not "near" them: there is no
    // tolerance that makes a lost endpoint acceptable, because the whole
    // value of the endpoint is that it is the endpoint.
    //
    // And decided at the WIDEST radius each zone can be drawn at
    // (`detail/race-consent.ts` §`widestTrimRadius`), not at the radius the
    // trim above drew for this route: the answer is then the same for every
    // route and under every trim key, and never given at less than the zone
    // the rider set.
    if (withinWidestTrim(start, zones)) faults.push('start-withheld');
    if (withinWidestTrim(end, zones)) faults.push('end-withheld');
  }

  return { name: route.name, track, usable: faults.length === 0, faults };
}

/** What to tell a rider about a route that cannot be shared. One sentence each. */
export const ROUTE_SHARE_FAULT_TEXT: Readonly<Record<RouteShareFault, string>> = {
  'nothing-remains':
    'Every part of this route is inside one of your privacy zones, so a shared copy would be empty.',
  'start-withheld':
    'This route starts inside one of your privacy zones. A shared copy would begin somewhere ' +
    'else, so it would not be this route.',
  'end-withheld':
    'This route ends inside one of your privacy zones. A shared copy would stop somewhere else, ' +
    'so it would not be this route.',
};
