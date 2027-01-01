// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **One planned group ride**: when it is, its road, and where it has got to —
 * #5132, ADR 0128 D-4, D-13 and D-15.
 *
 * ⚠️ **The road drawn here is the one this app would ride.** The page works the
 * course's figures out again from this device's own copy and compares them
 * with the instance's (`rooms/event-course.ts` §`eventCourseRoad`). Where they
 * differ there is no drawing and no steepest stretch, and the page says to
 * update the app: it never draws one road and offers another.
 *
 * ⚠️ Nothing here reaches the trainer, and there is nothing to press that
 * could: this page is told when a ride is and never starts one.
 */

import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState, type JSX, type ReactNode } from 'react';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { ButtonLink } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import type { EventAnswer, EventsPort, UpcomingEventPage } from '../instance/events-port';
import { EVENT_COURSE_DIFFERS_TEXT, eventCourseRoad } from '../rooms/event-course';
import { hrefFor, UPCOMING_ROUTE } from '../shell/routes';
import { useUnits } from '../units/context';
import { formatDistance, formatSmallDistance, measurementText } from '../units/format';
import { CourseArt } from '../upcoming/CourseArt';
import { steepestPercent } from '../upcoming/course-shape';
import { eventLength, eventStage, stageLine, UPCOMING_TEXT } from '../upcoming/event-stage';
import { eventDay, eventTime } from '../upcoming/event-time';
import { KindMark, MapCredit, NotReached, Refused, useCourses } from '../upcoming/parts';
import { useAnswer } from '../upcoming/use-answer';
import { UpcomingView } from './UpcomingView';

/** How often a ride that is waiting for room is asked about again. */
const WAITING_MS = 30_000;

export interface UpcomingEventViewProps {
  /** As {@link UpcomingView}'s. */
  readonly port: EventsPort | undefined;
  /** The event the address names: anything at all, until the instance has answered for it. */
  readonly eventId: string;
  /** The page's title, once it is known, and `undefined` when the page goes. */
  readonly onName: (name: string | undefined) => void;
}

export function UpcomingEventView({ port, eventId, onName }: UpcomingEventViewProps): JSX.Element {
  // The list's own way to sign in: there is nothing to say of one event yet.
  if (port === undefined) return <UpcomingView port={undefined} />;
  return <EventPage key={eventId} port={port} eventId={eventId} onName={onName} />;
}

function EventPage({
  port,
  eventId,
  onName,
}: UpcomingEventViewProps & { readonly port: EventsPort }): JSX.Element {
  const [waiting, setWaiting] = useState(false);
  const ask = useCallback(async (): Promise<EventAnswer> => {
    const next = await port.event(eventId);
    setWaiting(next.kind === 'event' && next.event.opening === 'waiting');
    return next;
  }, [port, eventId]);
  const { answer, again } = useAnswer(ask, waiting ? WAITING_MS : undefined);
  const name = answer?.kind === 'event' ? answer.event.name : undefined;
  useEffect(() => {
    onName(name);
    return () => {
      onName(undefined);
    };
  }, [name, onName]);

  return (
    <div className="oyl-upcoming">
      <a className="oyl-upcoming__back" href={hrefFor(UPCOMING_ROUTE)}>
        <ArrowLeft aria-hidden="true" size={18} strokeWidth={2.4} />
        {UPCOMING_TEXT.back}
      </a>
      <Answered answer={answer} onAgain={again} />
    </div>
  );
}

function Answered({
  answer,
  onAgain,
}: {
  readonly answer: EventAnswer | undefined;
  readonly onAgain: () => void;
}): JSX.Element {
  switch (answer?.kind) {
    case undefined:
      return (
        <p className="oyl-muted" role="status">
          {UPCOMING_TEXT.loadingEvent}
        </p>
      );
    case 'unreachable':
      return <NotReached what={UPCOMING_TEXT.unreachableEvent} onAgain={onAgain} />;
    case 'refused':
      return <Refused reason={answer.reason} onAgain={onAgain} />;
    case 'gone':
      return (
        <>
          <StatusMessage tone="info" live>
            {UPCOMING_TEXT.ended}
          </StatusMessage>
          <Others />
        </>
      );
    case 'event':
      return <Event event={answer.event} now={answer.now()} mayTakePart={answer.mayTakePart} />;
  }
}

