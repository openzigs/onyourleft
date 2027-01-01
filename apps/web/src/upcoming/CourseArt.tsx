// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A course, drawn: its outline over its hills — #5132, ADR 0128 D-15.
 *
 * ⚠️ Always `aria-hidden`, and it says nothing the page does not say in words:
 * the climb, and on an event's own page the lap's length and its steepest
 * stretch. A page that draws one carries the map credit, `OSM_ATTRIBUTION`.
 */

import { useMemo, type JSX } from 'react';

import type { RouteProfile } from '@onyourleft/domain';

import { courseHills, courseOutline, HILLS_BOX } from './course-shape';

/** The course from above, with its start line across it. */
export function CourseOutlineArt({ profile }: { readonly profile: RouteProfile }): JSX.Element {
  const { width, height, line, gate } = useMemo(() => courseOutline(profile), [profile]);
  return (
    <svg
      aria-hidden="true"
      className="oyl-course__outline"
      focusable="false"
      preserveAspectRatio="xMidYMid meet"
      viewBox={`-6 -6 ${String(width + 12)} ${String(height + 12)}`}
    >
      <path className="oyl-course__edge" d={line} />
      <path className="oyl-course__line" d={line} />
      <path className="oyl-course__edge" d={gate} />
      <path className="oyl-course__gate" d={gate} />
    </svg>
  );
}

function CourseHillsArt({ profile }: { readonly profile: RouteProfile }): JSX.Element {
  const { bands, top } = useMemo(() => courseHills(profile), [profile]);
  return (
    <svg
      aria-hidden="true"
      className="oyl-course__hills"
      focusable="false"
      preserveAspectRatio="none"
      viewBox={`0 0 ${String(HILLS_BOX)} ${String(HILLS_BOX)}`}
    >
      {bands.map(({ band, path }) => (
        <path key={path} className={`oyl-course__band--${band}`} d={path} />
      ))}
      <path className="oyl-course__top" d={top} />
    </svg>
  );
}

/** Both, on one sky. With no course — one this app does not hold, or one not read yet — the sky alone. */
export function CourseArt({
  profile,
}: {
  readonly profile: RouteProfile | undefined;
}): JSX.Element {
  return (
    <div className="oyl-course" aria-hidden="true">
      {profile === undefined ? null : (
        <>
          <CourseOutlineArt profile={profile} />
          <CourseHillsArt profile={profile} />
        </>
      )}
    </div>
  );
}
