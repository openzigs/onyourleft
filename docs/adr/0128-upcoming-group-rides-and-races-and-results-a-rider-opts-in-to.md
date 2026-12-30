# ADR 0128: Upcoming group rides and races for members, pacer rides that always run, and results a rider opts in to

- **Status**: **Proposed**, 2026-12-30. Nothing is built by this ADR, and no build issue is opened
  until it is accepted. A security review of the design comes before that
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**, for the five-step order and the results opt-in recorded in
  [#5111](https://github.com/openzigs/onyourleft/issues/5111), and for every question in *What the
  maintainer has not decided*. Everything else is the author's proposal
- **Issue**: [#5111](https://github.com/openzigs/onyourleft/issues/5111), under
  [#16](https://github.com/openzigs/onyourleft/issues/16); the screens began in
  [#5109](https://github.com/openzigs/onyourleft/issues/5109)
- **Number**: **0128**. 0127 is claimed by [#5106](https://github.com/openzigs/onyourleft/issues/5106)
- **Supersedes in part, once accepted** (each then gains one dated `## Amendments` pointer,
  [ADR 0013](0013-adr-amendments.md); none is edited by this proposal):
  - [ADR 0028](0028-racing-fairness.md) **D-7.1**, for a timetable alone: an instance may list a ride
    of its own. Q5's deferral of categories ends, and D-4 is taken up
  - [ADR 0051](0051-live-race-standings.md) **D-1**, for an event race alone: no live W/kg (D-6.5)
  - [ADR 0104](0104-bots-and-a-group-line-in-a-ride-room.md) **D-1.6**, *"No lone bot pacer in a
    room"*, for a pacer ride alone
  - [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) **D-9**'s row on ADR 0028
    D-6.4, for events alone: riders there may meet in an event's room, not in a rider-made public one
- **Relates to**: [ADR 0009](0009-clean-room-posture.md),
  [ADR 0036](0036-a-self-hostable-instance-server-now.md),
  [ADR 0037](0037-instance-runtime-hosting-and-transport.md),
  [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md),
  [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md),
  [ADR 0100](0100-a-saved-route-ride-names-the-street-it-is-on.md),
  [ADR 0101](0101-the-ai-group-ride.md),
  [ADR 0115](0115-every-built-in-course-may-be-a-rooms-course.md)

## Context

A rider can make a room and share its code, or, where the operator allows it, list it as a public
room. Nothing tells a member what is happening tonight. #5111 asks for that, in an approved order:
*Upcoming*; pacer rides that always run; planned races with categories and results; rides members
plan; and later clubs, teams and a staggered start. A rider may also turn on keeping their own
results.

### What the code does today

Line numbers are at `8b5335e63`.

| Fact | Where | What it means here |
|---|---|---|
| A room is made by a rider; the instance *"never makes, picks or schedules a room of its own"* | `apps/instance/src/rooms/rooms.ts:62` | An event is a new kind of thing |
| A public room starts at most 12 hours ahead, and an unridden room is swept 24 hours after it was made | `rooms.ts:261`, `:251`, `:1070` | The limit exists so a room outlives its listed start |
| `startsAt` orders a list. No clock starts a race: its creator does, or any seated rider in an operator's room | `apps/instance/src/room/room-plan.ts:41` | An event race needs a third starter |
| A sweep ends a room whose creator is gone, or whose race a restart interrupted | `rooms.ts:1070` to `:1089` | An event's room must not depend on a rider's account |
| A race takes nobody once it runs. A group ride takes riders at any time, at distance 0 | `apps/instance/src/room/core/room.ts:571`, `:602` | A late rider in a pacer ride would start far behind |
| No bot pacer can be in a room | `room.ts:39` | [#3434](https://github.com/openzigs/onyourleft/issues/3434) comes first |
| **Every** race rider's result is stored, with no opt-in and no end date, until the account is erased | `apps/instance/src/store/sql-store.ts:7565`, `:9472` | A history already grows that nobody asked for (D-5.6) |
| A finished race's result is readable by the riders with a result in it, and by nobody else | `rooms.ts:1000` | Reused, with an end date |
| A `GET` route is open to an unconfirmed account unless it says otherwise | `apps/instance/src/handler.ts:457` to `:472` | Every event route must say so |
| Public rooms are off on the hosted instance | `apps/instance/deploy/vps/compose.yaml:101` | Events get their own switch |

## Decision

### D-1 — An event is a row, and a room is made from it

1. **An event is a row on the instance**, not a room: a random id, a name, a kind (`ride` or `race`),
   a built-in course by id with its length and climb, a number of laps or minutes, the start as a UTC
   instant, a state (`planned`, `moved`, `cancelled`, `over`), whether it keeps the group together,
   and for a race its categories. It names no athlete.
2. **Its course is one the app ships**, named by id as ADR 0115 has it. The instance is sent no
   geometry and serves none, so an event exposes no road of any rider's, and the kept street names of
   ADR 0100 stay on the device.
3. **The room is made at the first *Join***, no earlier than 30 minutes before the start (Q4), by the
   existing room code: same sockets, same tick, same physics, same moderation. There is one room per
   event, held by a unique key, so two riders pressing at once meet. A full room says so.
4. **The 12-hour limit stays for rooms riders list themselves** and does not apply to an event, which
   may be planned up to 8 weeks ahead. The reason for the limit is met another way: the event waits
   as a row, and its room is never more than 30 minutes older than its start.
5. **The room's clock starts it.** `RaceStarter` gains `'at-its-time'`. No rider can start, hold or
   delay an event. The room sends the time left as a duration, as `countdownTo` does (`room.ts:534`).
6. **An event's room has no creator.** The sweep's *"creator gone"* rule does not read it; the
   unridden and interrupted rules still do.
7. **Operators make events first**, from the operator command. Riders come at step 4 (D-8).

**Considered.** *(a)* Lengthen `startsAt` to weeks and list rooms: rejected, since a room holds a
route file, a creator and a sweep date, and a rider erasing their account would cancel everybody's
Tuesday. *(b)* Make every room in advance: rejected, for rows and files nobody may use. *(c)* The row
above, **chosen**.

### D-2 — Members only, and the instance is what enforces it

1. **A member is a signed-in rider whose account is active, confirmed and not suspended.** Everybody
   else gets the refusal every other route gives, before any event is read, so the answer says
   nothing about whether an event exists.
2. **Each route is `auth: 'session'`, `sealed: 'only'` and `whileUnconfirmed: 'held'`**, the last
   written on the `GET` routes too, since a `GET` that says nothing is open to an unconfirmed account.
   Each is added to `PHASE_TWO_SEALED_ROUTES` (`apps/instance/src/sealed/phase-two.ts:60`).
3. **Joining needs more than seeing.** A ride, which names nobody, needs the rider's statement that
   they are 18 or over. A race, which shows names, needs the whole public-room test
   (`moderation/eligibility.ts:71`): 18 or over, an account a week old and three synced rides (Q3).
4. **The instance offers events only where its operator turned them on**, by a new
   `OYL_INSTANCE_EVENTS`, off by default and apart from `OYL_INSTANCE_PUBLIC_ROOMS` (Q2).
5. **The app asks nothing on a device with no signed-in instance.** *Home* then draws no card, no gap
   and no invitation to sign up. Calls go through the one permitted instance module, so
   `no-network.test.ts:373` stays unmodified. ADR 0036 D-3 holds: (a) nothing that works today starts
   to need an instance; (b) and (c) the device keeps the ride itself; (d) no withheld data is sent.
6. **Opening *Home* now sends a request**, for a member. It tells the instance that this rider has the
   app open. It is asked once when *Home* opens, then at most every five minutes while it shows, and
   the instance does not store or log who read the list.

### D-3 — What a member sees, and what others see of them

1. **Who is coming is a count and never a list.** Below five it reads *A few riders are in*, so a
   count of one cannot be watched for one person. There is no route that returns names, to anybody,
   the event's planner included.
2. ***I'm in* is one row**: athlete, event, and for a race the category. It holds no seat and is a
   promise to nobody. It goes when the rider changes their mind, when the account is erased, and 24
   hours after the event ends. It is in the rider's export while it exists.
3. **Blocks hold in the room**: two riders with a block between them are not named to each other, as
   today (`room.ts`, `nameTo`). An event is not hidden because a blocked rider said they are in: the
   change in the list would say so. This differs from a public room, which is hidden
   (`rooms.ts:924`), and is deliberate.
4. **Who was in an event's room is deleted 7 days after it ends.** `room_member` keeps such rows for
   good today, which for a timetable would become a record of when somebody rides.
5. **Nothing is kept on the device.** With no connection the full list says it cannot be reached, and
   *Home* draws no card. An old list is never shown as today's.
6. **Where it stands.** On *Home* the card holds the next two, below the week, so the four modules a
   tablet's first screen must hold stay there (#2044). On a phone that is a long way down, so **while
   *Join* is open for something the rider is in, the card is first on the page** (Q14). The full list
   is a page under *Ride*, beside the rooms, with three filters: *Group rides*, *Races* and *Mine*.
   *My results* is a page under *History*.

### D-4 — Time

1. **One event is a UTC instant**, shown in the device's own time zone with the day in words.
2. **A repeating event keeps its planner's wall-clock time and zone**, and each date's instant is
   worked out from them. *Every Tuesday at 19:00* stays 19:00 through a clock change. A time the change
   skips moves to the first minute that exists; a time that happens twice is the first of the two. A
   test crosses both changes in one zone, reading as a rider in another.
3. **A wrong device clock changes no countdown and no start.** Every answer carries the instance's
   own time, and the app counts down the difference on a clock that only runs forward. The time of day
   shown may still look wrong beside a wrong clock.
4. **A moved or cancelled event** keeps its row and says so, on *Home* and on its own page, to a rider
   who said *I'm in*, until its old start has passed. *I'm in* is cleared by a move, because it was
   said about another time. The app sends no notification: a rider with the app shut is not told (Q12).
5. **A restart.** The event is a row and survives. Before the start, the next *Join* makes the room
   again. A race running when it stopped is over with no result, which is today's rule and today's
   words. If the instance is down at the start, a ride opens late, and a race not begun within 5
   minutes of its time is cancelled.

### D-5 — Results a rider opts in to

There are two different things, and they are kept apart.

| | **The race's result** | **My results** |
|---|---|---|
| What | The finish order of one race | One rider's own past events |
| Who asked | Nobody: it is the race | The rider, by a switch that is **off** until they turn it on |
| Who can read it | The riders who finished in that race | That rider alone |
| How long | **7 days**, then deleted (Q9) | Until the rider deletes it |
| Other riders in it | Yes, as in any race | **None** |

1. **The row.** *My results* is a new table holding only: a random id, the athlete, the event's name
   and kind, the date, the course's name and length, this rider's time and distance, and for a race
   their category, place and *how many finished*. **It holds no other rider's name, id, time or
   place, and neither the event's id nor the room's.** A finish count is a number of people and names
   nobody. A group ride's row has no place.
2. **It is written at the finish, and only if the switch is on then.** Turning it on later fetches
   nothing from the past.
3. **One rider's switch never touches another's data.** Turning it on copies one row, the rider's own.
   A race with one opted-in rider and forty who are not leaves one row after 7 days. The code that
   writes it is given that rider's figures alone, not the finish order, and a test asserts that every
   other rider's name, id and time is absent from every table after the seventh day.
4. **How it goes.** Turning the switch off deletes every row at once, after the app says so and asks.
   One row can be deleted alone. Deleting a ride deletes its row: by a foreign key on the synced
   ride, the `segment_effort` precedent, and for a ride never synced by a delete the app sends, kept in
   its queue until it is heard. Erasing the account deletes them all (`eraseAthlete` finds the table
   through its key to `athlete`).
5. **A backup** made earlier still holds a deleted row until that backup is deleted, within the 30 days
   the privacy policy states. A backup put back would bring back rows and a switch the rider has since
   turned off, and the instance cannot know it. So the app remembers that the rider turned it off and
   says so again when it next finds the switch on. The build issue tests a restore.
6. **The race's result gets an end date.** Today it has none, and with a timetable that would be a
   history of every racer, kept without asking. Seven days leaves time to read it and to report a row.
   The recommendation is one rule for **every** race, private ones included (Q9).
7. **Nobody else can see *My results*.** There is no public page, no link, no switch to share. A later
   ADR would have to add one.
8. **The export** gains these rows and the switch. Its line *"Other riders’ results in the rooms you
   rode in: they are theirs"* (`apps/instance/src/sync/sync.ts:428`) stays true.
9. **What an operator could still do.** Somebody with the database can match two opted-in riders' rows
   by event name and date. No route does it, and the app says who can read what. This is the limit of a
   store the operator runs.
10. On the hosted instance the row is health data under ADR 0105 D-4.5: it is written only while that
    consent stands, and the published page gains it before the switch is offered.

### D-6 — Categories

1. **Four bands of watts per kilogram, named by their own numbers**, as ADR 0028 D-4 has it: *Under
   2*, *2 to 3*, *3 to 4*, *4 and over*. They are whole numbers and nobody's table (Q7).
2. **The number is the rider's best 20 minutes of average power in the last 90 days, divided by the
   weight in their settings. The device works it out.** It sends the chosen band alone. With no such
   ride the rider chooses, and the page says that is what happened.
3. **A rider may enter a harder band, never an easier one.** The app offers no easier one; the instance
   cannot, because it is deliberately not told the number.
4. **What is kept and shown.** The band is on *I'm in*, in the race's result for 7 days, and in the
   rider's own row. Other riders see it beside the name.
5. **Weight is never shown, and an event race stops it being worked out so easily.** A race today
   sends live W/kg, from which others can estimate a weight, and says so
   (`apps/web/src/rooms/RoomPanel.tsx:359`). That was decided for people who share a code. **In an
   event race no W/kg is sent, live or in the result**: the list has place, name, band and time gap
   (Q8). Heart rate is never sent to a room at all. ⚠️ The limit, plainly: a rider's speed up a hill
   and on the flat still allows a rough estimate, and a band narrows it. Speed cannot be hidden in a
   race.
6. **A false weight.** Too heavy puts a rider in an easier band and makes them slower uphill, which is
   most of its own penalty. Too light makes them faster uphill and moves them to a harder band. The
   room's existing ceilings flag what no person can do. After a race, a rider whose average over 20
   minutes or more was above their band's top is marked *Rode above this category*: a mark, never a
   removal (ADR 0028 D-2). A careful cheat inside the ceilings is not caught, and there are no prizes.
7. **One room, one start, an order in each band.** Splitting a small field into four rooms would leave
   riders alone.

### D-7 — Pacer rides that always run

1. **Four paces, a new hour-long ride at each on every hour** (Q5): 1.5, 2.0, 2.5 and 3.0 W/kg, on
   gentle built-in circuits. A rider may join at any minute.
2. **An empty one costs nothing, because it does not exist.** The timetable is a rule, not rows. The
   pacer's place is worked out from the time, the pace and the course alone. The first *Join* makes the
   room; it closes 60 seconds after the last rider leaves (`room/core/settings.ts:46`). Coming back
   later finds the pacer where it would have been.
3. **A rider joins beside the pacer**, not at the start line. That is a new starting place in the room
   core. Distance ridden still counts from nought. D-9.4 has what that means for the trainer.
4. **The pacer is a machine and is called one**, on the list and on the road. It has no person's name,
   is not in a count, and is never recorded as a ride (ADR 0007 D4).
5. **What it costs.** Measured for this ADR, the room core alone for an hour of ride, on a fast
   desktop core and with no sockets: **0.11 s of processor time with one rider, 0.6 s with eight, 1.4
   s with twenty, 3.6 s with fifty.** With sockets, one 50-rider room took 59.65 s, or 1.66 % of such
   a core, and its room process held 122 to 175 MiB
   ([spike 0037](../spikes/0037-one-50-rider-race-room-on-the-self-hosted-instance.md)). Room
   processes are one per core and not one per room, so four more rooms add no process. Compression is
   off, and 50 riders for an hour send 333 MB.
6. ⚠️ **None of that was measured on the small server the hosted instance uses**, and the pacer's own
   arithmetic is not in it. [#3516](https://github.com/openzigs/onyourleft/issues/3516) is that
   measurement, and it blocks turning pacer rides on there.
7. **The ceiling.** At most 4 pacer rooms run at once. They count towards the instance's existing
   limits of 30 rooms and 150 riders (`apps/instance/deploy/vps/compose.yaml:111`, `:112`), so they
   cannot crowd out private rooms without limit. At the limit *Join* says it is full.

**Keeping the group together**

8. **An option an event has or does not have, set when it is made and shown before joining.** Never
   for a race.
9. **What is drawn is moved; what is ridden is not.** Each rider has two distances, as in ADR 0060
   D-3: the distance their own legs earned, and the place they are **drawn**, beside the group. The
   difference is one new number in the room's frame that the drawing reads and nothing else does.
   Speed, distance and the saved ride are the rider's own, and the screen says so.
10. **Only on a nearly flat course**, where no 100 m is steeper than 2.5 %. Drawn and ridden places
    can be far apart, so on a hill the rider would see one slope and feel another. Of the four
    built-in circuits, one passes today (Bellwether Loop, 2.2 %, worked out from its file for this
    ADR).
11. **It ends by time**, so everybody finishes together.

**Considered for keeping together.** *(a)* The pacer waits, as the solo group ride does: honest, but
the slowest rider sets everybody's pace, and one person can stop a public ride by not pedalling.
*(b)* The road's slope is read where the group is: **rejected**, because it would send the trainer
something new. *(c)* Draw together, on flat courses: **chosen** (Q6).

### D-8 — Rides members plan

1. **Private first.** A planned ride has a code, as a private room does: the same 75 bits, stored as a
   hash, the same limits on guessing. It shows under *Mine* to its planner and to riders who entered
   the code, and to nobody else. Its name is seen by those riders only.
2. **At most 3 planned at a time, and 3 made in a day** (Q11).
3. **Listing a member's ride for everybody** is not in this step. It would need a person to approve
   each name, and gets its own issue and decision.
4. If the planner erases their account or is suspended, their planned rides are cancelled.

Clubs, teams and a staggered-start race are **named only**. Nothing here designs them. A team result
across two places also meets ADR 0028 D-7.6.

### D-9 — Trainer safety

A trainer applies force to a person who is pedalling. **Nothing in this ADR sends a trainer anything
it is not sent today.**

1. **One thing drives it: the slope of the road at the rider's own ridden place** (`GameView.tsx:6756`
   samples `simulation.state.ride.distance`), through the one bounded path in `gradient.ts`, at the
   existing step and rate limits.
2. **No event, timetable, category, count, pacer or result has a path to it.** No message gains a
   field for a slope, a resistance or a power target. No pacer sets one.
3. **Keeping together cannot reach it.** The drawn place is a separate field. It is never added to the
   ridden place, never fed to the room's correction (which *does* move the place the slope is read
   at: `apps/web/src/net/correction.ts:40`), and never returned by the function the slope is sampled
   from. A build that broke this would fail the first new gate below.
4. **Joining beside a pacer** makes the first slope that of the road there, not of the start line. It
   is reached as any ride's first slope is, walked up from flat at 2 % a second, on courses whose
   slopes are gentle by D-7.1.
5. **The waiting area** changes nothing: the rider is held on the line and the trainer has the line's
   slope, as in a race's lobby today. The start is the room's first frame and sends no jump.
6. **An event ending, being cancelled, or losing its connection** uses the existing end-of-room path
   and its gate.
7. **Gates.** Every existing `*cannot-reach-trainer*` test stays green **unmodified**. New cases beside
   them: *(i)* the drawn offset swung between −5 km and +5 km changes no byte written; *(ii)* the
   pacer's place and pace changed at random change no byte written; *(iii)* a join at the steepest
   place on the course never steps faster than an ordinary start; *(iv)* a cancel and a restart
   mid-ride write what the room-end gate allows. Each is shown to fail with the offset or the pacer
   wired in.

### D-10 — Attacks, and the answer to each

| Attack | Answer |
|---|---|
| A member makes many events | They cannot until step 4; then 3 planned, 3 a day, and the existing limit on making rooms (`rooms.ts:243`) |
| An offensive name | Operators write the first names. A member's is seen only by riders with the code, is bounded and cleaned as a display name is, and can be reported and hidden (#83) |
| Joining a private ride | A 75-bit code, compared by hash, 10 joins in 15 minutes for each account. A wrong code and a cancelled ride give the same answer |
| Reading who is in | No route returns it. The count is vague below five. A guess at an event id tells nothing |
| Learning when somebody is at home | No list of who is coming; blocked riders are not named; membership goes in 7 days, results are the rider's own. ⚠️ Riders **in** a race see the names of the others in it while it runs. Somebody who always races on Tuesdays can be learned by racing them. The race page says names are shown |
| Making a throwaway account to disturb a race | D-2.3's week and three rides; an operator removes a rider from the room |
| Reading another member's results by id | Every query filters on the owning athlete, and the table joins the derived scoping sweep |
| Flooding *Join* at the start | One room per event by a unique key; the limits on tickets and sockets stand; past the ceiling riders are told it is full |
| A hostile instance | The app treats each answer as untrusted: bounded lengths, known course ids only, no link or markup in a name. It can already place riders in a room, and D-9 is why it cannot reach a trainer |

### D-11 — Earlier decisions, one by one

| ADR | What happens to it |
|---|---|
| **0028** D-1, D-2, D-3 | Stand. One physics, the room decides, weight is declared and never shown |
| **0028** D-4 and Q5 | Taken up. Q5 said no categories in the first cut; this is the second |
| **0028** D-5 | Drafting stays as the later decisions left it, set per event |
| **0028** D-6 | Stands. D-6.4's conditions, moderation and an identity that costs something, are met by D-2.3 for races, and in the lighter form of Q3 for rides |
| **0028** D-7.1 | **Superseded in part.** An instance may list rides at set times, on courses the app already holds. Kept: no exercise class, no course content served |
| **0028** D-7.2 | Stands. A pacer sets a pace and instructs nobody |
| **0028** D-7.3 to D-7.6 | Stand. No recorded rider is raced; a band is not a leaderboard of power zones; no teams |
| **0037** D-1 to D-9 | Stand, all of them: Node, the two adapters, WebSocket, 2 Hz in and 1 Hz out, one writer to the database, migrations with a tested `down`, the process model |
| **0047** | Stands. Event and result routes are sealed only. Room sockets stay as D-7 has them, carrying no position on the earth |
| **0051** D-1 | **Superseded in part**: an event race sends no W/kg. Kept for a race joined by a code |
| **0051** D-3 | Stands: a group ride has no list |
| **0101** D-4.5, **0104** D-4.2 | Their physics stands: nobody's ride is tethered. A keep-together ride moves the drawing only |
| **0104** D-1.6 | **Superseded in part**, for a pacer ride |
| **0105** D-9 | **Superseded in part**: events are allowed on the hosted instance once its terms and privacy text say so. Rider-made public rooms stay off |
| **0036** D-3 | Stands, all four parts (D-2.5) |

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

Every new sentence, for approval. `{…}` is filled in.

**Upcoming, on *Home* and the full list**

- *Upcoming* · *See all* · *Group rides* · *Races* · *Mine*
- *Group rides and races on your server.* (the line under the title)
- *Tonight, {time}* · *Tomorrow, {time}* · *{Day}, {time}* · *Starts in {n} min* · *Every hour* ·
  *Join at any time.*
- *A few riders are in* · *{n} riders are in* · *You’re in*
- *A pacer leads this ride. It is not a person.* · *Keeps the group together* · *{pace} W/kg*
- *Nothing is planned yet.* · *No races are planned yet.* · *You have not said you are in for
  anything.*
- *Your server could not be reached, so this list cannot be shown.*

**An event**

- *I’m in* · *I can’t make it* · *Join* · *Join opens {time}* · *Remove*
- *Time* · *Distance* · *Course* · *Laps* · *Pace* · *{distance} a lap*
- *Only the number of riders who are in is shown, never who.*
- *You are drawn with the group, however fast you ride. Your speed, distance and saved ride are your
  own.*
- *Your category* · *Under 2 W/kg* · *2 to 3 W/kg* · *3 to 4 W/kg* · *4 W/kg and over*
- *Worked out on this device from your best 20 minutes in the last 90 days. You can choose a harder
  one.*
- *You have no ride of 20 minutes or more in the last 90 days, so choose for yourself.*
- *In this race the others see your name, your category and how far apart you are. Your weight, watts
  and heart rate are not shown. From how fast you ride, somebody could still guess roughly what you
  weigh.*
- *This has moved to {day}, {time}. Say you’re in again if that suits you.* · *This has been
  cancelled.*
- *This ride is full.* · *This ride has ended.*
- *To join, confirm that you are 18 or over.* · *Races open to you after a week and three synced
  rides.*

**The waiting area**

- *You’re in the waiting area* · *Starts in* · *{n} riders here*
- *Pedal to warm up. You stay on the start line until it begins.*
- *It starts by itself. Nobody has to press anything.* · *Leave*

**My results**

- *My results* · *Your own group rides and races.* · *Keep my results*
- *Off. When this is on, your server keeps your own time and place from group rides and races you
  finish from then on.*
- *On. Your server keeps your own time and place from group rides and races you finish.*
- *Only you can see these. Nobody else who rode is named here.*
- *{place} of {n}* · *Group ride* · *Delete this result*
- *Turn this off and delete your results? {n} results will be deleted from your server. Your rides on
  this device stay.* · *Turn off and delete* · *Keep them*
- *Backups made before now keep them for up to 30 days.*
- *No results yet. They appear here after your next group ride or race.*
- *Rode above this category* (on a race’s result)

## Consequences

**What this gives.** A member opens the app and sees what is on. There is always something to join. A
race groups like with like. A rider keeps their own history if they want one, and by default there is
less stored about racers than there is today.

**What it costs.** Several new tables, each with a migration, a protocol change for the pacer
and the drawn place, new privacy text, and the first request *Home* makes. A small community may see
quiet races. Keeping together works on one circuit at first. An event race shows less about each rider
than a private one does. The operator has events to write.

**Constraints on the build issues.** Each gets its own security review. Nothing in step 2 goes on at
the hosted instance before #3516 has figures. The hosted privacy text and terms change before events
are turned on there. A migration takes the next number free on the day.

## What the maintainer has not decided

The recommendation is first in each.

| | Question | Recommended | Instead |
|---|---|---|---|
| **Q1** | May the server list rides and races of its own, at set times? | **Yes.** The rest depends on it | Members' rides only |
| **Q2** | A switch of its own for events? | **Yes, off until you turn it on.** Riders' public rooms stay off | One switch for both |
| **Q3** | Who may join? | **Rides: any member who says they are 18 or over. Races: also an account a week old with three synced rides**, because races show names | The stricter test for both |
| **Q4** | When does *Join* open? | **30 minutes before** | 15, 60 or 90 |
| **Q5** | Which pacer rides? | **Four paces, 1.5, 2.0, 2.5 and 3.0 W/kg, each starting every hour for an hour** | Fewer paces, or every half hour |
| **Q6** | Keeping the group together? | **Yes, drawn together on flat courses only** | The pacer waits; or leave it out |
| **Q7** | The categories? | **Under 2, 2 to 3, 3 to 4, 4 and over** | Other numbers |
| **Q8** | Hide watts per kilogram from other riders in these races? | **Yes.** They are strangers, and it gives a weight away | Show it, with today's warning |
| **Q9** | How long is a race's finish order kept? | **7 days, for every race, private ones too** | 7 days for events only; or as today, until an account is erased |
| **Q10** | Turning *Keep my results* off? | **Deletes them at once, after asking** | Stops adding and keeps the old |
| **Q11** | How many rides may a member plan? | **3 at a time, private, by code** | More; or none yet |
| **Q12** | Reminders when the app is shut? | **None for now.** They need a company's notification service | Design them later |
| **Q13** | The words in D-13? | **Approve as written** | Changes |
| **Q14** | Where does the card stand on *Home*? | **Below the week, and first on the page while *Join* is open for a ride you are in** | Always first; or always below the week |

## What would make this ADR wrong

- #3516 finds the small server cannot hold four pacer rooms beside its private rooms.
- Riders find that being drawn with the group while their legs did less feels false.
- With W/kg hidden, races lose the check riders keep on each other, and cheating is common.
- Members do not come, and the timetable is a row of empty rides.
