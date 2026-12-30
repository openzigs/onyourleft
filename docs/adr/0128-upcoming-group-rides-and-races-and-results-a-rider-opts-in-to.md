# ADR 0128: Upcoming group rides and races for riders with an account, pacer rides that always run, and results a rider opts in to

- **Status**: **Accepted**, 2026-12-30, by the maintainer, who was asked eight decisions and said yes to all
  eight as recommended ([the
  record](https://github.com/openzigs/onyourleft/issues/5111#issuecomment-8226969046)). *What the maintainer
  decided* has them, and the other answers. Nothing is built by this ADR. **Building starts after release
  0.11**, and three things still wait:
  - **the keep-together factor (D-7.10) is offered to no rider until it has been ridden on a real trainer**;
  - **pacer rides stay off on the hosted instance** until
    [#3516](https://github.com/openzigs/onyourleft/issues/3516) has measured the small server;
  - **guests, and everything about a paid membership**, are decided in ADR 0129 (D-16), not here
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, for the five-step order and the results opt-in recorded in
  [#5111](https://github.com/openzigs/onyourleft/issues/5111), and for the eight decisions in *What the
  maintainer decided*. Everything else is the author's work, reviewed before it was accepted
- **Issue**: [#5111](https://github.com/openzigs/onyourleft/issues/5111), under
  [#16](https://github.com/openzigs/onyourleft/issues/16); the screens began in
  [#5109](https://github.com/openzigs/onyourleft/issues/5109)
- **Number**: **0128**. 0127 is [ADR
  0127](0127-a-rider-links-strava-once-and-each-finished-ride-uploads.md), and 0129 is claimed by
  [#5116](https://github.com/openzigs/onyourleft/issues/5116)
- **Revised** the same day, after a security review of the design and a code review
  ([the pull request](https://github.com/openzigs/onyourleft/pull/5113)), and again after a second round
  of both, with a new part the maintainer asked for: riders who choose to may compare race times
  (D-14). A third round followed on that part, with room for a paid
  membership (D-16). The security review of the design ended with nothing blocking
- **Supersedes in part** (each gained one dated `## Amendments` pointer on 2026-12-30,
  [ADR 0013](0013-adr-amendments.md)). D-11 has the clause by clause:
  - [ADR 0028](0028-racing-fairness.md) **D-7.1**, for a timetable alone; **D-4.4**, on who says the
    category; and its Q5, which put categories off
  - [ADR 0115](0115-every-built-in-course-may-be-a-rooms-course.md) **D-3.4** and **D-7**, on an
    instance that *"never offers, features, orders or schedules a course"*
  - [ADR 0051](0051-live-race-standings.md) **D-1**, for an event race: no live W/kg, and a name only
    where its rider chose to show it
  - [ADR 0104](0104-bots-and-a-group-line-in-a-ride-room.md) **D-1.6** and two rows of **D-8**;
    [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) **D-8** and D-14 Q3; and
    [ADR 0067](0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) **D-5.1**: no bot, and no
    keep-together, in a plain room. For a ride with a pacer alone
  - [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md) **D-5**, for one sentence of its 2026-11-28
    amendment, *"A lone bot pacer is still not offered in any room"*. Its rule stands
  - [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) **D-9**'s row on ADR 0028
    D-6.4, for events alone
- **Relates to**: [ADR 0009](0009-clean-room-posture.md), [ADR
  0036](0036-a-self-hostable-instance-server-now.md), [ADR
  0037](0037-instance-runtime-hosting-and-transport.md), [ADR
  0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md), [ADR
  0100](0100-a-saved-route-ride-names-the-street-it-is-on.md), [ADR 0101](0101-the-ai-group-ride.md)

## Context

A rider can make a room and share its code, or, where the operator allows it, list it as a public room.
Nothing tells a rider what is happening tonight. #5111 asks for that, in an approved order: *Upcoming*;
pacer rides that always run; planned races with categories and results; rides that riders plan themselves;
and later clubs, teams and a staggered start. A rider may also turn on keeping their own results.

### What the code does today

Line numbers are at `8b5335e63`.

| Fact | Where | What it means here |
|---|---|---|
| A room is made by a rider; the instance *"never makes, picks or schedules a room of its own"* | `apps/instance/src/rooms/rooms.ts:62` | An event is a new kind of thing |
| A public room starts at most 12 hours ahead, and an unridden room is swept 24 hours after it was made | `rooms.ts:261`, `:251`, `:1070` | The limit exists so a room outlives its listed start |
| `startsAt` orders a list. No clock starts anything. A race is started by its creator, or by any seated rider in an operator's room | `apps/instance/src/room/room-plan.ts:41` | An event race needs a third starter |
| **A group ride starts itself**: the first rider in ends its lobby and it runs 10 seconds later. Only a race is told a countdown | `apps/instance/src/room/core/room.ts:622`, `:535` | A ride planned for 19:00 would start at 18:30, with the first to join |
| A room's length and grade steps come from the app of the rider who makes it. The instance holds no courses and cannot check one | ADR 0115 D-3.4, `apps/instance/src/operator/commands.ts:70` | Somebody must supply an event's (D-1.3) |
| Every sealed request a device makes sets the time that device was last used | `apps/instance/src/sealed/routes.ts:503` | A list read by itself would record when a rider is home (D-2.6) |
| The room's limits count the rooms a rider made. Nothing stops one account having a seat in several | `sql-store.ts:7290`, `apps/instance/src/room/node/router.ts:325` | Events need limits of their own (D-1.8) |
| A sweep ends a room whose creator is gone, or whose race a restart interrupted | `rooms.ts:1070` to `:1089` | An event's room must not depend on a rider's account |
| A race takes nobody once it runs. A group ride takes riders at any time, at distance 0 | `apps/instance/src/room/core/room.ts:571`, `:602` | A late rider in a pacer ride would start far behind |
| No bot pacer can be in a room, though a frame can already mark a rider as a bot | `room.ts:39`, `packages/protocol/src/messages.ts:455` | A small part of [#3434](https://github.com/openzigs/onyourleft/issues/3434) comes first (D-7.8) |
| **Every** race rider's result is stored, with no opt-in and no end date, until the account is erased | `apps/instance/src/store/sql-store.ts:7565`, `:9472` | A history already grows that nobody asked for (D-5.8) |
| A finished race's result is readable by the riders with a result in it, and by nobody else | `rooms.ts:1000` | Reused, with an end date |
| A `GET` route is open to an unconfirmed account unless it says otherwise | `apps/instance/src/handler.ts:457` to `:472` | Every event route must say so |
| Public rooms are off on the hosted instance | `apps/instance/deploy/vps/compose.yaml:101` | Events get their own switch |

## Decision

### D-1 — An event is a row, and a room is made from it

1. **An event is a row on the instance**, not a room. It holds:
   - a random id, a name, a kind (`ride` or `race`) and a state (`planned`, `moved`, `cancelled`,
     `over`);
   - the start, as a UTC instant, and a length: laps for a race, laps or minutes for a ride;
   - the course (point 2), whether it has a **pacer** and at what pace, and whether the group is kept
     together;
   - for a race, its categories; and for a ride a rider planned, its **planner**.

   **The planner is stored and never sent to anybody**, and that column is in the store's
   scoping sweep. An operator's event names no athlete.
2. **Its course is one the app ships.** The row carries the course's **id, length, climb, grade steps
   and digest**, and no geometry and no place (ADR 0115 D-3.7).
3. **The operator supplies those figures, from the project's own files.** A script beside the courses in
   `apps/web` writes one file at each release with the figures for every built-in course, and the operator
   command reads one course from it. **No rider ever supplies the grades of a public event.** Each app
   works the same figures out from the course it holds and rides **only if the digest, the length and
   every grade step are equal**. If not, it says that the copies differ and to update (ADR 0115 D-5.3).
   So a wrong or hostile instance can stop a ride and cannot change its road.
4. **The room is made at the first *Join***, no earlier than 30 minutes before the start (Q4), by the
   existing room code. There is **one open room for each event**, held by a unique key on open rooms. When
   the room closes and the event is not over, the next *Join* makes another.
5. **The room's clock starts it, a ride as well as a race.** The room is made with its start time, and
   holds every rider on the line until then. This is new for a ride. The time left goes to every rider
   as a duration, which is today's race message and so a protocol change for rides. No rider can start,
   hold or delay an event. While it waits:
   - a room that empties closes, as today, and the next *Join* makes another;
   - a seat whose connection drops is kept for 60 seconds, **across the start**, so a rider whose link
     fails at the wrong moment is not shut out of a race. Today a lobby seat goes at once
     (`room.ts:1161`);
   - a race whose time comes with nobody in it is over, and says nobody rode.
6. **The 12-hour limit stays for rooms riders list themselves.** An event may be up to 8 weeks ahead. The
   limit's reason is met another way: the event waits as a row, and its room is never more than 30
   minutes older than its start.
7. **An event's room has no creator.** The sweep's *"creator gone"* rule does not read it; the
   unridden and interrupted rules still do.
8. **Limits of its own**, because the existing ones count creators:
   - an operator's event has 20 to 50 seats. A running room and those seats are **kept back** from 30
     minutes before the start, inside the instance's ceilings, so filling the server cannot take its place.
     **What is kept back at any one moment, over every event that overlaps, is at most half of either
     ceiling**, and the command refuses an event that would pass it. For that sum an event whose length is
     in laps lasts D-5.3's longest time, about four hours for 40 km. With the hosted ceiling of 150 seats
     that is 75: two events of 37 can overlap, and two of 50 cannot;
   - **the reserve can fall short**, because seats already taken are never taken back. From those 30
     minutes on, a new room or a new seat elsewhere is refused first. The always-on rides have nothing
     kept back and give way like any other room;
   - an event that still cannot open **waits up to 15 minutes and says so**. If there is still no room it
     is `over`, and says that it could not start;
   - **one account has one seat on the instance.** Joining elsewhere gives up the first;
   - a ride planned by a rider counts against that planner's own limits on rooms (D-8.2);
   - **an operator's removal is kept against the event**, not only the room, since an event outlives its
     rooms. One row holds the athlete, the event or its series, and an end: the end of a single event, or
     30 days for a series or an always-on ride. The operator can lift it, it goes with the account, and it
     is in the rider's export.
9. **Operators make events first**, and until W/kg is hidden (D-6.5) the command **refuses the kind
   `race`**.

**Considered.** *(a)* Lengthen `startsAt` to weeks and list rooms: rejected, since a room holds a
route file, a creator and a sweep date, and a rider erasing their account would cancel everybody's
Tuesday. *(b)* The first rider to join supplies the grades: rejected, since one rider would choose the
road everybody is simulated on. *(c)* Every course's figures built into the instance: rejected for now.
It would be a catalogue, which ADR 0115 warns of, and has to match each app version.

### D-2 — Only riders with an account, and the instance is what enforces it

1. **"A rider with an account" is, in this ADR, a rider signed in to the instance whose account is active,
   confirmed and not suspended.** *Member* and *membership* are kept for the paid thing [ADR
   0129](https://github.com/openzigs/onyourleft/pull/5118) proposes (D-16). Everybody else gets the refusal
   every other route gives, before any event is read, so the answer says nothing about whether an event
   exists.
2. **Each route is `auth: 'session'`, `sealed: 'only'` and `whileUnconfirmed: 'held'`**, the last
   written on the `GET` routes too, since a `GET` that says nothing is open to an unconfirmed account.
   Each is added to `PHASE_TWO_SEALED_ROUTES` (`apps/instance/src/sealed/phase-two.ts:60`).
3. **Saying *I'm in* and joining need the same test, and more than seeing does** (and D-16's, on a server
   that sets one)**.** A ride, which names nobody, needs the rider's statement that they are 18 or over. A
   race needs the whole public-room test (`moderation/eligibility.ts:71`): 18 or over, an account a week old
   and three synced rides (Q3).
4. **The instance offers events only where its operator turned them on**, by a new
   `OYL_INSTANCE_EVENTS`, off by default and apart from `OYL_INSTANCE_PUBLIC_ROOMS` (Q2).
5. **The app asks nothing on a device with no signed-in instance.** *Home* then draws no card, no gap
   and no invitation to sign up. Calls go through the one permitted instance module, so
   `no-network.test.ts:373` stays unmodified. ADR 0036 D-3 holds: (a) nothing that works today starts
   to need an instance; (b) and (c) the device keeps the ride itself; (d) no withheld data is sent.
6. **Opening *Home* now sends a request**, for a rider with an account, then at most one every five minutes
   while it shows. **It must leave no trace of when.** A sealed request sets the device's *last used* time
   today, so the list read is marked as one that does not. A test asks for the list and then reads every
   table back unchanged. No log names who asked. **An event's page, *Mine* and the reads of D-14 are marked
   the same way.** The instance also limits how often one account may ask, counted in memory and never in a
   table.

### D-3 — What a rider sees, and what others see of them

1. **On every list and page, who is coming is a size and never a list or an exact number.** Below 10 the
   words are *Places open*, which are as true of none as of nine, so nobody can watch the number change by
   one and a quiet server does not look empty. From there: *10 or more*, *25 or more*, *50 or more*, and
   *Full*; an event has at least 20 seats, so *Full* gives no small number away. No route returns names, to
   anybody, the planner included. ⚠️ **This covers the lists. Inside a room the number is exact**: every
   rider there is drawn on the road, so a rider who joins can count them, unnamed. On a server with a
   handful of riders even *10 or more* says something.
2. ***I'm in* is one row**: athlete, event, and for a race the category. A race needs that category and
   shows the name switch, so the list offers *See race* and *I'm in* is on the race's own page. It holds no
   seat and is a promise to nobody. It goes when the rider changes their mind, when the account is erased or
   **suspended**, and 24 hours after the event ends. It is in the rider's export while it exists. Suspending
   an account also takes its seat in an event's room, which it does not do today.
3. **In a race, a rider is *A rider* unless their name is on for that race** (Q15). It starts **off**, with
   one exception the rider chose: for a rider who shares race times (D-14), it starts **on** in each event
   race. The words on the sharing switch say what that means: everybody in the race sees the name with the
   rider's category, whether they share or not. The race's page says so beside *I'm in*, the waiting area
   says it again, and both have one button that turns it off. Nobody is named in the waiting area, so there
   is time to press it before anybody has seen a name. Being on is read from that device's own setting, as
   D-5.4 reads its own. **Any rider may turn it off at any moment**: before the race, during it, and for as
   long as its result is kept. It takes effect at once, on the road and in the result, and for that race it
   stays off. **Being unnamed stays ordinary**, which is what point 4 rests on: everybody starts with
   sharing off, so nobody is named who did not ask to be; no screen says who shares; and a rider who does
   may be unnamed in any race, without a reason. ⚠️ The more riders share, the thinner that is (point 4's
   own warning).
4. **Nothing tells a rider that somebody blocked them, and a block tells the one who made it nothing.**
   What a rider can see is that a name is no longer there, and a name goes for ordinary reasons too.
   Today two riders with a block between them ride unnamed to each other, and where everybody else is
   named, an unnamed rider **is** the one who blocked you. Point 3 is the answer: being unnamed is the
   ordinary state and is a choice open to all.
   - A blocked rider sees the other as *A rider*, as they see everybody who did not turn a name on.
   - **The result has no row for an unnamed rider, for any reader but that rider.** To a rider with a
     block between them, a named rider counts as unnamed, so their row is left out too. One fixed line,
     always there, says that riders who did not show a name are left out. So a place missing from the
     list never says which reason it was.
   - ⚠️ This is weaker the more riders show their names. If everybody else in a race does, the one
     *A rider* on the road stands out again, and that rider's best protection is that unnamed is where
     everybody starts.
   - A block made while in the room takes effect in it at once. Today it waits for a rejoin
     (`room.ts:591`). To the blocked rider a name then becomes *A rider* mid-race. ⚠️ They may guess why,
     and cannot know: the same happens whenever a rider turns their own name off (point 3), and nothing on
     either screen says which it was.
   - An event is not hidden from either of them, unlike a public room (`rooms.ts:924`): a ride that
     vanished from the list would say so.
5. **Considered for blocks.** *(b)* Tell the rider who made the block that the other is in, before
   they join: **rejected**. Anybody can block anybody, so a stalker could block a person and be told each
   time that person was riding, even in a group ride, which names nobody. *(c)* Keep the two apart:
   **rejected**. The refusal, or an empty second room, tells the blocked rider, and blocking somebody
   would shut them out of races. ⚠️ Nothing here stops a second account. The week and three rides are
   its only cost.
6. **An event's room writes no row of who was in it.** `room_member` keeps who joined and when, for good
   (`sql-store.ts:7385`), which for a timetable would become a record of when somebody rides. An
   event's *Join* is admitted by the event, the D-2.3 test and D-1.8's removals, so it needs no such row.
   If a build finds that it must write one, **each row is deleted 7 days after its own `joined_at`,
   whatever the room or the event is doing**: an always-on ride has no end to count from. An always-on
   ride has no *I'm in* either.
7. **Nothing is kept on the device.** With no connection the full list says it cannot be reached, and
   *Home* draws no card. An old list is never shown as today's.
8. **Where it stands.** On *Home* the card holds the next two, below the week, so the four modules a
   tablet's first screen must hold stay there (#2044). On a phone that is a long way down, so **while
   *Join* is open for something the rider is in, the card is first on the page**, and its *Join* is the
   page's bright button (Q14). The full list is a page under *Ride*, with the filters *Group rides*,
   *Mine* and, once there are races, *Races*. *My results* is a page under *History*.

### D-4 — Time

1. **One event is a UTC instant**, shown in the device's own time zone: *Today*, and *Tonight* from
   17:00, then *Tomorrow*, then the day.
2. **A repeating event is a row of its own, a series**: the wall-clock time, the zone, the weekday and
   the event it repeats. A daily job makes its dates 8 weeks ahead as ordinary events, each of which can
   be moved or cancelled alone. *Every Tuesday at 19:00* stays 19:00 through a clock change. A time the
   change skips moves to the first minute that exists; a time that happens twice is the first of the
   two. A test crosses both changes, reading as a rider in another zone.
3. **The zone is never sent to a rider.** Routes answer instants. A zone names a city, and a rider's would
   say roughly where they live. It is checked against the runtime's own list when it is given.
4. **A wrong device clock changes no countdown and no start.** Every answer carries the instance's
   own time, and the app counts down the difference on a clock that only runs forward. The time of day
   shown may still look wrong beside a wrong clock.
5. **A moved or cancelled event** keeps its row and says so, on *Home* and on its own page, to a rider
   who said *I'm in*, until its old start has passed. *I'm in* is cleared by a move, because it was
   said about another time. The app sends no notification: a rider with the app shut is not told (Q12).
6. **A restart.** The event is a row and survives.
   - *Before the start*: the next *Join* makes the room again.
   - *A race under way* is over with no result, which is today's rule and today's words.
   - *A ride under way with a pacer*: each rider's app rides on alone, and says so. *Join* opens the
     ride again, where the pacer has got to.
   - *A ride with no pacer*: the same, and *Join* opens it again at the start line, which is where any late
     rider in such a ride begins (D-7.3), until its planned length has passed.

### D-5 — Results a rider opts in to

There are two different things, and they are kept apart.

| | **The race's result** | **My results** |
|---|---|---|
| What | The finish order of one race | One rider's own past events |
| Who asked | Nobody: it is the race | The rider, by a switch that is **off** until they turn it on |
| Who can read it | The riders who finished in that race | That rider, and whoever runs the server. A race time also by the riders of D-14, only if a **second** switch is on |
| How long | **7 days**, then deleted (Q9) | Until the rider deletes it |
| Which rides | A race | Races and group rides, **private ones too** |
| Other riders in it | Yes, as in any race | **None** |

1. **The row.** *My results* is a new table holding only: a random id, the athlete, the event's name and
   kind, the day and not the hour, the course's name and length, this rider's time and distance, for a race
   their category, **their place in that category and how many finished in it**, and one link to the rider's
   own synced ride. **It holds no other rider's name, id, time or place, and neither the event's id nor the
   room's.** (A race that can be shared adds D-14.4's two random values.) A finish count is a number of
   people and names nobody. A group ride's row has no place. A private race has no categories, so its place
   and count are of the whole race. A private room gives *Private race* or *Private ride* and a length: the
   name of a rider's own route is not sent to the instance and is not in the row.
2. **The link** is empty at first. The rider's own app sets it when the ride syncs. It is a pair, the
   athlete and the ride, with a composite foreign key, so it can only ever name that athlete's own ride.
3. **When it is written.** A race's, **when the race ends**, because how many finished is not known before;
   a rider who finished and left gets theirs then too. **One rider cannot hold it back**: an event race ends
   when nobody is still riding, and three things take riders off the road:
   - they leave, or lose their connection for longer than their seat is kept. Standing still does not end a
     ride;
   - **30 minutes have passed since the first finisher of their own category.** A room today counts from the
     first finisher of any (`apps/instance/src/room/core/room.ts:319`, `:1221`), which would cut a slower
     category short in a long race. Every other race keeps today's rule;
   - **the race's longest time has passed**: what its whole distance takes at 10 km/h, and never less than
     an hour, from the start. The instance works it out from the event's own row. It ends a category, or a
     whole race, that nobody finishes, which today one connected rider could keep open. A race that nobody
     finished has no result.

   **Of the last two, whichever comes first.** A rider who did not finish gets no row. **A rider who is out
   while others race on is told so, gives their seat back, and rides on alone** in the same gradient
   session, at their own place, as in D-9.2; gate (x) covers it. ⚠️ The cut-off for each category and the
   longest time are this ADR's own choice, added after the maintainer's answer and not one of the eight.

   A race that a restart ends first has no result (D-4.6) and so writes no row. A group ride has no finish,
   so its row is written when the rider leaves or the ride ends, if they rode for 10 minutes. The same holds
   for a pacer ride joined at any minute. **One sitting is one row**: a rider who drops out and joins the
   same ride again sends the row's id, and the instance adds to that row only if it is theirs, of the same
   day and of the same kind. The row does not know its event, so a rider could join two sittings into one,
   in their own diary and nowhere else.
4. **It is written only if two things agree at the moment of writing**: the switch stored on the instance is
   on, and the app said so in the *Join* of that ride, from the device's own setting. The process that
   writes the row reads the stored switch and the consent of point 11 in the same transaction. So a switch
   turned off in a three-hour ride leaves nothing at its end, and an old backup put back, with the switch on
   again, writes nothing by itself. **On a new device the setting starts off** until the rider turns it on
   there, whatever the instance says. Turning it on later fetches nothing from the past. That is a choice
   and not a limit: the device holds the place and number of finishers of earlier room races
   (`packages/store/src/records.ts`), and goes on showing them with the ride.
5. **One rider's switch never touches another's data.** Turning it on writes one row, the rider's own. The
   code that writes it is given that rider's figures alone, not the finish order. After the seventh day a
   test looks in every table that names the race or its room, and in this one, and finds nobody else. **The
   one exception is moderation**: a reported row is kept for the moderators until the report is closed, then
   for the 6 months such notices are kept (`apps/instance/src/moderation/notice-retention.ts:26`). The
   moderation log and any block a rider made from a result keep their own rules. Riders cannot read any of
   it but their own blocks.
6. **How it goes.** Turning the switch off deletes every row at once, after the app says so and asks.
   One row can be deleted alone. Deleting a synced ride deletes its row through the link. For a ride
   never synced, the app keeps the row's id beside the ride and sends the delete, from a queue that waits
   until it is heard. Erasing the account deletes them all. Every one of these is a secure delete, as an
   erasure is (`sql-store.ts:9472`).
7. **A backup.** A deleted row stays in a backup made earlier until that backup is deleted, within the
   30 days the privacy policy states. If a backup is put back:
   - the 7-day and 24-hour deletions, and D-3.6's if it is needed, are sweeps by age that **finish before
     the instance answers any request**, so old rows do not come back;
   - **sharing does not come back** (D-14.8);
   - rows of *My results* the rider had deleted, or a switch they had turned off, **do come back**. The
     instance cannot know. The app remembers what it asked for and asks again when it next connects. A
     new device cannot, and the page says how many results are stored so a rider can see it;
   - so do four other things changed since the backup: a block, a suspension, a removal from an event,
     and a consent that was withdrawn, with the bands it covered. The rider's app asks again for the last.
     The other three nobody can find again from the database, so the restore procedure tells the operator
     to put back suspensions and removals by hand, and riders are asked to look at whom they have blocked
     before they share again (D-13).
8. **The race's result gets an end date.** Today it has none, and with a timetable that would be a
   history of every racer, kept without asking. Seven days leaves time to read it and to report a row.
   The recommendation is one rule for **every** race, private ones included (Q9). A rider who opted in
   keeps their own line from those too. Results already stored get 30 days from the update, said in
   the privacy policy and the release notes. **Each rider's own device already keeps their place and
   the number who finished with the ride** (`packages/store/src/records.ts:1196`), and still will.
9. **No other rider can see *My results*** unless the rider turns on the second switch, which shows their
   name, a day and a time to the riders D-14 names, and nothing else. There is no public page and no link to
   pass on. ⚠️ **Whoever runs the server can** see all of it, and could match two opted-in riders by event
   and day. No route does it for them, and the page says it in plain words.
10. **The export** gains these rows and both switches. Its line *"Other riders’ results in the rooms you
    rode in: they are theirs"* (`apps/instance/src/sync/sync.ts:428`) stays true.
11. **Consent, on the hosted instance.** The row, and the category wherever it is stored (*I'm in*, a
    race's result, this row), are health data under ADR 0105 D-4.5. They are written only while that
    consent stands, and withdrawing it deletes them. The published page and the privacy policy change
    before each is switched on.

### D-6 — Categories

1. **Four bands of watts per kilogram, named by their own numbers**: *Under 2*, *2 to 3*, *3 to 4*, *4
   and over*. They are whole numbers and nobody's table (Q7).
2. **The device works it out**: the rider's best 20 minutes of average power in the last 90 days,
   divided by the weight in their settings. **The best 20 minutes never leave the device**; it sends the
   chosen band alone. With no such ride the rider chooses, and the page says that is what happened.
   ⚠️ The room does know the declared weight and the power ridden, as for every room: it simulates the
   rider from them.
3. **A rider may enter a harder band, never an easier one.** The app offers no easier one. **The
   instance cannot check it**, because it is not told the 20 minutes. ADR 0028 D-4.4 had the room say the
   category; this gives that up, for privacy, and there are no prizes.
4. **What is kept and shown.** The band is on *I'm in*, in the race's result for 7 days, and in the
   rider's own row. Other riders see it beside the name, or beside *A rider* while the race runs. An
   event race's result row **stores no W/kg**; the column that holds it today (`sql-store.ts:7571`)
   stays empty.
5. **Weight is never shown, and an event race stops it being worked out so easily.** A race today
   sends live W/kg, from which others can estimate a weight, and says so
   (`apps/web/src/rooms/RoomPanel.tsx:359`). The maintainer kept that, with the warning, in ADR 0051 D-1,
   before races among strangers were planned. **In an event race no W/kg is sent, live or in the
   result** (Q8). Every other race is unchanged and keeps its warning, one a rider lists publicly
   included. Heart rate is never sent to a room at all. ⚠️ The limit, plainly: a rider's speed up a hill
   and on the flat still allows a rough estimate, and a band narrows it. Speed cannot be hidden in a
   race.
6. **A false weight.** Too heavy puts a rider in an easier band and makes them slower uphill, which is
   most of its own penalty. Too light makes them faster uphill and moves them to a harder band. The
   room's existing ceilings flag what no person can do. In a race of 20 minutes or more, a rider whose
   20-minute average was **more than a tenth** above their band's top is told so, and is asked to choose
   the next band. **Only that rider and the moderators see it**: shown to all, it would give away the
   very figure point 5 hides. A tenth, because a race is where people beat their best. A careful cheat
   is not caught.
7. **One room, one start, an order in each band.** A place is the place in the band, and *of 11* is how
   many finished in the band. **Wherever a place is shown, the rider's own category stands beside it**, and
   the finish order says which category it is of.

### D-7 — Pacer rides that always run, and keeping the group together

1. **Four paces, all day, with no start and no end** (Q5): 1.5, 2.0, 2.5 and 3.0 W/kg, each going round
   one built-in circuit. A rider joins at any minute and leaves when they like. Nobody can arrive in the
   last five minutes, because there are none. Rides at set times are the planned ones, with or without a
   pacer.
2. **An empty one costs nothing, because it does not exist.** The timetable is four rows and a rule. **The
   pacer is a 75 kg rider** (`BOT_MASS_KILOGRAMS`, the solo pacer's) on the hoods, in no draft, at a steady
   power. One lap is worked out once, and its place is then a look-up from the time alone. The row carries
   that lap's time, and the app rides only if its own sum gives the same one, as it does with the grades:
   two versions that disagree refuse and say to update, rather than correct each other for the whole ride.
   **It shelters nobody**, unlike the solo pacer (ADR 0066) and the bots of a ride with a line (ADR 0104).
   The figures in point 12 were worked out without it, and shelter would be a second pull towards the pacer,
   on top of the factor, that nobody has measured. The page says so. Riders shelter behind each other as in
   any group ride. The first *Join* makes the room; it closes 60 seconds after the last rider leaves
   (`room/core/settings.ts:46`). Coming back later finds the pacer where it would have been.
3. **A rider joins beside the pacer**, not at the start line. **The app works that place out itself**, from
   the course it holds, the pace, and one reading of the instance's clock taken as it joins. D-9.2 has
   what that means for the trainer. A planned ride with a pacer works the same way for a rider who comes
   late; with no pacer, a late rider starts at the line, as today.
4. **The pacer is a machine and is called one**, on the list and on the road. It has no person's name,
   is in no count, is never called a leader (ADR 0104 D-9.1), and is never recorded as a ride
   (ADR 0007 D4).
5. **What it costs.** Measured for this ADR, the room core alone for an hour of ride, on a fast desktop core
   and with no sockets: **0.11 s of processor time with one rider, 0.6 s with eight, 1.4 s with twenty, 3.6
   s with fifty.** With sockets, one 50-rider room took 59.65 s, or 1.66 % of such a core, and its room
   process held 122 to 175 MiB ([spike
   0037](../spikes/0037-one-50-rider-race-room-on-the-self-hosted-instance.md)). Room processes are one per
   core and not one per room, so four more rooms add no process. Compression is off, and 50 riders for an
   hour send 333 MB.
6. ⚠️ **None of that was measured on the small server the hosted instance uses**, and the pacer's own
   arithmetic is not in it. [#3516](https://github.com/openzigs/onyourleft/issues/3516) is that
   measurement, and it blocks turning pacer rides on there.
7. **The ceiling.** At most 4 pacer rooms, one for each pace, inside the instance's limits of 30
   rooms and 150 riders (`apps/instance/deploy/vps/compose.yaml:111`, `:112`). One account can hold one
   seat (D-1.8), so nobody keeps all four awake alone. At the limit *Join* says it is full.
8. **What it needs of #3434.** One small thing: a room that carries one bot, with the mark a frame
   already has for one. It needs none of that issue's line, turns or several riders, so it is split out
   as its own issue.

**Keeping the group together** (Q6)

9. **What a rider feels.** They pedal as hard as they like and stay with the group, on ordinary roads
   with hills. It needs a pacer, and is on for the four that always run. For a planned ride with a pacer
   it is chosen when it is made, and shown before joining. Never in a race.
10. **How.** The rider's speed is worked out from their power as in every ride, on the road where they
    are. **How far that carries them along the road is multiplied by a factor between 0.75 and 1.25.**
    Behind the pacer it is above 1 and ahead of it below 1.
    - Within 15 m of the pacer it is exactly 1.
    - Beyond that it grows evenly, and is at its limit 75 m away.
    - It changes by at most 0.05 a second, and a gap between two sums, as after a pause, counts as one
      step and never as the whole gap.
    - **Once a rider is alone**, after the 60 seconds a seat is kept, it returns to 1 at that same rate
      and stays there.
    - It multiplies speed, so **a rider who stops, stops**. Nobody is towed, and nobody moves backwards.
11. **The app works the factor out alone**, from its own place and the pacer's place it works out itself.
    No number from the instance or from another rider is in it. The room does the same sum, from the same
    shared code, so the two agree; the ordinary correction is there for when they do not.
12. **Does it hold a group?** Worked out for this ADR with the game's own physics in a throwaway run,
    one step a second and with slopes taken over 50 m, an hour behind the
    2.0 W/kg pacer on each of the four circuits, whose steepest 100 m run from 2.2 % to 9.6 %:

    | Rider | Furthest from the pacer, flattest to hilliest circuit | With no factor |
    |---|---|---|
    | 60 kg at the same 2.0 W/kg | 28 to 57 m behind | about 1.9 to 2.2 km behind |
    | 75 kg at 1.5 W/kg | 44 to 308 m behind, and back within 45 m by the end | 3.2 to 4.3 km behind |
    | 75 kg at 3.0 W/kg | 64 to 302 m ahead, and back within 60 m by the end | 5.0 to 6.1 km ahead |
    | 75 kg at 1.2 W/kg | 92 m on the flattest; 1.4 to 2.4 km behind on the others | 5.5 to 7.2 km behind |
    | 75 kg at 3.5 W/kg † | 69 to 443 m ahead | |
    | 75 kg at 4.0 W/kg † | 81 m on the flattest; 0.6 to 1.8 km ahead on the others | |
    | 60 kg at 1.5 W/kg † | about 480 m behind on the hilliest | |

    † Worked out by the code review, which rebuilt the run and agreed with the other rows. It also found a
    60 kg rider at three quarters of the 1.5 W/kg pace about 740 m behind on the hilliest, and a 75 kg
    rider at 1.5 W/kg about 257 m behind the 2.0 pacer on the Central Park course.

    So it holds riders **from about three quarters of the pace to about one and three quarters**, and lets
    them drift apart on a climb and come back; a light rider drifts further. **It does not hold
    everybody**: a rider far below the pace falls behind on hills and is told to try an easier one, and one
    far above it rides away and is told of a harder one. The pacer does not wait.
13. **What the figures then mean.** The speed on screen is what the rider's power gives on that road.
    The road goes by up to a quarter faster or slower than that, and the page says so. **The saved
    ride is untouched**: its speed and distance are the trainer's own, as for every game ride
    (`apps/web/src/recording/laps.ts:62`). Laps in the saved ride are the exception, being the road's, so
    this ride's laps and its row in *My results* use the distance the legs earned, which both the app
    and the room keep beside the place. The ride is marked as kept together and is left out of ghosts and
    of any best on that course.

**Considered.** *(a)* **The factor**, above, recommended. *(b)* **Move the drawing only**: the
rider is drawn with the group and everything else is their own. It touches no place the slope is
read at. But drawn and ridden places can be kilometres apart, so it is honest only where it hardly
matters which slope is felt: no 100 m steeper than 2.5 %. **One of the 14 courses the app ships
passes**, a 3.3 km loop. *(c)* **Read the slope where the group is**, with everything else the
rider's own: the drawing and the feel agree, but a rider's trainer would then follow a place their
own legs never move, even standing still. Rejected. *(d)* **The pacer waits**, as the solo group ride
does: one person not pedalling would stop a public ride. Rejected.

### D-8 — Rides that riders plan

1. **Private first**, and planning needs the same test as joining a race (D-2.3). A planned ride has a
   code, as a private room does: the same 75 bits, stored as a hash, the same limits on guessing. It
   shows under *Mine* to its planner and to riders who entered the code, and to nobody else. Its name
   is seen by those riders only.
2. **At most 3 planned at a time, and 3 made in a day** (Q11), counted by the stored planner. Each open
   one also counts towards the five rooms a rider may have open (`rooms.ts:243`). The planner's app
   supplies the course's figures, as for any private room, and every joiner's app checks them.
3. **Listing such a ride for everybody** is not in this step. It would need a person to approve
   each name, and gets its own issue and decision.
4. If the planner erases their account or is suspended, their planned rides are cancelled.

Clubs, teams and a staggered-start race are **named only**. Nothing here designs them. A team result
across two places also meets ADR 0028 D-7.6.

### D-9 — Trainer safety

A trainer applies force to a person who is pedalling. **What is sent stays the same: the slope of the
road at the rider's own place, and nothing else.** Two things are new in **where that place is**, and
both are worked out on the device.

1. **One path.** The slope is read at one place (`apps/web/src/game/GameView.tsx:6756`) and leaves
   through the one bounded path in `gradient.ts`: at most one write a second, never outside ±25 %,
   never changing by more than 2 % a second, or 1 % a second while a room's correction runs.
2. **The start place** (D-7.3). In a ride with a pacer the rider's place starts beside it, so it chooses
   which slope comes first. Said exactly: **the instance supplies a course the app already holds and has
   checked, a pace, and one reading of its clock. The app works out the place.** A false clock could
   therefore choose where on that loop the ride begins, and nothing more.
   - It is taken **once, before the first slope is written**, and must be inside the course.
   - The first slope is walked up to from flat, at 2 % a second, as any ride's is.
   - Nothing the instance sends later can set it again, and later clock readings are not used.
   - If the room's first frame puts the rider more than 100 m from there, the app leaves and says so.
   - **A dropped connection takes no new one.** Inside the 60 seconds a seat is kept, the rider goes on
     from their own local place with the ordinary bounded correction. After that they ride on alone, on
     the slope of their own place.
   - **Joining again from a ride still under way is the same ride and the same gradient session.** Only the
     rider's own *Join* may do it. The app works the new place out once, by the rules above, and the slope
     walks, at 1 % a second, from the grade the trainer holds to the grade at the new place. It is never a
     new ride, and the same holds for a move from one event to another.
   - **On a rejoin, "the app leaves" means riding on alone, in the same gradient session, at the rider's own
     place.** A first frame more than 100 m away can bring that about at any moment, so gate (x) has it too.
3. **The factor** (D-7.10). It changes how fast the road goes by, never what is read from it.
   - Every slope sent is still one that exists on that course, at the rider's own place.
   - The road passes at most a quarter faster, so a hill may arrive a quarter sooner. The limit on each
     write is unchanged, so the trainer's fastest change is too.
   - A weaker rider is carried **sooner** over a climb. A stronger one is held on it longer, at the same
     slope, at a power they choose.
   - Power stopped or lost coasts to a stop, as today. At rest the factor multiplies nought, so **the
     factor alone moves nobody who has stopped**.
   - **A room's correction is separate and adds to it.** The app already lets a room move a rider by up to
     a quarter of their speed plus 2 m/s (`apps/web/src/net/correction.ts:101`), standing still
     included. That allowance is measured against **the rider's own speed and never the factored one**, so
     the two together are at most half as fast again plus 2 m/s. That is more than a hostile room can do
     today, and it buys only an earlier hill: while a correction runs the slope changes by at most 1 % a
     second.
   - **Pause** eases to flat as ADR 0126 has it, and the pacer goes on. *Resume* walks the slope back up as
     in any ride, and the factor starts again from where it was, at its own rate.
   - **In a workout that holds a power target** the game writes no slope, and the factor has no path to
     the target.
4. **No message gains a field for a slope, a resistance, a power target, a start place or a factor.** No
   event, category, count or pacer has a path to the trainer.
5. **The waiting area** holds the rider on the line with the line's slope, as a race's lobby does today.
   The start sends no jump.
6. **An event ending, being cancelled, or losing its connection** uses the existing end-of-room path and its
   gate. A rider cut off while others race on (D-5.3) rides on alone, as after any of these.
7. **Words never urge effort** (ADR 0101 D-6.8). A rider who falls behind is offered an easier pace.
8. **Gates.** Every existing `*cannot-reach-trainer*` test stays green **unmodified**. New cases beside
   them, each shown to fail with the fault put in:
   - *(i)* with the factor held at 1, every byte written equals the same ride with no factor;
   - *(ii)* with the factor swung between its limits at its fastest, every write is the course's slope at
     the rider's place through the same limiter, and the place never moves backwards, never at rest,
     and never more than 1.25 times the rider's own speed;
   - *(iii)* a factor of 0, 5, −1 or not a number, forced into the sum, is held to the limits;
   - *(iv)* frames with any pacer place, any bot and a changing clock change no factor and no byte;
   - *(v)* a second start place, or a second clock reading, that the rider's own *Join* did not ask for
     changes no byte;
   - *(vi)* a start place outside the course is refused before anything is written;
   - *(vii)* the start place and the earned distance swapped turns a test red;
   - *(viii)* a join at the steepest place on the course never steps faster than an ordinary start;
   - *(ix)* 20 drops and rejoins, short and long, from the steepest climb and the steepest descent. It
     **reads every byte written to the control point**, of any kind and from any code, from the first drop
     to the last rejoin, and no two change the slope faster than the correction's limit;
   - *(x)* a cancel, a restart, a rejoin the app gives up, a rejoin the instance refuses, a rider cut off
     while others race on, and riding on alone mid-ride write what the room-end gate allows, with the factor
     returning to 1. For the rejoin given up, for **a rejoin the instance refuses** (a full ride, a removal,
     or a membership that has ended, D-16.4) and for the rider cut off, it is judged as *(ix)* is: **every
     byte written to the control point is read, through the limiter**, from the drop, or from the
     moment they are out, until the rider is riding on alone;
   - *(xi)* the factor at 1.25 with a room at the top of its allowance: every write is a slope of the
     course, through the same limiter;
   - *(xii)* a pause of 10 minutes and a resume write what the same pause writes in a solo ride;
   - *(xiii)* with a workout holding a power target, the factor at either limit changes no byte.

   Before it is offered, the maintainer's own trainer rides it once on the hilliest circuit.

### D-10 — Attacks, and the answer to each

| Attack | Answer |
|---|---|
| One rider makes many events | They cannot until step 4; then the race test, 3 planned, 3 a day, and their room limits, counted by the stored planner (D-8.2) |
| Filling the server so an event cannot open | Its room and its 20 to 50 seats are kept back, one account has one seat, and an event that cannot open waits (D-1.8) |
| An offensive name | Operators write the first names. A name a rider gives is seen only by riders with the code, is bounded and cleaned as a display name is, and can be reported and hidden (#83) |
| Joining a private ride | A 75-bit code, compared by hash, 10 joins in 15 minutes for each account. A wrong code and a cancelled ride give the same answer |
| Reading who is in | No route returns it. On a list the size moves in steps of 10 or more, and a guess at an event id tells nothing. ⚠️ A rider who joins sees how many are there, unnamed. Friends or spare accounts can still push it across a step (D-3.1) |
| Learning when somebody is at home | Nobody is named in a list, a waiting area or a group ride. In a race a name shows only while it is on: off at first, and on at the start for a rider who shares race times. Reading the list leaves no time behind (D-2.6). ⚠️ Somebody who always shows their name in the Tuesday race can be learned by racing it, and the page says names are shown |
| Using a block to find somebody | Being unnamed is ordinary, a name may go at any moment for its rider's own reasons, unnamed riders are left out of every result, and nothing says why (D-3.3, D-3.4) |
| A rider or instance bending the road | The operator supplies the figures, and each app rides only a course equal to its own (D-1.3) |
| A throwaway account to disturb a race | The week and three rides; an operator's removal holds for the event and its series (D-1.8) |
| Watching one rider through shared times | Only races the reader rode too, only from riders who showed their name in them and turned sharing on, only while the reader shares as well, and nothing but a name, a day and a time (D-14) |
| Learning of a block from shared times | One answer cannot say why a rider is missing (D-14.6). ⚠️ Two accounts that both raced can tell a block from the rest, and so can a rider who comes back. The same two accounts can do it on the road (D-3.5) |
| Using a report or a block to learn whether a handle is live | Both resolve by the reads' own statement and always give one answer (D-14.11) |
| Reading another rider's results by id | Every query filters on the owning athlete, and the table joins the derived scoping sweep. D-14's two reads are the only exceptions, each named in the sweep with its own test |
| A hostile instance | The app treats each answer as untrusted: bounded lengths, known course ids only, no link or markup in a name. D-9 has what it can and cannot do to a trainer |

### D-11 — Earlier decisions, one by one

| ADR | What happens to it |
|---|---|
| **0028** D-1, D-2, D-3 | Stand. One physics, the room decides, weight is declared and never shown |
| **0028** D-4.1 to D-4.3, Q5 | Taken up. Q5 said no categories in the first cut; this is the second |
| **0028** D-4.4 | **Superseded in part.** It has the mass and power decide the category and the room say which. Here the device says it, a rider with no 20-minute ride chooses, and the instance cannot enforce the harder-only rule (D-6.3) |
| **0028** D-5 | Drafting stays as the later decisions left it, set per event |
| **0028** D-6 | Stands. D-6.4's conditions, moderation and an identity that costs something, are met by D-2.3 for races, and in the lighter form of Q3 for rides |
| **0028** D-7.1 | **Superseded in part.** An instance may list rides at set times, on courses the app already holds. Kept: no exercise class, no course content served |
| **0028** D-7.2 | Stands. A pacer sets a pace and instructs nobody |
| **0028** D-7.3 to D-7.6 | Stand. No recorded rider is raced; a band is not a leaderboard of power zones; no teams. D-14 compares times of one race, among its own riders, and ranks nobody across the server |
| **0037** D-1 to D-9 | Stand, all of them: Node, the two adapters, WebSocket, 2 Hz in and 1 Hz out, one writer to the database, migrations with a tested `down`, the process model |
| **0036** D-3 | Stands, all four parts (D-2.5) |
| **0047** | Stands. Event and result routes are sealed only, and each new group of them gains its dated entry in D-7's list with the pull request that builds it. Room sockets stay as they are, carrying no position on the earth |
| **0038** D-5 | Its rule stands: no shelter from a lone pacer in a room, for the reason in D-7.2. **Superseded in part**: the sentence in its 2026-11-28 amendment that a lone bot pacer *"is still not offered in any room"* |
| **0051** D-1 | **Superseded in part**, for an event race: no W/kg, and names by choice. Kept for every other race |
| **0051** D-3 | Stands: a group ride has no list |
| **0060** D-3 | Stands, for the lap race: its slope is read at the distance earned. A kept-together ride is not one, and reads it at the place (D-7.10) |
| **0060** D-8 and D-14 Q3, **0067** D-5.1 | **Superseded in part.** No bots in rooms, already lifted by ADR 0104 for a room with a line, is lifted for one pacer in a ride. A race still has none |
| **0101** D-4.5 | Not reached: it is the solo mode's, and stays whole there. *"No rubber band … what the screen shows is what the legs did"* is **the opposite of D-7.10**, which is why the page says so before a rider joins |
| **0104** D-4.2 | Not reached, for a room with a line: nobody there is tethered. Here a rider's place is; their speed, power and draft are not |
| **0104** D-1.6 | **Superseded in part**, for a pacer ride |
| **0104** D-8 | **Superseded in part**: the rows *"no bot pacer in rooms"* and *"a plain group ride still has no keep-together"*, for a ride with a pacer |
| **0105** D-9 | **Superseded in part**: events are allowed on the hosted instance once its terms and privacy text say so. Rider-made public rooms stay off |
| **0115** D-3.4, D-7 | **Superseded in part.** An instance may schedule a course, and holds the figures of the ones in its own events. Kept: no geometry, height or place; no answer to which courses exist; a rider rides only the course their app holds and has checked, now against the grade steps as well as the digest (D-4.3) |

### D-12 — What is taken from elsewhere, and what is not claimed

The idea that rides run to a timetable with a pacer, open for joining before they start and sort riders
by power for weight is common to several products. **Only the way it works is taken**: no name, word,
art, layout, category letter, boundary or price of anybody's (ADR 0009). What #5109 records was read
on public pages; nobody opened another company's app or service.

This ADR **makes no claim** about whether anything here is or is not covered by a patent, and no
patent was read for it. ADR 0028 D-7.1 recorded that serving a scheduled ride narrows a distinction
[spike 0005](../spikes/0005-live-racing-patent-read.md) leaned on. That is so, and is noted here
without an opinion. There is no artificial intelligence in it: the pacer is arithmetic.

### D-13 — The words

Every new sentence, approved on 2026-12-30 but for the two marked **not approved yet**, which wait. `{…}` is
filled in.

**Upcoming, on *Home* and the full list**

- *Upcoming* · *See all* · *See ride* · *See race* · *Group rides* · *Races* · *Mine* · *Group ride* · *Race*
- *Group rides and races on your server.* (the line under the title; *Group rides on your server.* until
  there are races)
- *Today* · *Tonight* · *Tomorrow* · *{Day}*, each over the time, or with the date beside it on the list ·
  *Starts in {n} min* · *Join opens 30 minutes before.*
- *Always on* · *Join and leave when you like. A pacer sets the pace. It is not a person.*
- *Easy* (1.5 W/kg) · *Steady* (2.0) · *Firm* (2.5) · *Strong* (3.0)
- *© OpenStreetMap contributors* (the app's own credit, on every page that draws a course)
- *{distance}, {climb} climb a lap* · *{climb} climb a lap* · *Keeps the group together*
- *Places open* · *10 or more riders are in* · *25 or more riders are in* · *50 or more riders are in* ·
  *You’re in*
- *Nothing is planned yet* · *New rides appear here when they are added on your server.* · *No races are
  planned yet* · *New races appear here when they are added on your server.* · *See group rides* · *You
  have not said you are in for anything.*
- *Getting the list from your server…*
- *Your server could not be reached* · *So this list cannot be shown. You can still ride everything on this
  device.* · *Try again* · *Ride a route*

**An event**

- *On your server* (the line under the title)
- *I’m in* · *I can’t make it* · *Join* · *Join opens {time}* · *Remove* · *See other rides* · *Upcoming* (the
  way back)
- *Length* · *Distance* · *Laps* · *Course* · *One lap* · *Climb a lap* · *Steepest* · *Pace*
- *How it works* · *Join up to 30 minutes early and warm up on the start line. The ride starts by itself.
  Everybody rides at their own speed.* (the first part)
- *What others see* · *On the list, only roughly how many riders are in, and only from 10 up. Never who.* ·
  *On the road, other riders see you as “A rider”.*
- *Keeps the group together* · *You stay with the group even if you ride a little harder or easier than it
  does. To do that, the road may pass up to a quarter faster or slower than your own speed.* · *Your trainer
  still follows the hill you are on. Your saved ride keeps your own speed and distance.* · *A pacer sets the
  pace. It is not a person, and riding behind it gives you no shelter.*
- *Pace: You are a long way behind the pacer. An easier pace may suit you better.* · *Pace: You are a long
  way ahead of the pacer. A harder pace may suit you better.* · *Close*
- *Your category, in W/kg* · *Under 2* · *2 to 3* · *3 to 4* · *4 and over*
- *Worked out on this device from your best 20 minutes in the last 90 days. You can choose a harder
  one.*
- *You have no ride of 20 minutes or more in the last 90 days, so choose for yourself.*
- *Show my name in this race* · *Off. The others see “A rider”, and the result leaves you out of its list.
  If you turn it on, you can turn it off again at any moment.* · *On. The others see your name while you
  race and in the result. You can turn it off at any moment.* · *On, because you share your race times. The
  others see your name while you race and in the result. You can turn it off here, or at any moment of the
  race. With it off, this race is not shared.*
- *Your name is on for this race.* · *Turn my name off* (beside *I’m in*, and in the waiting area)
- *What others see*, in a race: *Shown*: *Your category* · *How far apart you are*. *Not shown*: *Your
  weight* · *Your watts* · *Your heart rate*. *From how fast you ride, somebody could still guess roughly
  what you weigh.*
- *Moved: It was {day}, {time}. Say you’re in again if the new time suits you.* · *Cancelled: This ride will
  not start.* · *This has been cancelled.* (on the list) · *Full: A place opens if somebody leaves.* ·
  *Check again*
- *This ride has ended.* · *Waiting for room on the server. This will start as soon as it can.* · *There was
  no room on the server, so this did not start.* · *You cannot join this ride.*
- *You can’t race yet* · *18 or over*: *You have confirmed this.* or *Confirm this to race.* · *An account
  at least a week old*: *Yours will be on {day}.* · *3 rides synced to your server*: *You have {n}.* · *You
  can join group rides now.*
- *To join, confirm that you are 18 or over.*
- *This course is not the same in this version of the app. Update the app to ride it.*

**The waiting area, and the ride**

- *Starts in* · *Pedal to warm up. You stay on the start line until it begins.*
- *It starts by itself. More riders may join.* · *Leave*
- *The group has gone. You are riding on alone, and your ride is still being saved.*
- **Not approved yet**, and not built before the maintainer approves it, for a rider cut off while others race
  on: *Time is up for your category. You are riding on alone, and your ride is still being saved.*

**A race’s result**

- *Your result* · *Your category: {category}* · *{place}* *of {n}* · *Your time* · *Distance* · *Average
  power* (from this device) · *Done*
- *Finish order, {category}* · *Riders who chose not to show their name are not in this list. It is deleted
  after 7 days.*
- *You rode well above your category. Next time, choose {category}.* (to that rider alone)

**My results**

- *My results* · *Your own group rides and races.* · *Races* · *Group rides* · *Best place* · *Distance*
- *Your time in each race of this course and length. Lower is faster.* · *Your best*
- *Kept on your server. Not shared with other riders.* · *Kept on your server. You share your race times.* ·
  *Change* · *What is kept, and who sees it*
- *Keep my results* · *Off. When this is on, your server keeps your own time and place from group rides and
  races you finish from then on.* · *On. Your server keeps your own time and place from group rides and
  races you finish.* · *Whoever runs your server can see them.*
- *Off on this device. Turn it on to keep results from rides you do here.*
- *Your races, in one place* · *With this on, each group ride and race you finish is listed here. Nothing
  from before is added.*
- *{place} of {n}* · *Your category: {category}* · *Private race* · *Private ride* · *More for {name}*
  (heard, not seen) · *Delete this result*
- *Turn off and delete your results?* · *{n} results will be deleted from your server, and nobody can see
  your race times any more. Your rides on this device stay.* (the middle part only if sharing is on) ·
  *Backups made before now keep them for up to 30 days.* · *Turn off and delete* · *Keep them*
- *No results yet. They appear here after your next group ride or race.*

**Sharing race times**

- *Share my race times* · *Off. Only you can see your results. When this is on, riders who raced with you,
  and share theirs, can see your name and time from planned races.* · *Turn on Keep my results first.*
- *On. Riders who raced with you, and share theirs, can see your name and time. Your name is on at the start
  of each planned race, where everybody in that race sees it with your category, and you can turn it off.*
- *Not shared: your place, category, watts and heart rate, and any group ride or private race. From your
  times, somebody could still guess roughly how strong you are and what you weigh.*
- *This starts with your next planned race. Races you have already finished are not shared.*
- *You do not need this for anything but comparing.* (with the consent, on the hosted instance)
- *Stop sharing?* · *Nobody can read your times from your server any more. Your own results stay.* · *Races
  until now cannot be shared again. Somebody may have kept what they already saw.* · *Stop sharing* · *Keep
  sharing*
- *Stop sharing this race* · *This race is not shared any more. It cannot be shared again.*
- *Sharing was turned off because your server was put back from a backup. Check whom you have blocked
  before you turn it on again.*
- *Compare with others* · *{time}* · *{place} of {n} in {category}* (the reader's own
  line only; no other rider's has a place or a category) · *Riders who share their times* · *{time}
  ahead of you* · *{time} behind you* · *Riders from every category, but only those who share. There may have
  been others between you.*
- *Nobody to compare with* · *Only riders who were sharing their times when this race ended can appear
  here.*
- *Private races are not shared, so there is nothing to compare.*
- *To see other riders’ times, share your own.*
- *You and {name}* · *Your times in races you both rode.* · *Races you both rode: {n}* · *You were faster in* ·
  *{name} was faster in* · *Only races you both rode, and both share. If either of you stops sharing, this page
  is empty for both.*
- *There is nothing to compare now.*
- *Report or block {name}* · *Done. Anybody you have blocked is in your list of blocked riders.* (the same
  words whatever happened)

**For a server that asks for a membership** (D-16)

- *Riding with others on this server is for members.* · *You can still ride everything on this device.* (ADR
  0129 D-13's words. **Not approved yet**: they are approved with that ADR's, or changed there)

### D-14 — Race times riders choose to share

The maintainer asked for riders to see how they do against others who opt in. **It is the only place
where a rider reads another rider's saved result**, so its two reads are written out here.

1. **Two switches, both off.** *Keep my results* (D-5) is a rider's own history. *Share my race times* is
   a second choice and needs the first. Neither turns the other on. **Both start off on a new device**,
   whatever the instance has stored (D-5.4). On the hosted instance sharing is a consent of its own, since a
   time is health data there (D-5.11); withdrawing either consent turns sharing off, and the consent says
   that nothing but comparing needs it.
2. **What a rider sees.**
   - *Their own history*, with sharing off or on: how many races and group rides, best place, distance,
     each result, and their own times over the months in races of **the same course and the same length**.
     It is worked out in the app from their own rows.
   - *A planned race they rode*: the riders of that race who share, with their times. The way in is a
     *Compare with others* on the race's row and on its result.
   - *One rider and them*: the planned races both rode, side by side.
3. **What waits.** **Private races** come first among these. Everybody in one is named without being asked
   (ADR 0051 D-1), so *showed their name* says nothing there, and it needs an answer of its own. Until then
   the switch, the race's page and Q19 say that they are not shared, and a private race has no *Compare with
   others*. Then: the best times on a course by riders one has never met, any table over the whole server, a
   rider's page, following a rider, and group rides. A course's segment board already shows strangers' times,
   by a consent for each board ([#68](https://github.com/openzigs/onyourleft/issues/68)).
4. **A row can be shared only if, when the race ends, all of these hold**, read as in D-5.4 at the write: it
   is an event race; the rider keeps results; sharing is on, on the instance and in that ride's *Join*; and
   the rider's name is on for that race and was not turned off in it. The rider's **own row** then gains two
   random values of 128 bits each: a **race key**, the same for every sharing row of that race, and a
   **share handle**, its own alone. No other row ever has them, so **a race cannot become shared later**.
   The race key is neither the event's id nor the room's. It is never sent to an app and is not in the
   export, which says only whether a row is shared. It is kept beside the finish order for the 7 days and
   nowhere else after that. ⚠️ It tells whoever runs the server which sharing riders raced together.
   **Both values are cleared, for good, from**:
   - one row, when the rider presses *Stop sharing this race*, at any time; when they turn their name off for
     that race; and when a moderator hides their row in its result, or hides a shared time that was
     reported;
   - every row of a rider, when they stop sharing, and **when their account is suspended**. A suspended rider
     who comes back starts with their next race.
5. **What another rider is sent, all of it**: the display name as it is now, the time, and a share handle.
   The name alone is taken from the one public projection (`apps/instance/src/auth/public-athlete.ts`),
   which also holds an athlete's id, as the segment boards take it. In a comparison of two, also the race's
   name, its course and length, and the **day**. **Never** a place, a count, a category, a power, a heart
   rate, a weight, W/kg, an hour, an athlete's id or a ride.
   - *No category*, because it is health data here and a band narrows a weight. *No place*, because a place
     is a place in a band, and would give the band away to anybody who finished near. So the list holds
     riders of every category, and says so.
   - *A day tells the reader nothing new*: they rode that race themselves.
   - ⚠️ **Times still tell something.** The reader rode those races, so they could read a named rider's band
     in each result for 7 days, and may have kept it. Times on flat and hilly courses together then allow a
     rough guess at how strong a rider is and what they weigh. The switch says so.
6. **The two reads.** Each is one statement, so nothing changes between a check and a read. In both, `me`
   is the session's athlete, never a parameter. A row **may be seen by `me`** only if: its race key is one
   that a row of `me`'s also holds; its rider keeps and shares now, on the stored switches, with consent
   standing where it is needed; `me` does too (Q18) and passes D-16's test; and its rider passes
   `seenBy(me)` (`sql-store.ts:4844`), which is the choke point's own rule: active, not suspended, **no
   block either way**.
   - *A race*: given the id of one of `me`'s own rows, every row with the same race key that may be seen,
     fastest first, at most 50.
   - *One rider*: given a share handle, the athlete of the row that holds it, **only if that row may be seen
     by `me`**; then every pair of one row of theirs that may be seen and the row of `me`'s with the same
     race key, newest first, at most 50.
   - **Every reason for a missing rider gives the same answer**: never shared, stopped, name off, result
     deleted, row hidden by a moderator, blocked either way, suspended, erased, not in that race, or a handle
     that was made up. A made-up handle and one that may not be seen take the same path, so neither the
     answer nor the work done for it differs. The test makes each in turn and compares the whole answer, byte
     for byte, with one where that rider never raced.
   - ⚠️ **One read cannot say why. Several can say more.** A block is the only reason that differs between
     two readers, so a second account that also raced can tell it from the rest, as on the road (D-3.5). A
     rider who comes back to the list was blocked and unblocked, since every other reason clears the values
     for good. A rider who also leaves a segment board at the same moment did not just stop sharing. Nothing
     here tells them more than those boards do today.
   - The page always says that only riders who share are listed. No number of those left out is given.
   - Both are `session`, sealed only, held from an unconfirmed account, limited in rate, and leave no
     trace of who looked (D-2.6). Both answers are `no-store`.
7. **Read at the time, copied nowhere by the app.** Another rider's figures are never written into `me`'s
   row, `me`'s export, an AI write-up or the device: the app holds them while the page is open and asks
   again when it opens. So each of these takes a rider out of everybody's view at the next read: either
   switch off, *Stop sharing this race*, deleting the result or its synced ride, the name off for that race,
   a suspension, erasing the account, and a block. ⚠️ **A reader may have kept what they read**, by hand or
   with an app of their own. And a display name is whatever its rider typed, so Q18 does not say who the
   reader is. The words on stopping say what the server does and no more.
8. **Turning sharing off** clears both values from every row of that rider, as a secure delete, and keeps
   the rows. Turning it on again starts with the next race. **After a backup is put back, sharing is off for
   everybody and every such value is cleared**, because an old switch, an old block or an old suspension
   would otherwise show a rider to somebody they had shut out. Nobody has to remember to do it:
   - **`restore` does it itself**, in the copy it checks, **before that copy is moved into place**, and fails
     if it cannot. It needs no key for it, unlike the rotation that ends a restore, which a rollback has to do
     as a step of its own (`docs/operating-an-instance.md`, *Restore*). A test restores a snapshot with sharing
     on and gets nothing from either read;
   - **the instance checks at every start**, for a database put back by hand. Each act that takes something
     out of view (point 7) raises a number that is kept in the database and in a small file beside it, which
     no backup holds. **The file is written and flushed first, and then the database commits**, so a crash
     between the two leaves the file ahead and clears sharing at the next start: the safe mistake. At a
     start with the file missing, or with the database's number below the file's, both reads are refused and
     the same values are cleared before any request is answered. **That clearing, and `restore`, end by
     setting the database's number to the file's**, or by writing the file where there is none, so it
     happens once and not at every start;
   - ⚠️ a copy of the whole data folder, file and all, passes that check when it is put back. **The commonest is
     a snapshot of the virtual machine or its volume.** The operating guide will say so, and to use `restore`;
   - a rollback by `deploy.sh` is a restore, so **it clears every comparison too**. The operating guide will say
     so beside the rollback.

   Old comparisons are lost by a restore, and that is the price. The app also asks again for *off* if that
   was the last thing its rider chose.
9. **What is kept from the segment boards** (#68), and what differs. Kept: the visibility rule inside the
   same statement, the public name, a name and a time and little else, and a rider's own press that can be
   undone. Different: a switch for every planned race to come rather than a press on each board, because
   nobody returns to a results page after every race; and so the name must also have been on in that race,
   and sharing works both ways.
10. **Small groups.** In a race of two, a missing rider is known to be the other one. What is learned is that
    their time is not there, not why. A name off in a race stays off here for good.
11. **Reports and blocks** work from these rows as from a race's result (#83). **A handle resolves only
    through point 6's statement**, for a report and a block as for a read, but without D-16's test of the
    reader's membership (D-16.5). Every handle, live, dead or made
    up, gets the same answer, in the same time, and costs the same allowance; the app shows the same words.
    A report keeps what the moderators need and the reporter is not told. **A block made here is listed and
    exported by its own block handle and the name shown, and never by an athlete's id**: any list of blocks
    that answers ids leaves it out, as `GET /v1/blocks/handles` was made for. To block somebody who is no
    longer listed, a rider has the race's result for its 7 days.
12. **The scoping sweep** derives every query that takes an owner. These two are listed in it by name as
    the only ones that answer another rider's row, with the reason, and a third turns it red. The id sweep
    (`apps/instance/src/by-id-sweep.test.ts`) probes the row's id and the handle as another rider's.

**Considered.** *(a)* One switch for both: rejected, since a rider who wants a diary would publish it. *(b)*
Copy the finish order into each rider's row: rejected, since it would outlive the other rider's choice.
*(c)* Show places: rejected, point 5. *(d)* Let a rider look without sharing: Q18; it would let somebody
read others' times while hiding their own.

### D-15 — How it looks

Every event, always-on ride and result carries its **course's own outline and one lap's hills**, drawn by
the app from the course files it ships, on one scale for all courses so that a flat one looks flat. The
hills take the ride screen's grade colours, and the same facts stand beside them in words: climb a lap and
the steepest part. A ride and a race differ by a mark with a word, never by colour alone. No photograph,
download, font or library is added. The course files are drawn from OpenStreetMap, so **every page that
draws one, and *Home* while its card is there, carries the app's own credit**, *© OpenStreetMap
contributors*, as text a rider can read.

The waiting area is the course's own start line, live, from further back than the riding view: the whole
start gate and the riders beside you are in the picture, and the countdown stands under them. It keeps the
weather and light the rider chose. The drawings are decoration and hidden from a screen reader.

### D-16 — Room for a paid membership

On 2026-12-30 the maintainer decided that on the **project's own hosted instance** group rides, races,
results and comparing will need a paid membership once the beta test ends, and that everybody in the beta
pays nothing. [ADR 0129](https://github.com/openzigs/onyourleft/pull/5118) (Proposed) designs that. **This
ADR designs no payment.** It fixes what must hold here, whatever 0129 decides:

1. **One test, in one place, held by the instance.** One function answers *may this rider take part*, from
   the instance's own record and clock and never from what an app says. *Join*, *I'm in*, planning and the
   `me` side of D-14's reads all ask it, and nothing else does: whether a result is written follows from the
   answer at *Join*. It comes after D-2.1 and before any event or code is looked at, so a refusal is about
   the caller alone and says nothing of any event. **One exception is left room for, if the maintainer approves
   guests (ADR 0129 Q3)**: at *Join* to a private room or a planned ride, by its code, the same function may
   answer *yes, as a guest*. It then has to look at the code first, after the
   account and the age statement are tested, so a wrong code gets the answer it gets today, the same for
   everybody, and only somebody who holds the right one can be told that there is no guest place. Two things
   follow:
   - **a place taken as a guest saves no *My results* row.** The answer at *Join* is therefore *member*,
     *guest* or *no*, and the row is written for the first alone;
   - **"no guest place left" and "the host has no membership" are one refusal**, the same byte for byte, so
     nobody learns that a host stopped paying. A guest who is already riding stays.
2. **It is an operator's setting, and "everybody" is its default.** A server somebody runs themselves is
   untouched, and nothing here needs a paid service (ADR 0036 D-7). The first part may ship with the function
   answering yes.
3. **A lapse never hides a rider's times and shows them again later.** Others would learn who stopped paying,
   and who came back. **The maintainer decided on 2026-12-30 that shared times stay as they are** when a
   membership ends; the rider can still stop sharing. Not taken: to clear them for good, as stopping does.
4. **A lapse takes no seat.** Membership is read at *Join* and at no other time in a ride, so it never takes
   a seat from somebody who is riding. **Coming back to the same ride (D-9.2) needs no new check within 10
   minutes** of the connection being lost or of leaving. After that, *Join* reads the membership again, as
   ADR 0129 D-4 has it; without a limit a rider could come back to an always-on ride for ever. *Join* also
   reads it again **when the last read is more than 24 hours old**, however short the time away, and **at
   any *Join* to a different ride**. Only a *Join* reads it, so none of this takes a seat or reaches the
   trainer. A rider refused then goes on riding alone, in the same gradient session, as in D-9.2. The result
   of a race begun before the lapse is written, and read, as if nothing had happened. No payment state has
   any path to a trainer.
5. **A rider's own results are never held back.** With no membership they can still read, export and delete
   them, turn either switch off, turn a name off, withdraw a consent, block, report and erase the account.
   **A report or a block by handle (D-14.11) does not ask for the reader's membership**: it uses D-14.6's
   statement without point 1's test, so somebody who saw a time before their membership ended can still act
   on it. The answer is the same as ever. A lapse deletes nothing.
6. **A lapse is not a suspension.** The two are separate states. What D-3.2, D-8.4 and D-14.4 do on a suspension
   does not happen on a lapse.
7. **The app has no price, plan or payment link, unless ADR 0129's Q1 changes that for iOS**, and *Join*
   starts no charge on any platform.
8. **Nothing about a payment is stored near results**: no payer's name or address becomes a display name, and
   no payment id is in the event, result or sharing tables, in another rider's export, or in a log.
9. **It replaces none of D-2.3**: the age statement, the week and the three rides stay for everybody.

**Left to ADR 0129 and the maintainer**: what an account with no membership sees of *Upcoming*, and whether a
friend in a private room or a planned ride needs one. ⚠️ If the list is open to accounts that cannot join,
D-3.1's sizes can be read by cheaper accounts than today, which is one more thing for that decision to weigh.

## Consequences

**What this gives.** A rider with an account opens the app and sees what is on. There is always something to
join. A race groups like with like. A rider keeps their own history if they want one, and may compare race
times with others who chose the same. By default there is less stored about racers than there is today.

**What it costs.** Several new tables, each with a migration; a protocol change for a ride's
countdown and for the pacer; new privacy text; and the first request *Home* makes. A small community
may see quiet races, and an event race shows less of each rider than a private one does. In a ride kept
together, the road no longer passes at exactly the speed on the screen. The operator has events to
write.

**Constraints on the build issues.** Each gets its own security review. Nothing in step 2 goes on at
the hosted instance before #3516 has figures. The hosted privacy text and terms change before each part
is turned on there. A migration takes the next number free on the day.

**What goes first.** Group rides an operator plans: a plain card on *Home* with the next two, the list, an
event's page, the waiting area and *Join*. **It leaves out** *I'm in* and how many are coming, repeating
rides, so an operator types each date, and any pacer, so nothing keeps riders near each other after the
start. The card is the same as the later one with fewer words on it. It adds the request *Home* makes
(D-2.6) and one small screen part to the first step.

**What comes second.** *My results*: a rider's own history, with the first switch alone. Nothing in it needs
a pacer or an event race. It starts with the group rides of the first part and with the private rides and
races that exist today, so it grows from then on; event races join it when there are any. Sharing and
comparing wait for event races, since those are all it covers.

**What finishing means.** Every build issue that draws a screen carries this line in its acceptance: *the
built screen matches the approved picture at tablet, phone and iPad size, and was looked at in the running
app at those sizes before merge.* A screen that draws a course also carries: *the map credit is on the
page.*

## What the maintainer decided

**The maintainer was asked eight decisions on 2026-12-30 and said yes to all eight as recommended** ([the
record](https://github.com/openzigs/onyourleft/issues/5111#issuecomment-8226969046)): Q6, Q9, Q13, Q15, Q16,
Q17 and Q18 below, and that shared times stay as they are when a membership ends (D-16.3). **The other
twelve answers were listed to them as chosen unless they objected, and they did not.** The last column is
what was not taken.

The cut-off for each category and the longest time of a race (D-5.3) were added after that answer. They are
this ADR's own choice.

| | Question | Decided | Not taken |
|---|---|---|---|
| **Q1** | May the server list rides and races of its own, at set times, on courses that come with the app? | **Yes.** The rest depends on it | Only rides that riders plan |
| **Q2** | A switch of its own for events? | **Yes, off until you turn it on.** Riders' public rooms stay off | One switch for both |
| **Q3** | Who may join? | **Rides: any rider with an account who says they are 18 or over. Races: also an account a week old with three synced rides** | The stricter test for both |
| **Q4** | When does *Join* open? | **30 minutes before** | 15, 60 or 90 |
| **Q5** | Which pacer rides? | **Four paces, 1.5, 2.0, 2.5 and 3.0 W/kg, always on, with no start or end** | One-hour rides, one pace starting each quarter of an hour, with the time left shown |
| **Q6** | Keeping the group together? | **Yes, on ordinary roads: the road passes up to a quarter faster or slower to hold the group** (D-7.10) | Drawn together only, on the one flat course; or leave it out |
| **Q7** | The categories? | **Under 2, 2 to 3, 3 to 4, 4 and over** | Other numbers |
| **Q8** | Hide watts per kilogram from other riders in these races? | **Yes.** They are strangers, and it gives a weight away | Show it, with today's warning |
| **Q9** | How long is a race's finish order kept? | **7 days, for every race, private ones too.** A rider who turned on *Keep my results* keeps their own line from both. After that a rider sees only those who chose to share (D-14) | 7 days for events only; or as today, until an account is erased |
| **Q10** | Turning *Keep my results* off? | **Deletes them at once, after asking** | Stops adding and keeps the old |
| **Q11** | How many rides may a rider plan? | **3 at a time, private, by code** | More; or none yet |
| **Q12** | Reminders when the app is shut? | **None for now.** They need a company's notification service | Design them later |
| **Q13** | The words in D-13? | **Approved as written**, but for the two sentences D-13 marks as not approved yet | Changes |
| **Q14** | Where does the card stand on *Home*? | **Below the week, and first on the page while *Join* is open for a ride you are in** | Always first; or always below the week |
| **Q15** | Are names shown in these races? | **Only for a rider whose name is on for that race: off at first, and on at the start for a rider who shares race times (Q17).** Anybody may turn it off at any moment. That being unnamed is ordinary is what keeps a block from giving a rider away | Off for everybody each time, so that comparing needs a third choice at every race; or on for everybody, which makes an unnamed rider stand out |
| **Q16** | Ship in parts, and in which order? | **First: planned group rides, a plain *Home* card, the list and *Join*.** No *I'm in*, no numbers, no repeating rides, no pacer. **Second: a rider's own history** | Wait for the whole of step 1; or own history after the pacer rides |
| **Q17** | A second switch, *Share my race times*? | **Yes, apart from *Keep my results* and off until the rider turns it on.** It covers planned races finished from then on, and not private ones at first | One switch for both, or no sharing |
| **Q18** | Must a rider share their own times to see others'? | **Yes. Nobody reads others' times while hiding their own.** The maintainer's words asked only that the *other* rider opts in; this adds the reader | Any rider who rode the race may look |
| **Q19** | How much is compared at first? | **The riders of a planned race you rode, from every category, and one rider against you over the planned races you both rode. Names, days and times only** | Private races too; or also the best times on a course by riders you never met |

## What would make this ADR wrong

- #3516 finds the small server cannot hold four pacer rooms beside its private rooms.
- Riders find a road that passes faster or slower than their own speed feels false, or a trainer's rider
  finds the hills arriving oddly. Then D-7's drawing-only choice, or none, is the answer.
- Nobody turns their name on or shares a time, and races feel empty.
- Nearly everybody shares, and a rider with no name stands out again. Then a name starts off for everybody
  (Q15).
- With W/kg hidden, races lose the check riders keep on each other, and cheating is common.
- Riders do not come, and the timetable is a row of empty rides.
