# ADR 0119: Other riders in a room are drawn now, at the gap the room has

- **Status**: Accepted. The cure is the maintainer's decision of 2026-12-26 on
  [#4957](https://github.com/openzigs/onyourleft/issues/4957#issuecomment-8110029085): *"the gap that
  is drawn should be the gap the room has"*. What was measured afterwards adds D-1's second half and
  changes one number in it, and the maintainer
  [said yes to both](https://github.com/openzigs/onyourleft/issues/4957#issuecomment-8111513317)
  the same day (D-5)
- **Date**: 2026-12-26
- **Deciders**: **the maintainer**, for D-5. **The author** wrote D-1 to D-4
- **Issue**: [#4957](https://github.com/openzigs/onyourleft/issues/4957)
- **Number**: **0119**, the next free number in the three numbering records on 2026-12-26; no open
  pull request added a higher one
- **Supersedes, in part**: [ADR 0037](0037-instance-runtime-hosting-and-transport.md) **D-4 item 4**,
  *"Clients interpolate between the last two frames"*. Clients now carry the newest frame forward
- **Rests on, unchanged**: ADR 0037 D-4 items 1 to 3 (the room is authoritative, 2 Hz in, 1 Hz out);
  [ADR 0028](0028-racing-fairness.md) D-2, whose *"never extrapolated"* is about a **power** the room
  would invent for a rider, and stands: nothing here reaches a room;
  [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md), whose draft is not touched. **Trainer
  control is untouched**: nothing here moves this rider, and nothing here is read by anything that
  commands a trainer

## Context

A room sends every rider's place once a second. The app drew the **others** a second and a half ago,
between the two frames either side of that instant, so that nobody was ever drawn where the room had
not put them. It drew the **rider** now. It showed the **draft** from the newest frame.

Looked at on 2026-12-26 in a real room: one instance, two browsers, one rider about 2 m behind the
other at 32 km/h, for 20 s.

| | The room's gap | Drawn before | Drawn since |
|---|--:|--:|--:|
| The rider behind sees the one in front | 2.2 m ahead | **6.4 m behind** | 2.2 m ahead |
| The rider in front sees the one behind | 2.2 m behind | 11.8 m behind | 2.2 m behind |
| Frames the rider behind saw in the wrong order | | **1 210 of 1 210** | 0 of 1 211 |

The rider behind read *In the draft*, 32 %, all the while.

⚠️ **The delay was only part of it.** At 8.8 m/s it is 13 m, and neither number above is 13 m out: the
rider behind saw 8.6 m and the one in front 9.6 m. Each device stood 3.5 to 4.6 m **behind the room**,
steadily. `net/correction.ts` leaves a disagreement under 8 m alone on purpose, so nothing takes it
away. Taking only the delay out would have drawn the wheel 2.2 m ahead 6.7 m ahead, and the rider
2.2 m behind 1.3 m **in front**.

## Decision

### D-1 — One instant, and the room's gap

1. Every rider in the newest frame, **this one included**, is carried along the route to now, at the
   speed that frame gave them (`apps/web/src/net/snapshots.ts`).
2. Each of the others is drawn as far from where this rider is drawn as the room has them from this
   rider (`apps/web/src/game/room-ride.ts` §`drawnOthers`). So the gap on the road, the gap on the HUD
   and the draft are read from one frame.
3. The place on the road may then differ from the room's by as much as this device does. A gap is
   what a rider in a group sees and is drafted by; a few metres of road is not.

### D-2 — How far anybody is carried

At most **2.5 frame intervals** past the newest frame, 2.5 s at 1 Hz, and then they stop: one for the
next frame, one for a frame that never came, a half for the one after it to be late. The decision on
#4957 asked for no more than the old delay needed, 1.5. Measured on the scripted room of
`room-drawn-gap.test.ts`, at 1.5 one lost frame draws the wheel behind the rider for 0.6 s, by up to
2.7 m, which is the fault this ADR is for.

A rider whose own link drops is not carried on by this: the room coasts them, and says so in every
frame. Nor is a rider across a race's line, whom the room leaves where they crossed.

### D-3 — What a new frame corrects

Eased away over half a second. Nobody is drawn going backwards: a rider the room has behind where they
are drawn waits there until it catches up. More than 30 m out, they are drawn where the room has them
at once.

⚠️ **For a rider who has stopped, the room never catches up, and they are left where they are drawn**
rather than rolled backwards. They stand on from the room's place for them by what they were carried
too far. Measured in the scripted room of `room-drawn-gap.test.ts`, from 39 km/h:

| How they stopped | Left standing on from the room's place |
|---|--:|
| Braking at 5 m/s² | 3.6 m |
| Coasting at 0.4 m/s² | 1.0 m |

A room coasts its riders and has no brakes, so what is left is about the second or less. It
goes when they ride on.

### D-4 — What this does not change

The draft's own sums; what is sent to a trainer; what a room sends, stores or how often; how this
rider is corrected toward the room.

### D-5 — The two questions, answered

The maintainer answered **yes to both** on 2026-12-26
([decision](https://github.com/openzigs/onyourleft/issues/4957#issuecomment-8111513317)).

1. **Draw the others now rather than a second and a half ago?** They can then be wrong for up to a
   frame when somebody brakes or sprints: in the live room, by up to 0.8 m as the front rider stopped
   pedalling and 1.5 m in a sprint. **Yes.**
2. **Carry them for up to 2.5 s rather than 1.5 s?** **Yes**, for D-2's reason. At 1.5 s a
   lost or late frame puts the wheel behind the rider again for as long as it lasts.

## Consequences

- The wheel a rider is on is drawn in front of them, and the HUD and the road agree.
- **On a pass the two can disagree for up to a frame.** The road shows the riders go level a moment
  before the frame that says so, and the room works each tick's draft out from where everybody was
  before that tick.
- A rider can be drawn, for up to a frame, where the room then says they were not. That is what the
  old delay was there to prevent, and it is given up.
- Two riders' screens can put the same rider a few metres apart on the road.

## What would make this ADR wrong

- **The room sends frames often enough** that a delay of one of them is less than a wheel's gap: at
  32 km/h, about five a second. Then interpolating is honest and close enough.
- **A room's riders may leave the route they share.** Carrying them along it would then be a guess
  about which way they went.
