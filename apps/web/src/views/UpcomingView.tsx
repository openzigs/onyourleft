// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Upcoming**: the group rides planned on the rider's server — #5132, ADR
 * 0128 D-3.8 and D-15.
 *
 * A page under *Ride*, reached only by a rider signed in to an instance that
 * plans rides (`AppShell.tsx` §`upcomingShown`). A rider with no instance is
 * shown no way to it and sends nothing: `instance/events-port.ts` asks this
 * device's storage before anything else.
 *
 * ⚠️ **Nothing of the list is kept on the device** (D-3.7). It is this
 * component's state. With no connection it says so, and never shows an old
 * list as today's. ⚠️ **No list says who or how many are coming** (D-3.1):
 * the instance tells neither, and this first part shows no size at all.
 *
 * Every event's name is drawn as plain text, and its road from this app's own
 * files.
 */

import { useCallback, type JSX } from 'react';

import { metres } from '@onyourleft/domain';

import { ButtonLink } from '../design/Button';
import { VisuallyHidden } from '../design/VisuallyHidden';
import type { EventsAnswer, EventsPort, UpcomingEvent } from '../instance/events-port';
import { ROOMS_REFUSAL_TEXT } from '../rooms/RoomPanel';
import { hrefFor, hrefForEvent, INSTANCE_ROUTE } from '../shell/routes';
import { useUnits } from '../units/context';
import { formatSmallDistance, measurementText } from '../units/format';
import { CourseArt, CourseOutlineArt } from '../upcoming/CourseArt';
import { eventLength, eventStage, stageLine, UPCOMING_TEXT } from '../upcoming/event-stage';
import { eventDay, eventTime, type EventDay } from '../upcoming/event-time';
import {
  KindMark,
  MapCredit,
  NotReached,
  Refused,
  useCourses,
  type Courses,
} from '../upcoming/parts';
import { useAnswer } from '../upcoming/use-answer';

/** The course whose outline stands over an empty list. */
const EMPTY_LIST_COURSE = 'circuit:fieldfare';

export interface UpcomingViewProps {
  /** `undefined` where this copy of the app keeps no sign-in: the page then says to sign in. */
  readonly port: EventsPort | undefined;
}

export function UpcomingView({ port }: UpcomingViewProps): JSX.Element {
  if (port === undefined) {
    return (
      <div className="oyl-upcoming">
        <p>{ROOMS_REFUSAL_TEXT['not-signed-in']}</p>
        <p className="oyl-upcoming__actions">
          <ButtonLink href={hrefFor(INSTANCE_ROUTE)}>{INSTANCE_ROUTE.title}</ButtonLink>
        </p>
      </div>
    );
  }
  return <UpcomingList port={port} />;
}

function UpcomingList({ port }: { readonly port: EventsPort }): JSX.Element {
  const ask = useCallback(() => port.list(), [port]);
  const { answer, again } = useAnswer(ask);
  const courses = useCourses();
  return (
    <div className="oyl-upcoming">
      <Answered answer={answer} courses={courses} onAgain={again} />
    </div>
  );
}

function Answered({
  answer,
  courses,
  onAgain,
}: {
  readonly answer: EventsAnswer | undefined;
  readonly courses: Courses;
  readonly onAgain: () => void;
}): JSX.Element {
  switch (answer?.kind) {
    case undefined:
      return <Loading />;
    case 'unreachable':
      return <NotReached what={UPCOMING_TEXT.unreachableList} onAgain={onAgain} />;
    case 'refused':
      return <Refused reason={answer.reason} onAgain={onAgain} />;
    case 'not-offered':
      return <Nothing courses={courses} />;
    case 'listed': {
      const now = answer.now();
      const days = byDay(answer.events, now);
      if (days.length === 0) return <Nothing courses={courses} />;
      return (
        <>
          {days.map(({ day, date, events }, index) => (
            <section
              key={`${day} ${date}`}
              className="oyl-upcoming__day"
              aria-labelledby={`oyl-upcoming-day-${String(index)}`}
            >
              <h2 id={`oyl-upcoming-day-${String(index)}`}>
                {day} <span className="oyl-muted">{date}</span>
              </h2>
              <ul>
                {events.map((event) => (
                  <Row key={event.eventId} event={event} now={now} courses={courses} />
                ))}
              </ul>
            </section>
          ))}
          {answer.events.some(({ course }) => courses?.has(course)) ? <MapCredit /> : null}
        </>
      );
    }
  }
}

