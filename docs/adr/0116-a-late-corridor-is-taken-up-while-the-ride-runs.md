# ADR 0116: Map data that finishes loading late is taken up while the ride runs, past what the rider can see

- **Status**: **Accepted, 2026-12-22**, by the owner, with each of D-7's four questions answered as
  recommended ([ruling](https://github.com/openzigs/onyourleft/pull/4636#issuecomment-7973267305)).
  **D-1 is the owner's ruling** of 2026-12-22 on
  [#4408](https://github.com/openzigs/onyourleft/issues/4408): *"Yes: scenery that finishes loading
  late may appear during the ride. It comes in at a distance, so that nothing pops up beside the
  rider. This supersedes ADR 0054 D-2.4 for that case."* D-2 to D-6 are the author's engineering,
  written to carry that ruling out. The code in #4408's pull request follows them
- **Date**: 2026-12-22
- **Deciders**: **the owner**. **The author** wrote D-2 to D-6
- **Issue**: [#4408](https://github.com/openzigs/onyourleft/issues/4408)
- **Number**: **0116**, the next free number in the three numbering records on 2026-12-22
- **Supersedes, in part**: [ADR 0054](0054-towns-from-real-map-data.md) **D-2.4**, for one case: a
  chosen route's read that is still running when the ride on that route starts. Its sentence *"A
  read still running when the ride starts is abandoned, and that ride is drawn from whatever was
  already kept"* no longer holds, and *"No request for the world is made while a ride is
  recording"* holds for every read but that one. The rest of D-2.4 is kept: a read runs when a route
  is chosen or saved, **none begins during a ride**, and a save never waits on one
- **Rests on, unchanged**: ADR 0054 D-3.6 (the credit), D-4 (where the map does not cover, the
  procedural world), D-6.3 (privacy zones) and D-6.4 (one switch for map and world);
  [ADR 0026](0026-realistic-game-world.md)'s amendment of 2026-12-14 on #4367, the loading
  screen and its two buttons; [ADR 0090](0090-the-open-world-ride-streams-its-map-in-fixed-grid-blocks.md)
  for the open-world ride, which reads its own way and is not touched

## Context

A realistic ride waits on its loading screen for the world's files and for the map data along its
route. After twenty seconds the rider may start anyway: *Start in the simple world*, or, where only
the map data is missing, *Start without scenery* (#4402). ADR 0054 D-2.4 then abandoned the read, so a
rider who started without it rode the whole ride with no mapped building, side street or street name,
however soon after the start the map data would have arrived.

D-2.4 gives its own reason: the disclosure to the host is *"one corridor, once, and not a sequence of
positions for an hour"*. It fixes the world for a second reason it does not state, which #1539's code
does: every placement rule is a function of the corridor, so a world that changes under a rider
changes everything in view at one stroke.

Measured on 2026-12-22, on a laptop, from the published archive:

- **How far away the map can change a frame.** `sceneFrame` was asked for the same rider with no
  corridor and with the corridor less a square round them, at 42 places on six built-in preset routes.
  With a half side of 600 m, 27 of the 42 frames differed, some in the ground under the view. At
  900 m, 20 did, one of them with ground that moved by more than a metre. At 1 050 m, 12 did, in how
  much of the far ring of hills is water. **At 1 200 m none did**, but for eight heights at one place
  that differ in their sixteenth digit, and at 1 350 m the same. The furthest thing a frame draws is
  that ring, 1 100 m from the camera. The mapped buildings themselves were left out of this
  measurement: a building that reaches into the square is dropped whole.
- **What the planning costs.** 1.5 to 3.2 seconds of processor time for the two routes measured, one
  of them past 11 000 buildings. In one piece that is a ride frozen for as long, and for longer on a
  tablet.

## Decision

### D-1 — A late corridor is taken up during the ride

A ride whose map data was still being read when it started takes that data up when it arrives, once,
and at a distance. This is the owner's ruling.

### D-2 — Nothing in sight changes

1. **A box is kept out.** The ride's world is planned from the corridor less a box: the road the rider
   covers while it is planned (1 000 m ahead of where they are), and 1 200 m past it on every side.
   Inside the box the ride keeps the procedural world it started with, exactly as ADR 0054 D-4.2 has a
   stretch the map does not cover. Beyond it the map's world comes into view at the fog, as
   everything on a ride does.
2. **The box stays for the whole ride**, a second lap of a loop included. Filling it in once the rider
   has left would be a second change of the world, and on a loop or an out-and-back in view.
3. **A rider who outruns it is planned for again**, from where they are, with twice the road. So a
   hidden tab or a fast descent never meets the change.
4. **Where the box holds all of the route's road, nothing is taken up.** A short circuit stays as it
   started, and shows no credit it does not owe.
5. **No moving car drives in the box.** Moving cars need no covered ground, only a corridor, so
   without this one could appear beside the rider as the corridor is taken up.

### D-3 — The read runs on, and only that read

1. **A chosen route's read that is running when its ride starts is not abandoned.** It asks for the
   tiles it was already going to ask for, at most two minutes from when it began, and its result is
   kept for the next ride as any read's is.
2. **It discloses nothing more than it did.** The tiles are the route's corridor less the tiles near a
   privacy zone, planned when the route was chosen. Where the rider is on the route changes neither
   which tiles are asked for nor their order. What is new is that the host may be answering them while
   the ride is under way.
3. **It ends with the ride.** Ending the ride, or leaving the screen, stops the read and the planning.
4. **Nothing else may ask.** No read begins while a ride records, and a save's background read still
   stops when one starts to.

### D-4 — The credit comes with it

The OpenStreetMap credit is shown from the moment the corridor is taken up to the end of the ride (ADR
0054 D-3.6: *"while any part of the drawn world came from the store"*). The HUD's plan view draws the
corridor's streets from the same moment, the whole of it: that is a map, not scenery.

A read that ends with no map data changes nothing and says nothing.

### D-5 — Which rides

| Ride | Late map data |
|---|---|
| An ordinary ride, a workout, a ride beside the pacer or a ghost | Taken up |
| Started with *Start in the simple world*, or after the realistic world failed to load | Taken up: that world draws a corridor too, when it has one at the start |
| An AI group ride | Taken up. Its bots are on this device alone |
| A solo lap race against bots | Taken up, by the same rule. Most circuits are short enough for D-2.4 to leave them as they are |
| **A room: a group ride or a race with other riders** | **None, early or late.** A room's road is read for the room and never as a chosen route, so it has no corridor read to finish. Unchanged |
| A Delivery round | The round is picked at the start from the houses read by then. With none read there is no round, as today, and the ride goes on as an ordinary one, which may take the scenery up. **A late corridor never begins a round** |
| An open-world ride | Not touched (ADR 0090) |
| A built-in level | Not touched: its corridor is in its own file |

Every rider in a race sees the same road whatever their map data is: its line, its hills and every
rider's place on it come from the route and the race, and nothing in either reads a corridor. That was
already so, since one device may have a route's corridor kept and another not.

### D-6 — No frame, and no trainer write, waits for it

The planning runs in the browser's idle time, four milliseconds at a time, through the same planners
the start of a ride runs in one go. A step cannot be interrupted, and the longest measured were some
tens of milliseconds on a laptop; the first frame after the corridor is taken up is a slow one too.
Nothing simulated, scored, announced or sent to a trainer reads the scenery.

⚠️ **What a tablet makes of it is not measured.** Whether a rider sees a hitch as the planning runs or
as the corridor is taken up is a moving-ride check, listed with the others on
[#733](https://github.com/openzigs/onyourleft/issues/733).

### D-7 — Questions for the owner

**Answered on 2026-12-22, each as recommended**: Q1 yes, Q2 yes to both, Q3 yes, Q4 no. The privacy
policy's new sentence was approved with them.

1. **Q1 — May the read go on while the ride is recording?** D-1 needs it: a read stopped at the start
   never finishes late. **Recommended: yes**, for that one read, under D-3. The privacy policy's
   sentence is rewritten to say so, and the new sentence is in the pull request.
2. **Q2 — Do an AI group ride and a solo lap race take it up, and does a room stay as it is?**
   **Recommended: yes to both**, as D-5 has it: neither ride's road, pace nor result reads the
   scenery, and a room has none to take up.
3. **Q3 — Is a stretch of about two kilometres that stays without scenery for the whole ride the right
   price for nothing changing in view?** **Recommended: yes.** A smaller box shows the change; a box
   filled in later is a second change.
4. **Q4 — Should the rider be told when it arrives?** **Recommended: no.** It comes into view as they
   ride, and a sentence on the HUD would ask for their attention for nothing they need to do.

## Consequences

- *Start without scenery* now means *start without it for now*. Its words are not changed.
- A rider on a long route who starts early gets their towns after some two or three kilometres rather
  than on the next ride.
- `footprint-buildings.ts`, `land-class.ts` and the other planners are written as generators that can
  be put down between steps. Each keeps the function it had, which runs the same body to its end, so
  the start of a ride, the demo and the open-world ride are planned as they were.
- The host of the archive may see requests while a ride is under way, which ADR 0054 had ruled out. The
  privacy policy says so.
- On a loop, the kept-out stretch is without its scenery on every lap of that ride. The next ride of
  the route has all of it from the start.