function Others(): JSX.Element {
  return (
    <div className="oyl-upcoming__actions">
      <ButtonLink variant="secondary" href={hrefFor(UPCOMING_ROUTE)}>
        {UPCOMING_TEXT.others}
      </ButtonLink>
    </div>
  );
}

/**
 * This app's own road for the event: `undefined` while it is read, and
 * `'differs'` where this app holds no such course or another version of it.
 */
function useRoad(event: UpcomingEventPage): RouteProfile | 'differs' | undefined {
  const [road, setRoad] = useState<RouteProfile | 'differs' | undefined>(undefined);
  const { answeredCourse } = event;
  // Read again only for another road: each answer is a new object.
  const which = `${answeredCourse.course} ${answeredCourse.routeSha256}`;
  useEffect(() => {
    let here = true;
    void eventCourseRoad(answeredCourse).then((found) => {
      if (here) setRoad(found ?? 'differs');
    });
    return () => {
      here = false;
    };
  }, [which]);
  return road;
}

function Event({
  event,
  now,
  mayTakePart,
}: {
  readonly event: UpcomingEventPage;
  readonly now: number;
  readonly mayTakePart: boolean;
}): JSX.Element {
  const units = useUnits();
  const courses = useCourses();
  const road = useRoad(event);
  const profile = road === 'differs' ? undefined : road;
  const stage = eventStage(event, now);
  const over = stage === 'cancelled' || stage === 'no-room' || stage === 'ended';
  const line = stageLine(event, now, 'page');
  const name = courses?.get(event.course)?.name;
  const climb = measurementText(formatSmallDistance(metres(event.climbMetres), units));
  const length = measurementText(formatDistance(metres(event.lengthMetres), units));
  return (
    <>
      <div className={over ? 'oyl-upcoming__event oyl-upcoming--off' : 'oyl-upcoming__event'}>
        <div className="oyl-upcoming__say">
          <div>
            <KindMark />
          </div>
          <p className="oyl-upcoming__when">
            <span>{eventDay(event.startsAt, now).day}</span>{' '}
            <strong>{eventTime(event.startsAt)}</strong>
          </p>
          {stage === 'cancelled' ? (
            <StatusMessage tone="warning" label="Cancelled">
              {line}
            </StatusMessage>
          ) : stage === 'waiting-for-room' || stage === 'no-room' ? (
            <StatusMessage tone="info">{line}</StatusMessage>
          ) : (
            <p className="oyl-upcoming__soon">{line}</p>
          )}
          {over ? (
            <Others />
          ) : !mayTakePart ? (
            <StatusMessage tone="info">{UPCOMING_TEXT.cannotJoin}</StatusMessage>
          ) : road === 'differs' ? (
            <StatusMessage tone="warning">{EVENT_COURSE_DIFFERS_TEXT}</StatusMessage>
          ) : null}
        </div>
        <CourseArt profile={profile} />
        <dl className="oyl-upcoming__facts">
          <Fact term={'laps' in event.length ? 'Laps' : 'Length'}>
            {'laps' in event.length ? String(event.length.laps) : eventLength(event)}
          </Fact>
          {name === undefined ? null : <Fact term="Course">{name}</Fact>}
          <Fact term={event.loop ? 'One lap' : 'Distance'}>{length}</Fact>
          <Fact term={event.loop ? 'Climb a lap' : 'Climb'}>{climb}</Fact>
          {profile === undefined ? null : (
            <Fact term="Steepest">{`${steepestPercent(profile).toFixed(1)} %`}</Fact>
          )}
        </dl>
      </div>
      {over ? null : (
        <section className="oyl-panel" aria-labelledby="oyl-upcoming-how">
          <h2 id="oyl-upcoming-how">{UPCOMING_TEXT.how}</h2>
          <ul className="oyl-upcoming__how">
            <li>{UPCOMING_TEXT.howItWorks}</li>
            <li className="oyl-muted">{UPCOMING_TEXT.unnamed}</li>
          </ul>
        </section>
      )}
      {profile === undefined ? null : <MapCredit />}
    </>
  );
}

function Fact({
  term,
  children,
}: {
  readonly term: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}
