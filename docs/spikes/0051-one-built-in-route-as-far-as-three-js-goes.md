# Spike 0051: one built-in route pushed as far as three.js goes

- **Date**: 2026-12-22
- **Issue**: [#4618](https://github.com/openzigs/onyourleft/issues/4618), asked for by the owner on
  2026-12-22. Parent work: the realistic world's epic
  [#615](https://github.com/openzigs/onyourleft/issues/615) and the built-in routes' epic
  [#4334](https://github.com/openzigs/onyourleft/issues/4334)
  ([ADR 0112](../adr/0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md)).
  Related: [#4617](https://github.com/openzigs/onyourleft/issues/4617) (the Unreal desk research),
  [#632](https://github.com/openzigs/onyourleft/issues/632) (a real-time sun shadow map, never
  measured), [spike 0014](0014-godot-beneath-the-webview.md),
  [spike 0015](0015-godot-realistic-world.md) and
  [spike 0024](0024-webgpu-renderer-on-the-realistic-world.md).
- **Status of this file**: the question, the kill criteria, the views and the measuring plan below
  are committed and pushed **before any step is built or measured**, and their text is not changed
  afterwards. The results are appended under them.

## The plain answer

*Added on 2026-12-22, after the measurements. The plan under it is as it was committed.*

**How much better does it look?** With every step on, plainly better in a still. The road is grey
tarmac and not a blue sheet, the drive is an avenue of large trees with shade lying under them,
there are lamp posts and benches, the haze is thinner and the edges are clean. It is still the same
tree models, the same box buildings and the same water, and it does not look like a commercial
course. What the tablet came nearest to affording is a smaller change: the road's colour, clearer
air, soft shade under the trees that were already there, and lamp posts.

**What does it cost?** On the tablet, at the top rung with the ladder held, `main` draws this road
at 48.8 frames a second with 21 % of its frames late. Every step together draws 23.9, with the
graphics chip at its top clock and 82 % more graphics memory. Edge smoothing costs 17 frames a
second and the hand-set planting 7. With both dropped, what is left still costs 1 to 4 frames a
second, growing over ten minutes, and more late frames: 11 points more in the one ten-minute pair,
whose before started 4.6 °C cooler. The load is 2.3 s later, 2.05 s of it reading the light's
files. In the build it is small: 142 KB for the 2 km stretch and one 2 MB model. In hand work it is not: 15 rows of planting written and adjusted by eye
for 2 km of one route.

**Is it worth doing for the other nine built-in routes?** No, not as this spike did it. The kill
criteria set before building say so: the frame-rate criterion fails with every step on and with
only the cheap ones. And the two halves of the idea point away from the built-in routes. The part
that needs a fixed course, the composed planting, is what the tablet cannot draw on this road and
what a hand cannot supply for 317 km. The parts that are cheap, the road's colour and the air, need
no fixed course and would help every road.

**One thing found on the way**: there is no frame rate to spare. `main` does not hold 60 on this
road at the top rung on the tablet.

The owner has seen four of the before and after pairs, on the Mac, and not the tablet. What the
owner answered, and what is still open, is at the end, under the decisions.

A spike is a dated measurement that decides nothing (`docs/agents/conventions.md` §7).
[ADR 0026](../adr/0026-realistic-game-world.md) D-2 pins `WebGLRenderer`, D-4 the asset sources,
D-6 the budgets and D-9 the lighting. Nothing here changes any of them.

## The question

Commercial indoor-cycling games look better than our realistic world. The working guess is that
much of the gap is **fixed, hand-composed courses with light worked out in advance**, and not only
the engine. Our world is generated for any road, so it can do little of either. A built-in route is
known before the ride, so it can.

So: take one built-in route, treat it as a fixed course, and push it as far as three.js goes on the
renderer the product already has. **How much better does it look, what does it cost, and is it
worth doing for the other nine built-in routes?**

## The route

The **Central Park loop** (`apps/web/src/game/presets/data/central-park.json`, 9 771 m, the
suggested first ride), its **first 2 000 m**: north along the park's east side from the loop's
start. It is the issue's default, and a first look kept it.

**What that first look was**, said here because it came before this file was committed: the
unchanged realistic world on `main` at `a1f700d7`, drawn on this route at seven held frames (100 m
to 1 900 m, every 300 m), on a Mac, to see what the stretch holds. It holds water beside the road
(the first 200 m), bends, single trees and conifers, footpaths with people on them, open ground with
the skyline across it, and apartment blocks close to the road from 1 600 m. No step was built and
no cost was read from those frames.

Only the built-in route is drawn: its line from the committed preset, and the map data a ride on it
reads from the project's published basemap archive. No rider's route, device or account is in any
picture.

## The kill criteria, stated before building

Treating a built-in route as a fixed course is **not worth doing for the other built-in routes** if
**any one** of these is true of what this spike measures. Each threshold is set now.

**Three rules bind every condition.** They are spike 0015's and spike 0024's:

1. **A run length stated in a condition is the run length measured.** A shorter run leaves the
   condition **unmeasured**.
2. **Unmeasured is not a pass.** A condition this environment cannot measure, or did not, is
   reported as unmeasured, and the result is a go-signal only if every condition passes on a
   measurement.
3. **A Mac figure never decides a tablet condition.** K1 to K4 are about the tablet. What the Mac
   measures is reported beside them as what the Mac measured, and each stays unmeasured until the
   tablet has run it.

"Before" is `main` at the commit measured, drawing the same stretch on the same page. "After" is
every step that survived, together.

| # | Kill condition | Why this line |
|---|---|---|
| K1 | **The frame rate is lower.** On the tablet, over a **10-minute moving ride** of the stretch each, at the realistic top rung with the ladder held: the after's share of SurfaceFlinger present intervals over 20 ms is **more than 0.5 percentage points higher** than the before's; or its median frame rate is lower by **more than 1 frame a second**; or, with the ladder free over a second 10-minute pair, the after ends on a **lower rung** than the before | The issue's own target: no lower frame rate than `main` on the same stretch. The 0.5-point line is spike 0015's K5 and spike 0024's W4 |
| K2 | **It runs the graphics chip harder.** Over the same held-rung pair, the after's GPU clock mean (`/sys/class/misc/mali0/device/cur_freq`, once a second) is **more than 10 % higher** than the before's, or it reaches a **higher thermal status** | A world that holds its frame rate by running hotter loses it twenty minutes later. 10 % is spike 0024's W5 line for a change that is meant to cost nothing |
| K3 | **It holds too much memory.** The textures the page holds after loading exceed **160 MiB** (`REALISTIC_TEXTURE_MEMORY_BYTES`, ADR 0026 D-6), or the app process's `Graphics` figure in `dumpsys meminfo`, half-way through the 10-minute run, exceeds the before's by **more than 25 %** | D-6's ceiling, and spike 0024's W7 line |
| K4 | **It loads slower.** The median time to the first realistic frame (n = 5 cold loads each, from the page's `performance.timeOrigin`) is **more than 1 s later** than the before's | Spike 0024's W4 line. Light and planting worked out in advance are files, and files are read before the first frame |
| K5 | **A frame goes over a ceiling the product already holds.** At any of the six views, the after's frame submits more than **300 000 triangles** (`REALISTIC_FRAME_TRIANGLES`), or makes **more than 6 draw calls more** than the before's frame at the same view | The issue rules out raising a budget: an overrun is reported, never absorbed. The frame's triangle ceiling is the product's. No draw-call ceiling is written for this road, so the line is set here: one call a step |
| K6 | **It does not fit in the build.** The files the stretch adds, per kilometre of route, multiplied by the **317.06 km** the ten built-in routes hold, exceed what is left under the realistic world's build ceiling: 100 MiB (`REALISTIC_BUILD_BYTES`) less the 39 613 733 bytes committed under `apps/web/public/realistic/` today, which is **205 775 bytes a kilometre**, or **411 550 bytes (402 KiB) for this stretch** | The issue asks for the added download and app size against the build ceiling. A treatment that fits one park and not ten routes is not a treatment for the built-in routes |
| K7 | **It does not repeat.** The steps that are meant to be a build step (the light worked out in advance, at the least) cannot be run on a **second built-in route** by naming that route and changing no code | The other nine routes are 307 km. What cannot be repeated by a command is hand work per route, and the issue asks which is which |
| K8 | **An asset has no licence the project accepts.** A new model, texture or picture comes from a source ADR 0026 D-4 does not list, or its source and licence are not recorded | D-4 and D-5. A step that needs such an asset is dropped, and if nothing of the step is left the step is reported as not done |

**Each step is also judged alone.** A step whose own cost trips K1 to K6 is dropped from the after,
and the after is judged without it. The write-up says which were dropped and why.

**What does not kill it, said now so it cannot be argued later**:

- whether the after looks better **enough**. That is the owner's judgement, on the tablet, from the
  before and after side by side. This spike supplies the pictures and does not score them;
- the Mac's frame time, in either direction;
- a step that is cheap and changes little, as long as its cost is listed;
- a step done by a rule set by hand for this stretch and not by an artist: the write-up says which
  it was.

## The views, fixed before building

Six held frames from the **ride camera**, the camera a rider has, each drawn by the owner's
realistic page (`apps/web/browser/realistic.html`, ADR 0026 D-12) on the product's own renderer. A
held frame is the page's `at=`: the rider stands that far along the route and the ride's clock is at
nought, so two captures of one view are the same frame.

| View | Metres along the loop | What it is for |
|---|---|---|
| V1 water | 100 | the reservoir beside the road, a crossing and a footpath |
| V2 bend | 400 | the road curving away, open ground both sides |
| V3 trees | 700 | conifers and broadleaves close to the road |
| V4 road | 1 300 | road level on a straight: the surface, its markings and its verge |
| V5 wide | 1 600 | the wide view: open park and the skyline across it |
| V6 buildings | 1 900 | apartment blocks close to the road |

**The same light and weather for every picture**: the page's own default, which is the committed
sky and its sun, no `look`, at the realistic top rung with the ladder held, and the day pinned with
`date=2026-06-21` so that no picture depends on the day it was taken. The pictures are 1280 × 800,
the tablet's size in CSS pixels, with the page's panel off.

**The moving clip**: the same page riding the stretch from its start at the page's 9 m/s, 25
seconds, once for the before and once for the after.

## The steps, in the issue's order

Each is a switch on the spike's page, and each has its own picture from all six views with the
steps before it left on, so that a step's cost is the difference between two neighbouring rows.

| Step | What it is |
|---|---|
| S0 | the before: `main`, unchanged |
| S1 | light worked out in advance for the fixed route: soft shadows, shade under trees, bounced light |
| S2 | sky, sun, fog and colour grading |
| S3 | road surface, verge and ground materials |
| S4 | trees and planting composed by hand along the stretch |
| S5 | better near-road models, from sources ADR 0026 D-4 already accepts |
| S6 | anything left that three.js can do inside the frame budget |

## The measuring plan, stated before measuring

- **What is built**: a branch that is never merged, `spike/issue-4618-visual`, on a draft pull
  request. On it, `realistic.html` gains a road, `town=central-park`: the preset's own line ridden
  as a loop, with the map data baked from the published archive by the code a ride reads it with
  (`world-data/corridor.ts`, through `tools/demo/bake-route.ts`). The steps are switches on that
  page, `spike=`, added over the product's renderer and changing none of its defaults. The baked map
  data is an extract of OpenStreetMap and is **not committed**: the branch carries the command that
  rebuilds it.
- **The control** is the same page with no `spike=`: the product's realistic world on that road.
- **On the Mac**, which proves the page and decides nothing about the tablet (rule 3), for S0 to S6
  and for each step's difference from the one before:
  1. draw calls and triangles of the held frame at each of the six views, from the page's own
     counters at the WebGL entry points;
  2. texture bytes held after loading, from the page's own summary;
  3. the time to the first realistic frame, n = 5 each for the before and the after;
  4. frames a second with the frame-rate limit off (`--disable-frame-rate-limit
     --disable-gpu-vsync`) on the moving ride, 60 s, three runs each, as a throughput figure for
     this Mac only;
  5. the bytes each step adds: source files, and files a route would ship, gzipped where the
     product ships them compressed.
- **On the tablet**, if one is attached over adb and nobody is riding: the page under an application
  id of its own or from the existing harness pages, never over the installed app and never touching
  its stored rides. After the tablet has cooled on the launcher: a **10-minute moving ride** of the
  stretch at the held top rung for the before, then the after, then a second pair with the ladder
  free; a **5-minute** run of each step; five cold loads of the before and the after. Sampled as
  spikes 0015 and 0024 sampled: SurfaceFlinger present intervals, the GPU clock once a second,
  thermal status and `top` every 30 s, `dumpsys meminfo` half-way, the page's own numbers. Each
  number is recorded with the build it came from.
- **A tablet step this environment cannot run is not run by proxy and never estimated.** Its row
  reads "not measured", with what is needed to take it.
- **Nothing here touches a trainer**; nobody rides. **Nothing under `apps/web/src` on `main`
  changes**: this write-up is all that merges.

---

**Everything below was appended on 2026-12-22, after the measurements.** The text above is the
commit `e3ac4876` (10:48 UTC that day, before any step was built or measured) with two changes,
both said in "Where the method departed from the plan": the number in the title, and the plain
answer placed above the plan.

## What was built

On `spike/issue-4618-visual` at `62fed70c`, the draft pull request
[#4630](https://github.com/openzigs/onyourleft/pull/4630), which is never merged.

- **The road.** `realistic.html?town=central-park` draws the preset's own line with the map data a
  ride on it reads, baked once from the published archive by `apps/web/tools/spike-4618/bake-map.ts`
  (13 of 13 tiles, 862 917 bytes gzipped for the whole 9 771 m loop). `spikeroute=<id>` rides any
  other built-in route the same way.
- **The steps** are `spike=` on that page, in `apps/web/browser/spike-4618/steps.ts`, added over the
  product's renderer through one new accessor in `three-renderer.ts` and changing none of its
  defaults. With no `spike=` the page is `main`'s world on that road.

| Step | `spike=` | What it does | Files it needs |
|---|---|---|---|
| S1 | `light` | Two textures for the stretch. The first is the scene seen **from the sun**: every building as the renderer draws it and every plant's crown, softened by 1.6 m, at 0.4 m a texel. The second is the scene seen **from above** at 1 m a texel: how much canopy or building is overhead (softened by 5 m), and where the road and the paths are (softened by 2.2 m). The ground, the road and the paths read both: the sun's light is cut where the first says shadow, with flecks of sun let through; the sky's light is dimmed and tinted green under cover | the two textures and 0.7 KB of numbers that place them |
| S2 | `air` | The sun 1.5 times brighter and slightly warm, the sky's fill at 0.78, leaves lit more by the sun and less by the sky, fog at 0.62 of its density, exposure up 6 %, and a colour grade (slope, power, saturation) written into three's AgX where AgX leaves room for one, so it costs no pass | none |
| S3 | `surfaces` | The road photograph's blue cast taken out, patches of lighter and darker tarmac, the grass varied in tone over tens of metres, and the grass worn to dry earth beside the road and the paths (read from S1's second texture) | none of its own |
| S4 | `planting` | 15 rows of trees and shrubs written by hand as "from this metre to that, this far from the road, this far apart, this tall" (`planting.ts`): an avenue both sides, a looser row behind, woodland on the bends, clumps on the open ground. 798 plants over 2 500 m, all of them tree models the world already ships | none |
| S5 | `models` | A lamp post every 24 m on alternate sides (the model the world already ships for a village street) and a bench every 55 m (one new model) | the bench |
| S6 | `rest` | Edges smoothed by drawing the frame at four samples a pixel (4× multisampling into a half-float target, then one pass to tone-map it to the screen), and the road and ground textures filtered at 16× anisotropy | none |

**How S1's light is worked out.** The page draws the stretch from 63 stations 40 m apart before the
first frame, into the two textures, with every object in one flat colour. The renderer draws only
the nearest few trees as shapes and the rest as flat cards facing the rider, so a tree is cast as a
stand-in crown at its own place and size and not as the renderer would draw it. That took 1.7 to
2.2 s in the page on the Mac. The result is then saved as two pictures and read back as files
(`spikelight=file`, or `spikelight=small` for the same pictures as WebP), which is how a shipped
route would get it and how the tablet ran it.

**What S1 does not do.** It shades the ground, the road and the paths, and nothing else: a tree's
shadow does not fall on the rider, on another tree, on a person on the path or on a building. The
shadows are soft blobs, not the shape of branches. The sun does not move: the realistic world has
one sun per sky (ADR 0026 D-9), and the light is worked out for that one.

## Where the method departed from the plan

1. **The file's number.** The plan was committed as spike 0050. The Unreal desk research
   ([#4617](https://github.com/openzigs/onyourleft/issues/4617), pull request #4625) had taken 0050
   on a branch opened the same morning, so this file was renamed to 0051 and the number in its
   title changed. That, and the plain answer put above the plan, are the only changes above this
   line since `e3ac4876`; `git diff -M10% e3ac4876 HEAD -- docs/spikes/`, run on this file's branch,
   shows them (at git's default threshold the rename is not detected). The visual branch's
   commit and its tool headers still say 0050.
2. **The views' labels are one place out.** The six distances were chosen from a first look and
   the labels were then written beside the wrong rows. What each distance shows:

   | View | Metres | What is there |
   |---|---|---|
   | V1 | 100 | the reservoir on the left, a footpath on the right, a crossing ahead |
   | V2 | 400 | a crossing and a footpath, the road curving gently left (the plan called this the bend) |
   | V3 | 700 | the bend, with single trees either side (the plan called this the trees) |
   | V4 | 1 300 | road level, a bridge and a junction ahead, under the dark part of the sky |
   | V5 | 1 600 | the wide view: open ground and the skyline |
   | V6 | 1 900 | apartment blocks on the right |

   The six distances are the committed ones and none was moved. **A seventh view was added, at
   1 000 m**, where the conifers and the broadleaves stand close to the road, because that is the
   view the plan meant by "trees". It is in every table and is not one of K5's six.
3. **"Median frame rate" in K1 was not defined closely enough.** It is taken here as the median
   of the ten per-minute frame counts the page itself reports, divided by 60. The SurfaceFlinger
   figures are given beside it.
4. **The steps' pictures and the Mac's counts were taken with the light worked out in the page;
   the Mac's frame rates, the clip and every tablet run read it from the WebP files.** The two
   pictures of one view differ by 0.16 and 0.19 of a level in 255 on average (V3 and V6), and the
   light read from the lossless files by 0.02 to 0.03.
5. **The tablet's runs were not in the planned order**, one was added, and the ladder-free pair
   was not run. See the tablet section.
6. **The tablet was not at full brightness.** Validation 0002's AH1 asks for it. The tablet's own
   brightness setting was left as found (adaptive, reading 4 to 9 of 255 in a dim room) so as to
   change as little of the owner's device as possible. Every run was at that setting.
7. **The tablet's runs without the planting read light that had the planting's shadows in it.**
   One pair of light files was saved, from the page with every step on, and S1, S2, S3 and As10
   read those. The textures are the same size, so the cost is the cost; the shadows are of trees
   that are not there. The stills of those steps were taken with the light worked out in the page
   and are right. No picture was taken on the tablet.
8. **"The steps that survived" was settled from five-minute runs**, then run for ten minutes once.
9. **The Mac was not idle.** Other work was running on it during the frame-rate runs. The Mac's
   figures decide nothing (rule 3) and these are rougher than they would otherwise be.

## Versions

- `main` at `a1f700d72b31f79cf7e144c0ce1521a9776249c3`; the visual branch at `62fed70c` (the page and the
  tools at `8a3bee95`, the tablet chain as it was run in the commit after).
- three.js 0.187.0, `WebGLRenderer`, as the product has it.
- The Mac: Playwright's Chromium 160 headless on Apple silicon through ANGLE's Metal renderer, a
  1280 × 800 window at a device pixel ratio of 1.
- The tablet: the project's test tablet, the Capacitor shell built from the visual branch's working
  tree under the application id `dev.openzigs.onyourleft.spike4618`, on Android System WebView
  159.0.8154.107, drawing 2560 × 1600. The build holds this branch's harness pages and no product
  page. One line of `steps.ts` was changed for the linter after that build (`bind` in place of
  `apply`); it does the same thing.

## Results on the Mac, which prove the page and decide nothing about the tablet

### 1. What each view's frame submits

Draw calls / triangles of the held frame, from the page's counters. Each column has the steps
before it left on.

| View | S0 before | S1 light | S2 air | S3 surfaces | S4 planting | S5 models | S6 rest |
|---|---|---|---|---|---|---|---|
| V1, 100 m | 37 / 115 430 | 37 / 115 430 | 37 / 115 430 | 37 / 115 430 | 41 / 147 034 | 43 / 151 381 | **44** / 151 383 |
| V2, 400 m | 40 / 110 076 | 40 / 110 076 | 40 / 110 076 | 40 / 110 076 | 41 / 110 454 | 42 / 114 835 | 43 / 114 837 |
| V3, 700 m | 41 / 97 006 | 41 / 97 046 | 41 / 97 046 | 41 / 97 046 | 41 / 98 150 | 43 / 116 115 | 44 / 116 117 |
| V4, 1 300 m | 49 / 128 277 | 49 / 128 277 | 49 / 128 277 | 49 / 128 277 | 47 / 128 919 | 49 / 132 886 | 50 / 132 888 |
| V5, 1 600 m | 43 / 122 659 | 43 / 122 659 | 43 / 122 659 | 43 / 122 659 | 42 / 121 885 | 43 / 125 908 | 44 / 125 910 |
| V6, 1 900 m | 47 / 145 104 | 47 / 145 104 | 47 / 145 104 | 47 / 145 104 | 45 / 145 912 | 46 / 149 917 | 47 / 149 919 |
| V7, 1 000 m (added) | 44 / 112 406 | 44 / 112 406 | 44 / 112 406 | 44 / 112 406 | 42 / 113 990 | 44 / 117 905 | 45 / 117 907 |

- **S1, S2 and S3 add no draw call and no triangle.** They are arithmetic in programs the frame
  already runs. (V3's 40 triangles are a tree's level of detail settling differently after the
  bake's frames.)
- **S4** adds up to 31 604 triangles (V1, where the avenue's first trees stand over the camera) and
  between −2 and +4 draw calls: more trees in front changes which of the world's tree shapes are in
  view.
- **S5** adds about 4 000 triangles at six views and 18 000 at V3, and 1 or 2 draw calls. At most
  twenty lamp posts and twenty benches are drawn, those near the rider.
- **S6** adds one draw call, the pass that puts the multisampled frame on the screen.
- The most any frame submits is 151 383 triangles, half of the 300 000 ceiling.
- **V1's after makes 7 more draw calls than its before, and K5's line is 6.** Every other view is
  within 3. Without S6 it is 6.

### 2. Texture memory

The page's own summary reads **27 353 456 bytes** before and after: it counts the world's
compressed textures and does not see what the spike adds. What the spike adds is worked out from
size and format, not read from the driver:

| | Bytes on the GPU | How |
|---|---|---|
| S1, read from files | 10 074 680 | 4 000 × 1 415 at one byte and 1 615 × 587 at two, each with its smaller copies |
| S1, worked out in the page | 26 432 020 | the same two at four bytes a texel, as render targets; this is not what would ship |
| S5, the bench as fetched | about 16.8 million | three 1 024 × 1 024 pictures at four bytes with smaller copies. The realistic pipeline would compress them to a fraction of that; it was not run |
| S6 at 1280 × 800 | about 57 million | four samples of half-float colour and of depth, and the resolved copy. **It grows with the screen: four times that at the tablet's 2560 × 1600** |

S1's 10 MB is for 2 480 m of road. Held whole, the 9.8 km loop would be about 40 MB and a 55 km
route about 225 MB, over the 160 MiB ceiling by itself. **A real version has to load the light a
stretch at a time**, which this spike did not build.

### 3. Loading

The time to the first realistic frame, five cold loads each, held at 100 m, built page:

| | Runs, ms | Median | Against the before |
|---|---|---|---|
| Before | 4 359, 4 147, 4 042, 4 971, 4 228 | 4 228 | |
| After, light read from the lossless files | 4 542, 4 500, 4 581, 4 782, 4 640 | 4 581 | +353 |
| After, light read from the WebP files | 4 601, 4 615, 4 708, 4 959, 4 765 | 4 708 | +480 |
| After, light worked out in the page | 5 730, 5 586, 6 009, 6 279, 6 081 | 6 009 | +1 781 |

### 4. Frames a second with the limit off

The moving ride for 60 s after the page's warm-up, `--disable-frame-rate-limit
--disable-gpu-vsync`, three runs each, turn about. A throughput figure for this Mac and nothing
else, and the Mac was busy with other work (departure 9).

| | Runs | Median | Frame time p50, ms |
|---|---|---|---|
| S0 before | 132.6, 140.1, 139.2 | 139.2 | 7.6, 7.1, 7.2 |
| S1 light | 131.9, 141.8, 137.9 | 137.9 | 7.7, 7.2, 7.3 |
| S2 air | 140.1, 142.5, 139.8 | 140.1 | 7.2, 7.1, 7.2 |
| S3 surfaces | 141.3, 142.1, 140.7 | 141.3 | 7.1, 7.1, 7.2 |
| S4 planting | 138.0, 134.1, 142.3 | 138.0 | 7.2, 7.5, 7.0 |
| S5 models | 138.6, 132.9, 147.3 | 138.6 | 7.2, 7.5, 6.9 |
| S6 rest | 106.5, 103.2, 108.7 | **106.5** | 9.4, 9.6, 9.2 |

No step from S1 to S5 is measurably slower than the before on this Mac: their medians are 137.9 to
141.3 against 139.2, though single runs fall a little outside the before's own 132.6 to 140.1. **S6 costs a quarter of the Mac's
frame rate**, and it is the multisampling.

## Results on the tablet

**How it was run.** The spike's own app on the project's test tablet, on its dock, found asleep
with nobody riding and no Bluetooth device connected. Each run is validation 0002's steps AH3 to
AH6 with the product's own instrument (`apps/mobile/tools/realistic-sampler.sh` and
`realistic-summary.mjs`): the spike's app stopped and the screen off until the skin reads 26.5 °C
or the time limit passes, the page opened on the moving ride of the stretch at 9 m/s, the sampler
started 20 s later. The page rides the 2 000 m again and again, 222 s a pass. All on 2026-12-22,
12:03 to 14:14 UTC, in this order: B10, A10, S1, S2, S3, S4, B5b, S5, As10, then the cold loads.

**The order is not the plan's** (departure 5). The plan had the two ten-minute pairs first. After
B10 and A10 it was plain that every step together failed, so the five-minute run of each step was
taken next to find which steps to drop, then **a second five-minute run of the before (B5b), which
the plan did not have**, to see how much one run of the before differs from another, then ten
minutes of the steps that survived (As10). Two things interrupted it: the first attempt at B10 was
lost to the dock's two-minute screen timeout and was run again with the screen kept on, and at
12:56 UTC the tablet was woken by a key three seconds after a cool-down had put it to sleep. The
chain stopped itself, as it is written to when the tablet is awake and it did not wake it. Nothing
touched the screen, the tablet went back to sleep on its own timeout two minutes later, and the
chain was started again six minutes after the key. What pressed the key is not known.

### 5. Ten minutes, the top rung held (K1, K2, K3)

| | B10: before | A10: all six steps | As10: light, air, surfaces, models |
|---|---|---|---|
| Skin at the start, °C | 21.8 | 26.4 | 26.4 |
| Skin at the end, °C | 35.6 | 37.9 | 36.9 |
| Thermal status, highest | 0 | 0 | 0 |
| **Presents a second** | **48.76** | **23.93** | **44.89** |
| Present interval p50 / p90 / p95 / p99, ms | 16.64 / 33.27 / 33.28 / 49.90 | 16.65 / 116.45 / 133.07 / 149.70 | 16.64 / 33.27 / 33.28 / 49.89 |
| **Share of intervals over 20 ms** | **21.41 %** | **42.57 %** | **32.22 %** |
| **Median frame rate** (the page's ten minutes) | **50.4** | **23.9** | **44.5** |
| Each minute, frames a second | 55.3, 42.6, 52.1, 50.8, 51.3, 46.0, 50.0, 50.9, 48.1, 49.3 | 24.0, 24.4, 23.6, 24.0, 23.9, 23.9, 23.4, 23.7, 24.3, 23.5 | 51.7, 41.5, 49.3, 47.5, 46.8, 40.6, 44.0, 44.9, 42.7, 43.5 |
| **GPU clock mean, MHz** (median / p90) | **706.8** (701 / 848) | **846.3** (848 / 848), +19.7 % | **768.3** (762 / 848), +8.7 % |
| CPU, % of a core: app / WebView renderer | 53.6 / 115.2 | 43.5 / 82.5 | 54.8 / 113.5 |
| **`Graphics`, MiB**, at minute 5 | **358.5** | **650.9**, +81.6 % | **393.2**, +9.7 % |
| `GL mtrack` / total PSS, MiB | 247.4 / 509.1 | 523.9 / 830.8 | 282.1 / 576.4 |
| Triangles / draw calls a frame, the page's mean | 115 129 / 42 | 128 212 / 45 | 118 093 / 44 |
| Rung, every minute | realistic | realistic | realistic |

- **The before does not hold 60 on this road.** At the top rung with the ladder held, `main` draws
  the park at 49 frames a second with a fifth of its frames late. There is no room to spend.
- **Every step together halves it.** And the 24 frames a second are not even: half the intervals
  are still one refresh long and a tenth are over 116 ms, which is a stutter and not a slow, steady
  picture. The graphics chip sat at its top clock for the whole ten minutes.
- **The steps that survived being judged alone still fail together.** Light, air, surfaces and
  models, with no planting and no edge smoothing, draw 44.9 frames a second against 48.8, with 32 %
  of frames late against 21 %. The clock and the memory are up by less than their lines.
- **It fades.** The before drew 50.0 a second in its first five minutes and 47.6 in its last five.
  The surviving steps drew 47.7 and then 42.1. Thermal status stayed 0 throughout, and ten minutes
  is as far as this spike looked.

### 6. Each step, five minutes, the rung held

Each row has the steps above it left on. "Before" is given three ways because one run of the before
differs from another: the first five minutes of B10, B5b an hour and twenty minutes later, and the
spread between them.

| | Skin start / end, °C | Presents a second | Over 20 ms | Median frame rate | GPU clock mean, MHz | `Graphics`, MiB | Triangles / calls |
|---|---|---|---|---|---|---|---|
| Before: B10's first 5 min | 21.8 / | 49.96 | 18.26 % | | 719.8 | | |
| Before again: B5b | 26.6 / 35.2 | 49.53 | 19.92 % | 50.4 | 711.2 | 357.5 | 106 611 / 41 |
| *the before against itself* | | *0.43* | *1.66 points* | | *1.2 %* | | |
| S1 light | 26.3 / 35.6 | 49.08 | 21.04 % | 50.4 | 740.0 | 379.7 | 107 697 / 41 |
| S2 air | 26.4 / 35.8 | 48.51 | 22.23 % | 49.6 | 761.2 | 369.9 | 106 988 / 41 |
| S3 surfaces | 26.1 / 36.2 | 48.33 | 23.21 % | 49.1 | 796.1 | 368.1 | 107 562 / 41 |
| S4 planting | 26.6 / 36.6 | **41.34** | **39.82 %** | 43.0 | 825.4 | 369.8 | 124 157 / 42 |
| S5 models | 26.3 / 36.5 | 41.30 | 40.69 % | 42.1 | 824.0 | 386.2 | 128 114 / 43 |
| S6 rest: A10's first 5 min | 26.4 / | **23.96** | 38.78 % | | 846.4 | (650.9 at minute 5) | |

Thermal status was 0 in every run, and the rung was `realistic` in every minute of every run.

**Each step's own cost on the tablet**, as the difference from the row above:

| Step | Frames a second | Late frames | GPU clock | `Graphics` | Verdict |
|---|---|---|---|---|---|
| S1 light | −0.5 to −0.9 | +1.1 to +2.8 points | +2.8 to +4.0 % | +21 to +22 MiB | inside or just outside the before's own spread on frames; **the clock is up**, more than the before differs from itself |
| S2 air | −0.6 | +1.2 points | +2.9 % | −10 MiB | small, and the same direction again |
| S3 surfaces | −0.2 | +1.0 point | +4.6 % | −2 MiB | small, and the same direction again |
| **S1 to S3 together** | **−1.2 to −1.6** | **+3.3 to +5.0 points** | **+10.6 to +11.9 %** | +10 MiB | **over the lines**: three small costs that add up |
| **S4 planting** | **−7.0** | **+16.6 points** | +3.7 %, near the top clock | +2 MiB | **dropped**. 16 600 more triangles a frame is what the tablet cannot draw |
| S5 models | 0.0 | +0.9 points | −0.2 % | +16 MiB | free in frames; the memory matches the bench's three unprocessed pictures |
| **S6 rest** | **−17.3** | | at the top clock | **+265 MiB** | **dropped**. Four samples a pixel at 2560 × 1600 |

S2 and S3 add no draw call and no triangle and still cost: they are more arithmetic for every pixel
of ground and road, which suggests the tablet's frame is bound by pixels on this road. S1's two
texture reads are the same kind of cost. That reading was not tested by drawing fewer pixels.

### 7. Loading on the tablet (K4)

Five cold loads each, turn about, the page held at 100 m; "after" is every step, with the light
read from the WebP files. From the page's own clock.

| | Runs, ms | Median | Against the before |
|---|---|---|---|
| Before | 14 042, 14 676, 14 587, 14 859, 14 578 | 14 587 | |
| After | 16 926, 16 812, 17 038, 16 940, 16 695 | 16 926 | **+2 339** |
| of which, reading the two light files | 2 035, 2 052, 2 062, 2 077, 2 043 | 2 052 | |

**Nearly all of the after's extra time is S1 reading its two pictures**: the page decodes each
WebP, draws it to a canvas, reads the pixels back and uploads them, and a 4 000 × 1 415 picture
takes the tablet 2 s that way. A texture in a format the graphics chip reads directly would skip
all of that; none was tried.

## The pictures

They are on the Mac that made them, at `~/Development/oyl-4618-screenshots/`, **outside the
repository and in no branch**: a committed picture needs an `ASSETS.toml` entry and a licence
decision for a rendering of OpenStreetMap data, and that is not a spike's to make. Every still is
1280 × 800, the page's own canvas with the clock stopped. The owner has seen four of the pairs; a
look on the tablet is still to come.

| File | What it is |
|---|---|
| `pair-v1-water.png` … `pair-v7-added-trees.png` | **before and after side by side**, one per view |
| `pair-kept-<view>.png` | **before beside what the tablet came nearest to affording**: light, air, surfaces and models, with no planting and no edge smoothing |
| `steps-<view>.png` | one view at S0 to S6 in a row, seven pictures |
| `s0-<view>.png` … `s6-<view>.png` | every step at every view, 49 stills |
| `s6-small-<view>.png`, `s6-file-<view>.png` | the after with its light read from the WebP and from the lossless files (V3, V6) |
| `clip-before/clip.webm`, `clip-after/clip.webm` | the moving ride from the stretch's start: the load, then 25 s of riding (31 s and 34 s in all) |
| `k7-s0-m300.png`, `k7-after-m300.png` and `-m1200` | the second route, before and after |
| `s0-readings.json` … | the numbers each still's page reported |

**What the eye finds, view by view** (the after is S6, every step):

- **Everywhere**: the road is grey tarmac in place of a blue-grey sheet, which is the single most
  obvious change and is S3's. The grass is a deeper green with darker and lighter patches. The
  haze is thinner and the far ground less milky (S2). Tree edges, lane lines and the kerb are
  smoother where they were stepped (S6).
- **V1, 100 m**: before, one small tree, a bare verge and the reservoir visible on the left. After,
  an avenue tree stands over the road on the left with its shade on the grass under it, a lamp
  post, and trees along the footpath. **The avenue tree now hides the reservoir**, which is a
  mistake of the hand-set rows and was left in: it is what a first pass by eye does.
- **V2, 400 m**: before, a crossing on open ground with two small trees. After, the same crossing
  with trees both sides, their shade on the grass, a lamp post and a bench beyond it. The footpath
  reads warmer.
- **V3, 700 m**: before, the bend across bare grass. After, the bend is lined, and pools of shade
  lie on the grass and across the road under the larger trees.
- **V4, 1 300 m**: both are under the dark part of the sky. After, a taller tree and a lamp post on
  the left and a line of trees on the right; the road's grey is the main difference.
- **V5, 1 600 m**: before, the skyline across open ground. After, trees stand in front of part of
  it. The towers are the same grey boxes in both.
- **V6, 1 900 m**: before, apartment blocks behind a thin row of saplings. After, a large tree on
  the left with deep shade under it, lamp posts down the right, a bench.
- **V7, 1 000 m**: after, an avenue tree's branch hangs over the riding line and its trunk leans:
  the same tree models, drawn larger than the world draws them.
- **The clip**: frames pulled from it every five seconds show the avenue, the lamp posts and the
  shade on the ground along the whole stretch, and a lamp post passing close to the camera. The
  clip was checked from those frames and **not watched for how it moves**: whether the shade or
  the trees flicker in motion is for the owner's look.

**Without the planting and the edge smoothing** (`pair-kept-`), the change is much smaller: the
grey road, a deeper green, thinner haze, a soft shadow under each tree that was already there, and
a lamp post or a bench. The ground is as bare as before.

**What did not change, and still separates this from a commercial course**: the trees are the same
models, with hard-edged leaf cards; the buildings are the same boxes; the water is the same; the
people and the rider are lit as before and no tree's shadow falls on them; the white marker posts
are still there.

## Sizes, against the build ceiling

K6's line is **411 550 bytes for this stretch** (205 775 bytes a kilometre).

| | Bytes | Per route or once |
|---|---|---|
| S1 as the page first saved it: two lossless pictures | 2 304 756 | per stretch. **5.6 times K6's line** |
| S1 as WebP at quality 70, the same size in texels (`shrink-light.sh`) | **141 990** | per stretch. A third of K6's line |
| S1 on the second route, as WebP | 41 776 | per stretch |
| S2, S3, S4, S6 | 0 | code only |
| S5: the bench as fetched, one model file and three 1k pictures | 1 989 639 | once, for every route. Unprocessed, so an upper bound |
| S5: the lamp post | 0 | already in the build (16 104 bytes) |
| The spike's own page code | 55 450 of TypeScript | once. Its size in the product's bundle was not measured: it lives in a harness page |

At the park's 70 995 bytes a kilometre, the ten routes' 317.06 km would be **22.5 MB**, and with the
bench **24.5 MB**, against the **65.2 MB** left under the 100 MiB ceiling. The mountain road came to
20 888 bytes a kilometre, so the park's figure is the higher of the two measured. Both divide by the
2 km ridden. The park's light was baked for 2 480 m, so a kilometre of light is about 57 KB and the
ten routes about 18 MB: the figures here overstate it by about a quarter, on the safe side for K6.

**Not counted, and why**: the baked map data (862 917 bytes for the park's loop). A ride in the
product reads its map data from the published archive when it starts; the harness page has no such
path, so the spike baked it to a file. Shipping that file is a separate question the spike did not
ask.

## Assets and licences

| Asset | Source | Licence | Recorded |
|---|---|---|---|
| Painted Wooden Bench, by Kirill Sannikov | Poly Haven, `polyhaven.com/a/painted_wooden_bench`, read 2026-12-22 | CC0-1.0 | **The one new asset.** A source ADR 0026 D-4 lists. Fetched by `tools/spike-4618/fetch-models.sh`, which prints each file's SHA-256; not committed, not processed, and with no `ASSETS.toml` entry, which it would need before it shipped |
| Street lamp, tree and shrub models | already under `apps/web/public/realistic/` | as `ASSETS.toml` records them | nothing new |
| Central Park loop and Brasstown Bald lines | the committed presets | ODbL 1.0, ADR 0112 | nothing new |

**What ODbL asks of the files derived from the route and the map.** Both are made from
OpenStreetMap data, © OpenStreetMap contributors, under the Open Database License 1.0.

- **The baked map data** is an extract of the database. Shipped, it is offered under ODbL with the
  notice beside it, as the presets already are (ADR 0112). The spike's copy is rebuilt by a command
  and is not committed.
- **The two light textures** are made from where the map's buildings, roads, paths and trees are.
  The shadow picture is a rendering. The second texture's path channel is, plainly, a small raster
  map of the roads and paths. **Whether that channel is a rendering that needs only the
  attribution notice, or derived data that carries the share-alike terms, is a question for the
  owner** and belongs with [#4582](https://github.com/openzigs/onyourleft/issues/4582). Until it is
  answered the safe reading is the stricter one: ship them under ODbL with the notice, as the
  presets are. They are not committed here.
- **The pictures and the clip** show a rendering of that data and carry the attribution wherever
  they are shown.

## What is a build step, and what is a person's eye

| | Per route | How it was done here |
|---|---|---|
| Baking the map data | a command naming the route | `bake-map.ts <route id>` |
| S1, the light | a command naming the route | the page bakes it, `capture.ts --dump-light` saves it, `shrink-light.sh` re-encodes it. 0.9 to 2.2 s of baking on the Mac for 2.5 km |
| S2, S3, S6 | nothing | the same code on any road, a built-in route or a rider's own |
| S2's and S3's constants | **by eye, once**, and not right everywhere | set looking at the park. On the mountain road the same road constant reads nearly black |
| S4, the planting | **by eye, per route** | 15 rows for 2 km, written, looked at from the seven views and rewritten once, and still hiding the water at V1 |
| S5, where the furniture goes | a rule, chosen by eye | "a lamp every 24 m" suits a park drive and no mountain road |

**K7, on a second route.** `bake-map.ts brasstown-bald`, then the same page with
`spikeroute=brasstown-bald&spike=light,air,surfaces,rest` at 300 m and 1 200 m, with **no code
changed**: 7 of 7 tiles, 716 crowns cast, the light baked in 0.86 and 0.96 s into 4 828 × 1 879 and
1 423 × 504 texels, one more draw call than the before at each view and two more triangles. It
ran. What it shows is thin: a darker road, a little shade beside the few trees, and a hillside as
bare as before. On that road there is almost nothing for worked-out light to fall from.

**Effort a route.** No person's time was measured: an agent wrote the rows, and its minutes are not
an artist's. What can be said is the amount of hand work. The park's 2 km took 15 rows and two
rounds of looking. At that density the ten routes' 317 km are about 2 400 rows, and nine of the
ten are 4 to 55 km of mountain and forest road where rows of trees are not what is missing. **The
hand-composed part does not scale to the built-in routes as they are.** It would fit a short,
chosen stretch of each, or one or two short courses made for the purpose.

## The kill criteria, measured

"After" is judged twice: every step together, and the steps that survived being judged alone
(S1 light, S2 air, S3 surfaces, S5 models; S4 and S6 dropped).

| # | Every step together | The steps that survived | |
|---|---|---|---|
| K1 frame rate | **Tripped.** 23.93 against 48.76 presents a second; late frames 42.57 % against 21.41 %, 21 points over a 0.5-point line; median 23.9 against 50.4. The ladder-free pair was not run | **Tripped.** 44.89 against 48.76 presents a second; late frames 32.22 % against 21.41 %, 10.8 points over the 0.5-point line; median 44.5 against 50.4, 6 lower over a line of 1 | measured on the tablet; the ladder clause **unmeasured** |
| K2 GPU clock | **Tripped.** 846.3 against 706.8 MHz, +19.7 % over a 10 % line. Thermal status 0 in both | **Not tripped.** 768.3 against 706.8 MHz, +8.7 % under the 10 % line; thermal status 0. (S1 to S3 alone over five minutes read +10.6 to +11.9 % against the five-minute befores) | measured on the tablet |
| K3 memory | **Tripped.** `Graphics` 650.9 against 358.5 MiB, +81.6 % over a 25 % line. Textures are about 54 MB without S6, by the page's count (27.4 MB) and the spike's arithmetic (about 27 MB), against 160 MiB (167.8 MB). S6's targets are not in that: about 229 MB at the tablet's size, most of it multisampled storage and not a texture. Counted in, they would trip the texture clause too | **Not tripped.** `Graphics` 393.2 against 358.5 MiB, +9.7 %. Textures about 54 MB, by the page's count and the spike's arithmetic | measured on the tablet; the spike's own textures worked out, not read |
| K4 loading | **Tripped.** Median 16 926 against 14 587 ms, 2.3 s later over a line of 1 s. 2.05 s of it is reading the light files | not measured by itself. S4 and S6 add no file, and S1's two files alone took a median of 2.05 s to read, over the 1 s line | measured on the tablet with every step on |
| K5 a frame's ceilings | **Tripped, by one draw call at one view.** V1 makes 44 calls against 37; the line is 6 more. No frame is over 151 383 triangles | **Not tripped.** 2 more draw calls and 3 600 to 4 400 more triangles at every view | measured on the Mac's counters, which count the same calls on any device |
| K6 the build | **Not tripped** as WebP: 141 990 bytes against 411 550 for the stretch. **Tripped as the page first saved it**: 2 304 756 bytes | the same | measured |
| K7 repeats | **Not tripped.** The build steps ran on a second built-in route by naming it, with no code changed | the same | measured |
| K8 licences | **Not tripped.** One new asset, CC0-1.0 from Poly Haven, its source recorded. It is not committed | the same | recorded |

**By the criteria set before building: treating a built-in route as a fixed course is not worth
doing for the other built-in routes as this spike did it.** Every step together fails K1, K2, K3,
K4 and K5. The steps that survived being judged alone (light, air, surfaces, models) pass K2, K3, K5, K6,
K7 and K8 and **fail K1**: 4 frames a second and 11 points of late frames, on a road where the
before is already short of 60. K1's ladder clause and K4 are unmeasured for that set, so by rule 2
it would have had no go-signal even if K1 had passed.

**How "the steps that survived" were chosen was a judgement, and not the plan's rule to the
letter.** The plan drops a step whose own cost trips K1 to K6. What was dropped is the two steps
whose cost is far outside the before's own spread, S4 and S6. By the letter:

- **S1 as built trips K4 by itself**: reading its two files took a median of 2 052 ms, over the 1 s
  line. It was kept.
- **S1, S2, S3 and S5 each add 0.9 to 2.8 points of late frames**, over K1's 0.5-point line. That
  line, taken from spikes 0015 and 0024, is finer than a five-minute run can resolve here: one run
  of the before differs from another by 1.66 points. K1 also asks for ten minutes, so by rule 1 it
  is unmeasured for each step alone.

Read strictly, fewer steps survive, which makes the "no" firmer and does not change it.

## What was not measured, and why

- **K1's ladder clause.** No run was taken with the ladder free, of the before or of any after.
  The held runs had already failed K1, and the tablet's time went to finding which steps cost
  what. What the ladder does with `main` on this road, where the held rung draws 49 a second, is
  not known from this spike.
- **Loading, for the steps that survived.** The tablet's cold loads were taken with all six steps
  on. S6 adds no file, so the load of S1 to S5 is not expected to be slower than that, but it was
  not measured by itself.
- **A ten-minute before at the end of the session.** The before was run for ten minutes first and
  for five minutes an hour and twenty minutes later, and not again after the last run.
- **Thermal behaviour past ten minutes.** Every run is ten minutes or five. Validation 0002's
  twenty-minute soak was not run, and the skin was still rising at the end of every run.
- **Each run from the same starting temperature.** Cool-downs were limited to 8 minutes (5 before
  a five-minute run), so runs started between 21.8 and 26.6 °C at the skin. Each run's
  starting skin is in its row.
- **Full brightness** (departure 6), and **every other app stopped** (AH2): the owner's app was
  left alone, in the background, and was not stopped.
- **The light on trees, buildings and riders**, a moving sun, and light loaded a stretch at a
  time. None was built.
- **A second composed route.** K7's second route ran the build steps only. Nobody composed
  planting for it.
- **The owner's look on the tablet.** No picture was scored here. What the owner said of the
  pictures on the Mac is under the decisions.

## The tablet, as it was left

- **The owner's app (`dev.openzigs.onyourleft`) was never installed over, stopped, cleared or
  opened.** Its `lastUpdateTime` read `2026-12-21 05:07:29` before the spike's app was installed
  and the same after the last run. Its stored rides were not read or touched.
- **No trainer was connected or commanded.** The tablet reported no Bluetooth connection before the
  first run, and the spike's build holds harness pages only.
- **Installed and left installed**: the spike's own app, *OYL spike 4618*
  (`dev.openzigs.onyourleft.spike4618`, a debug build, 74 MB), beside the owner's app. It can be
  removed from the launcher or with `adb uninstall dev.openzigs.onyourleft.spike4618`, which names
  the spike's package and not the app's; that command was not run here.
- **Changed and put back**: `stay_on_while_plugged_in`, set to 7 for the runs because the tablet
  sits on a dock and the screen's two-minute timeout ended the first attempt at a run, and back to
  2 each time a chain ended; it read 2 after the last. The adb forward on port 9226 was removed.
- **Left as found**: brightness, rotation and the screen timeout. The page was sent to its address
  by a navigation and never reloaded through devtools.
- **On the tablet's own storage**: `/data/local/tmp/realistic-sampler.sh` was replaced by the same
  committed file; each run's directory under `/data/local/tmp/oyl4618/` was removed after it was
  pulled.
- The tablet was found asleep with nobody riding, and each chain checks before every run that
  nobody has picked it up. It was left asleep.

## Reproduce

On `spike/issue-4618-visual` at `62fed70c`, in `apps/web`:

```bash
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/bake-map.ts central-park
bash tools/spike-4618/fetch-models.sh                     # the bench, CC0, not committed
pnpm exec vite build --config vite.browser.config.ts
# the stills: the last capture saves the light as files, shrink-light.sh makes the WebP
bash tools/spike-4618/capture-all.sh ~/Development/oyl-4618-screenshots
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/capture.ts \
  --out ~/Development/oyl-4618-screenshots --label s6 \
  --query '&spike=light,air,surfaces,planting,models,rest' --dump-light
bash tools/spike-4618/shrink-light.sh central-park        # needs cwebp
pnpm exec vite build --config vite.browser.config.ts      # again, so the build holds the light
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/measure.ts load load.jsonl
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/measure.ts fps fps.jsonl
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/measure.ts clip ~/Development/oyl-4618-screenshots
# K7: a second route by name
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/bake-map.ts brasstown-bald
node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/capture.ts --out <dir> \
  --label k7-after --route brasstown-bald --at 300,1200 --query '&spike=light,air,surfaces,rest'
# the tablet: the spike's own package, beside the app and never over it
export OYL_RUNS=<a directory outside the repository>
bash tools/spike-4618/tablet/build.sh && adb install "$OYL_RUNS/spike4618.apk"
bash tools/spike-4618/tablet/chain.sh B10 A10 S1 S2 S3 S4 B5b S5
OYL_SURVIVORS=light,air,surfaces,models bash tools/spike-4618/tablet/chain.sh As10 cold
```

The runs are at `~/Development/oyl-4618-tablet/` on the Mac that made them, outside the repository.
**The branch is not merged and must not be.**

## What this answers, and what it does not decide

**It answers the working guess.** The guess was that much of the gap to commercial games is fixed,
hand-composed courses with light worked out in advance. On this evidence:

- **Composition is most of the look, and it is the part this tablet cannot afford on this road and
  hand work cannot supply for 317 km.** The planting changes the picture more than every other step
  together, costs 7 frames a second of a frame rate that is already under 60, and took 15 hand-set
  rows for 2 km.
- **Light worked out in advance is cheap to make and modest to look at.** It bakes in a second or
  two, repeats by a command, and fits the build. It shades only the ground, and where a road has
  few trees it has little to shade. It is not, by itself, what the commercial games have.
- **The cheapest improvements need no fixed course at all.** Taking the blue cast out of the road
  and clearing the haze work on any road, a rider's own included, and need no file. They belong to
  the generated world, not to the built-in routes. They are not free on the tablet either.
- **There is no room at the top rung.** `main` is already at 49 frames a second with a fifth of its
  frames late on the built-in route a new rider is sent to first. Anything added there is paid for
  in frames, and that is worth knowing apart from this spike.

**It does not decide** whether the after looks better enough (the owner's look), whether any step
goes into the product (each would be its own issue, and S2 touches what ADR 0026 D-9 pins), or what
the ODbL asks of a baked path mask.

## Recommendation, and the decisions that are the owner's

**Recommendation: do not treat the ten built-in routes as fixed courses.** Take what was learned
into the generated world instead, a step at a time, each measured on the tablet first.

1. **Look at the pictures**, on the Mac at `~/Development/oyl-4618-screenshots/`: `pair-<view>.png`
   is every step, `pair-kept-<view>.png` is what the tablet came nearest to affording. *Is the
   second set worth its cost? Is the first set the look to aim for?* On the tablet, with it
   attached over adb, the before and every step together open in the spike's own app, moving:

   ```bash
   export OYL_RUNS=<any directory>
   U='https://localhost/realistic.html?town=central-park&panel=0&date=2026-06-21'
   bash apps/web/tools/spike-4618/tablet/open.sh "$U"
   bash apps/web/tools/spike-4618/tablet/open.sh "$U&spike=light,air,surfaces,planting,models,rest&spikelight=small"
   ```

   The second set cannot be shown rightly there yet: its light has to be saved without the
   planting first (departure 7).
2. **The road's colour (S3).** The blue-grey road is the most visible fault in the before and the
   fix is a few lines in a program the frame already runs. *Should it be filed as an ordinary
   change to the realistic world, for every road?* It needs its constant taken from the road
   texture and not set by eye (it reads too dark on the mountain road), and a tablet run of its
   own.
3. **The air and the grade (S2).** *Should the sun, fog and grade change?* That is ADR 0026 D-9's
   ground and would need the ADR amended.
4. **The baked shade (S1).** *Is shade under trees worth a build step and about 71 KB a kilometre
   for the built-in routes, or working it out when any ride loads (1 to 2 s on the Mac)?* The second would
   give it to every road and needs the bake timed on the tablet, which was not done. Either way it
   needs loading a stretch at a time, and the ODbL question answered.
5. **Planting.** *Should park and avenue roads get rows of large trees from a rule in the
   generator, in place of rows written by hand?* The avenue rule here ("a tall tree every 19 m,
   7 to 9 m from the kerb") is most of what the planting did, and a rule scales where a hand does
   not. It has to come with fewer triangles a tree than the 16 600 a frame this cost.
6. **Edge smoothing (S6).** Not at four samples on this tablet. *Is a cheaper kind worth a spike
   of its own?* None was tried here.
7. **The frame rate of `main` on the Central Park route at the top rung**: 49 a second with the
   ladder held. *Is that known and accepted (the ladder steps down in a real ride), or does it want
   an issue?*
8. **The spike's app** is still on the tablet beside the owner's. *Keep it for the look, or remove
   it* (`adb uninstall dev.openzigs.onyourleft.spike4618`).

### The owner's answers, 2026-12-22

*Added after the decisions were put to the owner. The recommendation and the eight decisions above
are left as they were written.*

- **The look (decision 1), in part.** The owner saw four before and after pairs of every step
  together, taken on the Mac, said "the detail is much better", and asked how to get closer to a
  commercial game's look. **The cheaper set (`pair-kept-`) has not been judged by the owner, and the
  spike has not been looked at on the tablet.**
- **What happens next.** The owner agreed to the epic
  [#4637](https://github.com/openzigs/onyourleft/issues/4637), issues #4638 to #4645. It puts most
  of the gains into the world every route uses, starting with frame time. It also keeps two steps
  for the built-in routes alone, light worked out offline (#4641) and a composed Central Park
  stretch (#4645), which goes further than the recommendation above.
- **Decisions 2 to 7 are carried by those issues**, each with its own measurement:

  | Decision | Carried by |
  |---|---|
  | 2, the road's colour | [#4639](https://github.com/openzigs/onyourleft/issues/4639) |
  | 3, the air and the grade | #4639, with the ADR that D-9 needs |
  | 4, the baked shade | #4639 on the device, for every route; [#4641](https://github.com/openzigs/onyourleft/issues/4641) from files, for the built-in routes, with the ODbL question |
  | 5, planting | [#4640](https://github.com/openzigs/onyourleft/issues/4640) for the cost of a tree; [#4645](https://github.com/openzigs/onyourleft/issues/4645) for composed planting |
  | 6, edge smoothing | [#4638](https://github.com/openzigs/onyourleft/issues/4638) |
  | 7, `main`'s frame rate on this route | #4638 |

- **Still open: decision 8.** Whether the spike's app stays on the tablet has not been answered.
