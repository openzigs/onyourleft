# Spike 0050: one built-in route pushed as far as three.js goes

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
