# Spike 0052: why the slow frames of a town ride cluster on one stretch

- **Date measured**: **2026-12-23**, on a desktop computer. The tablet figures are read again from
  the three rides the maintainer's session made that day for
  [#4709](https://github.com/openzigs/onyourleft/issues/4709), with the owner's word for each.
  **Nothing was installed, run or profiled on the tablet for this write-up**
- **Issue**: [#4739](https://github.com/openzigs/onyourleft/issues/4739), under the showcase
  graphics epic [#4637](https://github.com/openzigs/onyourleft/issues/4637). Related:
  [#4709](https://github.com/openzigs/onyourleft/issues/4709) (the first minute in a dense town),
  [#4682](https://github.com/openzigs/onyourleft/issues/4682) (the soft shade, pull request #4711)
  and [#4714](https://github.com/openzigs/onyourleft/issues/4714) (how the shade comes and goes)
- **Number**: **0052.** `docs/spikes/` on `origin/main` `6e3fde396` holds files up to 0051, and no
  open pull request adds a file under `docs/spikes/` on 2026-12-23, so this takes the next free
  number (`SPIKE001`)
- **Read against**: `main` at `6e3fde396`. Module names below are that commit's
- **Status of this document**: a **spike write-up**. It records a measurement and what each way
  out would cost, and decides nothing (`docs/agents/conventions.md` §7). Which way out is taken is
  the owner's call
- **The place is not named.** The stretch is on a rider's own route, so no distance along it, no
  map and no picture of it is here. The raw readings stay on the machine that made them

> ## ⚠️ The answer in one paragraph
>
> **The stretch is where houses stand close on both sides of the road, and outside the town centre
> it is the dearest 40 m of the loop for the graphics chip. The soft shade of #4711 then
> added about 5 % to the chip's work on every frame of every realistic ride, and that is what the
> desktop count names as the change that brought the slow frames in.** Nothing more is _drawn_ there: the frame
> has fewer draw calls than the road before it and no more triangles. It costs more because more
> of the picture is house, which is dear per pixel. On a desktop the chip's time for a frame there
> is 14 to 18 % above the road either side in every build, and the build with the shade is 4 to 7 %
> above the build without it, there and everywhere else. #4713's change to the parked cars added
> nothing to the chip's work. **Not shown:** that the tablet's 83 ms frames follow from that 5 %.
> A desktop cannot show it, the tablet's one reading of the shade on against off was made elsewhere
> (§2), and one thing in the tablet's readings is not explained (§5). The tablet check that would settle it is written out in
> [validation 0002](../validation/0002-android-shell-and-game.md) Part AH, "#4739's rows", and
> needs the owner's word. What each way out would cost is §6.

## 1. What was measured on

| Item | Value |
|---|---|
| The tablet rides | The three 16-minute rides of #4709's comments of 2026-12-23: `main` at `596d436cd`, `b6873bffa` and `6e3fde396`, the real ride screen, a simulated rider at 165 W in a group ride, quality free. Their present times (`dumpsys SurfaceFlinger --latency`), the GPU's clock and the page's own frame times were kept; they are read again here, not taken again |
| The desktop | The pinned Chromium, headless, on the computer's own GPU through ANGLE (not SwiftShader), a 1280 × 800 window at a device pixel ratio of 1.66, so the game's canvas is 2124 × 1327, within one pixel row of the tablet's |
| What was ridden | The product, built with `vite build` and served with `vite preview`: the same route imported as a file, the realistic world, _Ride with a group_ on, the simulated rider at 165 W (`#/game?simulate=165&at=…`, `simulated-rider.ts` §`simulatedRiderFromHash`), with the route's real map data read from the published basemap as the app reads it |
| The builds | `596d436cd`, `627849909` (the commit before #4711 merged), `0b80fbec1` (#4711 merged, and nothing after it), `b6873bffa` (with #4712 and #4713) and `6e3fde396`. `apps/web`'s dependencies are the same in all five; each was built with the same installed packages |
| Draw calls and triangles | Counted at the WebGL entry points (`drawElements`, `drawArrays` and their instanced forms) by a script the page is handed before it loads. The product's code is not changed |
| The GPU's time for a frame | `EXT_disjoint_timer_query_webgl2`: one `TIME_ELAPSED` query from one animation frame to the next, so it holds every command the page sent for that frame. Read as the median over the frames of a piece of road |
| One thing not drawn | The same script lets a draw call through or drops it by its program, so one kind of thing can be left out of the frame and the chip's time read again |

⚠️ **The script and the driver are not committed.** They are about 150 lines for this reading only,
as #4713's profile was. The table above is enough to write them again. The two builds made for the
reading only (§3, "The shade's parts") each change one line of `shade-window.ts`
§`SHADE_RECEIVER_SAMPLES`: the flecks out is `0.5` in place of the call of `oylShadeNoise`, and the
read from above out is `vec2( 0.0 )` for `oylCover`.

⚠️ **The raw readings cannot be audited from this repository.** They, the script and the driver are
set up for a ride on a rider's own route, so they stay on the machine that made them and no
measurement branch is pushed, unlike spikes 0045 and 0046. A reader can check the arithmetic, the
commits and the code named here. The measured figures themselves can only be checked by measuring
again, and on another mapped town loop the shape is what to compare, not the milliseconds.

⚠️ **A desktop GPU's milliseconds are not the tablet's.** What carries over is the shape: which
piece of road costs more than its neighbours, and by what share a build costs more than another.

## 2. What the tablet's three rides say, read again

The issue counts frames over 67 ms in a stretch of 250 m: 1, 11 and 10 in the three builds. Read
more closely:

- **Nearly all of them fall in about 40 m of road and 5 seconds**: 10 of the 11 and 8 of the 10.
  In the two newer rides they start at the same second of the ride, to a tenth of a second. A
  simulated ride is the same ride each time, so that says the place and the moment are one thing,
  not which.
- **The frame did get slower there, not only cross a line.** In the 80 m about the cluster, of
  about 500 to 600 frames:

  | Build | Frames lasting 3 refreshes | 4 refreshes | 5 or more |
  |---|--:|--:|--:|
  | `596d436cd` | 5 | 5 | 1 |
  | `b6873bffa` | 14 | 14 | 10 |
  | `6e3fde396` | 13 | 6 | 8 |

  A frame of 4 refreshes is 66.7 ms and is not counted by "over 67 ms"; one of 5 is 83 ms and is.
  Over the whole measured part of the ride, frames of 4 refreshes went from 58 to 107 and 89, and
  frames of 5 from 5 to 22 and 22.

- **The page saw them, and was not busy.** The page's own frame callback came 4 to 6 refreshes
  apart 9 and 8 times in those 5 seconds of the newer rides (twice in the older one), and the
  browser logged
  no task of 50 ms or more in those seconds in any ride. So the page was kept waiting for its next
  frame by something after its own code.
- **The graphics chip was at its top clock** for 50 and 62 % of the frames of that 250 m in the
  newer rides and 58 % in the older one: among the highest of the loop in all three.
- **Not a shade refresh.** The shade was drawn again every 3 seconds there (24 m at the group's
  speed), and the late frames do not fall on those.
- ⚠️ **A beat that is not explained.** Within the cluster the late frames come 0.30 s apart, or
  twice or three times that, in 12 of the 15 gaps between them. See §5.
- **The shade on against off has been read on the tablet once, and not here.** #4709's comment of
  2026-12-23 ("Tablet run after #4711 and #4713") gives it at `b6873bffa`, on the harness page, two
  pairs in both orders: about 0.5 frames a second between them, and 1.57 % of frames over 33.4 ms
  with the shade against 1.21 % without. No frame over 67 ms fell on a shade refresh, and the page
  missed the epic's mark with the shade off too. Its limits: it is the harness page and not the ride
  screen, it is not this stretch, it is two pairs, and the side with the shade off keeps some of the
  shade's code, so it may read less than the shade's whole cost. It says the shade costs the tablet
  something small there. It does not say what the shade does on this stretch.

## 3. Counted on the desktop

Every figure is the median GPU time for a frame, in milliseconds, over the frames of a piece of
road. "The 40 m" is the cluster. A run is one ride; where a build was ridden twice both are given.

**The spread between two rides of one build**, from the three builds ridden twice below: up to
0.08 ms on the 40 m and up to 0.06 ms on the 300 m. A smaller difference between two single rides
is not a finding.

### The stretch against the road either side, by build

| Build | 80 m before | **The 40 m** | 80 m after | All 300 m | The 40 m over its neighbours |
|---|--:|--:|--:|--:|--:|
| `596d436cd` (the tablet's first ride) | 5.14, 5.19 | **5.67, 5.59** | 4.68, 4.65 | 4.86, 4.80 | 16 %, 14 % |
| `627849909` (just before #4711) | 5.06 | **5.74** | 4.69 | 4.89 | 18 % |
| `0b80fbec1` (#4711 merged) | 5.32 | **5.97** | 4.98 | 5.14 | 16 % |
| `b6873bffa` (the tablet's second ride) | 5.32, 5.31 | **5.98, 5.97** | 4.95, 4.93 | 5.10, 5.14 | 17 %, 17 % |
| `6e3fde396` (the tablet's third ride) | 5.43, 5.33 | **6.07, 5.99** | 4.99, 4.95 | 5.15, 5.15 | 16 %, 17 % |

- **The 40 m is 14 to 18 % dearer than the road either side in every build**, the first included.
- **It is not more to draw.** In the 40 m a frame is 47 to 49 draw calls and 119 000 to 135 000
  triangles; in the 80 m before it, 53 to 54 calls and 125 000 to 133 000 triangles. No build
  changes those counts beyond the shade's own passes.
- **#4711 is the step**: 5.74 to 5.97 in the 40 m and 4.89 to 5.14 over the 300 m, between two
  commits that differ by that merge alone. Across the tablet's first two builds it is 5.59 and
  5.67 to 5.97 and 5.98. That is **4 to 7 % more GPU time for a frame, at every place**. The step
  is 0.23 ms and more, about three times the spread.
- **#4713 is not**: `0b80fbec1` and `b6873bffa` read the same (5.97 and 5.97; 5.14 and 5.14). The
  parked cars' mesh holds the same corners as before, as that pull request says.

### What the 40 m has that its neighbours do not

`b6873bffa`, one kind of thing left out of the frame at a time. The figure is how much less the
chip spent than with everything drawn (5.31, 5.97 and 4.93).

| Left out | 80 m before | **The 40 m** | 80 m after |
|---|--:|--:|--:|
| The buildings, with their garden hedges and walls | 0.09 | **0.72** | 0.13 |
| The trees, shrubs and ferns, and the trees' far cards | 0.88 | **1.06** | 0.57 |
| The ground and the road | 2.31 | **2.29** | 2.31 |

- **The buildings are the difference.** They cost the chip 0.72 ms in the 40 m and about 0.1 ms
  either side. With them left out the 40 m is 5 % above its neighbours, not 17 %. In the picture
  there, houses stand close to the road on both sides and fill much of it.
- **The ground and the road are about two fifths of the chip's frame everywhere.** They are what
  the shade is read on, which is why the shade's cost is the same share at every place.

### Is it the dearest place of the loop?

`b6873bffa`, the whole loop ridden at six times real time (`&speedup=6`), read in pieces of 20 m.
Over the 295 pieces of the part the tablet's mark is measured on, the median piece is 5.12 ms, one
piece in ten is over 5.66, and the dearest is 6.41.

- **The piece that holds most of the tablet's slow frames is 6.18: fourth of 295.** The next 20 m
  is 5.95, tenth of 295.
- **Every piece above them is in the last kilometre**, the town centre. The tablet rides that
  kilometre at 36 to 45 frames a second in all three builds, with its chip at the top clock for a
  quarter of the frames or fewer, so something other than the chip sets the rate there. Outside
  that kilometre these two pieces are the first and the second of the loop.
- ⚠️ **It does not explain every late frame.** One piece with 14 frames of 4 refreshes or more on
  the tablet is 257th of 295 on the desktop. Only one of those 14 was over 67 ms. Whatever makes
  those is not the chip's load as a desktop reads it.

### The shade's parts, and a smaller picture

`6e3fde396`, against 5.33, 5.99 and 4.95 (5.15 over the 300 m). The first two rows are builds made
for this reading only.

| Change | The 40 m | All 300 m |
|---|--:|--:|
| The flecks' noise taken out of the shade | 5.98 | 5.12 |
| The texture from above not read (no dimming under canopy or beside a wall) | 5.92 | 5.06 |
| The whole shade, from the table above | 5.74 against 5.97 | 4.89 against 5.14 |
| The picture drawn at 1920 × 1200, 18 % fewer pixels | 5.17 | 4.42 |

- **The flecks cost nothing that can be read** (0.01 to 0.03 ms, inside the spread).
- **The read from above is about a third of the shade's cost on the one ride made** (0.07 to 0.09 of
  about 0.25 ms). On the 40 m its 0.07 ms is within the spread: against the other ride of the same
  build it would be 0.15. On the 300 m its 0.09 ms is a little more than the spread. So it costs
  something, and "a third" is a rough size.
- **18 % fewer pixels is 14 % less of the chip's time.** So the shade's 4 to 7 % is what 5 to 9 %
  fewer pixels would give back: a picture 3 to 5 % smaller each way.

## 4. What this says, and how sure it is

- **Shown, on a desktop:** the stretch is the dearest place for the chip outside the town centre,
  because of the houses close to the road; #4711 added 4 to 7 % to the chip's time at every place;
  nothing else between the tablet's first two builds added any.
- **Shown, on the tablet, from rides already made:** the frame got slower at that place between
  those two builds, the page was not busy, and the chip was at its top clock for 50 to 62 % of the
  frames of the 250 m. ⚠️ The clock does not tell the builds apart: the ride before the shade
  (58 %) lies between the two rides with it (50 and 62 %).
- **Read from the two together, and not shown:** at that place the tablet's chip was already near
  what it can do in one refresh, and 4 to 7 % more put it over. The tablet has not been asked that
  question directly: no ride has been made there with the shade off, and the one reading of the
  shade on against off (§2) was made on another road and page.

## 5. What is not found

- **The 0.30 s beat.** In the cluster the tablet's late frames come 0.30 s apart or a whole
  multiple of it. On the desktop, at the same place and the group's speed, nothing the page does
  has that beat: the HUD's changes (20 a second, and others at 0.2 s, 1 s and 1.3 s), new buffers
  (the parked cars' mesh, at uneven gaps of 0.4 to 2.2 s), texture uploads, new programs (none) and
  the browser's own drawing of the HUD were each looked at. A chip that needs a little more than
  one refresh for a frame falls one refresh behind at a steady rate, which would give a beat, but
  that does not account for 4 or 5 refreshes lost each time. **Left open.**
- **What in a building's drawing is dear.** The buildings' programs were left out together. Which
  of them costs, and whether any of it is waste, was not looked at. That is
  [#4742](https://github.com/openzigs/onyourleft/issues/4742).
- **What the ladder's first step down gives back.** A rung without the shade still carries the
  shade's code and reads a texture of one texel (#4711's decision 2). What that costs was not read.
  The tablet's reading in §2 has the same gap.
- **The tablet's own figures for any of §3.** A tablet's chip may weigh a texture read or a pixel
  of house differently from a desktop's.

## 6. What it would cost to have no frame over 67 ms there, for the owner

None of these is built. Each figure is the desktop's and is a share, not a promise for the tablet.

| Way out | What it gives back | What it costs |
|---|---|---|
| **A. Leave it** | Nothing | About 10 frames of 83 to 100 ms inside 5 seconds, once a lap, where houses stand close on both sides. The rest of the ride is as it was |
| **B. Let the ladder give the shade up when frames run long** | Up to the shade's 4 to 7 % at the moments it is too dear; what a rung without it still pays is not read (§5) | A decision on the ladder's rule, which today steps down only when more frames are late than not (#4713) and took no step in any of these rides. The shade would then go and come back during a ride, which is #4714's question. The tablet's one reading of the shade off (§2) gained about 0.5 frames a second on another road, and still missed the mark. Needs tablet readings here |
| **C. Make close buildings cheaper to draw** ([#4742](https://github.com/openzigs/onyourleft/issues/4742)) | Up to 0.72 of 5.97 ms in a place like this one (12 %), more than the shade costs, and on any street of houses | Not known: it needs its own look at what in a building's drawing is dear (§5). Nothing a rider sees need change if it is waste; if it is not, it is detail on the houses |
| **D. Keep the sun's shadows and drop the dimming under trees and beside walls** | About a third of the shade's cost on the one ride made (0.07 to 0.09 ms), within the spread on the 40 m (§3) | A visible change to the look the owner chose from #4682's pictures: ground under a canopy loses its green dimming, and a wall's foot its shade |
| **E. Draw the top rung's picture 3 to 5 % smaller each way** | The shade's 4 to 7 % | Sharpness, on every route and all of the ride, for 5 seconds a lap |
| **F. Take the shade off the tablet's top rung** | Up to the shade's 4 to 7 %, with the same gap as B unless its code is taken out too | The look #4682 built, on the device it was built for |

The flecks are not on the list: taking them out gives nothing back.

**Recommended order.** First the tablet check in validation 0002 (three rides of about six minutes
of each of three builds), because every row above rests on a desktop's reading. If it confirms
the shade, **C** ([#4742](https://github.com/openzigs/onyourleft/issues/4742)) is the one to look
into first: it is the larger share, it is what makes this place this place, and it may take nothing
from the picture. **B** is the one that fits the ladder as
#4711 left it, and it belongs with the ladder question #4713 already put to the owner.
