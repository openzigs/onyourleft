# ADR 0115: Every built-in course may be a room's course, named by its id and never sent

- **Status**: **Accepted, 2026-12-20**, by the owner, on their ruling of 2026-12-20 recorded on
  [#4590](https://github.com/openzigs/onyourleft/issues/4590) and their acceptance of the same day
  on that issue's pull request. **D-1 is the owner's ruling.** D-2 to D-8 are the author's
  engineering, written to carry that ruling out, and D-9 records the three questions put to the
  owner and their answers, each the recommendation. The code in #4590's pull request follows them
- **Date**: 2026-12-20
- **Deciders**: **the owner**, for D-1, D-9's answers and the acceptance. **The author** wrote the wording, the rules of D-2 to D-8
  and every reading marked *author's reading*
- **Issue**: [#4590](https://github.com/openzigs/onyourleft/issues/4590)
- **Number**: **0115**. On 2026-12-20, `main` holds ADRs up to 0114, and the three numbering
  records (`docs/agents/conventions.md` §7, `docs/agents/adr-numbering.md` and
  `docs/architecture.md`) give 0115 as the next free number. **0111 is claimed** by the open pull
  request [#4323](https://github.com/openzigs/onyourleft/pull/4323). No open issue or pull request
  names 0115
- **Supersedes, in part**, each for the one clause named and nothing else:
  - [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) **D-11.3** (*"solo
    bot races only, never a room's course"*) and the same words in **D-14 Q6**'s answer. D-11.2's
    reading of a bundled circuit in a room is **kept as written**, as a note of risk: see D-7
  - [ADR 0064](0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md) **D-8.1**, only
    its sentence that a built-in circuit *"is never a room's course (ADR 0060 D-11.3), never in a
    room's course list"* and the test that sentence asks for
  - [ADR 0112](0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md) **D-8.1**,
    only its sentence that a preset *"is never a room's course and never in a room's course list"*
  - [ADR 0065](0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md) **D-8.1**, only its
    words that a level is *"never a room's course and never in a room's course list"*. That a level
    is ridden as a Delivery round and as nothing else is kept: see D-6
  - [ADR 0028](0028-racing-fairness.md) **D-7.1**, only its sentence *"A race's course is a route a
    rider imported or saved"*, which now reads: or a course the app ships. **"No exercise class, and
    no course content served from an instance" is kept whole**: see D-3
  - [ADR 0104](0104-bots-and-a-group-line-in-a-ride-room.md) **D-7 row 4**, only its statement of
    fact that in a room *"the course is still the rider's own route"*, which is no longer always
    true. That row is a note of risk and stays one

  Each of the six gains one dated `## Amendments` entry pointing here, in this pull request
  (ADR 0013)
- **Rests on, unchanged**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3's four
  invariants and D-7; [ADR 0028](0028-racing-fairness.md) D-1, D-2 and D-7.2 to D-7.7;
  [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md) D-3.4;
  [ADR 0059](0059-delivery-a-parcel-round-game-mode.md) DL9;
  [ADR 0064](0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md) D-5, D-6, D-8.2 and
  D-9.2; [ADR 0112](0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md) D-5,
  D-6 and D-8.3; [ADR 0004](0004-privacy-and-location.md); [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md)
  D-7. **Trainer control is unchanged**: nothing here is read by anything that commands a trainer

## Context

### The ruling

The app ships three kinds of course in its own bundle: the lap circuits (ADR 0064), the preset
routes on famous US roads and their trainer segments (ADR 0112), and the Delivery levels (ADR 0065).
Each of those ADRs said the course was for a solo ride only and could never be a room's course. A
rider who opened *Ride with others* was offered only the routes they had saved themselves, and a
rider with none was told to save one first.

On 2026-12-20 the owner asked why a ride on a famous road could not be ridden with a group, and
ruled:

> Change that rule. They should allow group rides. All courses should allow group rides.

### What a room does with a course today

A room is held on the rider's instance. The rider who makes it sends the route as GPX, with no name
and no times, and the instance relays that text to each rider who joins, by the SHA-256 of its
bytes (the room's `routeRef`). Every rider rides the road read back from that one text. The maker's
app also sends the course's length and its grade steps, which are what the instance re-simulates
every rider on (ADR 0028 D-2).

Relaying a rider's own route is not serving course content: it is the maker's own data, sent to the
people they invited, and deleted when the room is over. A built-in course is different. It is the
project's file, built from OpenStreetMap under ODbL 1.0, and ADR 0064 D-8.2 and ADR 0112 D-8.3 say
it is never synced to an instance, so that no instance holds a copy of the database. An instance
that relayed a built-in course's GPX would hold one and hand it out.

It would also be pointless. Every rider's app already has the course.

## Decision

### D-1 — Every built-in course may be a room's course (the owner's ruling)

A course the app ships may be the course of a room, on the same terms as a route the rider
imported or saved: a group ride, a race, or, on a course that is a loop, a lap race; shared by its
code or, where the instance offers public rooms, listed. This covers the built-in lap circuits, the
preset routes and each preset's trainer segments. For the Delivery levels see D-6.

The solo choosers are not changed by this ADR. Where and how a built-in course is offered for a
ride alone is still ADR 0064 D-8.1's and ADR 0112 D-8.1's.

### D-2 — A room names a built-in course by its stable id

1. **The id is the route id the store already reserves for the course**: `circuit:<id>`,
   `preset:<id>`, `preset:<id>/<segment>` or `level:<id>` (`@onyourleft/store`). No saved route's
   id can be in one of those namespaces, so an id says by itself whether a room's course is built
   in.
2. **The grammar is in `@onyourleft/protocol`** (`isBuiltInCourseId`), the one package the client
   and the instance may both import. Each part is a lower-case letter followed by 1 to 31
   lower-case letters, digits or hyphens, which is what every shipped file's own format already
   requires of its id. Nothing else is an id: not another namespace, upper case, a path, white
   space, a control character or a longer string.
3. **An id is stable for the life of the course.** A shipped course's id is never given to a
   different road. Changing a course's line under the same id is allowed and is what D-5.3 handles.

### D-3 — What the instance is sent, what it stores and what it serves

1. **Making a room on a built-in course sends**: the kind of room, the riding position, drafting,
   whether the course is a loop, **the course's id** (`course`), **the SHA-256 the maker's app
   computed for the road it rides** (`routeSha256`, see D-4), and the course's length and grade
   steps, which every room is re-simulated on. It sends **no GPX**: no coordinate, no name and no
   height of the course leaves the device.
2. **The instance stores** the id beside the room (`private_room.built_in_course`, migration 0068)
   and the digest and the course arithmetic where it stores them for every room. It writes **no
   file** to its blob store for such a room.
3. **The instance serves** the id and the digest to the room's members, on the route it serves a
   rider's GPX on (`GET /v1/rooms/{roomId}/route` answers `{ sha256, course }`). It serves nothing
   else about the course.
4. **ADR 0028 D-7.1 is kept: no course content is served from an instance.** An id is not content.
   The instance holds no catalogue of courses, cannot tell whether an id names one, and never
   offers, features, orders or schedules a course. Which courses exist is decided by the app each
   rider installed. The public listing still shows a room's length and climb and nothing else, so
   it names no course either.
5. **The id and the digest are untrusted input.** The instance checks the id against D-2.2's
   grammar and the digest against 64 lower-case hex digits, and refuses anything else by naming the
   field. A room carries a route or names a course, never both.
6. **A room that names a course is answered from its row and never from the blob store.** Its
   digest is its maker's word. A maker who sent the digest of another room's route as their own is
   therefore handed no byte of that route. Nor does such a room keep that route on the instance:
   when the instance counts the open rooms a route's file is kept for, it counts only rooms that
   carry a route, so the file is deleted when its own rooms are over, as the app tells its rider
   it will be.
7. **The length and grade steps are not the course.** They are the numbers a room has always been
   sent, carry no position, and are what ADR 0028 D-2 needs. *Author's reading:* a length and a
   list of grades is not a substantial part of the database a course file is extracted from, so
   ADR 0064 D-8.2's *"no instance ever holds a circuit"* still holds in the sense it was written
   in. This is a reading, not a legal opinion.
8. **ADR 0036 D-3 is not engaged.** A room needs an instance today and still does; a rider with no
   instance loses nothing they had. No new module talks to an instance: the room requests go
   through the one instance module, and `apps/web/src/privacy/no-network.test.ts` is unchanged.

### D-4 — Every rider rides the same road, each from their own bundle

1. **The maker's app and each joiner's app load the course from their own bundle, by the id.**
   Joining a room on a built-in course fetches no course from anywhere.
2. **The digest is of the same text a rider's route is sent as.** The app writes the bundled course
   as GPX with the route writer it uses for a rider's own route, takes the SHA-256 of that text,
   and rides the road read back from it. The text is built to be digested and read back, and is
   never sent. So the room's `routeRef`, which the room's welcome already repeats and every client
   already checks, means the same thing for a built-in course as for any other.
3. **A joiner rides the course only if its digest is the room's.** The maker's road is read from
   the bundle by the id and not taken from the screen that asked, so the id a room names is always
   the road its maker rides.
4. **No privacy-zone check applies to a built-in course.** That check exists so that a rider's own
   road never leaves the device from inside a zone (ADR 0004). Here no road leaves the device, and
   the other riders already hold the course.
5. **A ride in a room on a built-in course carries the OpenStreetMap credit in every world**, as a
   ride on the course alone does (ADR 0064 D-5.3, ADR 0112 D-5.3): the road drawn is the course's
   line. The room's route list shows the credit and the way to the licence beside a built-in course
   that is chosen (ADR 0064 D-5.1).

### D-5 — When the two ends do not agree

Nothing here crashes or rides a wrong road. Each case is said in one sentence, and each sentence was
approved by the owner on 2026-12-20 (D-9 Q3).

1. **The joiner's bundle does not have the id** (an older app than the maker's, or an id that is
   not one). The room is not ridden, and the rider is told the room is on a course that comes with
   the app, that this version does not have it, and to update the app.
2. **The maker's bundle does not have the id.** Nothing is sent and the same sentence is shown.
   This can only happen when the bundle could not deliver the file.
3. **The joiner has the id but another version of the course**: the digest is not the room's. The
   room is not ridden, because the joiner's trainer would follow a road the room does not simulate.
   The rider is told the copies differ and to update the app. *Author's reading:* a change to the
   GPX writer changes every digest and lands here too, which is the safe side.
4. **The instance is older than this ADR.** It refuses a body carrying a field it does not read,
   naming the field. The app reads that as an instance too old to hold a room on a built-in course
   and says so, and the rider can still make a room on their own route.
5. **The joiner's app is older than this ADR.** It cannot be given a new sentence. It asks for the
   room's route, is answered an id and no GPX, and says the sentence it already has for a route
   that did not arrive as the room made it. It rides nothing and does not crash. The rider has been
   made a member of a room they cannot ride, which costs nobody anything.
6. **An instance that answers both a route and an id**, or an id that is not one, is not believed:
   the room is not ridden.

### D-6 — Delivery levels

ADR 0065 D-8.1's words that a level is *"never a room's course"* are superseded with the others,
and D-2's grammar and the instance take a `level:` id, so nothing in the format has to change
again. **No level is offered in a room by this ADR's code**, for a reason the ruling does not
reach: a level is ridden as a Delivery round and as nothing else (ADR 0065 D-8.1's other half), it
is not offered as a plain ride even to a rider alone, and a Delivery round in a room needs a
lateral position the room holds, which is a new physics version under ADR 0038 D-3.4 (ADR 0059
DL9). An app that is told a room is on a `level:` id says D-5.1's sentence. D-9 Q1 asked the owner
whether a level's road should be offered as a plain room course, and the answer is not yet.

### D-7 — The note of risk in ADR 0060 D-11.2 is kept, not answered

**This is not a freedom-to-operate opinion** (ADR 0007 D1), and no claim was read for this ADR. ADR
0060 D-11.2 recorded, from spike 0030 §5.1, that a bundled circuit in a solo bot race stays outside
the claim it read on two grounds, and that in a room it keeps only one of them, weakened, because a
menu of shipped circuits is a menu of things offered for selection. ADR 0104 D-7 row 4 says the
same of a room from the other side. The owner's ruling of 2026-12-20 decides that built-in courses
are offered in rooms. It does not say that reading was wrong, and this ADR does not say so either.

What the design keeps, each checkable in the code: no class of any kind; no video and no audio
served; no course content served from an instance (D-3.4); the instance offers, features and
schedules nothing; a room has no leader unless ADR 0104's line gives it one; and the course is
chosen by the rider who makes the room, from files in the app they installed.

D-9 Q2 asked whether this element goes to the counsel brief of
[#1234](https://github.com/openzigs/onyourleft/issues/1234), as ADR 0104 D-7 rows 3 and 4 did, and
the answer is yes.

### D-8 — What is built, and where

| Where | What |
|---|---|
| `packages/protocol` | `isBuiltInCourseId` and its bounds (D-2.2) |
| `apps/instance` | `course` and `routeSha256` on `POST /v1/rooms`, checked as D-3.5 says; migration 0068; `GET /v1/rooms/{roomId}/route` answering an id from the row alone (D-3.6) |
| `apps/web/src/rooms/built-in-course.ts` | A built-in course's road by its id, from the bundle, or nothing |
| `apps/web/src/rooms/share.ts`, `net/rooms-port.ts` | The digest of D-4.2; making and joining a room on a built-in course; D-5's refusals |
| `apps/web/src/rooms/RoomPanel.tsx`, `game/GameView.tsx` | The route list with the built-in courses after the rider's own, grouped as the solo chooser groups them; the credit of D-4.5 |

**A hosted or self-hosted instance must run this change before a rider can make such a room on
it** (D-5.4). An app that has it and an instance that does not still work together for every room
on a rider's own route.

### D-9 — Questions for the owner, and the owner's answers

The owner answered all three on 2026-12-20, each as recommended.

| # | Question | Recommendation | Decided in | The owner's answer, 2026-12-20 |
|---|---|---|---|---|
| **Q1** | Is a Delivery level's road offered as a plain course for a group ride or a race in a room, with no parcels? | **Not yet.** A level is not ridden as a plain course anywhere, alone or not, and its picker has an unlock order a room would step round. Offer levels in rooms when Delivery itself can be ridden in one. The format already takes a `level:` id, so a yes is a change to the app only | D-6 | **Not yet**, as recommended |
| **Q2** | Does *"a room's course chosen from the courses shipped in the app"* go to #1234's counsel brief? | **Yes**, beside ADR 0104 D-7 rows 3 and 4. It is the element ADR 0060 D-11.2 named | D-7 | **Yes.** It is on #1234 |
| **Q3** | Is the wording approved? The five new sentences are in the pull request's body: three refusals (D-5.1, D-5.3, D-5.4), the addition to the sentence that says what making a room sends, and the label *Your routes* | **Approve, or reword.** They are draft wording until then | D-5 | **Approved as written**, with the sentence `docs/odbl.md` gained in the same pull request about what an instance is sent and stores |

## Consequences

### What this enables

- A rider with no route of their own can make a room: the built-in courses are there to choose.
- Friends can ride a famous road or a circuit together without one of them finding and importing a
  file of it first.
- A room on a built-in course works for a route of any length, since nothing of the road is
  uploaded: the 900 KiB limit on a room's GPX does not apply.

### What this costs

- **Every rider in such a room needs a version of the app that has the course, and the same
  version of the course.** A rider who does not is told to update (D-5.1, D-5.3). A course whose
  line is revised splits old and new apps for that course until both update.
- **A rider on an app from before this ADR gets a sentence that does not name the cause** (D-5.5).
- The instance gains one column and two request fields to validate.
- The risk ADR 0060 D-11.2 recorded for a bundled circuit in a room is now taken (D-7).

## What would make this ADR wrong

Each of these needs a superseding ADR first.

- **The instance is given a course's geometry, name or heights**, or a catalogue of courses, or
  answers which courses exist. That is ADR 0028 D-7.1 and ADR 0064 D-8.2.
- **The instance offers, features, orders or schedules a course**, or the public listing names
  one.
- **A rider rides a built-in course in a room without its digest matching the room's.**
- **A built-in course's id is reused for a different road.**
- **Anything in a room on a built-in course reaches the trainer that a room on a rider's own route
  would not send.**
- **A level is offered in a room** before D-9 Q1 is answered yes.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-30** — **D-3.4 and D-7 are superseded in part by [ADR 0128](0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md)**
  ([#5111](https://github.com/openzigs/onyourleft/issues/5111)), **Accepted** by the maintainer on that date: an instance may schedule rides and races on
  built-in courses, and holds the id, length, climb, grade steps and digest of the courses of its own events,
  given by its operator from the project's files. **Kept**: no geometry, height or place is held or served,
  the instance does not answer which courses exist, and a rider rides only the course their own app holds and
  has checked. **Nothing of it is built yet, so what the app and an instance do today is unchanged.** This entry only
  points there; nothing else in this ADR changes.