/** The events under their days, in the order they came: soonest first. */
function byDay(
  events: readonly UpcomingEvent[],
  now: number,
): readonly (EventDay & { readonly events: readonly UpcomingEvent[] })[] {
  const days = new Map<string, EventDay & { readonly events: UpcomingEvent[] }>();
  for (const event of events) {
    const told = eventDay(event.startsAt, now);
    const key = `${told.day} ${told.date}`;
    const day = days.get(key) ?? { ...told, events: [] };
    day.events.push(event);
    days.set(key, day);
  }
  return [...days.values()];
}

function Row({
  event,
  now,
  courses,
}: {
  readonly event: UpcomingEvent;
  readonly now: number;
  readonly courses: Courses;
}): JSX.Element {
  const units = useUnits();
  const course = courses?.get(event.course);
  const cancelled = eventStage(event, now) === 'cancelled';
  const climb = measurementText(formatSmallDistance(metres(event.climbMetres), units));
  return (
    <li className={cancelled ? 'oyl-upcoming__row oyl-upcoming--off' : 'oyl-upcoming__row'}>
      <p className="oyl-upcoming__time">{eventTime(event.startsAt)}</p>
      <CourseArt profile={course?.profile} />
      <div className="oyl-upcoming__words">
        <KindMark />
        <h3>{event.name}</h3>
        <p>
          {eventLength(event)}
          {course === undefined ? null : ` · ${course.name}`}
        </p>
        <p className="oyl-muted">
          {cancelled ? null : `${climb} ${event.loop ? 'climb a lap' : 'climb'} · `}
          {stageLine(event, now, 'list')}
        </p>
      </div>
      <div className="oyl-upcoming__do">
        <ButtonLink variant="secondary" href={hrefForEvent(event.eventId)}>
          {UPCOMING_TEXT.see}
          {/* The visible words first, so a speech-control user can say them (SC 2.5.3). */}
          <VisuallyHidden>: {event.name}</VisuallyHidden>
        </ButtonLink>
      </div>
    </li>
  );
}

function Loading(): JSX.Element {
  return (
    <>
      <p className="oyl-muted" role="status">
        {UPCOMING_TEXT.loading}
      </p>
      <div aria-hidden="true">
        {[0, 1, 2].map((each) => (
          <div key={each} className="oyl-upcoming__row oyl-upcoming__row--empty">
            <i className="oyl-upcoming__bone" />
            <CourseArt profile={undefined} />
            <div className="oyl-upcoming__words">
              <i className="oyl-upcoming__bone" />
              <i className="oyl-upcoming__bone" />
              <i className="oyl-upcoming__bone" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Nothing({ courses }: { readonly courses: Courses }): JSX.Element {
  const course = courses?.get(EMPTY_LIST_COURSE);
  return (
    <>
      <section className="oyl-upcoming__instead" aria-labelledby="oyl-upcoming-nothing">
        <div className="oyl-upcoming__faint" aria-hidden="true">
          {course === undefined ? null : <CourseOutlineArt profile={course.profile} />}
        </div>
        <h2 id="oyl-upcoming-nothing">{UPCOMING_TEXT.nothing}</h2>
        <p role="status">{UPCOMING_TEXT.nothingMore}</p>
      </section>
      {course === undefined ? null : <MapCredit />}
    </>
  );
}
