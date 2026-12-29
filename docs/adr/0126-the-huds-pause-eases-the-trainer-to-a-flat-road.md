# ADR 0126: The HUD's Pause eases the trainer to a flat road, and Resume walks the hill back

- **Status**: **Accepted**, 2026-12-29, by the maintainer, with both questions of D-5 answered as
  recommended ([the decision](https://github.com/openzigs/onyourleft/issues/5056#issuecomment-8196599291)).
  D-1 to D-4 are what [#5056](https://github.com/openzigs/onyourleft/issues/5056) asks for
- **Date**: 2026-12-29
- **Deciders**: **the maintainer**, for what a pause and a resume do and for D-5. **The author**
  proposed the rates, within #5056's *"the existing bounded, ramped gradient path"*
- **Issue**: [#5056](https://github.com/openzigs/onyourleft/issues/5056)
- **Number**: **0126**. The three numbering records gave 0123 as the next free number on 2026-12-29,
  and this record was first written as 0123. Three other pull requests were opened the same day:
  0123 stays with [#5059](https://github.com/openzigs/onyourleft/issues/5059), 0124 with
  [#5060](https://github.com/openzigs/onyourleft/issues/5060) and 0125 with
  [#5064](https://github.com/openzigs/onyourleft/issues/5064)
- **Supersedes in part**:
  [ADR 0087](0087-the-open-world-rides-ground-and-grade-come-from-real-heights.md) D-5, its title and
  no more: *"The grade comes from the road, and from nothing else"*. While the rider's own *Pause*
  holds a ride, it does not. The rule under that title, that no **game event** sets resistance,
  stands. ADR 0087 gains one dated `## Amendments` pointer here
  ([ADR 0013](0013-adr-amendments.md))
- **Leaves standing**: [ADR 0059](0059-delivery-a-parcel-round-game-mode.md) D-2 and
  [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) D-2 (no game event
  reaches the trainer: a press on *Pause* is the rider's, not the game's);
  [ADR 0101](0101-the-ai-group-ride.md) D-6.1 (the group sets no target: its ride is eased as every
  ride is); ADR 0087's ceiling and its walk, as amended on 2026-12-15; and the owner's ruling on
  [#2667](https://github.com/openzigs/onyourleft/issues/2667), a workout's own pause

## Context

A trainer keeps the last gradient it was sent until it is sent another
([#372](https://github.com/openzigs/onyourleft/issues/372)). The game's *Pause* stopped the ride and
the recording, and sent the trainer nothing. So a rider who paused on a climb to rest, or to get
off, was left with the climb. Under a workout, *Pause* already eased the trainer.

## Decision

### D-1 — Pause eases the trainer to 0 %, and only ever down

While the HUD's *Pause* holds a ride whose gradient the game drives, the grade in force is walked to
0 %. Where that grade is already 0 % or a descent, **nothing is written**: 0 % is heavier than a
descent. Where the ride has sent no grade yet, nothing is written either, because what the trainer
holds is not known.

The app keeps control. *End ride* during a pause releases the trainer as it does during a ride.

### D-2 — Resume walks the road's grade back

The first write after *Resume* is one step from the grade the trainer holds, and each one after it is
one step more, until the trainer is on the road's grade. The pause's length changes nothing, and
neither does pressing *Resume* before the ease has finished.

### D-3 — The rates are the ones there were

Every write goes out through `gradient.ts`'s one `send`, at most one a second. The ease walks at
2 % a second, the rate every ride's grade is bounded by, so the steepest grade the app sends, 25 %,
is flat in 13 writes. *Resume* walks at the rate the same ride **started** at: 2 % a second, and 1 %
a second on an open-world road with real heights (ADR 0087 D-6.4). A room's correction still owed at
the press goes on at its own 1 % a second.

A refused write, a lost control and a dropped link are handled as they are during a ride: the next
write is one step from the grade last confirmed, and the rider is told, during the pause as well.

### D-4 — Which pauses

| Pause | What the trainer is sent |
|---|---|
| The HUD's *Pause*, in every game ride where the game drives the gradient | D-1 |
| Any pause while a workout owns the trainer | Unchanged: the workout's own ease to the trainer's floor, and its ramp back (#2667, #4425) |
| The Ride screen's *Pause*, with no workout | Nothing, as before. No gradient is in force: leaving the game released the trainer. A game ride started over it follows the road |
| The recorder's automatic pause, during a game ride | The road's grade where the rider stands, as before |

### D-5 — The maintainer's two answers, 2026-12-29

1. **The ease walks at 2 % a second at most.** The other rate the app has is 1 %, which takes 25 s
   from the steepest grade. *Answered:* 2 %, as recommended.
2. **The automatic pause is left alone.** It comes to a rider who has only stopped pedalling, and it
   ends when they pedal. If it eased the trainer, every stop on a climb would make the first seconds
   after it easier than the climb is. #5056 asks for the rider's own press only. *Answered:* it leaves
   the grade as it is, as recommended.

## Consequences

- A paused ride has a timer of its own, because the frame loop is stopped. It drives the gradient
  session and nothing else.
- The first seconds after *Resume* on a climb are easier under the rider than the road on screen, as
  the first seconds of a ride already are.
- An iPhone or iPad that goes to the background during the ease holds the grade the ease had reached
  until the app is back on screen, because no setpoint is sent from there (#1764).
- What a real trainer does with it is not measured. Validation 0002 L8 is the check, listed on
  [#733](https://github.com/openzigs/onyourleft/issues/733).
