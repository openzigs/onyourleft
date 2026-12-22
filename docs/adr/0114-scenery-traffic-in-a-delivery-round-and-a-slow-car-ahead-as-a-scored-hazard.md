# ADR 0114: Scenery traffic in a Delivery round, which the rider is drawn clear of, and a slow car ahead as a scored hazard

- **Status**: **Accepted, 2026-12-17**, by the owner, who answered every D-9 question on
  2026-12-17: Q1, Q3, Q4, Q5, Q6 and Q7 as recommended, and Q2 **a scored slow car ahead** in place
  of the recommended "leave it out". D-10 records the slow car, written after that answer, and the
  owner ruled on it the same day: **only touching it scores and staying behind it costs nothing**,
  **it has an equal share with the other three moving kinds**, and **it is on built-in levels only
  for now, never on a rider's own route**. D-10's numbers stay *the author's proposal*, to be tuned
  after a tablet ride. The answers are recorded on [#2971](https://github.com/openzigs/onyourleft/issues/2971#issuecomment-7826311362). It was
  **Proposed, 2026-12-17**, earlier the same day
- **Date**: 2026-12-17
- **Deciders**: **the owner**, who answered D-9 and ruled on D-10's scoring, share and scope.
  **The author** wrote the wording, the rules and
  every number no ruling states, and marks each one as *the author's proposal*
- **Issue**: [#2971](https://github.com/openzigs/onyourleft/issues/2971), under the Delivery levels
  epic [#2359](https://github.com/openzigs/onyourleft/issues/2359). Refs
  [#3283](https://github.com/openzigs/onyourleft/issues/3283) and its pull request
  [#3412](https://github.com/openzigs/onyourleft/pull/3412) (the scenery-traffic model),
  [#4363](https://github.com/openzigs/onyourleft/issues/4363) (no car ever overlaps a rider), and
  pull request [#2992](https://github.com/openzigs/onyourleft/pull/2992) (the car pulling out drives
  out)
- **Number**: **0114**. On 2026-12-17, `main` (`31dc18d63`) holds ADRs up to 0113, and the three
  numbering records (`docs/agents/conventions.md` §7, `docs/agents/adr-numbering.md` and
  `docs/architecture.md`) give 0114 as the next free number. **0111 is claimed** by the open pull
  request [#4323](https://github.com/openzigs/onyourleft/pull/4323). No open issue or pull request
  names 0114
- **Supersedes, in part**: [ADR 0065](0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md)
  **D-10.2**, only to add a fourth moving hazard, the slow car ahead (D-10), to its *"dogs, cars
  pulling out and other riders"*. ADR 0065 gains one dated `## Amendments` pointer. The scenery
  traffic of D-1 to D-9 supersedes nothing: it joins no roster, scores nothing and is read by nothing
  that decides the round
- **Rests on, unchanged**: [ADR 0059](0059-delivery-a-parcel-round-game-mode.md) D-2 (no game event
  reaches the trainer), D-3 (Delivery's own draw-call ceiling) and D-4 (the round's seed is never
  kept); [ADR 0065](0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md) D-2.2 (a level
  ships no side street), D-10 (the roster and the rules every hazard keeps) and D-11;
  [ADR 0068](0068-a-delivery-round-holds-the-realistic-worlds-floor.md);
  [ADR 0085](0085-ggbotnets-psx-style-cars-for-the-realistic-worlds-cars.md) (the car models);
  [ADR 0094](0094-a-delivery-crash-stops-the-drawn-rider-and-nothing-reaches-the-trainer.md) D-2
  (the drawn distance) and D-5; [ADR 0099](0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md)
  D-4 (no ceiling is raised)

## Context

### The rulings this builds on

- **2026-11-20, the owner's tablet ride**, quoted on #2971: the car pulling out "just slid onto the
  road", and *"Wouldn't it be better just to have them driving on the road and have to dodge
  them"*. #2971 asked for an ADR on the traffic model, the hazard rules and the frame budget before
  any code.
- **2026-11-21 to 2026-11-22, #2992**: the car pulling out now waits off the kerb, drives out with
  rolling, steered wheels and a flashing indicator, and stops in its kerb lane. It is still the
  scored hazard `car-pulling-out` of ADR 0065 D-10.2. That half of #2971 is done.
- **2026-11-28, the owner's rulings on #3412** (for #3283): the ordinary ride's traffic model is the
  one this ADR adopts for scenery traffic. **Q1**: it is the model. **Q2**: distance-driven; cars
  hold when the rider stops, and a car's speed is a share of the rider's. **Q3**: none on an
  open-world ride until #2916. **Q4**: the starting rates, to be tuned after a tablet ride.
- **2026-12-14, the owner's ruling on #4363**: *a car must never look like it runs over anyone*.
  Delivery rounds kept all scenery traffic off.
- **2026-12-17, the owner's ruling on #2971**: add driving traffic to Delivery rounds, the oncoming
  and same-direction scenery traffic of the 2026-11-28 model. This ADR settles how that traffic
  relates to Delivery's scored hazards, and is accepted before any code.

### What the adopted model is

`apps/web/src/game/moving-cars.ts` places two kinds of car, each a pure function of the rider's
drawn distance:

- **Oncoming** cars, one possible per 100 m cell at `ONCOMING_CARS_PER_KM` (path 0, lane 1, town 2.5,
  major 5 since the owner's ruling of 2026-12-14). A car's middle is `MOVING_CAR_LANE_METRES`
  (2.05 m) into the other half, so its box runs from 1.05 m to 3.05 m left of the centre line.
- **Crossing** cars, at a mapped crossroads whose cross street runs straight over the route, at
  `CROSSING_CAR_SHARE`. A crossing car has left the carriageway, and 1 m beyond it, by the time the
  rider is `JUNCTION_CLEAR_METRES` (40 m) short of the junction.

The model has **no same-direction car**. Nothing in it overtakes the rider or is caught by them.
The owner's ruling of 2026-12-17 names "same-direction" traffic. The owner's answer to Q2 makes it
a scored slow car ahead, decided in D-10.

At most `MOVING_CARS_MAX` (3) cars are drawn, nearest first. They are drawn in the parked cars'
belt (`three-renderer.ts` §`ParkedCarBelt`), in its one call, inside
`REALISTIC_PARKED_CAR_TRIANGLES`. They make no sound, nothing reads them, and the header of
`moving-cars.ts` says they are never placed in a Delivery round.
`GameView` asks for them only when `deliveryRef.current === undefined`.

### Why Delivery is different: the rider's lane is the whole road

On an ordinary ride the rider holds the racing line in the right-hand half, so "never in the
rider's lane" means "in the other half". A Delivery rider **steers between three lanes**
(`lanes.ts` §`LANE_OFFSETS_METRES`: −1.75 m, 0 and +1.75 m, positive to the rider's right). The
left lane, −1.75 m, is inside an oncoming car's box, and a rider gets from the right lane to the
left one in 0.8 s. So a Delivery rider can steer into any oncoming car. The model alone cannot
promise it never meets one.

Delivery's own pieces also share that road:

- **Standing obstacles**, a parked car or a bin, stand in either kerb lane (`obstacles.ts`
  §`parkedCarStands`). A parked car in the left kerb lane is where an oncoming car drives.
- **Moving hazards**, a dog, a car pulling out and an oncoming rider, come onto the carriageway from
  a kerb when the rider is within `MOVING_HAZARD_SIGHT_METRES` (90 m). They are said in words and
  heard (`hazard-dog`, `hazard-car`, `hazard-rider`), and the car pulling out also sounds
  `car-engine` as it drives out. Each must be avoidable at every speed from 3 to 12 m/s in some lane
  (ADR 0065 D-10.8 and D-10.9).
- **Houses** on either side take a parcel thrown across the road from a window 20 m before to 1 m
  after the doorstep (`throw.ts`). A parcel to a house on the left crosses the oncoming half.
- **The chase camera** stands 4.5 m behind the rider at the rider's lateral. It is held 1 m inside
  any parked car or pulling-out car it is alongside (`camera-clear.ts`).
- **Delivery's clock**: obstacles are placed from the round's in-memory seed and stepped on the
  simulation's tick. Since ADR 0094, the round reads the **drawn distance** (ride distance plus a
  crash offset that holds the drawn rider still after a crash).

### What exists for the budget

`realistic-budget.ts` holds a Delivery village frame to `DELIVERY_VILLAGE_DRAW_CALLS`. It was 53
when the owner approved it on 2026-10-29, and **49 since #3319** (2026-12-01), when the frozen
frame's own count fell from 50 to 46. The belt's three calls (parcels, markers, obstacles) stay on
top. The frame's triangles are held to `DELIVERY_VILLAGE_FRAME_TRIANGLES` (205 000), measured with
20 obstacle instances. Each instance submits the whole obstacle roster
(`DELIVERY_REALISTIC_OBSTACLE_TRIANGLES`, 1 637). A level frame's corridor holds at most five
obstacles (#2576). **A Delivery round draws no parked-car belt**: `GameView` sets
`parkedCars: false`, because a round's parked cars are its own obstacles. So drawing moving cars
the ordinary ride's way would add one call to a Delivery frame.

## Decision

### D-1 — Driving cars in a Delivery round are scenery, and the rider is drawn clear of them

**The recommendation (option A).** Every driving car in a Delivery round is scenery:

1. **It never scores and is never a hazard.** `stepObstacles` never meets it, no crash follows
   from it, no word announces it, and no sound warns of it. The round's changes, score, crashes and
   outcome are the same with traffic on and off, and so is everything the trainer is sent.
2. **The scored hazards are unchanged, plus one.** The roster stays ADR 0065 D-10's. The car
   pulling out keeps its own placement, warning, sound and fairness sweep. The one new car hazard is
   the slow car ahead of D-10, which the owner added on 2026-12-17 (Q2). **A car that shows lights
   and is announced is a hazard. A car that does neither is scenery.** The car pulling out flashes
   its indicator and the slow car its hazard lights. No scenery car ever lights either.
3. **A rider who steers into an oncoming car's lane is drawn clear of it.** As an oncoming car comes
   within reach of a rider in the left lane, the rider's *drawn* lateral eases to the middle lane
   (0 m) and holds there until the car's back has passed the camera's eye. Then it eases back to
   the lane the rider steered to. The steered lane is kept as the rider chose it. This is
   `obstacles.ts` §`clearOfParkedCars`'s kind of move: a drawing of the rider, never their distance,
   speed or lane. From the middle lane the rider's middle is 1.05 m from the car's box, which meets
   the model's `MOVING_CAR_CLEAR_METRES` (1 m). The ease uses the lane change's own speed
   (`lanes.ts` §`SIDEWAYS_METRES_PER_SECOND`, 4.375 m/s). It starts far enough ahead, *the author's
   proposal*, that it finishes before the closing car is `MOVING_CAR_CLEAR_METRES` from the rider's
   middle at `AVOIDABLE_FASTEST_METRES_PER_SECOND` (12 m/s) and the fastest oncoming pace (1.8). The
   placement rules of D-2 keep every scored hazard and every parcel stop out of that stretch, so the
   eased rider can meet nothing.

**Why this one.** It is the owner's adopted model unchanged, plus one rule that Delivery's steering
needs. It keeps the 2026-12-14 ruling (no car looks as if it runs over anyone) without hiding a
car in view, and without refusing a press. It leaves every scored rule, every level's balance and
every fairness sweep as they are.

**The alternatives, for the owner (Q1):**

| Option | What it is | For | Against |
|---|---|---|---|
| **A** (recommended) | Scenery; the rider is drawn clear (D-1.3) | The model as adopted; nothing scored changes; no pop; no refused press | The rider is moved for a moment without asking. It is a drawing, but a rider who steered left on purpose sees themselves edge back to the middle while a car passes |
| **B** | Scenery; a car that will meet the rider is **hidden** first, as #4363's last resort hides one beside the pacer | Simplest; the rider is never moved | A car that is in view and coming down the road vanishes. #4363 accepted that only for riders the plan cannot see coming. Here the rider is the one steering, so it would happen on any press to the left |
| **C** | Scenery; the **left lane is closed** to steering while a car is within reach | The rider is never moved and no car vanishes | It refuses an input with no score attached, which is hard to explain to a rider and to a switch or screen-reader user (ADR 0065 D-10.9: no warning is carried by sight alone). It also takes away the left lane as a way round a hazard just when a car is near |
| **D** | **Driving cars are hazards**: an oncoming car (and a slow car ahead, D-2.4) is a new roster kind that costs `CRASH_SCORE_DELTA` and stops the drawn rider (ADR 0094) | Closest to the owner's words of 2026-11-20, *"have to dodge them"* | It is not the adopted scenery model. A hazard must be placed on the round's seed, announced, heard and swept for fairness (ADR 0065 D-10.8 and D-10.9). Every level's hazard count and difficulty change. It needs its own amendment of ADR 0065 D-10 and fresh fairness sweeps, and it would make the scenery traffic a second, separate system |

### D-2 — Where a car may be in a round

Each rule is a pure function of the drawn distance and of what the round placed **at its start**
(its obstacles and its houses, from the round's seed). None reads what has happened since, so no
car appears or vanishes because a parcel landed or a hazard was set going. A car that breaks a rule
at any drawn distance is **not placed**. It is dropped whole, never moved or squeezed in, as the
model already drops cars.

1. **The rider's lane.** An oncoming car stays wholly in the other half, as the model places it.
   D-1.3 is the one rule for a rider who steers into that half. A crossing car is in the rider's half
   only at its junction, and only while the rider is more than `JUNCTION_CLEAR_METRES` short of it,
   as the model already guarantees at any speed.
2. **Never on a scored hazard's stretch.** For every obstacle the round placed, no car's box is on
   the stretch of road from the camera's eye to the far end of that obstacle's reach while the
   rider is within that obstacle's sight distance (`obstacles.ts` §`obstacleSightMetres`: 60 m, or
   90 m for a moving hazard) or level with it. The obstacle's reach is everywhere it can be drawn on
   the carriageway at any rider speed down to nought: a crossing obstacle's across the whole road,
   a car pulling out's from its kerb place 8 m short to where it stops, and an oncoming rider's from
   where it rides out to where it passes. `obstacles.ts` states each bound, and a test sweeps it. This
   keeps a car off every standing obstacle (the parked car in the left kerb lane included) and out
   of the way of every moving hazard. No car hides a hazard from the eye, and D-1.3's eased rider
   never lands on one.
3. **Never across a parcel stop.** For every house on the round's list at its start, no **oncoming**
   car's box is on the stretch from the eye to the far end of that house's throw window while the
   rider is inside the window or within `TRAFFIC_HOUSE_LEAD_METRES` of it. This applies to a house on
   the oncoming side, where the car would stand between the eye and the doorstep or in the parcel's
   flight. *The author's proposal for the lead is 40 m, `in-view.ts` §`LOW_LIGHT_REVEAL_METRES`, the
   distance a marker shows from in rain or at dusk.* A **crossing** car is not placed at a junction
   that lies within any house's window or lead, on either side. A house on the rider's side is not
   hidden by an oncoming car, which is in the other half, so it needs no rule.
4. **No same-direction scenery car.** A slower car ahead of the rider is in the rider's half by its
   nature, so the rider has to steer round it. That makes it a hazard, and the owner chose it as
   one (Q2, 2026-12-17): D-10. A faster car overtaking in the other half would come from behind the
   chase camera and pass through the eye of a rider in the left lane, so it is not built.
5. **The camera's eye is kept clear of a moving car** as it is of a parked one. `camera-clear.ts`
   §`eyeLateralBesideParkedCars` also holds the eye `CAMERA_CAR_CLEARANCE_METRES` (1 m) inside the
   road side of any moving car it is alongside, so the near plane never cuts into a car passing the
   eye.
6. **Nowhere a model rule does not already allow.** The model's own rules stand: its gaps between
   cars and to the rider, its rates by setting, `MOVING_CARS_MAX`, the people's rung, and none on an
   open-world ride. Delivery only **drops** cars the model would place. It never adds one or moves
   one.
7. **On a built-in level, oncoming cars only.** A level ships no side street (ADR 0065 D-2.2), so it
   has no mapped junction and no crossing car. Baking side streets into a level file would change
   ADR 0065 D-2.2, and this ADR does not propose it. A round on a rider's own route has mapped data
   and gets both kinds.

### D-3 — Determinism: a function of the drawn distance, never of a clock

1. **A car's place is a function of the route, the ride's scenery seed and the round's drawn
   distance** (`ride-round.ts` §`DeliveryRide.along`). The drawn distance is the one the round
   already reads for its throws, obstacles, warnings and end (ADR 0094 D-2). It is not the ride
   distance the grade is read at, which runs on while the drawn rider is down.
2. **D-2's drops are a function of the round's placement at its start**, which is a function of the
   round's in-memory seed (ADR 0059 D-4, never stored). They do not depend on the tick, on a frame
   count, on what the frames before drew, or on module state.
3. **D-1.3's ease is a function of the drawn distance and the steered lateral**, as `scene.ts`
   §`lateralOf` already draws the steered rider. With the same seed, power trace and lane presses,
   every frame comes out the same at any frame rate and in any frame order. That is the contract
   the obstacles already meet.
4. **No frame memory.** #4363's `MovingCarMemory`, which carries what was hidden from frame to frame
   beside the pacer and a group, is not used. A Delivery round is solo (ADR 0065 D-8), so nobody's
   line goes unseen by the plan.
5. **The cost, accepted on 2026-11-28 (Q2):** traffic holds when the drawn rider holds. During a
   crash stop (ADR 0094 D-3) the cars stand still until the rider is back on. During the payout
   (D-4) they move at their pace of the faster drawn rider. A car cannot reach a rider lying on the
   road, because it cannot move while they lie there.
6. **Nothing flows back.** No module that decides the round reads a car. The test is the one
   ADR 0094 D-5 already uses: the same power trace and the same presses, with and without traffic,
   give identical round changes, score and outcome, and byte-identical trainer writes at identical
   times. `delivery-cannot-reach-trainer.test.ts` stays green **unmodified** with the new module
   inside its walk.

### D-4 — The frame budget: no new call and no ceiling raised

1. **The recommendation (Q4).** Delivery's moving cars are drawn as **instances in the Delivery
   belt's obstacle call**, posed by the same `port.ts` §`DeliveryCarMotion` the car pulling out
   uses: rolling and steered wheels, no indicator. That adds no draw call, so
   `DELIVERY_VILLAGE_DRAW_CALLS` stays **49**.
2. **The triangles.** Each instance submits the roster (1 637). `MOVING_CARS_MAX` (3) cars on a
   level frame of at most five obstacles is at most eight instances. The ceiling of 205 000 was
   measured with twenty. A budget constant states that **obstacles plus moving cars in any Delivery
   frame never exceed the twenty instances the ceiling was measured with**, and a test holds it.
   The frozen village frame has no corridor, so it draws no moving car and its count does not move.
3. **The alternative (Q4):** turn the parked cars' belt on in a round for moving cars only. That is
   one more call, 50 against 49, which is a raise the owner would have to approve on a tablet
   reading. It is not recommended.
4. **The tablet.** The drawing phase (D-8, phase 2) does not merge without a moving-ride frame
   check on the owner's tablet. That means one built-in level round and one round on a town route
   with traffic in view, read against the same rounds with traffic off, and the owner's approval of
   before and after captures. Phase 2's pull request states the calls and triangles before and after
   on the Delivery level frame (`town=level`), measured at the WebGL entry points by a browser case.

### D-5 — Sound: none (recommended)

1. **A scenery car makes no sound**, as on an ordinary ride. In a round, every car sound now means
   a hazard: `hazard-car` warns that a car pulling out has been set going, and `car-engine` marks it
   driving out. A second car sound would blur the one warning a rider may be listening for. Nothing
   in a round is carried by sound alone (`delivery-sounds.ts` §"Nothing carried by sound alone").
   Scenery carries nothing, so silence loses nothing.
2. **The alternative (Q5):** a quiet pass-by for a car meeting the rider, on the game bus under the
   rider's effects level, a sound of its own that is never `hazard-car` or `car-engine`, and never
   for a crossing car. If chosen, it is a later phase with its own asset under ADR 0023's rules for
   a CC-BY sound, or a CC0 one.

### D-6 — The trainer and safety

No car, ease, drop or drawing here reaches the simulation, the gradient driver or a trainer port.
ADR 0059 D-2.1 holds as ADR 0094 D-5 restated it. The tests named in D-3.6 hold this, and
`lap-race-cannot-reach-trainer.test.ts` and the trainer-command wiring gate stay green unmodified.

### D-7 — The assisted setting, reduced motion and the floor

1. **The assist's obstacle setting does not change the traffic.** A car is scenery and costs
   nothing. With obstacles set to `'none'`, D-2.2 has nothing to keep cars off.
2. **Reduced motion** draws the cars as an ordinary ride draws them. No new rule.
3. **Below the people's rung** there are no cars, as on an ordinary ride. A round that holds the
   realistic world's floor (ADR 0068) on a slow device may show none.

### D-8 — What follows, once accepted

Filed under the epic [#2359](https://github.com/openzigs/onyourleft/issues/2359) after the owner
accepts this ADR, not before. Each issue carries the repository's constraints: tests shown red by
mutation, no per-case timeout, synthetic fixtures only, no real place or street name, and no
ceiling raised.

**Phase 1 — placing a round's traffic (pure, nothing drawn).** A Delivery traffic module beside
`moving-cars.ts`, which reuses the model and adds D-2's drops and D-1.3's ease.

- [ ] Over a synthetic town route and every built-in level, swept every 0.5 m of drawn distance in
      every lane, no car's box comes within `MOVING_CAR_CLEAR_METRES` of the rider's drawn middle,
      with D-1.3's ease applied. Control: with the ease removed, it goes red.
- [ ] For every obstacle kind, at rider speeds from 0 to 12 m/s with stops included, no car's box
      is on the stretch D-2.2 names while the rider is within that obstacle's sight distance.
      Control: shrink an obstacle's reach and it goes red.
- [ ] D-2.3 holds for every house on the oncoming side, and for every junction near any house.
      Control: drop the house rule, or the junction rule, and it goes red.
- [ ] The eased rider never meets an obstacle's footprint (`obstacles.ts` §`footprintMeets`).
      Control: let D-2.2 keep cars off only the obstacle itself, not its reach, and it goes red.
- [ ] The same route, seed and presses give the same cars and the same eased lateral, forward,
      backward and shuffled.
- [ ] The surviving rate on each built-in level and on the synthetic town is reported in the pull
      request against `ONCOMING_CARS_PER_KM`, for the owner's tuning.
- [ ] `delivery-cannot-reach-trainer.test.ts` is green and unmodified with the module in its walk.

**Phase 2 — drawing it, and the camera.** `GameView` asks for moving cars in a round. `scene.ts`
lets a Delivery round's steered rider have them, and the Delivery belt draws them (D-4.1).
`camera-clear.ts` gains D-2.5. The header of `moving-cars.ts` is rewritten to cite this ADR.

- [ ] A test reads the cars back off the `SceneFrame` the renderer is handed in a round, and finds
      none in a room, a lap race, beside a ghost, or on an open-world ride.
- [ ] The eye is held 1 m inside any moving car it is alongside. Control: it goes red without the
      rule.
- [ ] The same power trace and presses, with and without traffic, give identical round changes,
      score, outcome and trainer writes (`delivery-wiring.test.tsx`).
- [ ] A browser case counts the Delivery level frame at the WebGL entry points: calls unchanged,
      triangles within 205 000, and at most twenty obstacle instances.
- [ ] The owner's tablet moving-ride frame check (D-4.4), and approved before and after captures.

**Phase 3 — crossing cars on a rider's own route.** D-2.3's junction rule, with the model's
crossing car, on a round with mapped cross streets.

- [ ] A crossing car is clear of its junction 40 m before the rider at any speed up to
      `CROSSING_RIDER_SPEED_MAX`, and is never at a junction within a house's window or lead, or on
      an obstacle's stretch.
- [ ] The owner's look on a town route with a crossroads.

**Phase 4 — the slow car ahead (D-10).** A fourth moving hazard in `obstacles.ts`, placed, met,
announced and drawn as D-10 says. It does not depend on phases 1 to 3. Whichever of phase 1 and
phase 4 merges second carries D-10.7's test.

- [ ] Its place is a function of the drawn distance alone: the same seed and presses give the same
      car, forward, backward and shuffled, and a rider at speed nought holds it where it is.
- [ ] It waits off the kerb and is never in a lane before it is set going. Control: start it in its
      lane and the sweep goes red.
- [ ] At every speed from 3 to 12 m/s, a rider who moves to the middle or left lane when it is
      announced never meets it, and one who stays in the right lane always does (ADR 0065 D-10.8).
- [ ] It is announced in words and sounds `hazard-car` as it is set going, at least
      `MOVING_HAZARD_WARNING_SECONDS` before it can touch the rider at 12 m/s. The sweep forces `k`
      to both ends of its range, 0.3 and 0.45, as well as the seeded values. Control: set it going
      30 m ahead in place of 90 m and the warning-time sweep goes red at `k` = 0.3.
- [ ] A contact costs `CRASH_SCORE_DELTA` once and stops the drawn rider (ADR 0094). After it the
      rider is drawn at the car's road side while beside it, and a second contact never counts.
      Staying behind it costs nothing.
- [ ] Its reach lies inside its own stretch, where no other obstacle is, so no distance has two
      lanes blocked; a slot in a stretch under 180 m draws another kind. Control: drop the stretch
      rule and the sweep goes red.
- [ ] No scenery car is on its stretch from its sight distance until it is passed (D-10.7).
      Control: drop the rule and the sweep goes red.
- [ ] The eye is held 1 m inside it while alongside (D-10.8). Control: leave the slow car out of
      `camera-clear.ts`' list and it goes red.
- [ ] The assist's `'fewer'` and `'none'` settings cover it. Control: exempt the slow car from the
      assist's filter and it goes red.
- [ ] `port.ts` §`DeliveryCarMotion.indicator`, today `'left' | 'right'`, widens to a hazard-lights
      state (both sides), and its reduced-motion rule (no `indicatorSeconds` means steady) covers it.
      Control: draw the slow car with one side's indicator and the pose test goes red.
- [ ] Every shipped level's real rounds pass the fairness sweeps with it in the mix, each level's
      hazard count is unchanged, and the pull request reports how many slow cars each level draws.
      The level-frame browser case still reads 49 calls and at most twenty obstacle instances.
- [ ] The owner's tablet check: a level round with a slow car passed, and one hit.

**Not built:** an overtaking scenery car (D-2.4), and a sound for scenery cars (Q5, silent).

### D-9 — What the owner was asked, and the answers (all 2026-12-17)

| # | Question | Recommended | Answer, 2026-12-17 | Rests on |
|---|---|---|---|---|
| **Q1** | Driving cars in a round are scenery the rider is drawn clear of (A), hidden before they meet the rider (B), kept out of a lane closed to steering (C), or scored hazards (D) | **A** | **A** | D-1 |
| **Q2** | "Same-direction" traffic: the adopted model has none. Leave it out, add a **slow car ahead** as a scored hazard, or add an **overtaking scenery car** in the other half | Leave it out for now | **A scored slow car ahead**, counted as a Delivery hazard (D-10) | D-2.4, D-10 |
| **Q3** | The placement rules of D-2: off every obstacle's stretch within its sight distance, off a house on the oncoming side within its window and a 40 m lead, no crossing car at a junction near a house | **Yes, as written** | **Yes** | D-2 |
| **Q4** | Draw the cars in the Delivery belt's obstacle call: no new call, at most twenty obstacle instances; or the parked cars' belt, one call over 49 | **The Delivery belt** | **The Delivery belt** | D-4 |
| **Q5** | Scenery cars are silent, or make a quiet pass-by of their own | **Silent** | **Silent** | D-5 |
| **Q6** | The ordinary ride's rates in a round, tuned together; oncoming cars only on a built-in level; and traffic holding still while the drawn rider is down after a crash | **Yes, all three** | **Yes** | D-2.6, D-2.7, D-3.5 |
| **Q7** | Accept this ADR and file D-8's phases | **Yes** | **Yes** | all |

### D-10 — The slow car ahead, a scored Delivery hazard (the owner's answer to Q2)

A new obstacle kind, `slow-car`, the fourth moving hazard beside the dog, the car pulling out and
the oncoming rider. It is a car driving the rider's way, slower than the rider, in the rider's own
lane, which the rider steers round. **The owner ruled on 2026-12-17** that only touching it scores
and staying behind it costs nothing (D-10.3), that it has an equal share with the other three moving
kinds, and that it is on built-in levels only for now (D-10.10). **Every number in D-10 is the
author's proposal, to be tuned after a tablet ride**: the pace share, the pull-out, the minimum
stretch and the distances derived from them. The owner ruled that they are tuned, not what they
are.

1. **Placed from the round's seed, like every moving hazard.** `placeObstacles` gives it one of a
   level's moving slots and a seeded *waiting place* `w` at least `MOVING_HAZARD_SIGHT_METRES`
   (90 m) into its own stretch, off the right-hand kerb (the rider's side), as the car pulling out
   waits off the kerb. Like the other moving hazards it **comes onto the carriageway from off it and
   never appears in a lane**. It is out of sight at its stretch's start, and while it waits it is
   drawn as the car pulling out is, with no lights.
2. **Distance-driven, with no clock.** It is set going when the rider's drawn distance `r`
   (ADR 0094 D-2) reaches `w − 90`, as every moving hazard is (`obstacleSightMetres`). From then its
   place along the road is `w + k · (r − (w − 90))`, with a seeded pace share `k` from **0.3 to
   0.45** of the rider's. Its lateral eases from its waiting place to its lane over the rider's first
   **20 m** (`SLOW_CAR_PULL_OUT_METRES`) of drawn travel after it is set going, with rolling, steered
   wheels (`DeliveryCarMotion`), and then holds its lane: its middle `MOVING_CAR_LANE_METRES`
   (2.05 m) right of the centre line. Its place is a function of `r`, the seed and nothing else: no
   tick, frame count or clock moves it. A rider who stops holds it where it is, as they hold the
   scenery and as a crash stop holds the drawn rider (ADR 0094 D-3).
3. **What scores: touching it, and nothing else.** Meeting it is `stepObstacles`' contact test, the
   rider's box against the car's footprint (`footprintMeets`); that is the threshold, and there is no
   near-miss score. A contact costs `CRASH_SCORE_DELTA` and stops the drawn rider as any crash does
   (ADR 0094). It counts **once** for each car, as every obstacle counts. After a contact the rider
   is drawn at the car's road side for as long as they are beside it, by `clearOfParkedCars`' rule,
   so the stopped car and the stopped rider are never drawn one inside the other. Passing it scores
   nothing. A rider in the middle lane is 1.05 m from its box, and one in the left lane further, so
   either passes clean. Cutting back in before the rider's back has cleared its front is a contact,
   and counts. **Staying behind it costs nothing** (the owner's ruling, 2026-12-17): its place moves
   at `k` < 1 of the rider's drawn travel, so any rider who pedals closes on it, "staying behind"
   can only mean stopping, and a round has no clock for waiting to spend.
4. **Fair warning (ADR 0065 D-10.8 and D-10.9).** It is said in words as it is set going
   (`hud/delivery-announce.ts`, *"Slow car ahead"*), 90 m ahead, as the other moving hazards are. The
   rider closes the gap at `(1 − k)` of their own speed, so the earliest contact comes after at least
   87 m ÷ 0.7, about 124 m, of the rider's travel: over 10 s at the fastest avoidable speed, 12 m/s,
   against `MOVING_HAZARD_WARNING_SECONDS` (4 s). A lane change takes 0.4 s. From being set going
   until passed it flashes its **hazard lights** (steady under reduced motion, as the car pulling
   out's indicator is). So it is told apart from scenery by sight, by word and by sound.
5. **Heard as a car hazard.** It sounds `hazard-car` as it is set going, and never `car-engine`,
   which marks only the car pulling out driving off. Every car sound in a round still means a car
   hazard, and scenery is silent (Q5). No new sound asset is needed.
6. **Its stretch.** Its whole reach, from its waiting place to its front at the moment the rider's
   back has cleared it by `MOVING_CAR_CLEAR_METRES`, lies inside its own stretch, where no other
   obstacle stands. At `k` = 0.45 the car travels about 77 m in that time, so its reach is about
   80 m past `w`, and a stretch must be at least **180 m** (`SLOW_CAR_STRETCH_METRES`: 90 m of sight
   plus that reach, with margin) to hold one. A slot in a shorter stretch draws one of the other three
   moving kinds instead, so a level's hazard count never changes. The rule that no distance has more
   than one lane blocked holds unchanged.
7. **Scenery keeps out of the overtake.** D-2.2 applies to it with that reach: no scenery car's box
   is on the stretch from the eye to the far end of its reach while the rider is within its 90 m
   sight distance or beside it. So no oncoming car is in the overtake window while it is being
   passed, no crossing car is at a junction on it, D-1.3's ease never runs during a pass, and no
   scenery car stands between the eye and the slow car. An oncoming car's box never enters the
   middle lane anyway (its inner edge is 1.05 m left of the centre line).
8. **Camera-clear.** `camera-clear.ts` §`eyeLateralBesideParkedCars` treats it as it treats a parked
   car and the car pulling out: the eye is held `CAMERA_CAR_CLEARANCE_METRES` (1 m) inside its road
   side while alongside, where it is at the drawn distance. A rider who cuts back in front of it
   never puts the eye inside it.
9. **The draw budget.** It is one obstacle instance in the Delivery belt's obstacle call, posed by
   `DeliveryCarMotion` (rolling wheels, hazard lights) from the committed car bodies, with no new
   model. It counts toward a level frame's five obstacles and D-4.2's twenty instances.
   `DELIVERY_VILLAGE_DRAW_CALLS` stays **49**.
10. **Where it appears: on built-in levels only, for now** (the owner's ruling, 2026-12-17). It
    joins `MOVING_HAZARD_KINDS`, so every level whose moving density is above nought may draw it.
    When a round draws a moving hazard, the slow car has **an equal share with the other three
    kinds** (the owner's ruling, 2026-12-17), among the slots whose stretch can hold it (D-10.6). A level's hazard count is unchanged; its
    seeded mix of kinds changes, so every shipped level's real rounds are swept again for fairness
    (ADR 0065 D-10.8 and D-10.9) by `moving-hazards.test.ts` and `levels/level-obstacles.test.ts`.
    The assist's `'fewer'` and `'none'` settings cover it (ADR 0065 D-10.10). On a rider's own route
    it is not placed (the owner's ruling, 2026-12-17), as the other moving hazards are not.
11. **The trainer.** It is an obstacle like the others, and D-6 holds for it.
    `delivery-cannot-reach-trainer.test.ts` stays green unmodified.

### Open for the owner (not blocking acceptance)

- The numbers only: the pace share (0.3 to 0.45), the 20 m pull-out and the 180 m stretch, *the
  author's proposal*, to be tuned after a tablet ride (the owner's ruling, 2026-12-17).

## Consequences

### What this enables

- A Delivery town has cars driving on its roads, as an ordinary ride's does, from one model with
  one set of rates.
- The cars that can cost a point are the ones that show lights and are announced: the car pulling
  out and the slow car ahead. A rider can tell a hazard from traffic by sight, by word and by sound.
- The scenery traffic changes nothing about a round's score, fairness or difficulty. The slow car
  changes which moving hazards a level draws, never how many, and phase 4 sweeps it for fairness.

### What this costs

- Fewer cars in a round than on the same road on an ordinary ride. Every obstacle stretch and every
  left-side parcel stop drops the cars that would cross it. Phase 1 reports how many survive.
- A rider who steers into the left lane sees themselves eased back to the middle for a moment
  while a car passes.
- Traffic stands still during a crash stop and moves faster during the payout, because it is
  distance-driven.
- A second place draws moving cars: the Delivery belt, beside the parked cars' belt. The pose
  function (`deliveryCarPose`) is shared, so the two cannot drift apart in how a car looks.

### Constraints this places on other work

- A new obstacle kind states its reach as D-2.2 needs it, or the Phase 1 sweep goes red.
- A change to `moving-cars.ts`' rates or gaps changes a round's traffic too. That is intended.
- Raising `MOVING_CARS_MAX` must still keep D-4.2's twenty-instance bound.

## What would make this ADR wrong

- If the owner meant the cars to be dodged for points, option D is the answer and D-1 is reversed
  by a superseding ADR.
- If D-2's drops leave a level with almost no traffic, the rule for houses (D-2.3) is the first one
  to narrow, and that is a superseding ADR, not an edit.
- If the tablet reading in phase 2 shows the extra instances cost frames, D-4 is revisited before
  merge, never by raising a ceiling without the owner.
- If a tablet ride shows the slow car is caught too soon or too late to steer round at the pace and
  warning of D-10.2 and D-10.4, those numbers are tuned; that is a change of constants, not of this
  decision. Making it scenery again, or scoring something other than a contact, needs a superseding
  ADR.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-22** — **D-2's list of why a car is missing from a round is four short of the code.**
  Building phase 1 ([#4553](https://github.com/openzigs/onyourleft/issues/4553)) and its review
  found cases that D-1.3 and D-2 promise against and no rule of D-2 names. Each only **drops** a car
  the model would place, so D-2.6 holds, and each is a function of the route and of what the round
  placed at its start, so D-3 holds. `apps/web/src/game/delivery/traffic.ts` has them:
  1. **The ease itself is clear of obstacles.** D-1.3 says the rules of D-2 keep every hazard out of
     the eased rider's way. D-2.2 does not quite: a car can meet the rider just past an obstacle and
     have them still eased while beside it. Such a car is dropped.
  2. **The gap to a car is measured in plan.** On a tight bend a car's straight box reaches further
     than its lane does, and near the turn of an out-and-back a car of the way back is on the rider's
     own half. A car that would come within `MOVING_CAR_CLEAR_METRES` of the rider's drawn middle in
     any lane is dropped, wherever along the route it is.
  3. **The route's own ends.** On a route that is not a loop, a car that comes onto the route, or
     leaves it, while the rider is eased for it is dropped, so that they do not move for a car that
     is not there.
  4. **A house that must not get a parcel** (`ride-round.ts` §`DeliveryRide.noDeliveryTargets`,
     [#2365](https://github.com/openzigs/onyourleft/issues/2365)) has D-2.3's clear stretch as every
     house on the round's list has it, for oncoming and crossing cars alike. Its sign says not to
     throw, and a car between the eye and the sign would hide it.

  Accepted by the coordinator on 2026-12-22, under the owner's delegation of that date for ordinary
  ADRs. The oncoming cars that survive on each road, measured with all four, are in pull request
  [#4633](https://github.com/openzigs/onyourleft/pull/4633).
