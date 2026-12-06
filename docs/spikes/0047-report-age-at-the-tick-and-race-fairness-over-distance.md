# Spike 0047: Report age at the tick, and what a rider's distance from the instance does to a race

- **Date measured**: **2026-12-05.** Every figure below was produced on that day by the tool in §2,
  except the round trips, which are inputs (§2.2)
- **Issue**: [#3751](https://github.com/openzigs/onyourleft/issues/3751). Parent
  [#16](https://github.com/openzigs/onyourleft/issues/16)
- **Harness**: `apps/instance/tools/report-age-run.ts` at commit **`767a307cf`**, run by
  `apps/instance/tools/report-age.ts`. Later commits change comments in it and add test cases, and
  nothing it computes. The room is `apps/instance/src/room/core/` as it is on `main`
  at `3360cff8d`, unchanged
- **Status of this document**: a **spike write-up**. It decides nothing. §8 is a recommendation, and
  the decision is the owner's, to be recorded on #16

> ## ⚠️ What this does NOT do
>
> **No network was measured.** #3751 allows two methods: riders run from three regions against the
> hosted box, *"or with a delay added per rider on one machine"*. This is the second. Each rider's
> round trip is an **input**, taken from the figures #3751 quotes as read on 2026-12-04, and
> measuring them is [#3516](https://github.com/openzigs/onyourleft/issues/3516)'s. The hosted box
> was not touched.
>
> **The clock is virtual.** The room core reads no clock (every call takes the room's time), so the
> races were run as fast as the machine would go, with the tick exactly on time. A real room's tick
> is a little late (spike 0037: 12 ms at p99 on loopback) and a real client's timer is not exact.
> Neither is in these figures.
>
> **The riders are a model.** They are identical, they ride one power trace, and they do not watch
> each other. §2.3 says what the model assumes and §9 what that leaves out.
>
> **Nothing in the room changed.** The uniform input delay of §5 is a model standing in front of
> the room, built from the room's own `clock.ts` and `judgeReport`. No product code is in this pull
> request beyond the tool and its test.

---

## 1. Headline

1. **A report's age at its tick is the rider's one-way delay plus 0 to 500 ms**, as #3751 says. For
   a 10 ms round trip it was **270 / 507 ms** (p50 / p99); for 100 ms, **314 / 552 ms**; for 250 ms,
   **374 / 626 ms** (§3).
2. **Distance alone moved the finish by a few hundredths of a second, under the tenth a result is
   published to.** Between identical riders at 10 and 250 ms, with drafting off, the farther rider
   finished **0.032 s to 0.037 s later on average (0.45 m to 0.52 m)** when only the report's way up
   counted, and **0.076 s to 0.080 s (1.06 m to 1.12 m)** when the rider was answering a frame, so
   that the whole round trip counted (§4.1). Each pair of figures is the 250 ms rider against each
   of two riders at 10 ms.
3. **With drafting on, which is a room's default, the sign turned over.** The farther rider
   finished **0.008 s to 0.017 s earlier** on average: a rider whose sprint lands a
   tick late sits in the draft of those whose sprint landed, and comes past (§4.2).
4. ⚠️ **The spread is several times the mean, and distance is not what makes it.** Two identical
   riders at the **same** 10 ms round trip finished **0.124 s apart (one standard
   deviation)** with drafting off, and at least a tenth apart in **15.6 % of races**. A
   change of power takes effect at the next tick, so most gaps are either nothing or most of a
   tick's worth of sprint, and which one a rider gets depends on where their reports fall against
   the tick (§6). Between those two riders 72.3 % of races were level, 15.6 % a tenth or more
   apart, and the other 12.1 % apart by something under a tenth. Distance only moves the odds:
   from 15.6 % of races a tenth or more apart to about 20 %.
5. ⚠️ **The uniform input delay, read as #3751 words it, equalises nobody.** `clock.ts` maps a
   report's time by the fastest delivery it has seen, so a mapped time is about when the report
   **arrived**. "At least 300 ms before the tick, in mapped time" made every rider's power 300 ms
   older and did not reduce the gap between near and far: **0.040 s to 0.042 s** against
   0.032 s to 0.037 s (§5.1).
6. ⚠️ **And it gives a modified client what the room withholds today.** A client that backdates
   its reports by 300 ms (stamps them 300 ms older than they are), well inside the 5 000 ms that
   `DEFAULT_REPORT_SLACK.lateMs` allows a late stamp, escaped the delay whole: its
   reports were **51 to 559 ms** old at the tick against an honest rider's **351 to 854 ms**, and
   it finished **0.095 s (1.33 m) ahead** on average, first in **42.5 %**
   of races against 8.4 %. In the room as it is, the same client gained nothing
   (+0.003 s, standard error 0.004 s), because the room rides the latest admitted report and never reads its time
   for anything but admission (§5.3).
7. **A delay by the instant a report was truly sent does equalise the way up** (+0.001 s to +0.003 s),
   but the room cannot know that instant. It would have to estimate each rider's one-way delay,
   which the room protocol has no message for, and a client that overstated its delay would gain
   as in item 6. It does nothing for the way down (§5.2).
8. **Recommendation: (a), leave it.** §8 gives the figure a result screen could state, and the
   questions for the owner.

---

## 2. The method

### 2.1 What ran

| | |
|---|---|
| Room | `createRoom` from `apps/instance/src/room/core/room.ts`: a `race`, flat, `hoods`, countdown 0, ticked every 1 000 ms (`FRAME_INTERVAL_MS`) |
| Riders | Each sends a report every 500 ms (`REPORT_INTERVAL_MS`) at a phase of its own against the tick, drawn once a race from the seed. Its clock counts from two to four hours away from the room's |
| Network | Half the rider's round trip each way, plus a jitter of 0 to 10 ms drawn for each message |
| Which report a tick rode | **Read back from the room**: a rider's own frame carries `ackSequence`, the last report the room admitted from them, and the coasting flag when it had none |
| Report age | The tick's time less the instant that report was **sent** |
| A finish | `finishedAtTicks` from the room's view: where inside its tick the rider crossed the line |
| Machine | Not an input. The clock is virtual, so no figure here depends on what ran it |

### 2.2 The inputs

| | |
|---|---|
| Round trips | **10, 100 and 250 ms** (#3751's three), with a second rider at 10 ms as the control: two riders at the same distance. §3 adds 30, 75 and 225 ms, the middles of the ranges #3751 quotes |
| Race | **11 530 m**: what one rider alone covers in **1 200 s** at the steady power, through the room |
| Riders | **75 kg** each. **250 W** steady, varied by up to 10 % either way each second on one trace the whole field shares (from the race's seed). **800 W** from the sprint's cue to the line |
| The sprint | Cued by the tick on which the room first holds a rider within **200 m** of the line, plus a part of a second from the seed, so that it does not fall on the tick. It took the field from 9.6 m/s to **14.0 m/s** at the line: 4.4 m/s, where #3751's arithmetic assumes 3 |
| Races | **1 000** for each row, seeds 1 to 1 000, each with its own phases, trace and cue. #3751 asks for at least 20; §4.3 gives a run of 20 by itself |
| Input delay | *D* = **300 ms** (#3751's proposal) |

### 2.3 Two cues for the sprint, because they answer different questions

- **`clock`**: every rider starts the sprint at the same true instant, as if all heard one shout.
  Only the report's way **up** to the room separates a near rider from a far one. This is #3751's
  own arithmetic: *"a change of power takes effect up to about 125 ms later"*.
- **`frame`**: each rider starts that long after the tick's frame **reaches** them, as a rider does
  who answers what the screen shows. The way down counts too, so the **whole round trip** separates
  them.

A real sprint is somewhere between: a rider sprints from a mark on their own screen, which the
client draws from its own simulation and corrects toward the room's frames (ADR 0028 D-2).

---

## 3. Measurement 1: report age at the tick, for each rider

Six riders in one race, 200 races, drafting off. A rider's phase is fixed for a race, so its age is
nearly the same on every tick of that race, and the spread below is over races. That is why p50
wanders by some tens of milliseconds between rows: it is the median of 200 phases.

| Round trip | One way | Age p50 | Age p99 | Least | Most | Ticks coasted |
|--:|--:|--:|--:|--:|--:|--:|
| 10 ms | 5 ms | 229 ms | 508 ms | 8 ms | 514 ms | 0 |
| 30 ms | 15 ms | 236 ms | 514 ms | 19 ms | 524 ms | 0 |
| 75 ms | 37.5 ms | 314 ms | 536 ms | 40 ms | 546 ms | 0 |
| 100 ms | 50 ms | 300 ms | 554 ms | 54 ms | 558 ms | 0 |
| 225 ms | 112.5 ms | 341 ms | 613 ms | 113 ms | 622 ms | 0 |
| 250 ms | 125 ms | 398 ms | 624 ms | 128 ms | 634 ms | 0 |

The four riders of §4, over 1 000 races:

| Round trip | One way | Age p50 | Age p99 | Least | Most | Ticks coasted |
|--:|--:|--:|--:|--:|--:|--:|
| 10 ms | 5 ms | 270 ms | 507 ms | 7 ms | 514 ms | 0 |
| 10 ms | 5 ms | 258 ms | 504 ms | 6 ms | 514 ms | 0 |
| 100 ms | 50 ms | 314 ms | 552 ms | 51 ms | 559 ms | 0 |
| 250 ms | 125 ms | 374 ms | 626 ms | 126 ms | 634 ms | 0 |

**It is the arithmetic #3751 gives.** The least age is the one-way delay (a report that arrived just
before its tick) and the most is the one-way delay plus the 500 ms between reports and the jitter.
No rider was coasted on any tick: with reports 500 ms apart and ticks 1 000 ms apart, a tick always
has one.

---

## 4. Measurement 2: finish gaps between identical riders

A gap is the second rider's finish less the first's: **positive when the farther rider crossed the
line later.** "Level" is the two crossing at the same instant to the last digit, which identical
riders do whenever their sprints land on the same tick. The standard error is of the mean, over the
1 000 races. Riders 0 and 1 are both at 10 ms.

### 4.1 Drafting off: the timing by itself

Sprint cued by the `clock`, so only the way up counts:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **+0.005 s** | 0.004 s | 0.124 s | +0.07 m | −0.39 / +0.62 s | 14.5 % | 13.2 % | 72.3 % | 15.6 % | 0.31 / 0.33 s |
| 10 ms / 100 ms (riders 0, 2) | **+0.013 s** | 0.004 s | 0.133 s | +0.19 m | −0.64 / +0.57 s | 16.6 % | 12.9 % | 70.5 % | 18.0 % | 0.32 / 0.34 s |
| 10 ms / 250 ms (riders 0, 3) | **+0.037 s** | 0.004 s | 0.138 s | +0.52 m | −0.44 / +0.62 s | 21.9 % | 11.1 % | 67.0 % | 20.7 % | 0.32 / 0.36 s |
| 10 ms / 100 ms (riders 1, 2) | **+0.009 s** | 0.004 s | 0.131 s | +0.12 m | −0.75 / +0.37 s | 16.3 % | 13.8 % | 69.9 % | 17.8 % | 0.32 / 0.34 s |
| 10 ms / 250 ms (riders 1, 3) | **+0.032 s** | 0.004 s | 0.135 s | +0.45 m | −0.50 / +0.63 s | 22.4 % | 12.2 % | 65.4 % | 20.2 % | 0.32 / 0.34 s |
| 100 ms / 250 ms (riders 2, 3) | **+0.024 s** | 0.004 s | 0.142 s | +0.33 m | −0.36 / +0.96 s | 20.0 % | 13.8 % | 66.2 % | 20.6 % | 0.32 / 0.35 s |

Sprint cued by a `frame`, so the round trip counts:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **+0.005 s** | 0.004 s | 0.126 s | +0.07 m | −0.70 / +0.62 s | 14.8 % | 13.3 % | 71.9 % | 15.9 % | 0.31 / 0.33 s |
| 10 ms / 100 ms (riders 0, 2) | **+0.032 s** | 0.004 s | 0.137 s | +0.44 m | −0.70 / +0.63 s | 20.5 % | 10.7 % | 68.8 % | 20.1 % | 0.32 / 0.35 s |
| 10 ms / 250 ms (riders 0, 3) | **+0.080 s** | 0.005 s | 0.150 s | +1.12 m | −0.70 / +0.78 s | 32.1 % | 7.0 % | 60.9 % | 29.0 % | 0.32 / 0.36 s |
| 10 ms / 100 ms (riders 1, 2) | **+0.027 s** | 0.004 s | 0.137 s | +0.38 m | −0.75 / +0.63 s | 19.8 % | 11.5 % | 68.7 % | 19.7 % | 0.32 / 0.35 s |
| 10 ms / 250 ms (riders 1, 3) | **+0.076 s** | 0.005 s | 0.148 s | +1.06 m | −0.50 / +0.78 s | 32.4 % | 8.5 % | 59.1 % | 28.2 % | 0.32 / 0.34 s |
| 100 ms / 250 ms (riders 2, 3) | **+0.049 s** | 0.005 s | 0.146 s | +0.68 m | −0.35 / +0.75 s | 24.9 % | 11.1 % | 64.0 % | 23.5 % | 0.32 / 0.36 s |

- **The mean that distance produced** is the 10 / 250 rows: **0.032 s to 0.037 s, 0.45 m to 0.52 m**
  on the way up alone, and **0.076 s to 0.080 s, 1.06 m to 1.12 m** on the round trip. #3751's
  estimate for the way up, for a sprint that adds 3 m/s, was about 0.03 s and 0.4 m.
- **It does not exceed a tenth of a second.** Both means are under 0.1 s, so on average the
  published result would not show it.
- ⚠️ **One race is not the average.** The spread is 0.135 s to 0.138 s between 10 and 250 ms, and
  0.124 s between the two riders at 10 ms. A gap of a tenth or more happened in
  15.6 % of races between riders at the same distance, 20.2 % to 20.7 % between 10 and
  250 ms on the way up, and 28.2 % to 29.0 % on the round trip. §6 says why it comes in lumps.
- **Finish order is decided by any gap at all**, not by a tenth (`finishOrder` sorts by the
  instant). On the round trip the nearer rider was first in 32.1 % to 32.4 % of races and the
  farther in 7.0 % to 8.5 %; between the two at 10 ms it was 14.5 % and
  13.2 %.

### 4.2 Drafting on: a room's default

The same field in a room that drafts its riders, which a room does unless whoever made it turned
that off. Four identical riders ride as a bunch, and the race is about 22 s shorter.

Cued by the `clock`:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **−0.000 s** | 0.001 s | 0.033 s | −0.01 m | −0.15 / +0.12 s | 14.0 % | 13.7 % | 72.3 % | 1.3 % | 0.08 / 0.10 s |
| 10 ms / 100 ms (riders 0, 2) | **−0.003 s** | 0.001 s | 0.035 s | −0.04 m | −0.13 / +0.14 s | 13.1 % | 16.5 % | 70.4 % | 1.4 % | 0.08 / 0.11 s |
| 10 ms / 250 ms (riders 0, 3) | **−0.008 s** | 0.001 s | 0.036 s | −0.12 m | −0.14 / +0.13 s | 11.1 % | 21.9 % | 67.0 % | 1.6 % | 0.08 / 0.12 s |
| 10 ms / 100 ms (riders 1, 2) | **−0.002 s** | 0.001 s | 0.034 s | −0.03 m | −0.13 / +0.13 s | 13.6 % | 16.5 % | 69.9 % | 1.0 % | 0.08 / 0.10 s |
| 10 ms / 250 ms (riders 1, 3) | **−0.008 s** | 0.001 s | 0.036 s | −0.12 m | −0.13 / +0.13 s | 12.3 % | 22.4 % | 65.3 % | 1.1 % | 0.08 / 0.10 s |
| 100 ms / 250 ms (riders 2, 3) | **−0.006 s** | 0.001 s | 0.037 s | −0.08 m | −0.13 / +0.13 s | 13.1 % | 20.7 % | 66.2 % | 1.9 % | 0.08 / 0.11 s |

Cued by a `frame`:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **−0.000 s** | 0.001 s | 0.034 s | −0.01 m | −0.18 / +0.11 s | 14.0 % | 14.0 % | 72.0 % | 1.1 % | 0.08 / 0.10 s |
| 10 ms / 100 ms (riders 0, 2) | **−0.007 s** | 0.001 s | 0.037 s | −0.10 m | −0.13 / +0.13 s | 11.2 % | 20.0 % | 68.8 % | 1.9 % | 0.08 / 0.11 s |
| 10 ms / 250 ms (riders 0, 3) | **−0.017 s** | 0.001 s | 0.038 s | −0.26 m | −0.18 / +0.09 s | 7.8 % | 31.3 % | 60.9 % | 2.2 % | 0.09 / 0.12 s |
| 10 ms / 100 ms (riders 1, 2) | **−0.006 s** | 0.001 s | 0.036 s | −0.09 m | −0.13 / +0.14 s | 11.6 % | 19.7 % | 68.7 % | 1.5 % | 0.08 / 0.11 s |
| 10 ms / 250 ms (riders 1, 3) | **−0.017 s** | 0.001 s | 0.039 s | −0.25 m | −0.14 / +0.09 s | 9.7 % | 31.2 % | 59.1 % | 1.8 % | 0.08 / 0.11 s |
| 100 ms / 250 ms (riders 2, 3) | **−0.011 s** | 0.001 s | 0.039 s | −0.16 m | −0.14 / +0.13 s | 11.3 % | 24.8 % | 63.9 % | 2.3 % | 0.09 / 0.12 s |

- **The farther rider finished earlier on average**, by 0.008 s on the way up and
  0.017 s on the round trip. A rider whose sprint lands a tick late is, for that tick,
  behind riders who are sprinting, and the draft model gives them shelter the leaders do not have.
- **Everything is about a quarter the size.** The spread is 0.036 s, and a gap of a tenth or
  more happened in about 1.1 % to 2.2 % of races. The draft pulls identical riders back together.
- ⚠️ **This is four identical riders who do not react to each other.** It shows the direction the
  draft pushes a timing gap, not what a field of real riders does with it.

### 4.3 Twenty races, as #3751 asks at the least

A **separate run** of three riders at 10, 100 and 250 ms, seeds 1 to 20, cued by the `clock`. These
are not the first 20 races of the tables above: a rider's phases are drawn from the race's seed
and the rider's place in the field, so the 250 ms rider here, third of three, does not ride the
races of the 250 ms rider there, fourth of four.

Drafting off:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 100 ms | **+0.043 s** | 0.024 s | 0.106 s | +0.60 m | −0.01 / +0.31 s | 15.0 % | 5.0 % | 80.0 % | 15.0 % | 0.30 / 0.31 s |
| 10 ms / 250 ms | **+0.117 s** | 0.034 s | 0.154 s | +1.63 m | −0.06 / +0.35 s | 40.0 % | 10.0 % | 50.0 % | 40.0 % | 0.31 / 0.35 s |
| 100 ms / 250 ms | **+0.074 s** | 0.032 s | 0.141 s | +1.03 m | −0.06 / +0.35 s | 30.0 % | 15.0 % | 55.0 % | 25.0 % | 0.31 / 0.35 s |

Drafting on:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 100 ms | **−0.016 s** | 0.009 s | 0.040 s | −0.24 m | −0.12 / +0.00 s | 5.0 % | 15.0 % | 80.0 % | 10.0 % | 0.12 / 0.12 s |
| 10 ms / 250 ms | **−0.032 s** | 0.010 s | 0.044 s | −0.48 m | −0.11 / +0.03 s | 5.0 % | 45.0 % | 50.0 % | 10.0 % | 0.10 / 0.11 s |
| 100 ms / 250 ms | **−0.016 s** | 0.009 s | 0.042 s | −0.24 m | −0.11 / +0.06 s | 15.0 % | 30.0 % | 55.0 % | 5.0 % | 0.09 / 0.11 s |

⚠️ **In these 20, drafting off, the 250 ms rider's mean gap to the 10 ms rider was 0.117 s, over a
tenth.** Its standard error is 0.034 s, and twenty races cannot place a mean of a few hundredths:
eight more sets of 20 (`--seed 21`, `41` and so on to `161`) gave 0.065, 0.043, 0.063, 0.012,
0.034, 0.056, 0.016 and 0.047 s. That is why the tables above are of 1 000. It is also what a
rider would see: over one evening's races a far rider can look a tenth behind, or level.

---

## 5. Measurement 3: a uniform input delay

The proposal: the room simulates each tick from the latest report at least *D* = 300 ms old, so
that every rider under *D* one way is treated alike. Two readings of "old" were modelled, drafting
off, sprint cued by the `clock` unless a table says otherwise.

### 5.1 By the report's mapped time, which is what the room has

`clock.ts` keeps, for each connection, the smallest `arrival − atMs` it has seen, and maps a
report's time onto the room's clock with it. So a mapped time is the report's send time **plus the
fastest delivery seen**: about when it arrived. A report's distance travelled is exactly what the
mapping removes.

| Round trip | One way | Age p50 | Age p99 | Least | Most | Ticks coasted |
|--:|--:|--:|--:|--:|--:|--:|
| 10 ms | 5 ms | 560 ms | 801 ms | 306 ms | 810 ms | 0 |
| 10 ms | 5 ms | 570 ms | 801 ms | 306 ms | 810 ms | 0 |
| 100 ms | 50 ms | 589 ms | 845 ms | 351 ms | 856 ms | 0 |
| 250 ms | 125 ms | 677 ms | 918 ms | 426 ms | 929 ms | 0 |

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **+0.002 s** | 0.004 s | 0.130 s | +0.03 m | −0.35 / +0.35 s | 14.6 % | 15.6 % | 69.8 % | 17.9 % | 0.31 / 0.33 s |
| 10 ms / 100 ms (riders 0, 2) | **+0.015 s** | 0.004 s | 0.134 s | +0.22 m | −0.38 / +0.36 s | 17.6 % | 12.4 % | 70.0 % | 19.0 % | 0.32 / 0.34 s |
| 10 ms / 250 ms (riders 0, 3) | **+0.042 s** | 0.004 s | 0.137 s | +0.58 m | −0.35 / +0.36 s | 23.4 % | 10.3 % | 66.3 % | 21.4 % | 0.32 / 0.34 s |
| 10 ms / 100 ms (riders 1, 2) | **+0.013 s** | 0.004 s | 0.136 s | +0.18 m | −0.38 / +0.35 s | 18.6 % | 11.8 % | 69.6 % | 19.5 % | 0.32 / 0.34 s |
| 10 ms / 250 ms (riders 1, 3) | **+0.040 s** | 0.004 s | 0.140 s | +0.55 m | −0.37 / +0.36 s | 24.0 % | 10.8 % | 65.2 % | 21.7 % | 0.32 / 0.34 s |
| 100 ms / 250 ms (riders 2, 3) | **+0.026 s** | 0.004 s | 0.135 s | +0.37 m | −0.35 / +0.36 s | 19.5 % | 11.9 % | 68.6 % | 20.0 % | 0.32 / 0.34 s |

- **Every rider's power is 300 ms older**, and the far rider's is still 120 ms older than the near
  rider's.
- **The finish gap is not reduced**: 0.040 s to 0.042 s between 10 and 250 ms, against 0.032 s to 0.037 s
  with no delay.

### 5.2 By the instant it was truly sent, which the room does not have

The model knows when each report was sent; a room does not. This is the best that any scheme which
estimated each rider's one-way delay could do.

| Round trip | One way | Age p50 | Age p99 | Least | Most | Ticks coasted |
|--:|--:|--:|--:|--:|--:|--:|
| 10 ms | 5 ms | 552 ms | 795 ms | 300 ms | 799 ms | 0 |
| 10 ms | 5 ms | 558 ms | 798 ms | 300 ms | 799 ms | 0 |
| 100 ms | 50 ms | 543 ms | 795 ms | 300 ms | 799 ms | 0 |
| 250 ms | 125 ms | 545 ms | 796 ms | 300 ms | 799 ms | 0 |

Cued by the `clock`:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **+0.001 s** | 0.004 s | 0.128 s | +0.02 m | −0.35 / +0.35 s | 14.3 % | 15.7 % | 70.0 % | 17.4 % | 0.31 / 0.33 s |
| 10 ms / 100 ms (riders 0, 2) | **−0.001 s** | 0.004 s | 0.134 s | −0.01 m | −0.36 / +0.36 s | 14.2 % | 15.3 % | 70.5 % | 18.6 % | 0.32 / 0.34 s |
| 10 ms / 250 ms (riders 0, 3) | **+0.003 s** | 0.004 s | 0.134 s | +0.04 m | −0.36 / +0.36 s | 15.0 % | 16.3 % | 68.7 % | 18.9 % | 0.32 / 0.34 s |
| 10 ms / 100 ms (riders 1, 2) | **−0.002 s** | 0.004 s | 0.135 s | −0.03 m | −0.35 / +0.35 s | 15.3 % | 15.0 % | 69.7 % | 19.0 % | 0.32 / 0.33 s |
| 10 ms / 250 ms (riders 1, 3) | **+0.001 s** | 0.004 s | 0.131 s | +0.02 m | −0.34 / +0.35 s | 15.4 % | 15.3 % | 69.3 % | 17.9 % | 0.31 / 0.33 s |
| 100 ms / 250 ms (riders 2, 3) | **+0.004 s** | 0.004 s | 0.133 s | +0.05 m | −0.36 / +0.35 s | 14.6 % | 14.4 % | 71.0 % | 18.7 % | 0.32 / 0.33 s |

Cued by a `frame`:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **+0.004 s** | 0.004 s | 0.127 s | +0.05 m | −0.35 / +0.35 s | 14.4 % | 15.0 % | 70.6 % | 17.1 % | 0.31 / 0.33 s |
| 10 ms / 100 ms (riders 0, 2) | **+0.016 s** | 0.004 s | 0.135 s | +0.22 m | −0.36 / +0.36 s | 17.2 % | 12.7 % | 70.1 % | 19.1 % | 0.32 / 0.34 s |
| 10 ms / 250 ms (riders 0, 3) | **+0.042 s** | 0.004 s | 0.141 s | +0.59 m | −0.36 / +0.36 s | 23.6 % | 11.4 % | 65.0 % | 22.6 % | 0.32 / 0.34 s |
| 10 ms / 100 ms (riders 1, 2) | **+0.012 s** | 0.004 s | 0.129 s | +0.17 m | −0.34 / +0.35 s | 16.9 % | 12.2 % | 70.9 % | 17.6 % | 0.31 / 0.33 s |
| 10 ms / 250 ms (riders 1, 3) | **+0.039 s** | 0.004 s | 0.128 s | +0.54 m | −0.34 / +0.35 s | 22.2 % | 9.1 % | 68.7 % | 18.7 % | 0.32 / 0.33 s |
| 100 ms / 250 ms (riders 2, 3) | **+0.026 s** | 0.004 s | 0.128 s | +0.37 m | −0.36 / +0.35 s | 18.0 % | 10.4 % | 71.6 % | 17.9 % | 0.31 / 0.34 s |

Cued by the `clock`, drafting on:

| Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 10 ms / 10 ms (riders 0, 1) | **−0.002 s** | 0.001 s | 0.035 s | −0.02 m | −0.12 / +0.14 s | 13.5 % | 16.5 % | 70.0 % | 1.2 % | 0.08 / 0.10 s |
| 10 ms / 100 ms (riders 0, 2) | **+0.000 s** | 0.001 s | 0.034 s | +0.00 m | −0.13 / +0.14 s | 14.4 % | 15.1 % | 70.5 % | 0.9 % | 0.08 / 0.10 s |
| 10 ms / 250 ms (riders 0, 3) | **−0.001 s** | 0.001 s | 0.035 s | −0.02 m | −0.14 / +0.13 s | 15.1 % | 16.2 % | 68.7 % | 1.3 % | 0.08 / 0.10 s |
| 10 ms / 100 ms (riders 1, 2) | **+0.002 s** | 0.001 s | 0.035 s | +0.03 m | −0.12 / +0.12 s | 16.0 % | 14.3 % | 69.7 % | 1.7 % | 0.08 / 0.11 s |
| 10 ms / 250 ms (riders 1, 3) | **+0.000 s** | 0.001 s | 0.034 s | +0.01 m | −0.11 / +0.12 s | 15.8 % | 14.9 % | 69.3 % | 1.1 % | 0.08 / 0.10 s |
| 100 ms / 250 ms (riders 2, 3) | **−0.001 s** | 0.001 s | 0.035 s | −0.02 m | −0.15 / +0.12 s | 14.0 % | 15.0 % | 71.0 % | 1.6 % | 0.08 / 0.11 s |

- **It equalises the way up.** Every rider's age is 300 to 800 ms whatever their distance, and the
  10 / 250 mean is +0.001 s to +0.003 s, inside its standard error of 0.004 s.
- **It does nothing for the way down.** Answering a frame, the farther rider is still
  0.039 s to 0.042 s behind: the frame reached them later, and no delay on the way up changes that.
- **The spread is as it was** (0.128 s between the two riders at 10 ms). The delay moves
  everybody's tick, and the lumps of §6 with it.

### 5.3 What it costs

1. **Everyone's own power takes effect 300 ms later.** Age at the tick goes from 6 to 514 ms for
   the nearest rider to 300 to 800 ms (the tables above). The rider's own screen is the client's
   simulation and stays instant; what moves is how far the room's answer trails it, and so how far
   a correction pulls.
2. ⚠️ **By mapped time, a client that shifts its timestamps escapes it.** Two riders at 100 ms, one
   honest and one whose reports after the first are backdated by 300 ms, that is stamped 300 ms
   older than they are (marked `*`). The first report sets the clock; every later one maps 300 ms
   older and is still far inside the 5 000 ms the room allows a late stamp (`lateMs`; `earlyMs` is
   for a stamp in the future, and plays no part here).

   | Round trip | One way | Age p50 | Age p99 | Least | Most | Ticks coasted |
   |--:|--:|--:|--:|--:|--:|--:|
   | 100 ms | 50 ms | 605 ms | 846 ms | 351 ms | 854 ms | 0 |
   | 100 ms* | 50 ms | 299 ms | 550 ms | 51 ms | 559 ms | 0 |

   | Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
   |---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
   | 100 ms / 100 ms* (riders 0, 1) | **−0.095 s** | 0.005 s | 0.146 s | −1.33 m | −0.37 / +0.67 s | 8.4 % | 42.5 % | 49.1 % | 31.7 % | 0.32 / 0.35 s |

   The same two riders in the room as it is, with no delay:

   | Pair | Mean gap | Standard error | Spread (SD) | Mean, as distance | Largest, each way | Nearer first | Farther first | Level | A tenth or more | Size at p95 / p99 |
   |---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
   | 100 ms / 100 ms* (riders 0, 1) | **+0.003 s** | 0.004 s | 0.136 s | +0.05 m | −0.36 / +1.37 s | 14.2 % | 14.5 % | 71.3 % | 16.2 % | 0.31 / 0.33 s |

   **Today the timestamp buys nothing**, because rule 1 rides the latest admitted report and reads
   `atMs` only to admit it. With the delay, a backdate of *B* buys the least of *B*, *D* and
   `lateMs`: up to the whole of *D*, for any *D* within `lateMs`, and nothing beyond *D*, because
   the latest report to arrive then already qualifies. So bringing `lateMs` down to *D* takes
   nothing back (§8). That is the warning in `clock.ts` (*"a client decides its own timeline"*) made into a
   figure: **0.095 s, 1.33 m, on average**, more than twice what 240 ms of round
   trip cost in §4.1.
3. **By send time, the room needs something it does not have.** No message of the room protocol
   measures a rider's delay, and the room core is handed none. The adapter's WebSocket ping could
   time a round trip, which is not a one-way delay, and whatever is measured is answered by the
   client: one that answered slowly would look far away and have its reports treated as older
   than they are. That was not modelled; it is the same gain as item 2 by another door.

---

## 6. Why most gaps are nothing, or a whole tick's worth

The room rides one report a tick. A rider who starts a sprint sends their first sprint report
within 500 ms; it arrives a one-way delay later; and it is ridden from the **next tick**. Two
identical riders either have that report in before the same tick, and finish level, or one of them
misses it and sprints **one whole second late**. Here that second was worth about 0.33 s, some
4.6 m, at the line.

- That is why **about 70 % of pairs finish level** and most of the rest are about a third of a
  second apart, rather than everybody being a few hundredths apart.
- **It is not every gap.** In §4.1's `clock` table, the share of races with a gap that was not
  nothing and was under a tenth was **12.1 %** between the two riders at 10 ms and **12.3 % to
  14.4 %** between 10 and 250 ms (100 % less the "Level" and "A tenth or more" columns). Those
  gaps ran from under 0.001 s to 0.095 s, half of them under about 0.03 s, and the gaps of a tenth
  or more sat between 0.27 s and 0.33 s for eight in ten of them. The small ones were counted and
  not traced to a cause. The likely one is that two riders at different phases have the room ride
  slightly different samples of the varying power before the sprint, even when their sprints land
  on the same tick.
- **Distance changes the odds of missing the tick, not the size of the miss.** A rider 120 ms
  farther one way misses about 120 times in 1 000 more often. 0.12 × 0.33 s is the 0.04 s of §4.1.
- **A rider at the same distance misses it too**, by phase alone: that is the control pair.
- The few gaps beyond a tick (the "largest" columns of §4.1) are riders whose reports arrive right
  on the tick, so that the jitter decides from second to second which of two reports is ridden.
  The room then rides an uneven sample of a varying power. It is rare and it is not distance.

---

## 7. The answer #3751 asks for

| | Way up only (`clock`) | Round trip (`frame`) |
|---|--:|--:|
| Mean finish gap, 10 against 250 ms, drafting off | **0.032 s to 0.037 s**, 0.45 m to 0.52 m | **0.076 s to 0.080 s**, 1.06 m to 1.12 m |
| Its spread (one standard deviation) | 0.135 s to 0.138 s | 0.148 s to 0.150 s |
| The same, drafting on | −0.008 s, spread 0.036 s | −0.017 s, spread 0.038 s to 0.039 s |
| Does the mean exceed the tenth a result is published to? | **No** over 1 000 races. One set of 20 did, at 0.117 s (§4.3) | **No** |
| Two riders at the same distance: spread, and share of races a tenth or more apart | 0.124 s, 15.6 % | 0.126 s, 15.9 % |

---

## 8. Recommendation, for the owner

**(a): leave it, and say on the result screen that small gaps are within the room's timing.**

- Distance costs a far rider a few hundredths of a second on average, under what a result shows,
  and with drafting on it does not cost them at all.
- The delay as proposed does not do what it is for (§5.1), costs every rider 300 ms, and opens an
  advantage to a modified client that the room does not offer today (§5.3). The reading that does
  work needs a delay estimate the protocol cannot make and the client could bend (§5.2).
- A regional limit, (c), would cut the mean (10 against 100 ms was 0.009 s to 0.013 s) and leave the
  spread, which is the larger thing, untouched.

**The figure a result screen could state.** Between identical riders at the same distance the gap
was within **0.31 s in 95 % of races and 0.33 s in 99 %** with drafting off, and
within **0.08 s and 0.10 s** with it on. ⚠️ The figure depends on the
sprint: it is one tick of the difference between sprinting and not, and a harder sprint from a
lower speed is worth more.

**Questions for the owner**, each with a recommendation:

1. **(a), (b) or (c)?** Recommended: **(a)**. It agrees with the ruling of 2026-12-04 on #16 (*"No
   input-delay fairness scheme for the beta"*) and extends it past the beta.
2. **If (a), what does the result screen say, and from what figure?** Recommended: one sentence on
   a race's result, *"Gaps under half a second are within the room's timing"*, as its own issue.
   0.33 s was the 99 % figure for this sprint, and half a second leaves room for a harder one.
   Nothing is built here.
3. **Should the lumps of §6 have an issue of their own?** They are the larger effect and distance
   has nothing to do with them: the room rides one report a tick, so a change of power waits up to
   a second. Riding each half of a tick from its own report would halve that, and is a change to
   ADR 0028 D-2 rule 1 and ADR 0037 D-4, so it needs an ADR. Recommended: **file it as a question,
   not for the beta.** It was not measured here.

**If the owner chooses (b) instead**, #3751 asks for the ADR to be its own issue, and this is what
it would have to say:

- **ADR 0037 D-4, points 1 to 3**: unchanged in rate (2 Hz in, 1 Hz out). Point 1's *"its position
  is the one that counts"* would hold, but the position would be of power at least *D* old.
- **ADR 0028 D-2 rule 1**: *"latest report admitted since the previous tick"* (as `room.ts` has
  it) would become "latest admitted report at least *D* old". The window on `atMs`, which is today
  only a guard against a stale replay, would start to decide **when a rider's power counts**.
  ⚠️ **Lowering `DEFAULT_REPORT_SLACK.lateMs` does not close that.** A client that backdates by *B*
  gains the least of *B*, *D* and `lateMs`, so with `lateMs` at *D* a backdate of *D* still
  escapes the whole delay: through this pull request's `createInputDelay` at `lateMs: 300`, a
  report backdated by 300 ms is admitted and handed to the next tick with no wait, where an honest
  one waits 300 ms (`report-age.test.ts` §"is still escaped whole with `lateMs` brought down to
  the delay"). `lateMs` would have to come down to about the jitter a path is allowed, some tens
  of milliseconds, and that refuses honest reports on a bad path. So a (b) ADR has to **drop the
  mapped reading** and take a report's age from something the client's stamp cannot move (§5.2),
  which is the next item.
- **The protocol**: a way for the room to measure a rider's one-way delay, which is a new message
  and a new `PROTOCOL_VERSION`, and a rule for a client that answers it slowly.

---

## 9. What this leaves out

- **Real networks.** Delay here is a constant plus an even jitter. A real path has loss,
  retransmission and bursts, which make a report late by far more than 10 ms now and then. The
  round trips themselves are #3516's to measure.
- **Real riders.** Identical riders on one trace isolate the room's timing. A real field differs
  by far more than a few hundredths of a second in every other way.
- **Real clients.** A client's report timer drifts against the room's tick, so a rider's phase
  wanders over a race instead of holding still. That spreads a rider's luck across the race; it
  does not change the odds.
- **A group ride**, which has no finish, and a **lap race**, whose finish is the race's own
  (ADR 0060). Neither was run.
- **The power trace matters to the spread.** One step a second, up to 10 % either way, is an
  assumption. A burstier trace widens the spread at every distance alike.

---

## 10. Repeating it

```bash
cd apps/instance
# §3
node tools/report-age.ts --rtt 10,30,75,100,225,250 --races 200 --no-drafting
# §4.1 and §4.2
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --no-drafting
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --no-drafting --sprint-on frame
node tools/report-age.ts --rtt 10,10,100,250 --races 1000
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --sprint-on frame
# §4.3
node tools/report-age.ts --rtt 10,100,250 --races 20 --no-drafting
node tools/report-age.ts --rtt 10,100,250 --races 20
# §5.1 and §5.2
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --no-drafting --delay 300 --delay-on mapped
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --no-drafting --delay 300 --delay-on sent
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --no-drafting --delay 300 --delay-on sent --sprint-on frame
node tools/report-age.ts --rtt 10,10,100,250 --races 1000 --delay 300 --delay-on sent
# §5.3
node tools/report-age.ts --rtt 100,100 --backdate 0,300 --races 1000 --no-drafting --delay 300 --delay-on mapped
node tools/report-age.ts --rtt 100,100 --backdate 0,300 --races 1000 --no-drafting
```

Each prints one JSON object, and the thirteen are in
`apps/instance/tools/results/report-age/`, named for their row. The same arguments give the same
object on every run: every draw is from the seed. A row of 1 000 races of four riders took about
seven minutes of one core with eight running at once, and about five minutes (295 s) run by
itself.
