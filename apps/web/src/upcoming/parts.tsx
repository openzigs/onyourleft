// SPDX-License-Identifier: AGPL-3.0-or-later

/** What the list and an event's own page share — #5132, ADR 0128 D-13 and D-15. */

import { CloudOff, Users } from 'lucide-react';
import { useEffect, useState, type JSX } from 'react';

import { Button, ButtonLink } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import type { EventsRefusal } from '../instance/events-port';
import { OSM_ATTRIBUTION } from '../map/basemap';
import { ROOMS_REFUSAL_TEXT } from '../rooms/RoomPanel';
import { hrefFor, INSTANCE_ROUTE, routeById } from '../shell/routes';
import { bundledCourses, type BundledCourse } from './course-shape';
import { UPCOMING_TEXT } from './event-stage';

/** The courses this app holds: `undefined` while their files are read. */
export type Courses = ReadonlyMap<string, BundledCourse> | undefined;

export function useCourses(
  read: () => Promise<Exclude<Courses, undefined>> = bundledCourses,
): Courses {
  const [courses, setCourses] = useState<Courses>(undefined);
  useEffect(() => {
    let here = true;
    void read().then((found) => {
      if (here) setCourses(found);
    });
    return () => {
      here = false;
    };
  }, [read]);
  return courses;
}

/** What it is, in a word with a picture beside it, and never by its colour alone. */
export function KindMark(): JSX.Element {
  return (
    <span className="oyl-upcoming__kind">
      <Users aria-hidden="true" size={16} strokeWidth={2.4} />
      {UPCOMING_TEXT.kind}
    </span>
  );
}

/** The credit every page that draws a course carries (D-15). */
export function MapCredit(): JSX.Element {
  return <p className="oyl-upcoming__credit">{OSM_ATTRIBUTION}</p>;
}

/** The server could not be reached: what cannot be shown, and the two ways on. */
export function NotReached({
  what,
  onAgain,
}: {
  readonly what: string;
  readonly onAgain: () => void;
}): JSX.Element {
  return (
    <section className="oyl-upcoming__instead" aria-labelledby="oyl-upcoming-not-reached">
      <CloudOff aria-hidden="true" size={56} strokeWidth={1.6} />
      <h2 id="oyl-upcoming-not-reached">{UPCOMING_TEXT.unreachable}</h2>
      <p role="status">{what}</p>
      <div className="oyl-upcoming__actions">
        <Button onClick={onAgain}>{UPCOMING_TEXT.again}</Button>
        <ButtonLink variant="secondary" href={hrefFor(routeById('game'))}>
          {UPCOMING_TEXT.rideARoute}
        </ButtonLink>
      </div>
    </section>
  );
}

const REFUSED_TEXT: Readonly<Record<EventsRefusal, string>> = {
  'not-signed-in': ROOMS_REFUSAL_TEXT['not-signed-in'],
  'cannot-seal': ROOMS_REFUSAL_TEXT['cannot-seal'],
  'account-unconfirmed': ACCOUNT_UNCONFIRMED_TEXT,
  'rate-limited': UPCOMING_TEXT.tooOften,
  refused: ROOMS_REFUSAL_TEXT['instance-refused'],
};

/** An answer that will not come however often it is asked, and what the rider can do about it. */
export function Refused({
  reason,
  onAgain,
}: {
  readonly reason: EventsRefusal;
  readonly onAgain: () => void;
}): JSX.Element {
  return (
    <>
      <StatusMessage tone="info" live>
        {REFUSED_TEXT[reason]}
      </StatusMessage>
      <div className="oyl-upcoming__actions">
        {reason === 'rate-limited' ? (
          <Button onClick={onAgain}>{UPCOMING_TEXT.again}</Button>
        ) : (
          <ButtonLink href={hrefFor(INSTANCE_ROUTE)}>{INSTANCE_ROUTE.title}</ButtonLink>
        )}
      </div>
    </>
  );
}
